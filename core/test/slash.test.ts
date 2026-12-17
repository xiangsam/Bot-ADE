import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { slashCommands } from "../src/slash.ts";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "ade-slash-"));
  const home = join(root, "home");
  const cwd = join(root, "proj");
  const put = (path: string, text: string) => {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, text);
  };
  put(join(home, ".claude", "skills", "tidy", "SKILL.md"), "---\nname: tidy\ndescription: Tidy the code\n---\nbody");
  put(join(home, ".claude", "commands", "ship-it.md"), "# Ship it now\nsteps");
  put(join(cwd, ".claude", "commands", "ship-it.md"), "---\ndescription: The project's own ship\n---\n");
  put(join(home, ".codex", "prompts", "triage.md"), "Triage the issue");
  const plug = join(home, ".claude", "plugins", "cache", "official", "design", "1.0");
  put(join(plug, "skills", "polish", "SKILL.md"), "---\nname: polish\ndescription: Polish the UI\n---\n");
  const plugAt = (name: string) => {
    const dir = join(home, ".claude", "plugins", "cache", "official", name, "1.0");
    put(join(dir, "commands", "go.md"), `# ${name} go`);
    return dir;
  };
  put(
    join(home, ".claude", "plugins", "installed_plugins.json"),
    JSON.stringify({
      version: 2,
      plugins: {
        "design@official": [{ scope: "user", installPath: plug }],
        "off@official": [{ scope: "user", installPath: plugAt("off") }],
        "elsewhere@official": [{ scope: "project", projectPath: "/some/other/repo", installPath: plugAt("elsewhere") }],
        // Recorded through the resolved path, as Claude may (tmpdir is a symlink on macOS).
        "here@official": [{ scope: "local", projectPath: realpathSync(join(cwd, "..")) + "/proj", installPath: plugAt("here") }],
      },
    }),
  );
  put(join(home, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: { "off@official": false, "here@official": false } }));
  put(join(cwd, ".claude", "settings.local.json"), JSON.stringify({ enabledPlugins: { "here@official": true } }));
  put(join(home, ".pi", "agent", "skills", "rex", "SKILL.md"), "---\nname: rex\ndescription: Drive Rex\n---\n");
  put(join(home, ".agents", "skills", "captions", "SKILL.md"), "---\nname: captions\ndescription: >\n  Add captions\n  to a video.\nlicense: MIT\n---\n");
  put(join(home, ".pi", "agent", "prompts", "standup.md"), "---\ndescription: Daily standup\n---\n");
  // An installed Pi release: its own command table is read (as text) instead of the list here.
  put(join(home, ".pi", "agent", "install", "current-version"), "9.9.9\n");
  put(
    join(home, ".pi", "agent", "install", "releases", "9.9.9", "node_modules", "@earendil-works", "pi-coding-agent", "dist", "core", "slash-commands.js"),
    'export const BUILTIN_SLASH_COMMANDS = [\n  { name: "tree", description: "Navigate the tree" },\n  { name: "warp", description: "A \\"new\\" command", argumentHint: "<x>" },\n  { name: "quit", description: `Quit ${APP_NAME}` },\n];',
  );
  return { home, cwd };
}

test("slash commands: skills, custom commands and prompts from disk, then the CLI's built-ins", () => {
  const { home, cwd } = fixture();
  const claude = slashCommands("claude", cwd, home);
  const byName = (list: typeof claude, n: string) => list.find((c) => c.name === n);
  assert.deepEqual(byName(claude, "tidy"), { name: "tidy", description: "Tidy the code", kind: "skill" });
  // The project's command overrides the user's one of the same name.
  assert.equal(byName(claude, "ship-it")?.description, "The project's own ship");
  assert.equal(claude.filter((c) => c.name === "ship-it").length, 1);
  assert.equal(byName(claude, "compact")?.kind, "builtin");
  assert.equal(byName(claude, "design:polish")?.description, "Polish the UI");
  // Disabled plugins and another project's installs are left out; the project can re-enable one.
  assert.equal(byName(claude, "off:go"), undefined);
  assert.equal(byName(claude, "elsewhere:go"), undefined);
  assert.equal(byName(claude, "here:go")?.description, "here go");
  assert.ok(claude.findIndex((c) => c.kind === "builtin") > claude.findIndex((c) => c.name === "tidy"));

  const codex = slashCommands("codex", cwd, home);
  assert.deepEqual(byName(codex, "prompts:triage"), { name: "prompts:triage", description: "Triage the issue", kind: "custom" });
  assert.ok(byName(codex, "new") && byName(codex, "review"));

  const pi = slashCommands("pi", cwd, home);
  assert.equal(byName(pi, "skill:rex")?.description, "Drive Rex");
  assert.equal(byName(pi, "standup")?.description, "Daily standup");
  assert.ok(byName(pi, "tree"));
  assert.deepEqual(byName(pi, "skill:captions"), { name: "skill:captions", description: "Add captions to a video.", kind: "skill" });

  assert.deepEqual(slashCommands("shell", cwd, home), []);
});

test("slash commands: the installed Pi's own list, and commands used before that no list has", () => {
  const { home, cwd } = fixture();
  const pi = slashCommands("pi", cwd, home);
  const byName = (n: string) => pi.find((c) => c.name === n);
  assert.equal(byName("warp")?.description, 'A "new" command');
  assert.equal(byName("quit")?.description, "Quit Pi");
  assert.equal(byName("settings"), undefined, "the installed release's list replaces the one here");
  const codex = slashCommands("codex", cwd, home, ["daybreak", "review"]);
  assert.deepEqual(codex.find((c) => c.name === "daybreak"), { name: "daybreak", description: "Used before", kind: "builtin" });
  // A listed command keeps its own description.
  assert.notEqual(codex.find((c) => c.name === "review")?.description, "Used before");
  assert.equal(codex.filter((c) => c.name === "review").length, 1);
});
