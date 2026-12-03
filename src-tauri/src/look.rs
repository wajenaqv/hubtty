// The parts of the hub's settings that change how its own pages look
// (docs/protocol.md, "Settings"). The settings are one blob covering
// everything; hubtty reads these fields from the blob the hub sent and
// writes back only these bytes, leaving the rest as the hub had it.

use serde::{Deserialize, Serialize};

// Fixed positions at the start of the blob
const BACKGROUND: usize = 1; // 128 + a bit per page that shows the user's GIF behind it
const DIRECTION: usize = 4;
const BRIGHTNESS: usize = 5;
const SLEEP_WITH_PC: usize = 6;
const SPECTRUM_STYLE: usize = 14; // 1..=5
const GLITCH: usize = 15;

// Around the pages marker (find_marker): power style and tilt just before
// it; after the marker, the enabled pages, their order (6), then parallax
// and keyboard ice, each its own marker value.
const PAGES_MARKER: u8 = 166;
const PARALLAX_OFF: u8 = 176;
const PARALLAX_ON: u8 = 177;
const ICE_OFF: u8 = 192;
const ICE_ON: u8 = 193;

/// Which pages show the user's GIF behind them (the background byte's bits).
pub const BG_POWER: u8 = 1;
pub const BG_PLAYER: u8 = 4;
pub const BG_SPECTRUM: u8 = 8;
pub const BG_FACE: u8 = 16;

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
pub struct Look {
    /// Pages tilting steps through (bit = page number, 2..=7).
    pub pages: u8,
    /// Pages with the user's GIF behind them (BG_* bits).
    pub background: u8,
    pub brightness: u8,
    /// 0 normal, 1 upside down
    pub direction: u8,
    pub sleep_with_pc: bool,
    /// 1 continuous, 2 VU meter, 3 bars, 4 characters, 5 symmetric
    pub spectrum_style: u8,
    /// 0 or 1
    pub power_style: u8,
    pub tilt: bool,
    pub glitch: bool,
    /// None when this firmware doesn't have it
    pub parallax: Option<bool>,
    pub keyboard_ice: Option<bool>,
}

/// Where the page settings start: the marker byte, followed by the enabled
/// pages and the six pages in order (each of 2..=7 once).
pub fn find_marker(cfg: &[u8]) -> Option<usize> {
    (0..cfg.len().saturating_sub(7)).rev().find(|&i| {
        if cfg[i] != PAGES_MARKER || i < 2 {
            return false;
        }
        let mut order: Vec<u8> = cfg[i + 2..i + 8].to_vec();
        order.sort_unstable();
        order == [2, 3, 4, 5, 6, 7]
    })
}

pub fn read(cfg: &[u8]) -> Option<Look> {
    if cfg.len() < 17 || cfg[BACKGROUND] & 0xC0 != 0x80 {
        return None;
    }
    let m = find_marker(cfg)?;
    let after = |k: usize, off: u8, on: u8| cfg.get(m + 8 + k).and_then(|&b| if b == on { Some(true) } else if b == off { Some(false) } else { None });
    let parallax = after(0, PARALLAX_OFF, PARALLAX_ON);
    Some(Look {
        pages: cfg[m + 1],
        background: cfg[BACKGROUND] & 63,
        brightness: cfg[BRIGHTNESS],
        direction: cfg[DIRECTION],
        sleep_with_pc: cfg[SLEEP_WITH_PC] != 0,
        spectrum_style: cfg[SPECTRUM_STYLE],
        power_style: cfg[m - 2],
        tilt: cfg[m - 1] != 0,
        glitch: cfg[GLITCH] != 0,
        parallax,
        // keyboard ice only follows parallax
        keyboard_ice: parallax.and(after(1, ICE_OFF, ICE_ON)),
    })
}

/// Writes `look` into the hub's blob, field by field, in the hub's ranges.
pub fn apply(cfg: &mut [u8], look: &Look) -> Result<(), String> {
    let m = find_marker(cfg).ok_or("this firmware doesn't have these settings")?;
    let before = read(cfg).ok_or("the hub's settings look different from what hubtty knows")?;
    cfg[BACKGROUND] = 0x80 | (look.background & (BG_POWER | BG_PLAYER | BG_SPECTRUM | BG_FACE | 2 | 32));
    cfg[BRIGHTNESS] = look.brightness.min(100);
    cfg[DIRECTION] = look.direction.min(1);
    cfg[SLEEP_WITH_PC] = look.sleep_with_pc as u8;
    cfg[SPECTRUM_STYLE] = look.spectrum_style.clamp(1, 5);
    cfg[GLITCH] = look.glitch as u8;
    cfg[m - 2] = look.power_style.min(1);
    cfg[m - 1] = look.tilt as u8;
    // Power (page 2) can be off: the web tool never allows it, but the hub
    // takes it (tried 2026-11-30), for hubtty's own power face in its place.
    // With no page at all the hub would have nothing to show, so then Power.
    cfg[m + 1] = look.pages & 0b1111_1100;
    if cfg[m + 1] == 0 {
        cfg[m + 1] = 1 << 2;
    }
    if let (Some(on), Some(_)) = (look.parallax, before.parallax) {
        cfg[m + 8] = if on { PARALLAX_ON } else { PARALLAX_OFF };
    }
    if let (Some(on), Some(_)) = (look.keyboard_ice, before.keyboard_ice) {
        cfg[m + 9] = if on { ICE_ON } else { ICE_OFF };
    }
    Ok(())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A made-up blob with the same layout as the hub's.
    pub(crate) fn sample() -> Vec<u8> {
        let mut c = vec![1, 0x80 | BG_POWER, 0, 2, 0, 50, 1, 0, 0, 0, 0, 0, 2, 9, 1, 0, 0];
        c.extend(std::iter::repeat_n(0x11, 40)); // EQ and the rest
        c.extend([0, 1, 0, 1]); // load power, branch light, power style, tilt
        c.extend([166, 252, 2, 4, 7, 5, 3, 6, 177, 192]);
        c.extend([9, 9, 9]); // newer fields hubtty doesn't know
        c
    }

    #[test]
    fn reads_the_fields() {
        let l = read(&sample()).unwrap();
        assert_eq!(l.pages, 252);
        assert_eq!(l.background, BG_POWER);
        assert_eq!(l.brightness, 50);
        assert_eq!(l.spectrum_style, 1);
        assert_eq!(l.power_style, 0);
        assert!(l.tilt && l.sleep_with_pc && !l.glitch);
        assert_eq!(l.parallax, Some(true));
        assert_eq!(l.keyboard_ice, Some(false));
    }

    #[test]
    fn writes_only_its_fields() {
        let before = sample();
        let mut cfg = before.clone();
        let mut l = read(&cfg).unwrap();
        l.pages &= !(1 << 6); // answers off
        l.background = BG_POWER | BG_SPECTRUM;
        l.spectrum_style = 3;
        l.power_style = 1;
        l.glitch = true;
        l.keyboard_ice = Some(true);
        apply(&mut cfg, &l).unwrap();
        assert_eq!(read(&cfg).unwrap(), l);
        let changed: Vec<usize> = (0..cfg.len()).filter(|&i| cfg[i] != before[i]).collect();
        let m = find_marker(&cfg).unwrap();
        assert_eq!(changed, vec![1, 14, 15, m - 2, m + 1, m + 9]);
    }

    #[test]
    fn keeps_power_on_and_values_in_range() {
        let mut cfg = sample();
        let mut l = read(&cfg).unwrap();
        l.pages = 0;
        l.brightness = 250;
        l.spectrum_style = 9;
        apply(&mut cfg, &l).unwrap();
        let got = read(&cfg).unwrap();
        assert_eq!(got.pages, 1 << 2);
        assert_eq!(got.brightness, 100);
        assert_eq!(got.spectrum_style, 5);
    }

    #[test]
    fn power_can_be_off() {
        let mut cfg = sample();
        let mut l = read(&cfg).unwrap();
        l.pages = (1 << 3) | (1 << 4);
        apply(&mut cfg, &l).unwrap();
        assert_eq!(read(&cfg).unwrap().pages, (1 << 3) | (1 << 4));
    }
}
