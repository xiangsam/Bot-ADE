// A permission asked as every CLI asks it, yes, yes from now on, or no, told from any other question: its
// answers can stand side by side under short names. Only when each is beyond doubt; else the card keeps the
// CLI's own rows, as a button must never mean what the user didn't read.
import type { PromptKind } from "./promptkind.ts";
import type { PromptCard, PromptOption } from "./types.ts";

export interface Approval {
  allow: PromptOption;
  deny: PromptOption;
  /** From now on; `scope`: for what, in the CLI's words. */
  always?: PromptOption;
  scope?: string;
}

const YES = /^(?:yes|allow|allow once|yes, proceed|yes, allow once)(?:\s*\([a-z]+\))?$/i;
const NO = /^(?:no|deny|reject|no, and tell \w+(?: \w+)? what to do differently)(?:\s*\([a-z]+\))?$/i;
const ALWAYS = /^yes, (?:and )?(?:don['’]t ask again|allow all edits|always allow)\b(.*)$/i;

export function approvalOf(card: PromptCard, kind: PromptKind): Approval | undefined {
  if (card.submit || (kind !== "command" && kind !== "edit" && kind !== "read" && kind !== "permission")) return undefined;
  // ("Should I keep the old database?" is a yes or a no, but nothing one allows.)
  if (kind === "permission" && !/\b(?:allow|permit|permission|approve|grant|access)\b/i.test(card.question)) return undefined;
  const o = card.options;
  if (o.length < 2 || o.length > 3 || o.some((x) => x.input || x.checked !== undefined)) return undefined;
  // A long row goes on underneath, on the CLI's screen: what it says there is part of what one agrees to.
  const whole = (x: PromptOption) => `${x.label} ${x.detail ?? ""}`.replace(/\s+/g, " ").trim();
  const allow = o.filter((x) => YES.test(whole(x)));
  const deny = o.filter((x) => NO.test(whole(x)));
  const always = o.filter((x) => ALWAYS.test(whole(x)));
  if (allow.length !== 1 || deny.length !== 1 || always.length !== o.length - 2) return undefined;
  if (!always.length) return { allow: allow[0], deny: deny[0] };
  const label = whole(always[0]).replace(/\s*\((?:shift\+tab|esc|[a-z])\)$/i, "");
  // "Yes, and don't ask again for npm commands in ~/app": said whole under the buttons, as it is what one agrees to.
  return { allow: allow[0], deny: deny[0], always: always[0], scope: label.replace(/^yes, (?:and )?/i, "").replace(/^./, (c) => c.toUpperCase()) };
}

/** The lines of a long command to show first; undefined when it is short enough whole. */
export const COMMAND_LINES = 12;
export function shortCommand(text: string): { head: string; lines: number } | undefined {
  const l = text.split("\n");
  return l.length > COMMAND_LINES + 2 ? { head: l.slice(0, COMMAND_LINES).join("\n"), lines: l.length } : undefined;
}
