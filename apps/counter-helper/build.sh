#!/usr/bin/env bash
# Build ReberonCounterHelper.exe for Windows 7+ (32-bit, runs on 64-bit too).
# Go 1.20 is the last Go that targets Windows 7, so it is pinned here and fetched (checksum-checked)
# into ~/.cache when missing.  Output: apps/counter-helper/dist/ReberonCounterHelper-<version>.exe
set -euo pipefail
cd "$(dirname "$0")"
GOV=1.20.14
SUM=ff445e48af27f93f66bd949ae060d97991c83e11289009d311f25426258f9c44
GODIR="${HOME}/.cache/reberon/go$GOV"
if [ ! -x "$GODIR/go/bin/go" ]; then
  mkdir -p "$GODIR"
  curl -fsSL "https://go.dev/dl/go$GOV.linux-amd64.tar.gz" -o "$GODIR/go.tgz"
  echo "$SUM  $GODIR/go.tgz" | sha256sum -c --status || { echo "Go download checksum mismatch" >&2; exit 1; }
  tar -C "$GODIR" -xzf "$GODIR/go.tgz" && rm "$GODIR/go.tgz"
fi
GO="$GODIR/go/bin/go"
VERSION=$(sed -n 's/^\s*version = "\(.*\)"/\1/p' main.go)
"$GO" vet ./... && "$GO" test ./...
# Icon, version details and Windows manifest (winres/app.rc) as an object the Go linker picks up.
WINDRES=$(command -v llvm-windres || ls /usr/bin/llvm-windres-* 2>/dev/null | sort -V | tail -1 || true)
[ -n "$WINDRES" ] || { echo "Needs llvm-windres (apt install llvm) for the icon and version details" >&2; exit 1; }
IFS=. read -r MAJ MIN PAT <<<"$VERSION"
sed "s/@MAJ@/$MAJ/g;s/@MIN@/$MIN/g;s/@PAT@/$PAT/g;s/@VER@/$VERSION/g" winres/app.rc > winres/build.rc
sed -i "s/version=\"[0-9.]*\" processorArchitecture/version=\"$MAJ.$MIN.$PAT.0\" processorArchitecture/" winres/app.manifest
(cd winres && "$WINDRES" --target=pe-i386 -i build.rc -o ../rsrc_windows_386.syso)
rm winres/build.rc
trap 'rm -f rsrc_windows_386.syso' EXIT
mkdir -p dist
GOOS=windows GOARCH=386 CGO_ENABLED=0 "$GO" build -trimpath -ldflags "-H=windowsgui -s -w" -o "dist/ReberonCounterHelper-$VERSION.exe" .
echo "dist/ReberonCounterHelper-$VERSION.exe"
