// Links in replies open files, the Inbox pages back, and Settings doesn't cost what was typed.
import { expect, open, test, type App } from "nsh/test";

const OPTS = { platform: "macos", width: 1100, height: 760 } as const;
const line = (app: App, k: string) => app.texts().find((t) => t.startsWith(`${k}: `)) ?? "";

test("a link a reply wrote to a file opens it, one just made too; a missing one says so", async () => {
  const app = await open("test/LinksHarness.tsx", OPTS);
  await app.waitFor("Do login");
  await app.press("Do login");
  await app.waitFor("text:NEWFILE");
  await app.press("text:NEWFILE");
  await app.waitUntil(() => line(app, "sheet") === "sheet: a1 src/new.ts 1");
  await app.keyboard.press("escape");
  await app.waitUntil(() => line(app, "sheet").startsWith("sheet: none"));
  await app.press("text:GONEFILE");
  await app.waitFor("text:There is no file src/gone.ts.");
  await app.keyboard.press("escape");
  await app.waitUntil(() => line(app, "sheet").startsWith("sheet: none"));
  // Outside the project, and one git ignores: the account's permissions decide, not Shepherd.
  await app.press("text:OUTSIDE");
  await app.waitUntil(() => line(app, "sheet") === "sheet: a1 /Users/me/notes/plan.md 3");
  await app.keyboard.press("escape");
  await app.waitUntil(() => line(app, "sheet").startsWith("sheet: none"));
  await app.press("text:~/other/log.txt");
  await app.waitUntil(() => line(app, "sheet").startsWith("sheet: a1 ~/other/log.txt"));
});

test("Shepherd's Inbox: its worker's file opens; the messages before the ones held page in", async () => {
  const app = await open("test/LinksHarness.tsx", OPTS);
  await app.waitFor("Do bot");
  await app.press("Do bot");
  await app.waitFor("text:Old reply 29");
  await app.waitFor("text:WORKERFILE");
  await app.press("text:WORKERFILE");
  await app.waitUntil(() => line(app, "sheet").startsWith("sheet: a1 src/new.ts"));
});

test("the start screen's message is kept over Settings; New Agent comes out from behind it", async () => {
  const app = await open("test/LinksHarness.tsx", OPTS);
  await app.waitFor("Do settings");
  const field = "First message for Claude Code";
  await app.type(field, "Fix the parser");
  await app.press("Do settings");
  await app.waitUntil(() => line(app, "settings") === "settings: true");
  await app.press("Do new agent");
  await app.waitUntil(() => line(app, "settings") === "settings: false");
  expect(app.value(field)).toBe("Fix the parser");
});

test("an answer being typed stays when the same card is sent again", async () => {
  const app = await open("./test/PromptCardHarness.tsx", { platform: "macos", width: 900, height: 700 } as any);
  await app.press("label:Typed-answer card");
  await app.press("label:Type something else");
  await app.type("label:Your answer (Type something else)", "Green 2");
  await app.press("label:Typed-answer card");
  expect(app.value("Your answer (Type something else)")).toBe("Green 2");
});
