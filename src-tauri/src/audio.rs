// Sound levels for the hub's spectrum page: what the speakers play (never
// the microphone), as 513 frequency bins of a 1024-sample FFT, the way HM
// Monitor sent them (docs/protocol.md, kind 0x20). Nothing is recorded or
// kept: only the last 1024 samples, in memory, turned into bar heights.

use std::sync::{Arc, Mutex};
use std::time::Instant;

pub const FFT_SIZE: usize = 1024;
pub const BINS: usize = FFT_SIZE / 2 + 1;

/// The newest samples (mono), shared between the capture thread and the sender.
#[derive(Default)]
struct Ring {
    samples: Vec<f32>,
    next: usize,
    rate: u32,
    /// when sound last arrived (Windows sends nothing at all while it's quiet)
    heard: Option<Instant>,
}

#[derive(Clone, Default)]
pub struct Listener {
    ring: Arc<Mutex<Ring>>,
}

impl Listener {
    /// Starts listening to the default speakers on its own thread.
    pub fn start() -> Listener {
        let l = Listener::default();
        #[cfg(windows)]
        {
            let ring = l.ring.clone();
            std::thread::spawn(move || win::listen(ring));
        }
        l
    }

    /// The sample rate and the bins, or None while nothing plays.
    pub fn levels(&self) -> Option<(u32, Vec<u16>)> {
        let r = self.ring.lock().unwrap();
        if r.samples.len() < FFT_SIZE || r.heard.is_none_or(|t| t.elapsed().as_millis() > 300) {
            return None;
        }
        // oldest to newest
        let n = r.samples.len();
        let last: Vec<f32> = (0..FFT_SIZE).map(|i| r.samples[(r.next + n - FFT_SIZE + i) % n]).collect();
        let rate = r.rate;
        drop(r);
        Some((rate, spectrum(&last)))
    }
}

/// HM Monitor's bins: Hann window, FFT, each bin's amplitude (a full-scale
/// sine = 1), capped at 1, as 0..65535.
pub fn spectrum(samples: &[f32]) -> Vec<u16> {
    assert_eq!(samples.len(), FFT_SIZE);
    let mut re = vec![0f32; FFT_SIZE];
    let mut im = vec![0f32; FFT_SIZE];
    let mut window_sum = 0f64;
    for (i, s) in samples.iter().enumerate() {
        let w = 0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / (FFT_SIZE - 1) as f64).cos();
        window_sum += w;
        re[i] = s * w as f32;
    }
    fft(&mut re, &mut im);
    (0..BINS)
        .map(|k| {
            let scale = if k == 0 || k == BINS - 1 { 1.0 } else { 2.0 };
            let a = (re[k] as f64).hypot(im[k] as f64) * scale / window_sum;
            (a.clamp(0.0, 1.0) * 65535.0 + 0.5) as u16
        })
        .collect()
}

/// In-place radix-2 FFT (the length must be a power of two).
fn fft(re: &mut [f32], im: &mut [f32]) {
    let n = re.len();
    // put the samples in bit-reversed order
    let mut j = 0;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j |= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2;
    while len <= n {
        let angle = -2.0 * std::f32::consts::PI / len as f32;
        for start in (0..n).step_by(len) {
            for k in 0..len / 2 {
                let (wr, wi) = ((angle * k as f32).cos(), (angle * k as f32).sin());
                let (a, b) = (start + k, start + k + len / 2);
                let tr = re[b] * wr - im[b] * wi;
                let ti = re[b] * wi + im[b] * wr;
                re[b] = re[a] - tr;
                im[b] = im[a] - ti;
                re[a] += tr;
                im[a] += ti;
            }
        }
        len <<= 1;
    }
}

#[cfg(windows)]
mod win {
    use super::*;
    use std::time::Duration;
    use windows::Win32::Media::Audio::*;
    use windows::Win32::System::Com::*;

    /// Listens forever, starting again when the speakers change or fail.
    pub fn listen(ring: Arc<Mutex<Ring>>) {
        // SAFETY: COM for this thread, once, before any COM call
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        loop {
            if let Err(e) = capture(&ring) {
                eprintln!("audio: {e}");
            }
            ring.lock().unwrap().heard = None;
            std::thread::sleep(Duration::from_secs(2));
        }
    }

    fn default_id(en: &IMMDeviceEnumerator) -> Option<String> {
        // SAFETY: COM calls on a live enumerator; the id string is ours to free
        unsafe {
            let dev = en.GetDefaultAudioEndpoint(eRender, eConsole).ok()?;
            let id = dev.GetId().ok()?;
            let s = id.to_string().ok();
            CoTaskMemFree(Some(id.0 as _));
            s
        }
    }

    /// Captures the default speakers' sound until they change; Ok(()) then.
    fn capture(ring: &Arc<Mutex<Ring>>) -> windows::core::Result<()> {
        // SAFETY: WASAPI calls in the documented order; the mix format is
        // read, used for Initialize and freed here; GetBuffer's memory is
        // read only between GetBuffer and ReleaseBuffer, `frames * channels`
        // 32-bit floats (the shared-mode mix format).
        unsafe {
            let en: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let id = default_id(&en);
            let dev = en.GetDefaultAudioEndpoint(eRender, eConsole)?;
            let client: IAudioClient = dev.Activate(CLSCTX_ALL, None)?;
            let fmt = client.GetMixFormat()?;
            let (channels, rate, bits) = ((*fmt).nChannels.max(1) as usize, (*fmt).nSamplesPerSec, (*fmt).wBitsPerSample);
            let init = client.Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK, 10_000_000, 0, fmt, None);
            CoTaskMemFree(Some(fmt as _));
            init?;
            if bits != 32 {
                return Err(windows::core::Error::new(windows::core::HRESULT(-1), "the speakers' format isn't 32-bit float"));
            }
            let cap: IAudioCaptureClient = client.GetService()?;
            client.Start()?;
            {
                let mut r = ring.lock().unwrap();
                r.samples = vec![0.0; FFT_SIZE * 2];
                r.next = 0;
                r.rate = rate;
            }
            let mut checked = Instant::now();
            loop {
                std::thread::sleep(Duration::from_millis(10));
                loop {
                    if cap.GetNextPacketSize()? == 0 {
                        break;
                    }
                    let mut data: *mut u8 = std::ptr::null_mut();
                    let (mut frames, mut flags) = (0u32, 0u32);
                    cap.GetBuffer(&mut data, &mut frames, &mut flags, None, None)?;
                    let silent = flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0;
                    {
                        let mut r = ring.lock().unwrap();
                        let samples = if silent || data.is_null() { &[][..] } else { std::slice::from_raw_parts(data as *const f32, frames as usize * channels) };
                        let n = r.samples.len();
                        for f in 0..frames as usize {
                            let v = if samples.is_empty() { 0.0 } else { samples[f * channels..(f + 1) * channels].iter().sum::<f32>() / channels as f32 };
                            let i = r.next;
                            r.samples[i] = v;
                            r.next = (i + 1) % n;
                        }
                        if !silent && frames > 0 {
                            r.heard = Some(Instant::now());
                        }
                    }
                    cap.ReleaseBuffer(frames)?;
                }
                // follow the speakers when Windows switches to others
                if checked.elapsed().as_secs() >= 2 {
                    checked = Instant::now();
                    if default_id(&en) != id {
                        let _ = client.Stop();
                        return Ok(());
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sine_lands_in_its_bin() {
        // half-scale sine exactly on bin 64
        let s: Vec<f32> = (0..FFT_SIZE).map(|i| 0.5 * (2.0 * std::f32::consts::PI * 64.0 * i as f32 / FFT_SIZE as f32).sin()).collect();
        let b = spectrum(&s);
        assert_eq!(b.len(), BINS);
        assert!((b[64] as i32 - 32767).abs() < 700, "bin 64 = {}", b[64]);
        assert!(b[200] < 50, "bin 200 = {}", b[200]);
    }

    /// Prints the loudest bins of what plays now (play something first):
    /// cargo test --lib live_audio -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live_audio() {
        let l = Listener::start();
        std::thread::sleep(std::time::Duration::from_millis(800));
        match l.levels() {
            None => println!("nothing playing"),
            Some((rate, b)) => {
                let top = b.iter().enumerate().max_by_key(|(_, v)| **v).unwrap();
                println!("{rate} Hz, loudest bin {} ({} Hz) = {}", top.0, top.0 as u32 * rate / FFT_SIZE as u32, top.1);
            }
        }
    }
}
