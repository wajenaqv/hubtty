// The HID side: the once-a-second status report (time, CPU, memory) that
// keeps the hub's watch face page on. This replaces HM Monitor.

use crate::protocol::{status_report, Status};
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
}

/// The last report, for the window.
#[derive(Clone, Serialize, Default)]
pub struct LastSent {
    pub connected: bool,
    pub time: String,
    pub cpu: u8,
    pub memory: u8,
}

#[derive(Clone)]
pub struct Sender {
    pub options: Arc<Options>,
    pub last: Arc<Mutex<LastSent>>,
}

impl Sender {
    pub fn start(cpu: bool, memory: bool) -> Sender {
        let s = Sender {
            options: Arc::new(Options { on: AtomicBool::new(true), cpu: AtomicBool::new(cpu), memory: AtomicBool::new(memory) }),
            last: Arc::default(),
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
        loop {
            thread::sleep(Duration::from_secs(1));
            if !self.options.on.load(Ordering::Relaxed) {
                device = None;
                self.last.lock().unwrap().connected = false;
                continue;
            }
            if device.is_none() {
                device = open_hub(&mut api);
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
            let status = Status {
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
            let report = status_report(seq, &status);
            seq = seq.wrapping_add(1);
            if dev.write(&report).is_err() {
                device = None; // unplugged: look for it again next second
                self.last.lock().unwrap().connected = false;
                continue;
            }
            *self.last.lock().unwrap() = LastSent { connected: true, time: now.format("%H:%M:%S").to_string(), cpu, memory };
        }
    }
}

fn open_hub(api: &mut hidapi::HidApi) -> Option<hidapi::HidDevice> {
    api.refresh_devices().ok()?;
    let info = api.device_list().find(|d| d.vendor_id() == VID && d.product_id() == PID && d.usage_page() == USAGE_PAGE)?;
    info.open_device(api).ok()
}
