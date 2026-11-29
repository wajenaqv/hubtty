## What's new in 0.1.1

- **Much lighter window:** the previews are drawn about ten times a second instead of on every screen refresh, and not at all while the window is minimised (about 1% of a core minimised, was over a whole core).
- **Install with one line** in PowerShell, without the "Windows protected your PC" warning (below).

## What hubtty does

A small, local app for the HM Lab HubX's screen that replaces HM Lab's web tool and HM Monitor.

- **Clock:** watch faces in terminal-style digit styles (and AfterGlow's big, doom, 3d and flip-dot), the date, weekday, CPU and memory, placed where you like.
- **Player:** what's playing on this computer (Spotify, browsers, any player Windows knows about), with the cover as characters and the title in JetBrains Mono.
- **Power:** hubtty's own power page, a circuit board with the live USB voltage and a pad at each port that lights while something is plugged in (instead of the hub's own page, if you like).
- **Animation:** put a GIF on the hub, and behind its pages.
- **The hub's settings:** brightness, which pages tilting visits, flipping, sleep, glitch and more.
- **Updates:** hubtty looks for a new version once a day and installs it only when you click.

## Install

Paste this into PowerShell:

```powershell
irm https://raw.githubusercontent.com/wajenaqv/hubtty/main/install.ps1 | iex
```

It installs the latest release for your user only (no admin) and starts it.

Or download `hubtty_<version>_x64-setup.exe` below and run it. It isn't code-signed, so then Windows shows **"Windows protected your PC"**: choose **More info**, then **Run anyway**.

Close HM Monitor and HM Lab's web tool first: only one program can talk to the hub at a time.

Needs Windows 10 or 11 and a HubX. Tested on HubX firmware 1.3.2.

Unofficial and not affiliated with HM Lab.
