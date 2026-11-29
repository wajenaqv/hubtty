# The HubX's USB protocol

What hubtty knows about talking to an HM Lab HubX (USB `C019:B300`). Worked out for interoperability, by watching what the vendor's web tool sends and by reading the vendor's background app. Nothing here comes from HM Lab documentation, and none of their code is used.

All numbers are little-endian.

## Two channels

The hub is a composite USB device:

- **Serial (CDC, e.g. COM3):** uploads, settings and page switching. 115200 baud, 8N1.
- **HID, vendor collection** (usage page `0xFFC0`, 250-byte reports): live data from the computer. The hub shows its watch face, player and spectrum pages only while this keeps arriving.

## Serial frames

Every message, both ways, is exactly 253 bytes:

| offset | size | |
|---|---|---|
| 0 | 1 | `0xAA` |
| 1 | 1 | CRC-8 of bytes 2..252 (poly `0x07`, init `0`) |
| 2 | 1 | command |
| 3 | 250 | payload, zero-padded |

### Commands

| cmd | direction | payload |
|---|---|---|
| 17 | → hub | hello, empty |
| 17 | ← hub | `hw_id u32`, `fw_version u32`, `flash_bytes u32`, `state u8`, `max_gif_frames u16` |
| 18 | → hub | send me your settings (empty) |
| 19 | ↔ | settings, in pieces: `count u8`, `index u8`, `len u16`, data (≤ 246 bytes). Joined, the last byte is a CRC-8 of the rest. See below. |
| 21 | ← hub | HID status seen: `state u8`, `detected_version u8`, `required_version u8`, `hid_protocol u8` (e.g. `01 0E 0E 01` once status reports arrive) |
| 22 | → hub | switch page: `[page]`, 2 power, 3 watch face, 4 GIF, 5 spectrum, 6 answers, 7 player (0 = report current) |
| 49 | → hub | GIF start: `frames u16`, `interval_ms u16`, `bytes u32`, `session u32` |
| 50 | ← hub | GIF data request: `addr u32`, `len u16` |
| 50 | → hub | GIF data: `addr u32`, `len u16`, data from offset 6 (≤ 244 bytes) |
| 52 | → hub | GIF done |
| 53 | → hub | GIF cancel: `session u32` |
| 54 | → hub | GIF keep-alive / status query: `session u32` (every 5 s) |
| 54 | ← hub | GIF status: `state u8` (2 = done, 1 = working), `received u32`, `total u32`, `session u32` |
| 80 | ↔ | watch face: query capacity. Reply `[1, ?, capacity u32]` |
| 81 | → hub | face begin: `bytes u32`, `crc32 u32`, `token u32`. Reply `[status, ?, token u32, offset u32]` (status 1 ok, 3 error) |
| 82 | → hub | face chunk: `token u32`, `offset u32`, `len u16`, data (≤ 240 bytes). Reply acknowledges `offset + len` |
| 83 | → hub | face finish: `token u32` |
| 85 | → hub | face cancel: `token u32` |

A request that gets no reply is sent again after 1.8 s, up to 4 times.

### Settings

The hub's settings are one blob covering everything (language, brightness, screen direction, EQ, lighting, …), so hubtty only ever changes a byte of the blob the hub sent and sends it all back. The pages the hub steps through when tilted sit after a marker byte `166`: one byte of enabled pages (bit n = page n; `252` = pages 2–7 all on, answers is bit 6), then the six pages in order. The hub keeps the change across restarts.

### GIF data

Raw frames, 320 × 170 pixels each, RGB565 little-endian, top to bottom, frame after frame (108,800 bytes a frame). No compression. The hub pulls the bytes it wants with command 50, 244 at a time, about 100 KB a second (90 frames take about 95 s), and reports its progress with 54 every 5 s; state 2 with every byte received means done.

### Watch face file (`HMFACE1`)

| offset | size | |
|---|---|---|
| 0 | 8 | `"HMFACE1\0"` |
| 8 | 2 | version, 1 |
| 10 | 2 | header size, 64 |
| 12 | 4 | total size |
| 16 | 4 | CRC-32 of bytes 20..end |
| 20 | 2+2 | width, height (320 × 170) |
| 24 | 2 | element count |
| 26 | 2 | image count |
| 28 | 4 | elements offset (64) |
| 32 | 4 | images table offset |
| 36 | 4 | JSON offset |
| 40 | 4 | JSON length |
| 44 | 4 | background colour `0xRRGGBB` |
| 48 | 1 | `80` |

Elements, 32 bytes each: `type u8` (1 clock, 2 date, 3 temperature, 4 weather, 5 cpu, 6 memory, 7 voltage, 8 image, 9 weekday), `blink u8`, `format u8`, `align u8` (0 left, 1 centre, 2 right), `x i16`, `y i16`, `w u16`, `h u16`, `first_image u16`, `image_count u16`, `interval_ms u16`, ring colour `u16` + `0x5247` (cpu/memory ring format only), `role u8` at 22 (images: 1 background, 2 sticker), `0xA1` at 23 (text elements).

Images, 16 bytes each: `code u16` (a character code for text glyphs; the frame index for pictures), `w u16`, `h u16`, 2 spare, `offset u32`, `length u32`. Pixels are 3 bytes each: RGB565 little-endian, then alpha. Text glyphs are drawn already coloured. Clock formats: 0 `HH:mm`, 1 `HH:mm:ss`, 2 `hh:mm AM`. Date formats: 0 `YYYY-MM-DD`, 1 `DD-MM-YYYY`, 2 `MM-DD`, 3 `MM/DD`, 4 `YYYY/MM/DD`.

Faces must stay under 1,572,848 bytes and 512 images.

## HID reports

Output reports, 250 bytes including the report ID:

| offset | size | |
|---|---|---|
| 0 | 4 | `05 A5 01 0E` (report ID 5, then a fixed header) |
| 4 | 3 | `01 00 type` |
| 7 | 2 | sequence number |
| 9 | 2 | data length (≤ 237) |
| 11 | n | data |
| 248 | 2 | CRC-16/CCITT (poly `0x1021`, init `0xFFFF`) of bytes 1..247 |

### Type 3: status (once a second)

13 bytes: `cpu % u8`, `memory % u8`, `ram_mb u32`, `year u16`, `month u8`, `day u8`, `hour u8`, `minute u8`, `second u8` (local time).

Other types (now playing, audio levels, volume, weather) are not decoded yet.
