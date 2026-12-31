// NSH's native WebSocket (`websocket`) as the protocol's WireSocket: one read loop, one write at a time
// and in order (counted while they wait: the channel's bufferedAmount), and the relay's Authorization header.
// A refused upgrade comes with the relay's HTTP status (NSH 0.11), which says why.
import { connect } from "websocket";
import type { WireSocket } from "../remote/channel.ts";
import { upgradeError, type OpenSocket } from "../remote/link.ts";
import { oneByOne } from "../remote/outbox.ts";
import { RemoteError } from "../remote/tunnel.ts";

/** NSH closes only with 1000 or 3000–4999. */
const closeCode = (c: number | undefined) => (c === 1000 || (c !== undefined && c >= 3000 && c <= 4999) ? c : 1000);

function socketError(e: any): RemoteError {
  if (typeof e?.status === "number" && e.status >= 400) return upgradeError(e.status);
  const code = String(e?.code ?? "");
  if (code === "EPROTO") return new RemoteError("relay_refused", "The relay turned the connection away.");
  if (code === "ERR_ACCESS_DENIED") return new RemoteError("relay_unreachable", "This build of Shepherd isn't allowed to reach that relay.");
  if (code === "ETIMEDOUT") return new RemoteError("relay_unreachable", "The relay didn't answer in time.");
  if (code === "ENOTFOUND") return new RemoteError("relay_unreachable", "Couldn't find the relay.");
  if (code === "ECONNREFUSED") return new RemoteError("relay_unreachable", "The relay refused the connection. Is it running?");
  return new RemoteError("relay_unreachable", `Couldn't reach the relay${e?.message ? `: ${e.message}` : "."}`);
}

export const openNshSocket: OpenSocket = async (url, headers, timeoutMs) => {
  let c: Awaited<ReturnType<typeof connect>>;
  try {
    c = await Promise.race([
      connect(url, { headers }),
      new Promise<never>((_, reject) => setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })), timeoutMs * 2)),
    ]);
  } catch (e) {
    throw socketError(e);
  }
  const msgFns: ((d: Uint8Array, binary: boolean) => void)[] = [];
  const closeFns: ((code: number, reason: string) => void)[] = [];
  let ended = false;
  const end = (code: number, reason: string) => {
    if (ended) return;
    ended = true;
    out.clear();
    for (const f of closeFns) f(code, reason);
    try {
      c.dispose();
    } catch {}
  };
  // (Closed by the other side: the read loop still has its last messages and why it closed.)
  const out = oneByOne((d) => c.write(d), (e) => e?.code !== "ERR_SOCKET_CLOSED" && end(1006, String(e?.message ?? "")));
  const sock: WireSocket = {
    send(data) {
      if (!ended) out.send(data);
    },
    close(code, reason) {
      if (ended) return;
      c.close(closeCode(code), (reason ?? "").slice(0, 100)).then(
        () => end(code ?? 1000, reason ?? ""),
        () => end(code ?? 1000, reason ?? ""),
      );
    },
    get bufferedAmount() {
      return out.waiting;
    },
    onMessage(fn) {
      msgFns.push(fn);
    },
    onClose(fn) {
      closeFns.push(fn);
    },
  };
  // Started after the caller has had a turn to listen (the handshake registers at once).
  queueMicrotask(async () => {
    try {
      for (;;) {
        const m = await c.read();
        if (m === null) break;
        if (ended) return;
        const binary = typeof m !== "string";
        const data = typeof m === "string" ? new TextEncoder().encode(m) : m;
        for (const f of msgFns) f(data, binary);
      }
      if (!ended) end(c.closeCode ?? 1005, c.closeReason ?? "");
    } catch (e: any) {
      // (Ended here: nothing of it is left to ask.)
      if (!ended) end(c.closeCode ?? 1006, String(e?.message ?? ""));
    }
  });
  return sock;
};
