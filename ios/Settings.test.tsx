// Settings on the fake Mac (test/fake-mac.ts): the paired Mac's name, fingerprint and relay, and
// Forget This Mac, which deletes the keys and goes back to the welcome screen.
import { expect, open, test, type App } from "nsh/test";

const readout = (app: App, name: string) => (app.texts().find((t) => t.startsWith(`${name}: `)) ?? "").slice(name.length + 2);

test("the paired Mac, then Forget This Mac", async () => {
  const app = await open("test/PairedHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.press("label:Settings");
  await app.waitFor("label:Paired Macs");
  // Only what one changes: the rest is on the Mac's own page.
  expect(app.texts().some((t) => t.startsWith("5164"))).toBe(false);
  await app.press("label:Studio, Online");
  await app.waitFor("label:Pairing");
  expect(app.texts()).toContain("relay.example.net:7440");
  expect(app.texts()).toContain("End-to-end encrypted: the relay can't read it.");
  expect(app.texts().some((t) => t.startsWith("5164 3eac 9777 b63a"))).toBe(true);
  expect(app.texts()).toContain("d_0a1b2c3d");
  expect(app.texts()).toContain("Online");
  // Cancelled first: nothing happens.
  app.onDialog(() => "Cancel");
  await app.press("Forget This Mac");
  expect(readout(app, "vault")).toBe("Studio");
  app.onDialog(() => "Forget");
  await app.press("Forget This Mac");
  await app.waitFor("text:Scan QR Code");
  expect(readout(app, "vault")).toBe("none");
});

test("notifications are one choice: none, what needs you, or everything", async () => {
  const app = await open("test/SettingsHarness.tsx");
  const wants = () => JSON.parse(readout(app, "wants"));
  await app.press("label:Settings");
  await app.waitFor("label:Everything");
  await app.press("label:Needs You");
  await app.waitFor("text:Approvals, choices, errors and reminders.");
  expect(wants()).toEqual({ on: true, done: false, card: true });
  await app.press("label:Off");
  expect(wants().on).toBe(false);
  await app.press("label:Everything");
  expect(wants()).toEqual({ on: true, done: true, card: true });
  await app.press("label:Show on Lock Screen");
  expect(wants().card).toBe(false);
});

test("the number on the icon is who needs you, and goes when that is dealt with elsewhere", async () => {
  const app = await open("test/SettingsHarness.tsx");
  await app.waitFor("label:Connected to Studio");
  await app.waitUntil(() => /^[1-9]/.test(readout(app, "badge")));
  const before = Number(readout(app, "badge"));
  // Answered on the Mac, with a reply not read yet: that is no one who needs you.
  await app.press("label:Play answered on the Mac");
  await app.waitUntil(() => Number(readout(app, "badge")) === before - 1);
  // Home says the same.
  await app.waitUntil(() => (before - 1 ? app.shows(`label:${before - 1} ${before === 2 ? "needs" : "need"} you. Show`) : !app.shows("label:/need(s)? you\\. Show/")));
});
