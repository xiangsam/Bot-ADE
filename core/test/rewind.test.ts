import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.ADE_HOME = mkdtempSync(join(tmpdir(), "ade-rewind-"));
const { AgentManager } = await import("../src/agents.ts");

/** Claude Code's rewind list, drawn as text: its entries oldest first, then "(current)"; the
 * cursor starts on "(current)". Enter on an entry opens the restore question. */
function fake(entries: string[], chat: string[]) {
  const list = [...entries, "(current)"];
  let open = false;
  let at = list.length - 1;
  let chose: string | undefined;
  const items = chat.map((text, i) => ({ id: `u${i}`, kind: "user", text }));
  const s: any = { provider: "claude", term: { state: "live", address: "t1" }, items: new Map(items.map((x) => [x.id, x])), list: () => items, prompt: null };
  const hc = {
    async call(m: string, p: any) {
      if (m === "terminal.get") return { status: {} };
      if (m === "terminal.read") {
        if (chose) return { text: `Restore to the point before you sent this message:\n│ ${chose}\n❯ 1. Restore conversation` };
        if (!open) return { text: "" };
        return { text: ["Rewind", "Restore the code and/or conversation to the point before…", ...list.map((e, i) => `${i === at ? "❯" : " "} ${e}`)].join("\n") };
      }
      if (m === "terminal.keys") {
        for (const k of p.keys) {
          if (k === "up") at = Math.max(0, at - 1);
          if (k === "down") at = Math.min(list.length - 1, at + 1);
          if (k === "enter") chose = list[at];
          if (k === "esc") open = false;
        }
        return {};
      }
      return {};
    },
  };
  const mgr: any = Object.create(AgentManager.prototype);
  Object.assign(mgr, { needHc: () => hc, need: () => s, isBusy: () => false, refreshPrompt: async () => {}, pasteAndSubmit: async () => void (open = true) });
  return { go: (n: number) => mgr.rewind("a", `u${n}`), chosen: () => chose };
}

test("rewind finds a message whose list entry shows the markers the chat leaves out", async () => {
  // The chat drops "[Image #1]"; Claude's list keeps it.
  const f = fake(["first one", "[Image #1] look at this screenshot", "third"], ["first one", "look at this screenshot", "third"]);
  await f.go(1);
  assert.equal(f.chosen(), "[Image #1] look at this screenshot");
});

test("rewind falls back to the message's place when no entry's text matches (a pasted text)", async () => {
  const f = fake(["first one", "[Pasted text #1 +40 lines]", "third"], ["first one", "a long pasted log\nline 2\nline 3", "third"]);
  await f.go(1);
  assert.equal(f.chosen(), "[Pasted text #1 +40 lines]");
});

test("rewind by text still wins over the place when the list has fewer entries than the chat", async () => {
  // Older messages the list doesn't have (before a compaction): the text finds it.
  const f = fake(["second", "third"], ["gone a", "gone b", "second", "third"]);
  await f.go(2);
  assert.equal(f.chosen(), "second");
});
