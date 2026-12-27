// A CLI's question between Shepherd's card and Alma's phone app. The app reads questions off the
// terminal's screen by itself, and answers with keys counted from the cursor it saw. Here its keys are
// turned back into the option they mean, which goes to the core with the question it was read under: the
// core refuses it once another question is up. Codex's and Antigravity's screens are ones the app misreads
// (a description run into its option, a plan with no dialog): for those it gets a plain menu instead, drawn from
// the card.
import { parsePrompt, type PromptCard, type PromptOption } from "../prompt.ts";

/** A question as the app last read it. */
export interface Asked {
  card: PromptCard;
  /** The menu was drawn here (`drawCard`), not the CLI's own screen. */
  drawn: boolean;
  /** An answer in words under way: the row it goes on, and the words once they came. `raw`: the row
   * holds words already, so it is edited in the terminal itself. */
  typing?: { option?: PromptOption; raw?: boolean; text?: string; ms: number };
}

/** What the app's keys come to. `raw`: press them as they are (with the question, where one is up). */
export type Answer =
  | { do: "option"; option: string; keys: string[]; text?: string }
  | { do: "cancel" }
  | { do: "wait" }
  | { do: "raw" };

/** How long words may take to follow their row. */
const TYPING_MS = 20_000;
const one = (s: string) => s.replace(/\s+/g, " ").trim();
const moved = (keys: string[]) => keys.every((k) => k === "up" || k === "down");
const delta = (keys: string[]) => keys.reduce((n, k) => n + (k === "down" ? 1 : k === "up" ? -1 : 0), 0);

/** Codex's and Antigravity's own screens aren't what the app expects. */
export const drawsFor = (provider: string): boolean => provider === "codex" || provider === "agy";

/** The card as a menu the app reads: what it is about in a panel, the question, numbered options, the
 * keys. Several choices tick with Space and go with Return, so no row of the user's is taken for one of words. */
export function drawCard(card: PromptCard): string {
  const paras = card.question.split(/\n\n+/).map((p) => p.replace(/\s+$/, "")).filter((p) => p.trim());
  const command = (p: string) => /^\s*\$ /.test(p);
  let ask = paras.findLastIndex((p) => !command(p) && /[?？]\s*$/.test(p) && !/^\s*Reason: /.test(p));
  if (ask < 0) ask = Math.max(0, paras.findIndex((p) => !command(p)));
  const about = paras.filter((_, i) => i !== ask);
  const said = about.filter((p) => !command(p)).map(one);
  const run = about.filter(command).map((p) => p.replace(/^\s*\$ /, ""));
  const panel: string[] = [];
  if (run.length) {
    panel.push(" Command", ...said.map((l) => ` ${l}`), "╌", ...run.join("\n").split("\n").map((l) => ` │ ${l}`), "╌", "");
  } else if (said.length) panel.push(...said.map((l) => ` ${l}`), "");
  const multi = !!card.submit || card.options.some((o) => o.checked !== undefined);
  const at = Math.max(0, card.options.findIndex((o) => o.selected));
  const rows = card.options.map((o, i) => {
    // (Codex sets what an option means beside it, past a wide gap.)
    const words = one([o.label.replace(/(\S) {2,}(?=\S)/g, "$1 — "), o.detail].filter(Boolean).join(" — "));
    const label = !o.input || /^type something/i.test(words) ? words : /^(write-in|other)\b/i.test(words) ? "Type something else" : `Type something: ${words}`;
    const box = multi && o.checked !== undefined ? `[${o.checked ? "✔" : " "}] ` : "";
    return `${i === at ? "❯" : " "} ${i + 1}. ${box}${label}`;
  });
  const foot = multi ? ` space to toggle · enter to ${card.submit?.label === "Next" ? "continue" : "submit"} · esc to cancel` : " Enter to select · Esc to cancel";
  const body = [...panel, ` ${one(paras[ask] ?? "Choose one")}`, "", ...rows, "", foot];
  // Wider than any row: the app joins a row that reaches the edge to the one under it.
  const wide = Math.max(80, ...body.map((l) => l.length * 2 + 4));
  return ["─".repeat(wide), ...body.map((l) => (l === "╌" ? "╌".repeat(wide) : l))].join("\n");
}

/** The question on `screen` as the app will read it; null where it goes by the screen alone. */
export function askedOn(provider: string, prompt: PromptCard, screen: string): Asked | null {
  if (drawsFor(provider)) return { card: prompt, drawn: true };
  const card = parsePrompt(screen);
  // Boxes read as part of the labels: its rows and the app's may differ.
  if (!card || card.options.some((o) => /^\[[ ✔✓xX×]\]/.test(o.label))) return null;
  return { card, drawn: false };
}

const choose = (o: PromptOption, text?: string): Answer => ({ do: "option", option: o.label, keys: o.keys, ...(text ? { text } : {}) });
const live = (q: Asked, now: number) => (q.typing && now - q.typing.ms < TYPING_MS ? q.typing : undefined);

/** The app's `keys` for the question it last read. */
export function answerOf(q: Asked, keys: string[], now = Date.now()): Answer {
  const { card } = q;
  const typing = live(q, now);
  const last = keys.at(-1)!;
  const row = card.options.findIndex((o) => o.selected);
  const at = row >= 0 ? row : !q.drawn && card.submit ? card.options.length : 0;
  if (keys.length === 1 && last === "esc") return { do: "cancel" };
  if (typing && keys.length === 1 && last === "enter") {
    if (typing.raw) return { do: "raw" };
    if (typing.option && typing.text) return choose(typing.option, typing.text);
  }
  if ((last === "enter" || last === "space") && moved(keys.slice(0, -1))) {
    const to = at + delta(keys);
    if (q.drawn && card.submit && last === "enter" && keys.length === 1) return { do: "option", option: card.submit.label, keys: card.submit.keys };
    if (to === card.options.length && card.submit) return { do: "option", option: card.submit.label, keys: card.submit.keys };
    const o = card.options[to];
    return o ? choose(o) : { do: "raw" };
  }
  // Only as far as the row for words: they come next.
  if (keys.every((k) => k === "up" || k === "down" || k === "backspace")) {
    const o = card.options[at + delta(keys)];
    const raw = !o?.input || keys.includes("backspace");
    q.typing = { ...(o ? { option: o } : {}), ...(raw ? { raw } : {}), ms: now };
    return { do: raw ? "raw" : "wait" };
  }
  return { do: "raw" };
}

/** Text the app types for the question it last read: an option's number, or an answer in words. */
export function wordsOf(q: Asked, text: string, now = Date.now()): Answer {
  const { card } = q;
  const typing = live(q, now);
  // (On the row for words already, a digit is words.)
  if (!typing && !card.options.some((o) => o.selected && o.input) && /^[1-9]$/.test(text) && card.options[Number(text) - 1]) return choose(card.options[Number(text) - 1]!);
  if (typing?.raw) return { do: "raw" };
  const option = typing?.option ?? card.options.find((o) => o.selected && o.input);
  if (!option) return { do: "raw" };
  // Among boxes on the CLI's own screen, no Return follows the words.
  if (!q.drawn && card.submit) return choose(option, text);
  q.typing = { option, text, ms: now };
  return { do: "wait" };
}
