#!/bin/bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

CONFIG_SOURCE=""
while [ "$#" -gt 0 ]; do
    case "$1" in
        --config)
            CONFIG_SOURCE="${2:-}"
            shift 2 || shift
            ;;
        --config=*)
            CONFIG_SOURCE="${1#*=}"
            shift
            ;;
        *)
            echo "Unknown option: $1" >&2
            exit 1
            ;;
    esac
done

if [ "$(uname -s)" != "Darwin" ]; then
    echo "This installer is for macOS only." >&2
    exit 1
fi

if [ "$(id -u)" -eq 0 ]; then
    echo "Please run WITHOUT sudo so the agent installs for your user: ./install.sh" >&2
    exit 1
fi

if [ ! -x /usr/bin/afplay ] || [ ! -x /usr/bin/pmset ]; then
    echo "Required macOS tools (afplay/pmset) were not found." >&2
    exit 1
fi

TARGET_USER="$(id -un)"
TARGET_HOME="$HOME"
SUPPORT_DIR="$TARGET_HOME/Library/Application Support/AzanMaster"
BIN_DIR="$SUPPORT_DIR/bin"
STATE_DIR="$SUPPORT_DIR/state"
LOG_DIR="$SUPPORT_DIR/logs"
AGENT_DIR="$TARGET_HOME/Library/LaunchAgents"
AGENT_PLIST="$AGENT_DIR/com.azanmaster.runner.plist"
DAEMON_PLIST="/Library/LaunchDaemons/com.azanmaster.wake.plist"
DAEMON_TMP="$SUPPORT_DIR/com.azanmaster.wake.plist"
# Root-owned copy of the wake helper: the root daemon must not execute files
# that the user (or any app running as the user) can modify.
ROOT_DIR="/Library/Application Support/AzanMaster"
ROOT_BIN="$ROOT_DIR/bin"
ROOT_STATE="$ROOT_DIR/state"
ROOT_LOGS="$ROOT_DIR/logs"
UID_NUM="$(id -u)"

echo "=============================================="
echo " Adhan Master - macOS Auto-Azan Installer"
echo "=============================================="
echo "User:    $TARGET_USER"
echo "Support: $SUPPORT_DIR"
echo

mkdir -p "$SUPPORT_DIR" "$BIN_DIR" "$STATE_DIR" "$LOG_DIR" "$AGENT_DIR"

cp "$SCRIPT_DIR/bin/azan-config.js" "$BIN_DIR/azan-config.js"
cp "$SCRIPT_DIR/bin/azan-runner.sh" "$BIN_DIR/azan-runner.sh"
cp "$SCRIPT_DIR/bin/azan-wake.sh" "$BIN_DIR/azan-wake.sh"
chmod +x "$BIN_DIR/azan-runner.sh" "$BIN_DIR/azan-wake.sh"

copy_if_missing() {
    local dest="$1"
    shift
    if [ -f "$dest" ]; then
        return 0
    fi
    local src
    for src in "$@"; do
        if [ -f "$src" ]; then
            cp "$src" "$dest"
            return 0
        fi
    done
    return 0
}

copy_if_missing "$SUPPORT_DIR/adhan.mp3" \
    "$REPO_ROOT/assets/adhans/default/adhan.mp3" \
    "$REPO_ROOT/assets/adhans/makkah/makkah_adhan.mp3" \
    "$REPO_ROOT/assets/adhans/Local/default-azan.mp3"

copy_if_missing "$SUPPORT_DIR/adhan-fajr.mp3" \
    "$REPO_ROOT/assets/adhans/madinah/fajr_adhan.mp3" \
    "$REPO_ROOT/assets/adhans/default/adhan_fajr.mp3" \
    "$REPO_ROOT/assets/adhans/Local/default-azanfajr.mp3"

# Copy the full bundled Adhan library so per-prayer selections work offline.
if [ -d "$REPO_ROOT/assets/adhans" ]; then
    mkdir -p "$SUPPORT_DIR/adhans"
    cp -R "$REPO_ROOT/assets/adhans/." "$SUPPORT_DIR/adhans/"
fi

if [ ! -f "$SUPPORT_DIR/adhan.mp3" ]; then
    echo "WARNING: $SUPPORT_DIR/adhan.mp3 is missing. Add an mp3 there or set an absolute path in the config."
fi

if [ -n "$CONFIG_SOURCE" ]; then
    if [ ! -f "$CONFIG_SOURCE" ]; then
        echo "Config file not found: $CONFIG_SOURCE" >&2
        exit 1
    fi
    cp "$CONFIG_SOURCE" "$SUPPORT_DIR/azan.conf.json"
elif [ ! -f "$SUPPORT_DIR/azan.conf.json" ]; then
    cp "$SCRIPT_DIR/azan.conf.json" "$SUPPORT_DIR/azan.conf.json"
fi
/usr/bin/plutil -replace installedHelperFile -bool YES "$SUPPORT_DIR/azan.conf.json" 2>/dev/null || true
echo "Config:  $SUPPORT_DIR/azan.conf.json"
echo

cat > "$AGENT_PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>com.azanmaster.runner</string>
    <key>ProgramArguments</key>
    <array>
        <string>/bin/bash</string>
        <string>$BIN_DIR/azan-runner.sh</string>
    </array>
    <key>EnvironmentVariables</key>
    <dict>
        <key>AZAN_SUPPORT_DIR</key>
        <string>$SUPPORT_DIR</string>
    </dict>
    <key>StartInterval</key>
    <integer>60</integer>
    <key>RunAtLoad</key>
    <true/>
    <key>StandardOutPath</key>
    <string>$LOG_DIR/runner.out.log</string>
    <key>StandardErrorPath</key>
    <string>$LOG_DIR/runner.err.log</string>
</dict>
</plist>
EOF

cat > "$DAEMON_TMP" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>com.azanmaster.wake</string>
    <key>ProgramArguments</key>
    <array>
        <string>/bin/bash</string>
        <string>$ROOT_BIN/azan-wake.sh</string>
        <string>--if-needed</string>
    </array>
    <key>EnvironmentVariables</key>
    <dict>
        <key>AZAN_SUPPORT_DIR</key>
        <string>$SUPPORT_DIR</string>
        <key>AZAN_WAKE_STATE_DIR</key>
        <string>$ROOT_STATE</string>
        <key>AZAN_WAKE_LOG_DIR</key>
        <string>$ROOT_LOGS</string>
    </dict>
    <key>RunAtLoad</key>
    <true/>
    <key>StartInterval</key>
    <integer>60</integer>
    <key>StandardOutPath</key>
    <string>$ROOT_LOGS/wake.out.log</string>
    <key>StandardErrorPath</key>
    <string>$ROOT_LOGS/wake.err.log</string>
</dict>
</plist>
EOF

echo "Requesting admin access ONCE for scheduled wake + background daemon..."
echo "(After this, config changes never need sudo again.)"
sudo -v

sudo mkdir -p "$ROOT_BIN" "$ROOT_STATE" "$ROOT_LOGS"
sudo cp "$SCRIPT_DIR/bin/azan-wake.sh" "$SCRIPT_DIR/bin/azan-config.js" "$ROOT_BIN/"
sudo chown -R root:wheel "$ROOT_DIR"
sudo chmod 755 "$ROOT_DIR" "$ROOT_BIN" "$ROOT_STATE" "$ROOT_LOGS" "$ROOT_BIN/azan-wake.sh"
sudo chmod 644 "$ROOT_BIN/azan-config.js"

sudo cp "$DAEMON_TMP" "$DAEMON_PLIST"
sudo chown root:wheel "$DAEMON_PLIST"
sudo chmod 644 "$DAEMON_PLIST"

echo "Loading playback agent (every 60s)..."
launchctl bootout "gui/$UID_NUM/com.azanmaster.runner" >/dev/null 2>&1 || true
if ! launchctl bootstrap "gui/$UID_NUM" "$AGENT_PLIST" >/dev/null 2>&1; then
    launchctl unload "$AGENT_PLIST" >/dev/null 2>&1 || true
    launchctl load -w "$AGENT_PLIST"
fi

echo "Loading wake scheduler daemon..."
sudo launchctl bootout "system/com.azanmaster.wake" >/dev/null 2>&1 || true
if ! sudo launchctl bootstrap system "$DAEMON_PLIST" >/dev/null 2>&1; then
    sudo launchctl unload "$DAEMON_PLIST" >/dev/null 2>&1 || true
    sudo launchctl load -w "$DAEMON_PLIST"
fi

echo "Scheduling wake events for the next days..."
if sudo env AZAN_SUPPORT_DIR="$SUPPORT_DIR" AZAN_WAKE_STATE_DIR="$ROOT_STATE" AZAN_WAKE_LOG_DIR="$ROOT_LOGS" \
    /bin/bash "$ROOT_BIN/azan-wake.sh"; then
    echo "Wake events scheduled."
else
    echo "Wake scheduling reported a problem. See: $ROOT_LOGS/wake.log"
fi

echo
echo "Done. The Mac will now wake and play the Adhan at your configured times."
echo "Logs: $LOG_DIR (playback), $ROOT_LOGS (wake schedule)"
echo
echo "Prayer times are recalculated for every day automatically when the config"
echo "includes your location; times you type yourself in the app are kept as-is."
echo "No sudo is needed after this install. In Chrome, connect the automatic schedule once from"
echo "the app; the Mac helper checks for updates automatically. Manual fallback:"
echo "  1. In the web app, click 'Download azan.conf.json'."
echo "  2. Save it where Terminal can read it (for example ~/Desktop, not ~/Downloads)."
echo "  3. Run:  cd \"$REPO_ROOT/macos\" && ./apply-config.sh ~/Desktop/azan.conf.json"
echo
echo "Tip: keep a laptop plugged in so scheduled wake works reliably."
