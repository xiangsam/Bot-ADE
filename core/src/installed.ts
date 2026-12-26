// Which of the CLIs are installed, and their versions: found as the user's own shell finds
// them (a login shell, as agents are started), once a minute at most.
import { execFile } from "node:child_process";
import { defaultShell } from "./remote/platform.ts";

export type CliId = "claude" | "codex" | "pi" | "agy";
export interface CliInstall {
  id: CliId;
  path?: string;
  version?: string;
}
const CLIS: CliId[] = ["claude", "codex", "pi", "agy"];
let cached: { at: number; list: Promise<CliInstall[] | null> } | null = null;

/** The version in a `--version` line ("2.1.351 (Claude Code)", "codex-cli 0.174.0", "1.5.2"). */
export function parseVersion(line: string): string | undefined {
  return line.match(/\d+\.\d+(?:\.\d+)?/)?.[0];
}

const DONE = "ade-cli-check-done";

/** Lines of `id<TAB>path<TAB>version line` → one entry per CLI, absent ones without a path; or
 * null when the check didn't run to its end (a timeout, an rc file that never returns): unknown,
 * which must not read as "not installed". */
export function parseInstalled(out: string): CliInstall[] | null {
  if (!out.split("\n").some((l) => l.trim() === DONE)) return null;
  const found = new Map<string, CliInstall>();
  for (const line of out.split("\n")) {
    const [id, path, ver = ""] = line.split("\t");
    // A path, or what an alias or function stands for ("alias claude=…"): the login shell agents
    // start in finds those too.
    if (CLIS.includes(id as CliId) && path?.trim()) found.set(id, { id: id as CliId, path: path.trim(), version: parseVersion(ver) });
  }
  return CLIS.map((id) => found.get(id) ?? { id });
}

export function installedClis(fresh = false): Promise<CliInstall[] | null> {
  if (!fresh && cached && Date.now() - cached.at < 60_000) return cached.list;
  // The names are fixed above, never taken from input.
  const script = CLIS.map((c) => `p=$(command -v ${c} 2>/dev/null) && printf '%s\\t%s\\t%s\\n' ${c} "$p" "$(${c} --version 2>/dev/null </dev/null | head -1)"`).join("\n");
  const shell = defaultShell();
  const list = new Promise<CliInstall[] | null>((res) =>
    execFile(shell, ["-ilc", `${script}\nprintf '%s\\n' ${DONE}`], { timeout: 20_000 }, (_err, out) => res(parseInstalled(String(out ?? "")))),
  );
  cached = { at: Date.now(), list };
  // An unknown answer isn't kept: the next look tries again.
  void list.then((l) => {
    if (!l && cached?.list === list) cached = null;
  });
  return list;
}

let noDaemon: { at: number; has: Promise<boolean> } | null = null;
/** Whether this machine's Codex can run without the background server they share (0.172 on). An older one
 * refuses the flag, so it is asked, as the user's own shell finds it; again after ten minutes, or the
 * next time when the check didn't get to its end (a slow shell). */
export function codexHasNoDaemon(): Promise<boolean> {
  if (noDaemon && Date.now() - noDaemon.at < 600_000) return noDaemon.has;
  const has = new Promise<boolean>((res) =>
    execFile(defaultShell(), ["-ilc", `codex --help 2>/dev/null </dev/null\nprintf '%s\\n' ${DONE}`], { timeout: 8_000 }, (_err, out) => {
      const text = String(out ?? "");
      if (!text.includes(DONE) && noDaemon?.has === has) noDaemon = null;
      res(/--no-daemon\b/.test(text));
    }),
  );
  noDaemon = { at: Date.now(), has };
  return has;
}
