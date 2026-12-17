// The live app (scratch ADE_HOME) with the bot started (in the trusted /tmp/ade-hook/bot-test) and
// two routines, for screenshots of the bot's Today and Routines. Archive the scratch bot after.
import { core } from "../src/lib/core";

core.command = 'ADE_HOME=/tmp/ade-hub-home ADE_BOT_DIR=/tmp/ade-hook/bot-test exec "$HOME/.ade/bin/ade-core"';
import("../App")
  .then(() => import("../src/store"))
  .then((store) =>
    setTimeout(async () => {
      await store.startBot();
      await store.saveRoutine({ title: "Morning summary", prompt: "Summarize what my agents did since yesterday.", schedule: { kind: "weekdays", time: "09:00" }, enabled: true });
      await store.saveRoutine({ title: "Check on workers", prompt: "Check on your workers; tell me only if one needs me.", schedule: { kind: "every", minutes: 60 }, enabled: false });
    }, 1500),
  );
