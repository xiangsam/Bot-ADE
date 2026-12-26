// Each CLI asks whether to trust a folder it hasn't seen before it loads that folder's own settings,
// hooks and extensions. The user wants no such question where Shepherd starts a CLI: a workspace, a
// worktree, a scratch folder, on any machine. So the folder it starts in is told to be trusted, for that
// launch and that folder only, without writing any CLI's settings:
//   Codex: a `-c projects=…` override. Antigravity: `trustedWorkspaces` in its settings layer.
//   Pi: Shepherd's extension answers (ext/ade-pi-session.ts, ADE_PI_TRUST). Not --approve: that holds for
//   every folder the process goes to later (/resume).
//   Claude Code has no such option: its question is answered on screen (`trustYes`), and Claude Code
//   keeps the answer as it does the user's own.
// A folder the user themselves told a CLI not to trust stays so.
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative } from "node:path";
import { agyUserSettings } from "./agy.ts";
import type { PromptCard } from "./prompt.ts";
import { git, repoOf } from "./worktrees.ts";

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

/** The repository checkout a folder is in, and its project's main one. */
async function places(path: string): Promise<{ top: string; repo: string } | undefined> {
  try {
    const top = real((await git(path, ["rev-parse", "--show-toplevel"])).replace(/\n$/, ""));
    return { top, repo: real((await repoOf(path)) ?? top) };
  } catch {
    return undefined;
  }
}

// ---- Pi ----

/** Pi's agent folder, as Pi reads the variable (empty: the default; "~" is the home folder). */
function piAgentDir(): string {
  const d = process.env.PI_CODING_AGENT_DIR;
  if (!d) return join(homedir(), ".pi", "agent");
  return d === "~" || d.startsWith("~/") ? join(homedir(), d.slice(1)) : d;
}
function piJson(name: string): Record<string, unknown> {
  try {
    const v = JSON.parse(readFileSync(join(piAgentDir(), name), "utf8").replace(/^\uFEFF/, ""));
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/** What Shepherd's extension answers Pi in `cwd`, as a variable for its start. Nothing where Pi has the
 * user's own answer; a "no" to the project holds in its worktrees too. */
export async function piTrustEnv(cwd: string): Promise<string[]> {
  const saved = piJson("trust.json");
  const path = real(cwd);
  const said = (from: string): boolean | undefined => {
    for (let p = from; ; p = dirname(p)) {
      if (typeof saved[p] === "boolean") return saved[p] as boolean;
      if (dirname(p) === p) return undefined;
    }
  };
  const say = (trusted: "yes" | "no") => [`ADE_PI_TRUST=${JSON.stringify({ path, trusted })}`];
  if (typeof saved[path] === "boolean") return [];
  if (Object.values(saved).includes(false)) {
    const at = await places(path);
    if (at && at.repo !== at.top && said(join(at.repo, relative(at.top, path))) === false) return say("no");
  }
  if (said(path) !== undefined || piJson("settings.json").defaultProjectTrust === "never") return [];
  return say("yes");
}

// ---- Codex ----

/** The folders Codex's config says not to trust. Read as Codex itself writes them; undefined when it may say
 * so in another way (an inline table, a dotted key, an escape) or can't be read: then nothing is told. */
function codexUntrusted(): Set<string> | undefined {
  const out = new Set<string>();
  let text = "";
  try {
    text = readFileSync(join(process.env.CODEX_HOME || join(homedir(), ".codex"), "config.toml"), "utf8");
  } catch (e: any) {
    return e?.code === "ENOENT" ? out : undefined;
  }
  let at: string | undefined;
  for (const line of text.split("\n")) {
    if (/^\s*\[/.test(line)) {
      const m = /^\s*\[\s*projects\s*\.\s*(?:("(?:\\.|[^"\\])*")|'([^']*)')\s*\]/.exec(line);
      try {
        at = m ? (m[1] ? JSON.parse(m[1]) : m[2]) : undefined;
      } catch {
        at = undefined;
      }
    } else if (at && /^\s*trust_level\s*=\s*["']untrusted["']\s*(#.*)?$/.test(line)) out.add(real(at));
    else if (/^\s*#/.test(line)) continue;
    // Said in another place or way than Codex's own, unless it is a plain "trusted".
    else if ([...line.matchAll(/trust_level["']?\s*=\s*(.{0,12})/g)].some((m) => !/^["']trusted["']/.test(m[1]!))) return undefined;
    // An escaped letter, where it may spell such a line.
    else if ((at || /trust|projects/.test(line)) && /(?:^|[^\\])(?:\\\\)*\\[uUx]/.test(line)) return undefined;
  }
  return out;
}

/** (By its real path: Codex takes no other. The whole table: a dotted key would break at the path's dots.) */
export async function codexTrustArgs(cwd: string): Promise<string[]> {
  const path = real(cwd);
  const no = codexUntrusted();
  if (!no) return [];
  if (no.size) {
    const at = await places(path);
    if ([path, at?.top, at?.repo].some((p) => p && no.has(p))) return [];
  }
  return ["-c", `projects={${JSON.stringify(path)}={trust_level="trusted"}}`];
}

// ---- Antigravity ----

/** (The user's own list goes along: this layer's takes its place.) */
export function agyTrust(cwd: string, user: any = agyUserSettings()): { trustedWorkspaces: string[] } {
  const said = (Array.isArray(user?.trustedWorkspaces) ? user.trustedWorkspaces : []).filter((p: unknown): p is string => typeof p === "string" && isAbsolute(p));
  return { trustedWorkspaces: [...new Set<string>([...said, cwd, real(cwd)])] };
}

// ---- on screen ----

const squash = (s: string) => s.replace(/\s+/g, "");

/** The option that trusts `cwd`, when `card` is Claude Code's question about that very folder, in its own
 * words. (Asked for only while Claude Code starts, see `trusted` in agents.ts: later, an agent could write
 * a question like it.) */
export function trustYes(card: PromptCard, cwd: string): PromptCard["options"][number] | undefined {
  if (!/quick safety check: is this a project|^\s*trust this folder\?/im.test(card.question)) return undefined;
  if (card.options.length !== 2 || !card.options.some((o) => /^no, exit$/i.test(o.label.trim()))) return undefined;
  const home = homedir();
  const names = [cwd, real(cwd)].flatMap((p) => [p, ...(p === home || p.startsWith(`${home}/`) ? [`~${p.slice(home.length)}`] : [])]).map(squash);
  // (A long path is cut into lines by the screen.)
  if (!card.question.split("\n").some((l) => names.includes(squash(l).replace(/^(Accessingworkspace:|Folderaccess)/, "")))) return undefined;
  return card.options.find((o) => /^yes, i trust this folder$/i.test(o.label.trim()));
}
