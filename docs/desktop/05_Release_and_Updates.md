# 05 — Release and updates

How installers get built for every system, signed for updates, published, and how installed copies
update themselves. Follows the process proven with SBB Desktop (`SBB/docs/desktop-v2/05_Release_Windows_macOS.md`).

## 0. How it fits together

```
 you                 GitHub Actions                         the VPS (Caddy)                  hotel PCs
 push tag        →   builds Windows, macOS, Linux       →   publish script copies files  →   download page
 house-v1.0.0        signs the update files (.sig)           into /srv/desktop/<version>      installed apps read
                     makes a GitHub release                  writes update.json + latest.json update.json, update
```

| Piece | Where |
|---|---|
| App version | `apps/desktop/src-tauri/tauri.conf.json`, `apps/desktop/src-tauri/Cargo.toml`, `apps/desktop/package.json` — **all three the same** |
| Release workflow | `.github/workflows/desktop-release.yml`, on tags `house-v*` |
| Update signing key | `~/.tauri/reberon-house-updater.key` (private) — public half in `tauri.conf.json` → `plugins.updater.pubkey` |
| Downloads | `https://house.reberonhotel.com/desktop/` (Caddy `handle_path /desktop/*` → `file_server` on `/srv/desktop`, before the reverse proxy to the House) |
| Update manifest | `https://house.reberonhotel.com/desktop/update.json` |

## 1. One-time setup

### 1.1 Make the update key — and back it up before anything else

```bash
cd apps/desktop
npx tauri signer generate -w ~/.tauri/reberon-house-updater.key
# prints the public key: paste it into tauri.conf.json → plugins.updater.pubkey
```

- This key is **only for updates** (not a Windows/Apple certificate). Installed apps accept an update
  only if it is signed with it. **Lose it and no installed copy can ever update again.**
- Back up `reberon-house-updater.key` and `.key.pub` to an encrypted USB drive in the office and a
  password manager. Never commit, email or paste it into chat.
- **It is a different key from SBB's.** Don't reuse `~/.tauri/sbb-desktop-updater.key`.

### 1.2 GitHub secret

Repository → Settings → Secrets and variables → Actions → `TAURI_SIGNING_PRIVATE_KEY` = the whole key
file. If the key has a password, also `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (GitHub refuses empty
secrets, so leave it out for an empty password). The workflow stops with "No update signatures" if
the secret is missing — on purpose.

### 1.3 Server

Create `/srv/desktop`, add the Caddy route, and a read-only GitHub token for the publish script in
`/root/.config/reberon-release-token` (`chmod 600`, typed on the server).

## 2. `tauri.conf.json` (release-relevant parts)

```json
{
  "productName": "The House",
  "version": "1.0.0",
  "identifier": "com.reberonhotel.house",
  "bundle": {
    "active": true,
    "targets": ["nsis", "msi", "dmg", "app", "deb", "rpm", "appimage"],
    "category": "Business",
    "publisher": "Ecadel Group Limited",
    "copyright": "© 2026 Reberon Hotel · Technology by Ecadel Group Limited",
    "shortDescription": "The House — Reberon Hotel",
    "icon": ["icons/32x32.png", "icons/128x128.png", "icons/128x128@2x.png", "icons/icon.icns", "icons/icon.ico"],
    "windows": { "webviewInstallMode": { "type": "embedBootstrapper" }, "nsis": { "installMode": "currentUser" } },
    "macOS": { "minimumSystemVersion": "10.15", "signingIdentity": "-" },
    "createUpdaterArtifacts": true
  },
  "plugins": {
    "updater": {
      "pubkey": "<public key from 1.1>",
      "endpoints": ["https://house.reberonhotel.com/desktop/update.json"],
      "windows": { "installMode": "passive" }
    },
    "deep-link": { "desktop": { "schemes": ["reberon"] } }
  }
}
```

`embedBootstrapper` installs WebView2 on the rare Windows 10 PC without it. `currentUser` installs
need no administrator password. `signingIdentity: "-"` ad-hoc signs on macOS until we have a
Developer ID.

## 3. The workflow (summary)

Copy SBB's `.github/workflows/desktop-v2-release.yml`, changing names and paths:

- matrix: `windows-latest` (`--bundles nsis msi`), `macos-latest`
  (`--target universal-apple-darwin --bundles app dmg`), `ubuntu-22.04` (`--bundles deb rpm appimage`);
- check the tag matches `tauri.conf.json`'s version;
- Linux deps: `libwebkit2gtk-4.1-dev build-essential curl wget file rpm libxdo-dev libssl-dev
  libayatana-appindicator3-dev librsvg2-dev libudev-dev libdbus-1-dev`;
- `pnpm install --frozen-lockfile` at the repo root (the desktop imports `apps/admin` and `packages/*`);
- **`npx tauri build …` directly** — through `npm/pnpm run`, `--bundles` is eaten by the package
  manager (an SBB lesson);
- rename to `The-House-<v>-windows-x64-setup.exe`, `…-macos-universal.dmg`, etc., keep `.sig` files;
- publish job: `SHA256SUMS`, `latest.json` (for the download page) and the GitHub release.

## 4. Every release

```bash
# 1. bump the version in the three files (numbers only — "1.0.1", never "1.0.1-beta": the MSI rejects letters)
# 2. commit, tag, push
git commit -am "release: The House desktop 1.0.1"
git tag house-v1.0.1 && git push && git push origin house-v1.0.1
# 3. wait for the green jobs, then on the server
ssh root@<server> 'bash -s house-v1.0.1' < infra/publish-desktop.sh   # downloads, checks SHA256SUMS, writes update.json
```

`update.json` (Tauri's static format) lists each platform with its URL and `.sig` contents. Installed
apps check it at start and every six hours, download and verify in the background, and show
**"The House 1.0.1 is ready — Restart to update"**. Never forced mid-shift; "Later" waits for the
next start.

Rules: versions only go up; there is no rollback (fix forward with a higher version); old versions
stay in `/srv/desktop/<version>/`.

## 5. Test before telling staff

On one Windows PC and one Mac, each release: install → sign in → PIN switch → print a folio and a
receipt → alerts → turn Wi-Fi off, make a change, turn it on, see it sync → keep the previous version
installed and check it offers the update.

Expected warnings until §6: Windows SmartScreen ("More info → Run anyway"); macOS "could not verify"
(System Settings → Privacy & Security → Open Anyway) or "damaged" (`xattr -cr "/Applications/The House.app"`).

## 6. Signing (before rolling out to every PC)

| System | Route | Cost (approx.) |
|---|---|---|
| Windows | **Azure Trusted Signing** (needs verified organisation documents for Ecadel Group / Reberon), or an OV certificate with cloud signing (SSL.com eSigner, DigiCert KeyLocker) | ~USD 10/month, or USD 200–600/year |
| macOS | Apple Developer Program (organisation, needs a D-U-N-S number), Developer ID Application certificate, notarisation in CI | USD 99/year |
| Linux | None needed; publish checksums | — |

Windows: `bundle.windows.signCommand` with the vendor's command. macOS: secrets `APPLE_CERTIFICATE`,
`APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD` (app-specific),
`APPLE_TEAM_ID` passed to the macOS job; remove `"signingIdentity": "-"`. The update key (§1) stays
exactly as it is.

## 7. Checklist

**Once:** ☐ key generated and backed up twice ☐ public key in `tauri.conf.json` ☐ GitHub secret
☐ Caddy `/desktop` route + `/srv/desktop` ☐ server read token ☐ icons generated (`npx tauri icon`)

**Each release:** ☐ version ×3 ☐ tag ☐ green jobs ☐ release has installers + `.sig` ☐ publish
script ☐ `update.json` lists windows, darwin, linux ☐ tested on a PC and a Mac ☐ older copy updated
