#!/bin/sh
# Codex `notify` wrapper for ADE-launched Codex sessions.
# usage: ade-codex-notify.sh <dir> [user's own notify argv...] <payload-json>
# Codex appends the payload (JSON with "thread-id") as the last argument. Each finished turn
# re-creates <dir>/<thread-id>, so the newest file is the thread that last ran. Codex also
# notifies for internal threads (title generation) that have no rollout; ADE skips those.
# Then hands off to the user's own notify command, unchanged.
d=$1
shift
eval "payload=\${$#}"
tid=$(printf '%s' "$payload" | sed -n 's/.*"thread-id":"\([A-Za-z0-9-]*\)".*/\1/p' | head -n 1)
if [ -n "$tid" ]; then
  mkdir -p "$d" && rm -f "$d/$tid" && : > "$d/$tid"
fi
[ $# -gt 1 ] && exec "$@"
exit 0
