// Claude Code Workflow runs. The Workflow call starts a run in the background; while it runs, only
// its folder says what happens (<S>/subagents/workflows/<runId>/journal.jsonl names each agent as
// it starts and ends, agent-<id>.jsonl is each agent's own transcript), and at the end the run's
// whole state is written once to <S>/workflows/<runId>.json. This follows the running ones.
import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { clip, type WorkflowAgent, type WorkflowRun } from "./chat.ts";
import { resultValue } from "./notifications.ts";
import { followed, readProgress, type Followed } from "./subagents.ts";

/** The `meta` a workflow script exports: its name, description and phases. Read, never run. */
export function parseWorkflowMeta(script: string): { name?: string; description?: string; phases: { title: string; detail?: string }[] } {
  const out: { name?: string; description?: string; phases: { title: string; detail?: string }[] } = { phases: [] };
  const m = /\bmeta\s*=\s*\{/.exec(script);
  if (!m) return out;
  const body = balanced(script, m.index + m[0].length - 1);
  const str = (src: string, key: string) => {
    const r = new RegExp(`\\b${key}\\s*:\\s*(['"\`])((?:\\\\.|(?!\\1)[^\\\\])*)\\1`).exec(src);
    return r ? unquote(r[2]) : undefined;
  };
  const p = /\bphases\s*:\s*\[/.exec(body);
  let rest = body;
  if (p) {
    const list = balanced(body, p.index + p[0].length - 1);
    rest = body.slice(0, p.index) + body.slice(p.index + p[0].length - 1 + list.length);
    const obj = /\{/g;
    let at = 0;
    while ((obj.lastIndex = at), obj.exec(list)) {
      const one = balanced(list, obj.lastIndex - 1);
      const title = str(one, "title");
      if (title) out.phases.push({ title, ...(str(one, "detail") ? { detail: str(one, "detail") } : {}) });
      at = obj.lastIndex - 1 + one.length;
    }
  }
  out.name = str(rest, "name");
  out.description = str(rest, "description");
  return out;
}

/** The bracketed text that opens at `from`, brackets inside strings left alone. */
function balanced(s: string, from: number): string {
  let depth = 0;
  let quote = "";
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === "'" || c === '"' || c === "`") quote = c;
    else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") {
      if (--depth === 0) return s.slice(from, i + 1);
    }
  }
  return s.slice(from);
}

const unquote = (s: string) => s.replace(/\\(.)/g, (_, c) => (c === "n" ? "\n" : c === "t" ? "\t" : c));

/** The script's name as its file names it (`<name>-wf_<id>.js`). */
export const nameFromScriptPath = (p: string) => p.split("/").pop()?.replace(/(-wf_[\w-]+)?\.[mc]?[jt]s$/, "");

/** Where a run's final file is: <S>/workflows/<runId>.json, beside <S>/subagents/workflows/<runId>/. */
export const runFilePath = (dir: string, runId: string) => join(dirname(dirname(dirname(dir))), "workflows", `${runId}.json`);

/** What a look at a run found: its card, and at the end its result. */
export interface WorkflowLook {
  workflow: WorkflowRun;
  /** The run's whole result (from its final file). */
  result?: string;
}

interface Run {
  journal: { offset: number; partial: string; decoder: StringDecoder };
  agents: Map<string, WorkflowAgent>;
  /** Running agents' own transcripts. */
  tails: Map<string, Followed>;
  grewMs: number;
}

/** The most of a run's final file read (its script alone can be tens of KB). */
const RUN_FILE_MAX = 32 << 20;
/** The most of the journal read in one look. */
const READ_MAX = 8 << 20;

export class ClaudeWorkflows {
  private runs = new Map<string, Run>();

  /** The workflow behind row `call`, if anything changed since the last look. A run whose final file
   * is there is read from it and forgotten; `running` false is a last look (the run ended). */
  look(call: string, wf: WorkflowRun, running: boolean): WorkflowLook | undefined {
    if (!wf.dir || !wf.runId) return undefined;
    const fin = this.final(wf);
    if (fin) {
      this.runs.delete(call);
      return fin;
    }
    let run = this.runs.get(call);
    if (!run) {
      run = { journal: { offset: 0, partial: "", decoder: new StringDecoder("utf8") }, agents: new Map(), tails: new Map(), grewMs: Date.now() };
      for (const a of wf.agents) run.agents.set(a.id, { ...a });
      this.runs.set(call, run);
    }
    let changed = this.readJournal(wf.dir, run);
    for (const a of run.agents.values()) {
      if (a.state !== "running") {
        run.tails.delete(a.id);
        continue;
      }
      let t = run.tails.get(a.id);
      if (!t) run.tails.set(a.id, (t = followed(join(wf.dir, `agent-${a.id}.jsonl`))));
      if (readProgress(t)) {
        run.grewMs = Date.now();
        a.tools = t.progress.tools;
        a.last = t.progress.last;
        changed = true;
      }
    }
    const next: WorkflowRun = { ...wf, agents: [...run.agents.values()].map((a) => ({ ...a })) };
    if (next.status === "starting" && (changed || run.agents.size)) next.status = "running";
    if (!running) {
      // It ended without its final file (the CLI quit, or it was stopped): what still runs won't finish.
      const end = wf.status === "completed" ? "done" : "error";
      for (const a of next.agents) if (a.state === "running") ((a.state = end), (a.last = undefined));
      this.runs.delete(call);
      return { workflow: next };
    }
    return changed || next.status !== wf.status ? { workflow: next } : undefined;
  }

  /** How long the run behind `call` has written nothing (since it was first followed). */
  quietMs(call: string): number | undefined {
    const r = this.runs.get(call);
    if (!r) return undefined;
    let grew = r.grewMs;
    for (const t of r.tails.values()) grew = Math.max(grew, t.grewMs);
    return Date.now() - grew;
  }

  forget(call: string) {
    this.runs.delete(call);
  }

  private final(wf: WorkflowRun): WorkflowLook | undefined {
    const path = runFilePath(wf.dir!, wf.runId!);
    let o: any;
    try {
      const size = statSync(path).size;
      if (!size || size > RUN_FILE_MAX) return undefined;
      o = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      return undefined; // Not written yet, or being written.
    }
    if (!o || typeof o !== "object") return undefined;
    const phases = Array.isArray(o.phases)
      ? o.phases.filter((p: any) => typeof p?.title === "string").map((p: any) => ({ title: p.title, ...(typeof p.detail === "string" ? { detail: p.detail } : {}) }))
      : wf.phases;
    const agents: WorkflowAgent[] = [];
    for (const p of Array.isArray(o.workflowProgress) ? o.workflowProgress : []) {
      if (p?.type !== "workflow_agent" || typeof p.agentId !== "string") continue;
      agents.push({
        id: p.agentId,
        label: String(p.label ?? p.agentId),
        phase: typeof p.phaseTitle === "string" ? p.phaseTitle : undefined,
        state: p.state === "done" ? "done" : "error",
        tools: typeof p.toolCalls === "number" ? p.toolCalls : undefined,
        tokens: typeof p.tokens === "number" ? p.tokens : undefined,
        durationMs: typeof p.durationMs === "number" ? p.durationMs : undefined,
      });
    }
    const status = ["completed", "failed", "killed"].includes(o.status) ? o.status : o.status === "running" ? undefined : "failed";
    if (!status) return undefined;
    const workflow: WorkflowRun = {
      ...wf,
      name: typeof o.workflowName === "string" ? o.workflowName : wf.name,
      summary: typeof o.summary === "string" ? clip(o.summary, 400) : wf.summary,
      status,
      phases: phases.length ? phases : wf.phases,
      agents: agents.length ? agents : wf.agents,
      durationMs: typeof o.durationMs === "number" ? o.durationMs : wf.durationMs,
      tokens: typeof o.totalTokens === "number" ? o.totalTokens : wf.tokens,
      toolCalls: typeof o.totalToolCalls === "number" ? o.totalToolCalls : wf.toolCalls,
      startMs: typeof o.startTime === "number" ? o.startTime : wf.startMs,
      final: true,
    };
    // A killed or failed run has `result: null` and maybe an `error`: say why it stopped, not nothing.
    const result = o.result == null ? undefined : resultValue(o.result) || undefined;
    const error = status !== "completed" && typeof o.error === "string" && o.error.trim() ? clip(o.error.trim(), 2000) : undefined;
    return { workflow, result: result ?? error };
  }

  /** The journal's lines since the last look; true when an agent started or ended. */
  private readJournal(dir: string, run: Run): boolean {
    const path = join(dir, "journal.jsonl");
    const j = run.journal;
    let size: number;
    try {
      size = statSync(path).size;
    } catch {
      return false;
    }
    if (size <= j.offset) return false;
    run.grewMs = Date.now();
    const fd = openSync(path, "r");
    let text: string;
    try {
      const buf = Buffer.alloc(Math.min(size - j.offset, READ_MAX));
      const n = readSync(fd, buf, 0, buf.length, j.offset);
      j.offset += n;
      text = j.partial + j.decoder.write(buf.subarray(0, n));
    } finally {
      closeSync(fd);
    }
    const lines = text.split("\n");
    j.partial = lines.pop() ?? "";
    let changed = false;
    for (const line of lines) {
      if (!line.includes('"agentId"')) continue;
      let o: any;
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      const id = o?.agentId;
      if (typeof id !== "string") continue;
      const a = run.agents.get(id);
      if (o.type === "started") {
        if (a) continue;
        run.agents.set(id, { id, label: String(o.label ?? id), phase: typeof o.phase === "string" ? o.phase : undefined, state: "running", tools: 0 });
        changed = true;
      } else if (o.type === "result" || /error|fail/.test(String(o.type))) {
        // A result can come with no start (a resumed run's cached agent).
        const next = a ?? { id, label: String(o.label ?? id), phase: typeof o.phase === "string" ? o.phase : undefined, state: "running" as const };
        next.state = o.type === "result" ? "done" : "error";
        next.last = undefined;
        run.agents.set(id, next);
        changed = true;
      }
    }
    return changed;
  }
}
