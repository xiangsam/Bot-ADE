// Stop pressed around a send, or twice; and a question's card right after an answer.
import { expect, open, test, type App } from "nsh/test";

const start = () => open("test/StopHarness.tsx", { platform: "macos", width: 800, height: 600 });
const calls = (app: App) => app.texts().find((t) => t.startsWith("calls: "))!.split(" ").slice(1).filter(Boolean);
const stopping = (app: App) => app.texts().includes("stopping: true");
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("Stop pressed while a message is on its way: over when the send fails, and says so when the agent works on", async () => {
  const app = await start();
  await app.press("label:Send");
  await app.press("label:Stop");
  // (An update of the agent, still idle, isn't the end of it.)
  await app.press("label:Goes idle");
  expect(stopping(app)).toBe(true);
  await app.press("label:Send fails");
  await app.waitUntil(() => !stopping(app));
  await app.press("label:Send");
  await app.press("label:Stop");
  await app.press("label:Send arrives");
  await app.waitUntil(() => calls(app).includes("interrupt"));
  expect(stopping(app)).toBe(true);
  await app.press("label:Still working");
  await app.waitUntil(() => !stopping(app));
  await app.waitFor("text:/Fixture is still working/");
  expect(calls(app).filter((c) => c === "interrupt").length).toBe(1);
});

test("an earlier Stop's timer doesn't end the next one", async () => {
  const app = await start();
  await app.press("label:Stop");
  await app.press("label:Stopped");
  // Its turn ends, the next begins, and Stop is pressed again: all within the first one's 1.5 s.
  await app.press("label:Goes idle");
  await app.waitUntil(() => !stopping(app));
  await app.press("label:Works");
  await app.press("label:Stop");
  await app.waitUntil(() => calls(app).filter((c) => c === "interrupt").length === 2);
  await wait(1600);
  expect(stopping(app)).toBe(true);
  await app.press("label:Stop");
  expect(calls(app).filter((c) => c === "interrupt").length).toBe(2);
});

test("a second press on Yes isn't the next question's answer; a moment later it is", async () => {
  const app = await start();
  const keys = () => calls(app).filter((c) => c.startsWith("keys:"));
  await app.press("label:Yes");
  await app.press("label:Next question");
  await app.waitFor("text:Run rm?");
  await app.keyboard.press("1");
  await wait(100);
  expect(keys()).toEqual(["keys:1:Run_ls?"]);
  await wait(800);
  await app.press("label:Yes");
  await app.waitUntil(() => keys().length === 2);
  expect(keys()[1]).toBe("keys:1:Run_rm?");
});

test("an answer being typed stays when only the hint is redrawn, and goes with another question", async () => {
  const app = await start();
  await app.press("label:Type something else");
  const field = () => app.shows("label:Your answer (Type something else)");
  await app.waitUntil(field);
  await app.type("Your answer (Type something else)", "ls -la");
  await app.press("label:New hint");
  await wait(100);
  expect(app.value("Your answer (Type something else)")).toBe("ls -la");
  await app.press("label:Next question");
  await app.waitFor("text:Run rm?");
  expect(field()).toBe(false);
});

test("Stop pressed over two sends goes out when either got there", async () => {
  const app = await start();
  await app.press("label:Send");
  await app.press("label:Send command");
  await app.press("label:Stop");
  await app.press("label:Send fails");
  expect(stopping(app)).toBe(true);
  await app.press("label:Send arrives");
  await app.waitUntil(() => calls(app).includes("interrupt"));
});

test("a card redrawn right after its answer doesn't shorten the pause before the next one", async () => {
  const app = await start();
  const keys = () => calls(app).filter((c) => c.startsWith("keys:"));
  await app.press("label:Yes");
  await app.press("label:Redrawn, then next");
  await app.press("label:Yes");
  await app.waitFor("text:Run rm?");
  await app.keyboard.press("1");
  await wait(100);
  expect(keys().filter((k) => k.includes("rm"))).toEqual([]);
});
