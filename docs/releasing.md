# Releasing hubtty

Windows only, unsigned for now (SignPath Foundation, free for open source, is the plan for signing).

## Each release

1. Bump `version` in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json` (the same number in all three; `src-tauri/Cargo.lock` follows), and rewrite "What's new" at the top of `.github/release-notes.md`.
2. Commit, then tag and push:
   ```sh
   git tag v0.1.0
   git push origin v0.1.0
   ```
3. `.github/workflows/release.yml` builds on GitHub and makes a **draft** release with `hubtty_<version>_x64-setup.exe`, its `.sig` and `latest.json`.
4. Download the installer from the draft, run it from Explorer, try it, then press **Publish**. Installed copies find the new version within a day (they only see published releases).

## Update key (once, required)

In-app updates are signed with their own key; installed copies refuse anything else. **If it's lost, installed copies can never update themselves again** (everyone would have to download the next version by hand), so keep it and its password in your password manager.

1. Make the key in the repo folder (it asks for a password):
   ```sh
   bun run tauri signer generate -w hubtty-update.key
   ```
   `*.key` is git-ignored. Move the file to your password manager and delete it here afterwards.
2. Put the contents of `hubtty-update.key.pub` (it isn't secret) into `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`, and commit that.
3. Add two repository secrets (Settings → Secrets and variables → Actions, or with `gh`):
   ```sh
   gh secret set TAURI_SIGNING_PRIVATE_KEY < hubtty-update.key
   gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD
   ```

The release workflow stops at once if either half is missing.

## Windows Defender

Unsigned programs that start at login and talk to USB can be flagged by Defender's machine learning (the first local build was, as `Trojan:Win32/Bearfoos.A!ml`). After publishing, submit the installer as a false positive at https://www.microsoft.com/wdsi/filesubmission (software developer, "incorrectly detected").
