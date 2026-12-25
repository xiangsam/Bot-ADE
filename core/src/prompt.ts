// Turns a blocked TUI screen (a permission dialog, a question, a picker) into
// a GUI card: a question and options, each with the keys that choose it.

export interface PromptOption {
  label: string;
  detail?: string;
  keys: string[];
  selected?: boolean;
  /** A checkbox row (Claude Code's multi-select question): its keys toggle it, not answer. */
  checked?: boolean;
  /** A row the user types an answer into (Claude Code's "Type something else"): its keys reach
   * it, then the typed text is sent with Return. */
  input?: boolean;
}

/** Rows that take a typed answer rather than being one. */
const INPUT_ROW = /^(Type something\b|Other$)/i;

export interface PromptCard {
  question: string;
  options: PromptOption[];
  hint?: string;
  /** With checkbox options: the row that sends the ticked ones ("Submit", or "Next" before
   * another question), and the keys that reach and press it. */
  submit?: { label: string; keys: string[] };
}

/** Claude Code's menu when a usage limit is hit: wait for the reset, or pay for more. By its
 * own words: an agent may ask about some other limit. */
export const isLimitMenu = (p: PromptCard) => p.options.some((o) => /^(?:stop and )?wait for limit to reset\b/i.test(o.label));

const NUMBERED = /^\s*(?:[❯›>]\s*)?(\d{1,2})[.)]\s+(.+?)\s*$/;
const MARKED = /^\s*([❯›>])\s+(.+?)\s*$/;
const CHECKBOX = /^\[([ ✔✓xX×])\]\s+(.+)$/;

function clean(s: string) {
  return s.replace(/[│┃]/g, "").replace(/\s+$/g, "");
}

/** Parse the last menu on the screen. Returns null when none is visible. */
export function parsePrompt(screen: string): PromptCard | null {
  const lines = screen.split("\n").map(clean);
  // Find the last block of option lines.
  let end = -1;
  const blank = (i: number) => !(lines[i] ?? "").trim();
  let overComposer = false;
  for (let i = lines.length - 1; i >= 0; i--) {
    // Codex's composer ("› Ask Codex…") stays below a dialog drawn over the chat (its "Enable full
    // access?"): one marked line alone between blank lines is no menu.
    if (!NUMBERED.test(lines[i]) && MARKED.test(lines[i]) && blank(i - 1) && blank(i + 1)) {
      overComposer = true;
      continue;
    }
    // Above it, only a numbered dialog: a sent message shows as "› …" with its wrapped lines too.
    if (overComposer && !NUMBERED.test(lines[i])) continue;
    if (NUMBERED.test(lines[i]) || MARKED.test(lines[i])) {
      end = i;
      break;
    }
  }
  if (end < 0) return null;
  // Grow the block both ways while lines look like options or their continuations.
  const optionish = (l: string) => NUMBERED.test(l) || MARKED.test(l) || /^\s{2,}\S/.test(l);
  let start = end;
  for (let i = end - 1; i >= 0 && end - i < 16; i--) {
    if (optionish(lines[i]) && !/^\s{0,1}\S/.test(lines[i])) start = i;
    else if (NUMBERED.test(lines[i]) || MARKED.test(lines[i])) start = i;
    else break;
  }
  for (let i = end + 1; i < lines.length && i - end < 16; i++) {
    if (lines[i].trim() && optionish(lines[i])) end = i;
    else break;
  }
  // A numbered menu starts at its first number: indented lines above it are the question.
  if (lines.slice(start, end + 1).filter((l) => NUMBERED.test(l)).length >= 2) while (!NUMBERED.test(lines[start]!)) start++;
  const block = lines.slice(start, end + 1);
  const numbered = block.filter((l) => NUMBERED.test(l));
  if (overComposer && numbered.length < 2) return null;
  let options: PromptOption[] = [];
  let submit: PromptCard["submit"];
  let submitRow = { label: "", selected: false };
  if (numbered.length >= 2) {
    const boxes = numbered.every((l) => CHECKBOX.test(l.match(NUMBERED)![2]));
    for (const l of block) {
      const m = l.match(NUMBERED);
      const box = m && boxes ? m[2].match(CHECKBOX) : null;
      // After checkbox rows, an unnumbered "Submit" / "Next" row sends them.
      const bare = l.replace(/^\s*[❯›>]?\s*/, "").trim();
      if (box) options.push({ label: box[2].trim(), keys: [m![1]], selected: /^\s*[❯›>]/.test(l), checked: box[1] !== " " });
      else if (m) options.push({ label: m[2].trim(), keys: [m[1]], selected: /^\s*[❯›>]/.test(l), ...(INPUT_ROW.test(m[2].trim()) ? { input: true } : {}) });
      else if (boxes && /^(Submit|Next)$/.test(bare)) submitRow = { label: bare, selected: /^\s*[❯›>]/.test(l) };
      else if (options.length && l.trim()) {
        const o = options[options.length - 1];
        o.detail = o.detail ? `${o.detail} ${l.trim()}` : l.trim();
      }
    }
    if (submitRow.label) {
      // The cursor is on one row (an option, or the submit row itself); the submit row is last.
      const at = submitRow.selected ? options.length : Math.max(0, options.findIndex((o) => o.selected));
      submit = { label: submitRow.label, keys: [...Array(options.length - at).fill("down"), "enter"] };
    }
  } else {
    // Arrow menu: one marked line, others indented.
    const opts = block.filter((l) => l.trim().length > 0);
    if (opts.length < 2) return null;
    const sel = opts.findIndex((l) => MARKED.test(l));
    if (sel < 0) return null;
    // A swarm's posts as the CLI shows them in its chat, before the dialog is drawn: no menu.
    if (/^\s*[❯›>]\s+<shepherd-/.test(opts[sel]!)) return null;
    options = opts.map((l, i) => {
      const label = l.replace(/^\s*[❯›>]?\s*/, "").trim();
      const delta = i - sel;
      const keys = [...Array(Math.abs(delta)).fill(delta > 0 ? "down" : "up"), "enter"];
      return { label, keys, selected: i === sel };
    });
  }
  // Question: the paragraphs just above the block, separated by blank lines in the result. One
  // blank line separates paragraphs on screen (Codex spaces out "Would you like to run…",
  // "Reason: …", "$ cmd"); two blanks or a rule end it. A "$ " paragraph keeps its lines as they
  // are on screen; prose lines are joined with spaces.
  const paras: string[][] = [];
  let blanks = 0;
  let count = 0;
  for (let i = start - 1; i >= 0 && count < 20; i--) {
    const l = lines[i].trim();
    if (!l) {
      blanks++;
      if (paras.length && blanks >= 2) break;
      continue;
    }
    if (/^[─━═▔\-_]{6,}$/.test(l)) break;
    if (!paras.length || blanks > 0) paras.unshift([]);
    paras[0].unshift(lines[i].trimEnd());
    blanks = 0;
    count++;
  }
  // Claude Code's question header ("Ask · Fruit", or the tabs "Ask  Color ✔   Pets   Submit") isn't
  // the question.
  if (paras.length > 1 && /^Ask(\s·\s|\s{2,})\S/.test(paras[0]![0]!.trim())) paras.shift();
  // Pi's ask_user_question plugin (rpiv) heads a question with a short chip ("Colour", "Next step").
  const hintBelow = lines.slice(end + 1).join(" ");
  if (paras.length > 1 && /Ctrl\+\] to collapse/.test(hintBelow) && paras[0]!.length === 1 && paras[0]![0]!.trim().split(/\s+/).length <= 4) paras.shift();
  // Nor is a dialog's one-word title (Claude Code's "Rewind").
  if (paras.length > 1 && paras[0]!.length === 1 && /^(Rewind)$/.test(paras[0]![0]!.trim())) paras.shift();
  const question = paras
    .map((p) => {
      if (!p[0]!.trim().startsWith("$ ")) return p.map((l) => l.trim()).join(" ");
      // A command keeps its own indentation (heredocs), minus the screen's shared indent.
      const lead = (l: string) => l.length - l.trimStart().length;
      const indent = lead(p[0]!);
      return p.map((l) => l.slice(Math.min(indent, lead(l)))).join("\n");
    })
    .join("\n\n");
  const after = lines.slice(end + 1).map((l) => l.trim()).filter(Boolean);
  const hint = after.find((l) => /esc|enter|confirm|cancel/i.test(l));
  return submit ? { question, options, hint, submit } : { question, options, hint };
}
