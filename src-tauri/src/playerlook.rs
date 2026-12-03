// How hubtty dresses the hub's player page: where the title and artist go,
// how the cover is drawn, and in which font. The hub places the pictures
// itself (cover at 4,4; title at 116,7; artist at 116,38; a 320 x 60 strip
// at 0,110: docs/firmware.md); we only choose what's in them.
//
// The cover styles are plain pixel work on a 100 x 100 RGB picture, so they
// look the same on any computer.

use serde::{Deserialize, Serialize};

pub const SIDE: usize = crate::protocol::COVER_SIDE;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Layout {
    /// title and artist at the top-left of their boxes (as HM Monitor did)
    Now,
    /// title and artist centred in their boxes
    Centred,
    /// big, centred title and artist in the bottom strip; the top boxes blank
    #[default]
    Strip,
    /// standing up: title and artist as upright words, one to a line, in the
    /// strip (lying down it's the same as Strip)
    Words,
}

/// How the hub sits. The hub never turns its player page, so standing up
/// hubtty turns the cover and the words it sends instead.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Stand {
    #[default]
    Lying,
    /// on its side with its own plug at the bottom: the cover lands bottom left
    Plugdown,
    /// on its side with its own plug at the top: the cover lands top right
    Plugup,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum CoverStyle {
    /// the real cover
    Photo,
    /// characters by brightness, in the cover's own colours
    #[default]
    Ascii,
    /// characters by brightness, brand green
    Green,
    /// the cover in shades of brand green
    Duo,
    /// halftone dots in the cover's colours
    Dots,
    /// smaller, inside a terminal frame
    Framed,
    /// smaller and lower in its square
    Lower,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Font {
    /// Segoe UI semibold (Windows' own)
    Segoe,
    /// JetBrains Mono bold (bundled)
    #[default]
    Mono,
    /// JetBrains Mono medium (bundled)
    Monolight,
    /// 5 x 7 pixel letters
    Pixel,
}

/// The player's look, saved with hubtty's settings.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize, Default)]
pub struct PlayerLook {
    #[serde(default)]
    pub layout: Layout,
    #[serde(default)]
    pub cover: CoverStyle,
    #[serde(default)]
    pub font: Font,
    #[serde(default)]
    pub stand: Stand,
    /// send no song length, in case the hub then leaves out its own bar and
    /// times (which stay sideways when it stands)
    #[serde(default)]
    pub hide_time: bool,
}

/// Turns an upright picture (w x h, `bpp` bytes a pixel) a quarter, so the
/// hub standing as `stand` shows it upright. The result is h wide and w tall.
/// Lying down it comes back as it is.
pub fn turn(src: &[u8], w: usize, h: usize, bpp: usize, stand: Stand) -> Vec<u8> {
    if stand == Stand::Lying {
        return src.to_vec();
    }
    let mut out = vec![0u8; src.len()];
    for y in 0..w {
        for x in 0..h {
            // (x, y) in the result comes from (sx, sy) in the source
            let (sx, sy) = match stand {
                Stand::Plugdown => (y, h - 1 - x),
                _ => (w - 1 - y, x),
            };
            let (o, i) = ((y * h + x) * bpp, (sy * w + sx) * bpp);
            out[o..o + bpp].copy_from_slice(&src[i..i + bpp]);
        }
    }
    out
}

/// How big a word can be in a column `w` px wide: a letter is about 0.62 of
/// its size wide; kept between `min` and `max`.
pub fn word_size(word: &str, w: usize, max: usize, min: usize) -> usize {
    let n = word.chars().count().max(1) as f32;
    ((w as f32 - 4.0) / (n * 0.62)).floor().clamp(min as f32, max as f32) as usize
}

/// Title and artist as upright words, one to a line, top down, in a column
/// w x h (greys from `text`: the word, its width and height, its size).
pub fn upright_words(title: &str, artist: &str, w: usize, h: usize, mut text: impl FnMut(&str, usize, usize, usize) -> Vec<u8>) -> Vec<u8> {
    let mut parts: Vec<(usize, Vec<u8>)> = Vec::new();
    let mut y = 4;
    let lines = title.split_whitespace().map(|word| (word, word_size(word, w, 22, 10)));
    let gap = std::iter::once(("", 6));
    let by = artist.split_whitespace().map(|word| (word, word_size(word, w, 13, 9)));
    for (word, size) in lines.chain(gap).chain(by) {
        let lh = size + size / 3;
        if y + lh > h {
            break;
        }
        if !word.is_empty() {
            parts.push((y, text(word, w, lh, size)));
        }
        y += lh;
    }
    let refs: Vec<(usize, &[u8])> = parts.iter().map(|(t, g)| (*t, g.as_slice())).collect();
    stack(w, h, &refs)
}

const GREEN: [f32; 3] = [51.0, 255.0, 153.0];

fn lum(p: &[u8]) -> f32 {
    (0.3 * p[0] as f32 + 0.59 * p[1] as f32 + 0.11 * p[2] as f32) / 255.0
}

// 3 x 5 shapes for the brightness ramp, one row a number (3 bits, left high)
const RAMP: [[u8; 5]; 10] = [
    [0, 0, 0, 0, 0],             // ' '
    [0, 0, 0, 0, 2],             // .
    [0, 2, 0, 2, 0],             // :
    [0, 0, 7, 0, 0],             // -
    [0, 7, 0, 7, 0],             // =
    [0, 2, 7, 2, 0],             // +
    [5, 2, 7, 2, 5],             // *
    [5, 7, 5, 7, 5],             // #
    [5, 1, 2, 4, 5],             // %
    [7, 5, 7, 4, 7],             // @
];

/// Averages the source over a box, for smaller copies and character cells
fn average(src: &[u8], x0: usize, y0: usize, w: usize, h: usize) -> [f32; 3] {
    let mut s = [0f32; 3];
    let mut n = 0f32;
    for y in y0..(y0 + h).min(SIDE) {
        for x in x0..(x0 + w).min(SIDE) {
            let p = &src[(y * SIDE + x) * 3..];
            for k in 0..3 {
                s[k] += p[k] as f32;
            }
            n += 1.0;
        }
    }
    if n > 0.0 {
        for v in &mut s {
            *v /= n;
        }
    }
    s
}

fn put(out: &mut [u8], x: usize, y: usize, c: [f32; 3]) {
    if x < SIDE && y < SIDE {
        let o = (y * SIDE + x) * 3;
        for k in 0..3 {
            out[o + k] = c[k].clamp(0.0, 255.0) as u8;
        }
    }
}

/// A smaller copy of the cover at (x0, y0), `size` square
fn shrink_into(out: &mut [u8], src: &[u8], x0: usize, y0: usize, size: usize) {
    for y in 0..size {
        for x in 0..size {
            let (sx, sy) = (x * SIDE / size, y * SIDE / size);
            let step = SIDE.div_ceil(size);
            put(out, x0 + x, y0 + y, average(src, sx, sy, step, step));
        }
    }
}

/// The cover in a style: `src` and the result are 100 x 100 RGB.
pub fn style_cover(src: &[u8], style: CoverStyle) -> Vec<u8> {
    assert_eq!(src.len(), SIDE * SIDE * 3);
    let mut out = vec![0u8; SIDE * SIDE * 3];
    match style {
        CoverStyle::Photo => out.copy_from_slice(src),
        CoverStyle::Ascii | CoverStyle::Green => {
            // 5 x 6 cells: a 3 x 5 character by the cell's brightness
            for cy in 0..SIDE / 6 {
                for cx in 0..SIDE / 5 {
                    let c = average(src, cx * 5, cy * 6, 5, 6);
                    let l = lum(&[c[0] as u8, c[1] as u8, c[2] as u8]);
                    let shape = RAMP[((l * 10.0) as usize).min(9)];
                    let ink = if style == CoverStyle::Green {
                        GREEN.map(|v| v * (0.35 + 0.65 * l))
                    } else {
                        // the cell's colour, lifted so dark colours still read
                        let peak = c[0].max(c[1]).max(c[2]).max(1.0);
                        c.map(|v| v / peak * 255.0 * (0.45 + 0.55 * l))
                    };
                    for (row, bits) in shape.iter().enumerate() {
                        for col in 0..3 {
                            if bits & (4 >> col) != 0 {
                                put(&mut out, cx * 5 + 1 + col, cy * 6 + row, ink);
                            }
                        }
                    }
                }
            }
        }
        CoverStyle::Duo => {
            for i in 0..SIDE * SIDE {
                let l = lum(&src[i * 3..]);
                put(&mut out, i % SIDE, i / SIDE, GREEN.map(|v| v * l));
            }
        }
        CoverStyle::Dots => {
            for cy in 0..SIDE / 5 {
                for cx in 0..SIDE / 5 {
                    let c = average(src, cx * 5, cy * 5, 5, 5);
                    let r = 0.4 + 2.4 * lum(&[c[0] as u8, c[1] as u8, c[2] as u8]);
                    let (mx, my) = (cx as f32 * 5.0 + 2.0, cy as f32 * 5.0 + 2.0);
                    for y in cy * 5..cy * 5 + 5 {
                        for x in cx * 5..cx * 5 + 5 {
                            if (x as f32 - mx).hypot(y as f32 - my) <= r {
                                put(&mut out, x, y, c);
                            }
                        }
                    }
                }
            }
        }
        CoverStyle::Framed => {
            shrink_into(&mut out, src, 14, 14, 72);
            for i in 8..=91 {
                for (x, y) in [(i, 8), (i, 91), (8, i), (91, i)] {
                    put(&mut out, x, y, GREEN);
                }
            }
            for (x, y) in [(8, 8), (91, 8), (8, 91), (91, 91)] {
                for d in 0..5 {
                    put(&mut out, x + d - 2, y, GREEN);
                    put(&mut out, x, y + d - 2, GREEN);
                }
            }
        }
        CoverStyle::Lower => shrink_into(&mut out, src, 12, 22, 76),
    }
    out
}

/// RGB to the hub's RGB565, little-endian
pub fn to_565(rgb: &[u8]) -> Vec<u8> {
    rgb.chunks(3)
        .flat_map(|p| {
            let v = ((p[0] as u16 >> 3) << 11) | ((p[1] as u16 >> 2) << 5) | (p[2] as u16 >> 3);
            v.to_le_bytes()
        })
        .collect()
}

// 5 x 7 pixel letters (rows of 5 bits, left high)
fn pixel_glyph(c: char) -> [u8; 7] {
    match c.to_ascii_uppercase() {
        'A' => [14, 17, 17, 31, 17, 17, 17],
        'B' => [30, 17, 17, 30, 17, 17, 30],
        'C' => [14, 17, 16, 16, 16, 17, 14],
        'D' => [30, 17, 17, 17, 17, 17, 30],
        'E' => [31, 16, 16, 30, 16, 16, 31],
        'F' => [31, 16, 16, 30, 16, 16, 16],
        'G' => [14, 17, 16, 23, 17, 17, 15],
        'H' => [17, 17, 17, 31, 17, 17, 17],
        'I' => [14, 4, 4, 4, 4, 4, 14],
        'J' => [7, 2, 2, 2, 2, 18, 12],
        'K' => [17, 18, 20, 24, 20, 18, 17],
        'L' => [16, 16, 16, 16, 16, 16, 31],
        'M' => [17, 27, 21, 21, 17, 17, 17],
        'N' => [17, 25, 21, 19, 17, 17, 17],
        'O' => [14, 17, 17, 17, 17, 17, 14],
        'P' => [30, 17, 17, 30, 16, 16, 16],
        'Q' => [14, 17, 17, 17, 21, 18, 13],
        'R' => [30, 17, 17, 30, 20, 18, 17],
        'S' => [15, 16, 16, 14, 1, 1, 30],
        'T' => [31, 4, 4, 4, 4, 4, 4],
        'U' => [17, 17, 17, 17, 17, 17, 14],
        'V' => [17, 17, 17, 17, 17, 10, 4],
        'W' => [17, 17, 17, 21, 21, 21, 10],
        'X' => [17, 17, 10, 4, 10, 17, 17],
        'Y' => [17, 17, 10, 4, 4, 4, 4],
        'Z' => [31, 1, 2, 4, 8, 16, 31],
        '0' => [14, 17, 19, 21, 25, 17, 14],
        '1' => [4, 12, 4, 4, 4, 4, 14],
        '2' => [14, 17, 1, 2, 4, 8, 31],
        '3' => [31, 2, 4, 2, 1, 17, 14],
        '4' => [2, 6, 10, 18, 31, 2, 2],
        '5' => [31, 16, 30, 1, 1, 17, 14],
        '6' => [6, 8, 16, 30, 17, 17, 14],
        '7' => [31, 1, 2, 4, 8, 8, 8],
        '8' => [14, 17, 17, 14, 17, 17, 14],
        '9' => [14, 17, 17, 15, 1, 2, 12],
        '-' => [0, 0, 0, 31, 0, 0, 0],
        '.' => [0, 0, 0, 0, 0, 12, 12],
        ',' => [0, 0, 0, 0, 12, 4, 8],
        '\'' => [4, 4, 8, 0, 0, 0, 0],
        '!' => [4, 4, 4, 4, 4, 0, 4],
        '?' => [14, 17, 1, 2, 4, 0, 4],
        ':' => [0, 12, 12, 0, 12, 12, 0],
        '&' => [12, 18, 20, 8, 21, 18, 13],
        '(' => [2, 4, 8, 8, 8, 4, 2],
        ')' => [8, 4, 2, 2, 2, 4, 8],
        '/' => [1, 1, 2, 4, 8, 16, 16],
        ' ' => [0; 7],
        _ => [0, 0, 14, 14, 14, 0, 0], // anything else: a small block
    }
}

/// Text in 5 x 7 pixel letters as w x h greys (0 or 3), `size` px tall
/// letters at most, centred or from the left, cut with "..." when too long.
pub fn pixel_text(s: &str, w: usize, h: usize, size: usize, centre: bool) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
    let scale = (size / 7).max(1).min(h / 7).max(1);
    let advance = 6 * scale;
    let fit = (w + scale) / advance;
    let mut chars: Vec<char> = s.chars().collect();
    if chars.len() > fit {
        chars.truncate(fit.saturating_sub(3));
        chars.extend(['.', '.', '.']);
    }
    let width = (chars.len() * advance).saturating_sub(scale);
    let x0 = if centre { w.saturating_sub(width) / 2 } else { 0 };
    let y0 = if centre { h.saturating_sub(7 * scale) / 2 } else { 0 };
    for (i, c) in chars.iter().enumerate() {
        for (row, bits) in pixel_glyph(*c).iter().enumerate() {
            for col in 0..5 {
                if bits & (16 >> col) == 0 {
                    continue;
                }
                for dy in 0..scale {
                    for dx in 0..scale {
                        let (x, y) = (x0 + i * advance + col * scale + dx, y0 + row * scale + dy);
                        if x < w && y < h {
                            out[y * w + x] = 3;
                        }
                    }
                }
            }
        }
    }
    out
}

/// Stacks pictures of greys of one width, top to bottom, into `h` rows.
pub fn stack(w: usize, h: usize, parts: &[(usize, &[u8])]) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
    for (top, greys) in parts {
        let rows = greys.len() / w;
        for r in 0..rows {
            if top + r < h {
                out[(top + r) * w..(top + r + 1) * w].copy_from_slice(&greys[r * w..(r + 1) * w]);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cover(f: impl Fn(usize, usize) -> [u8; 3]) -> Vec<u8> {
        (0..SIDE * SIDE).flat_map(|i| f(i % SIDE, i / SIDE)).collect()
    }

    #[test]
    fn styles_keep_the_size() {
        let src = cover(|x, y| [(x * 2) as u8, (y * 2) as u8, 128]);
        for s in [CoverStyle::Photo, CoverStyle::Ascii, CoverStyle::Green, CoverStyle::Duo, CoverStyle::Dots, CoverStyle::Framed, CoverStyle::Lower] {
            assert_eq!(style_cover(&src, s).len(), SIDE * SIDE * 3, "{s:?}");
        }
        assert_eq!(style_cover(&src, CoverStyle::Photo), src);
        assert_eq!(to_565(&src).len(), SIDE * SIDE * 2);
    }

    #[test]
    fn white_cover_in_characters_is_mostly_at_signs() {
        let src = cover(|_, _| [255, 255, 255]);
        let out = style_cover(&src, CoverStyle::Ascii);
        // the first cell's '@': top row lit across, middle column of row 1 dark
        assert_eq!(&out[(0 * SIDE + 1) * 3..(0 * SIDE + 1) * 3 + 3], &[255, 255, 255]);
        assert_eq!(&out[(1 * SIDE + 2) * 3..(1 * SIDE + 2) * 3 + 3], &[0, 0, 0]);
        // the gap column between cells stays black
        assert_eq!(&out[0..3], &[0, 0, 0]);
    }

    #[test]
    fn black_cover_in_green_stays_dark() {
        let out = style_cover(&cover(|_, _| [0, 0, 0]), CoverStyle::Green);
        assert!(out.iter().all(|&v| v == 0));
    }

    #[test]
    fn pixel_text_centres_and_cuts() {
        let g = pixel_text("HI", 40, 14, 14, true);
        let lit: Vec<usize> = (0..40).filter(|&x| (0..14).any(|y| g[y * 40 + x] == 3)).collect();
        let (left, right) = (lit[0], *lit.last().unwrap());
        assert!((left as i32 - (39 - right) as i32).abs() <= 2, "{left} {right}");
        let long = pixel_text(&"W".repeat(100), 60, 7, 7, false);
        assert_eq!(long.len(), 60 * 7);
    }

    #[test]
    fn turning_matches_how_the_hub_stands() {
        // 3 x 2, top row 1 2 3, bottom row 4 5 6
        let src = [1, 2, 3, 4, 5, 6];
        // plug down (photo, 2026-12-04): the landscape's top is the hub's
        // left and its left is the hub's bottom
        assert_eq!(turn(&src, 3, 2, 1, Stand::Plugdown), vec![4, 1, 5, 2, 6, 3]);
        assert_eq!(turn(&src, 3, 2, 1, Stand::Plugup), vec![3, 6, 2, 5, 1, 4]);
        assert_eq!(turn(&src, 3, 2, 1, Stand::Lying), src.to_vec());
        // one way, then the other, gives the picture back
        assert_eq!(turn(&turn(&src, 3, 2, 1, Stand::Plugdown), 2, 3, 1, Stand::Plugup), src.to_vec());
    }

    #[test]
    fn upright_words_go_one_to_a_line() {
        assert_eq!(word_size("CITY", 60, 22, 10), 22);
        assert_eq!(word_size("EVERYTHING", 60, 22, 10), 10);
        let mut seen = Vec::new();
        let g = upright_words("Midnight City", "M83", 60, 320, |w, cw, lh, size| {
            seen.push((w.to_string(), size));
            vec![1; cw * lh]
        });
        assert_eq!(g.len(), 60 * 320);
        assert_eq!(seen.iter().map(|(w, _)| w.as_str()).collect::<Vec<_>>(), ["Midnight", "City", "M83"]);
    }

    #[test]
    fn look_reads_old_and_partial_settings() {
        let l: PlayerLook = serde_json::from_str("{}").unwrap();
        assert_eq!(l, PlayerLook { layout: Layout::Strip, cover: CoverStyle::Ascii, font: Font::Mono, stand: Stand::Lying, hide_time: false });
        let l: PlayerLook = serde_json::from_str(r#"{"cover":"dots"}"#).unwrap();
        assert_eq!(l.cover, CoverStyle::Dots);
    }
}
