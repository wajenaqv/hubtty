// What's playing, for the hub's player page. Read from the list behind
// Windows' media flyout (any player that reports to Windows: Spotify,
// browsers, Media Player, ...). Nothing leaves this computer: it goes to the
// hub over USB and nowhere else.
//
// The hub can't draw text itself: the title and artist go as small pictures
// of 2-bit greys, drawn here with GDI at 4x and averaged down (as HM Monitor
// did), and the cover as a 100x100 RGB565 picture.

use crate::protocol::{PlayState, COVER_SIDE};

/// One look at what's playing.
#[derive(Clone, Default, PartialEq)]
pub struct Playing {
    pub title: String,
    pub artist: String,
    pub state: Option<PlayState>,
    pub position_ms: u32,
    pub length_ms: u32,
    /// Which player, to tell songs with the same name apart
    pub player: String,
}

impl Playing {
    pub fn state(&self) -> PlayState {
        self.state.unwrap_or(PlayState::Nothing)
    }
    /// What has to be sent again when it changes (not the position)
    pub fn song(&self) -> (String, String, String) {
        (self.player.clone(), self.title.clone(), self.artist.clone())
    }
}

#[cfg(windows)]
pub use win::{cover, now, text};

#[cfg(not(windows))]
pub fn now() -> Option<Playing> {
    None
}
#[cfg(not(windows))]
pub fn cover() -> Option<Vec<u8>> {
    None
}
#[cfg(not(windows))]
pub fn text(s: &str, w: usize, h: usize, size: i32, _: crate::playerlook::Font, centre: bool) -> Vec<u8> {
    crate::playerlook::pixel_text(s, w, h, size as usize, centre)
}

#[cfg(windows)]
mod win {
    use super::*;
    use std::cell::RefCell;
    use std::time::{SystemTime, UNIX_EPOCH};
    use windows::Graphics::Imaging::{BitmapAlphaMode, BitmapDecoder, BitmapInterpolationMode, BitmapPixelFormat, BitmapTransform, ColorManagementMode, ExifOrientationMode};
    use windows::Media::Control::{GlobalSystemMediaTransportControlsSession as Session, GlobalSystemMediaTransportControlsSessionManager as Manager, GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status};

    thread_local! {
        // asking Windows for the manager takes a moment: once per thread
        static MANAGER: RefCell<Option<Manager>> = const { RefCell::new(None) };
    }

    fn manager() -> Option<Manager> {
        MANAGER.with(|m| {
            let mut m = m.borrow_mut();
            if m.is_none() {
                *m = Manager::RequestAsync().and_then(|op| op.get()).ok();
            }
            m.clone()
        })
    }

    /// The player Windows shows in its flyout, else the first one playing
    fn session() -> Option<Session> {
        let m = manager()?;
        if let Ok(s) = m.GetCurrentSession() {
            return Some(s);
        }
        let list = m.GetSessions().ok()?;
        (0..list.Size().unwrap_or(0)).filter_map(|i| list.GetAt(i).ok()).next()
    }

    /// 100 ns ticks since 1601 (Windows' DateTime), now
    fn ticks_now() -> i64 {
        let unix = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos() as i64 / 100).unwrap_or(0);
        unix + 116_444_736_000_000_000
    }

    pub fn now() -> Option<Playing> {
        let s = session()?;
        let props = s.TryGetMediaPropertiesAsync().ok()?.get().ok()?;
        let title = props.Title().map(|h| h.to_string()).unwrap_or_default();
        if title.trim().is_empty() {
            return None; // a player with nothing loaded
        }
        let state = match s.GetPlaybackInfo().and_then(|p| p.PlaybackStatus()) {
            Ok(Status::Playing) => PlayState::Playing,
            Ok(Status::Paused) => PlayState::Paused,
            _ => PlayState::Nothing,
        };
        let (mut position_ms, mut length_ms) = (0, 0);
        if let Ok(t) = s.GetTimelineProperties() {
            let start = t.StartTime().map(|d| d.Duration).unwrap_or(0);
            let end = t.EndTime().map(|d| d.Duration).unwrap_or(0);
            let mut pos = t.Position().map(|d| d.Duration).unwrap_or(0) - start;
            // the position is as of LastUpdatedTime: add what has played since
            let updated = t.LastUpdatedTime().map(|d| d.UniversalTime).unwrap_or(0);
            if state == PlayState::Playing && updated > 0 {
                pos += (ticks_now() - updated).max(0);
            }
            if end > start {
                let len = end - start;
                length_ms = (len / 10_000).min(u32::MAX as i64) as u32;
                position_ms = (pos.clamp(0, len) / 10_000) as u32;
            }
        }
        Some(Playing {
            title,
            artist: props.Artist().map(|h| h.to_string()).unwrap_or_default(),
            state: Some(state),
            position_ms,
            length_ms,
            player: s.SourceAppUserModelId().map(|h| h.to_string()).unwrap_or_default(),
        })
    }

    /// The cover fitted into 100x100 (black round it), as RGB, 3 bytes a pixel
    pub fn cover() -> Option<Vec<u8>> {
        let s = session()?;
        let props = s.TryGetMediaPropertiesAsync().ok()?.get().ok()?;
        let stream = props.Thumbnail().ok()?.OpenReadAsync().ok()?.get().ok()?;
        let decoder = BitmapDecoder::CreateAsync(&stream).ok()?.get().ok()?;
        let (w, h) = (decoder.PixelWidth().ok()?.max(1), decoder.PixelHeight().ok()?.max(1));
        let side = COVER_SIDE as u32;
        let (sw, sh) = if w >= h { (side, (h * side / w).max(1)) } else { ((w * side / h).max(1), side) };
        let t = BitmapTransform::new().ok()?;
        t.SetScaledWidth(sw).ok()?;
        t.SetScaledHeight(sh).ok()?;
        t.SetInterpolationMode(BitmapInterpolationMode::Fant).ok()?;
        let data = decoder
            .GetPixelDataTransformedAsync(BitmapPixelFormat::Bgra8, BitmapAlphaMode::Ignore, &t, ExifOrientationMode::RespectExifOrientation, ColorManagementMode::DoNotColorManage)
            .ok()?
            .get()
            .ok()?;
        let bgra = data.DetachPixelData().ok()?;
        let (sw, sh) = (sw as usize, sh as usize);
        if bgra.len() < sw * sh * 4 {
            return None;
        }
        let mut out = vec![0u8; COVER_SIDE * COVER_SIDE * 3];
        let (ox, oy) = ((COVER_SIDE - sw) / 2, (COVER_SIDE - sh) / 2);
        for y in 0..sh {
            for x in 0..sw {
                let p = &bgra[(y * sw + x) * 4..];
                let o = ((oy + y) * COVER_SIDE + ox + x) * 3;
                out[o..o + 3].copy_from_slice(&[p[2], p[1], p[0]]);
            }
        }
        Some(out)
    }

    /// JetBrains Mono, bundled (fonts/OFL.txt), made known to GDI for this
    /// process only, once
    fn load_fonts() {
        use std::sync::Once;
        static ONCE: Once = Once::new();
        ONCE.call_once(|| {
            for data in [&include_bytes!("../fonts/JetBrainsMono-Bold.ttf")[..], &include_bytes!("../fonts/JetBrainsMono-Medium.ttf")[..]] {
                let mut count = 0u32;
                // SAFETY: GDI copies the font data; the pointer and length
                // describe a static byte array
                unsafe {
                    windows_sys::Win32::Graphics::Gdi::AddFontMemResourceEx(data.as_ptr() as _, data.len() as u32, std::ptr::null(), &mut count);
                }
            }
        });
    }

    /// One line of text, `size` px tall letters, in `font`, centred (both
    /// ways) or from the left, cut with "…" if too long, as w x h greys 0..3.
    pub fn text(s: &str, w: usize, h: usize, size: i32, font: crate::playerlook::Font, centre: bool) -> Vec<u8> {
        use crate::playerlook::Font;
        use windows_sys::Win32::Foundation::RECT;
        use windows_sys::Win32::Graphics::Gdi::*;
        if font == Font::Pixel {
            return crate::playerlook::pixel_text(s, w, h, size as usize, centre);
        }
        load_fonts();
        let (face, weight) = match font {
            Font::Segoe => ("Segoe UI", 600),
            Font::Monolight => ("JetBrains Mono", 500),
            _ => ("JetBrains Mono", 700),
        };
        const K: usize = 4; // drawn this many times bigger, then averaged
        let (bw, bh) = (w * K, h * K);
        let mut out = vec![0u8; w * h];
        if s.is_empty() {
            return out;
        }
        // SAFETY: plain GDI calls on objects made and freed here; `bits` is
        // the DIB section's memory, bw * bh 32-bit pixels, valid until
        // DeleteObject(bmp).
        unsafe {
            let dc = CreateCompatibleDC(std::ptr::null_mut());
            if dc.is_null() {
                return out;
            }
            let mut info: BITMAPINFO = std::mem::zeroed();
            info.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
            info.bmiHeader.biWidth = bw as i32;
            info.bmiHeader.biHeight = -(bh as i32); // top row first
            info.bmiHeader.biPlanes = 1;
            info.bmiHeader.biBitCount = 32;
            info.bmiHeader.biCompression = BI_RGB;
            let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
            let bmp = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, std::ptr::null_mut(), 0);
            if bmp.is_null() || bits.is_null() {
                DeleteDC(dc);
                return out;
            }
            let old_bmp = SelectObject(dc, bmp);
            let face: Vec<u16> = format!("{face}\0").encode_utf16().collect();
            let font = CreateFontW(-(size * K as i32), 0, 0, 0, weight, 0, 0, 0, DEFAULT_CHARSET as u32, OUT_DEFAULT_PRECIS as u32, CLIP_DEFAULT_PRECIS as u32, ANTIALIASED_QUALITY as u32, 0, face.as_ptr());
            let old_font = SelectObject(dc, font);
            SetTextColor(dc, 0x00FF_FFFF);
            SetBkMode(dc, TRANSPARENT as _);
            let mut wide: Vec<u16> = s.encode_utf16().collect();
            let mut rect = RECT { left: 0, top: 0, right: bw as i32, bottom: bh as i32 };
            let across = if centre { DT_CENTER } else { DT_LEFT };
            DrawTextW(dc, wide.as_mut_ptr(), wide.len() as i32, &mut rect, across | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_END_ELLIPSIS);
            GdiFlush();
            let px = std::slice::from_raw_parts(bits as *const u8, bw * bh * 4);
            for y in 0..h {
                for x in 0..w {
                    let mut sum = 0u32;
                    for dy in 0..K {
                        let row = (y * K + dy) * bw;
                        for dx in 0..K {
                            let p = (row + x * K + dx) * 4;
                            sum += px[p] as u32 + px[p + 1] as u32 + px[p + 2] as u32;
                        }
                    }
                    // average brightness 0..255 -> 0..3, rounded
                    let avg = sum / (3 * (K * K) as u32);
                    out[y * w + x] = ((avg * 3 + 127) / 255).min(3) as u8;
                }
            }
            SelectObject(dc, old_font);
            DeleteObject(font);
            SelectObject(dc, old_bmp);
            DeleteObject(bmp);
            DeleteDC(dc);
        }
        out
    }
}

#[cfg(test)]
mod tests {
    /// Prints what Windows says is playing and draws the title as characters
    /// (play something first): cargo test --lib live_media -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live_media() {
        let t = std::time::Instant::now();
        let p = super::now();
        println!("read in {:?}", t.elapsed());
        let Some(p) = p else { return println!("nothing playing") };
        println!("{:?} {}/{} ms, {} chars title, {} chars artist", p.state(), p.position_ms, p.length_ms, p.title.chars().count(), p.artist.chars().count());
        let (w, h) = crate::protocol::TITLE_SIZE;
        let g = super::text(&p.title, w, h, 21, crate::playerlook::Font::Mono, true);
        for y in 0..h {
            println!("{}", (0..w).map(|x| [' ', '.', '+', '#'][g[y * w + x] as usize]).collect::<String>());
        }
        let t = std::time::Instant::now();
        println!("cover: {:?} bytes in {:?}", super::cover().map(|c| c.len()), t.elapsed());
    }
}
