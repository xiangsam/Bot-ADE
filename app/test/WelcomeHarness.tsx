// The live app (scratch ADE_HOME) on its empty state; after a while Codex reads as not installed,
// to see the welcome's "Agents on this Mac" group and its install sheet.
import { core } from "../src/lib/core";

core.command = 'ADE_HOME=/tmp/ade-live-home ADE_BOT_DIR=/tmp/ade-hook/bot-test exec "$HOME/.ade/bin/ade-core"';
import("../App")
  .then(() => import("../src/store"))
  .then((store) =>
    setTimeout(() => {
      const l = store.installedClis() ?? [];
      store.setInstalledClis(l.map((c) => (c.id === "codex" ? { id: c.id } : c)));
    }, 5000),
  );
