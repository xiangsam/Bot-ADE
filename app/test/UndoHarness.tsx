// The live app (scratch ADE_HOME): a shell terminal is archived; ⌘Z should bring it back. Archive it after.
import { core } from "../src/lib/core";

core.command = 'ADE_HOME=/tmp/ade-hook/ua/home exec "$HOME/.ade/bin/ade-core"';
import("../App")
  .then(() => import("../src/store"))
  .then((store) =>
    setTimeout(async () => {
      const a = await store.createAgent({ provider: "shell", cwd: "/tmp/ade-hook/ua/w" });
      await new Promise((r) => setTimeout(r, 3000));
      if (a) await store.archiveAgent(a.id);
    }, 1500),
  );
