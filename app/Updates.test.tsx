// Settings ▸ General ▸ Updates, on the fake core: with one found or downloaded, looking for a newer one is still there.
import { expect, open, test } from "nsh/test";

const OPTS = { platform: "macos", width: 1180, height: 820 } as const;

test("with an update found or ready, Check for Updates stays and finds the newer one", async () => {
  const app = await open("test/MachinesHarness.tsx", OPTS);
  await app.waitFor("text:buildbox");
  await app.press("Play update found");
  await app.waitFor("text:Version 0.18.140 is available");
  expect(app.shows("label:Update")).toBe(true);
  await app.press("Play update ready");
  await app.waitFor("label:Restart to Update");
  expect(app.shows("label:Check for Updates")).toBe(true);
  await app.press("label:Check for Updates");
  await app.waitFor("text:Version 0.18.141 is available");
  // While it downloads there is nothing to press.
  await app.press("Play update downloading");
  await app.waitUntil(() => !app.shows("label:Check for Updates"));
});
