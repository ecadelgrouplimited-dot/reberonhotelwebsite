#!/usr/bin/env bash
# `pnpm tauri dev` with the environment cleaned of what the snap build of VS Code leaks into its
# terminals (GTK_PATH, GIO_MODULE_DIR, LOCPATH…). Those make the app load the snap's own system
# libraries and crash at start with "symbol lookup error … __libc_pthread_init".
set -euo pipefail
cd "$(dirname "$0")/.."
for v in GTK_PATH GTK_EXE_PREFIX GTK_IM_MODULE_FILE GIO_MODULE_DIR GSETTINGS_SCHEMA_DIR LOCPATH GDK_PIXBUF_MODULE_FILE GDK_PIXBUF_MODULEDIR GIO_LAUNCHED_DESKTOP_FILE; do
  unset "$v"
done
[ -n "${XDG_DATA_DIRS_VSCODE_SNAP_ORIG:-}" ] && export XDG_DATA_DIRS="$XDG_DATA_DIRS_VSCODE_SNAP_ORIG"
[ -n "${XDG_CONFIG_DIRS_VSCODE_SNAP_ORIG:-}" ] && export XDG_CONFIG_DIRS="$XDG_CONFIG_DIRS_VSCODE_SNAP_ORIG"
exec pnpm tauri dev "$@"
