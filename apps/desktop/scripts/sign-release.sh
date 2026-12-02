#!/usr/bin/env bash
# Sign a release's update files on this machine (when CI couldn't — the GitHub secret wasn't usable).
#
#   apps/desktop/scripts/sign-release.sh house-v1.0.1
#
# Downloads the installers that installed copies update from (public GitHub release), signs them
# with ~/.tauri/reberon-house-updater.key, and writes update.json. Copy it to the server and run:
#   sudo ./infra/publish-desktop.sh house-v1.0.1 update.json
set -euo pipefail
cd "$(dirname "$0")/.."
TAG="${1:?usage: sign-release.sh house-vX.Y.Z}"
KEY="${KEY:-$HOME/.tauri/reberon-house-updater.key}"
REPO="${DESKTOP_REPO:-ecadelgrouplimited-dot/reberonhotelwebsite}"
V="${TAG#house-v}"
REL="https://github.com/$REPO/releases/download/$TAG"
OUT="${OUT:-$PWD/release-$V}"
mkdir -p "$OUT"
[ -f "$KEY" ] || { echo "No update key at $KEY" >&2; exit 1; }

# The hotel's PCs are Windows: by default only the Windows installer (ALL=1 for every system).
declare -A FILES=(
  ["windows-x86_64"]="The-House-$V-windows-x64-setup.exe"
  ["windows-x86_64-nsis"]="The-House-$V-windows-x64-setup.exe"
)
if [ "${ALL:-}" = 1 ]; then
  FILES["windows-x86_64-msi"]="The-House-$V-windows-x64.msi"
  FILES["darwin-x86_64"]="The-House-$V-macos-universal.app.tar.gz"
  FILES["darwin-aarch64"]="The-House-$V-macos-universal.app.tar.gz"
  FILES["linux-x86_64"]="The-House-$V-linux-x86_64.AppImage"
fi
for f in $(printf '%s\n' "${FILES[@]}" | sort -u); do
  [ -f "$OUT/$f" ] || curl -fsSL "$REL/$f" -o "$OUT/$f" || { echo "  (no $f in $TAG)"; rm -f "$OUT/$f"; continue; }
  TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" npx tauri signer sign -f "$KEY" -p "" "$OUT/$f" >/dev/null
  echo "  signed $f"
done
python3 - "$OUT" "$V" "$REL" <<PY
import json, os, sys, datetime
out, v, rel = sys.argv[1], sys.argv[2], sys.argv[3]
files = {$(for k in "${!FILES[@]}"; do printf '"%s": "%s", ' "$k" "${FILES[$k]}"; done)}
platforms = {}
for k, f in files.items():
    sig = os.path.join(out, f + ".sig")
    if os.path.exists(sig):
        platforms[k] = {"signature": open(sig).read().strip(), "url": f"{rel}/{f}"}
if "windows-x86_64" not in platforms:
    sys.exit("No Windows installer was signed")
json.dump({"version": v, "notes": f"The House Desktop {v}", "pub_date": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "platforms": platforms}, open(os.path.join(out, "update.json"), "w"), indent=2)
PY
echo "✓ $OUT/update.json — copy it to the server, then: sudo ./infra/publish-desktop.sh $TAG update.json"
