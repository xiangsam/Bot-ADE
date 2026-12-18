#!/bin/sh
# Installs Shepherd's relay on a Linux server, as root: Node 24 in /opt/ade-node, the relay in
# /opt/ade-relay, its config in /etc/ade-relay, and a sandboxed systemd service (a throwaway user,
# DynamicUser) listening on 0.0.0.0:7440. Every download is checked against its checksum. Run it
# again to update; the config and the operator token are kept. It never changes the firewall:
# open the port yourself (it says how when ufw or iptables would block it).
#
#   sh install-relay.sh [--port N] [--from ade-relay.tar.gz]
#
# The operator token, which each machine's daemon needs, is saved in /etc/ade-relay/operator-token
# (root only). It is never printed. Traffic through the relay is end-to-end encrypted, so plain
# ws:// on an open port is fine; see docs/relay.md for TLS behind a proxy.
# Environment: ADE_RELEASES (default the project's GitHub releases), NODE_VERSION (default v24.21.0).
set -eu
RELEASES="${ADE_RELEASES:-https://github.com/xiangsam/Bot-ADE/releases/latest/download}"
NODE_VERSION="${NODE_VERSION:-v24.21.0}"
PORT=7440 FROM=""
usage() { sed -n '8p' "$0" | sed 's/^# //' >&2; exit 2; }
while [ $# -gt 0 ]; do
  case "$1" in
    --port) [ $# -ge 2 ] || usage; PORT="$2"; shift 2 ;;
    --from) [ $# -ge 2 ] || usage; FROM="$2"; shift 2 ;;
    *) usage ;;
  esac
done
echo "$PORT" | grep -Eq '^[0-9]{1,5}$' && [ "$PORT" -ge 1 ] && [ "$PORT" -le 65535 ] || { echo "--port: 1-65535" >&2; exit 2; }
echo "$NODE_VERSION" | grep -Eq '^v2[4-9]\.[0-9]+\.[0-9]+$' || { echo "NODE_VERSION must be v24 or later (vX.Y.Z)" >&2; exit 2; }
[ "$(uname -s)" = Linux ] || { echo "This is for a Linux server." >&2; exit 1; }
[ "$(id -u)" = 0 ] || { echo "Run it as root (sudo sh install-relay.sh): it installs a system service." >&2; exit 1; }
command -v systemctl >/dev/null || { echo "Needs systemd. Without it, use relay/Dockerfile (see docs/relay.md)." >&2; exit 1; }
for t in curl tar sha256sum xz; do command -v "$t" >/dev/null || { echo "Needs $t: install it first (apt install curl tar xz-utils coreutils)" >&2; exit 1; }; done
case "$(uname -m)" in x86_64) NA=x64 ;; aarch64 | arm64) NA=arm64 ;; *) echo "Unsupported CPU: $(uname -m)" >&2; exit 1 ;; esac

step() { printf '+ %s\n' "$*"; "$@"; }
# Node 24 or later at $1.
node_ok() { [ -x "$1" ] && [ "$("$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -ge 24 ]; }
# Stops before a download that wouldn't fit, not halfway through unpacking it.
need_mb() {
  free="$(df -Pk "$1" | awk 'NR==2 { print int($4 / 1024) }')"
  [ "$free" -ge "$2" ] || { echo "Only $free MB free in $1, and this needs about $2 MB. Free some space and run it again." >&2; exit 1; }
}
umask 022
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

echo "== Node"
if node_ok /opt/ade-node/current/bin/node; then
  echo "using the Node in /opt/ade-node/current"
else
  if [ ! -x "/opt/ade-node/$NODE_VERSION/bin/node" ]; then
    mkdir -p /opt/ade-node
    need_mb /opt/ade-node 260
    f="node-$NODE_VERSION-linux-$NA.tar.xz"
    step curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/$f" -o "$TMP/$f"
    step curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt" -o "$TMP/SHASUMS256.txt"
    (cd "$TMP" && grep " $f\$" SHASUMS256.txt | sha256sum -c -)
    rm -rf "/opt/ade-node/$NODE_VERSION.new"
    mkdir -p "/opt/ade-node/$NODE_VERSION.new"
    step tar -xJf "$TMP/$f" -C "/opt/ade-node/$NODE_VERSION.new" --strip-components=1 --no-same-owner
    mv "/opt/ade-node/$NODE_VERSION.new" "/opt/ade-node/$NODE_VERSION"
  fi
  ln -sfn "/opt/ade-node/$NODE_VERSION" /opt/ade-node/current
fi
node=/opt/ade-node/current/bin/node
"$node" --version

echo "== The relay"
mkdir -p /opt
need_mb /opt 20
if [ -n "$FROM" ]; then
  tgz="$FROM"
else
  tgz="$TMP/ade-relay.tar.gz"
  step curl -fsSL "$RELEASES/ade-relay.tar.gz" -o "$tgz"
  step curl -fsSL "$RELEASES/SHA256SUMS" -o "$TMP/SHA256SUMS"
  (cd "$TMP" && grep ' ade-relay.tar.gz$' SHA256SUMS | sha256sum -c -)
fi
rm -rf /opt/ade-relay.new
mkdir -p /opt/ade-relay.new
step tar -xzf "$tgz" -C /opt/ade-relay.new --strip-components=1 --no-same-owner
[ -f /opt/ade-relay.new/src/main.ts ] || { echo "that tarball isn't Shepherd's relay" >&2; exit 1; }
chmod -R go-w,a+rX /opt/ade-relay.new
rm -rf /opt/ade-relay.old
[ ! -d /opt/ade-relay ] || mv /opt/ade-relay /opt/ade-relay.old
mv /opt/ade-relay.new /opt/ade-relay
rm -rf /opt/ade-relay.old

echo "== Config and operator token"
mkdir -p -m 0755 /etc/ade-relay
if [ -f /etc/ade-relay/config.json ]; then
  echo "keeping /etc/ade-relay/config.json and its operator token"
else
  (
    umask 077
    "$node" --no-warnings /opt/ade-relay/src/main.ts token > "$TMP/token.json"
    "$node" -e '
      const fs = require("fs"); const [t, out, tok, port] = process.argv.slice(1);
      const { token, hash } = JSON.parse(fs.readFileSync(t, "utf8"));
      const c = JSON.parse(fs.readFileSync("/opt/ade-relay/config.example.json", "utf8"));
      c.listen = { host: "0.0.0.0", port: Number(port) }; c.tls = null; c.metrics = { listen: "127.0.0.1:7441" };
      c.operatorTokenHashes = [hash]; c.log = { level: "info", ip: "prefix" };
      fs.writeFileSync(out, JSON.stringify(c, null, 2) + "\n");
      fs.writeFileSync(tok, token + "\n");' "$TMP/token.json" "$TMP/config.json" "$TMP/operator-token" "$PORT"
  )
  # The config holds only the token's hash; the service's throwaway user must read it.
  install -m 0644 "$TMP/config.json" /etc/ade-relay/config.json
  install -m 0600 "$TMP/operator-token" /etc/ade-relay/operator-token
  echo "made a new operator token: /etc/ade-relay/operator-token"
fi
PORT="$("$node" -p 'JSON.parse(require("fs").readFileSync("/etc/ade-relay/config.json","utf8")).listen.port')"
TLS="$("$node" -p 'JSON.parse(require("fs").readFileSync("/etc/ade-relay/config.json","utf8")).tls ? "s" : ""')"

echo "== The service"
# The unit is replaced on every update; TLS's LoadCredential= lives in a drop-in, which is kept.
# Lines uncommented in the unit itself, before there was a drop-in, move there first.
drop=/etc/systemd/system/ade-relay.service.d
if [ ! -f "$drop/tls.conf" ] && grep -qs '^LoadCredential=' /etc/systemd/system/ade-relay.service; then
  mkdir -p "$drop"
  { echo "[Service]"; grep '^LoadCredential=' /etc/systemd/system/ade-relay.service; } > "$drop/tls.conf"
  echo "moved the unit's LoadCredential= lines to $drop/tls.conf"
fi
sed 's#^ExecStart=/usr/bin/node #ExecStart=/opt/ade-node/current/bin/node #' /opt/ade-relay/ade-relay.system.service > /etc/systemd/system/ade-relay.service
step systemctl daemon-reload
step systemctl enable ade-relay
step systemctl restart ade-relay
# Its own certificate names the public host, not 127.0.0.1: -k, only to see that it answers.
i=0; until curl -kfsS "http$TLS://127.0.0.1:$PORT/health" >/dev/null 2>&1; do i=$((i+1)); [ $i -lt 30 ] || { journalctl -u ade-relay -n 30 --no-pager; exit 1; }; sleep 0.5; done
echo "the relay answers on port $PORT"

# The firewall is yours: this only looks, and says what would open the port. It changes no rules.
if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q '^Status: active'; then
  if ! ufw status | grep -q "^$PORT/tcp"; then
    echo
    echo "ufw is active and port $PORT isn't open in it. To open it:"
    echo "  ufw allow $PORT/tcp"
  fi
elif command -v iptables >/dev/null && iptables -S INPUT 2>/dev/null | grep -Eq '^-P INPUT DROP|^-A INPUT -j (DROP|REJECT)'; then
  if ! iptables -S INPUT | grep -q -- "--dport $PORT "; then
    echo
    echo "This host's firewall drops new connections, and port $PORT isn't open in it. To open it:"
    echo "  iptables -I INPUT -p tcp --dport $PORT -m conntrack --ctstate NEW -j ACCEPT"
    echo "and save it in your firewall's rules (/etc/iptables/rules.v4 with netfilter-persistent)."
  fi
fi

echo
echo "Done. The relay is the system service ade-relay; it starts with the machine and logs to the journal:"
echo "  systemctl status ade-relay       journalctl -u ade-relay -f       systemctl restart ade-relay"
echo "Check from your Mac:  curl http$TLS://<this server>:$PORT/health"
echo "Your cloud provider's firewall may need port $PORT/tcp opened too."
if [ -f /etc/ade-relay/operator-token ]; then
  echo "Each machine's daemon needs the operator token: copy /etc/ade-relay/operator-token to it"
  echo "(scp, mode 0600), then run install-linux.sh there with --relay <this server>:$PORT --token-file <it>."
  echo "For agents on this same server, run as root:"
  echo "  sh install-linux.sh --relay 127.0.0.1:$PORT --public <this server>:$PORT --token-file /etc/ade-relay/operator-token"
else
  echo "Each machine's daemon needs this relay's operator token, the one made when it was set up."
fi
