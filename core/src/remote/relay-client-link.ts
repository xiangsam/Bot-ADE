// The hub's way to one machine: a client socket on our relay (admitted by a per-device token),
// the Noise XK handshake against the machine's pinned key, and a Tunnel on top (FINAL §3, §5).
// Reconnecting is the hub's business; this makes one attempt and says why it failed, as `kind`:
//   relay_unreachable  route_offline (404: the daemon isn't on the relay)  unauthorized (401 or 4003)
//   identity_changed (the handshake failed: not the key we paired with)  relay_busy (429)
//   route_starting (503: the daemon's route is (re)registering; try again shortly)
// A 401 is the relay's word, not the machine's: it carries `status: 401`, and the hub doesn't
// take it alone as a revocation (the relay can answer 401 while a route is still starting).
import { WebSocket } from "ws";
import { ChannelError, fromB64url, initiate, wsSocket, type ClientAuth } from "./channel.ts";
import { RemoteError, Tunnel, type TunnelOptions } from "./tunnel.ts";

export interface MachineTarget {
  relay: { endpoint: string; useTls: boolean };
  sid: string;
  dk: string;
  device: { pub: string; sec: string };
  /** The relay admission token: the device's relayToken, or a pairing link's `ct`. */
  admission: string;
  auth: ClientAuth;
}

export interface ConnectOptions {
  timeoutMs?: number;
  tunnel?: Partial<TunnelOptions>;
}

const fail = (kind: string, message: string) => new RemoteError(kind, message);

/** Status codes before the upgrade, as the hub reports them. */
export function upgradeError(status: number): RemoteError {
  if (status === 401) return Object.assign(fail("unauthorized", "The relay refused this Mac's token."), { status });
  if (status === 404) return fail("route_offline", "The machine's daemon isn't connected to the relay. If it is running, `ade-core serve status` says why (for example, the relay refused its token).");
  if (status === 503) return fail("route_starting", "The machine is just reconnecting to the relay.");
  if (status === 429) return fail("relay_busy", `The relay is busy (${status}).`);
  return fail("relay_unreachable", `The relay answered ${status}.`);
}

export function connectMachine(m: MachineTarget, o: ConnectOptions = {}): Promise<Tunnel> {
  const timeoutMs = o.timeoutMs ?? 10_000;
  return new Promise((resolve, reject) => {
    let done = false;
    const end = (e: Error | null, t?: Tunnel) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (e) reject(e);
      else resolve(t!);
    };
    let ws: WebSocket;
    try {
      const q = new URLSearchParams({ role: "client", serverId: m.sid, v: "2" });
      ws = new WebSocket(`${m.relay.useTls ? "wss" : "ws"}://${m.relay.endpoint}/ws?${q}`, {
        headers: { Authorization: `Bearer ${m.admission}` },
        perMessageDeflate: false,
        handshakeTimeout: timeoutMs,
        maxPayload: 2 << 20,
        // One frame a turn: a reply is taken before the events that came right behind it.
        allowSynchronousEvents: false,
      });
    } catch (e) {
      return reject(fail("relay_unreachable", `Bad relay address: ${(e as Error).message}`));
    }
    const timer = setTimeout(() => {
      ws.terminate();
      end(fail("relay_unreachable", "The relay didn't answer in time."));
    }, timeoutMs * 2);
    ws.on("unexpected-response", (_req, res) => {
      const status = res.statusCode ?? 0;
      res.resume();
      ws.terminate();
      end(upgradeError(status));
    });
    ws.on("error", (e) => end(fail("relay_unreachable", `Couldn't reach the relay: ${e.message}`)));
    let opened = false;
    // Once open, the handshake reads the close (4003 is "unauthorized", not "unreachable").
    ws.on("close", (code) => opened || end(fail("relay_unreachable", `The relay closed the connection (${code}).`)));
    ws.on("open", () => {
      opened = true;
      let remoteStatic: Uint8Array;
      try {
        remoteStatic = fromB64url(m.dk);
      } catch {
        ws.close(1000);
        return end(fail("link_invalid", "The machine's key is damaged."));
      }
      initiate(wsSocket(ws), { route: m.sid, local: { pub: fromB64url(m.device.pub), sec: fromB64url(m.device.sec) }, remoteStatic, auth: m.auth, timeoutMs }).then(
        (ch) => end(null, new Tunnel(ch, { ...o.tunnel, role: "hub" })),
        (e: ChannelError) => end(handshakeError(e)),
      );
    });
  });
}

/** Why a handshake failed, in the hub's words. */
export function handshakeError(e: ChannelError): RemoteError {
  if (e.kind === "unauthorized") return fail("unauthorized", "The machine refused this Mac.");
  // The relay cut the socket because the daemon withdrew this device's admission.
  if (e.code === 1008 && /Revoked/.test(e.message)) return fail("unauthorized", "The machine revoked this Mac's access.");
  // XK fails at the daemon's first read when the key we pinned isn't the machine's.
  if (e.kind === "protocol") return fail("identity_changed", "The machine's identity changed: it isn't the one this Mac paired with. Pair it again.");
  if (e.kind === "timeout") return fail("relay_unreachable", "The machine didn't answer in time.");
  if (e.code !== undefined && e.code >= 4000 && e.code < 5000) return fail("relay_unreachable", e.message);
  return fail("relay_unreachable", e.message || "The connection closed.");
}
