// Which processes run under an agent's CLI, and since when: how the core tells that a background command it
// was never told the end of has ended, or that one is a server. One `ps` for all agents, on macOS and Linux.
import { execFile } from "node:child_process";

export interface Proc {
  pid: number;
  ppid: number;
  startMs: number;
}

/** `ps`'s elapsed time, "[[dd-]hh:]mm:ss", in ms. */
export function elapsedMs(t: string): number {
  const m = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(t.trim());
  return m ? (((Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0)) * 60 + Number(m[3])) * 60 + Number(m[4])) * 1000 : NaN;
}

export function parsePs(out: string, now = Date.now()): Proc[] {
  return out.split("\n").flatMap((l) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s*$/.exec(l);
    const age = m ? elapsedMs(m[3]!) : NaN;
    return Number.isNaN(age) ? [] : [{ pid: Number(m![1]), ppid: Number(m![2]), startMs: now - age }];
  });
}

/** Every process now; null when that can't be told. */
export const processes = (): Promise<Proc[] | null> =>
  new Promise((done) =>
    execFile("ps", ["-axo", "pid=,ppid=,etime="], { timeout: 5_000, maxBuffer: 8 << 20 }, (e, out) => {
      const list = e ? [] : parsePs(String(out));
      done(list.length ? list : null);
    }),
  );

/** Those under `root`, at any depth; undefined when `root` itself isn't there. */
export function under(list: readonly Proc[], root: number): Proc[] | undefined {
  if (!list.some((p) => p.pid === root)) return undefined;
  const kids = new Map<number, Proc[]>();
  for (const p of list) kids.set(p.ppid, [...(kids.get(p.ppid) ?? []), p]);
  const out: Proc[] = [];
  const seen = new Set([root]);
  for (const next = [root]; next.length; )
    for (const p of kids.get(next.pop()!) ?? []) {
      if (seen.has(p.pid)) continue;
      seen.add(p.pid);
      out.push(p);
      next.push(p.pid);
    }
  return out;
}
