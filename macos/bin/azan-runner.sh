#!/bin/bash

set -u

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SUPPORT_DIR="${AZAN_SUPPORT_DIR:-$(cd "$SCRIPT_DIR/.." && pwd)}"
CONFIG_PATH="${AZAN_CONFIG:-$SUPPORT_DIR/azan.conf.json}"
STATE_DIR="$SUPPORT_DIR/state"
LOG_DIR="$SUPPORT_DIR/logs"
LOG_FILE="$LOG_DIR/runner.log"

mkdir -p "$STATE_DIR" "$LOG_DIR"

log() {
    echo "$(date '+%Y-%m-%d %H:%M:%S') [runner] $*" >> "$LOG_FILE"
}

if [ ! -f "$CONFIG_PATH" ]; then
    log "config not found: $CONFIG_PATH"
    exit 0
fi

CONFIG_OUT="$(/usr/bin/osascript -l JavaScript "$SUPPORT_DIR/bin/azan-config.js" "$CONFIG_PATH" 2>>"$LOG_FILE")"
if [ -z "$CONFIG_OUT" ] || [ "${CONFIG_OUT#ERROR}" != "$CONFIG_OUT" ]; then
    log "unable to read config: $CONFIG_OUT"
    exit 0
fi

GLOBAL_LINE="$(printf '%s\n' "$CONFIG_OUT" | /usr/bin/sed -n '1p')"
IFS=$'\t' read -r tag genabled gvol gwake gdays gdef gfajr <<< "$GLOBAL_LINE"

if [ "${genabled:-0}" != "1" ]; then
    exit 0
fi

/usr/bin/find "$STATE_DIR" -name 'played-*' -mtime +3 -delete 2>/dev/null || true

TODAY="$(date +%Y-%m-%d)"
NOW="$(date +%s)"
PLAY_WINDOW_SECONDS=900   # keep trying for 15 min after the prayer time
EARLY_WAIT_SECONDS=90     # if the wake happened a bit early, wait for the time

has_caffeinate=0
[ -x /usr/bin/caffeinate ] && has_caffeinate=1

printf '%s\n' "$CONFIG_OUT" | /usr/bin/sed -n '2,$p' | while IFS=$'\t' read -r ptag pdate name time enabled pwake audio; do
    [ "$ptag" = "PRAYER" ] || continue
    [ "$pdate" = "$TODAY" ] || continue
    [ "$enabled" = "1" ] || continue
    [ -n "$time" ] || continue

    prayer_epoch="$(date -j -f "%Y-%m-%d %H:%M:%S" "$pdate $time:00" +%s 2>/dev/null)"
    [ -n "$prayer_epoch" ] || continue

    diff=$(( prayer_epoch - NOW ))
    if [ "$diff" -gt "$EARLY_WAIT_SECONDS" ]; then
        continue
    fi
    if [ "$diff" -lt $((-PLAY_WINDOW_SECONDS)) ]; then
        continue
    fi

    # Key the played marker by time, not name, so two config entries at the same
    # minute (e.g. Fajr + a Wake-Up Alarm set to Fajr) only play one Adhan.
    slot_time="$(printf '%s' "$time" | /usr/bin/tr ':' '-')"
    marker="$STATE_DIR/played-$TODAY-$slot_time"
    if [ -f "$marker" ]; then
        continue
    fi

    case "$audio" in
        /*) audio_path="$audio" ;;
        *) audio_path="$SUPPORT_DIR/$audio" ;;
    esac

    if [ ! -f "$audio_path" ]; then
        if [ "$name" = "fajr" ]; then
            audio_path="$SUPPORT_DIR/adhan-fajr.mp3"
        else
            audio_path="$SUPPORT_DIR/adhan.mp3"
        fi
    fi

    if [ ! -f "$audio_path" ]; then
        log "audio file missing for $name (looked for $audio_path)"
        continue
    fi

    volume="$(/usr/bin/awk -v v="$gvol" 'BEGIN { x = v / 10; if (x < 0) x = 0; if (x > 1) x = 1; printf "%.2f", x }')"

    # If the scheduled wake fired slightly early, hold the Mac awake and wait
    # until the exact prayer minute before playing.
    if [ "$diff" -gt 0 ]; then
        if [ "$has_caffeinate" = "1" ]; then
            /usr/bin/caffeinate -u -t $((diff + 120)) >/dev/null 2>&1 &
        fi
        sleep "$diff"
    fi

    : > "$marker"
    log "playing $name at $time (offset ${diff}s) volume=$volume file=$audio_path"

    if [ "$has_caffeinate" = "1" ]; then
        /usr/bin/caffeinate -i /usr/bin/afplay -v "$volume" "$audio_path"
    else
        /usr/bin/afplay -v "$volume" "$audio_path"
    fi
    log "finished $name"
done

exit 0
