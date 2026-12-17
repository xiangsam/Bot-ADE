// The whole app on a real core with a scratch ADE_HOME (/tmp/ade-live-home): live checks and
// screenshots that never touch the user's own state. herdr-core is the real one.
import { core } from "../src/lib/core";

// The bot works in a folder under /tmp/ade-hook, which Claude Code already trusts.
core.command = 'ADE_HOME=/tmp/ade-live-home ADE_BOT_DIR=/tmp/ade-hook/bot-test exec "$HOME/.ade/bin/ade-core"';
import("../App");
