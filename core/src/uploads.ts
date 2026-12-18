// agents.putChunk: a file sent a chunk at a time (FINAL §7.7), so an attachment for an agent on
// another machine never needs one frame bigger than a megabyte. Chunks append to
// $ADE_HOME/files/<agent>/.part-<upload>; the last one renames it to the name putFile would pick.
import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { adeHome } from "./state.ts";

export const CHUNK_MAX = 1 << 20;
export const UPLOAD_MAX = 25 << 20;
export const OPEN_PER_AGENT = 4;
export const IDLE_MS = 10 * 60_000;

interface Part { agent: string; upload: string; next: number; bytes: number; lastMs: number; path: string }

const fail = (message: string, kind = "bad_request") => Object.assign(new Error(message), { kind });

/** The name putFile gives a file: safe characters, and -2, -3… when it's taken. */
export function safeName(dir: string, name: string): string {
  const safe = basename(String(name)).replace(/[^\w.@+-]+/g, "-").replace(/^[-.]+/, "").slice(-120) || "file";
  let path = join(dir, safe);
  for (let n = 2; existsSync(path); n++) path = join(dir, safe.replace(/(\.[^.]*)?$/, `-${n}$1`));
  return path;
}

export class Uploads {
  #parts = new Map<string, Part>();
  #home: () => string;
  #now: () => number;

  constructor(o: { home?: () => string; now?: () => number } = {}) {
    this.#home = o.home ?? adeHome;
    this.#now = o.now ?? Date.now;
  }

  /** `{ok:true}` for a chunk, `{path}` for the last one. `agent` must already be known to exist. */
  put(agent: string, p: { upload?: unknown; seq?: unknown; name?: unknown; data?: unknown; final?: unknown }): { ok: true } | { path: string } {
    this.sweep();
    if (!/^[\w-]{1,64}$/.test(agent)) throw fail("bad agent id");
    const upload = String(p.upload ?? "");
    if (!/^[0-9a-f]{16}$/.test(upload)) throw fail("upload must be 16 hex characters");
    const seq = Number(p.seq);
    if (!Number.isInteger(seq) || seq < 0) throw fail("seq must be a whole number");
    if (typeof p.data !== "string") throw fail("data must be base64");
    const data = Buffer.from(p.data, "base64");
    if (data.byteLength > CHUNK_MAX) throw fail("A chunk is at most 1 MiB.", "too_large");
    const key = `${agent}/${upload}`;
    const dir = join(this.#home(), "files", agent);
    let part = this.#parts.get(key);
    if (!part) {
      if (seq !== 0) throw fail("That upload isn't open here (the machine may have restarted): send it again.", "not_found");
      const open = [...this.#parts.values()].filter((x) => x.agent === agent).length;
      if (open >= OPEN_PER_AGENT) throw fail("Too many uploads at once for this agent.", "busy");
      mkdirSync(dir, { recursive: true });
      part = { agent, upload, next: 0, bytes: 0, lastMs: this.#now(), path: join(dir, `.part-${upload}`) };
      rmSync(part.path, { force: true });
      this.#parts.set(key, part);
    }
    if (seq !== part.next) throw fail(`Expected chunk ${part.next}, got ${seq}.`);
    if (part.bytes + data.byteLength > UPLOAD_MAX) {
      this.#drop(key);
      throw fail("A file is at most 25 MiB.", "too_large");
    }
    appendFileSync(part.path, data);
    part.bytes += data.byteLength;
    part.next++;
    part.lastMs = this.#now();
    if (!p.final) return { ok: true };
    this.#parts.delete(key);
    const path = safeName(dir, String(p.name ?? "file"));
    renameSync(part.path, path);
    return { path };
  }

  /** Parts nobody added to for ten minutes are deleted. */
  sweep(): void {
    const now = this.#now();
    for (const [key, part] of this.#parts) if (now - part.lastMs > IDLE_MS) this.#drop(key);
  }

  #drop(key: string): void {
    const part = this.#parts.get(key);
    this.#parts.delete(key);
    if (part) rmSync(part.path, { force: true });
  }

  get open(): number {
    return this.#parts.size;
  }
}
