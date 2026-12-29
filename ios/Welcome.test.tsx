// Pairing on the fake Mac (test/fake-mac.ts): a pasted link's preview (name, fingerprint, relay),
// Pair, and the home screen after; a damaged link, an expired one and a used one say why; the
// Camera's `ade://` link opens the same preview.
import { expect, open, test, type App } from "nsh/test";

const b64url = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const link = (o: { pt?: string; exp?: number } = {}) =>
  "ade://pair#" +
  b64url(JSON.stringify({ v: 1, name: "Studio", sid: "S".repeat(43), dk: "A".repeat(43), relay: { endpoint: "relay.example.net:7440", useTls: false }, pt: o.pt ?? "pt-1", ct: "ct-1", exp: o.exp ?? Date.now() + 300_000 }));
const readout = (app: App, name: string) => (app.texts().find((t) => t.startsWith(`${name}: `)) ?? "").slice(name.length + 2);
// SHA-256 of the base64 of 32 zero bytes: what `ade-core` prints for that key.
const FP_START = "5164 3eac 9777 b63a";

test("paste a link, check the preview, pair, and land on Home", async () => {
  const app = await open("test/WelcomeHarness.tsx", { clipboard: link() });
  await app.waitFor("text:Scan QR Code");
  expect(app.shows("text:Paste Link")).toBe(true);
  await app.press("Paste Link");
  await app.waitFor("label:Pairing preview");
  expect(app.texts()).toContain("Studio");
  expect(app.texts()).toContain("relay.example.net:7440");
  expect(app.texts().some((t) => t.startsWith(FP_START))).toBe(true);
  expect(readout(app, "vault")).toBe("none");
  await app.press("Pair");
  await app.waitFor("label:Shepherd's threads");
  expect(readout(app, "paired")).toBe("Studio as iPhone");
  expect(readout(app, "vault")).toBe("Studio");
  await app.waitFor("label:Connected to Studio");
});

test("the page says how to scan; the Camera's link opens the preview, which counts down", async () => {
  const app = await open("test/WelcomeHarness.tsx");
  await app.waitFor("label:How to scan");
  expect(app.texts()).toContain("2. Point this iPhone's Camera at the code.");
  await app.openWithUrl(link());
  await app.waitFor("label:Pairing preview");
  expect(app.texts()).toContain("In 5 min");
  await app.press("Cancel");
  await app.waitFor("text:Paste Link");
  await app.openWithUrl(link({ exp: Date.now() + 4000 }));
  await app.waitFor("text:/^In [1-4] s$/");
  await app.waitFor("text:Expired");
});

test("a damaged, an expired and a used link each say why", async () => {
  const app = await open("test/WelcomeHarness.tsx", { clipboard: "https://example.com" });
  await app.waitFor("text:Paste Link");
  await app.press("Paste Link");
  await app.waitFor("text:That isn't a Shepherd pairing link.");
  await app.type("label:Pairing link", link({ exp: Date.now() - 1000 }));
  await app.submit("label:Pairing link");
  await app.waitFor("label:Pairing error");
  expect(app.texts().some((t) => t.startsWith("This link has expired"))).toBe(true);
  await app.clear("label:Pairing link");
  await app.type("label:Pairing link", link({ pt: "used" }));
  await app.submit("label:Pairing link");
  await app.waitFor("label:Pairing preview");
  await app.press("Pair");
  await app.waitFor("text:This link was already used. Show a new QR code on your Mac.");
  expect(readout(app, "vault")).toBe("none");
});
