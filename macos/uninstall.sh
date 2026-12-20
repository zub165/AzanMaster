#!/bin/bash

set -u

PURGE="no"
if [ "${1:-}" = "--purge" ]; then
    PURGE="yes"
fi

TARGET_HOME="$HOME"
SUPPORT_DIR="${AZAN_SUPPORT_DIR:-$TARGET_HOME/Library/Application Support/AzanMaster}"
AGENT_PLIST="$TARGET_HOME/Library/LaunchAgents/com.azanmaster.runner.plist"
DAEMON_PLIST="/Library/LaunchDaemons/com.azanmaster.wake.plist"
UID_NUM="$(id -u)"

echo "Stopping playback agent..."
launchctl bootout "gui/$UID_NUM/com.azanmaster.runner" >/dev/null 2>&1 || true
rm -f "$AGENT_PLIST"

ROOT_DIR="/Library/Application Support/AzanMaster"

echo "Removing wake daemon (admin required)..."
sudo launchctl bootout "system/com.azanmaster.wake" >/dev/null 2>&1 || true
sudo rm -f "$DAEMON_PLIST"

WAKE_SCRIPT="$ROOT_DIR/bin/azan-wake.sh"
[ -f "$WAKE_SCRIPT" ] || WAKE_SCRIPT="$SUPPORT_DIR/bin/azan-wake.sh"
if [ -f "$WAKE_SCRIPT" ]; then
    echo "Clearing scheduled wake events (admin required)..."
    sudo env AZAN_SUPPORT_DIR="$SUPPORT_DIR" AZAN_WAKE_STATE_DIR="$ROOT_DIR/state" AZAN_WAKE_LOG_DIR="$ROOT_DIR/logs" \
        /bin/bash "$WAKE_SCRIPT" --clear >/dev/null 2>&1 || true
fi
sudo rm -rf "$ROOT_DIR"

if [ "$PURGE" = "yes" ]; then
    echo "Removing support directory..."
    rm -rf "$SUPPORT_DIR"
fi

echo "Uninstall complete."
