// The models each CLI offers, read from the CLI itself, so New Agent and the composer can list
// them instead of asking for a typed name:
// - Claude Code: its aliases (Opus, Sonnet, Haiku; ANTHROPIC_DEFAULT_*_MODEL may point them
//   elsewhere, and Claude Code follows that) plus the user's own `modelPicker.options` in ~/.claude/settings.json; its default from "model".
// - Codex: `codex debug models` (the catalog as Codex resolves it, custom providers included),
//   the listed ones only; its default from config.toml's top-level `model` (read, never written).
// - Pi: `pi --list-models` (provider and model columns); its default from settings.json.
// - Antigravity: `agy models` (each model once, with its efforts); its default from settings.json.
// Each is read in the user's login shell, as agents start, at most once every five minutes; Claude
// Code's settings again as soon as they change (claudeChanged).
import { spawn } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { EFFORTS, validEffort } from "./providers.ts";
import { agyDir, agyModel, agyModelLabel } from "./agy.ts";

export interface ModelChoice {
  /** What the CLI is started with (`--model`, `-m`). */
  id: string;
  label: string;
  /** A heading the menu groups it under (Pi's provider, Codex's source). */
  group?: string;
  /** Codex: the reasoning efforts the model supports, and the one it uses when none is given. */
  efforts?: string[];
  defaultEffort?: string;
  /** Codex: the model offers the fast tier (its catalog's service_tiers has fast or priority). */
  fast?: boolean;
  /** Its context window in tokens, as the CLI's own list or settings give it. */
  window?: number;
  /** Claude Code: modelSettings.<model>.autoCompactWindow, where it compacts with this model. */
  compactAt?: number;
}
export interface ModelList {
  models: ModelChoice[];
  /** The model the CLI starts with when none is given, as its own config names it. */
  default?: string;
  /** Claude Code: CLAUDE_CODE_MAX_CONTEXT_TOKENS, the window it takes for a model it doesn't know. */
  maxContext?: number;
  /** Claude Code: its top-level autoCompactWindow, where it compacts (a model's own replaces it). */
  compactAt?: number;
  /** Claude Code: modelSettings' autoCompactWindow by model id (without "[1m]"), for a model not listed. */
  compactBy?: Record<string, number>;
  /** Claude Code: what its aliases run (ANTHROPIC_DEFAULT_OPUS_MODEL, …), by alias. */
  aliases?: Record<string, string>;
}
export type ModelsByCli = Partial<Record<"claude" | "codex" | "pi" | "agy", ModelList>>;

const readText = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return "";
  }
};
const readJson = (p: string): any => {
  try {
    return JSON.parse(readText(p));
  } catch {
    return null;
  }
};

/** A Claude Code model id as its transcript and modelSettings name it: without "[1m]", lowercase. */
export const bareModel = (id: string) => id.trim().replace(/\[1m\]$/i, "").toLowerCase();

/** Claude Code's window for a model id: 1M for one marked "[1m]", else none known. */
export const claudeWindow = (id: string | undefined) => (id && /\[1m\]$/i.test(id) ? 1_000_000 : undefined);

/** Claude Code's settings (and the environment it inherits) → its choices. */
export function claudeModels(settings: any, env: Record<string, string | undefined> = process.env): ModelList {
  const vars = { ...env, ...(settings?.env && typeof settings.env === "object" ? settings.env : {}) } as Record<string, unknown>;
  const str = (k: string) => (typeof vars[k] === "string" && (vars[k] as string).trim() ? (vars[k] as string).trim() : undefined);
  // Your own picker's models first (what you set up), then Claude Code's aliases.
  const aliasTo: Record<string, string> = {};
  for (const a of ["opus", "sonnet", "haiku"]) {
    const to = str(`ANTHROPIC_DEFAULT_${a.toUpperCase()}_MODEL`);
    if (to) aliasTo[a] = to;
  }
  const aliases: ModelChoice[] = ["opus", "sonnet", "haiku"].map((id) => {
    const w = claudeWindow(aliasTo[id]);
    return { id, label: id[0].toUpperCase() + id.slice(1), group: "Claude", ...(w ? { window: w } : {}) };
  });
  const models: ModelChoice[] = [];
  const seen = new Set(aliases.map((m) => m.id));
  for (const o of Array.isArray(settings?.modelPicker?.options) ? settings.modelPicker.options : []) {
    const id = typeof o?.model === "string" ? o.model.trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const w = claudeWindow(id);
    // "DeepSeek V4 Pro · DeepSeek · kr-magpie": the name, under its source (as Codex's catalog).
    const [name, ...rest] = (typeof o.label === "string" && o.label.trim() ? o.label.trim() : id).split(" · ");
    // Its source said from the outside in, as Codex names them: "kr-magpie › DeepSeek".
    models.push({ id, label: name!, group: rest.length ? rest.reverse().join(" › ") : "Your models", ...(w ? { window: w } : {}) });
  }
  const max = Number(str("CLAUDE_CODE_MAX_CONTEXT_TOKENS"));
  // Where it compacts: modelSettings.<model>.autoCompactWindow, else the top-level one ("auto": none).
  const tokens = (v: unknown) => (typeof v === "number" && v > 0 ? Math.round(v) : typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v) : undefined);
  const compactBy: Record<string, number> = {};
  if (settings?.modelSettings && typeof settings.modelSettings === "object")
    for (const [id, o] of Object.entries(settings.modelSettings as Record<string, any>)) {
      const t = tokens(o?.autoCompactWindow);
      if (t) compactBy[bareModel(id)] = t;
    }
  for (const m of [...models, ...aliases]) {
    const t = compactBy[bareModel(m.id)] ?? (aliasTo[m.id] ? compactBy[bareModel(aliasTo[m.id]!)] : undefined);
    if (t) m.compactAt = t;
  }
  const compactAt = tokens(settings?.autoCompactWindow);
  return {
    models: [...models, ...aliases],
    default: typeof settings?.model === "string" ? settings.model : undefined,
    ...(Number.isFinite(max) && max > 0 ? { maxContext: Math.round(max) } : {}),
    ...(Object.keys(aliasTo).length ? { aliases: aliasTo } : {}),
    ...(compactAt ? { compactAt } : {}),
    ...(Object.keys(compactBy).length ? { compactBy } : {}),
  };
}

/** `codex debug models` → the models it lists (hidden ones left out), in its order. */
export function codexModels(json: string, config: string): ModelList {
  let d: any;
  try {
    d = JSON.parse(json);
  } catch {
    d = null;
  }
  const list: any[] = Array.isArray(d) ? d : Array.isArray(d?.models) ? d.models : [];
  const models: ModelChoice[] = [];
  for (const m of list.slice().sort((a, b) => (a?.priority ?? 0) - (b?.priority ?? 0))) {
    if (typeof m?.slug !== "string" || m.visibility === "hide") continue;
    const name = typeof m.display_name === "string" && m.display_name.trim() ? m.display_name.trim() : m.slug;
    // "DeepSeek V4 Pro · DeepSeek · kr-magpie": the name, under its source.
    const [label, ...rest] = name.split(" · ");
    const choice: ModelChoice = { id: m.slug, label: label!, group: rest.length ? rest.join(" · ") : undefined };
    // Codex takes any effort unchecked, so only the ones the model lists are offered.
    const efforts = (Array.isArray(m.supported_reasoning_levels) ? m.supported_reasoning_levels : [])
      .map((l: any) => (typeof l === "string" ? l : l?.effort))
      .filter((e: unknown): e is string => typeof e === "string" && validEffort(e));
    if (efforts.length) choice.efforts = [...new Set(efforts)] as string[];
    if (typeof m.default_reasoning_level === "string" && validEffort(m.default_reasoning_level)) choice.defaultEffort = m.default_reasoning_level;
    // A tier the catalog doesn't list is dropped by Codex with a warning: offer fast only when listed.
    const tiers = (Array.isArray(m.service_tiers) ? m.service_tiers : []).map((t: any) => (typeof t === "string" ? t : (t?.id ?? t?.name ?? t?.tier)));
    if (tiers.some((t: unknown) => t === "fast" || t === "priority")) choice.fast = true;
    // The share of it Codex lets the conversation use (the rest is its own headroom).
    if (typeof m.context_window === "number" && m.context_window > 0)
      choice.window = Math.round(m.context_window * (typeof m.effective_context_window_percent === "number" ? m.effective_context_window_percent / 100 : 1));
    models.push(choice);
  }
  // Only the top level: a table's `model` (a profile's, a provider's) isn't the default.
  const top = config.split(/^\s*\[/m)[0] ?? "";
  const def = top.match(/^\s*model\s*=\s*"([^"]+)"/m)?.[1];
  return { models, default: def };
}

/** "1M", "200K", "128000" → tokens. */
export function tokensOf(s: string | undefined): number | undefined {
  const m = /^(\d+(?:\.\d+)?)([kKmM]?)$/.exec(s?.trim() ?? "");
  if (!m) return undefined;
  const n = Number(m[1]) * (/m/i.test(m[2]!) ? 1_000_000 : /k/i.test(m[2]!) ? 1_000 : 1);
  return n > 0 ? Math.round(n) : undefined;
}

/** `pi --list-models`'s table → "provider/model" ids, grouped by provider, with their context. */
export function piModels(table: string, settings: any): ModelList {
  const models: ModelChoice[] = [];
  let ctx = -1;
  for (const line of table.split("\n")) {
    const cols = line.trim().split(/\s+/);
    const [provider, model] = cols;
    if (provider === "provider") {
      ctx = cols.indexOf("context");
      continue;
    }
    if (!provider || !model) continue;
    const w = ctx > 1 ? tokensOf(cols[ctx]) : undefined;
    models.push({ id: `${provider}/${model}`, label: model, group: provider, ...(w ? { window: w } : {}) });
  }
  const def = settings?.defaultProvider && settings?.defaultModel ? `${settings.defaultProvider}/${settings.defaultModel}` : undefined;
  return { models, default: def };
}

const LEVEL_ORDER = ["none", "low", "medium", "high", "xhigh", "max"];
/** `agy models` ("gemini-4-carbon-low<TAB>Gemini Carbon (Low)") → each model once, with its efforts. The
 * settings name the default as the list labels it. */
export function agyModels(table: string, settings: any): ModelList {
  const by = new Map<string, ModelChoice>();
  const labelled = new Map<string, { model: string; effort?: string }>();
  for (const line of table.split("\n")) {
    const [id, label] = line.split("\t").map((x) => x.trim());
    if (!id || !label || !/^[A-Za-z0-9][\w.:/@-]*$/.test(id)) continue;
    const { model, effort } = agyModel(id);
    labelled.set(label, { model, effort });
    const m = by.get(model) ?? { id: model, label: agyModelLabel(label), group: /^gemini/.test(model) ? "Google" : /^claude/.test(model) ? "Anthropic" : /^gpt/.test(model) ? "OpenAI" : "Other" };
    if (effort) m.efforts = [...(m.efforts ?? []), effort].sort((a, b) => LEVEL_ORDER.indexOf(a) - LEVEL_ORDER.indexOf(b));
    by.set(model, m);
  }
  const def = typeof settings?.model === "string" ? (labelled.get(settings.model.trim()) ?? agyModel(settings.model.trim())) : undefined;
  const chosen = def && by.get(def.model);
  if (chosen && def.effort && chosen.efforts?.includes(def.effort)) chosen.defaultEffort = def.effort;
  return { models: [...by.values()], default: chosen?.id };
}

/** The efforts `model` has in Antigravity (its default when none is given); none for one without levels. */
export function agyEfforts(list: ModelList | undefined, model?: string): string[] {
  const m = list?.models.find((x) => x.id === (model?.trim() || list.default));
  return m ? (m.efforts ?? []) : EFFORTS.agy.map((e) => e.id);
}

const DONE = "ade-models-done";
/** Runs `cmd` in the login shell; its output, or "" when it fails or doesn't finish. In a process group
 * of its own: an interactive shell ignores SIGTERM, and what it started would hold the pipe open. */
function inShell(cmd: string): Promise<string> {
  const shell = process.env.SHELL || "/bin/zsh";
  return new Promise((res) => {
    const p = spawn(shell, ["-ilc", `${cmd} </dev/null 2>/dev/null\nprintf '\\n%s\\n' ${DONE}`], { detached: true, stdio: ["ignore", "pipe", "ignore"] });
    const parts: Buffer[] = [];
    let size = 0;
    const kill = () => {
      try {
        process.kill(-p.pid!, "SIGKILL");
      } catch {}
    };
    const timer = setTimeout(() => (kill(), p.stdout.destroy()), 30_000);
    p.stdout.on("data", (b: Buffer) => ((size += b.length) > 16 * 1024 * 1024 ? kill() : parts.push(b)));
    p.on("error", () => (clearTimeout(timer), res("")));
    p.on("close", () => {
      clearTimeout(timer);
      const s = Buffer.concat(parts).toString("utf8");
      const i = s.lastIndexOf(DONE);
      res(i < 0 ? "" : s.slice(0, i));
    });
  });
}

/** `slow`'s answer, or what `others` have without it once it has kept them waiting `ms`. */
export async function unheld<T>(others: Promise<unknown>, slow: Promise<T>, ms: number, instead: () => T | undefined): Promise<T | undefined> {
  await Promise.race([slow, others]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T | undefined>((r) => (timer = setTimeout(() => r(instead()), ms)));
  return Promise.race([slow, late]).finally(() => clearTimeout(timer));
}

let cached: { at: number; list: Promise<ModelsByCli> } | null = null;
let last: ModelsByCli | undefined;
let claudeRead: { path: string; stamp: string; list: ModelList } | undefined;
/** The list claudeChanged last told of. */
let told: ModelList | undefined;

/** Claude Code's list by its settings as they are now, read again only once the file has changed. */
function claudeList(): ModelList {
  const path = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "settings.json");
  let stamp = "";
  try {
    const st = statSync(path);
    stamp = `${st.ino}:${st.mtimeMs}:${st.size}`;
  } catch {
    // None there (or not to be read): Claude Code's own defaults.
  }
  const was = claudeRead?.path === path ? claudeRead : undefined;
  if (was?.stamp === stamp) return was.list;
  const settings = readJson(path);
  // Caught half written: as it was, and read again next time.
  if (stamp && !settings && was) return was.list;
  claudeRead = { path, stamp, list: claudeModels(settings) };
  return claudeRead.list;
}

/** Takes up Claude Code's settings as they are now (a model's window, where it compacts): the CLI
 * follows them while it runs. True when they are news since it last said so, whoever read them. */
export function claudeChanged(): boolean {
  // (Not read yet, or a test's own lists.)
  if (!last || !claudeRead) return false;
  last.claude = claudeList();
  if (last.claude === told) return false;
  told = last.claude;
  return true;
}

/** The lists last read, without reading again (undefined before the first read finishes). */
export const knownModels = () => last;
/** A Pi model named without its provider ("kr-magpie/claude/x", "deepseek-flash"), as Pi's list has
 * it ("magpie/kr-magpie/claude/x"). As given when it is listed so, or when none or several fit. */
export function wholePiModel(id: string): string {
  const all = last?.pi?.models ?? [];
  if (all.some((m) => m.id === id)) return id;
  const fit = all.filter((m) => m.id.endsWith(`/${id}`));
  return fit.length === 1 ? fit[0]!.id : id;
}
/** Tests: the lists as if just read. */
export const setKnownModels = (m: ModelsByCli | undefined) => {
  last = m;
  claudeRead = undefined;
};

/** The efforts Codex offers for `model` (its default model when none is given): the catalog's
 * levels for it, else the general list (with every level the catalog names, once it is read). */
export function codexEfforts(list: ModelList | undefined, model?: string): string[] {
  const id = model?.trim() || list?.default;
  const m = list?.models.find((x) => x.id === id);
  if (m?.efforts?.length) return m.efforts;
  const fallback = EFFORTS.codex.map((e) => e.id);
  return [...new Set([...fallback, ...(list?.models.flatMap((x) => x.efforts ?? []) ?? [])])];
}

export function listModels(fresh = false): Promise<ModelsByCli> {
  if (!fresh && cached && Date.now() - cached.at < 5 * 60_000) return cached.list;
  const home = homedir();
  const codexDir = process.env.CODEX_HOME || join(home, ".codex");
  const piDir = join(home, ".pi", "agent");
  // The commands are fixed here, never taken from input.
  const codex = inShell("command -v codex >/dev/null && codex debug models").then((out) => codexModels(out.trim(), readText(join(codexDir, "config.toml"))));
  const pi = inShell("command -v pi >/dev/null && pi --list-models").then((out) => piModels(out, readJson(join(piDir, "settings.json"))));
  // Asked over the network by agy: slow or offline, the others don't wait for it, and it is in the next answer.
  const agy = inShell("command -v agy >/dev/null && agy models").then((out) => {
    const now = agyModels(out, readJson(join(agyDir(), "settings.json")));
    // (Offline it says nothing: what it said before stays.)
    return !now.models.length && last?.agy?.models.length ? last.agy : now;
  });
  const list: Promise<ModelsByCli> = Promise.all([codex, pi, unheld(Promise.all([codex, pi]), agy, 3000, () => last?.agy)]).then(([codex, pi, agy]) => {
    const got = { claude: claudeList(), codex, pi, agy };
    // One that was slower than a newer one doesn't take its place.
    if (cached?.list === list) last = got;
    return got;
  });
  void Promise.all([list, agy]).then(([l, a]) => {
    if (l.agy === a || cached?.list !== list) return;
    last = { ...l, agy: a };
    cached = { at: cached.at, list: Promise.resolve(last) };
  });
  cached = { at: Date.now(), list };
  return list;
}
