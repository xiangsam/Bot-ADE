#!/bin/sh
# Installs the ade-core launcher the app starts: ~/.ade/bin/ade-core.
set -eu
REPO="$(cd "$(dirname "$0")/.." && pwd)"
NODE="$(command -v node || true)"
if [ -z "$NODE" ]; then echo "node (>= 24) is required" >&2; exit 1; fi
# The core runs from this checkout, so its dependencies (ws, @noble/*, qrcode) go in core/node_modules.
# From the lockfile, with no install scripts; dev types stay, as in any checkout.
if [ ! -d "$REPO/core/node_modules/ws" ]; then
  (cd "$REPO/core" && npm ci --ignore-scripts --no-audit --no-fund)
fi
mkdir -p "$HOME/.ade/bin"
cat > "$HOME/.ade/bin/ade-core" <<LAUNCH
#!/bin/sh
exec "$NODE" --no-warnings "$REPO/core/src/main.ts" "\$@"
LAUNCH
chmod +x "$HOME/.ade/bin/ade-core"
echo "installed $HOME/.ade/bin/ade-core -> $REPO/core (node: $NODE)"
