#!/bin/sh
# Installs Shepherd's core on a Linux machine so a Mac can run agents here. It puts Node 24 in
# ~/.local/opt/node, herdr-core in ~/.local/bin/hc and the core in ~/.local/share/ade-core, with
# ~/.local/bin/ade-core to start it. Every download is checked against its checksum. Run it again
# to update; your settings and pairings are kept.
# It installs for the account that runs it, and the agents run as that account. As root, the
# daemon is a system service (systemctl status ade-core, journalctl -u ade-core -f) and
# /usr/local/bin/ade-core is the command; as another user, it is that user's own service
# (systemctl --user, journalctl --user). --user, as root, installs for another account instead.
#
#   sh install-linux.sh [--from ade-core.tar.gz] [--relay HOST:PORT --token-file FILE|-]
#                       [--public HOST:PORT] [--name NAME] [--user NAME]
#
#   --relay       the relay this machine dials, and --token-file the relay's operator token
#                 (from install-relay.sh; "-" reads it from stdin). With both, the daemon is set up
#                 and started as a systemd service (a system one as root, else your own).
#   --public      where your Mac reaches the relay, when that differs from --relay (the relay on
#                 this same host: --relay 127.0.0.1:7440 --public relay.example.net:7440).
#   --name        the name your Mac shows (default: the host name).
#   --user        as root: install for this account instead (made if missing), its daemon a system
#                 service that runs as it.
#   --from        a core tarball you built with scripts/pack-core.sh, instead of the latest release.
# Environment: ADE_RELEASES (default the project's GitHub releases), NODE_VERSION (default v24.21.0).
set -eu
RELEASES="${ADE_RELEASES:-https://github.com/xiangsam/Bot-ADE/releases/latest/download}"
NODE_VERSION="${NODE_VERSION:-v24.21.0}"
FROM="" RELAY="" TOKEN_FILE="" PUBLIC="" NAME="" AS_USER=""
usage() { sed -n '11,12p' "$0" | sed 's/^# //' >&2; exit 2; }
while [ $# -gt 0 ]; do
  case "$1" in
    --from) [ $# -ge 2 ] || usage; FROM="$2"; shift 2 ;;
    --relay) [ $# -ge 2 ] || usage; RELAY="$2"; shift 2 ;;
    --token-file) [ $# -ge 2 ] || usage; TOKEN_FILE="$2"; shift 2 ;;
    --public) [ $# -ge 2 ] || usage; PUBLIC="$2"; shift 2 ;;
    --name) [ $# -ge 2 ] || usage; NAME="$2"; shift 2 ;;
    --user) [ $# -ge 2 ] || usage; AS_USER="$2"; shift 2 ;;
    *) usage ;;
  esac
done
[ "$(uname -s)" = Linux ] || { echo "This is for Linux. On a Mac, install Shepherd.app." >&2; exit 1; }
{ [ -z "$RELAY" ] && [ -z "$TOKEN_FILE" ]; } || { [ -n "$RELAY" ] && [ -n "$TOKEN_FILE" ]; } || { echo "--relay and --token-file go together" >&2; exit 2; }
# These go through a shell again as root: only plain words.
for v in "$RELAY" "$PUBLIC"; do [ -z "$v" ] || echo "$v" | grep -Eq '^[A-Za-z0-9.:-]+:[0-9]{1,5}$' || { echo "--relay and --public take HOST:PORT" >&2; exit 2; }; done
[ -z "$NAME" ] || echo "$NAME" | grep -Eq '^[A-Za-z0-9._-]{1,64}$' || { echo "--name: letters, digits and . _ - only" >&2; exit 2; }
[ -z "$AS_USER" ] || [ "$(id -u)" = 0 ] || { echo "--user is for running this as root." >&2; exit 2; }
echo "$NODE_VERSION" | grep -Eq '^v2[4-9]\.[0-9]+\.[0-9]+$' || { echo "NODE_VERSION must be v24 or later (vX.Y.Z)" >&2; exit 2; }
for t in curl tar sha256sum xz; do command -v "$t" >/dev/null || { echo "Needs $t: install it first (apt install curl tar xz-utils coreutils)" >&2; exit 1; }; done
case "$(uname -m)" in x86_64) NA=x64 HA=x86_64 ;; aarch64 | arm64) NA=arm64 HA=aarch64 ;; *) echo "Unsupported CPU: $(uname -m)" >&2; exit 1 ;; esac

step() { printf '+ %s\n' "$*"; "$@"; }
# Node 24 or later at $1.
node_ok() { [ -x "$1" ] && [ "$("$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -ge 24 ]; }
# Stops before a download that wouldn't fit, not halfway through unpacking it.
need_mb() {
  free="$(df -Pk "$1" | awk 'NR==2 { print int($4 / 1024) }')"
  [ "$free" -ge "$2" ] || { echo "Only $free MB free in $1, and this needs about $2 MB. Free some space and run it again." >&2; exit 1; }
}
# The token is read now: stdin is free for it, and a bad path fails before anything is installed.
TOKEN=""
if [ -n "$TOKEN_FILE" ]; then
  if [ "$TOKEN_FILE" = - ]; then TOKEN="$(cat)"; else TOKEN="$(cat "$TOKEN_FILE")"; fi
  [ -n "$TOKEN" ] || { echo "The token file is empty." >&2; exit 1; }
fi

# As root with --user: the same install as that account, then its daemon as a system service.
if [ "$(id -u)" = 0 ] && [ -n "$AS_USER" ] && [ "$AS_USER" != root ]; then
  U="$AS_USER"
  echo "$U" | grep -Eq '^[a-z_][a-z0-9_-]{0,31}$' || { echo "--user: a plain account name" >&2; exit 2; }
  command -v systemctl >/dev/null || { echo "Needs systemd. Without it, run this as the agents' user and start \`ade-core serve\` yourself." >&2; exit 1; }
  echo "== The account $U"
  id "$U" >/dev/null 2>&1 || step useradd -m -s /bin/bash "$U"
  uid="$(id -u "$U")"
  home="$(getent passwd "$U" | cut -d: -f6)"
  # Its own systemd manager, kept without a login: hc's terminals live there.
  step loginctl enable-linger "$U"
  i=0; while [ ! -d "/run/user/$uid" ] && [ $i -lt 40 ]; do sleep 0.25; i=$((i+1)); done
  # This script (and a --from tarball) copied to where the account can read them.
  [ -f "$0" ] || { echo "Save this script to a file and run it with sh, so it can run itself as $U." >&2; exit 2; }
  d="$(runuser -u "$U" -- mktemp -d)"
  trap 'rm -rf "$d"' EXIT
  runuser -u "$U" -- sh -c 'cat > "$1"' sh "$d/install-linux.sh" < "$0"
  set --
  if [ -n "$FROM" ]; then runuser -u "$U" -- sh -c 'cat > "$1"' sh "$d/ade-core.tar.gz" < "$FROM"; set -- "$@" --from "$d/ade-core.tar.gz"; fi
  [ -z "$RELAY" ] || set -- "$@" --relay "$RELAY" --token-file -
  [ -z "$PUBLIC" ] || set -- "$@" --public "$PUBLIC"
  [ -z "$NAME" ] || set -- "$@" --name "$NAME"
  # Its arguments as words, never through a shell string; run from its home, which it can read.
  (cd "$home" && printf '%s\n' "$TOKEN" | runuser -u "$U" -- env ADE_SYSTEM_UNIT=1 XDG_RUNTIME_DIR="/run/user/$uid" ADE_RELEASES="$RELEASES" NODE_VERSION="$NODE_VERSION" HOME="$home" sh "$d/install-linux.sh" "$@")
  if [ -f "$home/.ade/remote/daemon.json" ]; then
    echo "== The daemon, as a system service"
    ADE_NODE="$home/.local/opt/node/bin/node" "$home/.local/bin/ade-core" serve install-unit --system --user "$U"
    echo
    echo "Done. The daemon runs as $U. From root's shell:"
    echo "  systemctl status ade-core       journalctl -u ade-core -f       systemctl restart ade-core"
    echo "  ade-core serve status           ade-core serve devices"
    echo "To pair your Mac, run:  ade-core serve pair --wait"
    echo "and paste the link in Shepherd ▸ Settings ▸ Machines ▸ Add Machine…"
  else
    echo
    echo "Installed for $U. Next, point it at your relay and start it (as root):"
    echo "  sh install-linux.sh --user $U --relay relay.example.net:7440 --token-file /etc/ade-relay/operator-token"
  fi
  exit 0
fi

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
L="$HOME/.local"
mkdir -p "$L/bin" "$L/opt" "$L/share"

echo "== Node"
sysnode="$(command -v node 2>/dev/null || true)"
if node_ok "$L/opt/node/bin/node"; then
  echo "using the Node in ~/.local/opt/node"
elif [ -n "$sysnode" ] && node_ok "$sysnode"; then
  echo "using $sysnode"
  # Only its node binary: linking its prefix (/usr) would put /usr/bin ahead in the unit's PATH.
  rm -rf "$L/opt/node"
  mkdir -p "$L/opt/node/bin"
  ln -sfn "$(readlink -f "$sysnode")" "$L/opt/node/bin/node"
elif node_ok /opt/ade-node/current/bin/node; then
  # The relay's own Node, on its server (install-relay.sh): no second copy.
  echo "using the relay's Node in /opt/ade-node"
  rm -rf "$L/opt/node"
  ln -sfn /opt/ade-node/current "$L/opt/node"
else
  if [ ! -x "$L/opt/node-$NODE_VERSION/bin/node" ]; then
    need_mb "$L/opt" 260
    f="node-$NODE_VERSION-linux-$NA.tar.xz"
    step curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/$f" -o "$TMP/$f"
    step curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt" -o "$TMP/SHASUMS256.txt"
    (cd "$TMP" && grep " $f\$" SHASUMS256.txt | sha256sum -c -)
    rm -rf "$L/opt/node-$NODE_VERSION.new"
    mkdir -p "$L/opt/node-$NODE_VERSION.new"
    step tar -xJf "$TMP/$f" -C "$L/opt/node-$NODE_VERSION.new" --strip-components=1
    mv "$L/opt/node-$NODE_VERSION.new" "$L/opt/node-$NODE_VERSION"
  fi
  rm -rf "$L/opt/node"
  ln -sfn "node-$NODE_VERSION" "$L/opt/node"
fi
node="$L/opt/node/bin/node"
"$node" --version

echo "== herdr-core (hc)"
# Shepherd needs herdr-core HC_MIN or newer (core/src/hc.ts says the same). One already here that is
# new enough is kept, whoever installed it; a missing or older one gets HC_PIN, the version tested
# with this core, from its own manifest (its sha256 checked).
HC_MIN=0.1.23
HC_PIN=0.1.23
hc_older() { # $1 older than $2?
  [ -n "$1" ] || return 0
  awk -v a="$1" -v b="$2" 'BEGIN { split(a, x, "."); split(b, y, ".");
    for (i = 1; i <= 3; i++) { if (x[i] + 0 < y[i] + 0) exit 0; if (x[i] + 0 > y[i] + 0) exit 1 } exit 1 }'
}
have_hc=""
for c in "$L/bin/hc" "$L/bin/herdr-core" "$(command -v hc 2>/dev/null || true)"; do
  [ -n "$c" ] && [ -x "$c" ] || continue
  have_hc="$c"; break
done
have_v=""
[ -z "$have_hc" ] || have_v="$("$have_hc" --version 2>/dev/null | grep -Eo '[0-9]+\.[0-9]+\.[0-9]+' | head -1)"
if [ -n "$have_v" ] && ! hc_older "$have_v" "$HC_MIN"; then
  echo "herdr-core $have_v is here ($have_hc): kept"
else
  [ -z "$have_v" ] || echo "herdr-core $have_v is older than $HC_MIN: installing $HC_PIN"
  need_mb "$L" 60
  step curl -fsSL "https://releases.herdr.dev/core/$HC_PIN/manifest.json" -o "$TMP/hc-manifest.json"
  # This CPU's entry: an object with a herdr-core-linux-<arch> tarball and its sha256.
  set -- $("$node" -e '
    const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); const arch = process.argv[2];
    let hit; const walk = (o) => { if (hit || !o || typeof o !== "object") return;
      const vals = Object.values(o).filter((v) => typeof v === "string");
      const url = vals.find((v) => v.includes(`linux-${arch}`) && /\.tar\.gz$/.test(v));
      const sha = vals.find((v) => /^[0-9a-f]{64}$/.test(v));
      if (url && sha) hit = [new URL(url, "https://releases.herdr.dev/core/").href, sha]; else Object.values(o).forEach(walk); };
    walk(j); if (!hit) { console.error("herdr-core has no Linux " + arch + " build"); process.exit(1); }
    console.log(hit.join(" "));' "$TMP/hc-manifest.json" "$HA")
  case "$1" in https://*) ;; *) echo "refusing a non-https herdr-core URL" >&2; exit 1 ;; esac
  step curl -fsSL "$1" -o "$TMP/hc.tar.gz"
  echo "$2  $TMP/hc.tar.gz" | sha256sum -c -
  mkdir "$TMP/hc"
  tar -xzf "$TMP/hc.tar.gz" -C "$TMP/hc"
  bin="$(find "$TMP/hc" -type f \( -name hc -o -name herdr-core \) | head -1)"
  [ -n "$bin" ] || { echo "no hc binary in herdr-core's tarball" >&2; exit 1; }
  if [ "$have_hc" = "$L/bin/hc" ] && [ -n "$have_v" ]; then
    # Swapped the planned way (herdr-core's own update): its running terminals keep running.
    step "$have_hc" update --from "$bin" || { echo "updating herdr-core failed" >&2; exit 1; }
  else
    step install -m 0755 "$bin" "$L/bin/hc.new"
    mv -f "$L/bin/hc.new" "$L/bin/hc"
    # An older hc elsewhere may be the one running: the new one takes over.
    if [ -n "$have_v" ]; then "$L/bin/hc" server restart >/dev/null 2>&1 || true; fi
  fi
fi
"$L/bin/hc" --version 2>/dev/null || "$have_hc" --version

echo "== Shepherd's core"
if [ -n "$FROM" ]; then
  tgz="$FROM"
else
  tgz="$TMP/ade-core.tar.gz"
  step curl -fsSL "$RELEASES/ade-core.tar.gz" -o "$tgz"
  step curl -fsSL "$RELEASES/SHA256SUMS" -o "$TMP/SHA256SUMS"
  (cd "$TMP" && grep ' ade-core.tar.gz$' SHA256SUMS | sha256sum -c -)
fi
rm -rf "$L/share/ade-core.new"
mkdir -p "$L/share/ade-core.new"
step tar -xzf "$tgz" -C "$L/share/ade-core.new" --strip-components=1
[ -f "$L/share/ade-core.new/src/serve.ts" ] || { echo "that tarball isn't Shepherd's core" >&2; exit 1; }
rm -rf "$L/share/ade-core.old"
[ ! -d "$L/share/ade-core" ] || mv "$L/share/ade-core" "$L/share/ade-core.old"
mv "$L/share/ade-core.new" "$L/share/ade-core"
rm -rf "$L/share/ade-core.old"
ln -sfn "$L/share/ade-core/bin/ade-core" "$L/bin/ade-core"
export PATH="$L/bin:$L/opt/node/bin:$PATH"
step hc server start >/dev/null

# The daemon as a service, (re)started on this core: a system one as root, else this user's own.
start_daemon() {
  if [ "$(id -u)" = 0 ]; then
    command -v systemctl >/dev/null || { echo "Needs systemd to run as a service; run \`ade-core serve\` yourself." >&2; exit 1; }
    ade-core serve install-unit --system
    return
  fi
  if [ -f /etc/systemd/system/ade-core.service ]; then
    echo "The daemon is a system service: restart it as root (sudo systemctl restart ade-core)."
    return
  fi
  ade-core serve install-unit
  # Already running (an update): start it again on the new core.
  systemctl --user restart ade-core
  if [ "$(loginctl show-user "$(id -un)" -p Linger --value 2>/dev/null)" != yes ]; then
    echo
    echo "Lingering is off, so the daemon stops when you log out. Turn it on once, as root:"
    echo "  sudo loginctl enable-linger $(id -un)"
  fi
}

if [ -n "$RELAY" ]; then
  echo "== The daemon"
  set -- --relay "$RELAY" --relay-token-file -
  [ -z "$PUBLIC" ] || set -- "$@" --public "$PUBLIC"
  [ -z "$NAME" ] || set -- "$@" --name "$NAME"
  if [ -f "${ADE_HOME:-$HOME/.ade}/remote/daemon.json" ]; then
    echo "Already set up: keeping its relay, keys and pairings (ade-core serve init --force starts over)."
  else
    printf '%s\n' "$TOKEN" | ade-core serve init "$@"
  fi
  # Run as root for another account, the system service is set up after this (by the root half).
  [ -z "${ADE_SYSTEM_UNIT:-}" ] || exit 0
  start_daemon
  echo
  echo "Done. To pair your Mac, run:  ade-core serve pair --wait"
  echo "and paste the link in Shepherd ▸ Settings ▸ Machines ▸ Add Machine…"
elif [ -f "${ADE_HOME:-$HOME/.ade}/remote/daemon.json" ]; then
  [ -z "${ADE_SYSTEM_UNIT:-}" ] || exit 0
  # An update: the daemon starts again on the new core.
  start_daemon
  echo
  echo "Updated. The daemon runs the new core; your pairings are kept."
else
  [ -z "${ADE_SYSTEM_UNIT:-}" ] || exit 0
  echo
  echo "Installed. Next, point it at your relay (the token is the one install-relay.sh saved):"
  echo "  ade-core serve init --relay relay.example.net:7440 --relay-token-file ~/relay-token"
  echo "  ade-core serve install-unit$( [ "$(id -u)" = 0 ] && echo " --system")"
  echo "  ade-core serve pair --wait"
fi
grep -qs '\.local/bin' "$HOME/.profile" "$HOME/.bashrc" 2>/dev/null || echo "(Add ~/.local/bin to your PATH to type ade-core and hc directly.)"
echo "Install the agent CLIs you want here (Claude Code, Codex, Pi) and log in to each yourself."
