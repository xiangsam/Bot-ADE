// Claude Code sub-agents: each Agent (Task) call writes its own transcript beside the session's,
// in <session>/subagents/agent-<id>.jsonl, with a .meta.json naming the call (toolUseId). This
// follows the running ones, so the parent's Agent row can say what its sub-agent is doing.
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { toolTitle } from "./chat.ts";

export interface SubagentProgress {
  /** Tool calls the sub-agent has made. */
  tools: number;
  /** What its latest tool call does ("Read main.ts"). */
  last?: string;
  /** It ended its turn: `summary` is its reply. */
  done?: boolean;
  summary?: string;
}

export interface Followed {
  path: string;
  offset: number;
  partial: string;
  decoder: StringDecoder;
  /** When its transcript last grew. */
  grewMs: number;
  progress: SubagentProgress;
}

export class ClaudeSubagents {
  private byCall = new Map<string, Followed>();
  /** Each meta file's call, read once. */
  private metaCall = new Map<string, string | null>();

  private transcript: () => string;

  /** `transcript` is the session's own .jsonl. */
  constructor(transcript: () => string) {
    this.transcript = transcript;
  }

  private dir(): string {
    const t = this.transcript();
    return t ? join(t.replace(/\.jsonl$/, ""), "subagents") : "";
  }

  /** The progress of the sub-agents behind `calls` (Agent tool ids) that changed since the last look.
   * `known`: the agent ids their results named (a teammate's meta file doesn't name its call). */
  scan(calls: Iterable<string>, known?: Map<string, string>): Map<string, SubagentProgress> {
    const out = new Map<string, SubagentProgress>();
    const want = new Set(calls);
    if (!want.size) return out;
    const dir = this.dir();
    if (!dir || !existsSync(dir)) return out;
    if ([...want].some((c) => !this.byCall.has(c))) this.match(dir, want);
    for (const [call, agent] of known ?? []) {
      const path = join(dir, `agent-${agent}.jsonl`);
      if (want.has(call) && !this.byCall.has(call) && /^[\w-]+$/.test(agent) && existsSync(path)) this.byCall.set(call, followed(path));
    }
    for (const call of want) {
      const f = this.byCall.get(call);
      if (f && readProgress(f)) out.set(call, { ...f.progress });
    }
    return out;
  }

  /** The sub-agent id behind `call`, once its meta file named the call. */
  agentOf(call: string): string | undefined {
    const p = this.byCall.get(call)?.path;
    return p?.match(/agent-([\w-]+)\.jsonl$/)?.[1];
  }

  /** How long the sub-agent behind `call` has written nothing (since it was first followed). */
  quietMs(call: string): number | undefined {
    const f = this.byCall.get(call);
    return f ? Date.now() - f.grewMs : undefined;
  }

  /** Pair the meta files not seen before with the calls they belong to. */
  private match(dir: string, want: Set<string>) {
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      if (!name.endsWith(".meta.json")) continue;
      let call = this.metaCall.get(name);
      if (call === undefined) {
        try {
          const id = JSON.parse(readFileSync(join(dir, name), "utf8")).toolUseId;
          call = typeof id === "string" ? id : null;
        } catch {
          continue; // Being written: try again next time.
        }
        this.metaCall.set(name, call);
      }
      // A call not wanted yet may be one whose row the transcript has not shown yet: kept for later.
      if (!call || this.byCall.has(call) || !want.has(call)) continue;
      this.byCall.set(call, followed(join(dir, name.replace(/\.meta\.json$/, ".jsonl"))));
    }
  }
}

/** A sub-agent transcript to follow from the start. */
export function followed(path: string): Followed {
  return { path, offset: 0, partial: "", decoder: new StringDecoder("utf8"), grewMs: Date.now(), progress: { tools: 0 } };
}

/** Read what the sub-agent wrote since the last look; true when its progress changed. */
export function readProgress(f: Followed): boolean {
  let size: number;
  try {
    size = statSync(f.path).size;
  } catch {
    return false;
  }
  if (size <= f.offset) return false;
  f.grewMs = Date.now();
  const fd = openSync(f.path, "r");
  let text: string;
  try {
    const buf = Buffer.alloc(Math.min(size - f.offset, 8 << 20));
    const n = readSync(fd, buf, 0, buf.length, f.offset);
    f.offset += n;
    text = f.partial + f.decoder.write(buf.subarray(0, n));
  } finally {
    closeSync(fd);
  }
  const lines = text.split("\n");
  f.partial = lines.pop() ?? "";
  const before = JSON.stringify(f.progress);
  for (const line of lines) {
    // The request logs are large and never replies: skipped before parsing.
    if (!line.includes('"assistant"') || line.slice(0, 40).includes("api-request")) continue;
    let o: any;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.type !== "assistant" || !Array.isArray(o.message?.content)) continue;
    const texts: string[] = [];
    for (const b of o.message.content) {
      if (b?.type === "text" && typeof b.text === "string") texts.push(b.text);
      if (b?.type !== "tool_use") continue;
      f.progress.tools++;
      f.progress.last = toolTitle(String(b.name ?? ""), b.input).title;
      f.progress.done = false;
      f.progress.summary = undefined;
    }
    if (o.message.stop_reason === "end_turn" && texts.length) {
      f.progress.done = true;
      f.progress.summary = texts.join("\n");
    }
  }
  return JSON.stringify(f.progress) !== before;
}
