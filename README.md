# hubtty

A small, local app for the **HM Lab HubX** USB hub and its 320 × 170 screen. It talks to the hub directly over USB, so you need neither HM Lab's web tool nor their HM Monitor background app.

- **Clock:** watch faces in terminal-style digit styles (extruded, pixel, lcd, hatch, and AfterGlow's big, doom, 3d and flip-dot), with the date, weekday, CPU and memory, centred or where you like. hubtty sends the time every second, which the hub's clock needs.
- **Player:** what's playing on this computer (Spotify, a browser, any player Windows knows about): the cover as coloured characters or the real picture, the title big in JetBrains Mono, three layouts.
- **Power:** hubtty's own power page, a circuit board with the live USB voltage and a pad at each port that lights while something is plugged in. Use it instead of the hub's own Power page, or keep theirs.
- **Spectrum:** the hub's music bars, moving to whatever this computer plays.
- **Animation:** put a GIF, PNG or JPG on the hub's animation page, and behind its other pages.
- **The hub's settings:** brightness, which pages tilting visits, upside down, sleep with the computer, glitch, parallax.
- **Tray app:** starts at login if you choose, and stays out of the way. Updates itself when you click.

Everything stays on your computer. hubtty talks to the hub over USB, and to GitHub once a day to look for a new version (you can switch that off). No account, no telemetry. It listens to what the speakers play for the spectrum, never the microphone, and keeps nothing.

Unofficial and not affiliated with HM Lab. The protocol was worked out for interoperability and is written up in [docs/protocol.md](docs/protocol.md); what we understand of the hub's firmware is in [docs/firmware.md](docs/firmware.md), and the rest of the research in [docs/research.md](docs/research.md).

## Install

Paste this into PowerShell (Start → type "PowerShell"):

```powershell
irm https://raw.githubusercontent.com/wajenaqv/hubtty/main/install.ps1 | iex
```

It downloads the latest release, installs it for your user only (no admin) and starts it. Read [install.ps1](install.ps1) first if you like. Run the same line again to update by hand; hubtty also updates itself from its tray menu.

Or download `hubtty_<version>_x64-setup.exe` from [Releases](https://github.com/wajenaqv/hubtty/releases) and run it. It isn't code-signed, so then Windows shows **"Windows protected your PC"**: choose **More info**, then **Run anyway**. (The PowerShell line skips that, because files PowerShell downloads aren't marked as coming from the internet.)

hubtty lives in the tray. Close HM Monitor and HM Lab's web tool first: only one program can talk to the hub at a time.

## Needs

- Windows 10 or 11.
- A HubX. hubtty was worked out on firmware **1.3.2** and says so if your hub has another version.

## What it can't do

- **Watts per port.** Nothing reports them, not the hub to other programs and not Windows. hubtty's power page shows the voltage coming in and which ports are in use instead.
- **macOS and Linux.** Windows only for now.
- **Firmware updates.** Use HM Lab's web tool for those.
- **While hubtty is closed** the hub can't show watch faces (the clock, hubtty's power page), the player or the spectrum: they need the time and the music from hubtty.

## Build

Needs [Rust](https://rustup.rs) and [Bun](https://bun.sh).

```
bun install
bun run tauri dev      # run it
bun run tauri build    # installer in src-tauri/target/release/bundle/nsis
```

Releases: [docs/releasing.md](docs/releasing.md).

## Licence

MIT. JetBrains Mono (in `src-tauri/fonts`) is under the SIL Open Font License.
