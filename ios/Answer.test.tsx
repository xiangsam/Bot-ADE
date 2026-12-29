// Answering an agent: a permission's answers side by side only where they are beyond doubt, a long command
// folded, a typed answer alone with the keyboard, and the next one that waits.
import { expect, open, test, type App } from "nsh/test";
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

test("the same words asked again are a new question: answerable, and answered as itself", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("Play asks again");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press("label:Deploy the site, Needs you");
  await app.waitFor("label:The agent asks");
  await app.press("label:Yes");
  const keys = () => JSON.parse(app.texts().find((t) => t.startsWith("keys: "))!.slice(6));
  await app.waitUntil(() => keys()?.ask === "first");
  // The next one, in the same words, comes in its place at once.
  await app.press("Play asks again");
  await app.waitUntil(() => app.enabled("label:Yes"));
  await app.press("label:Yes");
  await app.waitUntil(() => keys()?.ask === "second");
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

const readout = (app: App, name: string) => (app.texts().find((t) => t.startsWith(`${name}: `)) ?? "").slice(name.length + 2);
const answers = (app: App): string[] => JSON.parse(readout(app, "answers"));
const asking = async (play: string) => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:/^Agents(, needs you)?$/");
  await app.press(play);
  await app.press("label:Fix the login form, Needs you");
  await app.waitFor("label:The agent asks");
  return app;
};
const ticked = (app: App, label: string) => !!app.accessibility(`label:${label}`)?.selected;

test("a typed answer is kept for its question alone: over leaving the chat, not into the next one", async () => {
  const app = await asking("Play question 1");
  await app.press("label:Type something");
  await app.type("label:Your answer", "Meridian");
  await app.press("label:Home");
  await app.press("label:Fix the login form, Needs you");
  await app.waitFor("label:Your answer");
  expect(app.value("label:Your answer")).toBe("Meridian");
  // Asked something else: its own field is empty, and Send is off.
  await app.press("Play question 2");
  await app.waitFor("text:Question 2: a name?");
  expect(app.shows("label:Your answer")).toBe(false);
  await app.press("label:Type something");
  expect(app.value("label:Your answer")).toBe("");
  expect(app.enabled("label:Send Answer")).toBe(false);
  // Given, it is gone; one that didn't go stays.
  await app.type("label:Your answer", "Polaris");
  await app.press("Play the next fails");
  await app.press("label:Send Answer");
  await app.waitFor("text:Couldn't answer: Studio didn't answer in time");
  expect(app.value("label:Your answer")).toBe("Polaris");
  await app.press("label:Send Answer");
  await app.waitUntil(() => !app.shows("label:The agent asks"));
  await app.press("Play question 2");
  await app.press("label:Type something");
  expect(app.value("label:Your answer")).toBe("");
});

test("a tick shows at once and holds; pressed again it goes after the first; Submit after both", async () => {
  const app = await asking("Play choices");
  await app.press("Play slow answers");
  await app.press("label:Lint");
  expect(ticked(app, "Lint")).toBe(true);
  await app.press("label:Lint");
  expect(ticked(app, "Lint")).toBe(false);
  await app.wait(100);
  expect(answers(app)).toEqual(["Lint"]);
  await app.press("label:Types");
  expect(ticked(app, "Types")).toBe(true);
  await app.press("label:Submit");
  await app.waitUntil(() => answers(app).length === 4);
  expect([...answers(app)].sort()).toEqual(["Lint", "Lint", "Submit", "Types"]);
  expect(answers(app)[3]).toBe("Submit");
  await app.waitUntil(() => !app.shows("label:The agent asks"));
});

test("Submit pressed and the chat left at once: the ticks and it still go", async () => {
  const app = await asking("Play choices");
  await app.press("Play slow answers");
  await app.press("label:Lint");
  await app.press("label:Submit");
  await app.press("label:Home");
  await app.waitUntil(() => answers(app).length === 2);
  expect(answers(app)).toEqual(["Lint", "Submit"]);
});

test("a tick holds over the card's redraw, and goes back with a reason when it fails", async () => {
  const app = await asking("Play choices");
  await app.press("Play slow answers");
  await app.press("label:Tests");
  for (let i = 0; i < 30; i++) {
    expect(ticked(app, "Tests")).toBe(true);
    await app.wait(40);
  }
  await app.press("Play the next fails");
  await app.press("label:Types");
  expect(ticked(app, "Types")).toBe(true);
  await app.waitFor("text:Couldn't answer: Studio didn't answer in time");
  expect(ticked(app, "Types")).toBe(false);
  expect(ticked(app, "Tests")).toBe(true);
});
