# What the HubX can do: research notes

Everything known about HM Lab's HubX beyond what hubtty uses yet, from
reading HM's web tool (hmlab.tech, versions 1.3.2 and the 1.3.4 test
build) and its background app (HM Monitor V14), plus what's public. For
interoperability: none of HM's code is used. The wire formats hubtty
already speaks are in [protocol.md](protocol.md).

Gathered 2026-11-29.

## The product family

HM Lab sells screen-and-hub gadgets that share one web tool and one
firmware line. The tool tells them apart by the high byte of the hardware
id the hub sends in its hello (`hw_id & 0xFF00`):

| id | product | USB (serial) | notes |
|---|---|---|---|
| `0xB100` | HM AudioX | `C019:B100` | hub + DAC with a touch screen, PEQ, VU-follow lights |
| `0xB200` | HM LinkX | `C019:B200` | split-screen cable; has an 8th page |
| `0xB300` | HM HubX | `C019:B300` | this one: 320 x 170 screen, tilt sensor, two "branch" lights |
| | Z-NEO 8K hub | `C019:0401` | older hub, a different protocol (see "Others' work") |
| | keyboard | `C019:0301` | own web tool |

Some web-tool options exist only for one of them; a HubX quietly ignores
(or resets) the rest. Found so far: the power page style is AudioX only;
the spectrum background bit 2 is AudioX only. (The player background
seemed missing on the HubX too: it was the frame count, see below.)

## Every serial command the web tool knows

Frames are the 253-byte `[0xAA, crc8, cmd, payload]` of protocol.md.

| cmd | dir | what | in hubtty |
|---|---|---|---|
| 17 | both | hello / hello reply (hw id, firmware, flash size, state, GIF frames) | yes |
| 18 | → | read the settings | yes |
| 19 | both | settings, in numbered pieces | yes |
| 20 | → | factory reset (no payload) | no |
| 21 | ← | the hub hears HM Monitor's HID reports | yes (ignored) |
| 22 | both | switch page / which page shows | yes |
| 33 | → | start a firmware update (no payload) | no |
| 34 | → | update details: 4 bytes from the chip image at offset 4096, chip image length, chip CRC, NOR image length, NOR CRC (u32s) | no |
| 35 | ← | the hub asks for a piece of the chip image (addr u32, len u16) | no |
| 36 | ← | the hub asks for a piece of the NOR image | no |
| 37 | → | a piece of the chip image | no |
| 38 | → | a piece of the NOR image | no |
| 49–54 | both | animation upload (start, the hub pulls pieces, done, cancel, status) | yes |
| 55–57 | | 1.3.4 test build only: reading an animation back from the hub | no |
| 65 | ← | the hub took a piece of the sound levels | yes (ignored) |
| 80–85 | both | watch-face upload | yes |

The web tool compares the firmware version in the hello with its own
(`1.3.2` = `0x010302`) and starts an update by itself when they differ.

## The whole settings blob

The hub's settings, as the web tool reads and writes them, in order (one
byte each unless said). hubtty changes only the bytes it knows and sends
the rest back as the hub had them.

| offset | field | values |
|---|---|---|
| 0 | need_set_lang | 1 = ask for a language at start |
| 1 | `128 |` animation-behind mask | 1 power, 2 spectrum (AudioX), 4 player, 8 spectrum, 16 watch face, 32 answers |
| 2 | language | 0.. (six languages) |
| 3 | current page | 2–7 |
| 4 | screen direction | 0 / 1 |
| 5 | brightness | 0–100 |
| 6 | screen follows the computer (sleep) | 0 / 1 |
| 7 | GIF frames | u16 |
| 9 | GIF frame interval, ms | u16 |
| 11 | EQ preset in use | 0–5 (AudioX) |
| 12 | audio ADC gain | 0–7 (AudioX) |
| 13 | audio DAC gain | 0–15 (AudioX) |
| 14 | spectrum page style | 1 continuous, 2 VU meter, 3 bars, 4 character animation, 5 symmetric |
| 15 | glitch ("screen cyberpunk effects") | 0 / 1 |
| 16 | web-preview spectrum style | 0 hybrid, 1 segments, 2 wave, 3 dots |
| 17… | six EQ profiles, then their names | AudioX |
| … | lights | effect, brightness 0–100, speed 1–100, same colour for both, colour (hue, saturation, value), second light's colour (newer firmware) |
| m − 4 | USB device power | 0 always on, 1 follow the computer |
| m − 3 | branch lights | 0 always on, 1 follow the computer |
| m − 2 | power page style | AudioX only |
| m − 1 | tilt changes page | 0 / 1 |
| m | `166` marker | |
| m + 1 | pages tilting visits | bit n = page n |
| m + 2 | the six pages' order | 2–7 each once |
| m + 8 | parallax | 176 off, 177 on |
| m + 9 | keyboard ice | 192 off, 193 on |
| … | anything newer firmware adds | kept as is |

Light effects, in the tool's order: static, breathing, rainbow breathing,
warm breathing, ocean breathing, neon breathing, audio level, VU follow,
audio rainbow (the last three follow the sound: AudioX).

## What HM Monitor sends over HID

HM Monitor (the vendor's background app) feeds the hub live data in
250-byte HID reports (protocol.md has the header). By kind:

| kind | what | in hubtty |
|---|---|---|
| 1 | status once a second: CPU, memory, time | yes |
| 2 | system volume (1 byte) | no |
| 3 | 17 bytes, probably the weather (it calls api.open-meteo.com) | no |
| 0x10 | play state, position, length | yes |
| 0x11 | the cover, 100 x 100 RGB565 | yes |
| 0x12 | title / artist / lyric line as 2-bit pictures | title and artist |
| 0x13 | 6 bytes from a queue: probably key presses, for keyboard ice | no |
| 0x20 | sound levels, 513 FFT bins | yes |

HM Monitor also looks up lyrics on lrclib.net, music.163.com and
c.y.qq.com, which sends your song titles there; hubtty doesn't.

## Firmware

The firmware has its own document, [firmware.md](firmware.md): hardware,
memory map, updates, the device feature table, the settings in RAM, the
page background check and an address index. In brief:

- Two images, both public on HM's site next to the web tool:
  `res/flash_bin_data_chip.bin.gz` (the microcontroller's own flash) and
  `res/flash_bin_data_nor.bin.gz` (the separate 16 MB NOR chip: most likely
  fonts, icons and the stock pages' artwork; at most 4,321,280 bytes).
  1.3.2: 144,419 and 523,623 bytes gzipped (15 Nov 2026); 1.3.4 test:
  146,292 and 523,661 (21 Nov 2026).
- An update: cmd 33, then 34 with the lengths and CRCs; the hub then pulls
  both images piece by piece (35/37, 36/38), the same way it pulls an
  animation. The tool shows "chip flash" and "nor flash" progress.
- One firmware for the whole family: the same files serve the AudioX,
  LinkX and HubX, which pick their behaviour from the hardware id. That's
  why options for one device show up for all of them.

### Inside the 1.3.2 images (read 2026-11-29, nothing changed or sent)

- **Chip image** (212,100 bytes unpacked): an ARM Cortex-M4F program
  (vector table at the start, FPU instructions), linked at `0x08008000`,
  so a 32 KB bootloader sits below it; stack at `0x20016FA8` (92 KB+ of
  RAM). Offset 4096 holds the version, `02 03 01 00` = 1.3.2: that's what
  cmd 34 announces.
- **NOR image** (4,092,028 bytes unpacked): starts with ARM code too. The
  chip image refers to addresses at `0x9000_0000` and up hundreds of
  times: the NOR chip is mapped into memory over QSPI and code runs from it
  directly (execute in place), with the artwork alongside.
- **Software**: FreeRTOS, the LVGL graphics library (`lv_port_gif.c` plays
  the animation), built with Keil (`rvds/ARM_CM4F`).
- **Chip family**: very likely Artery AT32F4 (the lights' driver is
  `tmr2_ws2812.c`, Artery's naming; Cortex-M4F with memory-mapped QSPI).
  Not confirmed down to the part number.
- **Source layout**, from the file names left in the image:
  `app/app/` `main.c`, `data.c`, `task_audio.c`, `task_gui.c`,
  `task_system.c`, `task_usb.c`; `app/gui/gui_player.c`; `bsp/` `cpu.c`,
  `flash.c`, `i2c.c`, `qspi.c`, `spi.c`, `timer.c`, `tmr2_ws2812.c` (the
  two lights are WS2812 RGB LEDs), `uart.c`, `usb.c`; `driver/` `acc.c`
  (the tilt sensor), `touch.c` (the AudioX's touch screen).
- **Its own names for the serial commands**: `CMD_HANDSHAKE` (17),
  `CMD_REQUIRE_CONFIG` (18), `CMD_CONFIG_DATA` (19), `CMD_DFU_BEGIN` (33),
  `CMD_GIF_INFO` (49), `CMD_GIF_DOWNLOAD_CANCEL` (53), and two the web tool
  doesn't send: `CMD_GIF_CLEAN` and `CMD_SWITCH_TO_GIF` (numbers not found
  yet).
- **Log messages worth knowing**: "HID player RX paused for GIF download"
  (the player stops taking HID data during an animation upload), "GUI
  player packet timeout: cmd=0x%02X", "HID custom CRC error", "gif nor
  range error", "is_usb_port_connected = %d".
### Disassembled (Capstone, Thumb-2; addresses in the 1.3.2 chip image)

- **Settings in RAM**: a 0x1AC-byte copy of the blob at `0x20000960`
  (same layout as the blob; factory defaults written by `data_restore_config`,
  `0x0800E4A4`). The current page is at `0x20000048`.
- **Firmware update**: `CMD_DFU_BEGIN` erases and writes `0xABCDEF00` at
  `0x08007800` (the last 2 KB of the 32 KB bootloader area) and restarts;
  the bootloader then pulls the images.
- **Device feature table** at `0x080379F4`: one 32-byte entry per device
  (first byte `0xB1` AudioX, `0xB2` LinkX, `0xB3` HubX), sixteen yes/no
  features, then pointers to the device's own data. Small functions at
  `0x0801B808`–`0x0801B8D8` return one feature each for the device it runs
  on (`0x0801B8DC` returns the device id). Feature 1, the AudioX's audio
  chip, decides whether the spectrum's background bit is 2 or 8.

  | byte | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 |
  |---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
  | AudioX | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
  | LinkX | 0 | 1 | 1 | 1 | 1 | 1 | 0 | 1 | 1 | 1 | 0 | 1 | 1 | 1 | 0 | 0 |
  | HubX | 0 | 1 | 0 | 0 | 1 | 0 | 1 | 0 | 0 | 0 | 1 | 0 | 1 | 0 | 1 | 1 |

- **The page background check** (`0x0801B5CC`, given a page's bit): the
  animation goes behind a page only if all of these hold:
  1. byte 1 of the settings has `10` in its top two bits (the 128 marker)
     and the page's bit set;
  2. **the stored animation's frame count (bytes 7–8) isn't 0**, and is no
     more than the hub's maximum;
  3. the animation is ready and no upload is running.

  Pages and their bits (`0x0801B67A`, the same on every device): power 1,
  watch face 16, animation page none, spectrum 2 on the AudioX else 8,
  answers 32, player 4. The player picks between the animation and its own
  built-in background picture (`0x080180B0`, the picture at `0x90002794`),
  and starts animating it about 50 ms after the page settles (`0x08019294`).
- **What this explained**: the hub does not note an uploaded animation's
  frame count in its settings itself; HM's web tool writes `gif_frames`
  and `gif_interval` into the settings after an upload. hubtty didn't, so
  the hub said "0 frames" and drew its own backgrounds on every page, the
  player included. Fixed: hubtty now writes them after each upload.

### Release notes (from the web tool)

- 1.0.0 (2026-07-08) first internal test; 1.1.x spectrum accuracy, a fix
  for touchscreen track switching (AudioX).
- 1.2.3 (2026-09-11) HubX support.
- 1.2.7 (2026-10-27) choose the screen pages and their order.
- 1.2.8 (2026-11-09) custom watch faces; keyboard ice.
- 1.2.9 (2026-11-11) a lighting control screen; more languages.
- 1.3.0 (2026-11-13) portrait watch faces with backgrounds respond to
  swipes and tilt; six languages at first start.
- 1.3.1 (2026-11-14) smoother "music player with a custom animated
  background"; fewer pauses during cover and lyric updates.
- 1.3.2 (2026-11-15) fixes for other devices. This is the HubX's current
  firmware.
- 1.3.3 (2026-11-20, test) watch-face backgrounds are still images only;
  the hub remembers its screen across restarts; weather search fixes.
- 1.3.4 (2026-11-20, test) five animation slots, each with its own frame
  speed; reading an animation back from the hub.

## The ports, from Windows

The HubX is a USB 2 hub chip (WCH, `1A86:8091`) with the screen's
controller (`C019:B300`) on its port 1. Windows names each device's place
on the chip `Port_#000N.Hub_#…`, so the chip's children say what's
plugged in where (cfgmgr32, under a millisecond; `src-tauri/src/ports.rs`):

| Windows port | on the HubX (screen the right way up) |
|---|---|
| 1 | the hub's own screen |
| 2 | bottom USB-C |
| 3 | top USB-C (by elimination: not yet seen with a device in it) |
| 4 | left USB-A |

The input is the USB-C on the right. There's no USB 3 side to the chip.
USB reports no power per port, so Windows knows which ports are in use
and what's in them, but not how much power each one draws.

How fast the HID side takes reports: 300 status reports in 75 ms, about
4,000 a second (`live_hid_rate` in `src-tauri/src/status.rs`). That's the
host side; how fast the hub redraws is a separate limit.

## Others' work

- [hm-hub](https://github.com/Creationsss/hm-hub) (AGPL): a command-line
  tool for the older Z-NEO 8K hub, same 320 x 170 screen. A different
  protocol (256-byte packets; handshake 1, config 3, factory reset 6, flash
  8, power 9 with per-port current, log 10). Read for comparison only: its
  licence doesn't fit hubtty's MIT, so none of its code is used.
- Nothing public about the HubX's protocol or firmware was found.

## Open questions

- The exact chip part, and how the firmware draws its pages (needs the
  firmware disassembled).
- Whether the HubX can report its ports' power like the Z-NEO's cmd 9: the
  web tool has no such command for the HubX, but its power page measures
  it. Which ports are in use does come from Windows (above).
- The lights: hubtty doesn't change them yet; the bytes are above.
- Keyboard ice: needs HID kind 0x13 decoded.
- 1.3.4's five animation slots and read-back (cmds 55–57).
