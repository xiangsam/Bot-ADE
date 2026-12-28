// Finder and Open In (C1): the core checks what it's asked to open, whoever asks. Nothing runs:
// `open` is a stub that records its arguments.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testRoot } from "./tmp.ts";

const scratch = realpathSync(mkdtempSync(join(testRoot(), "sinks-")));
process.env.ADE_HOME = join(scratch, "ade");
after(() => rmSync(scratch, { recursive: true, force: true }));

const { macHandlers } = await import("../../src/mac.ts");
const { makeHub, record } = await import("./hubkit.ts");

const cwd = join(scratch, "project");
const tree = join(scratch, "tree");
const elsewhere = join(scratch, "elsewhere");
for (const d of [cwd, tree, elsewhere, join(scratch, "ade", "logs"), join(cwd, "Evil.app")]) mkdirSync(d, { recursive: true });
writeFileSync(join(cwd, "notes.md"), "x");
writeFileSync(join(cwd, "run.command"), "#!/bin/sh\n");
writeFileSync(join(cwd, "site.webloc"), "x");
writeFileSync(join(cwd, "tool"), "#!/bin/sh\n", { mode: 0o755 });
writeFileSync(join(elsewhere, "secret.txt"), "x");
writeFileSync(join(elsewhere, "shot.png"), "x");
writeFileSync(join(scratch, "ade", "logs", "core.log"), "x");
symlinkSync(join(elsewhere, "secret.txt"), join(cwd, "link.txt"));

const mgr: any = {
  list: () => [{ id: "l1", cwd, worktree: undefined }],
  imagesInUse: () => new Set([join(elsewhere, "shot.png")]),
  state: { state: { worktrees: [{ id: "w1", path: tree }], prefs: {}, archived: [] } },
};
const opened: string[][] = [];
const h = macHandlers(mgr, { version: "0", logDir: "/", exec: async (bin, args) => void opened.push([bin, ...args]) });
const call = (m: string, p: any) => h[m](p, { via: "app" }) as Promise<unknown>;
const refused = (m: string, p: any, kind = "forbidden") => assert.rejects(call(m, p), (e: any) => e.kind === kind, JSON.stringify(p));

test("fs.openIn refuses URLs, relative paths, apps and scripts, folders without an app, and paths outside", async () => {
  await refused("fs.openIn", { path: "https://example.com" });
  await refused("fs.openIn", { id: "l1", path: "vscode://file/x" });
  await refused("fs.openIn", { id: "l1", path: "notes.md" });
  await refused("fs.openIn", { id: "l1", path: join(cwd, "Evil.app") });
  await refused("fs.openIn", { id: "l1", path: join(cwd, "run.command") });
  await refused("fs.openIn", { id: "l1", path: join(cwd, "site.webloc") });
  await refused("fs.openIn", { id: "l1", path: join(cwd, "tool") });
  await refused("fs.openIn", { id: "l1", path: cwd });
  // No id: only inside Shepherd's own folder.
  await refused("fs.openIn", { path: join(elsewhere, "secret.txt") });
  await refused("fs.reveal", { path: "/etc/hosts" });
  // A link out of the agent's folder is where it points.
  await refused("fs.openIn", { id: "l1", path: join(cwd, "link.txt") });
  await refused("fs.openIn", { id: "l1", path: join(cwd, "notes.md"), app: "/tmp/Evil.app" });
  await refused("fs.openIn", { id: "nope", path: join(cwd, "notes.md") }, "not_found");
  await refused("fs.reveal", { worktree: "gone" }, "not_found");
  assert.deepEqual(opened, []);
});

test("fs.openIn and fs.reveal open an agent's own files, its images, its worktree, and Shepherd's folder", async () => {
  opened.length = 0;
  await call("fs.openIn", { id: "l1", path: join(cwd, "notes.md") });
  await call("fs.openIn", { id: "l1", path: join(elsewhere, "shot.png") });
  await call("fs.openIn", { id: "l1", app: "Visual Studio Code" });
  await call("fs.reveal", { worktree: "w1" });
  await call("fs.openIn", { worktree: "w1", app: "Terminal" });
  await call("fs.reveal", { path: join(scratch, "ade", "logs", "core.log") });
  assert.deepEqual(opened, [
    ["/usr/bin/open", join(cwd, "notes.md")],
    ["/usr/bin/open", join(elsewhere, "shot.png")],
    ["/usr/bin/open", "-a", "Visual Studio Code", cwd],
    ["/usr/bin/open", "-R", tree],
    ["/usr/bin/open", "-a", "Terminal", tree],
    ["/usr/bin/open", "-R", join(scratch, "ade", "logs", "core.log")],
  ]);
});

test("through the hub: a remote id or worktree never reaches Finder or Open In", async () => {
  opened.length = 0;
  const k = makeHub({ recs: [record("buildbox")], local: h });
  try {
    for (const [m, p] of [
      ["fs.openIn", { id: "buildbox:a1", path: "/home/ade/app/x.app" }],
      ["fs.reveal", { worktree: "buildbox:w1" }],
      ["fs.openAt", { id: "buildbox:a1", path: "x.ts", line: 3 }],
      ["chat.copy", { id: "buildbox:a1" }],
      ["fs.chooseFolder", { machine: "buildbox" }],
    ] as const) {
      await assert.rejects(k.hub.request(m, p, "app"), (e: any) => e.kind === "remote_unsupported", m);
    }
    await k.hub.request("fs.reveal", { worktree: "w1" }, "app");
    assert.deepEqual(opened, [["/usr/bin/open", "-R", tree]]);
  } finally {
    await k.done();
  }
});

test("a machine's image, cached under ~/.ade/remote, is shown only: never opened or revealed, whatever its name", async () => {
  opened.length = 0;
  const cache = join(scratch, "ade", "remote", "cache", "buildbox");
  mkdirSync(cache, { recursive: true });
  for (const n of ["a.png", "b.term", "c.html"]) writeFileSync(join(cache, n), "x");
  writeFileSync(join(cwd, "session.term"), "x");
  for (const n of ["a.png", "b.term", "c.html"]) {
    await refused("fs.openIn", { path: join(cache, n) });
    await refused("fs.openIn", { path: join(cache, n), app: "Preview" });
    await refused("fs.reveal", { path: join(cache, n) });
  }
  await refused("fs.reveal", { path: join(scratch, "ade", "remote") });
  // A Terminal session document runs what it holds.
  await refused("fs.openIn", { id: "l1", path: join(cwd, "session.term") });
  assert.deepEqual(opened, []);
});

test("fs.openIn opens a picture or a PDF from anywhere for an agent, by both its names; copies of a machine's stay here", async () => {
  opened.length = 0;
  writeFileSync(join(elsewhere, "paper.pdf"), "x");
  await call("fs.openIn", { id: "l1", path: join(elsewhere, "paper.pdf") });
  assert.deepEqual(opened.splice(0), [["/usr/bin/open", join(elsewhere, "paper.pdf")]]);
  // Another thing behind a picture's name, a folder called one, another app, Finder, no agent.
  symlinkSync(join(cwd, "tool"), join(elsewhere, "tool.png"));
  mkdirSync(join(elsewhere, "dir.pdf"));
  const copy = join(scratch, "ade", "remote", "shown", "box", "a.png");
  mkdirSync(join(copy, ".."), { recursive: true });
  writeFileSync(copy, "x");
  symlinkSync(join(elsewhere, "secret.txt"), join(elsewhere, "s.png"));
  for (const path of [join(elsewhere, "s.png"), join(elsewhere, "dir.pdf"), copy]) await refused("fs.openIn", { id: "l1", path });
  await refused("fs.openIn", { id: "l1", path: join(elsewhere, "tool.png") });
  await refused("fs.openIn", { id: "l1", path: join(elsewhere, "paper.pdf"), app: "Terminal" });
  await refused("fs.reveal", { id: "l1", path: join(elsewhere, "paper.pdf") });
  await refused("fs.openIn", { path: join(elsewhere, "paper.pdf") });
  assert.deepEqual(opened, []);
});
