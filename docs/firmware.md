# The HubX firmware: what we understand

How HM Lab's HubX firmware works, as far as reading version 1.3.2 has
shown. Written so someone else can pick it up: what's known, how it was
found, where in the image it lives, and what's still open. Its purpose is
interoperability: hubtty talking to the hub correctly. Nothing of HM's
code or data is in this repo; the images come from HM's own site (see
"Redoing the analysis").

- Wire formats hubtty speaks: [protocol.md](protocol.md)
- The web tool, HM Monitor, the settings blob and the product family:
  [research.md](research.md)

Read 2026-11-29 and 2026-11-30, firmware 1.3.2 (the HubX's current
version). Addresses below are in that version and will move in others.

## The short version

- An ARM Cortex-M4F microcontroller (very likely an Artery AT32F4) running
  FreeRTOS, drawing every screen with the LVGL graphics library.
- Two images: the chip's own flash (212 KB) and a 16 MB QSPI NOR chip
  (4 MB used) that holds more code plus the fonts and artwork. Code runs
  straight from the NOR chip.
- One firmware for HM's whole family (AudioX, LinkX, HubX). It looks up
  its device in a feature table and behaves accordingly.
- It keeps a copy of the settings blob in RAM and draws your animation
  behind a page only when the settings say an animation is stored: the
  host has to write the frame count there after an upload (the hub
  doesn't).

## Hardware

| part | what we know | how |
|---|---|---|
| microcontroller | Cortex-M4F (has an FPU); very likely Artery AT32F4 | FPU instructions; the FreeRTOS port is `ARM_CM4F`; the LED driver is named `tmr2_ws2812.c` (Artery calls timers "tmr", ST calls them "tim"); memory-mapped QSPI at `0x9000_0000` |
| RAM | at least 92 KB | initial stack pointer `0x20016FA8` |
| flash in the chip | a 32 KB bootloader, then the app from `0x08008000` | the app's vector table points there |
| external flash | 16 MB NOR over QSPI, mapped at `0x9000_0000` | `bsp/qspi.c`; hundreds of `0x9000xxxx` addresses in the chip code |
| screen | 320 x 170, colour | LVGL; RGB565 frames everywhere |
| tilt sensor | an accelerometer on I2C | `driver/acc.c`, `bsp/i2c.c` |
| lights | two WS2812 RGB LEDs ("branch A and B"), driven by timer 2 with DMA | `bsp/tmr2_ws2812.c`, "tmr2 ws2812 ch1/ch4 dma tx error" |
| USB | a hub, a serial port (the web tool's link) and a HID interface (HM Monitor's) | `bsp/usb.c`, `task_usb.c` |
| touch screen | the AudioX only | `driver/touch.c` |

The exact chip part number isn't confirmed.

## Memory map

| address | what |
|---|---|
| `0x0800_0000`–`0x0800_7FFF` | bootloader (not in the update images) |
| `0x0800_7800` | the "please update" flag (see "Updates") |
| `0x0800_8000` | the app: the chip image starts here (vector table) |
| `0x0800_9000` | the version, 4 bytes: `02 03 01 00` = 1.3.2 (file offset 4096) |
| `0x2000_0000`… | RAM |
| `0x9000_0000` | the NOR image: code first, then data (fonts, images) |

## Software

- **FreeRTOS** (`libraries/freertos/`: tasks, queues, `heap_4`), built
  with Keil's ARM compiler (the `rvds/ARM_CM4F` port).
- **LVGL** (`libraries/lvgl/`), with HM's own ports: `lv_freertos_mem.c`
  for memory and `lv_port_gif.c`, which plays the stored animation.
- **HM's code**, from the file names left in the image (used in its
  asserts and log messages):

  ```
  source/app/app/   main.c  data.c  task_audio.c  task_gui.c  task_system.c  task_usb.c
  source/app/gui/   gui_player.c
  source/bsp/       cpu.c  flash.c  i2c.c  qspi.c  spi.c  timer.c  tmr2_ws2812.c  uart.c  usb.c
  source/driver/    acc.c  touch.c
  ```

  So roughly: a GUI task, a USB task (serial commands and HID), an audio
  task, a system task; `data.c` holds the settings.
- **Logging**: a printf-style log (`%s%s(%s, %d)...`, file and line) that
  goes nowhere we can see; its messages are the best map of the code.

## Updates

- HM's web tool downloads `res/flash_bin_data_chip.bin.gz` and
  `res/flash_bin_data_nor.bin.gz` from its own folder (for 1.3.2:
  `https://hmlab.tech/ultra/1.3.2/res/`).
- Serial command 33 (`CMD_DFU_BEGIN`) makes the app erase the flag page and
  write `0xABCDEF00` at `0x0800_7800`, then restart. The bootloader sees
  the flag and takes over.
- Command 34 tells it the version (the 4 bytes at offset 4096 of the chip
  image) and each image's length and CRC. The hub then pulls the images
  piece by piece: 35 asks for a piece of the chip image and 37 answers; 36
  and 38 do the same for the NOR image, like an animation upload.
- The web tool starts an update by itself when the hello reports a
  different firmware version from its own.

hubtty doesn't do updates. Getting one wrong could leave the hub unable to
start.

## One firmware, three devices

The same images serve the AudioX, LinkX and HubX. The firmware reads its
device id (`0x0801B8DC` returns it: `0xB1` AudioX, `0xB2` LinkX, `0xB3`
HubX) and looks itself up in a **feature table** at `0x080379F4`: one
32-byte entry per device, sixteen yes/no features, then three pointers to
the device's own data. Small functions at `0x0801B808`–`0x0801B8D8` each
return one feature for the device in hand.

| feature byte | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| AudioX | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| LinkX | 0 | 1 | 1 | 1 | 1 | 1 | 0 | 1 | 1 | 1 | 0 | 1 | 1 | 1 | 0 | 0 |
| HubX | 0 | 1 | 0 | 0 | 1 | 0 | 1 | 0 | 0 | 0 | 1 | 0 | 1 | 0 | 1 | 1 |

Known so far: feature 1 is the AudioX's audio chip (the settings handler
re-applies EQ and gains only with it, and it moves the spectrum's
background bit from 8 to 2). The others are unnamed yet. Besides the
table, about 25 places compare the device id directly (`cmp r0, #0xb1`
…`#0xb3` after a call to `0x0801B8DC`), mostly in the player and settings
code.

This is why HM's web tool offers options a HubX ignores: the tool is
shared too, and the firmware quietly skips what its device doesn't have.
The power page style is one (AudioX only: a HubX resets it).

## Settings

- A RAM copy of the settings blob, 0x1AC bytes at `0x20000960`, laid out
  exactly like the blob the web tool reads and writes (the layout is in
  [research.md](research.md)). A second copy at `0x20001847` holds the one
  just received while it's being compared.
- `data_restore_config` (`0x0800E4A4`) writes the factory defaults: for
  example `0x80` in byte 1 (no pages with the animation behind), `2` as the
  current page, brightness `0x32` (50), parallax on (`0xB1`), keyboard ice
  off (`0xC0`).
- When new settings arrive (`CMD_CONFIG_DATA`, handled around
  `0x08032E40`), the firmware checks the pieces (index, length, order,
  total), compares old and new field by field to see what changed (EQ,
  gains, brightness…), copies them in, works out a checksum stored at
  `0x1AB`, and saves them to flash (`data.c`).
- Settings that matter to a host:
  - **bytes 7–8, the stored animation's frame count**, and 9–10 its frame
    interval. The hub doesn't set these when an animation arrives: the
    host must, or the animation never goes behind any page (next section).
  - byte 1, `128 |` the pages with the animation behind them.
  - the pages marker (`166`) and what follows: which pages tilting
    visits and their order.

## Pages and the animation behind them

The current page is a byte at `0x20000048` (2 power, 3 watch face,
4 animation, 5 spectrum, 6 answers, 7 player).

**The background check** (`0x0801B5CC`, given a page's bit) says yes
only when all of these hold:

1. byte 1 of the settings has `10` in its top two bits (the 128 marker)
   and the page's bit is set;
2. the stored frame count (bytes 7–8) isn't 0 and is no more than the
   hub's maximum (`0x2000001C`);
3. the animation is ready (`0x20000589`), no upload is running
   (`0x2000058A`), and a busy check (`0x0801D3E8`) passes.

**Which bit each page asks for** (a jump table on the current page at
`0x0801B67A`, the same on every device):

| page | bit |
|---|---|
| 2 power | 1 |
| 3 watch face | 16 |
| 4 animation | none (it's the animation itself) |
| 5 spectrum | 2 with feature 1 (AudioX), else 8 |
| 6 answers | 32 |
| 7 player | 4 |

**The player**: `0x080180B0` asks for bit 4 and uses the animation if
yes, otherwise its own built-in background picture (in the NOR image at
`0x90002794`). About 50 ms after the player page settles, with no screen
transition running (`0x08019010`), it sets a flag (byte 7 of the player's
state at `0x200003CC`, `0x08019294`) and the background starts to move.

**The Power page can be switched off.** HM's web tool always keeps page 2
in the pages tilting visits (settings byte m + 1), but the firmware takes
it cleared (tried 2026-11-30, `live_hide_power` in `src-tauri/src/hub.rs`):
the settings read back without it and the hub stayed on the watch face.
With no status reports coming, the watch face, player and spectrum pages
hide, so a hub with Power off and no host shows only its animation (and
answers, if on). hubtty never sends an empty page list: it falls back to
Power.

The animation object is at `0x200002B0`; `lv_port_gif.c` plays it. While an
animation is being uploaded the player stops taking HID data ("HID player
RX paused for GIF download") and every page shows its own background.

## Serial commands, as the firmware names them

From its log messages ("recv CMD_…"), in the handler in `task_usb.c`
(around `0x08032DE0`–`0x08033600`):

| number | firmware's name | what |
|---|---|---|
| 17 | `CMD_HANDSHAKE` | hello |
| 18 | `CMD_REQUIRE_CONFIG` | send me your settings |
| 19 | `CMD_CONFIG_DATA` | settings, in pieces |
| 33 | `CMD_DFU_BEGIN` | start a firmware update |
| 49 | `CMD_GIF_INFO` | an animation is coming (frames, interval, length, session) |
| 53 | `CMD_GIF_DOWNLOAD_CANCEL` | stop the animation upload |
| ? | `CMD_GIF_CLEAN` | delete the stored animation (not used by the web tool) |
| ? | `CMD_SWITCH_TO_GIF` | show the animation page (not used by the web tool) |

The rest (20 factory reset, 22 page, 34–38 update pieces, 50–54 animation
pieces and status, 80–85 watch face, 65 sound-level receipt) are in
[protocol.md](protocol.md) and [research.md](research.md).

## What a host has to do (learned the hard way)

- **After an animation upload, write its frame count and interval into
  the settings** (bytes 7–10), as HM's web tool does. Otherwise the hub
  plays it on its own page but never behind another page.
- **Change settings one at a time, starting from what the hub holds
  now**: read them, change your bytes, send them back. Two changes sent at
  once mix their pieces; an old copy undoes the hub's own changes.
- **Leave alone what you don't know**: the blob carries things for other
  devices and newer firmware; send it back byte for byte.
- **Keep the status report coming** (HID kind 1, once a second), or the
  hub hides its watch face, player and spectrum pages.

## Redoing the analysis

1. Get the images from HM's site (as the web tool does) and unpack them:
   `flash_bin_data_chip.bin.gz` and `flash_bin_data_nor.bin.gz` from
   `https://hmlab.tech/ultra/1.3.2/res/`. Keep them out of the repo
   (`tools/firmware/*.bin` is ignored).
2. `cd tools/firmware && bun install && bun dis.mjs <folder with chip.bin
   and nor.bin>` writes `chip.lst` and `nor.lst`: Thumb-2 listings
   (Capstone, Cortex-M) with each `ldr rX, [pc, #n]` and `adr` resolved to
   its value, and the text it points at when that's a string.
3. Start from the log messages: `grep -n 'recv CMD_' chip.lst` lands in
   the serial handler, `grep -n '"%s%s' chip.lst` lists every message
   with the code that prints it.

Two caveats: the listing decodes data as if it were code in places (the
tables between functions), and jump tables (`tbb`) have to be read by hand
from the bytes after the instruction.

## Address index (1.3.2)

| address | what |
|---|---|
| `0x08007800` | update flag (`0xABCDEF00`) |
| `0x08009000` | version bytes |
| `0x0800E4A4` | `data_restore_config`: factory settings |
| `0x08016040` | the animation background object's click handler ("gif_img_bk clicked") |
| `0x08018094` | is the player's background allowed to move |
| `0x080180B0` | the player's background: animation or built-in picture |
| `0x08019010` | is a screen transition running |
| `0x08019294` | the player marks its page as settled |
| `0x0801B5CC` | the page background check |
| `0x0801B630` | the background animation's per-frame update (with the page jump table at `0x0801B67A`) |
| `0x0801B808`–`0x0801B8D8` | device feature getters |
| `0x0801B8DC` | the device id |
| `0x08032E40` | `CMD_CONFIG_DATA` handling |
| `0x0803331E` | `CMD_DFU_BEGIN` handling |
| `0x080333A0` | `CMD_GIF_INFO` handling |
| `0x080379F4` | the device feature table |
| `0x20000048` | the current page |
| `0x200002B0` | the animation object |
| `0x200003CC` | the player's state |
| `0x20000960` | the settings (RAM copy) |
| `0x90002794` | the player's built-in background picture |

## Open questions

- The chip's exact part number.
- What features 2–16 of the device table mean.
- The numbers of `CMD_GIF_CLEAN` and `CMD_SWITCH_TO_GIF`.
- HID kinds hubtty doesn't send yet: 2 (volume), 3 (probably weather),
  0x13 (probably key presses, for keyboard ice).
- Whether the HubX can report each port's power (the older Z-NEO hub has a
  command for it; the HubX's power page measures it somewhere). Nothing
  found so far: no serial command or HID kind for it, faces get only the
  input voltage, and Windows doesn't know either (see research.md, "The
  ports, from Windows").
- The lights' settings and effects in the blob (bytes are listed in
  research.md, not yet tried).
- What's in the NOR image after its code: fonts and pictures, in LVGL's
  formats.
- What 1.3.4 (a test build) changes: five animation slots and read-back
  (commands 55–57).
