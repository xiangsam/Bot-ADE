// The Liquid Glass style (Settings ▸ Appearance ▸ Style): the chat runs on under what floats, and nothing is lost there.
import { expect, open, test, type App } from "nsh/test";

const top = (app: App, sel: string) => app.layout(sel)!.y;
const day = async () => {
  const app = await open("test/GlassHarness.tsx", { width: 1280, height: 820, platform: "macos" });
  await app.waitFor("id:chat-list");
  return app;
};
const style = async (app: App, name: "Standard" | "Liquid Glass") => {
  await app.press("label:Settings");
  await app.waitFor("label:Appearance");
  await app.press("label:Appearance");
  await app.press(`label:${name}`);
  await app.press("label:Back");
  await app.waitFor("id:chat-list");
};

test("in glass the chat begins at the window's top, under the toolbar, and a jump lands below it; back in Standard all is as it was", async () => {
  const app = await day();
  expect(top(app, "id:chat-list")).toBe(52);
  await style(app, "Liquid Glass");
  await app.waitUntil(() => top(app, "id:chat-list") === 0);
  await app.keyboard.press("ctrl+mod+up");
  await app.keyboard.press("ctrl+mod+up");
  await app.wait(900);
  const y = top(app, "text:Show me the hook again");
  expect(y > 52 && y < 300).toBe(true);
  await style(app, "Standard");
  await app.waitUntil(() => top(app, "id:chat-list") === 52);
});

test("Find stands over the chat in glass: it doesn't move, open or closed", async () => {
  const app = await day();
  await style(app, "Liquid Glass");
  await app.wait(600);
  const last = () => app.layout("text:Good. Now the sign-up form, the same way")!.y;
  const was = last();
  await app.keyboard.press("mod+f");
  await app.waitFor("label:Find in chat");
  await app.wait(400);
  expect(last()).toBe(was);
  await app.keyboard.press("escape");
  await app.wait(400);
  expect(last()).toBe(was);
});
