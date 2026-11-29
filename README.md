# hubtty

A small, local app for the **HM Lab HubX** USB hub and its 320 × 170 screen. It talks to the hub directly over USB (its serial port and HID channel), so you need neither HM Lab's web tool nor their HM Monitor background app.

- **Keeps the clock alive:** sends the time, CPU and memory use to the hub every second, which is what the hub's watch face page needs.
- **Switches pages:** watch face, GIF, power, answers.
- **Uploads a GIF** to the hub's full-screen animation page.
- **Builds watch faces** with terminal-style digit fonts (extruded, pixel, lcd, hatch) and uploads them.
- **Tray app:** starts at login if you want, and stays out of the way.

Everything stays on your computer. hubtty talks only to the hub over USB: no internet, no account, no telemetry.

Unofficial and not affiliated with HM Lab. The protocol was worked out for interoperability and is written up in [docs/protocol.md](docs/protocol.md).

## Status

Windows only for now. The player and spectrum pages need messages that aren't decoded yet.

## Build

Needs [Rust](https://rustup.rs) and [Bun](https://bun.sh).

```
bun install
bun run tauri dev      # run it
bun run tauri build    # installer in src-tauri/target/release/bundle
```

## Licence

MIT
