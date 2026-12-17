import { expect, open, test } from "nsh/test";

test("↑ in an empty composer walks back through sent prompts; ↓ comes forward to empty", async () => {
  const app = await open("test/ComposerHarness.tsx", { platform: "macos", width: 640, height: 360 });
  await app.type("Message", "x");
  await app.clear("Message");
  await app.keyboard.press("up");
  expect(app.value("Message")).toBe("third prompt");
  await app.keyboard.press("up");
  expect(app.value("Message")).toBe("second\nhas two lines");
  await app.keyboard.press("down");
  expect(app.value("Message")).toBe("third prompt");
  await app.keyboard.press("down");
  expect(app.value("Message")).toBe("");
  // An input method composing in the empty field keeps ↑ ↓ for its candidates.
  await app.compose("Message", "ni");
  await app.keyboard.press("up");
  // macOS shows the marked "ni" in the value, headless doesn't: either way no prompt came back.
  expect(["", "ni"]).toContain(app.value("Message"));
  await app.compose("Message", "");
  await app.clear("Message");
  // A typed draft keeps ↑ for the caret.
  await app.type("Message", "draft");
  await app.keyboard.press("up");
  expect(app.value("Message")).toBe("draft");
});

test("a long paste becomes an attachment, a short one goes into the field", async () => {
  const app = await open("test/ComposerHarness.tsx", { platform: "macos", width: 640, height: 360 });
  await app.paste("Message", { text: "short" });
  expect(app.value("Message")).toBe("short");
  await app.clear("Message");
  await app.paste("Message", { text: "line\n".repeat(7000) });
  expect(app.value("Message")).toBe("");
  expect(app.texts()).toContain("Attached the paste as a text file");
  await app.press("Paste as Text");
  expect(app.value("Message")).toBe("line\n".repeat(7000));
});
