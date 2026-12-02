# 06 — Developer setup

## 1. Prerequisites

| | Linux (Ubuntu/Debian — our dev machine) | Windows 10/11 | macOS 10.15+ |
|---|---|---|---|
| Webview | WebKitGTK **4.1** (dev package below) | WebView2 (built in since 2020) | WKWebView (built in) |
| Build tools | `build-essential` | Visual Studio C++ Build Tools ("Desktop development with C++") | `xcode-select --install` |
| Rust | stable ≥ 1.77 (`rustup`) | same | same |
| Node / pnpm | Node ≥ 20, pnpm 10 (the monorepo's) | same | same |

Linux system libraries (once):

```bash
sudo apt-get update
sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev libudev-dev
# receipt printers over USB without root (Phase 2), then log out and back in:
sudo usermod -aG lp,dialout $USER
```

Rust (once): `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`.

**This machine (2026-11-30):** Rust 1.95, WebKitGTK 4.1 dev (2.52.6), Node 24, pnpm 10 — ready.

## 2. Running it

```bash
# 1. The usual local stack (database, Redis, Mailpit, API) — see docs/planning/11-engineering.md
docker compose -f infra/docker-compose.yml up -d postgres redis mailpit
pnpm --filter @reberon/api dev            # API on :4000

# 2. The desktop window (Vite on :1430 + the Rust shell)
pnpm --filter @reberon/desktop dev:app     # = scripts/dev.sh → tauri dev with a clean environment
```

`dev:app` wraps `tauri dev` and removes what the **snap build of VS Code** leaks into its terminals
(`GTK_PATH`, `GIO_MODULE_DIR`, `LOCPATH`…). Without that, the app crashes at start with
`symbol lookup error … libpthread.so.0: undefined symbol: __libc_pthread_init`.

The first `tauri dev` compiles ~300 crates (5–8 minutes). After that, Rust rebuilds are incremental
and React hot-reloads, including edits to House pages in `apps/admin` (Vite watches them).

The desktop points at `http://localhost:4000` in dev (from `config.json` or the sign-in screen's
"Server" field) and `https://api.reberonhotel.com` in release.

### Just the web side, without Rust

`pnpm --filter @reberon/desktop dev` serves the UI at http://localhost:1430 in a browser. It renders,
but every `invoke()` fails — the sign-in screen says "Open this in the app window".

## 3. Commands

| Task | Command (inside `apps/desktop`) |
|---|---|
| Dev window | `pnpm tauri dev` |
| Typecheck | `pnpm typecheck` |
| Rust tests (no webview needed) | `cd src-tauri && cargo test` |
| End-to-end offline/sync test against the local API | see [08 §5](08_Offline_and_Sync.md#5-tests) |
| Drive the dev window from scripts (debug builds only) | start with `REBERON_DEV_CONTROL=1`, then `printf '%s' "<js>" \| nc -q0 127.0.0.1 1431` (first line `//win:<label or prefix*>` targets other windows); scripts report back with `invoke('dev_log', {msg})` |
| Local release build (Linux) | `npx tauri build --bundles deb appimage` — `npx`, not `pnpm run` (it swallows `--bundles`) |
| Icons from the Reberon mark | `npx tauri icon ../admin/public/icon-512.png` (a 1024 px square PNG is better) |
| Update key | `npx tauri signer generate -w ~/.tauri/reberon-house-updater.key` (05 §1.1) |

Installers land in `apps/desktop/src-tauri/target/release/bundle/`.

## 4. Debugging

- Right-click → **Inspect** opens the webview's dev tools in `tauri dev` (Linux/Windows; on macOS
  enable "devtools" in dev builds).
- Rust logs: `tauri-plugin-log` writes to the terminal and to the app log folder
  (`~/.local/share/com.reberonhotel.house/logs` on Linux, `%APPDATA%\com.reberonhotel.house\logs`
  on Windows, `~/Library/Logs/com.reberonhotel.house` on macOS).
- App data (config, offline store): Linux `~/.local/share/com.reberonhotel.house/`, Windows
  `%APPDATA%\com.reberonhotel.house\`, macOS `~/Library/Application Support/com.reberonhotel.house/`.
- Secrets: in the OS credential store under `com.reberonhotel.house` (Seahorse on Linux, Credential
  Manager on Windows, Keychain Access on macOS). Delete there to force a fresh sign-in.

## 5. Troubleshooting (mostly from building SBB)

| Symptom | Fix |
|---|---|
| `Package 'webkit2gtk-4.1' not found` | Install `libwebkit2gtk-4.1-dev`. The older 4.0 package is not a substitute. |
| `linker 'cc' not found` | `build-essential` missing. |
| `cannot find module '@tauri-apps/api/core'` in a browser tab | Expected — use `pnpm tauri dev`. |
| Hooks break ("Invalid hook call") | Two copies of React: keep `resolve.dedupe: ['react','react-dom','@tanstack/react-query']`. |
| An alias doesn't apply | Vite matches string alias keys as prefixes; use anchored regexes, most specific first. |
| A House page uses an env value that is `undefined` | Add it to `define` in `vite.config.ts` (02 §4). |
| `pnpm install` crawls / times out | Prefer IPv4: `NODE_OPTIONS=--dns-result-order=ipv4first pnpm install`. |
| First `tauri dev` hangs on "Updating crates.io index" | Normal on slow networks; wait. |
| Release build refuses to start | Icons missing — run `npx tauri icon`. |
| The global shortcut doesn't register | Another program owns `Ctrl+Shift+Space`; the app still works, the shortcut works inside it. |
| USB printer "permission denied" (Linux) | `lp,dialout` groups + log out/in, or use a CUPS raw queue. |
| `symbol lookup error … __libc_pthread_init` at start | Started from snap VS Code's terminal: use `pnpm dev:app` (scripts/dev.sh). |
| The window freezes when printing or opening a window | A **synchronous** Tauri command runs on the main thread; printing and creating windows wait for the main thread → deadlock. Such commands must be `async` (they are: `open_print`, `print_window`, `open_saved`, `set_device`). |
| Screenshots of the dev window on Wayland | Run with `GDK_BACKEND=x11`, then `import -window <id>` (`xwininfo -root -tree` lists ids). GTK print dialogs open through the desktop portal and don't appear in X11 captures. |
