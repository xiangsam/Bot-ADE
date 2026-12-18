import { expect, open, test } from "nsh/test";

test("the terminal font: the system's, the installed monospaced fonts, or any name typed in; and its size", async () => {
  const app = await open("test/TerminalFontHarness.tsx", { platform: "macos", width: 640, height: 420 });
  expect(app.texts()).toContain("SF Mono");
  expect(app.texts()).toContain("font: system · size: 12");
  await app.press("Terminal font: SF Mono. Change");
  expect(app.texts()).toContain("System (SF Mono)");
  expect(app.texts()).toContain("JetBrains Mono");
  await app.press("JetBrains Mono");
  expect(app.texts()).toContain("font: JetBrains Mono · size: 12");
  await app.press("Terminal font: JetBrains Mono. Change");
  await app.press("Other…");
  await app.type("Terminal font name", "Sarasa Mono SC");
  await app.submit("Terminal font name");
  expect(app.texts()).toContain("font: Sarasa Mono SC · size: 12");
  await app.press("Terminal font size");
  await app.press("14 pt");
  expect(app.texts()).toContain("font: Sarasa Mono SC · size: 14");
});
