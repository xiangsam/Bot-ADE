// The live app (scratch ADE_HOME, no agents started) with New Agent open on two harnesses, for a screenshot.
import { core } from "../src/lib/core";

core.command = 'ADE_HOME=/tmp/ade-hook/cmp-home exec "$HOME/.ade/bin/ade-core"';
import("../App").then(() =>
  import("../src/features/NewAgent").then((m) =>
    setTimeout(() => m.openNewAgentWith({ providers: ["claude", "codex"], folder: "/tmp/ade-hook/cmp-repo", prompt: "Make the login form remember the last email" }), 1500),
  ),
);
