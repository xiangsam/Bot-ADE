#!/bin/sh
# Installs the ade-core launcher the app starts: ~/.ade/bin/ade-core.
set -eu
REPO="$(cd "$(dirname "$0")/.." && pwd)"
NODE="$(command -v node || true)"
if [ -z "$NODE" ]; then echo "node (>= 24) is required" >&2; exit 1; fi
mkdir -p "$HOME/.ade/bin"
cat > "$HOME/.ade/bin/ade-core" <<LAUNCH
#!/bin/sh
exec "$NODE" --no-warnings "$REPO/core/src/main.ts" "\$@"
LAUNCH
chmod +x "$HOME/.ade/bin/ade-core"
echo "installed $HOME/.ade/bin/ade-core -> $REPO/core (node: $NODE)"
