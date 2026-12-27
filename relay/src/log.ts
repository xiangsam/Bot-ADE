// Redacting JSON logger. One line per event; routes appear only as a salted
// tag, and IPs only on deny lines. The URL, query, headers, connection ids,
// tokens, admission hashes and payloads are never passed in, so they can't leak.
import { createHmac, randomBytes } from "node:crypto";
import { isIPv4 } from "node:net";

export type LogLevel = "debug" | "info" | "warn";
export type IpMode = "none" | "prefix" | "full";

export interface LogFields {
  ev: "open" | "close" | "deny" | "shed" | "reload";
  role?: "control" | "data" | "client" | "http" | "alma-mac" | "alma-phone";
  route?: string; // the serverId; turned into a tag here
  code?: number;
  reason?: string;
  ms?: number;
  bytesIn?: number;
  bytesOut?: number;
  ip?: string; // used only on deny lines
}

const RANK: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2 };
const LEVEL_OF: Record<LogFields["ev"], LogLevel> = {
  open: "info", close: "info", deny: "info", shed: "warn", reload: "info",
};

export interface Logger {
  log(f: LogFields): void;
  routeTag(serverId: string): string;
  configure(o: { level: LogLevel; ip: IpMode }): void;
}

export function createLogger(o: { sink: (line: string) => void; level: LogLevel; ip: IpMode; now?: () => number }): Logger {
  // A fresh salt per process start, so tags can't be joined across restarts.
  const salt = randomBytes(32);
  const now = o.now ?? Date.now;
  let level = o.level;
  let ipMode = o.ip;
  const routeTag = (s: string) => "r:" + createHmac("sha256", salt).update(s).digest("hex").slice(0, 8);
  return {
    routeTag,
    configure(c) { level = c.level; ipMode = c.ip; },
    log(f) {
      if (RANK[LEVEL_OF[f.ev]] < RANK[level]) return;
      const line: Record<string, unknown> = { t: new Date(now()).toISOString(), ev: f.ev };
      if (f.role) line.role = f.role;
      if (f.route) line.route = routeTag(f.route);
      for (const k of ["code", "reason", "ms", "bytesIn", "bytesOut"] as const) if (f[k] !== undefined) line[k] = f[k];
      if (f.ev === "deny" && f.ip) {
        const ip = redactIp(f.ip, ipMode);
        if (ip) line.ip = ip;
      }
      o.sink(JSON.stringify(line));
    },
  };
}

/** /24 for IPv4, /48 for IPv6 in prefix mode. */
export function redactIp(ip: string, mode: IpMode): string | undefined {
  if (mode === "none" || !ip) return undefined;
  if (mode === "full") return ip;
  const v4 = ip.startsWith("::ffff:") && isIPv4(ip.slice(7)) ? ip.slice(7) : ip;
  if (isIPv4(v4)) return v4.split(".").slice(0, 3).join(".") + ".0/24";
  return expandV6(ip).slice(0, 3).join(":") + "::/48";
}

function expandV6(ip: string): string[] {
  const bare = ip.split("%")[0];
  const [head, tail] = bare.includes("::") ? bare.split("::") : [bare, undefined];
  const h = head ? head.split(":") : [];
  if (tail === undefined) return h;
  const t = tail ? tail.split(":") : [];
  return [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
}
