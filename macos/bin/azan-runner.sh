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
PLAY_WINDOW_SECONDS=600

printf '%s\n' "$CONFIG_OUT" | /usr/bin/sed -n '2,$p' | while IFS=$'\t' read -r ptag name time enabled audio; do
    [ "$ptag" = "PRAYER" ] || continue
    [ "$enabled" = "1" ] || continue
    [ -n "$time" ] || continue

    prayer_epoch="$(date -j -f "%Y-%m-%d %H:%M" "$TODAY $time" +%s 2>/dev/null)"
    [ -n "$prayer_epoch" ] || continue

    diff=$(( NOW - prayer_epoch ))
    if [ "$diff" -lt 0 ] || [ "$diff" -gt "$PLAY_WINDOW_SECONDS" ]; then
        continue
    fi

    marker="$STATE_DIR/played-$TODAY-$name"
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

    : > "$marker"
    log "playing $name at $time (offset ${diff}s) volume=$volume file=$audio_path"
    /usr/bin/afplay -v "$volume" "$audio_path"
    log "finished $name"
done

exit 0
