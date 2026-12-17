// Which of the three CLIs are installed, and their versions: found as the user's own shell finds
// them (a login shell, as agents are started), once a minute at most.
import { execFile } from "node:child_process";

export type CliId = "claude" | "codex" | "pi";
export interface CliInstall {
  id: CliId;
  path?: string;
  version?: string;
}
const CLIS: CliId[] = ["claude", "codex", "pi"];
let cached: { at: number; list: Promise<CliInstall[]> } | null = null;

/** The version in a `--version` line ("2.1.351 (Claude Code)", "codex-cli 0.174.0", "1.5.2"). */
export function parseVersion(line: string): string | undefined {
  return line.match(/\d+\.\d+(?:\.\d+)?/)?.[0];
}

/** Lines of `id<TAB>path<TAB>version line` → one entry per CLI, absent ones without a path. */
export function parseInstalled(out: string): CliInstall[] {
  const found = new Map<string, CliInstall>();
  for (const line of out.split("\n")) {
    const [id, path, ver = ""] = line.split("\t");
    // A path, or what an alias or function stands for ("alias claude=…"): the login shell agents
    // start in finds those too.
    if (CLIS.includes(id as CliId) && path?.trim()) found.set(id, { id: id as CliId, path: path.trim(), version: parseVersion(ver) });
  }
  return CLIS.map((id) => found.get(id) ?? { id });
}

export function installedClis(fresh = false): Promise<CliInstall[]> {
  if (!fresh && cached && Date.now() - cached.at < 60_000) return cached.list;
  // The names are fixed above, never taken from input.
  const script = CLIS.map((c) => `p=$(command -v ${c} 2>/dev/null) && printf '%s\\t%s\\t%s\\n' ${c} "$p" "$(${c} --version 2>/dev/null </dev/null | head -1)"`).join("\n");
  const shell = process.env.SHELL || "/bin/zsh";
  const list = new Promise<CliInstall[]>((res) =>
    execFile(shell, ["-ilc", `${script}\ntrue`], { timeout: 20_000 }, (_err, out) => res(parseInstalled(String(out ?? "")))),
  );
  cached = { at: Date.now(), list };
  return list;
}
