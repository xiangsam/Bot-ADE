// What listens on this machine, for the browser pane: every TCP port a page could be at, whose
// program it is and the folder it runs in, so a project's own servers come first.
import { execFile } from "node:child_process";
import { readdirSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { connect } from "node:net";
import { basename, sep } from "node:path";
import { lsofPath } from "./remote/platform.ts";

export interface Listening {
  port: number;
  /** The program's short name ("node"), when it can be read. */
  command?: string;
  /** The folder it runs in. */
  cwd?: string;
  pid?: number;
  /** It is part of an installed Mac app. */
  app?: true;
}
export interface WebPort {
  port: number;
  command?: string;
  /** Its folder's name, for a server of another project. */
  folder?: string;
  /** It runs in the agent's own project. */
  project?: true;
}

const MAX = 40;
const loop = (host: string) => /^(\*|0\.0\.0\.0|\[?::\]?|127\.|\[?::1\]?|localhost)/.test(host);

const run = (cmd: string, args: string[]) =>
  new Promise<string>((done) => {
    // (lsof ends with 1 when a pid of the list has gone: what it printed still counts.)
    execFile(cmd, args, { timeout: 5_000, maxBuffer: 8 << 20 }, (_e, out) => done(String(out ?? "")));
  });

/** `lsof -F pcn`'s records. */
export function parseLsof(text: string): { pid: number; command: string; names: string[] }[] {
  const out: { pid: number; command: string; names: string[] }[] = [];
  for (const line of text.split("\n")) {
    const v = line.slice(1);
    const last = out.at(-1);
    if (line[0] === "p") out.push({ pid: Number(v), command: "", names: [] });
    else if (line[0] === "c" && last) last.command = v.replace(/\\x([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
    else if (line[0] === "n" && last) last.names.push(v);
  }
  return out;
}

/** Whether a program is an installed app's own (WeChat, or a helper inside one), by its path. Python on a Mac
 * is a `Python.app` too, and Xcode brings command line tools: those run what someone started. So does an app
 * still being made (Electron's in node_modules, Xcode's build folder). */
export const isAppProgram = (path: string) => /\.app\/Contents\/(?!Developer\/)/.test(path) && !/\/Python\.app\/Contents\/MacOS\/[^/]+$|\/(?:node_modules|DerivedData)\//i.test(path);

/** `ps -o pid=,comm=`: each program's whole path. */
export function parsePs(text: string): Map<number, string> {
  return new Map(text.split("\n").flatMap((line) => {
    const m = /^\s*(\d+)\s+(.+?)\s*$/.exec(line);
    return m ? [[Number(m[1]), m[2]!] as const] : [];
  }));
}

async function byLsof(): Promise<Listening[]> {
  const bin = lsofPath();
  if (!bin) return [];
  const procs = parseLsof(await run(bin, ["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcn"]));
  if (!procs.length) return [];
  const pids = procs.map((p) => p.pid).join(",");
  const [dirs, programs] = await Promise.all([run(bin, ["-a", "-d", "cwd", "-p", pids, "-F", "pcn"]), process.platform === "darwin" ? run("/bin/ps", ["-o", "pid=,comm=", "-p", pids]) : ""]);
  const cwds = new Map(parseLsof(dirs).map((p) => [p.pid, p.names[0]]));
  const paths = parsePs(programs);
  return procs.flatMap((p) =>
    p.names.flatMap((n) => {
      const at = n.lastIndexOf(":");
      const port = Number(n.slice(at + 1));
      return port && loop(n.slice(0, at)) ? [{ port, command: p.command, cwd: cwds.get(p.pid), pid: p.pid, ...(isAppProgram(paths.get(p.pid) ?? "") ? { app: true as const } : {}) }] : [];
    }),
  );
}

/** The listening sockets of /proc/net/tcp or tcp6: port and inode, those a loopback address reaches. */
export function parseProcNet(text: string): { port: number; inode: string }[] {
  return text.split("\n").slice(1).flatMap((line) => {
    const f = line.trim().split(/\s+/);
    if (f[3] !== "0A") return [];
    const [host, port] = f[1].split(":");
    const any = /^0+$/.test(host);
    // 127.x.x.x (little-endian words), ::1, and ::ffff:127.x.
    const lo = host.length === 8 ? host.endsWith("7F") : host === "00000000000000000000000001000000" || /^0{16}FFFF0000.{6}7F$/i.test(host);
    return any || lo ? [{ port: parseInt(port, 16), inode: f[9] }] : [];
  });
}

async function byProc(): Promise<Listening[]> {
  const socks = ["/proc/net/tcp", "/proc/net/tcp6"].flatMap((f) => {
    try {
      return parseProcNet(readFileSync(f, "utf8"));
    } catch {
      return [];
    }
  });
  const want = new Map(socks.map((s) => [`socket:[${s.inode}]`, s]));
  const owner = new Map<string, Listening>();
  let at = performance.now();
  for (const pid of readdirSync("/proc")) {
    if (owner.size === want.size) break;
    // (A busy server has thousands of processes, and every chat there waits for this thread.)
    if (performance.now() - at > 8) await new Promise<void>((r) => setImmediate(r)), (at = performance.now());
    if (!/^\d+$/.test(pid)) continue;
    try {
      for (const fd of readdirSync(`/proc/${pid}/fd`)) {
        let link = "";
        try {
          link = readlinkSync(`/proc/${pid}/fd/${fd}`);
        } catch {
          continue;
        }
        const s = want.get(link);
        if (!s || owner.has(link)) continue;
        let cwd: string | undefined;
        try {
          cwd = readlinkSync(`/proc/${pid}/cwd`);
        } catch {}
        owner.set(link, { port: s.port, command: readFileSync(`/proc/${pid}/comm`, "utf8").trim(), cwd, pid: Number(pid) });
      }
    } catch {} // someone else's process, or one that has just ended
  }
  return [...want].map(([k, s]) => owner.get(k) ?? { port: s.port });
}

let last: { at: number; list: Promise<Listening[]> } | null = null;
/** Every listening port, kept for a moment: a pane and its page ask at once. */
export function listening(now = Date.now()): Promise<Listening[]> {
  if (last && now - last.at < 1_500) return last.list;
  const list = process.platform === "linux" ? byProc().catch(() => []) : byLsof();
  last = { at: now, list };
  return list;
}

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

/** Ports by which programs know a service that is no web page: databases, queues, a debugger, a
 * local model. Never offered as a page, and never taken on this Mac for a machine's server: a
 * program here would send there what it means for the one here. */
const SERVICE = new Set([1234, 1433, 1521, 2375, 2376, 3306, 3389, 4317, 4318, 5432, 5433, 5672, 5900, 6379, 6380, 6443, 8200, 8500, 9042, 9092, 9200, 9222, 9229, 9300, 11211, 11434, 26379, 27017, 27018, 33060]);
export const isService = (port: number) => port < 1024 || SERVICE.has(port);

/** The ports worth offering to an agent in `cwd`: its project's servers, then others' (never the
 * system's own services, which run in no folder, nor this core's, nor what an installed app keeps open for
 * itself: WeChat's ports are no pages). */
export function webPorts(all: Listening[], cwd: string, own = process.pid): WebPort[] {
  const root = real(cwd);
  const seen = new Map<number, WebPort>();
  for (const l of all) {
    if (l.pid === own || SERVICE.has(l.port)) continue;
    const dir = l.cwd ? real(l.cwd) : undefined;
    // (A project at "/" would own everything.)
    const project = !!dir && root !== sep && (dir === root || dir.startsWith(root + sep));
    const published = /docker|orbstack|podman|vpnkit/i.test(l.command ?? "");
    if (!project && !published && (l.app || !dir || dir === sep || l.port < 1024)) continue;
    if (seen.get(l.port)?.project) continue;
    seen.set(l.port, { port: l.port, ...(l.command ? { command: l.command } : {}), ...(project ? { project: true as const } : dir && dir !== sep ? { folder: basename(dir) } : {}) });
  }
  return [...seen.values()].sort((a, b) => Number(!!b.project) - Number(!!a.project) || a.port - b.port).slice(0, MAX);
}

/** Whether something here answers at `port` of a loopback address (v4 or v6: Vite listens on ::1 alone). */
export async function answers(port: number, ms = 1_000): Promise<boolean> {
  const at = (host: string) =>
    new Promise<boolean>((done) => {
      const s = connect({ host, port });
      const end = (ok: boolean) => (s.destroy(), done(ok));
      s.setTimeout(ms, () => end(false));
      s.once("connect", () => end(true)).once("error", () => end(false));
    });
  return (await Promise.all([at("127.0.0.1"), at("::1")])).some(Boolean);
}
