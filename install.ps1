# hubtty: installs (or updates) the latest release.
#
#   irm https://raw.githubusercontent.com/wajenaqv/hubtty/main/install.ps1 | iex
#
# What it does: asks GitHub for the latest release, downloads its installer
# (hubtty_<version>_x64-setup.exe), runs it silently for your user only
# (no admin), and starts hubtty. Nothing else.
#
# Why a script: hubtty's installer isn't code-signed, so one downloaded in a
# browser gets the "Windows protected your PC" warning. A file downloaded by
# PowerShell isn't marked as coming from the internet, so it just runs.

& {
  $ErrorActionPreference = "Stop"
  $ProgressPreference = "SilentlyContinue"   # Windows PowerShell downloads crawl with the progress bar
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  $repo = "wajenaqv/hubtty"

  Write-Host "Finding the latest hubtty release..."
  $release = Invoke-RestMethod "https://api.github.com/repos/$repo/releases/latest" -Headers @{ "User-Agent" = "hubtty-installer" }
  $asset = $release.assets | Where-Object { $_.name -like "hubtty_*_x64-setup.exe" } | Select-Object -First 1
  if (-not $asset) { throw "Couldn't find a Windows installer on https://github.com/$repo/releases/latest" }

  $setup = Join-Path $env:TEMP $asset.name
  Write-Host "Downloading $($asset.name)..."
  Invoke-WebRequest $asset.browser_download_url -OutFile $setup -UseBasicParsing -Headers @{ "User-Agent" = "hubtty-installer" }

  # Updating: stop the running copy so its files can be replaced
  $running = Get-Process hubtty -ErrorAction SilentlyContinue
  if ($running) {
    Write-Host "Closing the running hubtty..."
    $running | Stop-Process -Force
    Start-Sleep -Seconds 1
  }

  Write-Host "Installing (for your user, no admin)..."
  $p = Start-Process $setup -ArgumentList "/S" -Wait -PassThru
  Remove-Item $setup -ErrorAction SilentlyContinue
  if ($p.ExitCode -ne 0) { throw "The installer stopped with code $($p.ExitCode)." }

  $exe = Join-Path $env:LOCALAPPDATA "hubtty\hubtty.exe"
  if (-not (Test-Path $exe)) { throw "Installed, but $exe isn't there." }
  Write-Host "Starting hubtty (it lives in the tray, by the clock)."
  Start-Process $exe
  Write-Host ""
  Write-Host "Done. Close HM Monitor and HM Lab's web tool if they're open: only one program can talk to the hub at a time."
}
