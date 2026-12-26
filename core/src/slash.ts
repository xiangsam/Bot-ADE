// The commands each CLI offers after "/", for the composer's suggestions. Built-ins as the
// installed CLIs listed them (Claude Code, Codex 0.174, Pi 1.5, Antigravity 1.6); skills, custom commands and
// prompts are read from disk (`slashCommands`), so they follow what the user has installed.
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { HarnessId, ProviderId } from "./providers.ts";

export interface SlashCommand {
  name: string;
  description: string;
  /** Where it comes from: the CLI itself, a skill, or a custom command or prompt. */
  kind: "builtin" | "skill" | "custom" | "recent";
}

const BUILTIN: Record<HarnessId, [string, string][]> = {
  claude: [
    ["add-dir", "Add a working directory"],
    ["advisor", "Let Claude consult a stronger model at key moments"],
    ["auto-mode-setup", "Teach auto mode about your environment"],
    ["autocompact", "Set how full the context gets before auto-summarizing"],
    ["background", "Send this session to the background and free the terminal"],
    ["branch", "Create a branch of the current conversation at this point"],
    ["btw", "Ask a side question without interrupting Claude"],
    ["bug", "Report a bug or share your session"],
    ["cd", "Move this session to a new working directory"],
    ["changelog", "View release notes"],
    ["clear", "Start a new session with empty context; loops carry over, and the old one stays in /resume"],
    ["color", "Set the prompt bar color for this session"],
    ["compact", "Free up context by summarizing the conversation so far"],
    ["config", "Open settings"],
    ["context", "Show what fills the context"],
    ["copy", "Copy the last response to clipboard (/copy 2 for the one before)"],
    ["diff", "Toggle the diff panel showing uncommitted changes"],
    ["effort", "Set the model's effort level"],
    ["exit", "Exit the CLI"],
    ["export", "Export this session to a file or clipboard"],
    ["fast", "Toggle fast mode (Opus 5.5)"],
    ["feedback", "Send feedback to Anthropic or report a bug"],
    ["focus", "Toggle focus view: just your prompt, summary, and response"],
    ["fork", "Copy this conversation into a new background session and keep working here"],
    ["goal", "Set a goal Claude checks before stopping"],
    ["help", "Show help and available commands"],
    ["hooks", "View hook configurations for tool events"],
    ["ide", "Manage IDE integrations and show status"],
    ["import", "Import config from another AI coding agent"],
    ["keybindings", "Open your keyboard shortcuts file"],
    ["list-agents", "List subagents, teammates, and other Claude sessions you can message"],
    ["login", "Sign in with your Anthropic account"],
    ["logout", "Sign out from your Anthropic account"],
    ["mcp", "Manage MCP servers"],
    ["memory", "Edit CLAUDE.md files and memory settings"],
    ["model", "Switch model (currently Opus 5.5)"],
    ["output-style", "List output styles or switch to one"],
    ["permissions", "Manage allow and deny tool permission rules"],
    ["plan", "Turn on plan mode or view the plan"],
    ["plugin", "Manage Claude Code plugins"],
    ["powerup", "Learn Claude Code features in short lessons"],
    ["recap", "Generate a one-line session recap now"],
    ["reload-plugins", "Activate pending plugin changes in the current session"],
    ["reload-skills", "Pick up skills added or changed on disk during this session"],
    ["rename", "Rename the current conversation"],
    ["resume", "Resume a previous session"],
    ["rewind", "Restore earlier code, conversation, or both"],
    ["scroll-speed", "Adjust mouse wheel scroll speed"],
    ["skill-doctor", "Show which loaded skills are unused and costing context"],
    ["skills", "List available skills"],
    ["status", "Show version, account, model, MCP servers, and setup warnings"],
    ["subtask", "Send a subagent off with your full context; its result comes back here"],
    ["tasks", "View and manage this session's background work"],
    ["theme", "Change the theme"],
    ["tui", "Set the terminal UI renderer (classic | fullscreen)"],
    ["usage", "Show session cost, plan usage, and activity stats"],
    ["workflows", "Browse running and completed workflows"],
    ["batch", "Plan a large change; background agents each open a PR"],
    ["code-review", "Review the current diff or a PR for bugs"],
    ["debug", "Turn on debug logging and investigate problems"],
    ["doctor", "Health-check your setup and fix issues: installation, unused extensions, duplicated or blo"],
    ["init", "Initialize a new CLAUDE.md file with codebase documentation"],
    ["insights", "Generate a report analyzing your Claude Code sessions"],
    ["loop", "Repeat a prompt or command on an interval (e.g. /loop 5m /foo)"],
    ["security-review", "Complete a security review of the pending changes on the current branch"],
    ["simplify", "Clean up the changed code without changing behavior"],
    ["statusline", "Set up the status line"],
  ],
  codex: [
    ["new", "start a new chat during a conversation"],
    ["exit", "exit Codex"],
    ["model", "choose what model and reasoning effort to use"],
    ["presets", "run or save reusable prompts and slash commands"],
    ["ide", "include current selection, open files, and other context from your IDE"],
    ["permissions", "choose what Codex is allowed to do"],
    ["keymap", "remap TUI shortcuts"],
    ["vim", "toggle Vim mode for the composer"],
    ["experimental", "toggle experimental features"],
    ["approve", "approve one retry of a recent auto-review denial"],
    ["memories", "configure memory use and generation"],
    ["skills", "use skills to improve how Codex performs specific tasks"],
    ["import", "import setup, this project, and recent chats from Claude Code"],
    ["hooks", "view and manage lifecycle hooks"],
    ["review", "review my current changes and find issues"],
    ["rename", "rename the current thread"],
    ["archive", "archive this session"],
    ["delete", "permanently delete this session"],
    ["resume", "resume a saved chat"],
    ["fork", "fork the current chat"],
    ["worktree", "start or continue a conversation in a new worktree"],
    ["app", "continue this session in the Desktop app"],
    ["init", "create an AGENTS.md file with instructions for Codex"],
    ["compact", "summarize conversation to prevent hitting the context limit"],
    ["config", "configure Codex preferences"],
    ["recap", "summarize the current conversation now"],
    ["plan", "switch to Plan mode"],
    ["voice", "start or stop voice; use /voice settings to choose a voice"],
    ["goal", "set or view the goal for a long-running task"],
    ["agents", "open the agent command center"],
    ["side", "start a side conversation"],
    ["copy", "copy the last response or part of it"],
    ["export", "export the conversation as markdown"],
    ["raw", "toggle raw scrollback mode for copy-friendly terminal selection"],
    ["tui", "choose the TUI mode for the next launch"],
    ["diff", "show git diff (including untracked files)"],
    ["mention", "mention a file"],
    ["status", "show current session configuration and token usage"],
    ["daemon", "Manage the local background server"],
    ["rc", "manage remote control for the local background server"],
    ["warnings", "view retained warnings and diagnostic details"],
    ["cd", "change the current working directory"],
    ["pwd", "show the current working directory"],
    ["title", "configure which items appear in the terminal title"],
    ["statusline", "configure which items appear in the status line"],
    ["theme", "choose a syntax highlighting theme"],
    ["pets", "choose or hide the terminal pet"],
    ["mcp", "list MCP tools; /mcp verbose or /mcp login <name> [--environment <id>]"],
    ["plugins", "browse plugins"],
    ["logout", "log out of Codex"],
    ["feedback", "send logs to maintainers or save a ZIP"],
    ["ps", "list background terminals"],
    ["stop", "stop all background terminals"],
    ["clear", "clear the terminal and start a new chat"],
    ["subagents", "switch between this session's subagents"],
  ],
  pi: [
    ["settings", "Open settings menu"],
    ["model", "<provider/model> \u2014 Select model (opens selector UI)"],
    ["tree", "Navigate session tree (switch branches)"],
    ["thinking", "<level> \u2014 Set thinking level"],
    ["scoped-models", "Enable/disable models for Ctrl+P cycling"],
    ["export", "Export session (HTML default, or specify path: .html/.jsonl)"],
    ["import", "Import a JSONL session, preserving its ID and working directory"],
    ["share", "Share session via a Radius artifact or a GitHub gist"],
    ["bug", "<description> \u2014 Report a bug to the Pi developers"],
    ["copy", "Copy last agent message to clipboard"],
    ["name", "Set session display name"],
    ["session", "Show session info and stats"],
    ["changelog", "Show changelog entries"],
    ["hotkeys", "Show all keyboard shortcuts"],
    ["fork", "Create a new fork from a previous user message"],
    ["clone", "Duplicate the current session at the current position"],
    ["trust", "Save project trust decision for future sessions"],
    ["login", "<provider> \u2014 Configure provider authentication"],
    ["logout", "Remove provider authentication"],
    ["new", "Start a new session"],
    ["compact", "Manually compact the session context"],
    ["resume", "Resume another session"],
    ["reload", "Reload keybindings, extensions, skills, prompts, themes, and context files"],
    ["quit", "Quit pi"],
  ],
  agy: [
    ["add-dir", "Add a folder to work in"],
    ["agents", "See and manage sub-agents"],
    ["artifact", "Open a plan or another document it made"],
    ["boost", "Think a task through with several agents"],
    ["browser", "Hand a task to the browser agent"],
    ["btw", "Ask a side question without interrupting"],
    ["changelog", "What's new in the CLI"],
    ["clear", "Start a new conversation"],
    ["compact", "Summarize the conversation to free up context"],
    ["config", "Open the settings"],
    ["context", "Show what fills the context"],
    ["copy", "Copy the last response"],
    ["credits", "Show the AI credits left"],
    ["diff", "View the changes"],
    ["effort", "Set the model's effort; also the default for new sessions"],
    ["exit", "Close the CLI"],
    ["feedback", "Send feedback"],
    ["fork", "Branch this conversation"],
    ["goal", "Keep going until a goal is met"],
    ["grill-me", "Be interviewed about a task before it starts"],
    ["help", "Show commands and shortcuts"],
    ["hooks", "View the active hooks"],
    ["keybindings", "Edit the keyboard shortcuts"],
    ["learn", "Keep a correction as a rule or skill"],
    ["logout", "Sign out"],
    ["mcp", "Manage MCP servers"],
    ["migrate-agent-settings", "Bring over settings from other coding agents"],
    ["model", "Choose the model; also the default for new sessions"],
    ["open", "Open a file in your editor"],
    ["permissions", "Manage tool permissions"],
    ["plan", "Plan a task for you to review first"],
    ["plugin", "Manage plugins"],
    ["projects", "Manage projects"],
    ["remote-control", "Turn Remote Control on or off"],
    ["rename", "Rename this conversation"],
    ["resume", "Go back to an earlier conversation"],
    ["rewind", "Go back to an earlier message"],
    ["schedule", "Run a task later, or again and again"],
    ["skills", "Browse the skills it has loaded"],
    ["statusline", "Set up the status line"],
    ["swarm", "Run a swarm of workers"],
    ["tasks", "See background commands and their output"],
    ["teamwork", "Start a team of agents on a long project"],
    ["theme", "Change the colours"],
    ["thinking", "Show or hide the model's thinking"],
    ["title", "Turn terminal title updates on or off"],
    ["usage", "Show how much of the plan is used"],
    ["voice", "Talk to it, or dictate"],
  ],
};

/** `description:` (or `name:`) from a Markdown file's front matter, else its first text line. */
function frontMatter(text: string): { name?: string; description?: string } {
  const out: { name?: string; description?: string } = {};
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (m) {
    const lines = m[1].split(/\r?\n/);
    lines.forEach((line, i) => {
      const kv = /^(name|description):\s*(.*)$/.exec(line);
      if (!kv) return;
      let value = kv[2].trim();
      // A block scalar (`>`, `|`, `>-`…): the indented lines under it, joined.
      if (/^[>|][-+]?$/.test(value)) {
        const block: string[] = [];
        for (let j = i + 1; j < lines.length && /^\s+\S/.test(lines[j]); j++) block.push(lines[j].trim());
        value = block.join(" ");
      }
      out[kv[1] as "name" | "description"] = value.replace(/^["']|["']$/g, "").trim();
    });
  }
  if (!out.description) {
    const body = m ? text.slice(m[0].length) : text;
    out.description = body.split(/\r?\n/).map((l) => l.replace(/^#+\s*/, "").trim()).find(Boolean);
  }
  return out;
}

function readText(path: string): string {
  try {
    return readFileSync(path, "utf8").slice(0, 4000);
  } catch {
    return "";
  }
}

/** Skills: `<dir>/<name>/SKILL.md`. */
function skills(dir: string, prefix = ""): SlashCommand[] {
  if (!existsSync(dir)) return [];
  const out: SlashCommand[] = [];
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    if (!d.isDirectory() && !d.isSymbolicLink()) continue;
    const text = readText(join(dir, d.name, "SKILL.md"));
    if (!text) continue;
    const fm = frontMatter(text);
    out.push({ name: prefix + (fm.name || d.name), description: fm.description ?? "", kind: "skill" });
  }
  return out;
}

/** Commands or prompts: `<dir>/<name>.md`. */
function markdown(dir: string, prefix = ""): SlashCommand[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .map((f) => ({ name: prefix + basename(f, ".md"), description: frontMatter(readText(join(dir, f))).description ?? "", kind: "custom" as const }));
}

/** Claude Code plugins (`~/.claude/plugins/installed_plugins.json`): their commands and skills,
 * as `plugin:name`. */
/** Plugins switched on or off in Claude's settings; project and local settings override the user's. */
function claudeEnabled(home: string, cwd: string): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const file of [join(home, ".claude", "settings.json"), join(cwd, ".claude", "settings.json"), join(cwd, ".claude", "settings.local.json")]) {
    try {
      Object.assign(out, JSON.parse(readFileSync(file, "utf8")).enabledPlugins ?? {});
    } catch {
      // A missing or unreadable settings file changes nothing.
    }
  }
  return out;
}

type PluginInstall = { installPath?: string; scope?: string; projectPath?: string };

function claudePlugins(home: string, cwd: string): SlashCommand[] {
  let installed: Record<string, PluginInstall[]> = {};
  try {
    installed = JSON.parse(readFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), "utf8")).plugins ?? {};
  } catch {
    return [];
  }
  const enabled = claudeEnabled(home, cwd);
  // Compare folders as the disk resolves them (/tmp is /private/tmp on macOS).
  const real = (p: string) => {
    try {
      return realpathSync(p);
    } catch {
      return p;
    }
  };
  const here = real(cwd);
  const out: SlashCommand[] = [];
  for (const [key, entries] of Object.entries(installed)) {
    if (enabled[key] === false) continue;
    // A project or local install only loads in its own folder.
    const entry = (entries ?? []).find((e) => !e.projectPath || e.scope === "user" || real(e.projectPath) === here);
    const dir = entry?.installPath;
    if (!dir) continue;
    const prefix = `${key.split("@")[0]}:`;
    out.push(...markdown(join(dir, "commands"), prefix), ...skills(join(dir, "skills"), prefix).map((c) => ({ ...c, kind: "custom" as const })));
  }
  return out;
}

/** Pi's built-in commands as the installed release lists them (its core/slash-commands.js, read
 * as text, never run), so a Pi update brings its new commands; null when it isn't found. */
export function piBuiltins(home: string): [string, string][] | null {
  try {
    const agent = join(home, ".pi", "agent");
    const version = readFileSync(join(agent, "install", "current-version"), "utf8").trim();
    if (!/^[\w.+-]+$/.test(version)) return null;
    const src = readFileSync(join(agent, "install", "releases", version, "node_modules", "@earendil-works", "pi-coding-agent", "dist", "core", "slash-commands.js"), "utf8");
    const out: [string, string][] = [];
    for (const m of src.matchAll(/\{\s*name:\s*"([\w:.-]+)",\s*description:\s*(?:"((?:[^"\\]|\\.)*)"|`([^`]*)`)/g)) {
      const description = (m[2] ?? m[3] ?? "").replace(/\$\{APP_NAME\}/g, "Pi").replace(/\\(.)/g, "$1");
      out.push([m[1], description]);
    }
    return out.length ? out : null;
  } catch {
    return null;
  }
}

/** Pi's commands as ADE's extension listed them when its session started (`piCommandsFile`):
 * extension commands, and prompts and skills from wherever Pi found them. ADE's own are left out. */
export function piLoaded(file: string): SlashCommand[] {
  try {
    const list = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(list)) return [];
    return list
      .filter((c) => typeof c?.name === "string" && /^[\w:.-]{1,64}$/.test(c.name) && !c.name.startsWith("ade-"))
      .map((c) => ({ name: c.name, description: typeof c.description === "string" ? c.description : "", kind: c.source === "skill" ? ("skill" as const) : ("custom" as const) }));
  } catch {
    return [];
  }
}

/** What "/" offers in `provider` started in `cwd`: project entries first, then the user's, then
 * the CLI's own; a name is listed once (the first wins, as the CLIs let a project override).
 * `piFile`: what a running Pi said it loaded (see `piLoaded`). */
export function slashCommands(provider: ProviderId, cwd: string, home = homedir(), used: string[] = [], piFile?: string): SlashCommand[] {
  if (provider === "shell") return [];
  const found: SlashCommand[] = [];
  if (provider === "claude") {
    found.push(...markdown(join(cwd, ".claude", "commands")), ...skills(join(cwd, ".claude", "skills")));
    found.push(...markdown(join(home, ".claude", "commands")), ...skills(join(home, ".claude", "skills")));
    found.push(...claudePlugins(home, cwd));
  } else if (provider === "codex") {
    found.push(...markdown(join(home, ".codex", "prompts"), "prompts:"));
  } else if (provider === "pi") {
    found.push(...markdown(join(cwd, ".pi", "prompts")), ...skills(join(cwd, ".pi", "skills"), "skill:"), ...skills(join(cwd, ".agents", "skills"), "skill:"));
    found.push(...markdown(join(home, ".pi", "agent", "prompts")), ...skills(join(home, ".pi", "agent", "skills"), "skill:"));
    // Pi also loads the shared skills folder other agents use.
    found.push(...skills(join(home, ".agents", "skills"), "skill:"));
    if (piFile) found.push(...piLoaded(piFile));
  } else if (provider === "agy") {
    const own = join(home, ".gemini");
    for (const d of [".agents", ".agent"]) found.push(...skills(join(cwd, d, "skills")));
    for (const d of ["antigravity-cli/skills", "config/skills", "skills"]) found.push(...skills(join(own, d)));
  }
  const builtin = (provider === "pi" && piBuiltins(home)) || BUILTIN[provider];
  // Commands sent before that no list has (a CLI newer than the lists here): kept as they were used.
  const all = [
    ...found,
    ...builtin.map(([name, description]) => ({ name, description, kind: "builtin" as const })),
    // ADE doesn't know what they do: no description, tagged Recent.
    ...used.map((name) => ({ name, description: "", kind: "recent" as const })),
  ];
  const seen = new Set<string>();
  return all.filter((c) => !seen.has(c.name) && !!seen.add(c.name));
}

/** Whether `name` (no slash) is one of Codex's own commands. */
export const codexBuiltin = (name: string): boolean => BUILTIN.codex.some(([n]) => n === name);
