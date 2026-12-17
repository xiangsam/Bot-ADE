// A diff's lines with their numbers (from the "@@ -a,b +c,d @@" headers), and the text a review
// comment on some of them adds to the message: "src/app.ts:12-15 — note".

export interface DiffRow {
  text: string;
  kind: "head" | "add" | "del" | "ctx";
  /** The line's number before the change (context and removed lines). */
  oldNo?: number;
  /** Its number after the change (context and added lines). */
  newNo?: number;
}

const HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

export function numberDiff(diff: string): DiffRow[] {
  let oldNo = 0;
  let newNo = 0;
  const rows: DiffRow[] = [];
  for (const text of diff.split("\n")) {
    if (text.startsWith("@@")) {
      const m = text.match(HEADER);
      if (m) {
        oldNo = Number(m[1]);
        newNo = Number(m[2]);
      }
      rows.push({ text, kind: "head" });
    } else if (text.startsWith("+")) rows.push({ text, kind: "add", newNo: newNo++ });
    else if (text.startsWith("-")) rows.push({ text, kind: "del", oldNo: oldNo++ });
    else if (text.startsWith("\\")) rows.push({ text, kind: "head" }); // "\ No newline at end of file"
    else rows.push({ text, kind: "ctx", oldNo: oldNo++, newNo: newNo++ });
  }
  // A diff's last line is empty after its final newline: not a line of the file.
  if (rows.length && rows.at(-1)!.text === "" && rows.at(-1)!.kind === "ctx") rows.pop();
  return rows;
}

/** The lines a comment is about: the new file's, or (only removed lines chosen) the old file's. */
export function commentRange(rows: DiffRow[]): { start: number; end: number; removed: boolean } | null {
  const now = rows.map((r) => r.newNo).filter((n): n is number => n != null);
  if (now.length) return { start: Math.min(...now), end: Math.max(...now), removed: false };
  const before = rows.map((r) => r.oldNo).filter((n): n is number => n != null);
  if (before.length) return { start: Math.min(...before), end: Math.max(...before), removed: true };
  return null;
}

/** "src/app.ts:12 — note", "src/app.ts:12-15 — note", "src/app.ts (removed lines 3-4) — note". */
export function commentText(path: string, range: { start: number; end: number; removed: boolean }, note: string): string {
  const lines = range.start === range.end ? `${range.start}` : `${range.start}-${range.end}`;
  const where = range.removed ? `${path} (removed line${range.start === range.end ? "" : "s"} ${lines})` : `${path}:${lines}`;
  const body = note.trim().replace(/\s*\n\s*/g, " ");
  return body ? `${where} — ${body}` : where;
}
