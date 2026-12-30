// Shepherd's hello in the main chat (features/Greeting.tsx), on the fake core: once in a part of the day, a pat
// that stays with the face patted, and nothing with greetings off.
import { expect, open, test } from "nsh/test";

const OPTS = { platform: "macos", width: 1180, height: 760, clock: { time: new Date("2027-01-01T09:00:00") } } as any;

test("the main chat says the day's hello for a few seconds, and once", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play dream");
  await app.waitFor("text:Two pull requests wait for review.");
  await app.waitFor("text:Happy New Year");
  await app.clock!.runFor(9_000);
  expect(app.shows("text:Happy New Year")).toBe(false);
  // Another chat and back in the same morning: said already.
  await app.press("text:Fix the login form");
  await app.press("text:Shepherd");
  await app.clock!.runFor(3_000);
  expect(app.texts().some((t) => /^(Happy New Year|Good )/.test(t))).toBe(false);
});
