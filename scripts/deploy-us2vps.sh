#!/bin/sh
# Puts Shepherd's relay and a remote-machine daemon on a Linux host, in stages (FINAL §11.3):
#   scripts/deploy-us2vps.sh [--dry-run] [--yes] [--public HOST:PORT] [--name NAME] <ssh-host> <stage>
#     stage0   look: OS, the ade user, ports 7440/7441, linger, firewall. Changes nothing.
#     stage1   user `ade` with linger; Node 24 (SHASUMS256 checked) in /opt/ade-node; hc (sha256
#              checked) in ~ade/.local/bin; the core in ~ade/.local/share/ade-core; the relay in
#              /opt/ade-relay; `hc server start`.
#     stage2   the relay as a system unit with a throwaway user (DynamicUser) on 0.0.0.0:7440;
#              a fresh operator token, whose hash goes in /etc/ade-relay/config.json and the token
#              itself in ~ade/.config/ade-relay/token (0600). Leaves the firewall alone: it says
#              when ufw would block 7440/tcp, and you open it.
#     stage3   the daemon as a system unit that runs as ade (`serve init`, then `serve
#              install-unit --system`, which also writes /usr/local/bin/ade-core), checks that a
#              restart leaves hc's terminals alone, then prints a pairing link (needs --public).
#     stage4   checks: units up, /health, a relay restart that the daemon rides out, then what to
#              try from the Mac.
#     update   stage1's files again (the new core and relay), then both services restarted on
#              them; a daemon still on ade's user unit moves to the system unit. Keys stay.
#     remove   lists what the stages made, asks, then removes exactly that.
# The ssh login is root. Steps for ade run through `runuser -l ade`. Every step is printed before
# it runs; --dry-run prints them all and runs nothing (it doesn't even connect).
# Environment: NODE_VERSION (default v24.21.0), HC_VERSION + HC_SHA256 (skip latest.json), HC_URL.
set -eu
REPO="$(cd "$(dirname "$0")/.." && pwd)"
DRY=0 YES=0 PUBLIC="" NAME=""
usage() { sed -n '2,3p' "$0" | sed 's/^# //' >&2; exit 2; }
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1; shift ;;
    --yes) YES=1; shift ;;
    --public) [ $# -ge 2 ] || usage; PUBLIC="$2"; shift 2 ;;
    --name) [ $# -ge 2 ] || usage; NAME="$2"; shift 2 ;;
    -*) usage ;;
    *) break ;;
  esac
done
[ $# -eq 2 ] || usage
HOST="$1" STAGE="$2"
case "$HOST" in -* | "" | *[!A-Za-z0-9@._:-]*) echo "bad ssh host: $HOST" >&2; exit 2 ;; esac
case "$STAGE" in stage0 | stage1 | stage2 | stage3 | stage4 | update | remove) ;; *) usage ;; esac
NODE_VERSION="${NODE_VERSION:-v24.21.0}"
HC_VERSION="${HC_VERSION:-}" HC_SHA256="${HC_SHA256:-}" HC_URL="${HC_URL:-}"
echo "$NODE_VERSION" | grep -Eq '^v24\.[0-9]+\.[0-9]+$' || { echo "NODE_VERSION must be v24.x.y" >&2; exit 2; }
[ -z "$HC_VERSION" ] || echo "$HC_VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || { echo "bad HC_VERSION" >&2; exit 2; }
[ -z "$HC_SHA256" ] || echo "$HC_SHA256" | grep -Eq '^[0-9a-f]{64}$' || { echo "bad HC_SHA256" >&2; exit 2; }
[ -z "$HC_URL" ] || echo "$HC_URL" | grep -Eq '^https://[A-Za-z0-9./_-]+$' || { echo "HC_URL must be https" >&2; exit 2; }
[ -z "$PUBLIC" ] || echo "$PUBLIC" | grep -Eq '^[A-Za-z0-9.:-]+:[0-9]{1,5}$' || { echo "--public must be HOST:PORT" >&2; exit 2; }
[ -z "$NAME" ] || echo "$NAME" | grep -Eq '^[A-Za-z0-9._-]{1,64}$' || { echo "--name: letters, digits and . _ - only" >&2; exit 2; }
# Step-script arguments go through two shells: only checked, space-free words, "-" for none.
arg() { printf '%s' "${1:--}"; }

# Where this script's files live on the host. Nothing outside these, the ade user and its unit
# files is ever written or removed.
# R: step scripts and tarballs, for one run. push() makes it with `mktemp -d` under /root, so it
# is new, unguessable, root's and 0700: ade (which every remote agent runs as) can't touch what
# root runs. ade's own steps are copied out by ade itself (run-ade.sh), never written by root.
R=/root/ade-deploy.XXXXXX
MARK=/var/lib/ade-deploy       # what the stages did, so `remove` undoes only that
LOCAL="$(mktemp -d "${TMPDIR:-/tmp}/ade-deploy.XXXXXX")"
# A stage that fails partway still takes its folder off the host (push() set $R to a real one).
trap 'rm -rf "$LOCAL"; case "$R" in *XXXXXX) ;; *) [ "$DRY" = 1 ] || ssh_ "rm -rf $R" >/dev/null 2>&1 || true ;; esac' EXIT

say() { printf '\n== %s\n' "$*"; }
# One local command, printed first.
local_run() {
  printf '[local]$ %s\n' "$*"
  [ "$DRY" = 1 ] || "$@"
}
ssh_() { ssh -o BatchMode=yes -o ConnectTimeout=15 "$HOST" "$1"; }
# Copy the step scripts (and any tarballs, and run-ade.sh) to a fresh $R on the host.
push() {
  printf '[local]$ R=$(ssh %s "mktemp -d /root/ade-deploy.XXXXXX") && scp %s %s %s:$R/\n' "$HOST" "$*" "$LOCAL/run-ade.sh" "$HOST"
  if [ "$DRY" = 1 ]; then return; fi
  # /root must be root's and not writable by anyone else, or a fresh name under it means nothing.
  R="$(ssh_ '[ "$(stat -c %u /root)" = 0 ] && [ -z "$(find /root -maxdepth 0 -perm /022)" ] || { echo "/root is not root-only" >&2; exit 1; }; umask 077 && mktemp -d /root/ade-deploy.XXXXXX')"
  case "$R" in /root/ade-deploy.?* ) ;; *) echo "mktemp on $HOST gave: $R" >&2; exit 1 ;; esac
  case "$R" in *[!A-Za-z0-9./-]*) echo "mktemp on $HOST gave: $R" >&2; exit 1 ;; esac
  scp -q -o BatchMode=yes "$@" "$LOCAL/run-ade.sh" "$HOST:$R/"
}
# Run a step script as root, or as ade (with its user manager reachable).
show() {
  if [ "$DRY" = 1 ]; then
    printf -- '--- %s ---\n' "$1"
    sed -n '/^# ---$/,$p' "$LOCAL/$1" | sed 1d
    printf -- '---\n'
  fi
}
as_root() {
  s="$1"; shift
  printf '[%s root]$ sh %s/%s %s\n' "$HOST" "$R" "$s" "$*"
  show "$s"
  [ "$DRY" = 1 ] || ssh_ "sh -eu $R/$s $*"
}
SHOWN_RUN_ADE=0
as_ade() {
  s="$1"; shift
  printf '[%s root]$ sh %s/run-ade.sh %s %s   (runs %s as ade)\n' "$HOST" "$R" "$s" "$*" "$s"
  if [ "$SHOWN_RUN_ADE" = 0 ]; then show run-ade.sh; SHOWN_RUN_ADE=1; fi
  show "$s"
  [ "$DRY" = 1 ] || ssh_ "sh -eu $R/run-ade.sh $s $*"
}
cleanup_remote() {
  printf '[%s root]$ rm -rf %s\n' "$HOST" "$R"
  [ "$DRY" = 1 ] || ssh_ "rm -rf $R"
}
# A step script: a shared header (step(), which prints before it runs) and the body from stdin.
script() {
  {
    printf '%s\n' '#!/bin/sh' 'step() { printf "+ %s\n" "$*"; "$@"; }' '# ---'
    cat
  } > "$LOCAL/$1"
}
# Runs one of ade's step scripts as ade (from $R, as root). ade can't read $R, and root never
# writes where ade can: ade itself copies the script, and the core tarball if there is one, out
# of $R (root opens them, ade writes them) into a folder ade made, then runs it there.
script run-ade.sh <<'EOF'
R="$(dirname "$0")"; s="$1"; shift
cd /
d="$(runuser -u ade -- mktemp -d /tmp/ade-deploy.XXXXXX)"
case "$d" in /tmp/ade-deploy.?*) ;; *) echo "mktemp as ade gave: $d"; exit 1 ;; esac
case "$d" in *[!A-Za-z0-9./-]*) echo "mktemp as ade gave: $d"; exit 1 ;; esac
trap 'runuser -u ade -- rm -rf "$d"' EXIT
for f in "$R/$s" "$R"/ade-core-*.tar.gz; do
  [ -f "$f" ] || continue
  runuser -u ade -- sh -c 'cat > "$1"' sh "$d/${f##*/}" < "$f"
done
runuser -l ade -c "export XDG_RUNTIME_DIR=/run/user/\$(id -u); cd $d && sh -eu ./$s $*"
EOF

# ---- stage0 ---------------------------------------------------------------------------------
if [ "$STAGE" = stage0 ]; then
  script look.sh <<'EOF'
step uname -sm
id ade 2>/dev/null || echo "no ade user"
ss -ltn | grep -E ':(7440|7441) ' || echo "ports 7440 and 7441 are free"
loginctl show-user ade -p Linger 2>/dev/null || echo "Linger: (no ade user)"
if command -v ufw >/dev/null; then ufw status | head -3; else echo "no ufw"; fi
for p in /opt/ade-node /opt/ade-relay /etc/ade-relay /etc/systemd/system/ade-relay.service /var/lib/ade-deploy; do [ -e "$p" ] && echo "exists: $p"; done
command -v node >/dev/null && echo "system node: $(node --version)" || echo "no system node"
true
EOF
  say "Stage 0: look (changes nothing)"
  push "$LOCAL/look.sh"
  as_root look.sh
  cleanup_remote
fi

# ---- stage1 ---------------------------------------------------------------------------------
if [ "$STAGE" = stage1 ] || [ "$STAGE" = update ]; then
  script user.sh <<'EOF'
mkdir -p -m 0700 /var/lib/ade-deploy
if ! id ade >/dev/null 2>&1; then
  step useradd -m -s /bin/bash ade
  touch /var/lib/ade-deploy/created-user
fi
if [ "$(loginctl show-user ade -p Linger --value 2>/dev/null)" != yes ]; then
  step loginctl enable-linger ade
  touch /var/lib/ade-deploy/enabled-linger
fi
# The user manager starts with linger; wait for its runtime dir.
i=0; while [ ! -d "/run/user/$(id -u ade)" ] && [ $i -lt 20 ]; do sleep 0.5; i=$((i+1)); done
EOF
  # Node in /opt: the relay's throwaway user can't read /home, and ade links to it.
  script node.sh <<'EOF'
V="$1"
case "$(uname -m)" in x86_64) A=x64 ;; aarch64) A=arm64 ;; *) echo "unsupported CPU $(uname -m)"; exit 1 ;; esac
f="node-$V-linux-$A.tar.xz"
if [ -x "/opt/ade-node/$V/bin/node" ]; then
  echo "Node $V is already in /opt/ade-node/$V"
else
  d="$(mktemp -d)"; trap 'rm -rf "$d"' EXIT; cd "$d"
  step curl -fsSLO "https://nodejs.org/dist/$V/$f"
  step curl -fsSLO "https://nodejs.org/dist/$V/SHASUMS256.txt"
  echo "+ verify $f against SHASUMS256.txt"
  grep " $f\$" SHASUMS256.txt | sha256sum -c -
  step mkdir -p "/opt/ade-node/$V"
  step tar -xJf "$f" -C "/opt/ade-node/$V" --strip-components=1 --no-same-owner
fi
step ln -sfn "/opt/ade-node/$V" /opt/ade-node/current
step /opt/ade-node/current/bin/node --version
EOF
  script relay-files.sh <<'EOF'
tgz="$(ls "$(dirname "$0")"/ade-relay-*.tar.gz)"
step rm -rf /opt/ade-relay.new
step mkdir -p /opt/ade-relay.new
step tar -xzf "$tgz" -C /opt/ade-relay.new --strip-components=1 --no-same-owner
step chmod -R go-w,a+rX /opt/ade-relay.new
[ ! -d /opt/ade-relay ] || step rm -rf /opt/ade-relay
step mv /opt/ade-relay.new /opt/ade-relay
EOF
  script tools.sh <<'EOF'
HC_VERSION="${1#-}"; HC_SHA256="${2#-}"; HC_URL="${3#-}"
here="$PWD"   # run-ade.sh's folder: this script and the core tarball
step mkdir -p ~/.local/opt ~/.local/bin ~/.local/share
step ln -sfn /opt/ade-node/current ~/.local/opt/node
node=~/.local/opt/node/bin/node
case "$(uname -m)" in x86_64) A=x86_64 ;; aarch64) A=aarch64 ;; *) echo "unsupported CPU"; exit 1 ;; esac
d="$(mktemp -d)"; trap 'rm -rf "$d"' EXIT
if [ -n "$HC_SHA256" ]; then
  [ -n "$HC_URL" ] || { [ -n "$HC_VERSION" ] || { echo "HC_SHA256 needs HC_VERSION or HC_URL"; exit 1; }; HC_URL="https://releases.herdr.dev/core/$HC_VERSION/herdr-core-linux-$A.tar.gz"; }
  url="$HC_URL"; sha="$HC_SHA256"
else
  step curl -fsSL https://releases.herdr.dev/core/latest.json -o "$d/latest.json"
  # The entry for this CPU: an object with a herdr-core-linux-<arch> tarball and its sha256.
  set -- $("$node" -e '
    const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); const arch = process.argv[2];
    let hit; const walk = (o) => { if (hit || !o || typeof o !== "object") return;
      const vals = Object.values(o).filter((v) => typeof v === "string");
      const url = vals.find((v) => v.includes(`linux-${arch}`) && /\.tar\.gz$/.test(v));
      const sha = vals.find((v) => /^[0-9a-f]{64}$/.test(v));
      if (url && sha) hit = [new URL(url, "https://releases.herdr.dev/core/").href, sha]; else Object.values(o).forEach(walk); };
    walk(j); if (!hit) { console.error("latest.json has no linux-" + arch + " tarball; set HC_VERSION and HC_SHA256"); process.exit(1); }
    console.log(hit.join(" "));' "$d/latest.json" "$A")
  url="$1"; sha="$2"
fi
case "$url" in https://*) ;; *) echo "refusing a non-https hc URL"; exit 1 ;; esac
step curl -fsSL "$url" -o "$d/hc.tar.gz"
echo "+ verify hc.tar.gz against sha256 $sha"
echo "$sha  $d/hc.tar.gz" | sha256sum -c -
step mkdir "$d/x"
step tar -xzf "$d/hc.tar.gz" -C "$d/x"
bin="$(find "$d/x" -type f \( -name hc -o -name herdr-core \) | head -1)"
[ -n "$bin" ] || { echo "no hc binary in the tarball"; exit 1; }
step install -m 0755 "$bin" ~/.local/bin/hc
step ~/.local/bin/hc --version
# The core, swapped in whole.
step rm -rf ~/.local/share/ade-core.new
step mkdir -p ~/.local/share/ade-core.new
step tar -xzf "$(ls "$here"/ade-core-*.tar.gz)" -C ~/.local/share/ade-core.new --strip-components=1
[ ! -d ~/.local/share/ade-core ] || step rm -rf ~/.local/share/ade-core
step mv ~/.local/share/ade-core.new ~/.local/share/ade-core
step ~/.local/bin/hc server start
EOF
  say "Stage 1: user ade, Node, hc, the core and the relay files"
  local_run "$REPO/scripts/pack-core.sh" --out "$LOCAL" --relay
  if [ "$DRY" = 1 ]; then
    touch "$LOCAL/ade-core-VERSION.tar.gz" "$LOCAL/ade-relay-VERSION.tar.gz"
  fi
  push "$LOCAL/user.sh" "$LOCAL/node.sh" "$LOCAL/relay-files.sh" "$LOCAL/tools.sh" "$LOCAL"/ade-core-*.tar.gz "$LOCAL"/ade-relay-*.tar.gz
  as_root user.sh
  as_root node.sh "$NODE_VERSION"
  as_root relay-files.sh
  as_ade tools.sh "$(arg "$HC_VERSION")" "$(arg "$HC_SHA256")" "$(arg "$HC_URL")"
  cleanup_remote
fi

# ---- update: the new files running ----------------------------------------------------------
if [ "$STAGE" = update ]; then
  script restart.sh <<'EOF'
if [ -f /etc/systemd/system/ade-relay.service ]; then
  step systemctl restart ade-relay
  i=0; until curl -fsS 127.0.0.1:7440/health >/dev/null 2>&1; do i=$((i+1)); [ $i -lt 30 ] || { journalctl -u ade-relay -n 30 --no-pager; exit 1; }; sleep 0.5; done
  echo "the relay answers"
fi
h="$(getent passwd ade | cut -d: -f6)"
if [ -f "$h/.ade/remote/daemon.json" ]; then
  # install-unit --system restarts the daemon, and moves it off ade's user unit if it was there.
  step env ADE_NODE="$h/.local/opt/node/bin/node" "$h/.local/share/ade-core/bin/ade-core" serve install-unit --system --user ade
  i=0; until systemctl is-active -q ade-core && grep -Eq '"relay": *"connected"' "$h/.ade/remote/status.json" 2>/dev/null; do i=$((i+1)); [ $i -lt 40 ] || { journalctl -u ade-core -n 30 --no-pager; exit 1; }; sleep 1; done
  echo "the daemon is back on the relay"
  step ade-core serve status
else
  echo "no daemon set up for ade yet: run stage3"
fi
EOF
  say "Update: the relay and the daemon restarted on the new files"
  push "$LOCAL/restart.sh"
  as_root restart.sh
  cleanup_remote
fi

# ---- stage2 ---------------------------------------------------------------------------------
if [ "$STAGE" = stage2 ]; then
  # The token is never printed: only its hash goes in the config, and the token to ade's file.
  script relay.sh <<'EOF'
node=/opt/ade-node/current/bin/node
[ -x "$node" ] && [ -f /opt/ade-relay/src/main.ts ] || { echo "run stage1 first"; exit 1; }
step mkdir -p -m 0755 /etc/ade-relay
if [ -f /etc/ade-relay/config.json ]; then
  echo "keeping /etc/ade-relay/config.json and its operator token"
else
  echo "+ node /opt/ade-relay/src/main.ts token  (hash to /etc/ade-relay/config.json, token to ~ade/.config/ade-relay/token)"
  umask 077
  # Root's own fresh files (mktemp); the config and the token are made here first.
  t="$(mktemp)"; c="$(mktemp)"; k="$(mktemp)"; trap 'rm -f "$t" "$c" "$k"' EXIT
  "$node" --no-warnings /opt/ade-relay/src/main.ts token > "$t"
  "$node" -e '
    const fs = require("fs"); const { token, hash } = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const c = JSON.parse(fs.readFileSync("/opt/ade-relay/config.example.json", "utf8"));
    c.listen = { host: "0.0.0.0", port: 7440 }; c.tls = null; c.metrics = { listen: "127.0.0.1:7441" };
    c.operatorTokenHashes = [hash]; c.log = { level: "info", ip: "prefix" };
    fs.writeFileSync(process.argv[2], JSON.stringify(c, null, 2) + "\n");
    fs.writeFileSync(process.argv[3], token + "\n");' "$t" "$c" "$k"
  # ade writes its token itself, from stdin: root never writes or chowns under ade's home, where
  # any of these names could be a symlink ade planted.
  tokdir="$(getent passwd ade | cut -d: -f6)/.config/ade-relay"
  runuser -u ade -- sh -c 'umask 077 && mkdir -p "$1" && chmod 0700 "$1" && cat > "$1/token.new" && mv -f "$1/token.new" "$1/token"' sh "$tokdir" < "$k"
  step install -m 0644 "$c" /etc/ade-relay/config.json
fi
echo "+ write /etc/systemd/system/ade-relay.service (Node from /opt/ade-node)"
sed 's#^ExecStart=/usr/bin/node #ExecStart=/opt/ade-node/current/bin/node #' /opt/ade-relay/ade-relay.system.service > /etc/systemd/system/ade-relay.service
step systemctl daemon-reload
step systemctl enable --now ade-relay
step systemctl restart ade-relay
i=0; until curl -fsS 127.0.0.1:7440/health; do i=$((i+1)); [ $i -lt 20 ] || { journalctl -u ade-relay -n 30 --no-pager; exit 1; }; sleep 0.5; done
echo
if command -v ufw >/dev/null && ufw status | grep -q '^Status: active'; then
  if ! ufw status | grep -q '^7440/tcp'; then
    echo "ufw is active and 7440/tcp isn't open in it. Open it yourself:  ufw allow 7440/tcp"
  fi
fi
EOF
  say "Stage 2: the relay on 7440"
  push "$LOCAL/relay.sh"
  as_root relay.sh
  cleanup_remote
fi

# ---- stage3 ---------------------------------------------------------------------------------
if [ "$STAGE" = stage3 ]; then
  [ -n "$PUBLIC" ] || { echo "stage3 needs --public HOST:PORT: the relay's address as the Mac reaches it" >&2; exit 2; }
  script daemon.sh <<'EOF'
PUBLIC="$1"; NAME="${2#-}"
export ADE_NODE=~/.local/opt/node/bin/node PATH=~/.local/bin:~/.local/opt/node/bin:$PATH
core=~/.local/share/ade-core/bin/ade-core
if [ -f ~/.ade/remote/daemon.json ]; then
  echo "keeping ~/.ade/remote/daemon.json (its keys, and the Macs paired with them)"
else
  step "$core" serve init --relay 127.0.0.1:7440 --public "$PUBLIC" --relay-token-file ~/.config/ade-relay/token ${NAME:+--name "$NAME"}
fi
EOF
  # The daemon as a system unit (root's systemctl and journalctl), running as ade.
  script unit.sh <<'EOF'
h="$(getent passwd ade | cut -d: -f6)"
step env ADE_NODE="$h/.local/opt/node/bin/node" "$h/.local/share/ade-core/bin/ade-core" serve install-unit --system --user ade
# I10: restarting the daemon must leave hc and its terminals alone.
terms() { runuser -l ade -c "XDG_RUNTIME_DIR=/run/user/$(id -u ade) ~/.local/bin/hc ls" 2>&1 | grep -o '"address":"[^"]*"' | sort; }
before="$(terms)"
step systemctl restart ade-core
sleep 3
after="$(terms)"
step systemctl is-active ade-core
if [ "$before" != "$after" ]; then echo "hc ls changed across the restart:"; echo "$before"; echo "$after"; exit 1; fi
echo "hc ls is the same after the restart"
step ade-core serve status
EOF
  script pair.sh <<'EOF'
export ADE_NODE=~/.local/opt/node/bin/node PATH=~/.local/bin:~/.local/opt/node/bin:$PATH
step ~/.local/share/ade-core/bin/ade-core serve pair --no-qr --wait
EOF
  say "Stage 3: the daemon as a system unit running as ade"
  push "$LOCAL/daemon.sh" "$LOCAL/unit.sh" "$LOCAL/pair.sh"
  as_ade daemon.sh "$PUBLIC" "$(arg "$NAME")"
  as_root unit.sh
  say "Pairing: paste the link in Shepherd ▸ Settings ▸ Machines ▸ Add Machine… (it waits until the link expires, 5 minutes)"
  as_ade pair.sh
  cleanup_remote
fi

# ---- stage4 ---------------------------------------------------------------------------------
if [ "$STAGE" = stage4 ]; then
  script check-root.sh <<'EOF'
step systemctl is-active ade-relay
step systemctl is-active ade-core
step curl -fsS 127.0.0.1:7440/health
echo
step systemctl restart ade-relay
EOF
  script check-ade.sh <<'EOF'
export ADE_NODE=~/.local/opt/node/bin/node PATH=~/.local/bin:~/.local/opt/node/bin:$PATH
# After the relay's restart: back on it within the backoff.
i=0; until grep -Eq '"relay": *"connected"' ~/.ade/remote/status.json 2>/dev/null; do i=$((i+1)); [ $i -lt 40 ] || { echo "the daemon didn't reconnect"; exit 1; }; sleep 1; done
echo "the daemon is back on the relay"
step ~/.local/share/ade-core/bin/ade-core serve devices
# Uploads land here; it's made by the first one.
if [ -d ~/.ade/files ]; then step ls -la ~/.ade/files; else echo "no uploads yet"; fi
EOF
  say "Stage 4: checks"
  push "$LOCAL/check-root.sh" "$LOCAL/check-ade.sh"
  as_root check-root.sh
  as_ade check-ade.sh
  cleanup_remote
  say "From the Mac, by hand"
  cat <<'EOF'
  1. New Agent ▸ Machine: this host ▸ Terminal in ~ . Type, resize the pane, Stop.
  2. Attach a ~3 MiB file to a remote agent; `ls ~/.ade/files` here shows it.
  3. With a terminal attached, run `systemctl restart ade-relay` here: the pane says
     "Reconnecting…", then clears and carries on.
  4. Ask the bot to dispatch a Claude Code worker with `--machine` (claude must be installed and
     logged in on this host by you, as user ade).
EOF
fi

# ---- remove ---------------------------------------------------------------------------------
if [ "$STAGE" = remove ]; then
  script list.sh <<'EOF'
for p in /etc/systemd/system/ade-relay.service /etc/systemd/system/ade-core.service /usr/local/bin/ade-core /opt/ade-relay /etc/ade-relay /opt/ade-node /var/lib/ade-deploy; do [ -e "$p" ] && echo "  $p"; done
[ -f /var/lib/ade-deploy/created-user ] && echo "  user ade and /home/ade (created by stage1)"
[ -f /var/lib/ade-deploy/enabled-linger ] && echo "  linger for ade (enabled by stage1)"
[ -f /var/lib/ade-deploy/opened-ufw ] && echo "  ufw rule 7440/tcp (added by an older stage2)"
if id ade >/dev/null 2>&1; then
  h="$(getent passwd ade | cut -d: -f6)"
  for p in .config/systemd/user/ade-core.service .local/share/ade-core .local/bin/hc .local/opt/node .config/ade-relay .ade; do [ -e "$h/$p" ] && echo "  $h/$p"; done
fi
true
EOF
  script remove-ade.sh <<'EOF'
systemctl --user disable --now ade-core 2>/dev/null || true
step rm -f ~/.config/systemd/user/ade-core.service
systemctl --user daemon-reload || true
[ ! -x ~/.local/bin/hc ] || ~/.local/bin/hc server stop || true
step rm -rf ~/.local/share/ade-core ~/.config/ade-relay
step rm -f ~/.local/bin/hc ~/.local/opt/node
echo "kept ~/.ade (the daemon's keys and agents' files): remove it by hand if you want it gone"
EOF
  script remove-root.sh <<'EOF'
systemctl disable --now ade-relay 2>/dev/null || true
systemctl disable --now ade-core 2>/dev/null || true
step rm -f /etc/systemd/system/ade-relay.service /etc/systemd/system/ade-core.service /usr/local/bin/ade-core
step systemctl daemon-reload
step rm -rf /opt/ade-relay /etc/ade-relay /opt/ade-node
if [ -f /var/lib/ade-deploy/opened-ufw ]; then step ufw delete allow 7440/tcp; fi
if [ -f /var/lib/ade-deploy/enabled-linger ]; then step loginctl disable-linger ade; fi
if [ -f /var/lib/ade-deploy/created-user ]; then
  step loginctl terminate-user ade || true
  step userdel -r ade
fi
step rm -rf /var/lib/ade-deploy
EOF
  say "Remove: what the stages made on $HOST"
  push "$LOCAL/list.sh" "$LOCAL/remove-ade.sh" "$LOCAL/remove-root.sh"
  as_root list.sh
  if [ "$DRY" != 1 ] && [ "$YES" != 1 ]; then
    printf 'Remove all of the above from %s? Type "remove": ' "$HOST"
    read -r answer < /dev/tty
    [ "$answer" = remove ] || { echo "nothing removed"; cleanup_remote; exit 1; }
  fi
  if [ "$DRY" = 1 ] || ssh_ "id ade >/dev/null 2>&1"; then as_ade remove-ade.sh; fi
  as_root remove-root.sh
  cleanup_remote
  say "On the Mac: Settings ▸ Machines ▸ Remove the machine (it can't be reached any more, so it stays as Removing… until you do)."
fi
