# hubtty

A small, local app for the **HM Lab HubX** USB hub and its 320 × 170 screen. It talks to the hub directly over USB (its serial port and HID channel), so you need neither HM Lab's web tool nor their HM Monitor background app.

- **Keeps the clock alive:** sends the time, CPU and memory use to the hub every second, which is what the hub's watch face page needs.
- **Switches pages:** watch face, GIF, power, player, spectrum.
- **Chooses the hub's pages:** which pages tilting the hub steps through (switch off the ones you don't want, such as answers).
- **Uploads a GIF** to the hub's full-screen animation page.
- **Builds watch faces** with terminal-style digit fonts (extruded, pixel, lcd, hatch), a date line, weekday, CPU and memory, and uploads them.
- **Tray app:** starts at login if you want, and stays out of the way.

Everything stays on your computer. hubtty talks only to the hub over USB: no internet, no account, no telemetry.

Unofficial and not affiliated with HM Lab. The protocol was worked out for interoperability and is written up in [docs/protocol.md](docs/protocol.md); what we understand of the hub's firmware is in [docs/firmware.md](docs/firmware.md) and the rest of the research in [docs/research.md](docs/research.md).

## Install

Download `hubtty_<version>_x64-setup.exe` from [Releases](https://github.com/wajenaqv/hubtty/releases) and run it. It installs for your user only (no admin). It isn't code-signed, so Windows may show "Windows protected your PC": choose **More info**, then **Run anyway**.

hubtty lives in the tray. Close any other program talking to the hub first (HM Lab's web tool, HM Monitor): only one can use it at a time.

## Status

Windows only for now. The player and spectrum pages need now-playing and audio messages that aren't decoded yet.

## Build

Needs [Rust](https://rustup.rs) and [Bun](https://bun.sh).

```
bun install
bun run tauri dev      # run it
bun run tauri build    # installer in src-tauri/target/release/bundle/nsis
```

## Licence

MIT
