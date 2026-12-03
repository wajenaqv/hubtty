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

The hub's settings are one blob covering everything (language, brightness, screen direction, EQ, lighting, …), so hubtty only ever changes a byte of the blob the hub sent and sends it all back. The pages the hub steps through when tilted sit after a marker byte `166`: one byte of enabled pages (bit n = page n; `252` = pages 2–7 all on, answers is bit 6), then the six pages in order. The hub keeps the change across restarts. Byte 1 is `128 |` the pages with your animation behind them (from HM's tool: 1 power, 2 spectrum on the AudioX, 4 player, 8 spectrum, 16 watch face, 32 answers). The animation goes behind a page only while bytes 7–8 (the stored animation's frame count) aren't 0, which the hub doesn't set itself: write them after an upload (docs/research.md). The power page style (the byte before the tilt switch, two before the marker) exists only on the AudioX: a HubX resets it.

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
| 20 | 2+2 | width, height: 320 × 170, or 170 × 320 for a face drawn standing up (the hub on its side) |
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

Faces must stay under 1,572,848 bytes, 16 elements and 512 images. The hub checks the header before showing a face: magic, version 1, header size 64, total size, the CRC, 320 × 170 or 170 × 320, at most 16 elements and 512 images, and the tables where the header says. A standing face (170 × 320, tried on 1.3.2, 2026-12-02) is laid out in its own upright coordinates, and the hub draws it upright when stood on its side; the JSON says the same width and height.

An element may run past the screen: the hub allows x from -width to 2 x width (and the same for y), and cuts off what is outside (tried 2026-12-02). hubtty's stacked clock uses this: two clocks, one with its minutes off the right edge and one with its hours off the left, so hours sit above minutes. An element narrower than its text draws nothing, so cutting only works at the screen's edge. Elements may also share their pictures (the same first image and count), which stores them once.

How the hub draws the live numbers (tried on 1.3.2, 2026-11-30, with a test face and chosen status reports; `live_port_test` in `src-tauri/src/hub.rs`):

- **CPU and memory** come from the status report (HID kind 1), capped at 100: memory 255 showed as `100`. They're right-aligned in the template's cells with no padding drawn: in format 2 (`###`), CPU 5 drew only a `5`, in the third cell; the blank cells take their width but no glyph is drawn there.
- **The weekday** follows the date in the status report: one picture of codes 57344–57350 (Sunday to Saturday).
- **Cropping doesn't pick out a digit**: an element one cell wide (left, centre or right aligned) drew nothing.
- **The voltage** is the hub's own reading, live.

So the CPU, memory and weekday slots are three numbers a host controls, drawn with whatever pictures the face gives each "digit". hubtty's power face uses them for its ports (0 = empty, 1 = in use); see `ports_status` in `src-tauri/src/status.rs`.

## HID reports

Output reports, 250 bytes including the report ID:

| offset | size | |
|---|---|---|
| 0 | 4 | `05 A5 01 0E` (report ID 5, then a fixed header) |
| 4 | 1 | message kind |
| 5 | 1 | transfer number: counts up for each picture sent in pieces, else 0 |
| 6 | 1 | pieces: 1 = first, 2 = last, 3 = the only one |
| 7 | 2 | sequence number |
| 9 | 2 | data length (≤ 237) |
| 11 | n | data |
| 248 | 2 | CRC-16/CCITT (poly `0x1021`, init `0xFFFF`) of bytes 1..247 |

### Kind 1: status (once a second)

13 bytes: `cpu % u8`, `memory % u8`, `ram_mb u32`, `year u16`, `month u8`, `day u8`, `hour u8`, `minute u8`, `second u8` (local time).

### Kind 0x10: playing (once a second)

9 bytes: `state u8` (0 nothing, 1 paused, 2 playing), `position_ms u32`, `length_ms u32`.

The hub draws its own progress bar and the two times from these. With `length_ms` 0 it draws neither (tried on 1.3.2, 2026-12-04); hubtty's "leave them out" sends 0 for both.

**Standing up**, the player page is NOT turned (unlike a 170 × 320 face): the hub draws it lying down, so on its side everything is sideways, the bar running up the screen (photos, 2026-12-04). hubtty turns the cover and the strip's picture itself (`playerlook::turn`); with the hub's own plug at the bottom the cover lands bottom left and the strip is a 60 × 320 column down the right side.

### Kind 0x12: a line of text, as a picture

The hub draws no text of its own: each line comes as a picture of 2-bit greys (0 black to 3 full), 4 pixels a byte, the leftmost in the top bits, rows of `ceil(width / 4)` bytes. Line 1 is the title (196 x 28), 2 the artist (196 x 16), 3 a lyric line (320 x 60, hubtty sends none). Each report: `line u8`, `first row u8`, `rows u8`, `width u16`, then the rows (as many as fit in 232 bytes: 4 for a 196-wide line). HM Monitor drew the text at 4x with GDI and averaged each 4 x 4 block.

### Kind 0x11: the cover

100 x 100 RGB565, little-endian (the picture fitted inside, black round it), in 100 reports of `piece number u8`, `1`, 200 bytes.

Title, artist and cover are sent when the song changes; the state every second.

### Kind 0x20: sound levels (spectrum page)

What the speakers play as a 1024-sample FFT (Hann window), 513 bins, each the bin's amplitude (a full-scale sine = 1) capped at 1, as `u16` 0..65535. HM Monitor sent a frame each time it had 1024 new samples; hubtty sends 25 a second while sound plays, and one frame of zeros when it stops. In pieces of 110 bins: `frame u32`, `48000 u32` (sample rate), `1024 u16`, `1`, `2`, `first bin u16`, `bins u16`, `1`, then the bins. The transfer number (byte 5) is the frame's low byte. The hub answers each piece over serial with command 65: `[frame, 0, pieces, piece, 48000 u32, 1024 u16, 2]`.

Other kinds, not used by hubtty: 2 system volume (1 byte), 3 (17 bytes, likely the weather), 0x13 (6 bytes from a queue: likely key presses, for "keyboard ice").
