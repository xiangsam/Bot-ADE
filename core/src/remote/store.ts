// The daemon's files under $ADE_HOME/remote: a 0700 directory of 0600 files, each written to a
// tmp file and renamed, and an O_EXCL lockfile around every read-modify-write that two
// processes (the daemon and `serve devices rm`) may do at once.
import { randomBytes } from "node:crypto";
import { chmodSync, closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { adeHome } from "../state.ts";
import { commandLine, pidAlive } from "./platform.ts";

/** $ADE_HOME/remote, created 0700. */
export function remoteDir(home = adeHome()): string {
  const dir = join(home, "remote");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  return dir;
}

export function readJson<T>(path: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return fallback;
  }
}

/** Whole or not at all: a reader never sees half a file. */
export function writeJson0600(path: string, value: unknown): void {
  const tmp = `${path}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  try {
    writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

const sleeper = new Int32Array(new SharedArrayBuffer(4));
const sleepSync = (ms: number) => Atomics.wait(sleeper, 0, 0, ms);

/** Runs `f` holding the lockfile. A lock older than `staleMs`, or whose pid is gone, is taken over. */
export function withLock<T>(lockPath: string, f: () => T, o: { staleMs?: number; waitMs?: number } = {}): T {
  const staleMs = o.staleMs ?? 10_000;
  const deadline = Date.now() + (o.waitMs ?? 5_000);
  const nonce = randomBytes(8).toString("hex");
  mkdirSync(dirname(lockPath), { recursive: true, mode: 0o700 });
  for (;;) {
    try {
      const fd = openSync(lockPath, "wx", 0o600);
      writeSync(fd, JSON.stringify({ pid: process.pid, ms: Date.now(), nonce }));
      closeSync(fd);
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    const held = readJson<{ pid?: number; ms?: number } | null>(lockPath, null);
    // An unreadable lock is one being written this instant: wait for it like a held one.
    if (held && (!pidAlive(Number(held.pid)) || Date.now() - Number(held.ms) > staleMs)) {
      rmSync(lockPath, { force: true });
      continue;
    }
    if (Date.now() > deadline) throw Object.assign(new Error(`${lockPath} is locked`), { kind: "busy" });
    sleepSync(10);
  }
  try {
    return f();
  } finally {
    // Only our own: a holder that took it over as stale keeps it.
    if (readJson<{ nonce?: string } | null>(lockPath, null)?.nonce === nonce) rmSync(lockPath, { force: true });
  }
}

/** The daemon's single-instance lock (I8). Throws "already running (pid N)" while another daemon
 * holds it; a lock whose pid is gone, or is some other program now, is stale and replaced. */
export function takeDaemonLock(path: string, now = Date.now()): () => void {
  for (let tries = 0; tries < 3; tries++) {
    try {
      const fd = openSync(path, "wx", 0o600);
      writeSync(fd, JSON.stringify({ pid: process.pid, startedMs: now }));
      closeSync(fd);
      return () => {
        if (readJson<{ pid?: number } | null>(path, null)?.pid === process.pid) rmSync(path, { force: true });
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    const pid = Number(readJson<{ pid?: number } | null>(path, null)?.pid);
    if (pidAlive(pid) && (pid === process.pid || isDaemonCommand(commandLine(pid)))) {
      throw Object.assign(new Error(`already running (pid ${pid})`), { kind: "running" });
    }
    rmSync(path, { force: true });
  }
  throw new Error(`couldn't take ${path}`);
}

export const isDaemonCommand = (cmd: string) => /ade-core|serve\.ts/.test(cmd);
