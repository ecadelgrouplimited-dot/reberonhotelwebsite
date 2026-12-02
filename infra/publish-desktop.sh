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
install -m 0644 "$TMP/update.json" "$DIR/update.json.new" && mv -f "$DIR/update.json.new" "$DIR/update.json"
echo "✓ Published. Installed copies will offer $VERSION within the hour (and install it when nobody is working)."
echo "  Check: curl -s $BASE/update.json | head"
