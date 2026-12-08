#!/bin/bash

set -euo pipefail

if [ "$#" -lt 1 ]; then
    echo "Usage: $0 /path/to/azan.conf.json" >&2
    exit 1
fi

SRC="$1"
if [ ! -f "$SRC" ]; then
    echo "Config file not found: $SRC" >&2
    exit 1
fi

TARGET_HOME="$HOME"
SUPPORT_DIR="${AZAN_SUPPORT_DIR:-$TARGET_HOME/Library/Application Support/AzanMaster}"

if [ ! -d "$SUPPORT_DIR" ]; then
    echo "Adhan Master is not installed yet. Run ./install.sh first." >&2
    exit 1
fi

cp "$SRC" "$SUPPORT_DIR/azan.conf.json"
echo "Config installed to: $SUPPORT_DIR/azan.conf.json"

echo "Refreshing scheduled wake events (admin required)..."
sudo env AZAN_SUPPORT_DIR="$SUPPORT_DIR" "$SUPPORT_DIR/bin/azan-wake.sh"
echo "Done. The scheduler will use the new times."
