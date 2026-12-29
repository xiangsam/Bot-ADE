import { expect, open, test } from "nsh/test";

const OPTS = { platform: "macos", width: 700, height: 680 } as const;
const callCount = (app: { texts(): string[] }, m: string) => (app.texts().find((t) => t.startsWith("calls: ")) ?? "").split(" ").filter((x) => x === m).length;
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

test("Alma's app: on over this network, its code, a new code only once confirmed, and a relay", async () => {
  const app = await open("test/PhoneHarness.tsx", OPTS);
  const sent = () => JSON.parse(app.texts().find((t) => t.startsWith("alma: "))!.slice("alma: ".length));
  await app.waitFor("label:Allow Alma's app");
  await app.waitUntil(() => app.value("This Mac's address") === "192.168.1.20");
  expect(app.enabled("Show Code…")).toBe(false);
  // A refused port stays typed, with the core's words under it.
  await app.clear("Port");
  await app.type("Port", "80");
  await app.submit("Port");
  await app.waitFor("text:The port is a number from 1024 to 65535.");
  await app.clear("Port");
  await app.type("Port", "7460");
  await app.submit("Port");
  await app.waitUntil(() => !app.shows("text:The port is a number from 1024 to 65535."));
  await app.press("Allow Alma's app");
  await app.waitUntil(() => app.enabled("Show Code…"));
  expect(sent().at(-1)).toEqual({ enabled: true });
  await app.press("Show Code…");
  await app.waitFor("label:Alma QR code");
  expect(app.clipboard()).toBe(null);
  // Cancelled: the code stays. Confirmed: another one.
  app.onDialog(() => "Cancel");
  await app.press("New Code…");
  expect(called(app, "alma.reset")).toBe(false);
  app.onDialog((d) => (d.title === "Make a new code?" ? "New Code" : null));
  await app.press("New Code…");
  await app.waitUntil(() => called(app, "alma.reset") && app.enabled("Copy Link"));
  await app.press("Copy Link");
  await app.waitUntil(() => app.clipboard() === "alma://connect?code=2");
  await app.press("Done");
  await app.waitUntil(() => !app.shows("label:Alma QR code"));
  // Over a relay: refused until it has an address, which the switch then takes along.
  // Chosen while it is on, the way in stays until there is an address.
  await app.press("Relay");
  await app.waitFor("label:Alma relay address");
  expect(sent().at(-1)).toEqual({ enabled: true });
  await app.press("Allow Alma's app");
  await app.waitUntil(() => !app.enabled("Show Code…"));
  await app.press("Allow Alma's app");
  await app.waitFor("text:Enter the relay's address first.");
  // Shepherd's own relay is one press away.
  await app.press("Use http://relay.example.net:7440");
  await app.waitUntil(() => app.value("Alma relay address") === "http://relay.example.net:7440");
  expect(sent().at(-1)).toEqual({ relay: "http://relay.example.net:7440", way: "relay" });
  await app.clear("Alma relay address");
  await app.type("Alma relay address", "https://relay.example.net");
  await app.type("Alma relay key", "relay-secret-9");
  await app.press("Allow Alma's app");
  await app.waitUntil(() => app.enabled("Show Code…"));
  expect(sent().some((p: any) => p.relay === "https://relay.example.net")).toBe(true);
  expect(app.value("Alma relay key")).toBe("");
  expect(JSON.stringify(sent())).toContain("relay-secret-9");
  // A saved key can go again; a new address wants the code scanned again.
  await app.press("Remove the relay key");
  await app.waitUntil(() => sent().at(-1).key === "");
  await app.waitUntil(() => app.texts().some((t) => t.includes("/etc/ade-relay/operator-token")));
  await app.clear("Alma relay address");
  await app.type("Alma relay address", "https://other.example.net");
  await app.submit("Alma relay address");
  await app.waitFor("text:Scan the code again on each phone.");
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

test("notifications: the certificate and its password, a test push, and taken out again", async () => {
  const app = await open("test/PhoneHarness.tsx", { ...OPTS, height: 1100 });
  await app.waitFor("text:Push certificate");
  await app.press("Choose…");
  await app.waitFor("label:Certificate password");
  await app.type("label:Certificate password", "wrong");
  await app.press("Use");
  await app.waitFor("text:The password doesn't open this file.");
  await app.clear("label:Certificate password");
  await app.type("label:Certificate password", "right");
  await app.press("Use");
  await app.waitFor("text:/^com.example.shepherd · until /");
  await app.press("Send a Test");
  await app.waitUntil(() => callCount(app, "phone.push") === 3);
  app.onDialog((d) => (d.title === "Remove the push certificate?" ? "Remove" : null));
  await app.press("label:Remove… >> nth=0");
  await app.waitFor("text:None");
});
