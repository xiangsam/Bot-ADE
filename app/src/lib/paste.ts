// A long paste (a log, a file's contents) goes with the message as a text file, not into the field:
// the composer stays readable, and the CLI's own prompt isn't flooded with one huge input.

/** 32 KiB of UTF-8. */
export const LARGE_PASTE = 32 * 1024;
/** Lines past which the 200 pt field can't show or edit it well, however short they are. */
export const LONG_PASTE_LINES = 200;

/** Lines as an editor counts them: a final newline ends the last line, it doesn't start one. */
const lineCount = (text: string) => text.replace(/\r?\n$/, "").split("\n").length;

export function isLargePaste(text: string): boolean {
  // A UTF-16 unit is 1 to 3 bytes of UTF-8 (a pair, 4): encode only when it could be either side.
  if (text.length >= LARGE_PASTE) return true;
  if (text.length * 3 >= LARGE_PASTE && new TextEncoder().encode(text).length >= LARGE_PASTE) return true;
  return lineCount(text) >= LONG_PASTE_LINES;
}

/** The file the CLI reads: no spaces, so its path needs no quoting. "pasted-text-412-lines.txt" */
export function pasteFileName(text: string): string {
  const n = lineCount(text);
  return `pasted-text-${n}-${n === 1 ? "line" : "lines"}.txt`;
}

/** What the chip says. "Pasted text · 412 lines" */
export function pasteLabel(text: string): string {
  const n = lineCount(text);
  return `Pasted text · ${n.toLocaleString()} ${n === 1 ? "line" : "lines"}`;
}
