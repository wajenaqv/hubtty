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

/// A HID report: report ID 5, fixed header, type, sequence, length, data, CRC-16.
pub fn report(kind: u8, seq: u16, data: &[u8]) -> [u8; REPORT_LEN] {
    assert!(data.len() <= 237, "report data too long");
    let mut r = [0u8; REPORT_LEN];
    r[..7].copy_from_slice(&[0x05, 0xA5, 0x01, 0x0E, 0x01, 0x00, kind]);
    r[7..9].copy_from_slice(&seq.to_le_bytes());
    r[9..11].copy_from_slice(&(data.len() as u16).to_le_bytes());
    r[11..11 + data.len()].copy_from_slice(data);
    let crc = crc16(&r[1..248]);
    r[248..].copy_from_slice(&crc.to_le_bytes());
    r
}

/// The once-a-second status report (type 3), which keeps the watch face page on.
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
    report(3, seq, &d)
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
}
