# Running the relay

The relay connects your Mac to your other machines when neither can reach the other directly. It is our own small Node server in `relay/`. Paseo's hosted relay and Paseo's relay image don't work with Shepherd, and there is no switch to make them work. For what the relay does on the wire, see `relay/README.md`.

One relay can serve many machines and many Macs. It can also carry Alma's iPhone and iPad app to your Mac: in Settings ▸ Phone ▸ Alma's iPhone app, connect over Relay with this relay's address and operator token, then scan the code. It needs Node 24 and one open TCP port, 7440 by default.

## Install

The quick way, as root on the server:

```sh
curl -fsSLO https://github.com/xiangsam/Bot-ADE/releases/latest/download/install-relay.sh
sudo sh install-relay.sh              # --port N for another port, --from <tarball> for your own build
```

It installs Node 24 in `/opt/ade-node` and the relay in `/opt/ade-relay`, and checks both against their checksums. It writes `/etc/ade-relay/config.json` and a new operator token in `/etc/ade-relay/operator-token` (root only, never printed). Then it starts the sandboxed service and checks `/health`. It never changes firewall rules: when `ufw` or `iptables` would block the port, it prints the command to open it, for you to run. Run it again to update; the config and the token are kept.

With Docker instead, from a checkout:

```sh
docker build -t ade-relay relay
docker run --rm ade-relay node --no-warnings src/main.ts token     # {"token":"…","hash":"…"}
# config.json: config.example.json with the hash in operatorTokenHashes
docker run -d --name ade-relay -p 7440:7440 -v "$PWD/config.json:/config/config.json:ro" ade-relay
```

By hand:

```sh
scripts/pack-core.sh --relay          # dist/ade-relay-<version>.tar.gz (production deps only)
```

On the host:

1. Unpack the tarball into `/opt/ade-relay`. It is pure JS, with no install scripts and no native modules.
2. Make an operator token. The relay keeps only its hash, and every machine's daemon needs the token itself:

   ```sh
   node /opt/ade-relay/src/main.ts token     # {"token":"…","hash":"…"}
   ```

3. Copy `config.example.json` to `/etc/ade-relay/config.json`, and put the `hash` in `operatorTokenHashes`. The hash can't be turned back into the token, but it is enough to connect a Mac for Alma's app through this relay (not to read anything, or to reach a machine). The service's user has to read this file, so keep that in mind on a host other people log in to.
4. Save the `token` in a 0600 file for the daemon (`serve init --relay-token-file PATH`). Don't put it on a command line, where `ps` would show it.
5. Install the unit and start it:
   - `ade-relay.system.service` runs the relay as a throwaway system user (`DynamicUser=yes`) with sandboxing. Copy it to `/etc/systemd/system/ade-relay.service`, then run `systemctl enable --now ade-relay`.
   - `ade-relay.service` is a user unit, for a host where you can't use system units. It needs linger on for its user.
6. Check it: `curl -fsS 127.0.0.1:7440/health` answers `{"ok":true,"impl":"ade-relay","version":"0.18.15","commit":"1a2b3c4",…}`, which says which relay runs; `node src/main.ts --version` says which is installed. Open 7440/tcp in the host's firewall.

The deploy script in `scripts/` runs `install-relay.sh` on a host over ssh (its `install` and `update` stages). Run it with `--dry-run` first to see each step.

`systemctl reload ade-relay` (SIGHUP) rereads the operator hashes, the limits, the logging settings and the TLS certificate. A changed `listen` or `metrics` setting needs a restart. Daemons reconnect by themselves after a restart, and so do the Macs.

## What the relay can see

The relay never sees what your agents do. Traffic is end-to-end encrypted (Noise XK) between your Mac and the machine, and each side checks the other's key.

What it does see:

- IP addresses, connection times and message sizes;
- each machine's route id, and an id for each connection;
- the bearer values sent when a connection opens: the operator token, a machine's route secret, and a Mac's admission token.

**Plain `ws://` is the default, and TLS is optional.** Without TLS, anyone on the network path sees the bearer values too. They can use them to deny service, by replacing a daemon's connection or using up its slots, but they can't read or forge traffic or pair a device. A challenge that keeps these bearers off the wire is planned.

To turn TLS on:

1. Set `"tls": {"cert": "…/fullchain.pem", "key": "…/privkey.pem"}` in the config. For the system unit, pass the files in with `LoadCredential=` in a drop-in, `/etc/systemd/system/ade-relay.service.d/tls.conf`, which updates keep (see the comments in the unit file).
2. Run `ade-core serve init --force --tls --public-tls …` on each machine.
3. Pair again.

Or terminate TLS in a proxy in front of the relay, as below.

### Logs

The relay logs one JSON line per event:

- A route shows only as `r:` plus 8 hex characters from an HMAC with a salt that changes at each start.
- URLs, query strings, headers, tokens, connection ids and payloads are never logged.
- IPs appear only on `deny` lines, cut to a /24 or /48 by default. `log.ip` can be `none`, `prefix` or `full`.

## Behind a proxy

A proxy can hold the certificate and pass WebSocket upgrades to the relay on `127.0.0.1:7440`.

- Set `"listen": {"host": "127.0.0.1", "port": 7440}` and `"trustProxy": true`. The relay then takes the client's address from the last `X-Forwarded-For` hop, for its per-IP limits.
- On the machines, use `--public relay.example.net:443 --public-tls`.
- **Keep the proxy from logging the query string and the auth headers.** The query holds the route id. Both proxies below log neither.

**Caddy** doesn't write access logs unless a site asks for them, so this is enough:

```caddy
relay.example.net {
	reverse_proxy 127.0.0.1:7440
}
```

If you do want access logs, drop the query and the bearer headers from them:

```caddy
relay.example.net {
	log {
		format filter {
			request>uri query {
				delete serverId
				delete connectionId
			}
			request>headers>Authorization delete
			request>headers>X-Ade-Relay-Token delete
		}
	}
	reverse_proxy 127.0.0.1:7440
}
```

**nginx** logs `$request` by default, and `$request` contains the query. Log `$uri` instead:

```nginx
log_format ade_relay '$remote_addr [$time_local] "$request_method $uri" $status $body_bytes_sent $request_time';

server {
    listen 443 ssl;
    server_name relay.example.net;
    ssl_certificate     /etc/letsencrypt/live/relay.example.net/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/relay.example.net/privkey.pem;
    access_log /var/log/nginx/ade-relay.log ade_relay;

    location / {
        proxy_pass http://127.0.0.1:7440;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_read_timeout 120s;
        proxy_buffering off;
    }
}
```

## Limits

The defaults are in `config.example.json`:

- 30 upgrades a minute per IP, with bursts up to 10. Authenticated daemons are exempt.
- An IP with 5 failed logins in 10 minutes is blocked for 10 minutes.
- 64 sockets per IP.
- 256 routes.
- 8 clients per route.
- 1 MiB per message.
- A 256 MiB buffer budget for the whole process.

When a limit is hit, the relay refuses with 429 or 503 before the upgrade, or closes the socket with 1013. `/ready` reports 503 while the process is over its budget.

Metrics, in Prometheus format, are served only on `metrics.listen` (default `127.0.0.1:7441`). They have no per-route labels.
