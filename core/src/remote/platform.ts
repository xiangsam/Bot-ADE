// What differs on a headless Linux machine: the shell to run, where lsof is, and how to read
// another process's command line (for the daemon's single-instance lock).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { userInfo } from "node:os";

/** $SHELL, then the account's shell, then bash, then sh: a systemd unit may have no $SHELL. */
export function defaultShell(): string {
  if (process.env.SHELL) return process.env.SHELL;
  try {
    const s = userInfo().shell;
    if (s && existsSync(s)) return s;
  } catch {}
  return existsSync("/bin/bash") ? "/bin/bash" : "/bin/sh";
}

/** The first lsof there is; null means "lsof can't run", which callers already handle. */
export function lsofPath(): string | null {
  return ["/usr/sbin/lsof", "/usr/bin/lsof", "/bin/lsof"].find((p) => existsSync(p)) ?? null;
}

/** Whether a pid is alive (EPERM: alive, but someone else's). */
export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** A process's command line, or "" when it can't be read. */
export function commandLine(pid: number): string {
  try {
    if (process.platform === "linux") return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" ").trim();
    return execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8", timeout: 3000 }).trim();
  } catch {
    return "";
  }
}
