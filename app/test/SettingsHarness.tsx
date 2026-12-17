// The live app (scratch ADE_HOME, as LiveHarness) with Settings open: screenshots of its panes.
import { core } from "../src/lib/core";

core.command = 'ADE_HOME=/tmp/ade-live-home ADE_BOT_DIR=/tmp/ade-hook/bot-test exec "$HOME/.ade/bin/ade-core"';
import("../App")
  .then(() => import("../src/store"))
  .then((store) => setTimeout(() => store.openSettings("general"), 800));
