// ↑ in the composer brings back what was sent before, as in a shell.

/** The prompts sent to an agent, oldest first: blank ones dropped, a repeat kept once. */
export function promptHistory(texts: readonly string[]): string[] {
  const out: string[] = [];
  for (const t of texts) {
    const s = t.trim();
    if (s && out[out.length - 1] !== s) out.push(s);
  }
  return out;
}

/**
 * Where ↑ or ↓ goes. `at` counts back from the newest (0 is the last prompt),
 * null while nothing is recalled. Returns the new position, null to leave
 * history with an empty draft, or undefined when the key isn't for history.
 */
export function recallStep(length: number, at: number | null, dir: "up" | "down"): number | null | undefined {
  if (dir === "up") {
    const next = at === null ? 0 : at + 1;
    return next < length ? next : undefined;
  }
  if (at === null) return undefined;
  return at === 0 ? null : at - 1;
}

/** Whether a key moves through history rather than the caret: a single line always, several lines only from their first or last line's edge. */
export function recallKeyApplies(draft: string, caret: { start: number; end: number }, dir: "up" | "down"): boolean {
  if (!draft.includes("\n")) return true;
  return dir === "up" ? caret.start === 0 && caret.end === 0 : caret.start === draft.length && caret.end === draft.length;
}
