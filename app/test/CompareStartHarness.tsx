// The live app (scratch ADE_HOME) with New Agent open on Claude Code and Pi, no first message:
// press Start to make both worktrees and agents. Archive them after (cmp-cleanup.mjs).
import { core } from "../src/lib/core";

core.command = 'ADE_HOME=/tmp/ade-hook/cmp-home exec "$HOME/.ade/bin/ade-core"';
import("../App").then(() =>
  import("../src/features/NewAgent").then((m) => setTimeout(() => m.openNewAgentWith({ providers: ["claude", "pi"], folder: "/tmp/ade-hook/cmp-repo" }), 1500)),
);
