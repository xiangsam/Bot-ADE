// The phone's way to its Mac: a client socket on the user's relay (admitted by this phone's
// relay token, or a pairing link's `ct`), the Noise XK handshake against the Mac's pinned key,
// and a Tunnel on top, as core/src/remote/relay-client-link.ts does for the Mac's hub.
// One attempt per call; reconnecting is session.ts's business. Failures carry a `kind`:
//   relay_unreachable  route_offline  route_starting  relay_busy  unauthorized  identity_changed
//   link_used  link_pending  incompatible
import { b64url, fromB64url } from "./bytes.ts";
import { ChannelError, initiate, type ClientAuth, type WireSocket } from "./channel.ts";
import { generateKeypair, keypairFromSecret } from "./noise/handshake.ts";
import { decodeLink, type PairLink } from "./pairing.ts";
import { checkHello, CLIENT_VERSION, MIN_PROTO, PROTO, RemoteError, Tunnel, type HelloReply, type TunnelOptions } from "./tunnel.ts";

/** Everything the phone keeps about its paired Mac. Secret: `device.sec` and `relayToken`. */
export interface MacRecord {
  v: 1;
  name: string;
  sid: string;
  dk: string;
  relay: { endpoint: string; useTls: boolean };
  device: { id: string; pub: string; sec: string };
  relayToken: string;
  addedMs: number;
}

/** Opens a WebSocket with these headers. Rejects with a RemoteError whose kind says why
 * (relay_unreachable; or, when the platform can read the HTTP status, as `upgradeError` maps it). */
export type OpenSocket = (url: string, headers: Record<string, string>, timeoutMs: number) => Promise<WireSocket>;

export interface ConnectOptions {
  open: OpenSocket;
  timeoutMs?: number;
  tunnel?: TunnelOptions;
}

const fail = (kind: string, message: string) => new RemoteError(kind, message);

/** The relay's answer before the upgrade, in the phone's words. */
export function upgradeError(status: number): RemoteError {
  if (status === 401) return Object.assign(fail("unauthorized", "The relay refused this iPhone's token."), { status });
  if (status === 404) return fail("route_offline", "Your Mac isn't connected to the relay.");
  if (status === 503) return fail("route_starting", "Your Mac is just reconnecting to the relay.");
  if (status === 429) return fail("relay_busy", "The relay is busy. Try again in a moment.");
  return fail("relay_unreachable", `The relay answered ${status}.`);
}

export function relayUrl(relay: { endpoint: string; useTls: boolean }, sid: string): string {
  return `${relay.useTls ? "wss" : "ws"}://${relay.endpoint}/ws?role=client&serverId=${encodeURIComponent(sid)}&v=2`;
}

function handshakeError(e: ChannelError): RemoteError {
  if (e.kind === "unauthorized") return fail("unauthorized", "Your Mac refused this iPhone.");
  if (e.code === 1008 && /Revoked/.test(e.message)) return fail("unauthorized", "Your Mac revoked this iPhone's access.");
  if (e.kind === "protocol") return fail("identity_changed", "Your Mac's identity changed: it isn't the one this iPhone paired with. Pair again.");
  if (e.kind === "timeout") return fail("relay_unreachable", "Your Mac didn't answer in time.");
  return fail("relay_unreachable", e.message || "The connection closed.");
}

interface Target {
  relay: { endpoint: string; useTls: boolean };
  sid: string;
  dk: string;
  device: { pub: string; sec: string };
  admission: string;
  auth: ClientAuth;
}

async function dial(t: Target, o: ConnectOptions): Promise<Tunnel> {
  const timeoutMs = o.timeoutMs ?? 10_000;
  let remoteStatic: Uint8Array;
  try {
    remoteStatic = fromB64url(t.dk);
  } catch {
    throw fail("link_invalid", "Your Mac's key is damaged.");
  }
  const sock = await o.open(relayUrl(t.relay, t.sid), { Authorization: `Bearer ${t.admission}` }, timeoutMs);
  try {
    const ch = await initiate(sock, { route: t.sid, local: keypairFromSecret(fromB64url(t.device.sec)), remoteStatic, auth: t.auth, timeoutMs });
    return new Tunnel(ch, o.tunnel);
  } catch (e) {
    throw e instanceof ChannelError ? handshakeError(e) : e;
  }
}

/** tunnel.hello, the session's first call: acceptance shows here (or as a 4003 close). */
async function hello(t: Tunnel, name: string, timeoutMs: number): Promise<HelloReply> {
  let closedWith = 0;
  t.onClose((code) => (closedWith = code));
  try {
    return checkHello(await t.call<HelloReply>("tunnel.hello", { proto: PROTO, minProto: MIN_PROTO, core: CLIENT_VERSION, client: "phone" }, { timeoutMs }), name);
  } catch (e: any) {
    await new Promise((r) => setTimeout(r, 0));
    t.close(e?.kind === "incompatible" ? 4008 : 1000, e?.kind === "incompatible" ? "incompatible" : "");
    if (closedWith === 4003) throw Object.assign(fail("unauthorized", "Your Mac refused this iPhone."), { closedWith });
    if (closedWith === 4009) throw fail("unauthorized", "Your Mac revoked this iPhone's access.");
    throw e;
  }
}

/** Reconnects a paired Mac: the tunnel, after a hello that proved the Mac lets this phone in. */
export async function connectMac(rec: MacRecord, o: ConnectOptions): Promise<{ tunnel: Tunnel; hello: HelloReply }> {
  const t = await dial({ relay: rec.relay, sid: rec.sid, dk: rec.dk, device: rec.device, admission: rec.relayToken, auth: { v: 1 } }, o);
  const h = await hello(t, rec.name, o.timeoutMs ?? 10_000);
  return { tunnel: t, hello: h };
}

export interface PairOptions extends ConnectOptions {
  /** This phone's name, as the Mac lists it ("iPhone"). */
  deviceName: string;
  now?: () => number;
  /** The waits before trying a link the relay doesn't admit yet again (the Mac picks it up within seconds). */
  retryMs?: number[];
  sleep?: (ms: number) => Promise<void>;
}

/** Pairs with the Mac a link names: a new key for this phone, enrolled by the Mac, whose reply
 * carries the device id and the relay token. Resolves with the record to keep and the open tunnel. */
export async function pairWithLink(text: string | PairLink, o: PairOptions): Promise<{ record: MacRecord; tunnel: Tunnel; hello: HelloReply }> {
  const now = o.now ?? Date.now;
  const l = typeof text === "string" ? decodeLink(text, now()) : text;
  const kp = generateKeypair();
  const device = { pub: b64url(kp.pub), sec: b64url(kp.sec) };
  const target: Target = { relay: l.relay, sid: l.sid, dk: l.dk, device, admission: l.ct, auth: { v: 1, pair: l.pt, name: o.deviceName } };
  const retry = o.retryMs ?? [4_000];
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const used = () => fail("link_used", "This link was already used. Show a new QR code on your Mac.");
  let t: Tunnel;
  for (let i = 0; ; i++) {
    try {
      t = await dial(target, o);
      break;
    } catch (e: any) {
      const early = (e?.kind === "unauthorized" && e?.status === 401) || e?.kind === "route_starting" || e?.kind === "relay_refused";
      if (early && i < retry.length) {
        await sleep(retry[i]);
        continue;
      }
      if ((e?.kind === "unauthorized" && e?.status === 401) || e?.kind === "relay_refused") {
        throw fail("link_pending", "The relay didn't let this link in. Wait a few seconds and try again; if it still fails, the link was already used or your Mac isn't on the relay.");
      }
      if (e?.kind === "unauthorized") throw used();
      throw e;
    }
  }
  let h: HelloReply;
  try {
    h = await hello(t, l.name, o.timeoutMs ?? 10_000);
  } catch (e: any) {
    if (e?.closedWith === 4003) throw used();
    throw e?.kind === "machine_offline" ? fail("relay_unreachable", "Your Mac closed the connection while pairing.") : e;
  }
  if (typeof h.relayToken !== "string" || !h.relayToken || typeof h.device !== "string" || !h.device) {
    t.close(1000, "");
    throw fail("unauthorized", "Your Mac didn't enroll this iPhone.");
  }
  const record: MacRecord = { v: 1, name: l.name, sid: l.sid, dk: l.dk, relay: l.relay, device: { id: h.device, ...device }, relayToken: h.relayToken, addedMs: now() };
  return { record, tunnel: t, hello: h };
}

/** A record read back from storage, checked: anything malformed is treated as no pairing. */
export function readRecord(x: unknown): MacRecord | null {
  const r = x as MacRecord;
  const str = (s: unknown) => typeof s === "string" && s.length > 0;
  if (!r || typeof r !== "object" || r.v !== 1) return null;
  if (!str(r.name) || !str(r.sid) || !str(r.dk) || !str(r.relayToken) || !r.relay || !str(r.relay.endpoint) || typeof r.relay.useTls !== "boolean") return null;
  if (!r.device || !str(r.device.id) || !str(r.device.pub) || !str(r.device.sec)) return null;
  return r;
}
