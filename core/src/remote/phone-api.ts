// What a paired phone may do through the Mac's core (docs/phone.md, "Phone API"). A phone is the
// user, away from the Mac: it reads and drives coding agents and Shepherd's threads, here and on
// the machines this Mac reaches, through the same methods the Mac app calls. It has no terminal,
// no files, no git, no settings and no pairing of its own.
//
// Deny by default: a method that isn't a row here is refused, and a row forwards only its `keep`
// params (the rest are dropped before the hub sees them). An event that isn't in PHONE_EVENTS
// never reaches a phone.
import { HARNESSES } from "../providers.ts";

export interface PhoneMethod {
  /** The params passed on; anything else the phone sends is dropped. */
  keep: string[];
  /** Acts on an agent (types into it or starts it): refused for a terminal agent. */
  act?: true;
  /** Answered by the phone host itself, not the hub. */
  host?: true;
}

/** No prototype: a name like "constructor" or "__proto__" is no row. */
const table = <T>(o: Record<string, T>): Record<string, T> => Object.assign(Object.create(null), o);
const ID = ["id"];

export const PHONE_METHODS: Record<string, PhoneMethod> = table<PhoneMethod>({
  // The tunnel's own: version check (and the relay token, once, after pairing), keepalive, unpair.
  "tunnel.hello": { keep: [], host: true },
  "tunnel.ping": { keep: ["t"], host: true },
  "tunnel.revokeSelf": { keep: [], host: true },
  // The app's hello: the core's version, herdr-core, and the machines.
  hello: { keep: [], host: true },
  // Notifications: this phone's push token (and its app's id, to match the certificate), whether its app is
  // in front, and whether its lock screen shows the flock.
  "push.register": { keep: ["token", "sandbox", "app", "done", "card"], host: true },
  "push.unregister": { keep: [], host: true },
  "push.front": { keep: ["on"], host: true },
  "push.card": { keep: ["on"], host: true },
  "agents.list": { keep: [] },
  "agents.create": { keep: ["provider", "cwd", "prompt", "title", "model", "mode", "effort", "fast", "worktree", "scratch", "machine", "mid"] },
  "agents.send": { keep: ["id", "text", "mid"], act: true },
  // A prompt card's answer: its option's keys (and the typed text of an input row).
  "agents.keys": { keep: ["id", "keys", "option", "text", "question", "ask"], act: true },
  "agents.queue": { keep: ["id", "text", "mid"], act: true },
  "agents.unqueue": { keep: ["id", "key"] },
  "agents.sendQueued": { keep: ["id", "key"], act: true },
  "agents.interrupt": { keep: ID, act: true },
  // What runs it: its mode (permissions, access, Pi's thinking), its effort, Codex's Plan mode. No more
  // than a phone has anyway: it starts an agent in any of them, and types the CLI's own commands.
  "agents.setMode": { keep: ["id", "mode"], act: true },
  "agents.setEffort": { keep: ["id", "effort"], act: true },
  "agents.setPlan": { keep: ["id", "on"], act: true },
  "agents.resume": { keep: ID, act: true },
  "agents.stop": { keep: ID },
  // A new agent left with no message (the core keeps one that has any).
  "agents.discard": { keep: ID },
  "agents.seen": { keep: ID },
  "agents.unread": { keep: ID },
  "agents.rename": { keep: ["id", "title"] },
  "agents.pin": { keep: ["id", "pinned"] },
  "chat.open": { keep: ID },
  "chat.page": { keep: ["id", "limit", "item", "before", "room"] },
  "chat.around": { keep: ["id", "item"] },
  "chat.later": { keep: ["id", "after"] },
  "chat.users": { keep: ID },
  "chat.close": { keep: ID },
  "threads.list": { keep: [] },
  "inbox.decisions": { keep: [] },
  "agents.managed": { keep: [] },
  "agents.handOver": { keep: ["id", "view"] },
  "agents.release": { keep: ID },
  "inbox.markDecision": { keep: ["key", "read"] },
  "threads.create": { keep: ["title", "project", "mid"] },
  "projects.list": { keep: ["machine"] },
  "machines.list": { keep: [] },
  "providers.models": { keep: ["machine", "fresh"] },
  "providers.modes": { keep: ["machine"] },
  "providers.efforts": { keep: ["machine"] },
});

/** The harnesses a phone may start: coding agents with their own permission prompts, never a shell. */
export const PHONE_PROVIDERS: ReadonlySet<string> = new Set<string>(HARNESSES);

/** "all": every phone hears it; "chat": only phones holding that chat open. */
export const PHONE_EVENTS: Record<string, "all" | "chat"> = table<"all" | "chat">({
  agents: "all",
  "agent.removed": "all",
  machines: "all",
  "chat.items": "chat",
  "chat.reset": "chat",
  "inbox.decisions": "all",
  managed: "all",
});

/** A terminal, not a coding agent: a shell, or one ADE runs for a worktree or a script. */
export const isTerminalAgent = (a: { provider?: unknown; role?: unknown } | undefined): boolean =>
  !!a && (a.provider === "shell" || a.role === "setup" || a.role === "service" || a.role === "script");

export const phoneRefused = (m: string) => Object.assign(new Error(`A phone can't use ${m}.`), { kind: "phone_refused" });

/** The params a phone's call goes on with: only its row's, and only plain values. */
export function phoneParams(spec: PhoneMethod, p: unknown): Record<string, unknown> {
  const o = p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, unknown>) : {};
  const out: Record<string, unknown> = {};
  for (const k of spec.keep) if (o[k] !== undefined) out[k] = o[k];
  return out;
}
