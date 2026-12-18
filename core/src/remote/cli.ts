// `ade-core serve …`: set up this machine, pair Macs with it, list and revoke them, and run the
// daemon. The CLI never talks to a running daemon: it writes files the daemon watches.
import { CORE_VERSION_TEXT } from "../version.ts";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, hostname, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { b64url, fingerprint, fromB64url, generateKeypair } from "./channel.ts";
import { keypairOf, readDaemonConfig, routeOf, startDaemon, type DaemonConfig } from "./daemon.ts";
import { cleanName, createPairing, encodeLink, ensurePairingDir, pairingUsed, parseTtl, readDevices, revokeDevice } from "./pairing.ts";
import { pidAlive } from "./platform.ts";
import { readJson, remoteDir, writeJson0600 } from "./store.ts";

export interface ServeIo {
  home: string;
  out(s: string): void;
  err(s: string): void;
  /** All of stdin, for `--relay-token-file -`. */
  stdin(): Promise<string>;
  isTTY: boolean;
  now?: () => number;
  /** `serve pair --wait` polls this often. */
  pollMs?: number;
}

const USAGE = `Usage: ade-core serve [command]
  (none)                    run the daemon
  init --relay HOST:PORT --relay-token-file PATH|- [--tls] [--public HOST:PORT] [--public-tls] [--name NAME] [--force]
  pair [--ttl 5m] [--no-qr] [--wait]
  devices [rm ID]
  status
  rotate-route | rekey
  install-unit`;

class Usage extends Error {}

/** --flag value / --flag pairs; a bare word is a positional. */
function parseArgs(args: string[], flags: string[], values: string[]): { f: Set<string>; v: Map<string, string>; rest: string[] } {
  const f = new Set<string>();
  const v = new Map<string, string>();
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (flags.includes(a)) f.add(a);
    else if (values.includes(a)) {
      if (i + 1 >= args.length) throw new Usage(`${a} needs a value`);
      v.set(a, args[++i]);
    } else if (a.startsWith("--")) throw new Usage(`unknown option ${a}`);
    else rest.push(a);
  }
  return { f, v, rest };
}

const ENDPOINT = /^[A-Za-z0-9.\-[\]:]+:\d{1,5}$/;
const when = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

export async function runServe(args: string[], io: ServeIo): Promise<number> {
  const now = io.now ?? Date.now;
  const [cmd, ...rest] = args;
  try {
    switch (cmd) {
      case undefined:
        return await run(io);
      case "init":
        return await init(rest, io);
      case "pair":
        return await pair(rest, io, now);
      case "devices":
        return devices(rest, io, now);
      case "status":
        return status(io);
      case "rotate-route":
      case "rekey":
        return rotate(cmd, io, now);
      case "install-unit":
        return installUnit(io);
      case "help":
      case "--help":
      case "-h":
        io.out(USAGE);
        return 0;
      default:
        throw new Usage(`unknown command ${cmd}`);
    }
  } catch (e) {
    if (e instanceof Usage) {
      io.err(`${e.message}\n${USAGE}`);
      return 2;
    }
    io.err(String((e as Error)?.message ?? e));
    return 1;
  }
}

async function init(args: string[], io: ServeIo): Promise<number> {
  const { f, v } = parseArgs(args, ["--tls", "--public-tls", "--force"], ["--relay", "--public", "--relay-token-file", "--name"]);
  const relay = v.get("--relay");
  const tokenFile = v.get("--relay-token-file");
  if (!relay || !ENDPOINT.test(relay)) throw new Usage("--relay HOST:PORT is required");
  if (!tokenFile) throw new Usage("--relay-token-file PATH (or - for stdin) is required; the token never goes on the command line");
  const pub = v.get("--public");
  if (pub !== undefined && !ENDPOINT.test(pub)) throw new Usage("--public takes HOST:PORT");
  const dir = remoteDir(io.home);
  const path = join(dir, "daemon.json");
  if (existsSync(path) && !f.has("--force")) {
    io.err("This machine is already set up (daemon.json exists). Use --force to start over; every Mac must pair again.");
    return 1;
  }
  const token = (tokenFile === "-" ? await io.stdin() : readFileSync(tokenFile, "utf8")).trim();
  if (!token || /\s/.test(token)) throw new Error("The relay token file must hold one token.");
  const kp = generateKeypair();
  const useTls = f.has("--tls");
  const cfg: DaemonConfig = {
    v: 1,
    static: { pub: b64url(kp.pub), sec: b64url(kp.sec) },
    routeSecret: b64url(randomBytes(32)),
    operatorToken: token,
    relay: { endpoint: relay, useTls },
    publicRelay: pub ? { endpoint: pub, useTls: f.has("--public-tls") } : { endpoint: relay, useTls },
    name: cleanName(v.get("--name") ?? hostname().split(".")[0]) || "Linux",
  };
  writeJson0600(path, cfg);
  ensurePairingDir(dir);
  io.out(`Set up “${cfg.name}”: relay ${cfg.relay.endpoint} (${useTls ? "TLS" : "E2EE over ws"}), Macs reach it at ${cfg.publicRelay.endpoint}.`);
  io.out(`This machine's fingerprint: ${fingerprint(kp.pub)}`);
  io.out("Next: ade-core serve install-unit (or run `ade-core serve` in the foreground), then ade-core serve pair");
  return 0;
}

async function pair(args: string[], io: ServeIo, now: () => number): Promise<number> {
  const { f, v } = parseArgs(args, ["--no-qr", "--wait"], ["--ttl"]);
  const dir = remoteDir(io.home);
  const cfg = readDaemonConfig(dir);
  const ttlMs = parseTtl(v.get("--ttl"));
  const t = createPairing(dir, { ttlMs, now: now() });
  const link = encodeLink({ v: 1, name: cfg.name, sid: routeOf(cfg), dk: cfg.static.pub, relay: cfg.publicRelay, pt: t.pt, ct: t.ct, exp: t.exp });
  io.out("Pair this machine with Shepherd: on your Mac, Settings ▸ Machines ▸ Add Machine…, then paste");
  io.out(`  ${link}`);
  io.out(`  (expires ${when(t.exp).slice(11)}, works once)`);
  if (io.isTTY && !f.has("--no-qr")) {
    try {
      const QR = (await import("qrcode")).default;
      io.out(await QR.toString(link, { type: "terminal", small: true }));
    } catch {}
  }
  io.out(`This machine's fingerprint: ${fingerprint(keypairOf(cfg).pub)}`);
  const down = daemonDown(dir);
  if (down) io.err(down);
  if (!f.has("--wait")) return 0;
  // Until the daemon spends the token and the device is on the list.
  for (;;) {
    if (pairingUsed(dir, t.hash)) {
      const d = readDevices(dir).find((x) => x.pairedBy === t.hash);
      if (d) {
        io.out(`Paired: "${cleanName(d.name)}" ${fingerprint(fromB64url(d.pub))}`);
        return 0;
      }
    }
    if (now() >= t.exp) {
      io.err("The link expired unused.");
      return 1;
    }
    await new Promise((r) => setTimeout(r, io.pollMs ?? 500));
  }
}

function devices(args: string[], io: ServeIo, now: () => number): number {
  const dir = remoteDir(io.home);
  if (args[0] === "rm") {
    const id = args[1];
    if (!id || !/^d_[0-9a-f]{8}$/.test(id)) throw new Usage("devices rm takes a device id (d_…)");
    const d = revokeDevice(dir, id, now());
    if (!d) {
      io.err(`No device ${id}.`);
      return 1;
    }
    io.out(`Revoked ${d.id} (“${cleanName(d.name)}”). The daemon drops it within a few seconds.`);
    return 0;
  }
  if (args.length) throw new Usage(`devices takes rm ID, not ${args[0]}`);
  const list = readDevices(dir);
  if (!list.length) {
    io.out("No Macs are paired. Run `ade-core serve pair`.");
    return 0;
  }
  const seen = readJson<{ lastSeen?: Record<string, number> }>(join(dir, "status.json"), {}).lastSeen ?? {};
  for (const d of list) {
    const parts = [d.id, `“${cleanName(d.name)}”`, fingerprint(fromB64url(d.pub)), `added ${when(d.addedMs)}`, seen[d.id] ? `last seen ${when(seen[d.id])}` : "never seen"];
    if (d.revokedMs) parts.push(`revoked ${when(d.revokedMs)}`);
    io.out(parts.join("  "));
  }
  return 0;
}

/** Why a link made now can't be used yet: the daemon isn't running, or isn't on the relay. */
function daemonDown(dir: string): string | null {
  const s = readJson<{ pid?: number; relay?: string; error?: string } | null>(join(dir, "status.json"), null);
  const start = "Start it with `ade-core serve install-unit` (systemd: `systemctl --user start ade-core`) or `ade-core serve`.";
  if (!s || !pidAlive(Number(s.pid)) || !existsSync(join(dir, "daemon.lock"))) return `Warning: the daemon isn't running here, so this link won't work until it is. ${start}`;
  if (s.relay !== "connected") return `Warning: the daemon isn't connected to the relay (${s.relay ?? "unknown"}${s.error ? `: ${s.error}` : ""}), so this link won't work until it is. See \`ade-core serve status\`.`;
  return null;
}

function status(io: ServeIo): number {
  const dir = remoteDir(io.home);
  const s = readJson<{ pid?: number } | null>(join(dir, "status.json"), null);
  if (!s) {
    io.out("The daemon has never run here.");
    return 1;
  }
  io.out(JSON.stringify(s, null, 2));
  const alive = pidAlive(Number(s.pid)) && existsSync(join(dir, "daemon.lock"));
  io.out(alive ? `daemon: running (pid ${s.pid})${(s as any).version ? `, core ${(s as any).version}` : ""}` : "daemon: not running");
  if (alive && (s as any).version && (s as any).version !== CORE_VERSION_TEXT) io.out(`installed: core ${CORE_VERSION_TEXT}; restart it to run that (systemctl --user restart ade-core)`);
  return alive ? 0 : 1;
}

/** rotate-route: a new route secret and every device revoked. rekey: that and a new static key.
 * Both revoke: a Mac's old key and relay token must not get back in on the new route. */
function rotate(cmd: "rotate-route" | "rekey", io: ServeIo, now: () => number): number {
  const dir = remoteDir(io.home);
  const cfg = readDaemonConfig(dir);
  cfg.routeSecret = b64url(randomBytes(32));
  if (cmd === "rekey") {
    const kp = generateKeypair();
    cfg.static = { pub: b64url(kp.pub), sec: b64url(kp.sec) };
  }
  let revoked = 0;
  for (const d of readDevices(dir)) if (!d.revokedMs && revokeDevice(dir, d.id, now())) revoked++;
  writeJson0600(join(dir, "daemon.json"), cfg);
  io.out(cmd === "rekey" ? `New key: ${fingerprint(keypairOf(cfg).pub)}.` : "New route.");
  if (revoked) io.out(`Revoked ${revoked === 1 ? "the paired Mac" : `all ${revoked} paired Macs`}: each must pair again (on the Mac, remove this machine, then add it with a new \`ade-core serve pair\` link).`);
  io.out("Restart the daemon for it to take effect: systemctl --user restart ade-core");
  return 0;
}

/** The systemd user unit (FINAL §6.6); `after` names a unit of hc's to start after. */
export function unitText(o: { bin: string; after?: string }): string {
  const home = homedir();
  const bin = o.bin.startsWith(home + "/") ? "%h" + o.bin.slice(home.length) : o.bin;
  return [
    "[Unit]",
    "Description=Shepherd core daemon",
    `After=network-online.target${o.after ? ` ${o.after}` : ""}`,
    ...(o.after ? [`Wants=${o.after}`] : []),
    "[Service]",
    "Environment=SHELL=/bin/bash",
    "Environment=PATH=%h/.local/bin:%h/.local/opt/node/bin:/usr/local/bin:/usr/bin:/bin",
    `ExecStart=${bin} serve`,
    "Restart=on-failure",
    "RestartSec=3",
    "# hc's core may have been started from inside this unit by `hc connect`: a restart must not kill it.",
    "KillMode=process",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

function installUnit(io: ServeIo): number {
  if (process.platform !== "linux") {
    io.err("install-unit writes a systemd unit; it is for Linux.");
    return 1;
  }
  const sh = (cmd: string, a: string[]) => execFileSync(cmd, a, { encoding: "utf8", timeout: 30_000 });
  let after: string | undefined;
  try {
    after = sh("systemctl", ["--user", "list-unit-files", "--no-legend"])
      .split("\n")
      .map((l) => l.trim().split(/\s+/)[0])
      .find((u) => /^(hc|herdr)[\w@.-]*\.service$/.test(u ?? ""));
  } catch {}
  const bin = fileURLToPath(new URL("../../bin/ade-core", import.meta.url));
  const dir = join(homedir(), ".config", "systemd", "user");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "ade-core.service"), unitText({ bin, after }));
  io.out(`Wrote ${join(dir, "ade-core.service")}`);
  sh("systemctl", ["--user", "daemon-reload"]);
  sh("systemctl", ["--user", "enable", "--now", "ade-core"]);
  io.out("Started ade-core.");
  let linger = "";
  try {
    linger = sh("loginctl", ["show-user", userInfo().username, "-p", "Linger"]);
  } catch {}
  if (!/Linger=yes/.test(linger)) io.out(`To keep it running after you log out: loginctl enable-linger ${userInfo().username}`);
  return 0;
}

/** Runs the daemon until SIGTERM or SIGINT. */
async function run(io: ServeIo): Promise<number> {
  const logs = join(io.home, "logs");
  mkdirSync(logs, { recursive: true });
  const file = join(logs, "core.log");
  const log = (s: string) => {
    const line = `${new Date().toISOString()} ${s}`;
    try {
      appendFileSync(file, line + "\n");
    } catch {}
    io.err(line);
  };
  process.on("uncaughtException", (e) => log(`uncaught ${e.stack ?? e}`));
  process.on("unhandledRejection", (e: any) => log(`unhandled ${e?.stack ?? e}`));
  const d = await startDaemon({ home: io.home, log });
  log(`serve: started (pid ${process.pid})`);
  await new Promise<void>((res) => {
    process.once("SIGTERM", res);
    process.once("SIGINT", res);
  });
  log("serve: stopping");
  await d.stop();
  return 0;
}
