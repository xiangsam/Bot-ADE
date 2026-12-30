# Agents on your other machines

Shepherd can run agents on another computer, such as a Linux server or a build box, and show them in the same sidebar as this Mac's agents. They appear under the machine's name. You can start them, type into their terminals, chat with them, attach files and use git there, just as you do locally. The bot can dispatch work to them too.

There are three parts, and every connection dials out to the relay:

- **The relay** is a small server that both sides can reach. It passes encrypted bytes and can't read them. You run your own; see [relay.md](relay.md).
- **The daemon** is `ade-core serve`, running on the other machine as a systemd user service. It runs agents there, in that machine's own herdr-core.
- **Shepherd on your Mac** connects to each paired machine through the relay.

## Set up a machine

The quick way, as the user the agents should run as (root works too), with the relay's operator token in a 0600 file:

```sh
curl -fsSLO https://github.com/xiangsam/Bot-ADE/releases/latest/download/install-linux.sh
sh install-linux.sh --relay relay.example.net:7440 --token-file ~/relay-token
sudo loginctl enable-linger $USER
```

`install-linux.sh` does steps 1, 2, 4 and 5 below, and checks every download against its checksum. Run it again to update; settings, keys and pairings are kept. It takes `--public` and `--name` as `serve init` does, and `--from <tarball>` to install a core built with `scripts/pack-core.sh`.

By hand:

1. Install Node 24 or later and herdr-core (`hc`) in `~/.local`.
2. Unpack the core into `~/.local/share/ade-core`. `scripts/pack-core.sh` builds the tarball, and each release has it as `ade-core.tar.gz`.
3. **Install the agent CLIs you want (Claude Code, Codex, Pi, Antigravity) and log in to each one on that machine yourself.** Shepherd uses whatever is installed and logged in there. Terminal agents need nothing extra.
4. Point the daemon at your relay. The relay's operator token goes in a file or on stdin, never on the command line:

   ```sh
   ade-core serve init --relay relay.example.net:7440 --relay-token-file ~/.config/ade-relay/token
   ```

   - When the daemon reaches the relay at a different address from your Mac (for example, when both run on the same host), add `--relay 127.0.0.1:7440 --public relay.example.net:7440`.
   - `--tls` and `--public-tls` turn on wss:// once the relay has a certificate.
   - `--name` sets the name your Mac shows. It defaults to the host name.
5. Start the daemon as a service. As root: `ade-core serve install-unit --system` runs it as the system service `ade-core` (`systemctl status ade-core`, `journalctl -u ade-core -f`) and writes `/usr/local/bin/ade-core`. As another user: `ade-core serve install-unit` makes it your own user service; if it reports that lingering is off, run `loginctl enable-linger $USER` once, so it keeps running after you log out. `install-linux.sh` does this step for you. Do it before you pair: a pairing link works only while the daemon is running and connected to the relay.

The deploy script in `scripts/` runs both install scripts on a host over ssh as root, from your checkout (`install`, `update`, `status`, `remove`), and prints every command first. Run it with `--dry-run` to see what it would do.

## Pair your Mac

1. On the machine, with the daemon running (step 5 above), run `ade-core serve pair --wait`. It prints a link that looks like `ade://pair#…`, along with the time it expires (5 minutes by default; set it with `--ttl`, up to 60 minutes) and the machine's fingerprint. If the daemon isn't running or isn't connected to the relay, `pair` warns you, because the link won't work until it is.
2. On the Mac, open **Settings ▸ Machines ▸ Add Machine…** and paste the link. The preview shows the machine's name, relay, fingerprint and expiry. Check that the fingerprint matches the one the machine printed, then click **Add**.
3. On the machine, `--wait` prints `Paired: "<your Mac>" sha256:…`. That fingerprint is the one Settings shows as "This Mac's key".

A link works once. Anyone who has the link before it is used can pair with it, so treat it like a password until it expires, and use `--wait` so that you see who paired.

## Using a remote machine

- **New Agent** has a machine picker. On a remote machine, you choose the folder from that machine's projects and recent folders, a path field, or **Browse…**. The providers, models, modes and efforts all come from that machine.
- **Files you attach** are uploaded to the machine, up to 25 MiB each, and the agent gets the path there. Files attached on the start screen go there before the agent starts.
- **Things that only make sense on the Mac are hidden for remote agents:** Reveal in Finder, Open In, and the file picker. Drag and paste still work. Copy Conversation copies Markdown fetched from the machine.
- **Links:** a link from a remote agent opens only when it is `http` or `https`. An address on the machine itself, such as `http://localhost:5173`, opens in Shepherd's browser pane, which shows that machine's page (core v0.18.111 or later there).
- **Web pages on the machine:** the browser pane (**Show Browser** in an agent's toolbar) lists the web servers the machine runs, the project's own first, and shows one with a press. Shepherd carries the connection through the same encrypted tunnel: nothing on the machine is opened to the network, and on your Mac it is at a `127.0.0.1` address that closes after 10 idle minutes. Programs running on your Mac can reach that address meanwhile, those of its other users included. A page's other local servers (an API on another port) come along when they belong to the same project, up to 12 of them, each at its own port number on your Mac. Ports known for a service (PostgreSQL, Redis, Ollama and the like) never do. If your Mac already uses a port, the page's own number is kept in the address shown but another is used underneath, and the pane says when that may matter.
- **A project's own `.html` files** open too. They are served read-only from the project folder. A page can't read dotfiles, and of the files git ignores only scripts, styles, pictures and fonts, or the folder of an ignored page you opened yourself (`dist/index.html`). In a folder without git, it can read every file but the dotfiles.
- **Architecture:** the architecture page reads the project's map and code on the machine, as it does here. See [architecture.md](architecture.md).
- **Swarms** run on a remote machine too (core v0.18.110 or later there): type `/swarm <task>` in a remote agent's chat, or choose **New Swarm…** in one of that machine's workspaces. The coordinator, its workers and the board all live on that machine, so the swarm goes on while your Mac sleeps, and you see and steer it from Shepherd as you do one here. A swarm stays on one machine: its members can't be spread over several. In **Settings ▸ Swarms**, you can allow other models for the workers of each machine. For this the daemon answers the `ade` command there, through a socket only its user can open, and takes only `ade swarm …` from a swarm's own agents.
- **If the machine goes offline,** its agents stay in the sidebar, dimmed, with "offline since …", and Send is disabled. Shepherd reconnects by itself, with backoff, and at once after your Mac wakes from sleep. Open chats and terminals pick up where they were, and a terminal redraws its screen.
- **Projects' leaders** live on the machine too (core v0.18.140 or later there, with Claude Code logged in). The thread that leads a project whose code is on a machine runs there, with its notes, instructions, agreements and workers, so it goes on while your Macs sleep. Every Mac and phone that reaches the machine shows that one leader.
  - **Moving:** a leader that is on your Mac moves by itself after 10 quiet minutes, once you have read and answered it. Its notes and instructions are added to any that are there, a copy stays in `~/.ade/bot/.dreams/moved`, and its old chat is in Archived Sessions. Shepherd says why when one can't move yet.
  - **It stays on your Mac** when the project's code is there too, or when the project has been worked on on several machines. `/explore <machine>:<folder>` in its chat says where the project is.
  - **What stays on the Mac:** the main chat, topic threads, reminders, and what Shepherd knows about you.
  - **Something for your Mac:** a leader asks your main chat, which starts the work and sends back the result. With no Mac connected, the message waits. A leader can't start anything on your Mac by itself.
- **The bot** sees every machine: `ade machines` lists them, and `ade dispatch --machine buildbox --repo ~/src/app "…"` starts a worker there. Remote ids start with the machine, as in `buildbox:1a2b3c4d`. The bot has the same limits everywhere: it can't pick a mode, effort or fast tier, start a terminal, or type into one.

## Your other Macs

A Mac can be a machine too. The agents on your Studio then show in Shepherd on your Air, under the Studio's name, and work as a Linux machine's do. It uses the same relay, and nothing to install.

1. On the Mac you want to reach, open **Settings ▸ Machines** and turn on **Let them use this Mac**. If it doesn't know your relay yet, it asks for the relay's address and operator token. They are the same ones as in Settings ▸ Phone.
2. Click **Pair a Mac…** and copy the link. It works once, for 5 minutes.
3. On the other Mac, open **Settings ▸ Machines ▸ Add Machine…**, paste the link, check that the key is the one the first Mac shows, and click **Add**.

It goes one way. To reach each from the other, do the same the other way round.

- **It has to be awake, with Shepherd open.** Otherwise its agents show as offline, and come back by themselves.
- **What a paired Mac can do:** what you can. It runs agents and terminals there and reads any file your account can, so pair only your own Macs.
- **What stays on each Mac:** Shepherd itself (its chats, threads, memory and routines; leaders of projects on Linux machines are shared, see above), the machines it is paired with (pair those with each Mac), and its settings.
- **Workers:** one that your Air's Shepherd starts on the Studio reports to the Air's Shepherd. On the Studio it is an agent like any other.
- **To stop it:** click **Remove…** by a Mac under **Your other Macs**, or turn the switch off for all of them.

Don't run `ade-core serve` on a Mac that has Shepherd: two cores would manage the same agents.

## Revoke access

- **From the Mac:** in **Settings ▸ Machines**, click **Remove…**. If the machine is online, it drops this Mac's key at once. If it is offline, the row shows "Removing…" for up to 30 seconds while the Mac tries to reach it. If it can't, the Mac forgets the machine anyway and shows the `ade-core serve devices rm <id>` command to run on the machine, which cuts this Mac off there. You can run the command the row shows at any time.
- **From the machine:**
  - `ade-core serve devices` lists the paired Macs with their fingerprints and when each was last seen.
  - `ade-core serve devices rm d_…` revokes one. Its session closes within a few seconds, and the relay stops admitting it.
- **`ade-core serve rotate-route`** gives the machine a new route on the relay, and revokes every Mac.
- **`ade-core serve rekey`** gives the machine a new key and route, and revokes every Mac. Use it if you think the machine's key has leaked.

Both `rotate-route` and `rekey` take effect when the daemon restarts (`sudo systemctl restart ade-core`, or `systemctl --user restart ade-core` for a user service). After either one, each Mac must pair again: on the Mac, remove the machine, then add it with a new `ade-core serve pair` link.

## Security

Traffic between your Mac and the machine is encrypted end to end with Noise (`Noise_XK_25519_ChaChaPoly_SHA256`), and both ends are authenticated by key. Your Mac pins the machine's key when you pair, and a changed key is refused ("machine identity changed"), never offered as a prompt to accept. There is no unencrypted mode.

**By default the relay is plain `ws://`, and TLS is optional.** Without TLS, anyone on the network path, as well as the relay's operator, can see:

- IP addresses, timing and sizes;
- the route id;
- the bearer values: the machine's route secret, the operator token, and the admission tokens.

With those bearer values, an observer can only deny service: they can replace the daemon's connection to the relay or use up its slots. They still can't read or change what your agents do, and they can't pair a new Mac, because pairing needs a secret that travels inside the encrypted channel. Put the relay behind TLS when you have a domain for it ([relay.md](relay.md)).

| Who | Can | Can't |
|---|---|---|
| The relay's operator, or someone on the path | see IPs, timing and sizes; capture the bearer values and use them to deny service | read or forge traffic; pair a device; pose as the machine |
| Someone with an unused pairing link | pair before it expires (5 minutes by default, up to 60 with `--ttl`) | use it after it has been used |
| Someone with a copy of `~/.ade/remote/machines.json` | act as this Mac until you revoke it on the machine | anything after `serve devices rm`, `rotate-route` or `rekey` |
| A compromised or prompt-injected remote machine | lie in anything it sends, its swarms and their boards included | make your Mac open a file, an app or a non-web link; reach your Mac's own agents; reach another machine |
| The bot | drive coding agents on every machine | pick a mode, effort or fast tier; start a terminal or type into one; create agents directly |

**Your Mac keeps each machine's key in `~/.ade/remote/machines.json`.** The file is readable only by your user, but that includes every program you run as yourself, local agents among them. Anyone who copies it can act as this Mac on that machine until you revoke the key there. That is no more exposure than your SSH keys already have.

## When something goes wrong

| Problem | What to do |
|---|---|
| This link has expired / isn't a pairing link | Run `ade-core serve pair` again and paste the new link. |
| This link was already used | Someone paired with it. On the machine, `ade-core serve devices` shows who. |
| The machine hasn't let this link in yet | The daemon picks up a new link within a few seconds. Wait, then click **Add** again. If it keeps failing, check that the daemon is running (`ade-core serve status`); if it is, the link was already used. |
| The machine's daemon isn't connected to the relay | On the machine, check `ade-core serve status` and `journalctl -u ade-core` (`journalctl --user -u ade-core` for a user service). |
| …hasn't been on the relay for N min | Either the daemon is stopped, or the machine's keys changed (`serve rekey` or `rotate-route`). If `ade-core serve status` shows it connected, remove the machine here and pair again with a new link. |
| Can't reach the relay | Check the address, the port and the firewall. `curl http://relay:7440/health` should answer. |
| Revoked | The machine dropped this Mac's key. Remove the machine in **Settings ▸ Machines**, then pair again with a new link. |
| Machine identity changed | The machine has a new key (`serve rekey`, or a reinstall). If you didn't expect that, find out why before you pair again. |
| Update Shepherd on … | The two cores speak different protocol versions. Update the older one. |
| Which version runs where? | **Settings ▸ Machines** shows each machine's core version, and "older than this Mac's" when it is. On the machine, `ade-core --version` is what's installed and `ade-core serve status` what the daemon runs (restart it to run the installed one). |
