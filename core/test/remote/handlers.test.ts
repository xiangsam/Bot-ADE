import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testRoot } from "./tmp.ts";

// A scratch home folder and ADE home: listDirs and images.get look at both.
const root = testRoot();
const scratch = mkdtempSync(join(root, "handlers-"));
const home = join(scratch, "home");
const ade = join(home, ".ade");
mkdirSync(ade, { recursive: true });
process.env.HOME = home;
process.env.ADE_HOME = ade;
after(() => rmSync(scratch, { recursive: true, force: true }));

const { portableHandlers, listDirs, imagePage, LIST_DIRS_MAX, OUTPUT_PAGE_MAX } = await import("../../src/handlers.ts");
const { Uploads, UPLOAD_MAX } = await import("../../src/uploads.ts");
const { REMOTE_METHODS } = await import("../../src/remote/daemon.ts");

/** main.ts's method table before the hub split it (v0.16.81). */
const OLD_TABLE = `hello agents.list agents.create agents.send agents.keys agents.cycleMode agents.setMode agents.setEffort agents.goal agents.setPlan
agents.rewind agents.interrupt agents.stop agents.resume agents.archive agents.rename agents.seen files.list agents.search agents.queue
agents.unqueue agents.sendQueued agents.pin agents.resumeAt agents.unread agents.put agents.screen chat.open chat.page
chat.copy chat.around chat.later chat.close chat.output chat.subagent chat.subagent.page chat.subagent.close term.attach term.input
term.resize term.focus term.detach projects.list projects.recent projects.promote routines.list routines.save routines.remove routines.run
scripts.list scripts.run clis.installed worktrees.list worktrees.branches worktrees.cleanup worktrees.pullRequest worktrees.diff
changes.diff turns.list turns.restore git.state git.commit git.push git.pr git.createPr git.discard worktrees.merge worktrees.setup
worktrees.remove archive.list archive.restore sessions.list archived.search sessions.import agents.fork fs.chooseFolder fs.chooseFiles
fs.isDir fs.reveal agents.commands bot.ensure bot.overview agents.inspect agents.answer cli.dispatch cli.message cli.archive
commands.forget providers.models providers.efforts providers.modes fs.openAt app.info images.clear fs.apps fs.openIn prefs.get prefs.set`.split(/\s+/);
const MAC_ONLY = ["fs.chooseFolder", "fs.chooseFiles", "fs.reveal", "fs.openIn", "fs.openAt", "fs.apps", "prefs.get", "prefs.set", "app.info", "images.clear", "bot.ensure", "routines.list", "routines.save", "routines.remove", "routines.run", "chat.copy", "hello"];
const NEW = [
  "swarms.list", "swarm.start", "swarm.board", "swarm.post", "swarm.dismiss", "swarm.pause", "swarm.resume", "swarm.end", "swarm.remove","fs.listDirs", "images.get", "chat.markdown", "agents.putChunk", "files.read", "files.page", "web.ports", "web.page", "arch.get", "arch.request", "arch.owners", "arch.folder", "arch.ask", "chat.users", "agents.stopShells", "agents.discard", "agents.rest", "sessions.resume", "files.stageChunk", "cli.search"];

const stubMgr: any = {
  toolOutput: (_id: string, _item: string) => ({ text: "abcdefghij", kept: true }),
  cwdOf: (id: string) => {
    if (id !== "a1") throw Object.assign(new Error(`no agent ${id}`), { kind: "not_found" });
    return home;
  },
  chatAll: () => [{ id: "u1", kind: "user", text: "hi" }, { id: "a", kind: "assistant", text: "hello" }],
  list: () => [{ id: "a1", title: "Fix", providerLabel: "Claude Code" }],
};
const H = portableHandlers(stubMgr, { dispatcher: () => undefined });

test("the table: the old one minus the Mac-only methods, plus the new ones; and the daemon serves all of it", () => {
  const keys = Object.keys(H).sort();
  for (const k of keys) assert.ok(OLD_TABLE.includes(k) || NEW.includes(k), `${k} is neither in main.ts's old table nor new`);
  const want = [...OLD_TABLE.filter((k) => !MAC_ONLY.includes(k)), ...NEW].sort();
  assert.deepEqual(keys, want);
  const served = [...REMOTE_METHODS].filter((m) => !/^(tunnel|net)\./.test(m)).sort();
  assert.deepEqual(served, keys);
});

test("chat.output pages; the app's call without paging gets it whole", async () => {
  assert.deepEqual(await H["chat.output"]({ id: "a1", item: "t" }, { via: "app" }), { text: "abcdefghij", kept: true, total: 10 });
  assert.deepEqual(await H["chat.output"]({ id: "a1", item: "t", offset: 3, limit: 4 }, { via: "remote" }), { text: "defg", kept: true, total: 10 });
  assert.deepEqual(await H["chat.output"]({ id: "a1", item: "t", offset: 8, limit: 4 }, { via: "remote" }), { text: "ij", kept: true, total: 10 });
  // A remote caller never gets more than a page, whatever it asks.
  stubMgr.toolOutput = () => ({ text: "x".repeat(OUTPUT_PAGE_MAX + 5), kept: true });
  const r: any = await H["chat.output"]({ id: "a1", item: "t", limit: 1e9 }, { via: "remote" });
  assert.equal(r.text.length, OUTPUT_PAGE_MAX);
  assert.equal(r.total, OUTPUT_PAGE_MAX + 5);
  const r2: any = await H["chat.output"]({ id: "a1", item: "t" }, { via: "remote" });
  assert.equal(r2.text.length, OUTPUT_PAGE_MAX);
});

test("chat.markdown returns the conversation, not the clipboard", async () => {
  const r: any = await H["chat.markdown"]({ id: "a1" }, { via: "remote" });
  assert.match(r.markdown, /^# Fix/);
  assert.match(r.markdown, /## Claude Code\n\nhello/);
  assert.equal(r.chars, r.markdown.length);
});

test("fs.listDirs lists any folder, links included, and caps at 500", () => {
  mkdirSync(join(home, "proj", "b"), { recursive: true });
  mkdirSync(join(home, "proj", "a"), { recursive: true });
  mkdirSync(join(home, "proj", ".hidden"), { recursive: true });
  writeFileSync(join(home, "proj", "file.txt"), "x");
  symlinkSync("/", join(home, "proj", "rootlink"));
  symlinkSync(join(home, "proj", "a"), join(home, "proj", "alink"));
  const r = listDirs("~/proj");
  assert.deepEqual(r.dirs, ["a", "alink", "b", "rootlink"]);
  assert.equal(r.truncated, false);
  assert.deepEqual(listDirs("~/proj", true).dirs, [".hidden", "a", "alink", "b", "rootlink"]);
  // Any folder the account can read, outside the home folder too.
  assert.ok(listDirs("/").dirs.length > 0);
  assert.equal(listDirs("~/proj/rootlink").path, "/");
  assert.throws(() => listDirs("~/proj/file.txt"), (e: any) => e.kind === "not_found");
  const many = join(home, "many");
  for (let i = 0; i < 510; i++) mkdirSync(join(many, `d${String(i).padStart(3, "0")}`), { recursive: true });
  const m = listDirs(many);
  assert.equal(m.dirs.length, LIST_DIRS_MAX);
  assert.equal(m.truncated, true);
  assert.ok(listDirs("~").path.endsWith("/home"));
});

test("images.get serves only files under images/ and files/, a page at a time", () => {
  mkdirSync(join(ade, "images"), { recursive: true });
  mkdirSync(join(ade, "files", "a1"), { recursive: true });
  const img = join(ade, "images", "x.PNG");
  const bytes = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256));
  writeFileSync(img, bytes);
  const p1 = imagePage(img, 0, 600);
  const p2 = imagePage(img, 600, 600);
  assert.equal(p1.total, 1000);
  assert.equal(p1.ext, "png");
  assert.deepEqual(Buffer.concat([Buffer.from(p1.data, "base64"), Buffer.from(p2.data, "base64")]), bytes);
  writeFileSync(join(ade, "files", "a1", "doc.pdf"), "pdf");
  assert.equal(Buffer.from(imagePage(join(ade, "files", "a1", "doc.pdf")).data, "base64").toString(), "pdf");
  writeFileSync(join(ade, "state.json"), "{}");
  assert.throws(() => imagePage(join(ade, "state.json")), (e: any) => e.kind === "forbidden");
  assert.throws(() => imagePage(join(ade, "images", "..", "state.json")), (e: any) => e.kind === "forbidden");
  symlinkSync(join(ade, "state.json"), join(ade, "images", "sneaky.png"));
  assert.throws(() => imagePage(join(ade, "images", "sneaky.png")), (e: any) => e.kind === "forbidden");
  assert.throws(() => imagePage("images/x.PNG"), (e: any) => e.kind === "forbidden");
  assert.throws(() => imagePage(join(ade, "images")), (e: any) => e.kind === "forbidden");
});

test("images.get serves an image a chat shows from anywhere, and nothing else out there", () => {
  mkdirSync(join(home, "shots"), { recursive: true });
  const shot = join(home, "shots", "screen.png");
  writeFileSync(shot, "png");
  writeFileSync(join(home, "shots", "key.pem"), "secret");
  symlinkSync(join(home, "shots", "key.pem"), join(home, "shots", "key.png"));
  const shown = () => new Set([shot, join(home, "shots", "key.pem"), join(home, "shots", "key.png")]);
  assert.equal(Buffer.from(imagePage(shot, 0, 10, shown).data, "base64").toString(), "png");
  for (const p of ["key.pem", "key.png"]) assert.throws(() => imagePage(join(home, "shots", p), 0, 10, shown), (e: any) => e.kind === "forbidden", p);
  assert.throws(() => imagePage(shot, 0, 10, () => new Set()), (e: any) => e.kind === "forbidden");
  assert.throws(() => imagePage(shot), (e: any) => e.kind === "forbidden");
});

test("stageChunk: a first message's file waits in files/new, where create takes it from", async () => {
  const r: any = await H["files.stageChunk"]({ upload: "00112233445566aa", seq: 0, name: "../shot.png", data: Buffer.from("x").toString("base64"), final: true }, { via: "remote" });
  assert.equal(r.path, join(ade, "files", "new", "shot.png"));
});

const b64 = (n: number, fill = 1) => Buffer.alloc(n, fill).toString("base64");

test("putChunk: in order, renamed on the last chunk as putFile would name it", async () => {
  const up = "0123456789abcdef";
  assert.deepEqual(await H["agents.putChunk"]({ id: "a1", upload: up, seq: 0, name: "shot.png", data: b64(10, 1) }, { via: "remote" }), { ok: true });
  await assert.rejects(async () => H["agents.putChunk"]({ id: "a1", upload: up, seq: 2, name: "shot.png", data: b64(1) }, { via: "remote" }), /Expected chunk 1/);
  const r: any = await H["agents.putChunk"]({ id: "a1", upload: up, seq: 1, name: "../../shot.png", data: b64(5, 2), final: true }, { via: "remote" });
  assert.equal(r.path, join(ade, "files", "a1", "shot.png"));
  assert.deepEqual(readFileSync(r.path), Buffer.concat([Buffer.alloc(10, 1), Buffer.alloc(5, 2)]));
  // The same name again: -2, as putFile does.
  const r2: any = await H["agents.putChunk"]({ id: "a1", upload: "fedcba9876543210", seq: 0, name: "shot.png", data: b64(1), final: true }, { via: "remote" });
  assert.equal(r2.path, join(ade, "files", "a1", "shot-2.png"));
  assert.ok(!readdirSync(join(ade, "files", "a1")).some((n) => n.startsWith(".part-")));
  await assert.rejects(async () => H["agents.putChunk"]({ id: "nope", upload: up, seq: 0, name: "x", data: b64(1) }, { via: "remote" }), (e: any) => e.kind === "not_found");
  await assert.rejects(async () => H["agents.putChunk"]({ id: "a1", upload: "xyz", seq: 0, name: "x", data: b64(1) }, { via: "remote" }), /16 hex/);
  await assert.rejects(async () => H["agents.putChunk"]({ id: "a1", upload: up, seq: 0, name: "x", data: b64((1 << 20) + 1) }, { via: "remote" }), (e: any) => e.kind === "too_large");
  await assert.rejects(async () => H["agents.putChunk"]({ id: "a1", upload: up, seq: 3, name: "x", data: b64(1) }, { via: "remote" }), (e: any) => e.kind === "not_found");
});

test("putChunk: at most 25 MiB, 4 open per agent, and idle parts go after 10 minutes", () => {
  let now = 0;
  const dir = join(ade, "u");
  const u = new Uploads({ home: () => dir, now: () => now });
  const up = "aaaaaaaaaaaaaaaa";
  for (let i = 0; i < 25; i++) u.put("a1", { upload: up, seq: i, data: b64(1 << 20) });
  assert.throws(() => u.put("a1", { upload: up, seq: 25, data: b64(1) }), (e: any) => e.kind === "too_large");
  assert.equal(u.open, 0, "the part over the cap is dropped");
  assert.ok(!existsSync(join(dir, "files", "a1", `.part-${up}`)));
  assert.ok(UPLOAD_MAX === 25 << 20);
  for (let i = 0; i < 4; i++) u.put("a1", { upload: `${i}`.repeat(16), seq: 0, data: b64(1) });
  assert.throws(() => u.put("a1", { upload: "4".repeat(16), seq: 0, data: b64(1) }), (e: any) => e.kind === "busy");
  u.put("a2", { upload: "4".repeat(16), seq: 0, data: b64(1) });
  now += 10 * 60_000 + 1;
  u.sweep();
  assert.equal(u.open, 0);
  assert.deepEqual(readdirSync(join(dir, "files", "a1")), []);
});
