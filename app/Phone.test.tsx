import { expect, open, test } from "nsh/test";

const OPTS = { platform: "macos", width: 700, height: 680 } as const;
const called = (app: { texts(): string[] }, m: string) => app.texts().some((t) => t.startsWith("calls: ") && t.split(" ").includes(m));
const setParams = (app: { texts(): string[] }) => JSON.parse(app.texts().find((t) => t.startsWith("params: "))!.slice("params: ".length));

test("off at first: the switch needs a relay and a token; a machine's relay is offered", async () => {
  const app = await open("test/PhoneHarness.tsx", OPTS);
  await app.waitFor("label:Phone access");
  expect(app.texts()).toContain("Phone");
  expect(app.texts()).toContain("Off");
  expect(app.enabled("Pair iPhone…")).toBe(false);
  // No prose; the machines' relay is one click away, and this Mac's key is a quiet row of Relay.
  expect(app.texts().some((t) => t.startsWith("Use Shepherd from your iPhone"))).toBe(false);
  expect(app.texts()).toContain("Use relay.example.net:7440");
  expect(app.texts()).toContain("This Mac's key");
  expect(app.texts()).toContain("sha256:5e1f00aa");
  expect(app.texts()).toContain("No paired phones");
  // Nothing set: the core says what's missing, and the switch stays off.
  await app.press("Phone access");
  await app.waitFor("text:Enter the relay's address and its operator token first.");
  expect(app.texts()).toContain("Off");
  // A bad address is the core's words too.
  await app.type("Relay address", "nope");
  await app.submit("Relay address");
  await app.waitFor("text:The relay's address is host:port, as in relay.example.net:7440.");
  // "Use relay…" takes the machines' relay, then goes; the token is typed once and never shown back.
  await app.press("Use relay.example.net:7440");
  await app.waitUntil(() => app.value("Relay address") === "relay.example.net:7440");
  expect(app.shows("Use relay.example.net:7440")).toBe(false);
  await app.type("Operator token", "op-secret-123");
  await app.submit("Operator token");
  await app.waitFor("label:Saved on this Mac. Enter a new one to replace it.");
  expect(app.value("Operator token")).toBe("");
  expect(app.texts().some((t) => t.includes("op-secret-123") && !t.startsWith("params: "))).toBe(false);
  await app.press("Phone access");
  await app.waitFor("text:Ready for your phone");
  expect(app.enabled("Pair iPhone…")).toBe(true);
  expect(setParams(app).at(-1)).toEqual({ enabled: true });
  expect(app.texts()).toContain("No paired phones");
});

test("Pair iPhone: the code, the key and a countdown; Copy Link only on a click; a pairing closes it", async () => {
  const app = await open("test/PhoneHarness.tsx", OPTS);
  await app.waitFor("label:Phone access");
  await app.press("Play ready");
  await app.waitFor("text:Ready for your phone");
  await app.press("Play paired soon");
  await app.press("Pair iPhone…");
  await app.waitFor("label:Pairing QR code");
  expect(called(app, "phone.pair")).toBe(true);
  expect(app.texts()).toContain("Pair iPhone");
  expect(app.texts()).toContain("sha256:5e1f00aa");
  await app.waitFor("label:Expires in 4:59");
  // The clipboard is the user's: written only by Copy Link.
  expect(app.clipboard()).toBe(null);
  await app.press("Copy Link");
  await app.waitUntil(() => app.clipboard() === "ade://pair#phone-test");
  // The phone scans it: the sheet says who, the phone is listed, and the sheet goes.
  await app.waitFor("text:Paired: Test iPhone", { timeout: 5_000 });
  await app.waitUntil(() => !app.shows("label:Pairing QR code") && !app.texts().includes("Pair iPhone"), { timeout: 3_000 });
  await app.waitFor("label:Phone Test iPhone, Online");
});

test("a paired phone shows when it was last seen; Remove… asks first, then it's gone", async () => {
  const app = await open("test/PhoneHarness.tsx", OPTS);
  await app.waitFor("label:Phone access");
  await app.press("Play ready");
  await app.waitFor("label:Phone Work iPhone, Last seen 2:02 PM");
  app.onDialog((d) => (d.title === "Remove Work iPhone?" ? "Remove" : null));
  await app.press("Remove…");
  const d = app.dialogs().find((x) => x.title === "Remove Work iPhone?");
  expect(d?.message).toContain("can't reach this Mac any more");
  expect(called(app, "phone.remove")).toBe(true);
  await app.waitUntil(() => !app.shows("label:Phone Work iPhone, Last seen 2:02 PM"));
  await app.waitFor("text:No paired phones");
});

test("phone words: states, dots and the countdown", async () => {
  const { phoneStateText, phoneDotClass, countdownText, phoneSeenText } = await import("./src/features/Phone");
  expect(phoneStateText({ state: "connected", enabled: true })).toBe("Ready for your phone");
  expect(phoneStateText({ state: "connecting", enabled: true })).toBe("Connecting to the relay…");
  expect(phoneStateText({ state: "refused", enabled: true })).toBe("The relay refused this Mac");
  expect(phoneStateText({ state: "connected", enabled: false })).toBe("Off");
  expect(phoneDotClass({ state: "connected", enabled: true })).toBe("bg-success");
  expect(phoneDotClass({ state: "displaced", enabled: true })).toBe("bg-destructive");
  expect(phoneDotClass({ state: "off", enabled: false })).toBe("bg-faint");
  expect(countdownText(300_000)).toBe("5:00");
  expect(countdownText(299_001)).toBe("5:00");
  expect(countdownText(59_000)).toBe("0:59");
  expect(countdownText(-5)).toBe("0:00");
  expect(phoneSeenText({ id: "d", name: "x", fingerprint: "f", addedMs: 0, online: false })).toBe("Never connected");
});
