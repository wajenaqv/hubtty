// The HubX's wire formats: serial frames and HID reports (docs/protocol.md).
// Plain functions over byte arrays; no I/O here.

/// Every serial message is this long, both ways.
pub const FRAME_LEN: usize = 253;
/// The part of a frame after the header, CRC and command.
pub const PAYLOAD_LEN: usize = 250;
const HEAD: u8 = 0xAA;

/// HID output reports, including the report ID byte.
pub const REPORT_LEN: usize = 250;

// Serial commands
pub const CMD_HELLO: u8 = 17;
pub const CMD_CONFIG_READ: u8 = 18;
pub const CMD_CONFIG: u8 = 19;
pub const CMD_PC_STATUS: u8 = 21;
pub const CMD_PAGE: u8 = 22;
/// the hub took a piece of the sound levels
pub const CMD_SPECTRUM_TAKEN: u8 = 65;
pub const CMD_GIF_START: u8 = 49;
pub const CMD_GIF_DATA: u8 = 50;
pub const CMD_GIF_DONE: u8 = 52;
pub const CMD_GIF_CANCEL: u8 = 53;
pub const CMD_GIF_STATUS: u8 = 54;
pub const CMD_FACE_QUERY: u8 = 80;
pub const CMD_FACE_BEGIN: u8 = 81;
pub const CMD_FACE_CHUNK: u8 = 82;
pub const CMD_FACE_FINISH: u8 = 83;
pub const CMD_FACE_CANCEL: u8 = 85;

// Pages the hub can show
pub const PAGE_POWER: u8 = 2;
pub const PAGE_FACE: u8 = 3;
pub const PAGE_GIF: u8 = 4;
pub const PAGE_SPECTRUM: u8 = 5;
pub const PAGE_ANSWERS: u8 = 6;
pub const PAGE_PLAYER: u8 = 7;

/// CRC-8, polynomial 0x07, starting at 0 (the serial frames' check byte).
pub fn crc8(data: &[u8]) -> u8 {
    let mut crc: u8 = 0;
    for &byte in data {
        crc ^= byte;
        for _ in 0..8 {
            crc = if crc & 0x80 != 0 { (crc << 1) ^ 0x07 } else { crc << 1 };
        }
    }
    crc
}

/// CRC-16/CCITT, polynomial 0x1021, starting at 0xFFFF (the HID reports' check).
pub fn crc16(data: &[u8]) -> u16 {
    let mut crc: u16 = 0xFFFF;
    for &byte in data {
        crc ^= (byte as u16) << 8;
        for _ in 0..8 {
            crc = if crc & 0x8000 != 0 { (crc << 1) ^ 0x1021 } else { crc << 1 };
        }
    }
    crc
}

/// The usual CRC-32 (zip, PNG), used by watch face uploads.
pub fn crc32(data: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &byte in data {
        crc ^= byte as u32;
        for _ in 0..8 {
            crc = if crc & 1 != 0 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
        }
    }
    !crc
}

/// One serial frame: head, CRC, command, payload padded with zeros.
pub fn frame(cmd: u8, payload: &[u8]) -> [u8; FRAME_LEN] {
    assert!(payload.len() <= PAYLOAD_LEN, "payload too long");
    let mut f = [0u8; FRAME_LEN];
    f[0] = HEAD;
    f[2] = cmd;
    f[3..3 + payload.len()].copy_from_slice(payload);
    f[1] = crc8(&f[2..]);
    f
}

/// A frame read from the hub.
pub struct Frame {
    pub cmd: u8,
    pub payload: [u8; PAYLOAD_LEN],
}

/// Collects bytes from the serial port into whole frames. Bytes before a
/// head byte are skipped; a frame with a bad CRC is dropped and the search
/// restarts after its head byte.
#[derive(Default)]
pub struct FrameReader {
    buf: Vec<u8>,
}

impl FrameReader {
    pub fn push(&mut self, bytes: &[u8]) -> Vec<Frame> {
        self.buf.extend_from_slice(bytes);
        let mut frames = Vec::new();
        loop {
            // drop anything before a head byte
            match self.buf.iter().position(|&b| b == HEAD) {
                Some(0) => {}
                Some(n) => {
                    self.buf.drain(..n);
                }
                None => {
                    self.buf.clear();
                    break;
                }
            }
            if self.buf.len() < FRAME_LEN {
                break;
            }
            let f = &self.buf[..FRAME_LEN];
            if crc8(&f[2..]) == f[1] {
                let mut payload = [0u8; PAYLOAD_LEN];
                payload.copy_from_slice(&f[3..]);
                frames.push(Frame { cmd: f[2], payload });
                self.buf.drain(..FRAME_LEN);
            } else {
                self.buf.drain(..1);
            }
        }
        frames
    }
}

// Little-endian helpers
pub fn u16_at(b: &[u8], i: usize) -> u16 {
    u16::from_le_bytes([b[i], b[i + 1]])
}
pub fn u32_at(b: &[u8], i: usize) -> u32 {
    u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]])
}

/// What the HID status report carries.
pub struct Status {
    pub cpu: u8,
    pub memory: u8,
    pub ram_mb: u32,
    pub year: u16,
    pub month: u8,
    pub day: u8,
    pub hour: u8,
    pub minute: u8,
    pub second: u8,
}

// HID message kinds (byte 4 of a report)
pub const KIND_STATUS: u8 = 0x01;
pub const KIND_PLAYING: u8 = 0x10;
pub const KIND_COVER: u8 = 0x11;
pub const KIND_TEXT: u8 = 0x12;
/// Byte 6 of a report: the first and the last piece of a message.
pub const FIRST: u8 = 1;
pub const LAST: u8 = 2;
/// Most data one report carries.
pub const REPORT_DATA: usize = 237;

/// A HID report: report ID 5 and a fixed header, then the message kind, a
/// transfer number (counts up per picture sent in pieces, else 0), whether
/// this is the first and/or last piece, a sequence number, the data length,
/// the data, and a CRC-16 of bytes 1..247.
pub fn packet(kind: u8, transfer: u8, piece: u8, seq: u16, data: &[u8]) -> [u8; REPORT_LEN] {
    assert!(data.len() <= REPORT_DATA, "report data too long");
    let mut r = [0u8; REPORT_LEN];
    r[..7].copy_from_slice(&[0x05, 0xA5, 0x01, 0x0E, kind, transfer, piece]);
    r[7..9].copy_from_slice(&seq.to_le_bytes());
    r[9..11].copy_from_slice(&(data.len() as u16).to_le_bytes());
    r[11..11 + data.len()].copy_from_slice(data);
    let crc = crc16(&r[1..248]);
    r[248..].copy_from_slice(&crc.to_le_bytes());
    r
}

/// The once-a-second status report, which keeps the watch face page on.
pub fn status_report(seq: u16, s: &Status) -> [u8; REPORT_LEN] {
    let mut d = [0u8; 13];
    d[0] = s.cpu;
    d[1] = s.memory;
    d[2..6].copy_from_slice(&s.ram_mb.to_le_bytes());
    d[6..8].copy_from_slice(&s.year.to_le_bytes());
    d[8] = s.month;
    d[9] = s.day;
    d[10] = s.hour;
    d[11] = s.minute;
    d[12] = s.second;
    packet(KIND_STATUS, 0, FIRST | LAST, seq, &d)
}

/// Whether something plays, for the player page.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum PlayState {
    Nothing = 0,
    Paused = 1,
    Playing = 2,
}

/// The player page's once-a-second message: state, position and length in ms.
pub fn playing_data(state: PlayState, position_ms: u32, length_ms: u32) -> [u8; 9] {
    let mut d = [0u8; 9];
    d[0] = state as u8;
    d[1..5].copy_from_slice(&position_ms.to_le_bytes());
    d[5..9].copy_from_slice(&length_ms.to_le_bytes());
    d
}

/// Which line of text a picture is for.
pub const TEXT_TITLE: u8 = 1;
pub const TEXT_ARTIST: u8 = 2;
/// The bottom strip (HM Monitor put lyrics there): 320 x 60 at (0, 110)
pub const TEXT_STRIP: u8 = 3;
/// The title and artist pictures' sizes (the hub draws them as they come).
pub const TITLE_SIZE: (usize, usize) = (196, 28);
pub const ARTIST_SIZE: (usize, usize) = (196, 16);
pub const STRIP_SIZE: (usize, usize) = (320, 60);

/// A line of text as a picture of 2-bit greys (0 black .. 3 full), cut into
/// report data: `[line, first row, rows, width u16, rows of 4 pixels a byte,
/// leftmost pixel in the top bits]`, each with its first/last flags.
pub fn text_pieces(line: u8, width: usize, greys: &[u8]) -> Vec<(u8, Vec<u8>)> {
    let row_bytes = width.div_ceil(4);
    let rows = greys.len() / width;
    let mut packed = vec![0u8; row_bytes * rows];
    for (i, g) in greys.iter().enumerate() {
        let (y, x) = (i / width, i % width);
        packed[y * row_bytes + x / 4] |= (g & 3) << ((3 - (x % 4)) * 2);
    }
    let per = (232 / row_bytes).max(1);
    let mut out = Vec::new();
    let mut first = 0;
    while first < rows {
        let n = per.min(rows - first);
        let mut d = vec![line, first as u8, n as u8];
        d.extend_from_slice(&(width as u16).to_le_bytes());
        d.extend_from_slice(&packed[first * row_bytes..(first + n) * row_bytes]);
        let piece = if first == 0 { FIRST } else { 0 } | if first + n == rows { LAST } else { 0 };
        out.push((piece, d));
        first += n;
    }
    out
}

/// The cover's side in pixels; the cover is RGB565, little-endian.
pub const COVER_SIDE: usize = 100;
const COVER_PIECE: usize = 200;

/// A 100x100 RGB565 cover cut into report data: `[piece number, 1, 200 bytes]`.
pub fn cover_pieces(rgb565: &[u8]) -> Vec<(u8, Vec<u8>)> {
    assert_eq!(rgb565.len(), COVER_SIDE * COVER_SIDE * 2);
    let count = rgb565.len() / COVER_PIECE;
    rgb565
        .chunks(COVER_PIECE)
        .enumerate()
        .map(|(i, c)| {
            let mut d = vec![i as u8, 1];
            d.extend_from_slice(c);
            let piece = if i == 0 { FIRST } else { 0 } | if i + 1 == count { LAST } else { 0 };
            (piece, d)
        })
        .collect()
}

pub const KIND_SPECTRUM: u8 = 0x20;
const SPECTRUM_PIECE: usize = 110;

/// The spectrum page's sound levels: 513 bins of a 1024-sample FFT, as
/// 0..65535, in pieces of 110: `[frame u32, 48000 u32, 1024 u16, 1, 2,
/// first bin u16, bins u16, 1, bins as u16…]`. The transfer number is the
/// frame's low byte.
pub fn spectrum_pieces(frame: u32, bins: &[u16]) -> Vec<(u8, Vec<u8>)> {
    let mut out = Vec::new();
    let mut first = 0;
    while first < bins.len() {
        let n = SPECTRUM_PIECE.min(bins.len() - first);
        let mut d = Vec::with_capacity(17 + 2 * n);
        d.extend_from_slice(&frame.to_le_bytes());
        d.extend_from_slice(&48_000u32.to_le_bytes());
        d.extend_from_slice(&1024u16.to_le_bytes());
        d.extend_from_slice(&[1, 2]);
        d.extend_from_slice(&(first as u16).to_le_bytes());
        d.extend_from_slice(&(n as u16).to_le_bytes());
        d.push(1);
        for v in &bins[first..first + n] {
            d.extend_from_slice(&v.to_le_bytes());
        }
        let piece = if first == 0 { FIRST } else { 0 } | if first + n == bins.len() { LAST } else { 0 };
        out.push((piece, d));
        first += n;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crc_check_values() {
        // the standard "123456789" check values
        assert_eq!(crc8(b"123456789"), 0xF4);
        assert_eq!(crc16(b"123456789"), 0x29B1);
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
    }

    #[test]
    fn frames_round_trip() {
        let f = frame(CMD_PAGE, &[PAGE_FACE]);
        assert_eq!(f[0], 0xAA);
        assert_eq!(f[2], CMD_PAGE);
        let mut r = FrameReader::default();
        // noise first, then the frame in two pieces
        assert!(r.push(&[1, 2, 3]).is_empty());
        assert!(r.push(&f[..100]).is_empty());
        let got = r.push(&f[100..]);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].cmd, CMD_PAGE);
        assert_eq!(got[0].payload[0], PAGE_FACE);
    }

    #[test]
    fn bad_crc_is_skipped() {
        let mut bad = frame(CMD_HELLO, &[]);
        bad[1] ^= 0xFF;
        let good = frame(CMD_PAGE, &[4]);
        let mut r = FrameReader::default();
        let mut bytes = bad.to_vec();
        bytes.extend_from_slice(&good);
        let got = r.push(&bytes);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].cmd, CMD_PAGE);
    }

    #[test]
    fn status_report_layout() {
        let s = Status { cpu: 12, memory: 41, ram_mb: 32_000, year: 2026, month: 11, day: 29, hour: 19, minute: 42, second: 7 };
        let r = status_report(5, &s);
        assert_eq!(&r[..11], &[0x05, 0xA5, 0x01, 0x0E, 0x01, 0x00, 3, 5, 0, 13, 0]);
        assert_eq!(&r[11..24], &[12, 41, 0x00, 0x7D, 0, 0, 0xEA, 0x07, 11, 29, 19, 42, 7]);
        let crc = crc16(&r[1..248]);
        assert_eq!(u16_at(&r, 248), crc);
    }

    #[test]
    fn text_is_packed_four_pixels_a_byte() {
        // 8 x 2 picture: row 0 = 3,2,1,0, 0,0,0,3; row 1 all 1
        let mut g = vec![3, 2, 1, 0, 0, 0, 0, 3];
        g.extend([1u8; 8]);
        let p = text_pieces(TEXT_TITLE, 8, &g);
        assert_eq!(p.len(), 1);
        assert_eq!(p[0].0, FIRST | LAST);
        assert_eq!(p[0].1, vec![1, 0, 2, 8, 0, 0b11_10_01_00, 0b00_00_00_11, 0x55, 0x55]);
    }

    #[test]
    fn title_takes_seven_pieces() {
        // 196 wide = 49 bytes a row, 4 rows a piece, 28 rows
        let p = text_pieces(TEXT_TITLE, TITLE_SIZE.0, &vec![0; TITLE_SIZE.0 * TITLE_SIZE.1]);
        assert_eq!(p.len(), 7);
        assert_eq!(p[0].0, FIRST);
        assert_eq!(p[6].0, LAST);
        assert_eq!(p[1].1[..3], [1, 4, 4]);
        assert_eq!(p[1].1.len(), 5 + 4 * 49);
    }

    #[test]
    fn cover_takes_a_hundred_pieces() {
        let p = cover_pieces(&vec![7; COVER_SIDE * COVER_SIDE * 2]);
        assert_eq!(p.len(), 100);
        assert_eq!((p[0].0, p[50].0, p[99].0), (FIRST, 0, LAST));
        assert_eq!(p[99].1[..2], [99, 1]);
        assert_eq!(p[99].1.len(), 202);
    }

    #[test]
    fn playing_layout() {
        let r = packet(KIND_PLAYING, 0, FIRST | LAST, 9, &playing_data(PlayState::Playing, 61_000, 200_000));
        assert_eq!(&r[..11], &[0x05, 0xA5, 0x01, 0x0E, 0x10, 0, 3, 9, 0, 9, 0]);
        assert_eq!(&r[11..20], &[2, 0x48, 0xEE, 0, 0, 0x40, 0x0D, 0x03, 0]);
    }

    #[test]
    fn spectrum_takes_five_pieces() {
        let p = spectrum_pieces(0x0102_0304, &vec![9; 513]);
        assert_eq!(p.len(), 5);
        assert_eq!((p[0].0, p[4].0), (FIRST, LAST));
        assert_eq!(&p[1].1[..17], &[4, 3, 2, 1, 0x80, 0xBB, 0, 0, 0, 4, 1, 2, 110, 0, 110, 0, 1]);
        assert_eq!(p[4].1.len(), 17 + 2 * 73);
    }
}
