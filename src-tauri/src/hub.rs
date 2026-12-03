// The serial side of the hub: finding it, keeping the port open, switching
// pages, and the GIF and watch face uploads (docs/protocol.md).
//
// One background thread owns the reading half of the port. Everything else
// writes through `send`, and code that needs an answer (the watch face
// upload) registers a waiter for a command and receives copies of the frames
// the hub sends back with it.

use crate::protocol::*;
use serde::Serialize;
use std::collections::VecDeque;
use std::io::{Read, Write};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

const VID: u16 = 0xC019;
const PID: u16 = 0xB300;

/// What the hub said about itself in reply to hello.
#[derive(Clone, Serialize)]
pub struct Info {
    pub hw_id: u32,
    pub firmware: u32,
    pub flash_mb: u32,
    pub max_gif_frames: u16,
}

/// Progress of an upload, for the window.
#[derive(Clone, Serialize, Default)]
pub struct Progress {
    pub what: String,
    pub done: u32,
    pub total: u32,
    /// "sending", "done" or "failed: …"
    pub state: String,
}

/// A GIF the hub is pulling from us, piece by piece.
struct GifJob {
    data: Vec<u8>,
    session: u32,
    last_activity: Instant,
    last_keepalive: Instant,
    /// the 1 ms timer, for as long as the job lives
    _timer: FineTimer,
    started: Instant,
    /// written into the hub's settings when it's done
    frames: u16,
    interval_ms: u16,
}

#[derive(Default)]
struct State {
    port_name: Option<String>,
    info: Option<Info>,
    page: Option<u8>,
    available_pages: u16,
    /// the page hubtty last put on the hub (a send, "show now", the tray)
    wanted: Option<u8>,
    /// when hubtty last put that page back by itself (keep_page)
    restored_at: Option<Instant>,
    gif: Option<GifJob>,
    progress: Option<Progress>,
    log: VecDeque<String>,
    waiters: Vec<(u8, Sender<[u8; PAYLOAD_LEN]>)>,
    /// The hub's settings as it last sent them (without the CRC byte), and
    /// the pieces of one still arriving.
    config: Option<Vec<u8>>,
    config_parts: Vec<Option<Vec<u8>>>,
    /// counts up each time a whole, checked copy of the settings arrives
    config_gen: u32,
    /// why there's no connection, in plain words (None while connected)
    problem: Option<String>,
}

/// Shared between the serial thread and the app's commands.
#[derive(Clone)]
pub struct Hub {
    state: Arc<Mutex<State>>,
    writer: Arc<Mutex<Option<Box<dyn serialport::SerialPort>>>>,
    /// held while a settings change is on its way, so two never interleave
    look_lock: Arc<Mutex<()>>,
}

/// A snapshot for the window.
#[derive(Serialize)]
pub struct HubState {
    pub connected: bool,
    pub port: Option<String>,
    pub info: Option<Info>,
    pub page: Option<u8>,
    pub available_pages: u16,
    /// How the hub's own pages look (its settings); None until they arrive.
    pub look: Option<crate::look::Look>,
    pub problem: Option<String>,
    pub progress: Option<Progress>,
    pub log: Vec<String>,
}

impl Hub {
    pub fn start() -> Hub {
        let hub = Hub { state: Arc::default(), writer: Arc::default(), look_lock: Arc::default() };
        let h = hub.clone();
        thread::spawn(move || h.serial_loop());
        hub
    }

    pub fn snapshot(&self) -> HubState {
        let s = self.state.lock().unwrap();
        HubState {
            connected: s.port_name.is_some(),
            port: s.port_name.clone(),
            info: s.info.clone(),
            page: s.page,
            available_pages: s.available_pages,
            look: s.config.as_deref().and_then(crate::look::read),
            problem: s.problem.clone(),
            progress: s.progress.clone(),
            log: s.log.iter().rev().cloned().collect(),
        }
    }

    // ---------- the hub's settings ----------

    /// One piece of the hub's settings: [count, index, len u16, data…].
    fn config_piece(&self, p: &[u8; PAYLOAD_LEN]) {
        let (count, index, len) = (p[0] as usize, p[1] as usize, u16_at(p, 2) as usize);
        if count == 0 || index >= count || len == 0 || len > PAYLOAD_LEN - 4 {
            return;
        }
        let mut s = self.state.lock().unwrap();
        if index == 0 || s.config_parts.len() != count {
            s.config_parts = vec![None; count];
        }
        s.config_parts[index] = Some(p[4..4 + len].to_vec());
        if s.config_parts.iter().all(|x| x.is_some()) {
            let all: Vec<u8> = s.config_parts.drain(..).flatten().flatten().collect();
            let (body, crc) = all.split_at(all.len() - 1);
            if crc8(body) == crc[0] {
                s.config = Some(body.to_vec());
                s.config_gen = s.config_gen.wrapping_add(1);
            }
        }
    }

    /// Changes how the hub's own pages look, by sending back its own
    /// settings with only the look's bytes changed (look.rs).
    pub fn set_look(&self, look: &crate::look::Look) -> Result<(), String> {
        self.change_config("sent the hub its new look", |cfg| crate::look::apply(cfg, look))
    }

    /// Writes a stored animation's frame count and speed into the hub's
    /// settings (bytes 7-10), as HM's web tool does after an upload: the
    /// firmware draws the animation behind a page only while these say one
    /// is stored (docs/research.md, "the page background check").
    pub fn set_stored_animation(&self, frames: u16, interval_ms: u16) -> Result<(), String> {
        self.change_config(&format!("told the hub it stores {frames} frames at {interval_ms} ms"), |cfg| {
            if cfg.len() < 11 {
                return Err("the hub's settings are too short".into());
            }
            cfg[7..9].copy_from_slice(&frames.to_le_bytes());
            cfg[9..11].copy_from_slice(&interval_ms.to_le_bytes());
            Ok(())
        })
    }

    /// Fetches the hub's settings, lets `edit` change bytes of them, and
    /// sends them back.
    fn change_config(&self, done: &str, edit: impl FnOnce(&mut Vec<u8>) -> Result<(), String>) -> Result<(), String> {
        // One change at a time: each is sent in pieces, and two at once
        // would mix their pieces into a blob the hub can't use.
        let _one_at_a_time = self.look_lock.lock().unwrap();
        // Start from what the hub holds right now, not an older copy: the hub
        // changes its own settings too (after an upload, say), and writing
        // an old copy back would undo that.
        let before = self.state.lock().unwrap().config_gen;
        if !self.send(CMD_CONFIG_READ, &[]) {
            return Err("The hub isn't connected.".into());
        }
        let asked = Instant::now();
        while self.state.lock().unwrap().config_gen == before {
            if asked.elapsed() > Duration::from_secs(2) {
                return Err("The hub didn't send its settings, so nothing was changed. Try again.".into());
            }
            thread::sleep(Duration::from_millis(15));
        }
        let config = {
            let mut s = self.state.lock().unwrap();
            let Some(cfg) = s.config.as_mut() else { return Err("The hub's settings haven't arrived yet.".into()) };
            edit(cfg)?;
            cfg.clone()
        };
        let mut blob = config.clone();
        blob.push(crc8(&config));
        let size = PAYLOAD_LEN - 4;
        let count = blob.len().div_ceil(size);
        for (index, chunk) in blob.chunks(size).enumerate() {
            let mut p = Vec::with_capacity(4 + chunk.len());
            p.push(count as u8);
            p.push(index as u8);
            p.extend_from_slice(&(chunk.len() as u16).to_le_bytes());
            p.extend_from_slice(chunk);
            if !self.send(CMD_CONFIG, &p) {
                return Err("The hub isn't connected.".into());
            }
        }
        self.log(done);
        // read it back, so the window shows what the hub really holds
        self.send(CMD_CONFIG_READ, &[]);
        Ok(())
    }

    pub fn log(&self, line: impl Into<String>) {
        let line = format!("{}  {}", chrono::Local::now().format("%H:%M:%S"), line.into());
        // development builds also print it (release builds have no console)
        #[cfg(debug_assertions)]
        eprintln!("{line}");
        let mut s = self.state.lock().unwrap();
        s.log.push_back(line);
        while s.log.len() > 200 {
            s.log.pop_front();
        }
    }

    /// Writes one frame. False when no hub is connected or the write failed.
    pub fn send(&self, cmd: u8, payload: &[u8]) -> bool {
        let mut w = self.writer.lock().unwrap();
        match w.as_mut() {
            Some(port) => port.write_all(&frame(cmd, payload)).is_ok(),
            None => false,
        }
    }

    /// After an upload the hub goes back to its Power page by itself, so wait
    /// for that, then show the new page and ask which page is showing.
    fn show_after_upload(&self, page: u8) {
        let hub = self.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(1500));
            let _ = hub.switch_page(page);
            thread::sleep(Duration::from_millis(500));
            hub.send(CMD_PAGE, &[0]);
        });
    }

    pub fn switch_page(&self, page: u8) -> Result<(), String> {
        if self.send(CMD_PAGE, &[page]) {
            let mut s = self.state.lock().unwrap();
            s.page = Some(page);
            s.wanted = Some(page);
            drop(s); // logging locks the state too
            self.log(format!("show {}", page_name(page)));
            Ok(())
        } else {
            Err("The hub isn't connected.".into())
        }
    }

    /// Whether the hub is on another page than the one hubtty put there, in a
    /// way hubtty should undo: the hub woke up with the computer (it then
    /// starts on its first page). Only while tilting is off: with it on, the
    /// person tilting changes the page, and hubtty leaves that alone.
    fn should_put_back(s: &State) -> Option<u8> {
        let (want, now) = (s.wanted?, s.page?);
        let busy = s.gif.is_some() || s.progress.as_ref().is_some_and(|p| p.state == "sending");
        let look = s.config.as_deref().and_then(crate::look::read)?;
        (want != now && !busy && !look.tilt && look.pages & (1 << want) != 0).then_some(want)
    }

    /// Puts the page hubtty last showed back, 2 s after the hub left it. At
    /// most once every 30 s, so a page the hub won't show (the face while no
    /// status reports arrive) doesn't bounce back and forth.
    fn keep_page(&self) {
        {
            let mut s = self.state.lock().unwrap();
            if Self::should_put_back(&s).is_none() || s.restored_at.is_some_and(|t| t.elapsed() < Duration::from_secs(30)) {
                return;
            }
            s.restored_at = Some(Instant::now());
        }
        let hub = self.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_secs(2));
            let (want, was) = {
                let s = hub.state.lock().unwrap();
                match Self::should_put_back(&s) {
                    Some(w) => (w, s.page.unwrap_or(0)),
                    None => return, // back already, or something changed
                }
            };
            hub.log(format!("the hub went to {} by itself: back to {}", page_name(was), page_name(want)));
            let _ = hub.switch_page(want);
            // ask which page is showing, to see that it stayed
            thread::sleep(Duration::from_millis(500));
            hub.send(CMD_PAGE, &[0]);
        });
    }

    // ---------- the serial thread ----------

    fn serial_loop(&self) {
        let mut last_problem = String::new();
        loop {
            let problem = match find_port() {
                Some(name) => match self.run_port(&name) {
                    Err(Opening::Busy) => format!("another program is using the hub ({name}). Close HM's web tool, or anything else that talks to it."),
                    Err(Opening::Failed(e)) => format!("can't open the hub ({name}): {e}"),
                    Err(Opening::Lost(e)) => {
                        self.log(format!("lost the hub: {e}"));
                        String::new()
                    }
                    Ok(()) => String::new(),
                },
                None => "the hub isn't plugged in (or Windows hasn't found it yet).".to_string(),
            };
            self.disconnected();
            if problem != last_problem && !problem.is_empty() {
                self.log(&problem);
            }
            self.state.lock().unwrap().problem = (!problem.is_empty()).then(|| problem.clone());
            last_problem = problem;
            thread::sleep(Duration::from_secs(2));
        }
    }

    fn run_port(&self, name: &str) -> Result<(), Opening> {
        let mut port = serialport::new(name, 115_200).timeout(Duration::from_millis(50)).open().map_err(|e| {
            // Windows says "access denied" when another program has the port open
            if matches!(e.kind(), serialport::ErrorKind::Io(std::io::ErrorKind::PermissionDenied)) || e.to_string().to_lowercase().contains("denied") {
                Opening::Busy
            } else {
                Opening::Failed(e.to_string())
            }
        })?;
        self.state.lock().unwrap().problem = None;
        // DTR on: the hub's USB serial only talks once a program has the port open
        let _ = port.write_data_terminal_ready(true);
        let writer = port.try_clone().map_err(|e| Opening::Failed(e.to_string()))?;
        *self.writer.lock().unwrap() = Some(writer);
        self.state.lock().unwrap().port_name = Some(name.to_string());
        self.log(format!("connected on {name}"));
        self.send(CMD_HELLO, &[]);

        let mut reader = FrameReader::default();
        let mut buf = [0u8; 4096];
        let mut last_hello = Instant::now();
        let mut last_page_ask = Instant::now();
        loop {
            // A read returns as soon as the hub sends anything, or after the
            // timeout. Windows runs one operation at a time on this port, so a
            // write from another thread (a clock's pieces) waits for the read
            // in progress: with 50 ms that was 55-180 ms per piece. During an
            // upload the timeout is 5 ms; idle, 50 ms keeps the thread quiet.
            // (Writes from this thread, the animation's replies, never wait.)
            let want_timeout = Duration::from_millis(if uploading() { 5 } else { 50 });
            if port.timeout() != want_timeout {
                let _ = port.set_timeout(want_timeout);
            }
            let waiting = port.bytes_to_read().map_err(|e| Opening::Lost(e.to_string()))? as usize;
            let want = waiting.clamp(1, buf.len());
            match port.read(&mut buf[..want]) {
                Ok(0) => {}
                Ok(n) => {
                    for f in reader.push(&buf[..n]) {
                        self.handle(f);
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::TimedOut => {}
                Err(e) => return Err(Opening::Lost(e.to_string())),
            }
            // no reply to hello yet: ask again now and then
            if self.state.lock().unwrap().info.is_none() && last_hello.elapsed() > Duration::from_secs(3) {
                self.send(CMD_HELLO, &[]);
                last_hello = Instant::now();
            }
            // now and then, which page is showing (keep_page puts hubtty's back
            // if the hub moved off it by itself)
            if last_page_ask.elapsed() > Duration::from_secs(15) && !uploading() {
                if self.state.lock().unwrap().wanted.is_some() {
                    self.send(CMD_PAGE, &[0]);
                }
                last_page_ask = Instant::now();
            }
            self.gif_tick();
        }
    }

    fn disconnected(&self) {
        *self.writer.lock().unwrap() = None;
        let mut s = self.state.lock().unwrap();
        s.port_name = None;
        s.info = None;
        s.page = None;
        s.gif = None;
        if let Some(p) = s.progress.as_mut() {
            if p.state == "sending" {
                p.state = "failed: the hub was disconnected".into();
            }
        }
        s.waiters.clear();
    }

    fn handle(&self, f: Frame) {
        let p = &f.payload;
        match f.cmd {
            CMD_HELLO => {
                let info = Info {
                    hw_id: u32_at(p, 0),
                    firmware: u32_at(p, 4),
                    flash_mb: u32_at(p, 8) / (1024 * 1024),
                    max_gif_frames: u16_at(p, 13),
                };
                self.log(format!("HM HubX, firmware 0x{:X}, {} MB, up to {} GIF frames", info.firmware, info.flash_mb, info.max_gif_frames));
                self.state.lock().unwrap().info = Some(info);
                // ask which page is showing, and for the hub's settings
                self.send(CMD_PAGE, &[0]);
                self.send(CMD_CONFIG_READ, &[]);
            }
            CMD_CONFIG => {
                let copies = |h: &Hub| h.state.lock().unwrap().config_gen;
                let before = copies(self);
                self.config_piece(p);
                // a whole copy arrived: say which pages have the animation behind
                // them (take the settings out first: logging locks the state too)
                if copies(self) != before {
                    let cfg = self.state.lock().unwrap().config.clone();
                    if let Some(l) = cfg.as_deref().and_then(crate::look::read) {
                        let names: Vec<&str> = [(1, "power"), (2, "bit 2"), (4, "player"), (8, "spectrum"), (16, "clock"), (32, "answers")].iter().filter(|(b, _)| l.background & b != 0).map(|(_, n)| *n).collect();
                        // the firmware draws the animation behind a page only while
                        // it has one stored: bytes 7-8 (frames) aren't 0
                        let cfg = cfg.unwrap_or_default();
                        let frames = if cfg.len() > 10 { u16_at(&cfg, 7) } else { 0 };
                        let interval = if cfg.len() > 10 { u16_at(&cfg, 9) } else { 0 };
                        self.log(format!(
                            "read the hub's settings · animation behind: {} · stored animation: {frames} frames, {interval} ms",
                            if names.is_empty() { "none".to_string() } else { names.join(", ") }
                        ));
                    }
                }
            }
            CMD_PAGE => {
                {
                    let mut s = self.state.lock().unwrap();
                    s.page = Some(p[0]);
                    s.available_pages = u16_at(p, 1);
                }
                self.keep_page();
            }
            CMD_GIF_DATA => self.gif_data_request(u32_at(p, 0) as usize, u16_at(p, 4) as usize),
            CMD_GIF_STATUS => self.gif_status(p[0], u32_at(p, 1), u32_at(p, 5), u32_at(p, 9)),
            // the face upload's replies are handled by its waiters below; 21 is
            // the hub saying whether it hears our HID reports (and their version)
            // 65 is the hub taking each piece of the sound levels (frame, pieces, piece)
            CMD_FACE_QUERY | CMD_FACE_BEGIN | CMD_FACE_CHUNK | CMD_FACE_FINISH | CMD_PC_STATUS | CMD_SPECTRUM_TAKEN => {}
            other => self.log(format!("the hub sent command {other}: {:02X?}", &p[..12])),
        }
        // hand a copy to anyone waiting for this command
        let mut s = self.state.lock().unwrap();
        s.waiters.retain(|(cmd, tx)| *cmd != f.cmd || tx.send(f.payload).is_ok());
    }

    // ---------- GIF upload ----------

    /// `data` is raw RGB565 frames, 320 x 170 each (docs/protocol.md).
    pub fn send_gif(&self, data: Vec<u8>, frames: u16, interval_ms: u16) -> Result<(), String> {
        let frame_bytes = 320 * 170 * 2;
        if data.is_empty() || data.len() != frames as usize * frame_bytes {
            return Err(format!("expected {frames} frames of {frame_bytes} bytes"));
        }
        let max = {
            let s = self.state.lock().unwrap();
            if s.port_name.is_none() {
                return Err("The hub isn't connected.".into());
            }
            if s.gif.is_some() {
                return Err("A GIF is already being sent.".into());
            }
            s.info.as_ref().map(|i| i.max_gif_frames).unwrap_or(0)
        };
        if max > 0 && frames > max {
            return Err(format!("The hub holds at most {max} frames."));
        }
        let session = new_token();
        let total = data.len() as u32;
        {
            let mut s = self.state.lock().unwrap();
            s.gif = Some(GifJob { data, session, last_activity: Instant::now(), last_keepalive: Instant::now(), _timer: FineTimer::start(), started: Instant::now(), frames, interval_ms });
            s.progress = Some(Progress { what: "gif".into(), done: 0, total, state: "sending".into() });
        }
        let mut start = Vec::with_capacity(12);
        start.extend_from_slice(&frames.to_le_bytes());
        start.extend_from_slice(&interval_ms.to_le_bytes());
        start.extend_from_slice(&total.to_le_bytes());
        start.extend_from_slice(&session.to_le_bytes());
        self.send(CMD_GIF_START, &start);
        self.log(format!("sending a GIF: {frames} frames, {interval_ms} ms, {} KB", total / 1024));
        Ok(())
    }

    fn gif_data_request(&self, addr: usize, len: usize) {
        let reply = {
            let mut s = self.state.lock().unwrap();
            let Some(job) = s.gif.as_mut() else { return };
            if len == 0 || len > PAYLOAD_LEN - 6 || addr + len > job.data.len() {
                drop(s);
                self.log(format!("the hub asked for GIF bytes {addr}+{len}, which don't exist"));
                return;
            }
            if addr == 0 {
                drop(s);
                self.log(format!("the hub started pulling the GIF ({len} bytes a piece)"));
                s = self.state.lock().unwrap();
            }
            let Some(job) = s.gif.as_mut() else { return };
            job.last_activity = Instant::now();
            let mut r = Vec::with_capacity(6 + len);
            r.extend_from_slice(&(addr as u32).to_le_bytes());
            r.extend_from_slice(&(len as u16).to_le_bytes());
            r.extend_from_slice(&job.data[addr..addr + len]);
            if let Some(p) = s.progress.as_mut() {
                p.done = p.done.max((addr + len) as u32);
            }
            r
        };
        self.send(CMD_GIF_DATA, &reply);
    }

    fn gif_status(&self, state: u8, received: u32, total: u32, session: u32) {
        let finished = {
            let mut s = self.state.lock().unwrap();
            let Some(job) = s.gif.as_ref() else { return };
            if job.session != session || total != job.data.len() as u32 {
                return;
            }
            if state == 2 && received == total {
                let mut stored = None;
                if let Some(job) = s.gif.take() {
                    let secs = job.started.elapsed().as_secs_f32();
                    stored = Some((job.frames, job.interval_ms));
                    drop(s);
                    self.log(format!("animation: {} KB in {secs:.0} s", total / 1024));
                    s = self.state.lock().unwrap();
                }
                if let Some(p) = s.progress.as_mut() {
                    p.done = total;
                    p.state = "done".into();
                }
                stored
            } else {
                None
            }
        };
        if let Some((frames, interval_ms)) = finished {
            self.send(CMD_GIF_DONE, &[]);
            // tell the hub's settings it has an animation now (it doesn't note
            // that itself), so it can go behind the other pages; on its own
            // thread, as this one has to take the hub's settings in meanwhile
            let hub = self.clone();
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(500));
                if let Err(e) = hub.set_stored_animation(frames, interval_ms) {
                    hub.log(format!("couldn't note the animation in the hub's settings: {e}"));
                }
            });
            self.show_after_upload(PAGE_GIF);
        }
    }

    /// Keep-alives every 5 s while a GIF is going; give up after 130 s without progress.
    fn gif_tick(&self) {
        let mut keepalive = None;
        let mut gave_up = None;
        {
            let mut s = self.state.lock().unwrap();
            let Some(job) = s.gif.as_mut() else { return };
            if job.last_activity.elapsed() > Duration::from_secs(130) {
                gave_up = Some(job.session);
            } else if job.last_keepalive.elapsed() > Duration::from_secs(5) {
                job.last_keepalive = Instant::now();
                keepalive = Some(job.session);
            }
            if gave_up.is_some() {
                s.gif = None;
                if let Some(p) = s.progress.as_mut() {
                    p.state = "failed: the hub stopped asking for data".into();
                }
            }
        }
        if let Some(session) = keepalive {
            self.send(CMD_GIF_STATUS, &session.to_le_bytes());
        }
        if let Some(session) = gave_up {
            self.send(CMD_GIF_CANCEL, &session.to_le_bytes());
            self.log("GIF upload gave up");
        }
    }

    // ---------- watch face upload ----------

    /// Sends `cmd` and waits for a reply to it that `accept` likes, trying up
    /// to 4 times, 1.8 s apart (as the vendor tool does).
    fn request(&self, cmd: u8, payload: &[u8], accept: impl Fn(&[u8; PAYLOAD_LEN]) -> bool) -> Result<[u8; PAYLOAD_LEN], String> {
        let (tx, rx): (Sender<[u8; PAYLOAD_LEN]>, Receiver<[u8; PAYLOAD_LEN]>) = channel();
        self.state.lock().unwrap().waiters.push((cmd, tx));
        for _ in 0..4 {
            if !self.send(cmd, payload) {
                return Err("The hub isn't connected.".into());
            }
            let deadline = Instant::now() + Duration::from_millis(1800);
            loop {
                let left = deadline.saturating_duration_since(Instant::now());
                match rx.recv_timeout(left) {
                    Ok(reply) if accept(&reply) => return Ok(reply),
                    Ok(_) => continue,
                    Err(RecvTimeoutError::Timeout) => break,
                    Err(RecvTimeoutError::Disconnected) => return Err("The hub was disconnected.".into()),
                }
            }
        }
        Err(format!("The hub didn't answer command {cmd}."))
    }

    /// Uploads an `HMFACE1` file (built by the window) and shows it.
    pub fn send_face(&self, face: Vec<u8>) -> Result<(), String> {
        if face.len() < 64 || &face[..7] != b"HMFACE1" {
            return Err("not a watch face file".into());
        }
        let total = face.len() as u32;
        self.set_progress("face", 0, total, "sending");
        let timer = FineTimer::start();
        let result = self.send_face_inner(&face, total);
        drop(timer);
        match &result {
            Ok(()) => {
                self.set_progress("face", total, total, "done");
                self.show_after_upload(PAGE_FACE);
            }
            Err(e) => {
                self.set_progress("face", 0, total, &format!("failed: {e}"));
                self.log(format!("watch face failed: {e}"));
            }
        }
        result
    }

    fn send_face_inner(&self, face: &[u8], total: u32) -> Result<(), String> {
        let cap = self.request(CMD_FACE_QUERY, &[], |_| true)?;
        if cap[0] != 1 || u32_at(&cap, 2) < total {
            return Err("this firmware can't take a face this size".into());
        }
        let token = new_token();
        // the hub's replies: [status, ?, token u32, offset u32]; status 3 = error
        let reply_for = |status: u8, offset: u32| {
            move |r: &[u8; PAYLOAD_LEN]| u32_at(r, 2) == token && (r[0] == 3 || (r[0] == status && u32_at(r, 6) == offset))
        };
        let check = |r: [u8; PAYLOAD_LEN]| if r[0] == 3 { Err(format!("the hub refused it (code {})", r[1])) } else { Ok(()) };

        let mut begin = Vec::with_capacity(12);
        begin.extend_from_slice(&total.to_le_bytes());
        begin.extend_from_slice(&crc32(face).to_le_bytes());
        begin.extend_from_slice(&token.to_le_bytes());
        check(self.request(CMD_FACE_BEGIN, &begin, reply_for(1, 0))?)?;

        let mut offset = 0usize;
        let started = Instant::now();
        while offset < face.len() {
            let n = (face.len() - offset).min(240);
            let mut chunk = Vec::with_capacity(10 + n);
            chunk.extend_from_slice(&token.to_le_bytes());
            chunk.extend_from_slice(&(offset as u32).to_le_bytes());
            chunk.extend_from_slice(&(n as u16).to_le_bytes());
            chunk.extend_from_slice(&face[offset..offset + n]);
            check(self.request(CMD_FACE_CHUNK, &chunk, reply_for(1, (offset + n) as u32))?)?;
            offset += n;
            self.set_progress("face", offset as u32, total, "sending");
        }
        self.log(format!("clock: {} KB in {:.0} s", total / 1024, started.elapsed().as_secs_f32()));
        check(self.request(CMD_FACE_FINISH, &token.to_le_bytes(), reply_for(2, total))?)
            .inspect_err(|_| {
                self.send(CMD_FACE_CANCEL, &token.to_le_bytes());
            })
    }

    fn set_progress(&self, what: &str, done: u32, total: u32, state: &str) {
        self.state.lock().unwrap().progress = Some(Progress { what: what.into(), done, total, state: state.into() });
    }
}

/// While an upload runs, Windows' timer ticks every 1 ms instead of every
/// 15.6 ms, so the serial thread's short naps really are short and each of
/// the hub's thousands of requests is answered quickly. Dropping it gives the
/// timer back (games and media players do the same).
pub struct FineTimer;

/// How many uploads are running (FineTimers alive); the serial thread
/// shortens its read timeout while this isn't zero.
static UPLOADS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
fn uploading() -> bool {
    UPLOADS.load(std::sync::atomic::Ordering::Relaxed) > 0
}

impl FineTimer {
    pub fn start() -> FineTimer {
        UPLOADS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        #[cfg(windows)]
        // SAFETY: a plain Win32 call with no pointers; paired with timeEndPeriod in drop
        unsafe {
            windows_sys::Win32::Media::timeBeginPeriod(1);
        }
        FineTimer
    }
}

impl Drop for FineTimer {
    fn drop(&mut self) {
        UPLOADS.fetch_sub(1, std::sync::atomic::Ordering::Relaxed);
        #[cfg(windows)]
        // SAFETY: as above; ends the period started in `start`
        unsafe {
            windows_sys::Win32::Media::timeEndPeriod(1);
        }
    }
}

/// How a connection to the hub ended.
enum Opening {
    /// another program has the port open
    Busy,
    /// it couldn't be opened for another reason
    Failed(String),
    /// it was open and then went away (unplugged)
    Lost(String),
}

/// The hub's serial port, found by its USB IDs.
fn find_port() -> Option<String> {
    serialport::available_ports().ok()?.into_iter().find_map(|p| match p.port_type {
        serialport::SerialPortType::UsbPort(u) if u.vid == VID && u.pid == PID => Some(p.port_name),
        _ => None,
    })
}

/// A non-zero number that differs between uploads.
fn new_token() -> u32 {
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(1);
    ((nanos as u32) ^ ((nanos >> 32) as u32)).max(1)
}

pub fn page_name(page: u8) -> &'static str {
    match page {
        PAGE_POWER => "power",
        PAGE_FACE => "watch face",
        PAGE_GIF => "gif",
        PAGE_SPECTRUM => "spectrum",
        PAGE_ANSWERS => "answers",
        PAGE_PLAYER => "player",
        _ => "page",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A hub on `page` after hubtty showed `wanted`, tilting on or off.
    fn state(wanted: u8, page: u8, tilt: bool) -> State {
        let mut cfg = crate::look::tests::sample(); // pages 2-7 on, tilt on
        let m = crate::look::find_marker(&cfg).unwrap();
        cfg[m - 1] = tilt as u8;
        State { wanted: Some(wanted), page: Some(page), config: Some(cfg), ..Default::default() }
    }

    #[test]
    fn puts_the_page_back_only_with_tilting_off() {
        // woke on the animation with the face wanted: back to the face
        assert_eq!(Hub::should_put_back(&state(PAGE_FACE, PAGE_GIF, false)), Some(PAGE_FACE));
        // tilting on: the person moved it, leave it
        assert_eq!(Hub::should_put_back(&state(PAGE_FACE, PAGE_GIF, true)), None);
        // already there
        assert_eq!(Hub::should_put_back(&state(PAGE_FACE, PAGE_FACE, false)), None);
        // the wanted page is switched off in the tilt list
        let mut s = state(PAGE_FACE, PAGE_GIF, false);
        let m = crate::look::find_marker(s.config.as_ref().unwrap()).unwrap();
        s.config.as_mut().unwrap()[m + 1] &= !(1 << PAGE_FACE);
        assert_eq!(Hub::should_put_back(&s), None);
        // during an upload
        let mut s = state(PAGE_FACE, PAGE_GIF, false);
        s.progress = Some(Progress { what: "face".into(), done: 0, total: 1, state: "sending".into() });
        assert_eq!(Hub::should_put_back(&s), None);
    }
}

#[cfg(test)]
mod live_tests {
    /// Turns the hub's own Power page off in the pages tilting visits (the
    /// web tool never does), shows the watch face, and watches which page the
    /// hub is on for a few minutes, with the power face's ports being sent:
    /// cargo test --lib live_hide_power -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live_hide_power() {
        let _sender = crate::status::Sender::start(true, true, false, true, Default::default());
        let hub = super::Hub::start();
        for _ in 0..40 {
            if hub.snapshot().look.is_some() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
        println!("pages before: {:08b}", hub.snapshot().look.map(|l| l.pages).unwrap_or(0));
        let r = hub.change_config("power page off", |cfg| {
            let m = crate::look::find_marker(cfg).ok_or("no pages")?;
            cfg[m + 1] = (cfg[m + 1] & !(1 << 2)) | (1 << 3);
            Ok(())
        });
        println!("change: {r:?}");
        std::thread::sleep(std::time::Duration::from_secs(1));
        println!("pages after: {:08b}", hub.snapshot().look.map(|l| l.pages).unwrap_or(0));
        println!("show face: {:?}", hub.switch_page(super::PAGE_FACE));
        let mut last = None;
        for _ in 0..180 {
            hub.send(super::CMD_PAGE, &[0]);
            std::thread::sleep(std::time::Duration::from_secs(1));
            let page = hub.snapshot().page;
            if page != last {
                println!("on page {:?}", page.map(super::page_name));
                last = page;
            }
        }
    }

    /// Puts a face on the hub and runs hubtty's own sender with the power
    /// face's port mode on for a few minutes, like the app would:
    /// HUBTTY_FACE=path cargo test --lib live_power_face -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live_power_face() {
        let face = std::fs::read(std::env::var("HUBTTY_FACE").expect("HUBTTY_FACE")).unwrap();
        let sender = crate::status::Sender::start(true, true, false, true, Default::default());
        let hub = super::Hub::start();
        for _ in 0..40 {
            if hub.snapshot().info.is_some() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
        println!("upload: {:?}", hub.send_face(face));
        let mut last = None;
        for _ in 0..240 {
            let ports = sender.last.lock().unwrap().ports.clone();
            if ports != last {
                println!("{:?}", ports);
                last = ports;
            }
            std::thread::sleep(std::time::Duration::from_secs(1));
        }
    }

    /// Puts a face on the hub, shows it, and sends the real time, CPU and
    /// memory for a minute:
    /// HUBTTY_FACE=path cargo test --lib live_show_face -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live_show_face() {
        let face = std::fs::read(std::env::var("HUBTTY_FACE").expect("HUBTTY_FACE")).unwrap();
        let _sender = crate::status::Sender::start(true, true, false, false, Default::default());
        let hub = super::Hub::start();
        for _ in 0..40 {
            if hub.snapshot().info.is_some() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
        println!("upload: {:?}", hub.send_face(face));
        println!("show face: {:?}", hub.switch_page(super::PAGE_FACE));
        std::thread::sleep(std::time::Duration::from_secs(60));
        for l in hub.snapshot().log.iter().rev().take(10) {
            println!("log: {l}");
        }
    }

    /// Sends a test watch face and then status reports with chosen numbers,
    /// to see how the hub draws CPU, memory and the weekday (can they carry
    /// other things, like which ports are in use?).
    /// HUBTTY_FACE=path cargo test --lib live_port_test -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live_port_test() {
        let path = std::env::var("HUBTTY_FACE").expect("HUBTTY_FACE");
        let face = std::fs::read(path).unwrap();
        let hub = super::Hub::start();
        // status reports from the start, or the hub hides the watch face page
        let states: &[(u8, u8, u16, u8, u8, &str)] = &[
            (5, 255, 2026, 12, 2, "A: cpu 5, mem 255, Wednesday"),
            (1, 0, 2026, 11, 29, "B: cpu 1, mem 0, Sunday"),
            (100, 42, 2026, 12, 5, "C: cpu 100, mem 42, Saturday"),
        ];
        let started = std::time::Instant::now();
        let sender = std::thread::spawn(move || {
            let mut api = hidapi::HidApi::new().unwrap();
            let dev = crate::status::open_hub_for_tests(&mut api).expect("no HID");
            let mut seq = 0u16;
            let mut last = usize::MAX;
            while started.elapsed().as_secs() < 300 {
                let k = (started.elapsed().as_secs() / 30) as usize % states.len();
                let (cpu, memory, year, month, day, name) = states[k];
                if k != last {
                    println!("{:>4} s  {name}", started.elapsed().as_secs());
                    last = k;
                }
                let s = crate::protocol::Status { cpu, memory, ram_mb: 32768, year, month, day, hour: 12, minute: 34, second: 0 };
                let _ = dev.write(&crate::protocol::status_report(seq, &s));
                seq = seq.wrapping_add(1);
                std::thread::sleep(std::time::Duration::from_millis(500));
            }
        });
        for _ in 0..40 {
            if hub.snapshot().info.is_some() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
        println!("connected: {}", hub.snapshot().connected);
        println!("upload: {:?}", hub.send_face(face));
        sender.join().unwrap();
        for l in hub.snapshot().log.iter().rev() {
            println!("log: {l}");
        }
    }
}
