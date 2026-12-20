#!/bin/bash

set -u

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SUPPORT_DIR="${AZAN_SUPPORT_DIR:-$(cd "$SCRIPT_DIR/.." && pwd)}"
CONFIG_PATH="${AZAN_CONFIG:-$SUPPORT_DIR/azan.conf.json}"
# install.sh points these at a root-owned folder so root never writes through
# files in the user-writable support directory.
STATE_DIR="${AZAN_WAKE_STATE_DIR:-$SUPPORT_DIR/state}"
LOG_DIR="${AZAN_WAKE_LOG_DIR:-$SUPPORT_DIR/logs}"
LOG_FILE="$LOG_DIR/wake.log"
STATE_FILE="$STATE_DIR/scheduled_wakes.txt"
SCHED_STATE="$STATE_DIR/last_schedule.txt"

# Wake the Mac a little before the Adhan so the runner (every 60s) has time
# to start; the runner then holds the Mac awake and plays at the exact minute.
WAKE_LEAD_SECONDS=90

mkdir -p "$STATE_DIR" "$LOG_DIR"

log() {
    echo "$(date '+%Y-%m-%d %H:%M:%S') [wake] $*" >> "$LOG_FILE"
}

if [ "$(id -u)" -ne 0 ]; then
    echo "azan-wake.sh runs automatically as root from the com.azanmaster.wake daemon." >&2
    echo "Config changes are picked up within a minute; no manual sudo is needed." >&2
    exit 1
fi

clear_events() {
    cancel_one() {
        local entry="$1"
        /usr/bin/pmset schedule cancel wakeorpoweron "$entry" "AdhanMaster" >/dev/null 2>&1 \
            || /usr/bin/pmset schedule cancel wakeorpoweron "$entry" >/dev/null 2>&1 \
            || true
    }

    if [ -f "$STATE_FILE" ]; then
        while IFS= read -r entry; do
            [ -n "$entry" ] || continue
            cancel_one "$entry"
        done < "$STATE_FILE"
        : > "$STATE_FILE"
    fi

    # Also cancel any AdhanMaster events still registered with pmset. This
    # prevents duplicates if the state file was lost or an old config left
    # events behind.
    /usr/bin/pmset -g sched 2>/dev/null \
        | /usr/bin/sed -n "s/.*wakeorpoweron at \([0-9][0-9]*\/[0-9][0-9]*\/[0-9][0-9]* [0-9][0-9]*:[0-9][0-9]*:[0-9][0-9]*\) by 'AdhanMaster'.*/\1/p" \
        | while IFS= read -r entry; do
            [ -n "$entry" ] || continue
            cancel_one "$entry"
            log "cancelled stale wake event $entry"
        done
}

config_hash() {
    /sbin/md5 -q "$CONFIG_PATH" 2>/dev/null \
        || /usr/bin/cksum "$CONFIG_PATH" 2>/dev/null | /usr/bin/awk '{print $1}'
}

mode="${1:-schedule}"
if [ "$mode" = "--clear" ]; then
    clear_events
    : > "$SCHED_STATE"
    log "cleared scheduled wake events"
    exit 0
fi

if [ ! -f "$CONFIG_PATH" ]; then
    log "config not found: $CONFIG_PATH"
    exit 1
fi

# The daemon calls with --if-needed so we only rebuild the pmset queue when the
# day changes or the config changes. This is cheap enough to run on every wake.
if [ "$mode" = "--if-needed" ]; then
    today="$(date +%Y-%m-%d)"
    current_hash="$(config_hash)"
    if [ -f "$SCHED_STATE" ]; then
        read -r last_day last_hash < "$SCHED_STATE" || true
        if [ "${last_day:-}" = "$today" ] && [ "${last_hash:-}" = "$current_hash" ]; then
            exit 0
        fi
    fi
fi

CONFIG_OUT="$(/usr/bin/osascript -l JavaScript "$SCRIPT_DIR/azan-config.js" "$CONFIG_PATH" 2>>"$LOG_FILE")"
if [ -z "$CONFIG_OUT" ] || [ "${CONFIG_OUT#ERROR}" != "$CONFIG_OUT" ]; then
    log "unable to read config ($CONFIG_PATH): $CONFIG_OUT"
    exit 1
fi

GLOBAL_LINE="$(printf '%s\n' "$CONFIG_OUT" | /usr/bin/sed -n '1p')"
IFS=$'\t' read -r tag genabled gvol gwake gdays gdef gfajr <<< "$GLOBAL_LINE"

case "$gdays" in
    ''|*[!0-9]*) gdays=7 ;;
esac
if [ "$gdays" -lt 1 ]; then gdays=7; fi
if [ "$gdays" -gt 14 ]; then gdays=14; fi

clear_events

# Track wake timestamps we've already scheduled this run so two config entries
# at the same time (for example Fajr plus a Wake-Up Alarm set to Fajr) only
# create a single pmset event.
SEEN_FILE="$STATE_DIR/scheduled_seen.tmp"
: > "$SEEN_FILE"
trap 'rm -f "$SEEN_FILE"' EXIT

NOW="$(date +%s)"
SCHEDULED=0

while IFS=$'\t' read -r ptag pdate name time enabled pwake audio; do
    [ "$ptag" = "PRAYER" ] || continue
    [ "$enabled" = "1" ] || continue
    # The custom wake-up alarm must wake the Mac even when prayer wake
    # scheduling is disabled globally or for individual prayers.
    if [ "$name" != "wakealarm" ]; then
        [ "${gwake:-0}" = "1" ] || continue
        [ "$pwake" = "1" ] || continue
    fi
    [ -n "$pdate" ] || continue
    [ -n "$time" ] || continue

    prayer_epoch="$(date -j -f "%Y-%m-%d %H:%M:%S" "$pdate $time:00" +%s 2>/dev/null)"
    [ -n "$prayer_epoch" ] || continue

    wake_epoch=$((prayer_epoch - WAKE_LEAD_SECONDS))
    if [ "$wake_epoch" -le $((NOW + 30)) ]; then
        continue
    fi

    entry="$(date -r "$wake_epoch" "+%m/%d/%y %H:%M:%S")"

    if /usr/bin/grep -Fxq "$entry" "$SEEN_FILE" 2>/dev/null; then
        log "skipping duplicate wake at $entry ($name)"
        continue
    fi
    printf '%s\n' "$entry" >> "$SEEN_FILE"

    if /usr/bin/pmset schedule wakeorpoweron "$entry" "AdhanMaster" >/dev/null 2>&1; then
        echo "$entry" >> "$STATE_FILE"
        SCHEDULED=$((SCHEDULED + 1))
    else
        log "failed to schedule wake for $pdate $time"
    fi
done < <(printf '%s\n' "$CONFIG_OUT" | /usr/bin/sed -n '2,$p')

printf '%s %s\n' "$(date +%Y-%m-%d)" "$(config_hash)" > "$SCHED_STATE"
log "scheduled $SCHEDULED wake events over $gdays day(s)"
