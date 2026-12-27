// Settings ▸ Phone ▸ Alma app: Shepherd answering Alma's own iPhone and iPad app (api.ts), over
// Shepherd's relay or an alma-relay, or straight on this network. Kept in $ADE_HOME/remote/alma/alma.json (0600):
// the connect code is the whole secret, so whoever has it is the user.
import { randomBytes, randomUUID } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import { readJson, remoteDir, writeJson0600 } from "../remote/store.ts";
import { AlmaApi, type AlmaHub } from "./api.ts";
import { DirectWay, RelayWay, type Way, type WayState } from "./ways.ts";

export const DEFAULT_PORT = 7450;
interface Config { v: 1; code: string; deviceId: string; enabled: boolean; way: "direct" | "relay"; port: number; address?: string; relay?: string; key?: string }

export interface AlmaSettings {
  enabled: boolean;
  way: "direct" | "relay";
  port: number;
  /** The address the QR code carries (direct): the chosen one, or the first of `addresses`. */
  address?: string;
  addresses: string[];
  relay?: string;
  hasKey: boolean;
  /** The key was entered here (and can be removed), not taken from Phone access's own setting. */
  ownKey?: boolean;
  /** A Shepherd relay this Mac knows already, offered while none is set. */
  suggestedRelay?: string;
  state: "off" | WayState;
  error?: string;
  phones: number;
}
/** The Mac app's own methods; never a phone's or the bot's. */
export const ALMA_APP_METHODS: ReadonlySet<string> = new Set(["alma.get", "alma.set", "alma.pair", "alma.reset"]);

const fail = (message: string, kind = "bad_request") => Object.assign(new Error(message), { kind });

/** This Mac's IPv4 addresses a phone could reach: Wi-Fi and Ethernet first, then VPNs. */
export function addresses(nets = networkInterfaces()): string[] {
  const rank = (n: string) => (/^(en|eth|wl)/.test(n) ? 0 : /^(utun|tailscale|wg|tun)/.test(n) ? 1 : 2);
  return Object.entries(nets)
    .flatMap(([name, list]) => (list ?? []).filter((a) => a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")).map((a) => ({ name, address: a.address })))
    .sort((a, b) => rank(a.name) - rank(b.name))
    .map((a) => a.address);
}

/** Shepherd's own relay, as Settings has it: with its operator token where this Mac keeps one. */
export interface KnownRelay { endpoint: string; useTls: boolean; token?: string }
export interface AlmaHostOptions {
  home: string;
  hub: AlmaHub;
  version: string;
  emit: (ev: string, d: unknown) => void;
  log: (s: string) => void;
  relay?: () => KnownRelay | undefined;
  /** All of Shepherd's relays this Mac uses (host:port): a key is never sent to one. */
  relays?: () => string[];
}
const urlOf = (r: KnownRelay) => `${r.useTls ? "https" : "http"}://${r.endpoint}`;

export class AlmaHost {
  #o: AlmaHostOptions;
  #dir: string;
  #cfg: Config | null;
  #way: Way | null = null;
  #api: AlmaApi | null = null;
  #state: "off" | WayState = "off";
  #error: string | undefined;
  #phones = 0;
  /** The key the way was started with. */
  #used: string | undefined;
  #asked = { once: new Map(), launches: new Map() };

  constructor(o: AlmaHostOptions) {
    this.#o = o;
    this.#dir = join(remoteDir(o.home), "alma");
    const c = readJson<Config | null>(join(this.#dir, "alma.json"), null);
    this.#cfg = c?.v === 1 && c.code ? c : null;
    if (this.#cfg?.enabled) this.#start();
  }

  async appCall(m: string, p: any): Promise<unknown> {
    switch (m) {
      case "alma.get":
        return this.settings();
      case "alma.set":
        return this.set(p ?? {});
      case "alma.pair":
        return this.pair();
      case "alma.reset":
        return this.reset();
    }
    throw fail(`unknown method ${m}`, "unknown_method");
  }

  settings(): AlmaSettings {
    const c = this.#cfg;
    const all = addresses();
    const known = c?.relay ? undefined : this.#o.relay?.();
    return {
      enabled: !!c?.enabled,
      way: c?.way ?? "direct",
      port: c?.port ?? DEFAULT_PORT,
      address: c?.address ?? all[0],
      addresses: all,
      ...(c?.relay ? { relay: c.relay } : {}),
      hasKey: !!this.#key(c),
      ownKey: !!c?.key,
      ...(known ? { suggestedRelay: urlOf(known) } : {}),
      state: this.#state,
      ...(this.#error ? { error: this.#error } : {}),
      phones: this.#phones,
    };
  }

  /** {enabled?, way?, port?, address?, relay?, key?}. */
  set(p: any): AlmaSettings {
    const c: Config = { ...this.#config() };
    if (p.way !== undefined) {
      if (p.way !== "direct" && p.way !== "relay") throw fail("Choose direct or relay.");
      c.way = p.way;
    }
    if (p.port !== undefined) {
      const n = Number(p.port);
      if (!Number.isInteger(n) || n < 1024 || n > 65535) throw fail("The port is a number from 1024 to 65535.");
      c.port = n;
    }
    if (p.address !== undefined) {
      const a = String(p.address).trim();
      if (/^[^:]+:\d+$/.test(a)) throw fail("Enter the address alone: the port has its own field.");
      if (a && !/^[A-Za-z0-9.-]{1,253}$/.test(a)) throw fail("The address is a name or an IP address.");
      c.address = a || undefined;
    }
    if (p.relay !== undefined) {
      const typed = String(p.relay).trim().replace(/\/+$/, "");
      // As the address of Shepherd's relay is written elsewhere in Settings.
      const known = this.#o.relay?.();
      const s = known && typed === known.endpoint ? urlOf(known) : /^[A-Za-z0-9.-]+:\d{1,5}$/.test(typed) ? `http://${typed}` : typed;
      if (s && !/^https?:\/\/[^\s/?#]+[^\s?#]*$/i.test(s)) throw fail("Enter the relay's address as in http://relay.example.net:7440 or https://relay.example.net.");
      try {
        if (s) new URL(s);
      } catch {
        throw fail("That isn't an address. Check it, and that its port is at most 65535.");
      }
      // A key is for one relay: another never gets to see it.
      if (c.relay && c.relay !== (s || undefined)) c.key = undefined;
      c.relay = s || undefined;
    }
    if (typeof p.key === "string") c.key = p.key.trim() || undefined;
    if (p.enabled !== undefined) c.enabled = !!p.enabled;
    if (c.enabled && c.way === "relay" && !c.relay) throw fail("Enter the relay's address first.");
    // Nothing new: phones stay connected.
    const same = !!this.#cfg && JSON.stringify(c) === JSON.stringify(this.#cfg) && (!c.enabled || (!!this.#way && this.#state !== "error"));
    if (same) return this.settings();
    this.#cfg = c;
    this.#save();
    this.#stop();
    if (c.enabled) this.#start();
    this.#changed();
    return this.settings();
  }

  /** Phone access's relay or token changed: where the key comes from there, connect with the new one. */
  keyChanged(): void {
    const c = this.#cfg;
    if (!c?.enabled || c.way !== "relay" || this.#key(c) === this.#used) return;
    this.#stop();
    this.#start();
    this.#changed();
  }

  /** The code the app scans. The same one every time: a phone pairs again, or another joins, with it. */
  async pair(): Promise<{ link: string; png: string; svg: string }> {
    const c = this.#cfg;
    if (!c?.enabled) throw fail("Turn it on first.", "alma_off");
    const host = c.address ?? addresses()[0];
    if (c.way === "direct" && !host) throw fail("This Mac isn't on a network.");
    const link = pairLink(c.way === "relay" ? c.relay! : `http://${host}:${c.port}`, c.code);
    const QR = (await import("qrcode")).default;
    const qr = { margin: 1, errorCorrectionLevel: "M" as const };
    const [png, svg] = await Promise.all([QR.toDataURL(link, { ...qr, width: 480 }), QR.toString(link, { ...qr, type: "svg" })]);
    return { link, png, svg };
  }

  /** A new code: every phone paired with the old one is cut off. */
  reset(): AlmaSettings {
    this.#cfg = { ...this.#config(), code: newCode() };
    this.#save();
    this.#stop();
    if (this.#cfg.enabled) this.#start();
    this.#changed();
    return this.settings();
  }

  event(ev: string, d: any): void {
    this.#api?.event(ev, d);
  }

  /** A message taken back for the app (AlmaApi.takes): not for the Mac's composer. */
  takes(d: any): boolean {
    return !!this.#api?.takes(d);
  }

  stop(): void {
    this.#stop();
  }

  #start(): void {
    const c = this.#cfg!;
    const api = (this.#api = new AlmaApi({
      hub: this.#o.hub,
      name: () => this.#o.hub.machines()[0]?.name ?? hostname().replace(/\.local$/, ""),
      deviceId: c.deviceId,
      version: this.#o.version,
      log: this.#o.log,
      asked: this.#asked,
    }));
    const mine = () => this.#api === api;
    const o = {
      code: c.code,
      api,
      log: this.#o.log,
      onState: (s: WayState, error?: string) => {
        if (!mine()) return;
        this.#state = s;
        this.#error = error;
        this.#changed();
      },
      onPhones: (n: number) => {
        if (!mine() || n === this.#phones) return;
        this.#phones = n;
        this.#changed();
      },
    };
    this.#used = this.#key(c);
    try {
      const known = [this.#o.relay?.()?.endpoint, ...(this.#o.relays?.() ?? [])];
      this.#way = c.way === "relay" ? new RelayWay({ ...o, url: c.relay!, key: this.#used, ownKey: known.some((x) => x?.toLowerCase() === new URL(c.relay!).host) }) : new DirectWay({ ...o, port: c.port });
    } catch (e: any) {
      // Whatever is wrong with it, Shepherd itself starts.
      this.#o.log(`alma: ${e?.message ?? e}`);
      this.#state = "error";
      this.#error = "It couldn't start. Check the address.";
    }
  }

  #stop(): void {
    const [way, api] = [this.#way, this.#api];
    this.#way = this.#api = null;
    way?.stop();
    api?.stop();
    this.#state = "off";
    this.#error = undefined;
    this.#phones = 0;
  }

  /** The relay's key: the one entered here, or for Shepherd's own relay the token this Mac keeps for it. */
  #key(c: Config | null): string | undefined {
    if (c?.key || !c?.relay) return c?.key;
    const known = this.#o.relay?.();
    return known && urlOf(known) === c.relay ? known.token : undefined;
  }

  #config(): Config {
    return this.#cfg ?? { v: 1, code: newCode(), deviceId: randomUUID(), enabled: false, way: "direct", port: DEFAULT_PORT };
  }

  #save(): void {
    mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
    chmodSync(this.#dir, 0o700);
    writeJson0600(join(this.#dir, "alma.json"), this.#cfg);
  }

  #changed(): void {
    this.#o.emit("alma", this.settings());
  }
}

const newCode = () => randomBytes(32).toString("base64url");
export const pairLink = (url: string, code: string): string => `alma://connect?u=${encodeURIComponent(url)}&k=${code}&e2e=1`;
