// A reply to one of Shepherd's messages carries what it answers, as a Markdown quote above the
// text ("> the message's start…\n\nthe answer"): the bot reads it, and the chats show it as a
// quote block, never as typed. The phone keeps the same file (core/test/phone-copies.test.ts).
import { TextView } from "nsh/base";

/** How much of a message its quote keeps: about two lines in a bubble. */
const QUOTE_MAX = 160;
/** What replies quoted before: this many characters of the raw Markdown, cut without a mark. */
const OLD_QUOTE = 80;

/** A message as its quote says it: its text without Markdown marks, on one line, a long one cut
 * between words and marked "…". */
export function quoteOf(markdown: string): string {
  // Only the start is parsed: a long report costs no more than a short one.
  const t = TextView.plainText(TextView.parse(markdown.slice(0, 4000))).replace(/\s+/g, " ").trim();
  const chars = [...t];
  if (chars.length <= QUOTE_MAX) return t;
  const cut = chars.slice(0, QUOTE_MAX).join("");
  // Back to the last space when one is near (Chinese has none: cut where it is).
  const space = cut.lastIndexOf(" ");
  return `${(space > cut.length - 20 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** A quote as it is shown. Those sent before quoteOf made them are raw Markdown: bold marks go
 * (`code` is drawn as code), and one cut at the old length loses its halved marks and gets "…". */
function tidy(quote: string): string {
  const t = quote.replace(/\*\*(?![\s/])([^*]+?)(?<![\s/])\*\*/g, "$1").trim();
  if (quote.length !== OLD_QUOTE || /[.!?…。！？]$/.test(t)) return t;
  const halved = (t.split("`").length - 1) % 2 ? t.replace(/`(?=[^`]*$)/, "") : t;
  return `${halved.replace(/\*\*(?=[^*/]*$)/, "").trimEnd()}…`;
}

/** A message's quote and what the user wrote under it. A longer first line is the user's own
 * quoting, left as typed. `alone`: the quote may be all there is (it came with images only: the
 * transcript has no empty line after it then). Plain string steps, not a pattern over the whole
 * text: a pasted log is one very long line. */
export function splitQuote(text: string, alone = false): { quote?: string; text: string } {
  if (!text.startsWith("> ")) return { text };
  const end = text.indexOf("\n");
  const line = end < 0 ? text.slice(2) : text.slice(2, end);
  if (line.length > QUOTE_MAX * 2 + 1 || !line.trim()) return { text };
  if (end < 0) return alone ? { quote: tidy(line), text: "" } : { text };
  return text[end + 1] === "\n" ? { quote: tidy(line), text: text.slice(end + 2) } : { text };
}

/** The message as it is sent: the quote above the text. */
export const withQuote = (quote: string | undefined, text: string) => (quote ? `> ${quote}\n\n${text}` : text);

/** The item a reply's quote came from: the nearest one before `before` that says it. */
export function quotedIn(items: readonly { id: string; kind: string; text?: string }[], quote: string, before = items.length): string | undefined {
  const start = quote.replace(/…$/, "").trimEnd();
  if (!start) return undefined;
  for (let i = Math.min(before, items.length) - 1; i >= 0; i--) {
    const it = items[i];
    if ((it.kind === "assistant" || it.kind === "user") && it.text && (it.kind === "user" ? quoteOf(splitQuote(it.text).text) : quoteOf(it.text)).startsWith(start)) return it.id;
  }
  return undefined;
}
