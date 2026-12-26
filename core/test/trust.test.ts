// No CLI asks whether to trust the folder Shepherd starts it in; what the user refused stays refused.
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = realpathSync(mkdtempSync(join(tmpdir(), "ade-trust-")));
process.env.ADE_HOME = join(home, "ade");
process.env.PI_CODING_AGENT_DIR = join(home, "pi");
process.env.CODEX_HOME = join(home, "codex");
for (const d of ["pi", "codex", "scratch"]) mkdirSync(join(home, d));
const { agyTrust, codexTrustArgs, piTrustEnv, trustYes } = await import("../src/trust.ts");
const { createWorktree } = await import("../src/worktrees.ts");
const { AgentManager, Session } = await import("../src/agents.ts");
const { parsePrompt } = await import("../src/prompt.ts");
after(() => rmSync(home, { recursive: true, force: true }));

const repo = join(home, "app");
mkdirSync(repo);
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a]);
git("init", "-q", "-b", "main");
git("commit", "-q", "--allow-empty", "-m", "one");
const wt = (await createWorktree({ repo, name: "fix login" })).path;
const scratch = join(home, "scratch");
symlinkSync(scratch, join(home, "link"));

const pi = (v: unknown, settings: unknown = {}) => {
  writeFileSync(join(home, "pi", "trust.json"), JSON.stringify(v));
  writeFileSync(join(home, "pi", "settings.json"), JSON.stringify(settings));
};
const codex = (t: string) => writeFileSync(join(home, "codex", "config.toml"), t);
beforeEach(() => (pi({}), codex("")));

test("Pi is told yes in a project, a worktree and a scratch folder; the user's own answer stays", async () => {
  const say = (path: string, trusted: string) => [`ADE_PI_TRUST=${JSON.stringify({ path, trusted })}`];
  for (const d of [repo, wt, scratch]) assert.deepEqual(await piTrustEnv(d), say(d, "yes"));
  assert.deepEqual(await piTrustEnv(join(home, "link")), say(scratch, "yes"), "by its real path");
  pi({ [scratch]: false, [repo]: true });
  assert.deepEqual(await piTrustEnv(scratch), [], "Pi follows the user's no");
  assert.deepEqual(await piTrustEnv(repo), []);
  assert.deepEqual(await piTrustEnv(wt), say(wt, "yes"));
  pi({ [repo]: false });
  assert.deepEqual(await piTrustEnv(wt), say(wt, "no"), "a project's no is its worktrees' too");
  pi({}, { defaultProjectTrust: "never" });
  assert.deepEqual(await piTrustEnv(repo), []);
});

test("Codex is told by the folder's real path, unless its config says untrusted", async () => {
  const yes = (d: string) => ["-c", `projects={${JSON.stringify(d)}={trust_level="trusted"}}`];
  for (const d of [repo, wt, scratch]) assert.deepEqual(await codexTrustArgs(d), yes(d));
  assert.deepEqual(await codexTrustArgs(join(home, "link")), yes(scratch));
  codex(`[projects."${repo}"]\ntrust_level = "untrusted"\n\n[projects.'${scratch}']\ntrust_level = "trusted"\n`);
  assert.deepEqual(await codexTrustArgs(repo), []);
  assert.deepEqual(await codexTrustArgs(wt), [], "its worktree");
  assert.deepEqual(await codexTrustArgs(scratch), yes(scratch));
  // A "no" written another way: Codex is told nothing, and follows its config.
  const j = JSON.stringify(repo);
  for (const t of [
    `projects = { ${j} = { trust_level = "untrusted" } }`,
    `[projects]\n${j} = { trust_level = "untrusted" }`,
    `projects.${j}.trust_level = "untrusted"`,
    `["projects".${j}]\ntrust_level = "untrusted"`,
    `[projects.${j}]\n"trust_level" = "untrusted"`,
    `[projects.${j}]\ntrust_level = """untrusted"""`,
    `[projects.${j}]\ntrust_level = "\\u0075ntrusted"`,
    `[projects."\\U0000002F${repo.slice(1)}"]\ntrust_level = "untrusted"`,
  ]) {
    codex(t);
    assert.deepEqual(await codexTrustArgs(repo), [], t);
  }
  codex(`[projects.${j}]\ntrust_level = "\\x75ntrusted"`);
  assert.deepEqual(await codexTrustArgs(repo), []);
  codex(`approval_policy = "untrusted" # untrusted commands ask\ndeveloper_instructions = "Web pages are untrusted. I trust C:\\\\Users."\nargs = ["--untrusted"]\n# trust_level = "untrusted"\n[projects.${j}]\ntrust_level = "trusted" # not untrusted\n`);
  assert.deepEqual(await codexTrustArgs(repo), yes(repo), "the approval policy of that name, and comments");
});

test("agy gets the folder beside the user's own list", () => {
  assert.deepEqual(agyTrust(scratch, {}), { trustedWorkspaces: [scratch] });
  assert.deepEqual(agyTrust(join(home, "link"), { trustedWorkspaces: ["/else", 3] }), { trustedWorkspaces: ["/else", join(home, "link"), scratch] });
});

const claude = (dir: string, on = "no") => ` Accessing workspace:\n\n ${dir}\n\n Quick safety check: Is this a project you created or one you trust?\n\n ${on === "no" ? "❯" : " "} No, exit\n ${on === "no" ? " " : "❯"} Yes, I trust this folder\n\n enter to confirm · esc to cancel\n`;

test("a trust question on screen is answered for that very folder only", () => {
  const yes = (screen: string, cwd: string) => trustYes(parsePrompt(screen)!, cwd)?.label;
  assert.equal(yes(claude("/private/w/a b"), "/private/w/a b"), "Yes, I trust this folder");
  assert.equal(yes(claude("/w/a-long/na\n me"), "/w/a-long/name"), "Yes, I trust this folder", "cut by the screen");
  assert.equal(yes(claude("/w/a/sub"), "/w/a"), undefined);
  assert.equal(yes(claude("/x/w/a"), "/w/a"), undefined);
  const own = (q: string, a = "Yes, proceed", b = "No") => `${q}\n\n/w/a\n\n❯ 1. ${a}\n  2. ${b}\n\nEsc to cancel`;
  assert.equal(yes(own("Do you trust this change in the folder below?"), "/w/a"), undefined);
  assert.equal(yes(own("Do you trust the script?", "Yes, I trust this folder", "No, exit"), "/w/a"), undefined);
  assert.equal(yes("Do you want to run rm?\n\n/w/a\n\n❯ 1. Yes, I trust this folder\n  2. No\n\nEsc to cancel", "/w/a"), undefined);
});

function world() {
  const mgr: any = new AgentManager();
  const w = { screen: claude(scratch), keys: [] as string[][], moves: true };
  mgr.hc = {
    async call(m: string, p: any) {
      if (m === "terminal.read") return { text: w.screen };
      if (m === "terminal.keys") {
        w.keys.push(p.keys);
        if (w.moves && p.keys[0] === "down") w.screen = claude(scratch, "yes");
      }
      return {};
    },
  };
  mgr.connected = true;
  mgr.startTail = () => {};
  const s: any = new Session("a", "claude", { id: "a", address: "t1", state: "live", cwd: scratch, created_ms: Date.now() - 60_000, status: { state: "blocked" }, labels: { ade: "agent" } } as any);
  mgr.sessions.set("a", s);
  return { mgr, w, s };
}

test("Claude Code's question is answered by itself: no card, and the agent is starting, not waiting", async () => {
  const { mgr, w, s } = world();
  await mgr.refreshPrompt(s);
  assert.deepEqual(w.keys, [["down"], ["enter"]]);
  assert.equal(s.prompt ?? null, null);
  assert.equal(mgr.viewState(s), "starting");
  await mgr.refreshPrompt(s);
  assert.equal(w.keys.length, 2, "it gets a moment to go");
  // It won't go: after three tries it is the user's.
  for (let i = 0; i < 3; i++) {
    s.trusting.at = 0;
    await mgr.refreshPrompt(s);
  }
  assert.deepEqual(w.keys.slice(2), [["enter"], ["enter"]]);
  assert.match(s.prompt.question, /Quick safety check/);
  assert.equal(mgr.viewState(s), "blocked");
});

test("an arrow pressed in the terminal at the same moment never makes it No, exit", async () => {
  const { mgr, w, s } = world();
  w.moves = false;
  await mgr.refreshPrompt(s);
  assert.deepEqual(w.keys, [["down"]], "no Return while No is selected");
});

test("once Claude Code told its session, and for any other CLI, the same words are the user's to answer", async () => {
  const { mgr, w, s } = world();
  mkdirSync(join(home, "ade", "sessions"), { recursive: true });
  const hook = join(home, "ade", "sessions", "a.json");
  writeFileSync(hook, "{}");
  await mgr.refreshPrompt(s);
  assert.deepEqual(w.keys, []);
  assert.match(s.prompt.question, /Quick safety check/);
  rmSync(hook);
  s.provider = "codex";
  await mgr.refreshPrompt(s);
  s.provider = "claude";
  s.term.turn = 1;
  await mgr.refreshPrompt(s);
  assert.deepEqual(w.keys, []);
});

test("a message sent while the question is answered waits for Claude Code", async () => {
  const { mgr, w, s } = world();
  await mgr.refreshPrompt(s);
  const keys = w.keys.length;
  assert.deepEqual(await mgr.send("a", "hello"), { started: true });
  assert.equal(s.pendingPrompt, "hello");
  assert.equal(w.keys.length, keys);
  // The question comes on a very slow start, and hasn't been read yet.
  const slow = world();
  assert.equal(slow.mgr.notReady(slow.s), true);
});

test("a question about another folder is the user's", async () => {
  const { mgr, w, s } = world();
  w.screen = claude("/somewhere/else");
  await mgr.refreshPrompt(s);
  assert.deepEqual(w.keys, []);
  assert.equal(mgr.viewState(s), "blocked");
});

test("Pi's extension answers for its folder only, and once; a sub-agent there gets the same", async () => {
  const { default: ext, trustForChild } = await import("../ext/ade-pi-session.ts");
  const asked = () => {
    let on: any;
    ext({ on: (ev: string, f: any) => ev === "project_trust" && (on = f) });
    return on;
  };
  process.env.ADE_PI_TRUST = JSON.stringify({ path: repo, trusted: "yes" });
  const on = asked();
  assert.deepEqual(on({ cwd: repo }), { trusted: "yes" });
  assert.deepEqual(on({ cwd: home }), { trusted: "undecided" });
  assert.equal(process.env.ADE_PI_TRUST, undefined);
  assert.equal(asked(), undefined);
  assert.deepEqual(trustForChild(repo), [`ADE_PI_TRUST=${JSON.stringify({ path: repo, trusted: "yes" })}`]);
  assert.deepEqual(trustForChild(home), []);
});
