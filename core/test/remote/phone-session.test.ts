// The phone's standing connection (ios/src/remote/session.ts) when nobody says that it is dead: asked, and
// dialed again; and a relay that goes on refusing this device.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { memoryFrames, Tunnel as Mac } from "../../src/remote/tunnel.ts";
import { tick, until } from "./hubkit.ts";

const skip = existsSync(fileURLToPath(new URL("../../../ios/node_modules/@noble/curves", import.meta.url))) ? false : "the iPhone app's deps aren't installed (cd ios && npm ci)";

test("a link that looks alive is asked when the app comes back, and dialed again when nothing answers", { skip }, async () => {
  const { MacSession } = await import("../../../ios/src/remote/session.ts");
  const { Tunnel } = await import("../../../ios/src/remote/tunnel.ts");
  const [a, b] = memoryFrames();
  let mute = false;
  const mac = new Mac({ ...b, sendFrame: (t: string) => !mute && b.sendFrame(t), get bufferedAmount() { return 0; } } as any, { role: "daemon" });
  mac.onRequest(async (m) => (m === "tunnel.ping" ? { t: 0 } : null));
  const phone = new Tunnel(a as any, { pingMs: 60_000, deadMs: 120_000 } as any);
  let dials = 0;
  const s = new MacSession({ relay: { endpoint: "127.0.0.1:1", useTls: false } } as any, {
    open: async () => {
      dials++;
      throw Object.assign(new Error("no"), { kind: "relay_unreachable" });
    },
    tunnel: phone,
    timing: { checkMs: 60, baseBackoffMs: 20 },
  } as any);
  await until(() => s.status().state === "online");
  s.kick();
  await tick(120);
  assert.deepEqual([s.status().state, dials], ["online", 0], "it answered");
  // Slow, but rows come meanwhile: alive.
  mac.onRequest(async (m) => (m === "tunnel.ping" ? (await tick(90), { t: 0 }) : null));
  s.kick();
  await tick(30);
  mac.emit("agents", { agents: [] });
  await tick(200);
  assert.deepEqual([s.status().state, dials], ["online", 0], "slow isn't dead");
  // A row that lay here since before the phone slept, then nothing: dead.
  s.kick();
  await tick(10);
  mac.emit("agents", { agents: [] });
  await tick(10);
  mute = true;
  s.kick();
  await until(() => s.status().state === "offline", 2_000, "the dead link to be found out");
  s.close();
  mac.close(1000, "");
});
