// Steps folded in a chat (src/lib/folds.ts), on the busy fake Mac: one line for a stretch that is over, the
// last steps under it while the agent is at them, and a thought by itself in one line.
import { expect, open, test } from "nsh/test";
import { foldChat, foldSummary } from "./src/lib/folds";
import type { ChatItem } from "./src/lib/types";

const DONE = "Ran 2 commands, edited 1 file, read 1 file, searched once, thought · 1m 30s, 1 failed";
const chat = async (row: string) => {
  const app = await open("test/CrewHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press(`label:${row}`);
  return app;
};

test("a stretch that is over is one line; a tap shows its steps, another puts them away", async () => {
  const app = await chat("Settings redesign, New reply");
  await app.waitFor(`label:${DONE}`);
  expect(app.shows("label:npm test, failed")).toBe(false);
  expect(app.shows("label:/^Thinking: The settings are/")).toBe(false);
  await app.press(`label:${DONE}`);
  expect(app.shows("label:npm test, failed")).toBe(true);
  // A thought opens too, all of it.
  await app.press("label:Thinking: The settings are in one long list. I'll look at how they are used first.");
  expect(app.texts().some((t) => t.includes("Then group them."))).toBe(true);
  // Opened in this chat only: another's steps of the same ids stay as they are.
  await app.press("label:Home");
  await app.press("label:Search the docs, Working");
  await app.waitFor("label:npm test -- settings, running");
  expect(app.shows("label:Edited src/settings.tsx, done")).toBe(false);
  await app.press("label:Home");
  await app.press("label:/^Settings redesign, /");
  await app.waitFor("label:npm test, failed");
  await app.press(`label:${DONE}`);
  expect(app.shows("label:npm test, failed")).toBe(false);
  // One step by itself is already one line: nothing to fold.
  expect(app.shows("label:Thinking: The search reads the labels, which I kept.")).toBe(true);
});

test("while the agent works, the line stands over its last two steps", async () => {
  const app = await chat("Search the docs, Working");
  await app.waitFor("label:npm test -- settings, running");
  expect(app.shows("label:npm test, failed")).toBe(true);
  expect(app.shows("label:Edited src/settings.tsx, done")).toBe(false);
  await app.press("label:/^Ran 2 commands/");
  expect(app.shows("label:Edited src/settings.tsx, done")).toBe(true);
});

test("what folds: two steps or more, never a message or a workflow", () => {
  const tool = (id: string, x: object = {}): ChatItem => ({ id, kind: "tool", name: "Bash", title: id, status: "done", ...x }) as ChatItem;
  const text = (id: string): ChatItem => ({ id, kind: "assistant", text: id });
  const rows = (items: ChatItem[], live = false, open = "") => foldChat(items, live, (id) => id === open).rows.map((r) => r.id).join(" ");
  expect(rows([tool("a"), text("x"), tool("b"), tool("c"), text("y")])).toBe("a x b y");
  expect(rows([tool("b"), tool("c"), text("y")], false, "b")).toBe("b c y");
  expect(rows([tool("a"), tool("b"), tool("c"), tool("d")], true)).toBe("a c d");
  expect(rows([tool("a"), tool("b"), tool("c"), tool("d")])).toBe("a");
  expect(rows([tool("a"), tool("w", { workflow: { name: "w" } }), tool("b")])).toBe("a w b");
  expect(foldSummary([tool("a"), tool("b", { name: "TodoWrite" })])).toBe("Ran 1 command, 1 other step");
});

test("what was said between steps, kept as a summary, stands between two folded lines and says what it is", async () => {
  const app = await open("test/CrewHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:/^Earlier/");
  await app.press("label:/^Old import script/");
  await app.waitFor("text:Done.");
  const at = (t: string | RegExp) => app.texts().findIndex((x) => (typeof t === "string" ? x === t : t.test(x)));
  const [before, said, mark, after] = [at(/^Read 1 file, searched once/), at("It stops on empty rows; I'm skipping those."), at("Summary"), at(/^Ran 1 command, edited 1 file/)];
  expect([before >= 0, before < said, said < mark, mark < after]).toEqual([true, true, true, true]);
  expect(app.texts().filter((t) => t === "Summary").length).toBe(1);
});
