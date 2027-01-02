// Translation in the chats (Settings ▸ Translation; the core's translate.ts does it). A translation
// takes the text's place and one press brings the original back. A message sent in another language
// keeps the user's own words in its bubble, with what was sent a press away.
import { signal, untracked } from "nsh";
import { core } from "./lib/core";
import { language, tr } from "./lib/i18n";
import { isBoardItem } from "./lib/swarms";
import { bindSent, sentBody, type Said, type Sent } from "./lib/sent";
import { chatHeld, chatOf, earlierCount, isRemote, agentById, laterCount, NEW_DRAFT, openSettings, pendingSendsOf, queuedOf, setSetting, settings, toast } from "./store";

export type TranslateEngine = "openrouter" | "server" | "claude";
export interface TranslateSettings {
  engine?: TranslateEngine;
  models?: Partial<Record<TranslateEngine, string>>;
  url?: string;
  /** The language replies and thoughts are read in; unset follows the app's. */
  read?: string;
  /** The language messages are sent in; unset is English. */
  write?: string;
  /** Finished replies are translated by themselves, those from this time (ms) on. */
  autoRead?: number;
  /** The sessions whose messages are translated before they go (turned on in each one's composer),
   * the latest last. */
  sessions?: string[];
}
/** As the core is asked for them, and as they name themselves. */
export const LANGUAGES: { id: string; label: string }[] = [
  { id: "English", label: "English" },
  { id: "Simplified Chinese", label: "简体中文" },
  { id: "Traditional Chinese", label: "繁體中文" },
  { id: "Japanese", label: "日本語" },
  { id: "Korean", label: "한국어" },
  { id: "Spanish", label: "Español" },
  { id: "French", label: "Français" },
  { id: "German", label: "Deutsch" },
  { id: "Portuguese", label: "Português" },
  { id: "Russian", label: "Русский" },
];
export const languageLabel = (id: string) => LANGUAGES.find((l) => l.id === id)?.label ?? id;

const conf = (): TranslateSettings => settings().translate ?? {};
export const translateSettings = conf;
export const setTranslate = (p: Partial<TranslateSettings>) => setSetting("translate", { ...untracked(conf), ...p });
export const readLanguage = () => conf().read ?? (language() === "zh" ? "Simplified Chinese" : "English");
export const writeLanguage = () => conf().write ?? "English";
export const engineSet = () => !!conf().engine;

/** New Agent's own choice, until what it starts has it. */
const newSends = signal(false);
const SESSIONS_MAX = 500;
/** Whether this session's messages are translated before they go: each has its own switch, off at first. */
export const sendsTranslated = (id: string): boolean => (id === NEW_DRAFT ? newSends() : !!conf().sessions?.includes(id));
export function setSendsTranslated(id: string, on: boolean) {
  if (id === NEW_DRAFT) return void newSends.set(on);
  const rest = (untracked(conf).sessions ?? []).filter((x) => x !== id);
  setTranslate({ sessions: on ? [...rest, id].slice(-SESSIONS_MAX) : rest });
}

// ---- the key and what sent messages said ---------------------------------------------------------

interface State { keys: { openrouter: boolean; server: boolean }; sent: Sent[] }
export const translateKeys = signal<State["keys"]>({ openrouter: false, server: false });
/** The keys as the core last said, and how often anything was changed here since the app started. */
let keysHeld: State["keys"] = { openrouter: false, server: false };
let changes = 0;
const sentSig = signal<Record<string, readonly Sent[]>>({});
const take = (s: State | null | undefined) => {
  if (!s) return;
  translateKeys.set((keysHeld = s.keys));
  const by: Record<string, Sent[]> = {};
  for (const x of s.sent) (by[x.agent] ??= []).push(x);
  sentSig.set(by);
};
export function loadTranslate(): Promise<void> {
  const n = changes;
  // (Changed here while it was on its way: older than what shows, so asked again.)
  return core.call<State>("translate.state").then((s) => (n === changes ? take(s) : loadTranslate()), () => {});
}
/** Shown as saved (or gone) at once; as it was, with why, when the core couldn't. */
export function setTranslateKey(engine: "openrouter" | "server", key: string) {
  const n = ++changes;
  translateKeys.set({ ...untracked(translateKeys), [engine]: !!key.trim() });
  return core.call<State>("translate.setKey", { engine, key }).then(
    (s) => {
      keysHeld = s.keys;
      if (n === changes) translateKeys.set(s.keys);
    },
    (e) => {
      if (n === changes) translateKeys.set(keysHeld);
      toast(errorText(e), "error");
    },
  );
}

const NONE: ReadonlyMap<string, Sent> = new Map();
/** An agent's messages from the user: its rows, those being sent and those that wait. */
const saidOf = (agent: string): Said[] => [
  ...chatOf(agent).flatMap((it) => (it.kind === "user" && !isBoardItem(it) ? [{ id: it.id, text: it.text, ms: Date.parse(it.ts ?? ""), images: !!it.images || !!it.imagePaths?.length }] : [])),
  ...pendingSendsOf(agent).map((p) => ({ id: p.key, text: p.text, ms: p.ms, images: p.paths.length > 0 })),
  ...queuedOf(agent).map((q) => ({ id: q.key, text: q.text, ms: q.ms, images: q.images.length > 0 })),
];
/** Another machine's clock may be off. */
const slackOf = (agent: string) => (isRemote(untracked(() => agentById(agent))) ? 90_000 : 3000);
const bound = new Map<string, { from: unknown[]; map: ReadonlyMap<string, Sent> }>();
/** An agent's translated messages, by the id of the chat row, the queued row or the bubble on its way. */
function originals(agent: string): ReadonlyMap<string, Sent> {
  const sent = sentSig()[agent];
  if (!sent?.length) return NONE;
  const from = [sent, chatOf(agent), queuedOf(agent), pendingSendsOf(agent), earlierCount(agent) > 0];
  const had = bound.get(agent);
  if (had && had.from.every((x, i) => x === from[i])) return had.map;
  const items = chatOf(agent);
  const map = bindSent(
    sent,
    saidOf(agent),
    slackOf(agent),
    earlierCount(agent) > 0 ? Date.parse(items.find((it) => it.ts)?.ts ?? "") || 0 : 0,
  );
  bound.set(agent, { from, map });
  return map;
}
/** The user's words behind a message that was sent translated, by its row's id. `text`: for a new
 * agent's first message, which has no row yet ("first:…"). */
export function originalOf(agent: string | undefined, id: string, text = ""): Sent | undefined {
  if (!agent) return undefined;
  const x = id.startsWith("first:") ? sentSig()[agent]?.find((s) => sentBody(s.text) === sentBody(text)) : originals(agent).get(id);
  return x?.original ? x : undefined;
}
/** Those sent as typed a moment ago: kept with a translated one of the same words that soon follows, which could
 * otherwise be taken for them. */
let typedLately: { agent: string; at: number; text: string }[] = [];
const LATELY_MS = 120_000;
/** A message goes out: `original` when it goes translated. Earlier sends of the same words that no
 * row shows never got there, so they aren't taken for this one's. */
export function noteSent(agent: string, text: string, original?: string, to = "", at = Date.now()) {
  const held = untracked(sentSig)[agent] ?? [];
  const words = sentBody(text);
  const shown = new Set(untracked(() => originals(agent)).values());
  const since = untracked(() => (earlierCount(agent) > 0 ? Date.parse(chatOf(agent).find((it) => it.ts)?.ts ?? "") || 0 : 0));
  // (Only the whole chat to its end can say that one never got there.)
  const whole = untracked(() => chatHeld(agent) && laterCount(agent) === 0);
  const same = held.filter((x) => sentBody(x.text) === words);
  // One that failed gives way to this, which goes in its place and with its time (see sendMessage).
  const failed = untracked(() => pendingSendsOf(agent).filter((p) => p.failed && sentBody(p.text) === words));
  const before = new Set(failed.map((p) => untracked(() => originals(agent)).get(p.key)));
  const lost = same.filter((x) => before.has(x) || (whole && !shown.has(x) && x.at >= since));
  if (failed.length) at = Math.min(at, ...failed.map((p) => p.ms));
  // One sent as typed is noted too where it could be taken for a translated one.
  typedLately = typedLately.filter((x) => at - x.at < LATELY_MS);
  if (original === undefined && ((!same.length && !untracked(() => sendsTranslated(agent))) || /^\s*[/!]/.test(text))) return void typedLately.push({ agent, at, text });
  changes++;
  const one = { agent, at, text, original: original ?? "", to };
  // (Only those that got there: one that failed, or was taken out of the queue, has no message to be told from.)
  const typed = typedLately.filter((x) => x.agent === agent && sentBody(x.text) === words && !failed.some((p) => Math.abs(p.ms - x.at) < 2000)).map((x) => ({ ...x, original: "", to: "" }));
  const there = whole && typed.length ? new Set(untracked(() => bindSent(typed, saidOf(agent).filter((m) => !failed.some((p) => p.key === m.id)), slackOf(agent))).values()) : undefined;
  const plain = there ? typed.filter((x) => there.has(x)) : typed;
  typedLately = typedLately.filter((x) => !(x.agent === agent && sentBody(x.text) === words));
  sentSig.update((m) => ({ ...m, [agent]: [...held.filter((x) => !lost.includes(x)), ...plain, one] }));
  for (const x of plain) void core.call("translate.sent", x).catch(() => {});
  void core.call("translate.sent", { ...one, drop: lost.map((x) => x.at) }).catch(() => {});
}

// ---- reading -------------------------------------------------------------------------------------

type Shown = { source: string; to: string; text?: string; same?: true; busy?: number; original?: true };
/** By chat and item ("agent:item"). */
const shown = signal<Record<string, Shown>>({});
const current = (key: string, source: string): Shown | undefined => {
  const s = shown()[key];
  return s && s.source === source && s.to === readLanguage() ? s : undefined;
};
/** What an item shows: its translation once there is one and it isn't turned back. */
export function shownText(key: string, source: string): string {
  const s = current(key, source);
  return s?.text !== undefined && !s.original ? s.text : source;
}
type Parts = readonly { key: string; text: string }[];
/** "partial": some of its messages are translated, others aren't (one failed, or came later). */
export type TranslationState = "none" | "busy" | "partial" | "translated" | "original";
/** A reply of several messages, or one item: busy while any is on its way. */
export function translationOf(parts: Parts): TranslationState {
  const all = parts.filter((p) => p.text.trim()).map((p) => current(p.key, p.text));
  if (all.some((s) => s?.busy)) return "busy";
  const had = all.filter((s) => s?.text !== undefined);
  if (!had.length) return "none";
  if (had.every((s) => s!.original)) return "original";
  return all.every((s) => s?.text !== undefined || s?.same) ? "translated" : "partial";
}
const put = (key: string, s: Shown | undefined) =>
  shown.update((m) => {
    const { [key]: _, ...rest } = m;
    return s ? { ...rest, [key]: s } : rest;
  });
let asked = 0;

/** An error of the engine's in the user's language: said as a whole, or around what the engine said. */
export function errorText(e: unknown): string {
  const t = String((e as Error)?.message ?? e) || "Couldn't translate.";
  const m = /^(OpenRouter|The server) answered (\d+)(?::\s*(.*)|\.)$/s.exec(t);
  if (m) return tr(m[3] ? "%{who} answered %{code}: %{said}" : "%{who} answered %{code}.", { who: tr(m[1]!), code: m[2]!, said: m[3] ?? "" });
  const c = /^Claude Code couldn't translate: (.*)$/s.exec(t);
  if (c) return tr("Claude Code couldn't translate: %{said}", { said: c[1]! });
  return tr(t);
}
const failed = (e: unknown) => {
  const err = e as Error & { kind?: string };
  const setup = err?.kind === "setup" || err?.kind === "key";
  toast(errorText(err), setup ? "hint" : "error", setup ? { label: tr("Settings"), run: () => openSettings("translation") } : undefined);
};

let lastQuiet = "";
const tried = new Set<string>();
/** Settings ▸ Translation ▸ Translate replies automatically: a finished reply, asked for once. */
export function autoTranslate(parts: Parts, ts: string | undefined) {
  const { autoRead, engine } = conf();
  if (!autoRead || !engine || !ts || !(Date.parse(ts) >= autoRead)) return;
  const id = `${readLanguage()} ${parts.map((p) => `${p.key} ${p.text.length}`).join()}`;
  if (tried.has(id)) return;
  tried.add(id);
  void toggleTranslation(parts, true);
}

/** Back to the original, or to its translation again. */
export function turnTranslation(parts: Parts, original: boolean) {
  for (const p of parts) {
    const s = untracked(() => current(p.key, p.text));
    if (s?.text !== undefined) put(p.key, { ...s, original: original || undefined });
  }
}
/** Translate what isn't yet, or turn between the translation and the original. `quiet`: by itself,
 * so a failure leaves the original. */
export async function toggleTranslation(parts: Parts, quiet = false): Promise<void> {
  const st = untracked(() => translationOf(parts));
  if (st === "busy") return;
  if (st === "translated" || st === "original") return quiet ? undefined : turnTranslation(parts, st === "translated");
  const to = untracked(readLanguage);
  const todo = parts.filter((p) => p.text.trim() && untracked(() => { const s = current(p.key, p.text); return !s || (s.same && st === "none"); }));
  const n = ++asked;
  for (const p of todo) put(p.key, { source: p.text, to, busy: n });
  let same = 0;
  let bad: unknown;
  await Promise.all(
    todo.map((p) => {
      // Asked for something else since (another language, a newer text): this answer is late.
      const mine = () => untracked(shown)[p.key]?.busy === n;
      return core.call<{ text: string; same?: boolean }>("translate.text", { text: p.text, to, auto: quiet || undefined }).then(
        (r) => {
          if (r.same) same++;
          if (mine()) put(p.key, r.same ? { source: p.text, to, same: true } : { source: p.text, to, text: r.text });
        },
        (e) => {
          bad ??= e;
          if (mine()) put(p.key, undefined);
        },
      );
    }),
  );
  if (quiet) {
    // By itself: one failure is told once, not under every reply.
    const why = bad ? String((bad as Error)?.message ?? bad) : "";
    if (why && why !== lastQuiet) failed(bad);
    if (why || same < todo.length) lastQuiet = why;
    return;
  }
  if (bad) failed(bad);
  else if (same === todo.length && st === "none") toast(tr("Already in %{language}", { language: languageLabel(to) }), "hint");
}

// ---- sending -------------------------------------------------------------------------------------

/** Messages being translated before they go, and those that couldn't be, by the composer's agent. */
type Out = { to: string; text: string; files?: true; cancel?: () => void; failed?: string; setup?: boolean };
const outgoing = signal<Record<string, Out>>({});
const out = (id: string, v: Out | undefined) =>
  outgoing.update((m) => {
    const { [id]: _, ...rest } = m;
    return v ? { ...rest, [id]: v } : rest;
  });
/** The language a message on its way is being put into. */
export const translatingOut = (id: string) => (outgoing()[id]?.cancel ? outgoing()[id]!.to : undefined);
/** Its translation is here; it waits for a file still being copied. */
export const waitsForFiles = (id: string) => !!outgoing()[id]?.files;
/** Why the text in the field couldn't be translated; gone once it is edited. */
export const outFailure = (id: string, draft: string) => {
  const o = outgoing()[id];
  return o?.failed && o.text === draft.trim() ? o : undefined;
};
export const clearOut = (id: string) => out(id, undefined);
/** The message stays in the field, not sent. `draft`: only when it is this one. */
export const cancelOut = (id: string, draft?: string) => {
  const o = untracked(outgoing)[id];
  if (o && (draft === undefined || o.text === draft.trim())) o.cancel?.();
};
/** Whether this message is translated before it goes: not a command or a shell line ("/tmp/a is
 * broken" is neither). */
export const translatesOut = (id: string, text: string) => !!conf().engine && sendsTranslated(id) && !!text.trim() && !/^\s*(?:!|\/[\w:-]*(?:\s|$))/.test(text);

/** The user's words in the language they are sent in (`to`: unset when they were in it already);
 * undefined when it failed or was cancelled: then it isn't sent. `ready`: it waits for this too (a
 * file added meanwhile, still being copied). `typed`: the field's whole text, when `text` is a part
 * of it ("/swarm <task>"). */
export async function translateOut(id: string, text: string, ready: () => boolean = () => true, typed = text): Promise<{ text: string; to?: string } | undefined> {
  const to = untracked(writeLanguage);
  let cancelled = false;
  const stop = new Promise<undefined>((res) =>
    out(id, {
      to,
      text: typed.trim(),
      cancel: () => {
        cancelled = true;
        out(id, undefined);
        res(undefined);
      },
    }),
  );
  try {
    const r = await Promise.race([core.call<{ text: string; same?: boolean }>("translate.text", { text, to, sent: true }), stop]);
    const at = untracked(outgoing)[id];
    if (r && !cancelled && at && !untracked(ready)) out(id, { ...at, files: true });
    while (!cancelled && !untracked(ready)) await Promise.race([new Promise((res) => setTimeout(res, 60)), stop]);
    if (!r || cancelled) return undefined;
    out(id, undefined);
    return r.same ? { text: text.trim() } : { text: r.text.trim(), to };
  } catch (e) {
    if (cancelled) return undefined;
    const err = e as Error & { kind?: string };
    out(id, { to, text: typed.trim(), failed: err?.message || "Couldn't translate.", setup: err?.kind === "setup" || err?.kind === "key" });
    return undefined;
  }
}
