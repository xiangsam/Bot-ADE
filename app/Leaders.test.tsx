// A project's leader on another machine: its own thread beside this Mac's of the same name, on the fake core.
import { expect, open, test } from "nsh/test";

const OPTS = { platform: "macos", width: 1180, height: 820 } as const;

test("a leader on another machine: its chat opens its workers, and its notes and instructions are that project's", async () => {
  const app = await open("test/RemoteAgentHarness.tsx", OPTS);
  await app.waitFor("text:Port the parser");
  await app.press("Play leader");
  // Its chat calls the worker by its id there.
  await app.waitFor("text:/^From the code · /");
  expect(app.texts().some((t) => t.includes("config.ts"))).toBe(true);
  expect(app.shows("label:/^From the code: Where is the port set\\?\\. Open the worker/")).toBe(true);
  // Beside it: its own worker, and not the one of this Mac's #app.
  await app.waitFor("label:/^Change the port/");
  expect(app.shows("label:/^How does syncing work/")).toBe(false);
  // Two threads called app, each its own.
  expect(app.count("label:/^app, Project thread/")).toBe(2);
  await app.press("label:Notes");
  await app.waitFor("text:/The port stays 80 on buildbox/");
  expect(app.texts().some((t) => t.includes("buildbox:app"))).toBe(false);
  await app.press("label:Instructions");
  await app.waitUntil(() => app.value("Instructions") === "Branch from release.");
});
