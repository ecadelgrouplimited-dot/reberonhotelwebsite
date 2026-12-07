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
mkdir -p dist
GOOS=windows GOARCH=386 CGO_ENABLED=0 "$GO" build -trimpath -ldflags "-H=windowsgui -s -w" -o "dist/ReberonCounterHelper-$VERSION.exe" .
echo "dist/ReberonCounterHelper-$VERSION.exe"
