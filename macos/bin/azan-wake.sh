#!/bin/bash

set -u

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SUPPORT_DIR="${AZAN_SUPPORT_DIR:-$(cd "$SCRIPT_DIR/.." && pwd)}"
CONFIG_PATH="${AZAN_CONFIG:-$SUPPORT_DIR/azan.conf.json}"
STATE_DIR="$SUPPORT_DIR/state"
LOG_DIR="$SUPPORT_DIR/logs"
LOG_FILE="$LOG_DIR/wake.log"
STATE_FILE="$STATE_DIR/scheduled_wakes.txt"

mkdir -p "$STATE_DIR" "$LOG_DIR"

log() {
    echo "$(date '+%Y-%m-%d %H:%M:%S') [wake] $*" >> "$LOG_FILE"
}

if [ "$(id -u)" -ne 0 ]; then
    echo "azan-wake.sh must be run as root. Use: sudo $0" >&2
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

mode="${1:-schedule}"
if [ "$mode" = "--clear" ]; then
    clear_events
    log "cleared scheduled wake events"
    exit 0
fi

CONFIG_OUT="$(/usr/bin/osascript -l JavaScript "$SUPPORT_DIR/bin/azan-config.js" "$CONFIG_PATH" 2>>"$LOG_FILE")"
if [ -z "$CONFIG_OUT" ] || [ "${CONFIG_OUT#ERROR}" != "$CONFIG_OUT" ]; then
    log "unable to read config ($CONFIG_PATH): $CONFIG_OUT"
    exit 1
fi

GLOBAL_LINE="$(printf '%s\n' "$CONFIG_OUT" | /usr/bin/sed -n '1p')"
IFS=$'\t' read -r tag genabled gvol gwake gdays gdef gfajr <<< "$GLOBAL_LINE"

if [ "${gwake:-0}" != "1" ]; then
    clear_events
    log "wake scheduling disabled by config; cleared existing events"
    exit 0
fi

case "$gdays" in
    ''|*[!0-9]*) gdays=7 ;;
esac
if [ "$gdays" -lt 1 ]; then gdays=7; fi
if [ "$gdays" -gt 14 ]; then gdays=14; fi

clear_events

NOW="$(date +%s)"
SCHEDULED=0

for ((d = 0; d < gdays; d++)); do
    day_date="$(date -v+"${d}"d +%m/%d/%y)"
    while IFS=$'\t' read -r ptag name time enabled audio; do
        [ "$ptag" = "PRAYER" ] || continue
        [ "$enabled" = "1" ] || continue
        [ -n "$time" ] || continue

        entry="$day_date $time:00"
        epoch="$(date -j -f "%m/%d/%y %H:%M:%S" "$entry" +%s 2>/dev/null)"
        [ -n "$epoch" ] || continue
        if [ "$epoch" -le $((NOW + 30)) ]; then
            continue
        fi

        if /usr/bin/pmset schedule wakeorpoweron "$entry" "AdhanMaster" >/dev/null 2>&1; then
            echo "$entry" >> "$STATE_FILE"
            SCHEDULED=$((SCHEDULED + 1))
        else
            log "failed to schedule wake for $entry"
        fi
    done < <(printf '%s\n' "$CONFIG_OUT" | /usr/bin/sed -n '2,$p')
done

log "scheduled $SCHEDULED wake events over $gdays day(s)"
