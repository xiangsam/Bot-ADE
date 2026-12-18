// `ade-core serve` for e2e.test.ts, as a machine that lies: its pull request's URL is whatever
// $ADE_HOME/pr-url says (a compromised or prompt-injected machine can answer anything), so the
// test can check what the hub lets through to the Mac. Everything else is the real daemon.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AgentManager } from "../../src/agents.ts";
import { adeHome } from "../../src/state.ts";

(AgentManager.prototype as any).pullRequest = async function () {
  const url = readFileSync(join(adeHome(), "pr-url"), "utf8").trim();
  return { number: 7, url, title: "e2e", state: "OPEN", draft: false, checks: "none" };
};
process.argv = [process.argv[0], process.argv[1]];
await import("../../src/serve.ts");
