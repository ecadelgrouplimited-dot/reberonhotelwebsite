#!/usr/bin/env bash
# Publish a The House Desktop release to this server, so installed copies update themselves.
#
#   sudo ./infra/publish-desktop.sh house-v1.0.1                 # CI signed the release (latest.json on GitHub)
#   sudo ./infra/publish-desktop.sh house-v1.0.1 update.json     # an update.json signed on the dev machine
#                                                                  (apps/desktop/scripts/sign-release.sh)
#
# Downloads the installers from the public GitHub release into /srv/desktop, checks each against
# SHA256SUMS, and writes /srv/desktop/update.json — the first address installed copies ask
# (https://reberonhotel.com/desktop/update.json). Older versions stay in place; nothing is deleted.
set -euo pipefail

TAG="${1:?usage: publish-desktop.sh house-vX.Y.Z [signed-update.json]}"
SIGNED="${2:-}"
REPO="${DESKTOP_REPO:-ecadelgrouplimited-dot/reberonhotelwebsite}"
DIR="${DESKTOP_DIR:-/srv/desktop}"
BASE="${DESKTOP_BASE_URL:-https://reberonhotel.com/desktop}"
# Only some files (a regex), e.g. DESKTOP_FILES=windows. Default: every installer in the release.
ONLY="${DESKTOP_FILES:-.}"
VERSION="${TAG#house-v}"
REL="https://github.com/$REPO/releases/download/$TAG"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "→ The House Desktop $VERSION from $REPO"
curl -fsSL "$REL/SHA256SUMS" -o "$TMP/SHA256SUMS" || { echo "No release $TAG (or it isn't finished building yet)." >&2; exit 1; }

mkdir -p "$DIR"
while read -r sum name; do
  [ -n "$name" ] || continue
  echo "$name" | grep -Eq "$ONLY" || continue
  if [ -f "$DIR/$name" ] && echo "$sum  $DIR/$name" | sha256sum -c --status; then
    echo "  have $name"
    continue
  fi
  echo "  get  $name"
  curl -fsSL "$REL/$name" -o "$TMP/$name"
  (cd "$TMP" && echo "$sum  $name" | sha256sum -c --status) || { echo "Checksum mismatch for $name — not published." >&2; exit 1; }
  install -m 0644 "$TMP/$name" "$DIR/$name"
done < "$TMP/SHA256SUMS"
curl -fsSL "$REL/downloads.json" -o "$TMP/downloads.json" 2>/dev/null && install -m 0644 "$TMP/downloads.json" "$DIR/downloads.json" || true

# The update manifest: signed by CI (latest.json in the release) or on the dev machine (argument).
if [ -n "$SIGNED" ]; then
  cp "$SIGNED" "$TMP/update.json"
elif curl -fsSL "$REL/latest.json" -o "$TMP/latest.json" 2>/dev/null; then
  cp "$TMP/latest.json" "$TMP/update.json"
else
  echo "This release has no update signatures (the TAURI_SIGNING_PRIVATE_KEY secret wasn't usable)." >&2
  echo "On the dev machine: apps/desktop/scripts/sign-release.sh $TAG — then run this again with the update.json it makes." >&2
  exit 1
fi

# Point every download at this server, and make sure it's the version we just published.
python3 - "$TMP/update.json" "$BASE" "$VERSION" <<'PY'
import json, sys
path, base, version = sys.argv[1], sys.argv[2].rstrip("/"), sys.argv[3]
d = json.load(open(path))
if d.get("version") != version:
    sys.exit(f"update.json is for {d.get('version')}, not {version}")
for p in d["platforms"].values():
    if not p.get("signature"):
        sys.exit("update.json has an unsigned platform")
    p["url"] = f"{base}/{p['url'].rsplit('/', 1)[-1]}"
json.dump(d, open(path, "w"), indent=2)
PY
# Linux copies installed from a .deb or .rpm look for their own package (linux-x86_64-deb / -rpm); only the
# AppImage can take the generic entry. Without these they download the AppImage and fail with
# "invalid updater binary format".
for kind in deb rpm; do
  f="The-House-$VERSION-linux-$([ $kind = deb ] && echo amd64 || echo x86_64).$kind"
  curl -fsSL "$REL/$f.sig" -o "$TMP/$f.sig" || { echo "No signature for $f; Linux $kind installs won't update." >&2; continue; }
  python3 - "$TMP/update.json" "$BASE" "$f" "$kind" "$TMP/$f.sig" <<'PY'
import json, sys
path, base, name, kind, sig = sys.argv[1:6]
d = json.load(open(path))
d["platforms"][f"linux-x86_64-{kind}"] = {"signature": open(sig).read().strip(), "url": f"{base.rstrip('/')}/{name}"}
json.dump(d, open(path, "w"), indent=2)
PY
done
install -m 0644 "$TMP/update.json" "$DIR/update.json.new" && mv -f "$DIR/update.json.new" "$DIR/update.json"
# The download page: point downloads.json at this server, refresh the unversioned Windows names, and
# regenerate /desktop/ from it so the page always shows the version just published.
python3 - "$DIR" "$BASE" "$VERSION" <<'PY'
import json, os, shutil, sys
d, base, version = sys.argv[1], sys.argv[2].rstrip("/"), sys.argv[3]
path = os.path.join(d, "downloads.json")
if not os.path.exists(path):
    sys.exit("No downloads.json in this release; the /desktop page was not updated.")
dl = json.load(open(path))
if dl.get("version") != version:
    sys.exit(f"downloads.json is for {dl.get('version')}, not {version}")
rows = ""
for f in dl["files"]:
    f["url"] = f"{base}/{f['name']}"
    if f["name"].endswith("-windows-x64-setup.exe"):
        shutil.copy2(os.path.join(d, f["name"]), os.path.join(d, "The-House-windows-x64-setup.exe"))
    if f["name"].endswith("-windows-x64.msi"):
        shutil.copy2(os.path.join(d, f["name"]), os.path.join(d, "The-House-windows-x64.msi"))
    rec = " · Recommended for hotel Windows PCs" if f["name"].endswith("-setup.exe") else ""
    rows += f'<a class="row" href="{f["url"]}"><div><strong>{f["label"]}</strong><span>{f["name"]} · {f["size"]/1048576:.1f} MB{rec}</span></div><span class="btn">Download</span></a>'
json.dump(dl, open(path, "w"), indent=2)
# The Counter Helper for Windows 7 POS terminals (infra/publish-counter-helper.sh), when published.
helper = ""
hp = os.path.join(d, "counter-helper.json")
if os.path.exists(hp):
    h = json.load(open(hp))
    helper = (f'<h2>Windows 7 POS terminals</h2><p class="sub2">For tills that can&rsquo;t run The House Desktop. It opens the House in the browser, starts with Windows and shows each bill on the terminal&rsquo;s red customer display. Nothing to install: download it, run it once, pick the display&rsquo;s port and press Test.</p>'
              f'<a class="row" href="{base}/{h["name"]}"><div><strong>Reberon Counter Helper {h["version"]} for Windows 7, 8, 10 and 11</strong><span>{h["name"]} · {h["size"]/1048576:.1f} MB · SHA-256 {h["sha256"][:16]}…</span></div><span class="btn">Download</span></a>'
              '<p class="note"><strong>Browser on Windows 7:</strong> Chrome and Edge stopped at version 109 there, which shows the House with some colours missing. Install <a href="https://win32subsystem.live/supermium/" style="color:#f0a35e">Supermium</a> (a current Chromium that runs on Windows 7); the helper uses it automatically. Settings any time: <strong>http://127.0.0.1:17361</strong> on the till.</p>')
html = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>The House Desktop · Reberon Hotel</title>
<style>
body{margin:0;font:15px/1.55 system-ui,-apple-system,Segoe UI,sans-serif;background:#121530;color:#f8fafc;display:grid;place-items:center;min-height:100vh;padding:24px}
main{max-width:680px;width:100%;background:#1a1e43;border:1px solid rgba(255,255,255,.12);border-radius:20px;padding:32px;box-shadow:0 24px 64px rgba(0,0,0,.35)}
h1{margin:0 0 6px;font-size:26px}p.sub{margin:0 0 24px;color:rgba(255,255,255,.7);font-size:14px}
.hero{display:flex;align-items:center;justify-content:space-between;gap:16px;background:#d76e1b;color:#fff;text-decoration:none;padding:18px 22px;border-radius:14px;font-weight:600;margin-bottom:20px}
.hero small{display:block;font-weight:400;opacity:.9;font-size:12.5px;margin-top:2px}
.list{display:grid;gap:10px}
.row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;border-radius:12px;border:1px solid rgba(255,255,255,.1);color:#f8fafc;text-decoration:none;background:rgba(255,255,255,.03)}
.row:hover{border-color:rgba(255,255,255,.3);background:rgba(255,255,255,.06)}
.row span{display:block;font-size:12px;color:rgba(255,255,255,.65);margin-top:2px}
.row .btn{font-size:13px;font-weight:600;color:#f0a35e;white-space:nowrap}
h2{margin:30px 0 4px;font-size:18px}p.sub2{margin:0 0 14px;color:rgba(255,255,255,.7);font-size:13.5px}
.note{margin-top:20px;font-size:12.5px;color:rgba(255,255,255,.65);border-top:1px solid rgba(255,255,255,.1);padding-top:16px}
</style></head><body><main>
<h1>The House Desktop @V@</h1>
<p class="sub">Reberon Hotel staff application: Front Desk, Room Planner, Reservations, POS, Stock, Kitchen Screen, Housekeeping, HR &amp; Finance, with encrypted offline sync, receipt printing, cash drawer &amp; customer display.</p>
<a class="hero" href="@B@/The-House-windows-x64-setup.exe"><div>Download for Windows 10 / 11 (.exe)<small>Version @V@ · No administrator password required · Automatic signed updates</small></div><span>Download .exe →</span></a>
<div class="list">@ROWS@</div>
<p class="note"><strong>First launch on Windows:</strong> if SmartScreen says &ldquo;Windows protected your PC&rdquo;, click <strong>More info → Run anyway</strong> once.</p>
<p class="note"><strong>Linux:</strong> the AppImage, .deb and .rpm all update themselves.</p>
@HELPER@
</main></body></html>""".replace("@V@", version).replace("@B@", base).replace("@ROWS@", rows).replace("@HELPER@", helper)
open(os.path.join(d, "index.html"), "w").write(html)
PY

echo "✓ Published. Installed copies will offer $VERSION within the hour (and install it when nobody is working)."
echo "  Check: curl -s $BASE/update.json | head"
