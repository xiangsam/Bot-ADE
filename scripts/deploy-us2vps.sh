#!/bin/sh
# Puts Shepherd's relay and a machine's daemon on a Linux host over ssh, from this checkout, with
# the same install scripts anyone runs there (install-relay.sh, install-linux.sh), as root:
#   scripts/deploy-us2vps.sh [--dry-run] [--public HOST:PORT] [--name NAME] <ssh-host> <stage>
#     install  the relay on port 7440 (a system service) and the core for root, its daemon a
#              system service that dials the relay on this host. --public is the relay's address
#              as your Mac reaches it. Then a pairing link for Settings ▸ Machines ▸ Add Machine…
#     update   this checkout's relay and core again; both restart, keys and pairings are kept.
#     status   both services, the relay's /health and `ade-core serve status`.
#     remove   stops both services and removes what install put there. Kept: root's ~/.ade (the
#              daemon's keys and the agents' files) and /etc/ade-relay (the relay's token).
# The ssh login is root, and the agents run as root (Claude Code refuses only its Bypass
# permissions mode there). Every command is printed before it runs; --dry-run runs none.
# Environment: NODE_VERSION (passed on to the install scripts).
set -eu
REPO="$(cd "$(dirname "$0")/.." && pwd)"
DRY=0 PUBLIC="" NAME=""
usage() { sed -n '4p' "$0" | sed 's/^# //' >&2; exit 2; }
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1; shift ;;
    --public) [ $# -ge 2 ] || usage; PUBLIC="$2"; shift 2 ;;
    --name) [ $# -ge 2 ] || usage; NAME="$2"; shift 2 ;;
    -*) usage ;;
    *) break ;;
  esac
done
[ $# -eq 2 ] || usage
HOST="$1" STAGE="$2"
case "$HOST" in -* | "" | *[!A-Za-z0-9@._:-]*) echo "bad ssh host: $HOST" >&2; exit 2 ;; esac
case "$STAGE" in install | update | status | remove) ;; *) usage ;; esac
NODE_VERSION="${NODE_VERSION:-v24.21.0}"
echo "$NODE_VERSION" | grep -Eq '^v2[4-9]\.[0-9]+\.[0-9]+$' || { echo "NODE_VERSION must be v24 or later (vX.Y.Z)" >&2; exit 2; }
[ -z "$PUBLIC" ] || echo "$PUBLIC" | grep -Eq '^[A-Za-z0-9.:-]+:[0-9]{1,5}$' || { echo "--public must be HOST:PORT" >&2; exit 2; }
[ -z "$NAME" ] || echo "$NAME" | grep -Eq '^[A-Za-z0-9._-]{1,64}$' || { echo "--name: letters, digits and . _ - only" >&2; exit 2; }
[ "$STAGE" != install ] || [ -n "$PUBLIC" ] || { echo "install needs --public HOST:PORT: the relay's address as your Mac reaches it" >&2; exit 2; }

LOCAL="$(mktemp -d "${TMPDIR:-/tmp}/ade-deploy.XXXXXX")"
# R: this run's folder on the host, made by `mktemp -d` under /root (root's, 0700), removed after.
R=""
trap 'rm -rf "$LOCAL"; [ -z "$R" ] || [ "$DRY" = 1 ] || ssh_ "rm -rf $R" >/dev/null 2>&1 || true' EXIT

say() { printf '\n== %s\n' "$*"; }
ssh_() { ssh -o BatchMode=yes -o ConnectTimeout=15 "$HOST" "$1"; }
# One command on the host, printed first.
remote() {
  printf '[%s]# %s\n' "$HOST" "$1"
  [ "$DRY" = 1 ] || ssh_ "$1"
}
# The install scripts and this checkout's tarballs, copied to a fresh $R on the host.
push() {
  printf '[local]$ scripts/pack-core.sh --out %s --relay\n' "$LOCAL"
  if [ "$DRY" = 1 ]; then
    R=/root/ade-deploy.XXXXXX
    touch "$LOCAL/ade-core-VERSION.tar.gz" "$LOCAL/ade-relay-VERSION.tar.gz"
  else
    "$REPO/scripts/pack-core.sh" --out "$LOCAL" --relay >/dev/null
    [ "$(ssh_ 'id -u')" = 0 ] || { echo "Log in to $HOST as root (the scripts install system services)." >&2; exit 1; }
    R="$(ssh_ 'umask 077 && mktemp -d /root/ade-deploy.XXXXXX')"
    case "$R" in /root/ade-deploy.?*) ;; *) echo "mktemp on $HOST gave: $R" >&2; exit 1 ;; esac
    case "$R" in *[!A-Za-z0-9./-]*) echo "mktemp on $HOST gave: $R" >&2; exit 1 ;; esac
  fi
  CORE_TGZ="$(basename "$(ls "$LOCAL"/ade-core-*.tar.gz)")"
  RELAY_TGZ="$(basename "$(ls "$LOCAL"/ade-relay-*.tar.gz)")"
  printf '[local]$ scp install-relay.sh install-linux.sh %s %s %s:%s/\n' "$CORE_TGZ" "$RELAY_TGZ" "$HOST" "$R"
  [ "$DRY" = 1 ] || scp -q -o BatchMode=yes "$REPO/scripts/install-relay.sh" "$REPO/scripts/install-linux.sh" "$LOCAL/$CORE_TGZ" "$LOCAL/$RELAY_TGZ" "$HOST:$R/"
}
env_="NODE_VERSION=$NODE_VERSION"

case "$STAGE" in
  install)
    say "The relay and the daemon, from this checkout"
    push
    remote "$env_ sh $R/install-relay.sh --from $R/$RELAY_TGZ"
    remote "$env_ sh $R/install-linux.sh --from $R/$CORE_TGZ --relay 127.0.0.1:7440 --public $PUBLIC --token-file /etc/ade-relay/operator-token${NAME:+ --name $NAME}"
    say "Pairing: paste the link in Shepherd ▸ Settings ▸ Machines ▸ Add Machine… (it waits until the link is used or expires)"
    remote "ade-core serve pair --no-qr --wait"
    ;;
  update)
    say "This checkout's relay and core; keys and pairings are kept"
    push
    remote "$env_ sh $R/install-relay.sh --from $R/$RELAY_TGZ"
    remote "$env_ sh $R/install-linux.sh --from $R/$CORE_TGZ"
    remote "i=0; until grep -Eq '\"relay\": *\"connected\"' ~/.ade/remote/status.json 2>/dev/null; do i=\$((i+1)); [ \$i -lt 40 ] || { journalctl -u ade-core -n 30 --no-pager; exit 1; }; sleep 1; done; ade-core serve status | tail -2"
    ;;
  status)
    remote "systemctl is-active ade-relay ade-core; curl -fsS 127.0.0.1:7440/health; echo; ade-core serve status | tail -2"
    ;;
  remove)
    say "Stops both services and removes what install put there"
    remote "systemctl disable --now ade-core ade-relay 2>/dev/null || true; rm -f /etc/systemd/system/ade-core.service /etc/systemd/system/ade-relay.service /usr/local/bin/ade-core; systemctl daemon-reload; [ ! -x ~/.local/bin/hc ] || ~/.local/bin/hc server stop || true; rm -rf ~/.local/share/ade-core /opt/ade-relay /opt/ade-node; rm -f ~/.local/bin/ade-core ~/.local/bin/hc ~/.local/opt/node"
    echo "Kept ~/.ade (the daemon's keys, agents' files) and /etc/ade-relay (the relay's token): remove them by hand if you want them gone."
    ;;
esac
