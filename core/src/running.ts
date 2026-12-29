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

/** The processes by their parent: made once for a look at every agent (a Linux machine can have thousands). */
export function family(list: readonly Proc[]): { pids: Set<number>; kids: Map<number, Proc[]> } {
  const kids = new Map<number, Proc[]>();
  for (const p of list) {
    const l = kids.get(p.ppid);
    if (l) l.push(p);
    else kids.set(p.ppid, [p]);
  }
  return { pids: new Set(list.map((p) => p.pid)), kids };
}

/** Those under `root`, at any depth, each after its parent; undefined when `root` itself isn't there. */
export function under(all: ReturnType<typeof family>, root: number): Proc[] | undefined {
  if (!all.pids.has(root)) return undefined;
  const out: Proc[] = [];
  const seen = new Set([root]);
  for (const next = [root]; next.length; )
    for (const p of all.kids.get(next.pop()!) ?? []) {
      if (seen.has(p.pid)) continue;
      seen.add(p.pid);
      out.push(p);
      next.push(p.pid);
    }
  return out;
}

/** Begun so close to one another, two commands can't be told apart (`ps` counts whole seconds). */
const TOGETHER_MS = 2_000;
/** Which of these processes are each command's own: one that began under the CLI after a command did is the
 * latest such command's, and so is all it starts, however much later. */
export function ownProcs(procs: readonly Proc[], commands: readonly { id: string; at: number }[]): Map<string, Proc[]> {
  const out = new Map<string, Proc[]>(commands.map((c) => [c.id, []]));
  const by = [...commands].sort((a, b) => a.at - b.at);
  const owner = new Map<number, string[]>();
  for (const p of procs) {
    let ids = owner.get(p.ppid);
    if (!ids) {
      const last = by.findLast((c) => c.at <= p.startMs + 1_500);
      ids = last ? by.filter((c) => c.at <= last.at && c.at > last.at - TOGETHER_MS).map((c) => c.id) : [];
    }
    if (!ids.length) continue;
    owner.set(p.pid, ids);
    for (const id of ids) out.get(id)!.push(p);
  }
  return out;
}
