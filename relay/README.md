# Shepherd relay

A small WebSocket relay that connects a Mac's core (the hub) to its remote machines when neither can reach the other directly. Every link dials out to the relay; only the relay listens.

The relay is a byte pipe. Traffic between the hub and a machine is end-to-end encrypted (Noise XK), so the relay can't read or forge it. What it does check is **who may use it**:

- **Daemons** (the `ade-core serve` side) need the **operator token** from this relay's config, plus the **route secret** whose hash is their route id.
- **Clients** (the hub) need an **admission token** that the daemon has pushed to the relay for its route.
- A route exists only while its daemon is connected. Requests for any other route get 404, and the relay keeps no state or queue for them.

Only this relay is supported. Paseo's hosted relay and its relay image are not.

## Run it

Node 24 or later.

```sh
npm ci --omit=dev --ignore-scripts
node src/main.ts token          # {"token":"…","hash":"…"}
cp config.example.json config.json   # put the hash in operatorTokenHashes
node src/main.ts --config config.json
```

The first stdout line is `{"ev":"listening","port":N}`, followed by one JSON log line per event. The relay won't start with an empty `operatorTokenHashes`. Give the token to `ade-core serve init --relay-token-file PATH` on each machine, never on a command line.

`SIGHUP` reloads `operatorTokenHashes`, limits, logging and the TLS certificate. `ADE_RELAY_PORT` and `ADE_RELAY_HOST` override `listen`.

## Endpoints

| Request | Auth | Purpose |
|---|---|---|
| `GET /ws?role=server&serverId=S&v=2` | `X-Ade-Relay-Token: <operator token>`, `Authorization: Bearer <route secret>` | daemon control socket |
| `GET /ws?role=server&serverId=S&v=2&connectionId=C` | same | daemon data socket for client C |
| `GET /ws?role=client&serverId=S&v=2` | `Authorization: Bearer <admission token>` | client; the relay picks C |
| `GET /agent?th=H` | `X-Ade-Relay-Proof: <ms>.<HMAC>` | a Mac answering Alma's phone app; H is the hex SHA-256 of the token in the phone's address |
| `GET /c/T/__alma_e2e__` | none here: T names the Mac, and the two prove the pairing code to each other | Alma's phone app |
| `GET /c/T/__alma_presence__` | none | 204 while that Mac is connected, else 502 |
| `GET /health` | none | `{"ok":true,"impl":"ade-relay","proto":2,"features":[…]}` |
| `GET /ready` | none | 200 while listening and under the buffer budget |
| `GET /metrics` | metrics listener only (default `127.0.0.1:7441`) | Prometheus text, no per-route labels |

Refusals happen before the upgrade: 400 for a malformed request, 401 for bad credentials, 404 for an unknown route or connection, 429 for a rate limit, 503 for the route cap or the buffer budget.

A client can also get 503 (logged as `route-starting`) when the route's daemon has connected but hasn't yet sent its first `clients` frame, which happens for one round trip after every relay or daemon restart. The relay can't judge a token then, so the client should retry as it does on any 503.

A client's 404 and 503 don't take an upgrade token. A 401 counts one auth failure toward that IP's block on that route (5 in 10 minutes), and toward a wider block across all routes (`authFailuresPerIp`, 30); for a client that is only a missing token or one the daemon hasn't admitted.

## Alma's phone app

The relay also joins [Alma](https://alma.now)'s iPhone and iPad app to a Mac running Shepherd, with the part of [alma-relay](https://github.com/yetone/alma-relay)'s wire protocol 1 that this needs (`src/alma.ts`). It is end-to-end encrypted with the pairing code, which the relay never sees. Alma's own desktop app can't use this relay: it doesn't sign in this way.

The operator token isn't sent: the Mac signs the pairing's hash and the time with the token's SHA-256 (`almaProof`). The hashes in `config.json` are therefore enough to sign in here, so keep that file private. There are no push notifications, and no TURN.

One socket carries all of a Mac's phones. A phone too slow to take what it is sent holds the Mac's socket back until it catches up, or is closed after 30 s without progress.

## Limits

`config.example.json` lists every limit with its default: upgrades per IP (authenticated daemons are exempt), auth failures per IP, sockets per IP, routes, clients per route, the pending queue per client, message size, backpressure (pause the sender above 4 MiB buffered, close both after 30 s stalled) and a 256 MiB buffer budget for the whole process.

## Logs

Routes appear only as `r:` plus 8 hex of an HMAC with a per-start salt. The relay never logs URLs, queries, headers, connection ids, tokens, admission hashes, payloads or a peer's close reason. IPs appear only on `deny` lines, as a /24 or /48 by default (`log.ip`: `none`, `prefix`, `full`). With `trustProxy`, only the last `X-Forwarded-For` hop is used.

## Deploy

- `ade-relay.service`: a systemd **user** unit for a dedicated non-root user (`systemctl --user enable --now ade-relay`, with lingering on).
- `ade-relay.system.service`: the system-wide variant, with `DynamicUser=yes` and the usual sandboxing.
- `Dockerfile`: an optional image (`node:24-bookworm-slim`, runs as `node`, port 7440).

Without TLS, anyone on the path can see the route secret and admission tokens. That allows denial of service only (replacing the daemon's control socket or using up slots); content stays end-to-end encrypted. Set `tls` once a certificate exists.

## Tests

```sh
node --test test/*.test.ts
```

Tests run the relay in-process on `127.0.0.1` with ephemeral ports.

## Licence

Apache-2.0. The routing is ported from Paseo; see `LICENSE` and `NOTICE`.
