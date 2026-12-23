// `ade-core serve …`: set up this machine, pair Macs with it, list and revoke them, and run the
// daemon. The CLI never talks to a running daemon: it writes files the daemon watches.
import { CORE_VERSION_TEXT, readVersion, versionText } from "../version.ts";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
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

const USAGE = `Usage: ade-core serve [command] [options]

Runs this machine's daemon, which your Mac reaches through the relay, and sets it up.

Commands:
  (none)          run the daemon in the foreground (a service does this for you)
  init            set up this machine: the relay it dials, its keys and its route
  pair            print a pairing link for Shepherd ▸ Settings ▸ Machines ▸ Add Machine…
  devices         list the paired Macs; \`devices rm ID\` revokes one
  status          whether the daemon runs, is on the relay, and which core it runs
  install-unit    run the daemon as a systemd service (yours, or a system one with --system)
  rotate-route    a new route on the relay; every Mac pairs again
  rekey           a new key and route; every Mac pairs again
  --version       the version of this core

\`ade-core serve COMMAND --help\` describes one command.`;

/** Each command's own help, for \`serve COMMAND --help\`. */
const HELP: Record<string, string> = {
  init: `Usage: ade-core serve init --relay HOST:PORT --relay-token-file PATH|- [options]

Sets up this machine once: the relay it dials, its keys and its route, saved in ~/.ade/remote/daemon.json.

  --relay HOST:PORT        the relay this daemon dials (no ws:// or https://)
  --relay-token-file PATH  the relay's operator token, from install-relay.sh; - reads stdin
  --tls                    dial the relay with wss://
  --public HOST:PORT       where your Mac reaches the relay, when that differs from --relay
  --public-tls             your Mac dials it with wss://
  --name NAME              the name your Mac shows (default: the host name)
  --force                  start over: new keys and route, and every Mac pairs again`,
  pair: `Usage: ade-core serve pair [--ttl 5m] [--wait] [--no-qr]

Prints a one-time pairing link. Paste it in Shepherd ▸ Settings ▸ Machines ▸ Add Machine…

  --ttl DURATION   how long the link works: 30s, 5m or 1h; a bare number is minutes
                   (default 5m, at least 10s, at most 60m)
  --wait           wait until a Mac has used it, and say which
  --no-qr          print the link only, without a QR code`,
  devices: `Usage: ade-core serve devices [rm ID]

Lists the Macs paired with this machine, with their ids and key fingerprints.
  rm ID   revokes that Mac: it can no longer reach this machine`,
  status: `Usage: ade-core serve status

Says whether the daemon runs, whether it is on the relay (and why not), which core it runs,
and how it is installed as a service.`,
  "install-unit": `Usage: ade-core serve install-unit [--system [--user NAME]]

Runs the daemon as a systemd service that starts with the machine.
  (no options)   your own user service: systemctl --user status ade-core,
                 journalctl --user -u ade-core -f
  --system       as root: a system service (systemctl status ade-core, journalctl -u ade-core -f),
                 and /usr/local/bin/ade-core. It runs as the account whose core this is: root
                 when root installed it.
  --user NAME    run it as another account that has its own core installed`,
  "rotate-route": `Usage: ade-core serve rotate-route

Gives this machine a new route on the relay and revokes every Mac: each pairs again.
Takes effect when the daemon restarts.`,
  rekey: `Usage: ade-core serve rekey

Gives this machine a new key and route, and revokes every Mac: each pairs again. Use it if
you think the key has leaked. Takes effect when the daemon restarts.`,
};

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
  // \`serve COMMAND --help\` and \`serve help COMMAND\`: that command's help.
  if (cmd && (rest.includes("--help") || rest.includes("-h") || cmd === "help")) {
    const of = cmd === "help" ? rest[0] : cmd === "rm" ? "devices" : cmd;
    io.out(of && HELP[of] ? HELP[of] : USAGE);
    return 0;
  }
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
        return installUnit(rest, io);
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
  const start = `Start it with \`${startCmd()}\` (or run \`ade-core serve\` in the foreground).`;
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
  io.out(systemUnitInstalled() ? "service: system unit ade-core (systemctl status ade-core, journalctl -u ade-core -f)" : "service: user unit ade-core (systemctl --user status ade-core, journalctl --user -u ade-core -f)");
  const alive = pidAlive(Number(s.pid)) && existsSync(join(dir, "daemon.lock"));
  io.out(alive ? `daemon: running (pid ${s.pid})${(s as any).version ? `, core ${(s as any).version}` : ""}` : "daemon: not running");
  if (alive && (s as any).version && (s as any).version !== CORE_VERSION_TEXT) io.out(`installed: core ${CORE_VERSION_TEXT}; restart it to run that (${restartCmd()})`);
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
  io.out(`Restart the daemon for it to take effect: ${restartCmd()}`);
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

/** Where `install-unit --system` puts the unit and root's shortcut. */
export const SYSTEM_UNIT = "/etc/systemd/system/ade-core.service";
export const SYSTEM_SHORTCUT = "/usr/local/bin/ade-core";
const systemUnitInstalled = () => existsSync(SYSTEM_UNIT);
/** How to start or restart the daemon here, as it was installed. */
export const startCmd = () => (systemUnitInstalled() ? "sudo systemctl start ade-core" : "ade-core serve install-unit");
export const restartCmd = () => (systemUnitInstalled() ? "sudo systemctl restart ade-core" : "systemctl --user restart ade-core");

/** The systemd system unit: the daemon runs as `user`, but root's systemd keeps it, so
 * `systemctl status ade-core` and `journalctl -u ade-core` work. hc stays the user's own: its
 * socket is under /run/user/UID, which the user's lingering manager keeps. */
export function systemUnitText(o: { bin: string; user: string; uid: number; home: string }): string {
  const run = `/run/user/${o.uid}`;
  return [
    "[Unit]",
    `Description=Shepherd core daemon (as ${o.user})`,
    `After=network-online.target user@${o.uid}.service`,
    `Wants=network-online.target user@${o.uid}.service`,
    "[Service]",
    `User=${o.user}`,
    `WorkingDirectory=${o.home}`,
    `Environment=HOME=${o.home}`,
    `Environment=USER=${o.user}`,
    "Environment=SHELL=/bin/bash",
    `Environment=XDG_RUNTIME_DIR=${run}`,
    `Environment=DBUS_SESSION_BUS_ADDRESS=unix:path=${run}/bus`,
    `Environment=PATH=${o.home}/.local/bin:${o.home}/.local/opt/node/bin:/usr/local/bin:/usr/bin:/bin`,
    `ExecStart=${o.bin} serve`,
    "Restart=on-failure",
    "RestartSec=3",
    "# hc's core may have been started from inside this unit by `hc connect`: a restart must not kill it.",
    "KillMode=process",
    "[Install]",
    "WantedBy=multi-user.target",
    "",
  ].join("\n");
}

/** /usr/local/bin/ade-core: the user's core from any account. Root's commands run as the user, so
 * `ade-core serve pair` reads and writes the user's ~/.ade, never root's. */
export function shortcutText(o: { bin: string; user: string; uid: number; home: string }): string {
  const env = `env HOME=${o.home} USER=${o.user} XDG_RUNTIME_DIR=/run/user/${o.uid} ADE_NODE=${o.home}/.local/opt/node/bin/node`;
  return [
    "#!/bin/sh",
    `# Shepherd's core for ${o.user}, from any account. Written by \`ade-core serve install-unit --system\`.`,
    `[ "$(id -u)" != ${o.uid} ] || exec ${o.bin} "$@"`,
    `[ "$(id -u)" != 0 ] || exec runuser -u ${o.user} -- ${env} ${o.bin} "$@"`,
    `exec sudo -u ${o.user} ${env} ${o.bin} "$@"`,
    "",
  ].join("\n");
}

const USER_NAME = /^[a-z_][a-z0-9_-]{0,31}$/;

function installUnit(args: string[], io: ServeIo): number {
  if (process.platform !== "linux") {
    io.err("install-unit writes a systemd unit; it is for Linux.");
    return 1;
  }
  const { f, v } = parseArgs(args, ["--system"], ["--user"]);
  if (f.has("--system")) return installSystemUnit(v.get("--user"), io);
  if (v.has("--user")) throw new Usage("--user goes with --system");
  if (systemUnitInstalled()) {
    io.err(`The daemon is installed as a system unit (${SYSTEM_UNIT}). Restart it with: sudo systemctl restart ade-core`);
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

/** As root: the daemon as `user`'s system unit, in place of that user's own unit. */
function installSystemUnit(user: string | undefined, io: ServeIo): number {
  if (process.getuid?.() !== 0) {
    io.err("install-unit --system writes /etc/systemd/system: run it as root (sudo).");
    return 1;
  }
  const sh = (cmd: string, a: string[]) => execFileSync(cmd, a, { encoding: "utf8", timeout: 30_000 });
  // This core, as its account installed it (~/.local/share/ade-core).
  const bin = fileURLToPath(new URL("../../bin/ade-core", import.meta.url));
  if (user !== undefined && !USER_NAME.test(user)) throw new Usage("--user takes an account name");
  // By default the account whose core this is: whoever installed it, root too.
  const pw = sh("getent", ["passwd", user ?? String(statSync(bin).uid)]).trim().split(":");
  user = pw[0];
  const uid = Number(pw[2]);
  const home = pw[5];
  if (!user || !Number.isInteger(uid) || !home) throw new Error(`No account ${user}.`);
  if (!bin.startsWith(home + "/")) {
    io.err(`Run ${user}'s own core: ${home}/.local/bin/ade-core serve install-unit --system --user ${user}`);
    return 1;
  }
  const root = uid === 0;
  // The user's manager keeps hc's socket and terminals; linger keeps it without a login.
  try {
    sh("loginctl", ["enable-linger", user]);
  } catch {}
  for (let i = 0; i < 40 && !existsSync(`/run/user/${uid}`); i++) execFileSync("sleep", ["0.25"]);
  // The user's own unit goes: two daemons would fight over the lock.
  const asUser = (a: string[]) => {
    try {
      sh("runuser", ["-u", user, "--", "env", `XDG_RUNTIME_DIR=/run/user/${uid}`, `DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/${uid}/bus`, ...a]);
    } catch {}
  };
  const userUnit = join(home, ".config", "systemd", "user", "ade-core.service");
  if (existsSync(userUnit)) {
    asUser(["systemctl", "--user", "disable", "--now", "ade-core"]);
    asUser(["rm", "-f", userUnit]);
    asUser(["systemctl", "--user", "daemon-reload"]);
    io.out(`Removed ${user}'s own unit (${userUnit}).`);
  }
  const o = { bin, user, uid, home };
  writeFileSync(SYSTEM_UNIT, systemUnitText(o), { mode: 0o644 });
  io.out(`Wrote ${SYSTEM_UNIT}`);
  writeFileSync(SYSTEM_SHORTCUT, shortcutText(o), { mode: 0o755 });
  io.out(`Wrote ${SYSTEM_SHORTCUT}${root ? "" : ` (ade-core as ${user}, from any account)`}`);
  sh("systemctl", ["daemon-reload"]);
  sh("systemctl", ["enable", "ade-core"]);
  // Restarted rather than started: an update runs the new core.
  sh("systemctl", ["restart", "ade-core"]);
  io.out("Started ade-core.");
  io.out("  status:   systemctl status ade-core");
  io.out("  logs:     journalctl -u ade-core -f");
  io.out("  restart:  systemctl restart ade-core");
  io.out("  pair:     ade-core serve pair --wait");
  if (root) io.out("Agents run as root. Claude Code refuses its Bypass permissions mode there; the other modes work.");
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
  log(`serve: started (pid ${process.pid}), core ${CORE_VERSION_TEXT}`);
  // Under systemd, a core installed over this one (ade-core update, by any account) is run at
  // once: this one exits and the unit starts the new one (Restart=on-failure).
  const replaced = await new Promise<string | undefined>((res) => {
    process.once("SIGTERM", () => res(undefined));
    process.once("SIGINT", () => res(undefined));
    if (!process.env.INVOCATION_ID) return;
    const t = setInterval(() => {
      const now = installedVersion();
      if (now && now !== CORE_VERSION_TEXT) {
        clearInterval(t);
        res(now);
      }
    }, 15_000);
    t.unref();
  });
  log(replaced ? `serve: core ${replaced} was installed over ${CORE_VERSION_TEXT}; restarting on it` : "serve: stopping");
  await d.stop();
  if (replaced) process.exit(RESTART_EXIT);
  return 0;
}

/** The exit code that has systemd start the daemon again on the core installed over it. */
export const RESTART_EXIT = 75;
const CORE_ROOT = fileURLToPath(new URL("../..", import.meta.url));
/** The core installed where this one was started from (its version.json), when it is a packed one. */
export function installedVersion(root = CORE_ROOT): string | undefined {
  if (!existsSync(join(root, "version.json"))) return undefined;
  const v = readVersion(root);
  return v.version === "0.0.0" ? undefined : versionText(v);
}
