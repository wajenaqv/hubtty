## What's new in 0.1.5

- **The player standing up.** On the Player page, choose how the hub sits. The hub always draws its player lying down, so standing on its side hubtty turns what it sends instead: the cover stands upright, and **upright words** puts the title and artist a word to a line in the column beside it (**along the edge** keeps the big text running up the side, like a book's spine).
- **Leave out the bar and times.** A new choice on the Player page: hubtty doesn't tell the hub how long the song is, and the hub then draws no progress bar or times. Standing up, they were the only things left on their side.

## New in 0.1.4

- **Your face stays on.** With "sleep with the computer" on, the hub woke up on its first page (often your animation) after the screen went dark, and the face seemed gone. Now hubtty puts back the page it last showed a couple of seconds after the hub wakes. It does this only while tilting is off: with tilting on, the page is yours to change.

## New in 0.1.3

- **A simpler window.** The sidebar is now what you make for the hub: **Face**, **Animation** and **Player**. Face is the hub's one place for a design of yours, so every clock and the power board are in one gallery, with the one on the hub marked. Picking a design only changes the preview; **put this on the hub** sends it.
- **Hub pages** puts the pages the hub draws itself in one list, in the order tilting goes through them: show it or not, your animation behind it, the spectrum style, and show it now.
- **The main button stays in view.** The header is one line that stays at the top, with the page's button and how long a send takes.
- **Settings is a page** instead of a panel sliding in from the side.
- **Clocks for the hub standing up.** On the Face page, choose how the hub sits. Standing on its side, it gets faces made for the tall screen: **stacked** (hours over minutes, big), **column** (one digit under another, the date down the side), **tower** (the time over the CPU and memory rings), and upright versions of clock, stats and clock + stats. The faces you have lying down stay as they are.
- **Three new digit styles:** mono, shadow and segments, smooth and glowing, for any clock.

## What hubtty does

A small, local app for the HM Lab HubX's screen that replaces HM Lab's web tool and HM Monitor.

- **Face:** clocks in terminal-style digit styles (and AfterGlow's big, doom, 3d and flip-dot), the date, weekday, CPU and memory, placed where you like; or the power board, a circuit board with the live USB voltage and a pad at each port that lights while something is plugged in.
- **Animation:** put a GIF on the hub, and behind its pages.
- **Player:** what's playing on this computer (Spotify, browsers, any player Windows knows about), with the cover as characters and the title in JetBrains Mono.
- **Hub pages:** which of the hub's pages tilting visits, and what's behind them.
- **The hub's settings:** brightness, flipping, sleep, glitch and more.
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
