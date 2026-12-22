import { test } from "node:test";
import assert from "node:assert/strict";
import { FrameDecoder, encodeFrame, HcClient, Kind } from "../src/hc.ts";

test("frames round-trip across chunk boundaries", () => {
  const a = encodeFrame(3, Kind.DATA, Buffer.from("hello"));
  const b = encodeFrame(0, Kind.CREDIT, Buffer.from([1, 0, 0, 0]));
  const all = Buffer.concat([a, b]);
  const d = new FrameDecoder();
  const got = [...d.push(all.subarray(0, 7)), ...d.push(all.subarray(7, 15)), ...d.push(all.subarray(15))];
  assert.equal(got.length, 2);
  assert.equal(got[0].channel, 3);
  assert.equal(got[0].payload.toString(), "hello");
  assert.equal(got[1].kind, Kind.CREDIT);
});

test("frames that come before their stream is registered (an attach's history) are handed over, not dropped", () => {
  const hc: any = new HcClient();
  const sent: Buffer[] = [];
  hc.write = (b: Buffer) => sent.push(b);
  // herdr-core's reply and the stream's first frames arrive together, before the caller registers.
  hc.onFrame(7, Kind.DATA, Buffer.from("history\r\n"));
  hc.onFrame(7, Kind.DATA, Buffer.from("screen"));
  const got: string[] = [];
  hc.registerStream(7, { onData: (b: Buffer) => got.push(b.toString()), onClose: () => {} });
  assert.deepEqual(got, ["history\r\n", "screen"]);
  // And credited, so herdr-core keeps streaming.
  assert.equal(sent.length, 2);
  // Later frames go straight through.
  hc.onFrame(7, Kind.DATA, Buffer.from("more"));
  assert.deepEqual(got.at(-1), "more");
});

test("herdr-core's version: older than Shepherd needs is refused, saying what to do; newer is fine", async () => {
  const { hcOlder, HC_MIN, HC_TOO_OLD, HC_MISSING } = await import("../src/hc.ts");
  assert.equal(hcOlder("0.1.22", "0.1.23"), true);
  assert.equal(hcOlder("hc 0.1.23", "0.1.23"), false);
  assert.equal(hcOlder("0.2.0", "0.1.23"), false);
  assert.equal(hcOlder("0.1.100", "0.1.23"), false);
  assert.equal(hcOlder(undefined, "0.1.23"), true);
  const { mkdtempSync, writeFileSync, chmodSync, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "fake-hc-"));
  try {
    // A herdr-core that answers hello (one JSON line) with the version given.
    const fake = (v: string) => {
      const f = join(dir, `hc-${v}`);
      writeFileSync(f, `#!${process.execPath}\nprocess.stdin.once("data", (b) => { const m = JSON.parse(String(b).split("\\n")[0]); process.stdout.write(JSON.stringify({ id: m.id, result: { version: "${v}", features: [] } }) + "\\n"); });\nsetTimeout(() => {}, 5000);\n`);
      chmodSync(f, 0o755);
      return f;
    };
    const old = new HcClient(fake("0.1.20"));
    await assert.rejects(old.connect(), (e: any) => e.kind === HC_TOO_OLD && e.message.includes(`needs ${HC_MIN}`) && e.message.includes("0.1.20"));
    assert.equal(old.closed, true);
    const ok = new HcClient(fake(HC_MIN));
    await ok.connect();
    assert.equal(ok.version, HC_MIN);
    ok.close();
    await assert.rejects(new HcClient(join(dir, "none")).connect(), (e: any) => e.kind === HC_MISSING);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("hc.install: herdr-core's installer, given Shepherd's version; one new enough is left alone", async () => {
  const { installHc, HC_INSTALLER } = await import("../src/hcinstall.ts");
  const { HC_PIN } = await import("../src/hc.ts");
  const calls: [string, string[], string | undefined][] = [];
  let version = "hc 0.1.20";
  const exec = async (bin: string, args: string[], o: any = {}) => {
    calls.push([bin, args, o.env?.HC_VERSION]);
    if (args[0] === "--version") return version;
    if (bin === "/bin/sh") version = `hc ${HC_PIN}`;
    return "";
  };
  assert.deepEqual(await installHc(exec), { version: HC_PIN, installed: true });
  const curl = calls.find(([b]) => b === "/usr/bin/curl")!;
  assert.equal(curl[1].at(-1), HC_INSTALLER);
  const sh = calls.find(([b]) => b === "/bin/sh")!;
  assert.equal(sh[2], HC_PIN);
  calls.length = 0;
  assert.deepEqual(await installHc(exec), { version: HC_PIN, installed: false });
  assert.equal(calls.filter(([b]) => b === "/bin/sh").length, 0);
  // Still old after it ran: said so.
  version = "hc 0.1.20";
  const stuck = async (bin: string, args: string[]) => (args[0] === "--version" ? version : "");
  await assert.rejects(installHc(stuck), /still 0\.1\.20/);
});

test("Linux's installer asks for the same herdr-core as the core", async () => {
  const { readFileSync } = await import("node:fs");
  const { HC_MIN, HC_PIN } = await import("../src/hc.ts");
  const sh = readFileSync(new URL("../../scripts/install-linux.sh", import.meta.url), "utf8");
  assert.match(sh, new RegExp(`^HC_MIN=${HC_MIN.replace(/\./g, "\\.")}$`, "m"));
  assert.match(sh, new RegExp(`^HC_PIN=${HC_PIN.replace(/\./g, "\\.")}$`, "m"));
  // Never the latest of the day: the version tested here, from its own manifest.
  assert.doesNotMatch(sh, /core\/latest\.json/);
});
