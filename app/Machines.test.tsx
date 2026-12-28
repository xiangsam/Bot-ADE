import { expect, open, test } from "nsh/test";
import { choose, offers } from "./test/choose";

const OPTS = { platform: "macos", width: 700, height: 640 } as const;
const called = (app: { texts(): string[] }, m: string) => app.texts().some((t) => t.startsWith("calls: ") && t.split(" ").includes(m));

test("the pane lists this Mac and buildbox, with its state; keys and relay behind Details", async () => {
  const app = await open("test/MachinesHarness.tsx", OPTS);
  await app.waitFor("text:buildbox");
  const texts = app.texts();
  expect(texts).toContain("Machines");
  expect(texts).toContain("Studio");
  expect(texts).toContain("This Mac");
  expect(texts).toContain("Online · 42 ms");
  expect(texts).toContain("Linux x86_64 · core 0.16.81 · herdr-core 0.1.23");
  // No prose: the pane is its header and groups.
  expect(texts.some((t) => t.startsWith("Run agents on your other machines"))).toBe(false);
  // The keys and the relay wait behind Details, collapsed.
  expect(texts).not.toContain("sha256:9c1e5a7b");
  await app.press("Details for buildbox");
  const shown = app.texts();
  expect(shown).toContain("sha256:9c1e5a7b");
  expect(shown).toContain("sha256:41ab09ee");
  expect(shown).toContain("relay.example.net:7440 · E2EE over ws");
  // The M8 note, as the key's tooltip: local agents can read the keys.
  expect(app.shows("label:/Agents running on this Mac can read that file/")).toBe(true);
  // Online already: nothing to reconnect.
  await app.press("Actions for buildbox");
  expect(app.enabled("Reconnect")).toBe(false);
  expect(app.enabled("Rename…")).toBe(true);
});

test("Add Machine: paste a link, see its fingerprint, Add pairs and the machine is listed online", async () => {
  const app = await open("test/MachinesHarness.tsx", OPTS);
  await app.waitFor("text:buildbox");
  await app.press("Add Machine…");
  expect(app.texts()).toContain("Add Machine");
  // Nothing to add until a link parses.
  expect(app.enabled("Add")).toBe(false);
  await app.type("Pairing link", "ade://pair#lab");
  await app.waitFor("text:sha256:77d0c3aa");
  expect(app.texts()).toContain("relay.example.net:7440 · E2EE over ws");
  expect(app.texts()).toContain("lab");
  await app.press("Add");
  expect(called(app, "machines.pair")).toBe(true);
  // The sheet closes and the new machine is a card of its own, online.
  await app.waitFor("label:Machine lab, Online");
  expect(app.texts()).not.toContain("Add Machine");
});

test("each error kind shows its own words in the sheet", async () => {
  const app = await open("test/MachinesHarness.tsx", OPTS);
  await app.waitFor("text:buildbox");
  await app.press("Add Machine…");
  await app.type("Pairing link", "https://example.com");
  await app.waitFor("label:That isn't a pairing link. Paste the whole ade://pair#… line, from ade-core serve pair on the machine or Pair a Mac… on another Mac.");
  await app.clear("Pairing link");
  await app.type("Pairing link", "ade://pair#old");
  await app.waitFor("label:This link has expired. Make a new one where it came from.");
  expect(app.enabled("Add")).toBe(false);
  // A link that parses but was already used: the error comes from pairing.
  await app.clear("Pairing link");
  await app.type("Pairing link", "ade://pair#used");
  await app.waitFor("text:sha256:77d0c3aa");
  await app.press("Add");
  await app.waitFor("label:This link was already used. On the machine, run ade-core serve devices to see who paired.");
  // The sheet stays, for another link.
  expect(app.texts()).toContain("Add Machine");
});

test("Remove asks first; an offline machine stays as Removing… with the tombstone words", async () => {
  const app = await open("test/MachinesHarness.tsx", OPTS);
  await app.waitFor("text:buildbox");
  app.onDialog((d) => (d.title === "Remove buildbox?" ? "Remove" : null));
  await app.press("Actions for buildbox");
  await app.press("Remove…");
  const d = app.dialogs().find((x) => x.title === "Remove buildbox?");
  expect(d?.message).toContain("Revokes this Mac's access to buildbox");
  expect(called(app, "machines.remove")).toBe(true);
  await app.waitFor("text:Removing…");
  expect(app.shows("label:Waiting for buildbox to drop this Mac (up to 30 seconds). To cut it off now, run ade-core serve devices rm d_7f3a01bc there.")).toBe(true);
  // Nothing more to do with it from here.
  expect(app.shows("label:Actions for buildbox")).toBe(false);
});

test("pairing error texts and machine states, as words", async () => {
  const { pairErrorText, machineStateText, machineDotClass, tombstoneText } = await import("./src/features/Machines");
  const preview = { name: "lab", relay: { endpoint: "relay.example.net:7440", useTls: false }, fingerprint: "sha256:1", expMs: 0 };
  // A systemd install is started as one, not with a foreground `ade-core serve` beside it.
  expect(pairErrorText({ kind: "route_offline" })).toContain("`sudo systemctl start ade-core` (or `systemctl --user start ade-core`");
  expect(pairErrorText({ kind: "route_starting" })).toBe("The machine is just reconnecting to the relay. Try again in a few seconds.");
  // The core's own words for a link the machine hasn't let in yet.
  expect(pairErrorText({ kind: "link_pending", message: "The machine hasn't let this link in yet." })).toBe("The machine hasn't let this link in yet.");
  expect(pairErrorText({ kind: "relay_unreachable" }, preview)).toContain("at relay.example.net:7440");
  expect(pairErrorText({ kind: "identity_changed" })).toContain("Machine identity changed");
  expect(pairErrorText({ kind: "incompatible" }, preview)).toContain("Update Shepherd on lab");
  expect(pairErrorText({ kind: "unauthorized" })).toContain("refused this Mac");
  expect(pairErrorText({ message: "boom" })).toBe("boom");
  expect(machineStateText({ state: "connecting", name: "x" })).toBe("Connecting…");
  expect(machineStateText({ state: "offline", name: "x" })).toBe("Offline");
  expect(machineStateText({ state: "revoked", name: "x" })).toBe("Access revoked");
  expect(machineDotClass("online")).toBe("bg-success");
  expect(machineDotClass("connecting")).toBe("bg-warning");
  expect(machineDotClass("offline")).toBe("bg-faint");
  expect(machineDotClass("removing")).toBe("bg-faint");
  expect(tombstoneText({ slug: "x", name: "x", state: "removing", caps: { reveal: false, openIn: false, pickers: false, clipboard: false } })).toContain("devices rm d_…");
});

test("a revoked or out-of-date machine says why once, in red, not again in grey", async () => {
  const app = await open("test/MachinesHarness.tsx", OPTS);
  await app.waitFor("text:buildbox");
  await app.press("Play revoked");
  await app.waitFor("label:Machine buildbox, Access revoked");
  // Once, in red, with what brings it back (pairing again keeps it as buildbox).
  const why = "buildbox revoked this Mac's access. To use it again, pair it with a new link from the machine.";
  expect(app.texts().filter((t) => t.includes("revoked this Mac's access")).length).toBe(1);
  expect(app.texts()).toContain(why);
  await app.press("Play outdated");
  await app.waitFor("label:Machine buildbox, Needs an update");
  expect(app.texts().filter((t) => t === "Its core speaks protocol 1; this Mac's speaks 2.").length).toBe(1);
});

test("a long machine name gives way: its actions button stays on the pane", async () => {
  const app = await open("test/MachinesHarness.tsx", { ...OPTS, width: 560 });
  await app.waitFor("text:buildbox");
  await app.press("Play long name");
  await app.waitFor("label:Machine gpu-workstation-in-the-basement-rack-02, Online");
  const l = app.layout("Actions for gpu-workstation-in-the-basement-rack-02")!;
  expect(l.clipped).toBe(false);
  expect(l.x + l.width).toBeLessThanOrEqual(560);
  await app.press("Actions for gpu-workstation-in-the-basement-rack-02");
  expect(app.shows("Rename…")).toBe(true);
  expect(app.shows("Remove…")).toBe(true);
});

test("with nothing paired, one quiet line and no keys note; the Add Machine sheet doesn't promise 5 minutes", async () => {
  const app = await open("test/MachinesHarness.tsx", OPTS);
  await app.waitFor("text:buildbox");
  await app.press("Play alone");
  await app.waitFor("text:No other machines");
  expect(app.shows("label:/machines\\.json/")).toBe(false);
  await app.press("Add Machine…");
  expect(app.shows("label:Paste a link from ade-core serve pair on a Linux machine, or from Settings ▸ Machines ▸ Pair a Mac… on another Mac. A link works once, for a few minutes.")).toBe(true);
});

test("a machine's core older than this Mac's says so; newer, equal or unknown doesn't", async () => {
  const { coreBehind } = await import("./src/features/Machines");
  expect(coreBehind("0.16.95 (d00e70b)", "0.18.15 (1a2b3c4)")).toBe(true);
  expect(coreBehind("0.18.9", "0.18.15")).toBe(true);
  expect(coreBehind("0.18.15 (aaaaaaa)", "0.18.15 (bbbbbbb)")).toBe(false);
  expect(coreBehind("0.19.0", "0.18.15")).toBe(false);
  expect(coreBehind("0.1.0", undefined)).toBe(false);
  expect(coreBehind(undefined, "0.18.15")).toBe(false);
});

test("Reconnect says Trying… once pressed; a machine that revoked this Mac can't be reconnected", async () => {
  const app = await open("test/MachinesHarness.tsx", OPTS);
  await app.waitFor("text:buildbox");
  await app.press("Play offline");
  await app.waitFor("label:/^Machine buildbox, Offline/");
  await app.press("Actions for buildbox");
  expect(app.enabled("Reconnect")).toBe(true);
  await app.press("Reconnect");
  await app.waitFor("text:Trying…");
  expect(called(app, "machines.reconnect")).toBe(true);
  await app.press("Play revoked");
  await app.waitFor("label:Machine buildbox, Access revoked");
  await app.press("Actions for buildbox");
  expect(app.enabled("Reconnect")).toBe(false);
});

test("a machine's core newer than this Mac's says to update Shepherd here", async () => {
  const { versionNote } = await import("./src/features/Machines");
  expect(versionNote("0.19.0", "0.18.15")).toBe(" (newer than this Mac's · update Shepherd here)");
  expect(versionNote("0.18.9", "0.18.15")).toBe(" (older than this Mac's)");
  expect(versionNote("0.18.15", "0.18.15")).toBe("");
  expect(versionNote("0.18.15", undefined)).toBe("");
});

test("a machine removed while out of reach stays listed with the command that revokes this Mac there", async () => {
  const app = await open("test/MachinesHarness.tsx", OPTS);
  await app.waitFor("text:buildbox");
  await app.press("Play pending revoke");
  await app.waitFor("label:Not yet revoked on buildbox");
  expect(app.texts()).toContain("ade-core serve devices rm d_41ab09ee");
  expect(app.enabled("Copy Command")).toBe(true);
  await app.press("Dismiss");
  expect(called(app, "machines.dismissRevoke")).toBe(true);
  await app.waitUntil(() => !app.texts().includes("ade-core serve devices rm d_41ab09ee"));
});

test("Settings ▸ Agents: Snooze idle agents, after 4 hours unless changed; Off, 1 hour or 1 day are kept", async () => {
  const app = await open("test/MachinesHarness.tsx", OPTS);
  await app.waitFor("text:buildbox");
  await app.press("Play agents pane");
  await app.waitFor("text:Snooze idle agents");
  expect(app.texts()).toContain("After 4 hours");
  // What snoozing does is the row's tooltip, not a footnote.
  expect(app.texts().some((t) => t.startsWith("Its CLI is stopped to save memory."))).toBe(false);
  expect(app.shows("label:/^Its CLI is stopped to save memory\\./")).toBe(true);
  await app.press("label:Snooze idle agents");
  offers(app, "Off", "After 1 hour", "After 4 hours", "After 1 day");
  await choose(app, "After 1 hour");
  await app.waitFor("text:After 1 hour");
  expect(app.texts()).toContain(`prefs: ${JSON.stringify({ snoozeIdleMinutes: 60 })}`);
  await app.press("label:Snooze idle agents");
  await choose(app, "Off");
  await app.waitFor("text:Off");
  expect(app.texts()).toContain(`prefs: ${JSON.stringify({ snoozeIdleMinutes: 0 })}`);
});

test("Settings ▸ Shepherd: a profile runs a model of buildbox's own there; this Mac's stays as it was", async () => {
  const app = await open("test/MachinesHarness.tsx", OPTS);
  await app.waitFor("text:buildbox");
  await app.press("Play shepherd pane");
  await app.waitFor("label:/^Main work on buildbox: Same as this Mac\\. Change$/");
  await app.press("label:/^Main work on buildbox: Same as this Mac\\. Change$/");
  // buildbox's list, with the model only it has.
  await choose(app, "Box Coder");
  await app.waitFor("label:/^Main work on buildbox: Box Coder\\. Change$/");
  const prefs = () => JSON.parse(app.texts().find((t) => t.startsWith("prefs: "))!.slice(7));
  const main = prefs().workerProfiles.find((x: any) => x.id === "standard");
  expect(main.machines).toEqual({ buildbox: { model: "box-coder" } });
  expect(main.model).toBe(undefined);
  // Back to the same as this Mac: nothing kept for buildbox.
  await app.press("label:/^Main work on buildbox: Box Coder\\. Change$/");
  await choose(app, "Same as this Mac");
  await app.waitFor("label:/^Main work on buildbox: Same as this Mac\\. Change$/");
  expect(prefs().workerProfiles.find((x: any) => x.id === "standard").machines).toBe(undefined);
});

test("Settings ▸ Swarms: no roles to fill in; the models workers may also use, by machine", async () => {
  const app = await open("test/MachinesHarness.tsx", { ...OPTS, height: 1400 });
  const prefs = () => JSON.parse(app.texts().find((t) => t.startsWith("prefs: "))!.slice(7));
  await app.press("text:Swarms");
  await app.waitFor("text:Workers may also use, on this Mac");
  expect(app.texts().filter((t) => t === "No other models").length).toBeGreaterThan(1);
  expect(app.texts().some((t) => /Builder|Researcher|Verifier/.test(t))).toBe(false);
  // buildbox's list, with the model only it has.
  await app.press("label:On buildbox: Add Model");
  // Typed: a CLI's name finds all of its models.
  await app.type("label:Filter models", "claude");
  await choose(app, "Box Coder");
  // It stays open, to pick several.
  offers(app, "Box Coder");
  await app.waitUntil(() => !!prefs().swarmModels?.buildbox);
  expect(Object.keys(prefs().swarmModels)).toEqual(["buildbox"]);
  expect(prefs().swarmModels.buildbox[0].model).toBe("box-coder");
  await app.keyboard.press("Escape");
  await app.press("label:Remove Box Coder");
  await app.waitUntil(() => !prefs().swarmModels);
});

test("Settings ▸ Swarms: the most workers at a time, by machine; one with an older core says it has 12", async () => {
  const app = await open("test/MachinesHarness.tsx", { ...OPTS, height: 1400 });
  const prefs = () => JSON.parse(app.texts().find((t) => t.startsWith("prefs: "))!.slice(7));
  await app.press("text:Swarms");
  await app.waitFor("label:Most workers at a time on buildbox: 12. Change");
  await app.press("label:Most workers at a time on buildbox: 12. Change");
  await choose(app, "24");
  await app.waitFor("label:Most workers at a time on buildbox: 24. Change");
  await app.waitFor("label:Most workers at a time on This Mac: 12. Change");
  expect(prefs().swarmWorkers).toEqual({ buildbox: 24 });
  // (An older core: said only where another number was chosen.)
  expect(app.texts()).toContain("12 until its core is updated");
  // Back to 12: said, not left out, so the machine hears it.
  await app.press("label:Most workers at a time on buildbox: 24. Change");
  await choose(app, "12");
  await app.waitUntil(() => prefs().swarmWorkers.buildbox === 12);
  expect(app.texts().includes("12 until its core is updated")).toBe(false);
});

test("Add Model: Return takes the first match, a pick doesn't move the list, and at 12 it says so, typed in or not", async () => {
  const app = await open("test/MachinesHarness.tsx", { ...OPTS, height: 1400 });
  const prefs = () => JSON.parse(app.texts().find((t) => t.startsWith("prefs: "))!.slice(7));
  const picked = () => (prefs()?.swarmModels?.buildbox ?? []).map((m: any) => m.model);
  await app.press("text:Swarms");
  const add = "label:On buildbox: Add Model";
  await app.waitFor(add);
  await app.press(add);
  // Nothing typed: Return chooses nothing.
  await app.type("label:Filter models", "");
  await app.keyboard.press("Enter");
  expect(picked()).toEqual([]);
  await app.type("label:Filter models", "box");
  await app.keyboard.press("Enter");
  await app.waitUntil(() => picked().length === 1);
  expect(picked()).toEqual(["box-coder"]);
  // The field keeps the keys: Return again takes it back, and once more.
  await app.keyboard.press("Enter");
  await app.waitUntil(() => picked().length === 0);
  await app.keyboard.press("Enter");
  await app.waitUntil(() => picked().length === 1);
  // Its row is under the control, not over it.
  const t = app.texts(), at = t.lastIndexOf("On buildbox");
  expect(t.indexOf("Add Model", at)).toBeLessThan(t.indexOf("Box Coder", at));
  // What acts on the list stays, whatever is typed.
  await app.type("label:Filter models", "nothing like it");
  await app.waitFor("text:No matches");
  offers(app, "Refresh Model List");
  await app.keyboard.press("Escape");
  await app.press(add);
  for (const m of ["deepseek-flash", "deepseek-pro", "kimi-k3", "glm-5", "qwen-4-max", "qwen-4-coder", "minimax-m3", "gpt-5.5", "gpt-5.5-mini", "gemini-3-pro", "gemini-3-flash"]) await choose(app, m, 0);
  await app.waitUntil(() => picked().length === 12);
  await app.waitFor("text:12 at most: remove one to add another");
  await app.type("label:Filter models", "grok");
  await app.waitFor("text:12 at most: remove one to add another");
  await app.keyboard.press("Enter");
  expect(picked().length).toBe(12);
  // The first match can't be chosen (gpt-5.5 off, its mini on): the mini isn't taken off in its place.
  await app.keyboard.press("Escape");
  await app.press("label:Remove gpt-5.5");
  await app.press(add);
  await choose(app, "grok-5", 0);
  await app.waitUntil(() => picked().includes("grok-5"));
  await app.type("label:Filter models", "gpt");
  await app.keyboard.press("Enter");
  await app.wait(100);
  expect(picked()).toContain("gpt-5.5-mini");
  expect(picked().length).toBe(12);
});

test("Your other Macs: on asks for a relay the first time; a link to copy; a paired Mac is listed and removed", async () => {
  const app = await open("test/MachinesHarness.tsx", { ...OPTS, height: 900 });
  await app.waitFor("text:Your other Macs");
  expect(app.enabled("Pair a Mac…")).toBe(false);
  // Pressed again with nothing typed, the questions go away.
  await app.press("label:Let your other Macs use this Mac");
  expect(app.enabled("Turn On")).toBe(false);
  await app.press("label:Let your other Macs use this Mac");
  expect(app.shows("label:Relay address")).toBe(false);
  await app.press("label:Let your other Macs use this Mac");
  await app.type("Relay address", "relay.example.net:7440");
  await app.type("Operator token", "tok");
  await app.press("Turn On");
  await app.waitFor("text:Ready for your other Macs");
  expect(app.shows("label:Relay address")).toBe(false);
  await app.press("Play mac paired soon");
  await app.press("Pair a Mac…");
  await app.waitFor("text:sha256:77aa10bc");
  expect(app.enabled("Copy Link")).toBe(true);
  await app.waitUntil(() => !app.shows("text:sha256:77aa10bc"));
  await app.waitFor("label:Mac Air, Online");
  await app.press("Remove…");
  await app.waitUntil(() => app.dialogs().length > 0);
});

test("pairing with another Mac: its errors speak of that Mac, not of a command", async () => {
  const { pairErrorText, tombstoneText } = await import("./src/features/Machines");
  const mac = { name: "Air", relay: { endpoint: "r:1", useTls: false }, fingerprint: "f", expMs: 0, kind: "mac" as const };
  for (const kind of ["link_used", "link_pending", "route_offline", "unauthorized"]) expect(pairErrorText({ kind }, mac)).not.toContain("ade-core");
  expect(pairErrorText({ kind: "own_link", message: "This link is this Mac's own." }, mac)).toBe("This link is this Mac's own. Paste it in Shepherd on your other Mac.");
  expect(tombstoneText({ name: "Air", mac: true } as any)).not.toContain("ade-core");
});

test("a token the relay refuses is asked for again, right there; Escape closes the pairing sheet, not Settings", async () => {
  const app = await open("test/MachinesHarness.tsx", { ...OPTS, height: 900 });
  await app.waitFor("text:Your other Macs");
  await app.press("Play mac refused");
  await app.waitFor("text:The relay refused the token. Enter its operator token again.");
  expect(app.enabled("Save")).toBe(false);
  await app.type("Operator token", "right");
  await app.press("Save");
  await app.waitFor("text:Ready for your other Macs");
  expect(app.shows("label:Operator token")).toBe(false);
  await app.press("Pair a Mac…");
  await app.waitFor("text:sha256:77aa10bc");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("text:sha256:77aa10bc"));
  expect(app.shows("text:Your other Macs")).toBe(true);
});

test("an address that is wrong can be put right where it was typed, with the token kept", async () => {
  const app = await open("test/MachinesHarness.tsx", { ...OPTS, height: 900 });
  await app.waitFor("text:Your other Macs");
  await app.press("Play relay away");
  await app.waitFor("text:Can't reach the relay at relay.exmple.net:7440. Still trying…");
  expect(app.enabled("Save")).toBe(false);
  // Return with nothing changed does nothing: the fields stay.
  await app.submit("Relay address");
  expect(app.shows("label:Relay address")).toBe(true);
  await app.press("Play too often");
  await app.waitFor("text:Too many tries. The relay lets this Mac try again in a few minutes.");
  await app.press("Play not a relay");
  await app.waitFor("text:That address isn't a Shepherd relay.");
  await app.clear("Relay address");
  await app.type("Relay address", "relay.example.net:7440");
  expect(app.enabled("Save")).toBe(true);
  await app.press("Save");
  await app.waitFor("text:Ready for your other Macs");
  await app.waitUntil(() => !app.shows("label:Relay address"));
});
