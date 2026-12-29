// What runs an agent, as the message box and New Agent offer it: its model, how hard it thinks, and what
// it may do without asking. Plain functions over an agent and its machine's lists; the names, levels
// and rules are the Mac app's (Composer.tsx, ModelPicker.tsx, lib/modeicons.ts there).
import type { ProviderLists } from "../mac.ts";
import type { Agent, ProviderId } from "./types.ts";

/** One row of a list to pick from. */
export type Option = { id: string; label: string; note?: string; group?: string; icon?: "shield" | "shield-check" | "pause" | "pencil" | "bolt" | "eye" | "bars" };

export const effortLabel = (id: string) => (id === "xhigh" ? "Extra High" : id.charAt(0).toUpperCase() + id.slice(1));

/** A model as people say it: "opus" is "Opus", "claude-opus-5-5" is "Opus 5.5"; others as they are. */
export function modelLabel(m: string | undefined): string | undefined {
  if (!m) return undefined;
  const id = m.split("/").pop()!;
  if (/^(opus|sonnet|haiku)(\[1m\])?$/.test(id)) return id[0].toUpperCase() + id.slice(1);
  const full = /^claude-(opus|sonnet|haiku)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/.exec(id);
  return full ? `${full[1][0].toUpperCase()}${full[1].slice(1)} ${full[2]}${full[3] ? `.${full[3]}` : ""}${full[4] ?? ""}` : id;
}

type Lists = ProviderLists | undefined;
const modelsOf = (l: Lists, p: ProviderId) => l?.models[p]?.models ?? [];
/** The model it runs: one chosen since its last reply, else what it last answered with, else its start's.
 * Pi's replies name it without its provider, which two providers may share: the start's says whose. */
export function runsModel(a: Agent): string | undefined {
  if (a.modelChoice?.id) return a.modelChoice.id;
  const said = a.usage?.model;
  return a.provider === "pi" && said && a.model?.endsWith(`/${said}`) ? a.model : (said ?? a.model);
}
/** The one of the list that it runs. */
export function modelNow(a: Agent, l: Lists): string | undefined {
  const list = modelsOf(l, a.provider);
  // Picked in the CLI's own menu, the choice has a name only.
  if (a.modelChoice && !a.modelChoice.id) return list.find((m) => m.label.split(" · ")[0].trim().toLowerCase() === a.modelChoice!.label.toLowerCase())?.id;
  const id = (runsModel(a) ?? "").toLowerCase();
  if (!id) return undefined;
  const exact = list.find((m) => m.id.toLowerCase() === id)?.id;
  return exact ?? (a.provider === "claude" ? list.find((m) => m.group === "Claude" && id.includes(m.id.toLowerCase()))?.id : list.find((m) => m.id.toLowerCase().endsWith(`/${id}`))?.id);
}
export function modelText(a: Agent, l: Lists): string {
  const c = a.modelChoice;
  const named = (id: string | undefined) => (id ? modelsOf(l, a.provider).find((m) => m.id === id || m.id.endsWith(`/${id}`))?.label : undefined);
  if (c) return named(c.id) ?? c.label;
  const id = runsModel(a);
  return (a.provider === "claude" ? undefined : named(id)) ?? modelLabel(id) ?? "Default model";
}
export const modelOptions = (l: Lists, p: ProviderId): Option[] => modelsOf(l, p).map((m) => ({ id: m.id, label: m.label, group: m.group }));

const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const level = (id: string): Option => ({ id, label: effortLabel(id) });
/** The levels a CLI takes with this model: Codex's and Antigravity's are the model's own; none for Pi,
 * whose thinking is its mode. */
export function effortOptions(l: Lists, p: ProviderId, model: string | undefined): Option[] {
  if (p === "pi" || p === "shell") return [];
  if (p === "claude") return (l?.efforts.claude?.map((e) => e.id) ?? CLAUDE_EFFORTS).map(level);
  const known = l?.models[p];
  const id = model ?? known?.default;
  const m = known?.models.find((x) => x.id === id);
  // (An Antigravity model listed without levels takes none.)
  if (p === "agy" && m) return (m.efforts ?? []).map(level);
  return (m?.efforts?.length ? m.efforts : (l?.efforts[p]?.map((e) => e.id) ?? [])).map(level);
}

/** What each permission mode means for the user, by its label or id. */
const MODE: Record<string, { icon: NonNullable<Option["icon"]>; note?: string }> = {
  manual: { icon: "shield", note: "Asks before it changes a file or runs a command" },
  plan: { icon: "pause", note: "Reads and makes a plan. Changes nothing until you approve" },
  "accept edits": { icon: "pencil", note: "Changes files by itself. Asks before other actions" },
  auto: { icon: "shield-check", note: "Goes on by itself. Stops at actions that look risky" },
  "bypass permissions": { icon: "bolt", note: "Never asks" },
  "read only": { icon: "eye", note: "Reads files. Asks before it changes anything" },
  "ask for approval": { icon: "shield", note: "Works in its folder. Asks before it goes outside" },
  "approve for me": { icon: "shield-check", note: "Asks only about actions it finds unsafe" },
  "full access": { icon: "bolt", note: "Never asks, and can reach the whole computer" },
  "request review": { icon: "shield", note: "Asks you to review its actions" },
  "always proceed": { icon: "bolt", note: "Never asks" },
};
const SAME: Record<string, string> = { default: "manual", "default permissions": "manual", "default access": "ask for approval" };
const modeKey = (label: string) => SAME[label.trim().toLowerCase()] ?? label.trim().toLowerCase();
export const modeIcon = (p: string, label: string | undefined): NonNullable<Option["icon"]> => (p === "pi" ? "bars" : (MODE[modeKey(label ?? "")]?.icon ?? "shield"));
const mode = (p: string, id: string, label: string): Option => ({ id, label, icon: modeIcon(p, label), note: p === "pi" ? undefined : MODE[modeKey(label)]?.note });
/** The word over them: Claude Code's "Permissions", Codex's "Access", Pi's "Thinking". */
export const modeWord = (l: Lists, p: ProviderId) => l?.modes[p]?.label ?? (p === "pi" ? "Thinking" : p === "codex" ? "Access" : p === "claude" ? "Permissions" : "Mode");
/** The modes a new agent can start in. */
export const startModes = (l: Lists, p: ProviderId): Option[] => (l?.modes[p]?.options ?? []).map((o) => mode(p, o.id, o.label));

/** The modes a running CLI can be put in, by label. (Antigravity takes Always proceed only at its start.) */
const RUNNING: Partial<Record<ProviderId, string[]>> = {
  claude: ["Manual", "Plan", "Accept edits", "Auto", "Bypass permissions"],
  codex: ["Read Only", "Ask for approval", "Approve for me", "Full Access"],
  agy: ["Request review", "Plan", "Accept edits", "Auto"],
  pi: ["Thinking off", "Minimal", "Low", "Medium", "High", "Xhigh", "Max"],
};
export function runningModes(a: Agent): Option[] {
  const list = RUNNING[a.provider] ?? [];
  const now = a.modeLabel;
  return (now && !list.includes(now) && modeKey(now) !== "manual" ? [now, ...list] : list).map((x) => mode(a.provider, x, x));
}
/** The one of those it is in: Claude Code calls the one that asks by two names. */
export const modeNow = (a: Agent) => (a.modeLabel && a.provider === "claude" && modeKey(a.modeLabel) === "manual" ? "Manual" : a.modeLabel);
export const modeText = (a: Agent, l: Lists) => `${modeNow(a) ?? `Default ${modeWord(l, a.provider).toLowerCase()}`}${a.provider === "codex" && a.plan ? " · Plan" : ""}`;
