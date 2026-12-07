#!/usr/bin/env bash
# Publish the Counter Helper (apps/counter-helper) to https://reberonhotel.com/desktop.
#
#   apps/counter-helper/build.sh && infra/publish-counter-helper.sh
#
# Copies the .exe (versioned, plus ReberonCounterHelper.exe as "the latest") to the desktop download
# folder on the server with counter-helper.json, then rebuilds the /desktop page by publishing the
# current desktop release again (nothing new is downloaded; the page gains the helper card).
set -euo pipefail
cd "$(dirname "$0")/.."
SERVER="${DEPLOY_HOST:-root@72.62.185.212}"
DIR="${DESKTOP_DIR:-/srv/desktop}"
VERSION=$(sed -n 's/^\s*version = "\(.*\)"/\1/p' apps/counter-helper/main.go)
EXE="apps/counter-helper/dist/ReberonCounterHelper-$VERSION.exe"
[ -f "$EXE" ] || { echo "Build it first: apps/counter-helper/build.sh" >&2; exit 1; }
NAME="ReberonCounterHelper-$VERSION.exe"
SHA=$(sha256sum "$EXE" | cut -d' ' -f1)
SIZE=$(stat -c %s "$EXE")
TAG="house-v$(sed -n 's/.*"version": "\(.*\)".*/\1/p' apps/desktop/src-tauri/tauri.conf.json | head -1)"
scp -q "$EXE" "$SERVER:$DIR/$NAME"
ssh "$SERVER" "cd $DIR && chmod 0644 $NAME && cp -f $NAME ReberonCounterHelper.exe && echo '$SHA  $NAME' | sha256sum -c --status && printf '{\"version\":\"%s\",\"name\":\"%s\",\"size\":%s,\"sha256\":\"%s\"}\n' $VERSION $NAME $SIZE $SHA > counter-helper.json"
ssh "$SERVER" "bash -s $TAG" < infra/publish-desktop.sh | tail -1
echo "✓ Counter Helper $VERSION: https://reberonhotel.com/desktop/$NAME"
