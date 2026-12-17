// A long paste (a log, a file's contents) goes with the message as a text file, not into the field:
// the composer stays readable, and the CLI's own prompt isn't flooded with one huge line of input.

/** 32 KiB of UTF-8. */
export const LARGE_PASTE = 32 * 1024;

export function isLargePaste(text: string): boolean {
  // A UTF-16 unit is 1 to 3 bytes of UTF-8 (a pair, 4): encode only when it could be either side.
  if (text.length * 3 < LARGE_PASTE) return false;
  if (text.length >= LARGE_PASTE) return true;
  return new TextEncoder().encode(text).length >= LARGE_PASTE;
}

/** "Pasted text 412 lines.txt" */
export function pasteFileName(text: string): string {
  const lines = text.split("\n").length;
  return `Pasted text ${lines} ${lines === 1 ? "line" : "lines"}.txt`;
}
