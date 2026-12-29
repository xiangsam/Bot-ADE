// Answering an agent: a permission's answers side by side only where they are beyond doubt, a long command
// folded, a typed answer alone with the keyboard, and the next one that waits.
import { expect, open, test } from "nsh/test";
import { approvalOf, shortCommand } from "./src/lib/approve";
import type { PromptCard } from "./src/lib/types";

const card = (...labels: string[]): PromptCard => ({ question: "Run this command?", options: labels.map((label, i) => ({ label, keys: [String(i + 1)] })) });

test("yes, always and no as each CLI words them stand side by side; anything else keeps its rows", () => {
  const claude = approvalOf(card("Yes", "Yes, and don't ask again for npm test commands in /Users/me/app", "No, and tell Claude what to do differently (esc)"), "command")!;
  expect([claude.allow.keys, claude.always!.keys, claude.deny.keys, claude.scope]).toEqual([["1"], ["2"], ["3"], "Don't ask again for npm test commands in /Users/me/app"]);
  const codex = approvalOf(card("Yes, proceed (y)", "Yes, and don't ask again for commands that start with `npm test` (p)", "No, and tell Codex what to do differently (esc)"), "command")!;
  expect([codex.allow.keys, codex.scope, codex.deny.keys]).toEqual([["1"], "Don't ask again for commands that start with `npm test`", ["3"]]);
  expect(approvalOf(card("Yes", "Yes, allow all edits during this session (shift+tab)", "No"), "edit")!.scope).toBe("Allow all edits during this session");
  expect(approvalOf({ ...card("Allow", "Deny"), question: "Allow this tool?" }, "permission")!.always).toBe(undefined);
  // A row the CLI's screen broke in two: said whole.
  const wrapped = card("Yes, proceed (y)", "Yes, and don't ask again for commands that start with `git push", "No, and tell Codex what to do differently (esc)");
  wrapped.options[1].detail = "--force origin` (p)";
  expect(approvalOf(wrapped, "command")!.scope).toBe("Don't ask again for commands that start with `git push --force origin`");
  // Something said beside a plain yes is for the user to read: the CLI's own rows.
  const noted = card("Yes", "No");
  noted.options[0].detail = "and delete the branch";
  expect(approvalOf(noted, "command")).toBe(undefined);
  expect(approvalOf({ ...card("Yes", "No"), question: "Should I keep the old database?" }, "permission")).toBe(undefined);
  expect(approvalOf({ ...card("Yes", "No"), question: "Allow access to the Downloads folder?" }, "permission")!.allow.keys).toEqual(["1"]);
  // An answer it doesn't know, two that say yes, no way to refuse, a question, or a folder to trust.
  expect(approvalOf(card("Yes", "Yes, and switch to auto mode", "No"), "command")).toBe(undefined);
  expect(approvalOf(card("Yes", "Allow", "No"), "command")).toBe(undefined);
  expect(approvalOf(card("Yes", "Yes, and don't ask again"), "command")).toBe(undefined);
  expect(approvalOf(card("Yes", "No"), "question")).toBe(undefined);
  expect(approvalOf(card("Yes", "No"), "trust")).toBe(undefined);
  expect(approvalOf({ ...card("Yes", "No"), submit: { label: "Submit", keys: ["enter"] } }, "command")).toBe(undefined);
});

test("a long command shows its first lines, and how many there are", () => {
  expect(shortCommand("$ npm test")).toBe(undefined);
  const long = shortCommand(Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n"))!;
  expect([long.lines, long.head.split("\n").length]).toEqual([40, 12]);
});

test("Allow answers with the CLI's own option; then the next one that waits is a tap away", async () => {
  const app = await open("test/CrewHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:2 need you. Show");
  await app.waitFor("text:Needs You");
  await app.press("label:/^Rebuild the archive/");
  await app.waitFor("label:The agent asks");
  expect(app.texts()).toContain("Deny");
  expect(app.texts()).toContain("Always");
  expect(app.shows("label:/^Next: /")).toBe(false);
  // (VoiceOver hears the CLI's whole words.)
  await app.press("label:Yes");
  await app.waitFor("label:Next: Ship relay 1.4, Which region first?");
  await app.press("label:/^Next: /");
  await app.waitFor("text:Which region first?");
  await app.waitFor("label:Europe");
});
