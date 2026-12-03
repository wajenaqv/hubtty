// The HID side: the once-a-second status report (time, CPU, memory) that
// keeps the hub's watch face page on, and what's playing for its player
// page. This replaces HM Monitor.

use crate::media;
use crate::playerlook::{self, Layout, PlayerLook};
use crate::protocol::{self, packet, status_report, PlayState, Status, FIRST, LAST};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

const VID: u16 = 0xC019;
const PID: u16 = 0xB300;
/// The hub's vendor-defined HID collection (250-byte reports).
const USAGE_PAGE: u16 = 0xFFC0;

/// What to send, changed from Settings.
pub struct Options {
    pub on: AtomicBool,
    pub cpu: AtomicBool,
    pub memory: AtomicBool,
    /// what's playing, for the player page
    pub music: AtomicBool,
    /// the face on the hub is hubtty's power face: its CPU, memory and
    /// weekday slots show the ports instead (see ports_status)
    pub ports_face: AtomicBool,
}

/// The last report, for the window.
#[derive(Clone, Serialize, Default)]
pub struct LastSent {
    pub connected: bool,
    pub time: String,
    pub cpu: u8,
    pub memory: u8,
    /// what the player page was last sent (None: nothing playing, or not sending music)
    pub playing: Option<NowPlaying>,
    /// what's in the hub's ports (None: not known, e.g. not on Windows)
    pub ports: Option<crate::ports::Ports>,
}

/// What's playing, for the window.
#[derive(Clone, Serialize, Default)]
pub struct NowPlaying {
    pub title: String,
    pub artist: String,
    pub player: String,
    pub playing: bool,
    pub position_ms: u32,
    pub length_ms: u32,
}

#[derive(Clone)]
pub struct Sender {
    pub options: Arc<Options>,
    pub last: Arc<Mutex<LastSent>>,
    /// how the player page is dressed (changed from the window)
    pub look: Arc<Mutex<PlayerLook>>,
}

impl Sender {
    pub fn start(cpu: bool, memory: bool, music: bool, ports_face: bool, look: PlayerLook) -> Sender {
        let s = Sender {
            options: Arc::new(Options {
                on: AtomicBool::new(true),
                cpu: AtomicBool::new(cpu),
                memory: AtomicBool::new(memory),
                music: AtomicBool::new(music),
                ports_face: AtomicBool::new(ports_face),
            }),
            last: Arc::default(),
            look: Arc::new(Mutex::new(look)),
        };
        let t = s.clone();
        thread::spawn(move || t.run());
        s
    }

    fn run(&self) {
        let mut api = match hidapi::HidApi::new() {
            Ok(a) => a,
            Err(e) => {
                eprintln!("hidapi: {e}");
                return;
            }
        };
        let Ok(mut sys) = sysinfo::System::new() else { return };
        let mut device: Option<hidapi::HidDevice> = None;
        let mut seq: u16 = 0;
        let mut player = Player::default();
        let sound = crate::audio::Listener::start();
        let mut spectrum = Spectrum::default();
        let mut second: Option<std::time::Instant> = None;
        loop {
            // sound levels every tick; the time and the song once a second
            thread::sleep(Duration::from_millis(40));
            if second.is_some_and(|t| t.elapsed() < Duration::from_secs(1)) {
                let sending = self.options.on.load(Ordering::Relaxed) && self.options.music.load(Ordering::Relaxed);
                if let (true, Some(dev)) = (sending, device.as_ref()) {
                    if !spectrum.send(dev, &mut seq, sound.levels()) {
                        device = None;
                    }
                }
                continue;
            }
            second = Some(std::time::Instant::now());
            if !self.options.on.load(Ordering::Relaxed) {
                device = None;
                self.last.lock().unwrap().connected = false;
                continue;
            }
            if device.is_none() {
                device = open_hub(&mut api);
                player = Player::default(); // a new connection: send the song again
                spectrum = Spectrum::default();
            }
            let Some(dev) = device.as_ref() else {
                self.last.lock().unwrap().connected = false;
                continue;
            };

            sys.refresh_cpu_usage();
            sys.refresh_memory();
            let cpu = if self.options.cpu.load(Ordering::Relaxed) { sys.global_cpu_usage().round().clamp(0.0, 100.0) as u8 } else { 0 };
            let total = sys.total_memory().max(1);
            let memory = if self.options.memory.load(Ordering::Relaxed) { ((100 * sys.used_memory()) / total) as u8 } else { 0 };
            let now = chrono::Local::now();
            use chrono::{Datelike, Timelike};
            let mut status = Status {
                cpu,
                memory,
                ram_mb: (total / (1024 * 1024)) as u32,
                year: now.year() as u16,
                month: now.month() as u8,
                day: now.day() as u8,
                hour: now.hour() as u8,
                minute: now.minute() as u8,
                second: now.second() as u8,
            };
            let ports = crate::ports::now();
            if self.options.ports_face.load(Ordering::Relaxed) {
                if let Some(p) = &ports {
                    ports_status(&mut status, p);
                }
            }
            let report = status_report(seq, &status);
            seq = seq.wrapping_add(1);
            if dev.write(&report).is_err() {
                device = None; // unplugged: look for it again next second
                self.last.lock().unwrap().connected = false;
                continue;
            }
            let look = *self.look.lock().unwrap();
            if self.options.music.load(Ordering::Relaxed) && !player.send(dev, &mut seq, look) {
                device = None;
                self.last.lock().unwrap().connected = false;
                continue;
            }
            *self.last.lock().unwrap() = LastSent { connected: true, time: now.format("%H:%M:%S").to_string(), cpu, memory, playing: if self.options.music.load(Ordering::Relaxed) { player.shown.clone() } else { None }, ports };
        }
    }
}

/// The power face has no CPU, memory or date on it: those slots draw the
/// ports instead, with pictures for 0 (empty) and 1 (in use). The hub draws
/// CPU and memory as plain numbers (capped at 100) and the weekday from the
/// date, so: CPU = the top port, memory = the bottom one, and a Sunday or a
/// Monday = the left one. Checked on the hub with live_port_test (hub.rs).
pub fn ports_status(s: &mut Status, p: &crate::ports::Ports) {
    s.cpu = p.top.is_some() as u8;
    s.memory = p.bottom.is_some() as u8;
    // 2026-11-29 was a Sunday, 2026-11-30 a Monday
    (s.year, s.month, s.day) = (2026, 11, if p.left.is_some() { 30 } else { 29 });
}

fn open_hub(api: &mut hidapi::HidApi) -> Option<hidapi::HidDevice> {
    api.refresh_devices().ok()?;
    let info = api.device_list().find(|d| d.vendor_id() == VID && d.product_id() == PID && d.usage_page() == USAGE_PAGE)?;
    info.open_device(api).ok()
}

/// The player page's side: the state every second, the title, artist and
/// cover when the song changes (and every half minute, in case the hub
/// missed them).
#[derive(Default)]
struct Player {
    song: Option<(String, String, String)>,
    transfer: u8,
    sent_at: Option<std::time::Instant>,
    /// the last song sent, for the window
    shown: Option<NowPlaying>,
    /// the look it was sent in (a new one sends it all again)
    look: Option<PlayerLook>,
}

impl Player {
    /// Sends what's playing, dressed as `look`; false when the hub stopped answering
    fn send(&mut self, dev: &hidapi::HidDevice, seq: &mut u16, look: PlayerLook) -> bool {
        let now = media::now().unwrap_or_default();
        self.shown = (now.state() != PlayState::Nothing).then(|| NowPlaying {
            title: now.title.clone(),
            artist: now.artist.clone(),
            player: now.player.clone(),
            playing: now.state() == PlayState::Playing,
            position_ms: now.position_ms,
            length_ms: now.length_ms,
        });
        let mut write = |kind: u8, transfer: u8, piece: u8, data: &[u8]| {
            let r = packet(kind, transfer, piece, *seq, data);
            *seq = seq.wrapping_add(1);
            dev.write(&r).is_ok()
        };
        let stale = self.sent_at.is_none_or(|t| t.elapsed().as_secs() >= 30);
        if self.song.as_ref() != Some(&now.song()) || self.look != Some(look) || stale {
            self.song = Some(now.song());
            self.look = Some(look);
            self.sent_at = Some(std::time::Instant::now());
            let (tw, th) = protocol::TITLE_SIZE;
            let (aw, ah) = protocol::ARTIST_SIZE;
            let (sw, sh) = protocol::STRIP_SIZE;
            let standing = look.stand != playerlook::Stand::Lying;
            let (title, artist, strip) = match look.layout {
                // standing up: upright words in the strip, which is then a
                // column down one side (sh wide, sw tall), turned to fit
                Layout::Words if standing => (
                    vec![0; tw * th],
                    vec![0; aw * ah],
                    playerlook::turn(&playerlook::upright_words(&now.title, &now.artist, sh, sw, |w, cw, lh, size| media::text(w, cw, lh, size as i32, look.font, false)), sh, sw, 1, look.stand),
                ),
                // the top boxes blank; a big title and the artist across the bottom
                Layout::Strip | Layout::Words => (
                    vec![0; tw * th],
                    vec![0; aw * ah],
                    playerlook::stack(sw, sh, &[(0, &media::text(&now.title, sw, 34, 24, look.font, true)), (36, &media::text(&now.artist, sw, 22, 14, look.font, true))]),
                ),
                layout => {
                    let centre = layout == Layout::Centred;
                    (media::text(&now.title, tw, th, 21, look.font, centre), media::text(&now.artist, aw, ah, 12, look.font, centre), vec![0; sw * sh])
                }
            };
            for (line, w, greys) in [(protocol::TEXT_TITLE, tw, title), (protocol::TEXT_ARTIST, aw, artist), (protocol::TEXT_STRIP, sw, strip)] {
                self.transfer = self.transfer.wrapping_add(1);
                for (piece, data) in protocol::text_pieces(line, w, &greys) {
                    if !write(protocol::KIND_TEXT, self.transfer, piece, &data) {
                        return false;
                    }
                }
            }
            let side = protocol::COVER_SIDE;
            let cover = if now.state() == PlayState::Nothing { None } else { media::cover() };
            let cover = cover.map(|c| playerlook::turn(&playerlook::style_cover(&c, look.cover), side, side, 3, look.stand));
            let cover = playerlook::to_565(&cover.unwrap_or_else(|| vec![0; side * side * 3]));
            self.transfer = self.transfer.wrapping_add(1);
            for (piece, data) in protocol::cover_pieces(&cover) {
                if !write(protocol::KIND_COVER, self.transfer, piece, &data) {
                    return false;
                }
            }
        }
        // hide_time: no length or position, in case the hub then leaves out
        // its own bar and times
        let (position_ms, length_ms) = if look.hide_time { (0, 0) } else { (now.position_ms, now.length_ms) };
        write(protocol::KIND_PLAYING, 0, FIRST | LAST, &protocol::playing_data(now.state(), position_ms, length_ms))
    }
}

/// The spectrum page's side: sound levels while something plays, and one
/// quiet frame when it stops, so the bars fall.
#[derive(Default)]
struct Spectrum {
    frame: u32,
    loud: bool,
}

impl Spectrum {
    fn send(&mut self, dev: &hidapi::HidDevice, seq: &mut u16, levels: Option<(u32, Vec<u16>)>) -> bool {
        let bins = match levels {
            Some((_, bins)) => {
                self.loud = true;
                bins
            }
            None if self.loud => {
                self.loud = false;
                vec![0; crate::audio::BINS]
            }
            None => return true,
        };
        self.frame = self.frame.wrapping_add(1);
        for (piece, data) in protocol::spectrum_pieces(self.frame, &bins) {
            let r = packet(protocol::KIND_SPECTRUM, self.frame as u8, piece, *seq, &data);
            *seq = seq.wrapping_add(1);
            if dev.write(&r).is_err() {
                return false;
            }
        }
        true
    }
}

#[cfg(test)]
mod tests {
    /// How many HID reports a second the hub takes (sends harmless status
    /// reports): cargo test --lib live_hid_rate -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live_hid_rate() {
        let mut api = hidapi::HidApi::new().unwrap();
        let Some(dev) = super::open_hub(&mut api) else { return println!("no hub") };
        let s = crate::protocol::Status { cpu: 0, memory: 0, ram_mb: 0, year: 2026, month: 11, day: 30, hour: 0, minute: 0, second: 0 };
        let t = std::time::Instant::now();
        let n = 300;
        for i in 0..n {
            dev.write(&crate::protocol::status_report(i as u16, &s)).unwrap();
        }
        let secs = t.elapsed().as_secs_f64();
        println!("{n} reports in {secs:.3} s: {:.0} a second ({:.2} ms each)", n as f64 / secs, secs * 1000.0 / n as f64);
    }
}

#[cfg(test)]
pub fn open_hub_for_tests(api: &mut hidapi::HidApi) -> Option<hidapi::HidDevice> {
    open_hub(api)
}
