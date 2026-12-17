// A project's scripts: one-press commands (test, lint, a dev server), each run in a herdr-core
// terminal of its own. Read from the project's config the way Paseo and T3 Code write it, else from
// package.json:
//   ade.json   "scripts": [{ "name", "command", "service"? }] or { name: command | { command, type? } }
//   paseo.json "scripts": { name: { command, type?: "service" } }
//   t3.json    "scripts": [{ name, command, previewUrl? }]   (a preview URL makes it a server)
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export interface ProjectScript {
  name: string;
  command: string;
  /** A server: it keeps running, gets $ADE_PORT, and shows its address. */
  service: boolean;
  source: "ade.json" | "paseo.json" | "t3.json" | "package.json";
}

const MAX = 30;
const SERVICE_NAME = /^(dev|start|serve|preview|watch)(:|$)/;

function readJson(file: string): any {
  try {
    if (!existsSync(file) || statSync(file).size > 256 << 10) return null;
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** One config's `scripts`, whichever of the shapes above it has. */
export function parseScripts(raw: unknown, source: ProjectScript["source"]): ProjectScript[] {
  const out: ProjectScript[] = [];
  const add = (name: unknown, command: unknown, service: boolean) => {
    if (typeof name !== "string" || !name.trim() || typeof command !== "string" || !command.trim()) return;
    if (out.some((s) => s.name === name.trim())) return;
    out.push({ name: name.trim(), command: command.trim(), service, source });
  };
  if (Array.isArray(raw)) {
    for (const s of raw) if (s && typeof s === "object") add(s.name, s.command, s.service === true || s.type === "service" || typeof s.previewUrl === "string");
  } else if (raw && typeof raw === "object") {
    for (const [name, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === "string") add(name, v, false);
      else if (v && typeof v === "object") add(name, (v as any).command, (v as any).type === "service" || (v as any).service === true);
    }
  }
  return out.slice(0, MAX);
}

/** package.json's scripts, run with the package manager its lockfile names. Lifecycle hooks
 * (pre…/post… of another script) are left out; dev/start/serve/preview/watch are servers. */
export function packageScripts(dir: string): ProjectScript[] {
  const pkg = readJson(join(dir, "package.json"));
  const scripts = pkg?.scripts;
  if (!scripts || typeof scripts !== "object") return [];
  const pm = existsSync(join(dir, "pnpm-lock.yaml"))
    ? "pnpm"
    : existsSync(join(dir, "yarn.lock"))
      ? "yarn"
      : existsSync(join(dir, "bun.lockb")) || existsSync(join(dir, "bun.lock"))
        ? "bun"
        : "npm";
  const names = Object.keys(scripts).filter((n) => typeof scripts[n] === "string");
  return names
    .filter((n) => !(/^(pre|post)./.test(n) && names.includes(n.replace(/^(pre|post)/, ""))))
    .filter((n) => /^(?!-)[\w:.@/-]+$/.test(n))
    .slice(0, MAX)
    .map((n) => ({ name: n, command: `${pm} run ${n}`, service: SERVICE_NAME.test(n), source: "package.json" as const }));
}

/** The scripts of the project at `dir`: the first config that has some, else package.json. */
export function readScripts(dir: string): ProjectScript[] {
  for (const source of ["ade.json", "paseo.json", "t3.json"] as const) {
    const list = parseScripts(readJson(join(dir, source))?.scripts, source);
    if (list.length) return list;
  }
  return packageScripts(dir);
}

/** The first local address a server printed ("Local: http://localhost:5173/"). */
export function serverUrl(screen: string): string | undefined {
  const m = screen.match(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):\d{2,5}[^\s"'<>)\]]*/);
  return m?.[0].replace(/^(https?:\/\/)(0\.0\.0\.0|\[::1?\])/, "$1localhost").replace(/[.,;:]+$/, "");
}
