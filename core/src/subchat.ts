// A sub-agent's own chat, opened from the row that started it: its transcript read with the same
// projectors (Claude's sidechain mode, Codex's child mode), followed only while its sheet is open.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import { releaseOutputs, rowsShowing, syncSub, type ChatItem, type SubRef } from "./chat.ts";
import { ClaudeProjector } from "./claude.ts";
import { CodexProjector, codexRolloutPath } from "./codex.ts";
import { PiProjector } from "./pi.ts";
import { AgyProjector } from "./agy.ts";
import type { HarnessId } from "./providers.ts";
import { JsonlTail } from "./tail.ts";

/** What the sheet's header shows. `missing`: no transcript yet (a meta file can come first). */
export interface SubHeader extends SubRef {
  title: string;
  description?: string;
  model?: string;
  phase?: string;
  missing?: boolean;
}

/** Ids go into file names: nothing but word characters and dashes. */
const ID = /^[\w-]{1,80}$/;
/** The most of a packed (.zst) rollout read, and of what it unpacks to. */
const ZST_MAX = 32 << 20;
const ZST_OUT_MAX = 256 << 20;

export function parseSubRef(ref: string): { provider: HarnessId; id: string } | undefined {
  const m = /^(claude|codex|pi|agy):(.+)$/.exec(ref);
  return m && ID.test(m[2]) ? { provider: m[1] as HarnessId, id: m[2] } : undefined;
}

/** A Claude sub-agent's transcript: in <session>/subagents/ (nested ones too), in a workflow run's
 * folder (`dirs`, then any run's), or undefined when no file or meta file names it yet. */
export function claudeSubagentFile(sessionFile: string, agentId: string, dirs: string[] = []): string | undefined {
  if (!sessionFile || !ID.test(agentId)) return undefined;
  const root = join(sessionFile.replace(/\.jsonl$/, ""), "subagents");
  const name = `agent-${agentId}`;
  const has = (d: string) => existsSync(join(d, `${name}.jsonl`)) || existsSync(join(d, `${name}.meta.json`));
  for (const d of [root, ...dirs]) if (has(d)) return join(d, `${name}.jsonl`);
  try {
    for (const w of readdirSync(join(root, "workflows"))) {
      const d = join(root, "workflows", w);
      if (has(d)) return join(d, `${name}.jsonl`);
    }
  } catch {}
  return undefined;
}

/** A sub-agent's .meta.json (type, description, model, depth), small and read once. */
export function claudeSubagentMeta(jsonl: string): any {
  try {
    const p = jsonl.replace(/\.jsonl$/, ".meta.json");
    if (statSync(p).size > 1 << 20) return undefined;
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return undefined;
  }
}

/** Where its chat's lines come from, and what the parent's row already says of it. */
export interface SubSource {
  provider: HarnessId;
  /** The transcript now; `resolve` finds it again while it is missing. */
  path?: string;
  resolve?: () => string | undefined;
  header: SubHeader;
}

/** The lines of a rollout Codex packed, without one string of the whole. */
function zstLines(path: string): string[] {
  if (statSync(path).size > ZST_MAX) throw new Error("This sub-agent's transcript is too large to open here.");
  const buf = zstdDecompressSync(readFileSync(path), { maxOutputLength: ZST_OUT_MAX });
  const out: string[] = [];
  for (let at = 0; at < buf.length; ) {
    let nl = buf.indexOf(10, at);
    if (nl < 0) nl = buf.length;
    if (nl > at) out.push(buf.toString("utf8", at, nl));
    at = nl + 1;
  }
  return out;
}

export class SubChat {
  key: string;
  header: SubHeader;
  projector: ClaudeProjector | CodexProjector | PiProjector | AgyProjector;
  items = new Map<string, ChatItem>();
  order: string[] = [];
  pos = new Map<string, number>();
  /** The first item any client holds: changes before it wait for their page. */
  from = Infinity;
  /** Changed items, or `reset` when the chat changed past patching (lines after a missing file). */
  onChange?: (changed: ChatItem[], reset: boolean) => void;
  private tail?: JsonlTail;
  private src: SubSource;

  constructor(key: string, src: SubSource) {
    this.key = key;
    this.src = src;
    this.header = { ...src.header, missing: !src.path || !existsSync(src.path) };
    this.projector = src.provider === "claude" ? new ClaudeProjector({ sidechain: true }) : src.provider === "pi" ? new PiProjector() : src.provider === "agy" ? new AgyProjector({ child: true }) : new CodexProjector({ child: true });
  }

  /** Read what is there now; follow it on, unless it is a finished, packed one. */
  start(intervalMs = 1000) {
    const path = this.src.path;
    if (path?.endsWith(".zst")) {
      this.header.missing = false;
      this.lines(zstLines(path));
      return;
    }
    // A missing file is looked for again (by the tail, backing off) until it is written.
    const fallback = path ?? join("/nonexistent", this.key.replace(/[^\w-]/g, "_"));
    this.tail = new JsonlTail(fallback, (l) => this.lines(l), () => {
      const p = this.src.resolve?.();
      return p && !p.endsWith(".zst") ? p : fallback;
    });
    // Read whole first, so the sheet opens on its latest page rather than every row as it is read.
    this.tail.poll();
    this.tail.start(intervalMs);
  }

  close() {
    this.tail?.stop();
    this.tail = undefined;
    releaseOutputs(this.projector.full);
  }

  private lines(lines: string[]) {
    const wasMissing = this.header.missing;
    this.header.missing = false;
    const changed: ChatItem[] = [];
    let reset = !!wasMissing && !!this.onChange;
    for (const line of lines) {
      const upd = this.projector.push(line);
      if (upd.removes?.length) {
        for (const id of upd.removes) this.items.delete(id);
        this.order = this.order.filter((id) => this.items.has(id));
        this.pos = new Map(this.order.map((id, i) => [id, i]));
        reset = true;
      }
      for (const raw of upd.upserts) {
        const it = syncSub(raw);
        const prev = this.items.get(it.id);
        if (!prev) {
          this.pos.set(it.id, this.order.length);
          this.order.push(it.id);
        } else if (JSON.stringify(prev) === JSON.stringify(it)) continue;
        this.items.set(it.id, it);
        changed.push(it);
      }
    }
    if (!this.header.model && this.projector.usage?.model) this.header.model = this.projector.usage.model;
    if (reset) this.onChange?.([], true);
    else if (changed.length) this.onChange?.(changed.filter((it) => (this.pos.get(it.id) ?? 0) >= this.from), false);
  }

  list(from = 0, to = this.order.length): ChatItem[] {
    const out: ChatItem[] = [];
    for (let i = from; i < to; i++) {
      const it = this.items.get(this.order[i]);
      if (it) out.push(it);
    }
    return out;
  }

  /** The latest `limit` items, which that client then holds (another may from further back). */
  window(limit: number): { items: ChatItem[]; more: number } {
    const from = this.order.length - this.showing(this.order.length, Math.max(1, limit));
    this.from = Math.min(this.from, from);
    return { items: this.list(from), more: from };
  }

  /** How many rows before `to` make `want` as the chat shows them (see rowsShowing). */
  private showing(to: number, want: number): number {
    return rowsShowing((i) => this.items.get(this.order[i]), this.order.length, to, -1, want);
  }

  /** Up to `limit` items before `before` (or before the window). */
  page(before: string | undefined, limit: number): { items: ChatItem[]; more: number } {
    const held = before !== undefined ? this.pos.get(before) : undefined;
    if (before !== undefined && held === undefined) return { items: [], more: 0 };
    const to = held ?? Math.min(this.from, this.order.length);
    const from = to - this.showing(to, Math.max(1, limit));
    this.from = Math.min(this.from, from);
    return { items: this.list(from, to), more: from };
  }

  /** A row's whole output, as `chat.output` gives it. */
  output(item: string): { text: string; kept: boolean } {
    const full = this.projector.full.get(item);
    const row = this.items.get(item);
    return { text: full ?? (row?.kind === "tool" ? (row.result ?? "") : ""), kept: full !== undefined || !(row?.kind === "tool" && row.resultChars) };
  }
}

/** Where a Codex child thread's rollout is: live (.jsonl) or packed once finished (.jsonl.zst). */
export const codexChildPath = (thread: string) => (ID.test(thread) ? codexRolloutPath(thread, true) : undefined);
