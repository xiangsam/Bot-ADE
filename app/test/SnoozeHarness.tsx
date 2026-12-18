// The live app (scratch ADE_HOME) with two shell terminals, one set to Remind Me Later until tomorrow, for
// screenshots of the Later section. Archive them after (snooze-cleanup.mjs).
import { core } from "../src/lib/core";

core.command = 'ADE_HOME=/tmp/ade-hook/snz/home exec "$HOME/.ade/bin/ade-core"';
import("../App")
  .then(() => import("../src/store"))
  .then((store) =>
    setTimeout(async () => {
      const a = await store.createAgent({ provider: "shell", cwd: "/tmp/ade-hook/snz/a" });
      await store.createAgent({ provider: "shell", cwd: "/tmp/ade-hook/snz/b" });
      // After the shells' first prompt: a turn that ends after a snooze wakes the agent.
      await new Promise((r) => setTimeout(r, 6000));
      const { snoozeChoices } = await import("../src/lib/snooze");
      if (a) await store.snoozeAgent(a.id, snoozeChoices().find((c) => c.label === "Until Tomorrow")!.until);
    }, 1500),
  );
