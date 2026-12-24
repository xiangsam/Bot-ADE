// One folder reached by its own path and through a link is one project: the view and the project
// list say its real path beside the one it was opened by.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = realpathSync(mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "ade-links-")));
process.env.ADE_HOME = join(root, "ade");
const { AgentManager, Session } = await import("../src/agents.ts");
mkdirSync(join(root, "disk", "me", "shop"), { recursive: true });
symlinkSync(join(root, "disk", "me"), join(root, "work"));
const own = join(root, "disk", "me", "shop");
const linked = join(root, "work", "shop");

const session = (mgr: any, id: string, cwd: string) => {
  const s: any = new Session(id, "claude", { id, address: id, cwd, state: "live", labels: {}, created_ms: 0 } as any);
  mgr.sessions.set(id, s);
  return s;
};

test("an agent in a linked folder keeps the path it was started in, and says the real one", () => {
  const mgr: any = new AgentManager();
  const a = mgr.view(session(mgr, "a", linked));
  assert.equal(a.cwd, linked);
  assert.equal(a.realCwd, own);
  assert.equal(mgr.view(session(mgr, "b", own)).realCwd, undefined);
  assert.equal(mgr.view(session(mgr, "c", join(root, "gone"))).realCwd, undefined);
});

test("the project list has a linked folder once, with its real path", () => {
  const mgr: any = new AgentManager();
  session(mgr, "a", linked);
  session(mgr, "b", own);
  assert.deepEqual(mgr.projects(), [{ path: linked, name: "shop", real: own }]);
});
