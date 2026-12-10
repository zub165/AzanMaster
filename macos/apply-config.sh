#!/bin/bash

set -euo pipefail

if [ "$#" -lt 1 ]; then
    echo "Usage: $0 /path/to/azan.conf.json" >&2
    exit 1
fi

SRC="$1"
if [ ! -f "$SRC" ]; then
    echo "Config file not found: $SRC" >&2
    echo "If the file is in ~/Downloads, macOS may block Terminal from reading it." >&2
    echo "Save azan.conf.json to ~/Desktop instead, then run:" >&2
    echo "  $0 ~/Desktop/azan.conf.json" >&2
    exit 1
fi

TARGET_HOME="$HOME"
SUPPORT_DIR="${AZAN_SUPPORT_DIR:-$TARGET_HOME/Library/Application Support/AzanMaster}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ADHANS="$SCRIPT_DIR/../assets/adhans"

if [ ! -d "$SUPPORT_DIR" ]; then
    echo "Adhan Master is not installed yet. Run ./install.sh first." >&2
    exit 1
fi

# Keep the native Adhan library in sync with the bundled tracks.
if [ -d "$REPO_ADHANS" ]; then
    mkdir -p "$SUPPORT_DIR/adhans"
    cp -R "$REPO_ADHANS/." "$SUPPORT_DIR/adhans/"
fi

# Refresh the helper scripts too, so config changes also pick up updated logic.
SCRIPT_SRC="$SCRIPT_DIR/bin"
SCRIPT_DST="$SUPPORT_DIR/bin"
if [ -d "$SCRIPT_SRC" ]; then
    mkdir -p "$SCRIPT_DST"
    cp "$SCRIPT_SRC/azan-config.js" "$SCRIPT_DST/azan-config.js"
    cp "$SCRIPT_SRC/azan-runner.sh" "$SCRIPT_DST/azan-runner.sh"
    cp "$SCRIPT_SRC/azan-wake.sh" "$SCRIPT_DST/azan-wake.sh"
    chmod +x "$SCRIPT_DST/azan-runner.sh" "$SCRIPT_DST/azan-wake.sh"
fi

cp "$SRC" "$SUPPORT_DIR/azan.conf.json"
echo "Config installed to: $SUPPORT_DIR/azan.conf.json"

echo "Refreshing scheduled wake events (admin required)..."
sudo env AZAN_SUPPORT_DIR="$SUPPORT_DIR" "$SUPPORT_DIR/bin/azan-wake.sh"
echo "Done. The scheduler will use the new times."
