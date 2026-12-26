#!/bin/sh
# Antigravity CLI status line for ADE-launched sessions.
# usage: ade-agy-status.sh <file> [the user's own status line command]
# agy gives the session's state as JSON on stdin at each change. It is kept in <file> (whole, then
# renamed, so a reader never sees half of it), without the account's email and for this user only.
# Then the user's own command runs with the same JSON, and what it prints is the status line.
umask 077
p=$(cat)
{ [ -d "${1%/*}" ] || mkdir -p "${1%/*}"; } &&
  printf '%s' "$p" | sed -E 's/"email"[[:space:]]*:[[:space:]]*"([^"\\]|\\.)*"/"email":""/g' > "$1.$$" &&
  mv -f "$1.$$" "$1"
[ -n "$2" ] || exit 0
printf '%s\n' "$p" | sh -c "$2"
