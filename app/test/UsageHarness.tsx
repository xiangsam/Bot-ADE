// The live app (scratch ADE_HOME; it only reads the terminals herdr-core already runs) with Usage open.
import { core } from "../src/lib/core";

core.command = 'ADE_HOME=/tmp/ade-hook/usage-home exec "$HOME/.ade/bin/ade-core"';
import("../App").then(() => import("../src/features/Usage").then((m) => setTimeout(m.openUsage, 4000)));
