#!/bin/bash

set -euo pipefail

if [ "$#" -ge 1 ]; then
    SRC="$1"
else
    # No path given: use the newest downloaded config. Browsers name repeat
    # downloads "azan.conf (1).json", so match those too.
    SRC="$(/bin/ls -t "$HOME/Downloads"/azan.conf*.json "$HOME/Desktop"/azan.conf*.json 2>/dev/null | /usr/bin/head -n 1 || true)"
    if [ -z "$SRC" ]; then
        echo "No azan.conf.json found in ~/Downloads or ~/Desktop." >&2
        echo "Press \"Download azan.conf.json\" in the app first, or pass the path:" >&2
        echo "  $0 /path/to/azan.conf.json" >&2
        exit 1
    fi
    echo "Using: $SRC"
fi

if [ ! -f "$SRC" ]; then
    echo "Config file not found: $SRC" >&2
    exit 1
fi
if [ ! -r "$SRC" ]; then
    echo "Terminal is not allowed to read: $SRC" >&2
    echo "Allow it in System Settings → Privacy & Security → Files and Folders (Terminal → Downloads), or move the file to ~/Desktop." >&2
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

if ! /usr/bin/osascript -l JavaScript "$SCRIPT_DST/azan-config.js" "$SRC" 2>/dev/null | /usr/bin/grep -q '^GLOBAL'; then
    echo "This config could not be read. Download azan.conf.json again from the app." >&2
    exit 1
fi

cp "$SRC" "$SUPPORT_DIR/azan.conf.json"
/usr/bin/plutil -replace installedHelperFile -bool YES "$SUPPORT_DIR/azan.conf.json" 2>/dev/null || true
echo "Config installed to: $SUPPORT_DIR/azan.conf.json"

# The com.azanmaster.wake daemon (installed once by install.sh) runs as root,
# notices the changed config, and reschedules the wake events by itself.
if [ ! -f /Library/LaunchDaemons/com.azanmaster.wake.plist ]; then
    echo "Wake daemon is not installed. Run ./install.sh once to enable wake from sleep." >&2
    exit 1
fi
echo "Done. Wake times refresh automatically within a few minutes (no sudo needed)."
echo "Check with: pmset -g sched | grep AdhanMaster"
