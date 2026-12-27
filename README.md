# Shepherd

<img src="app/icon.svg" width="128" alt="Shepherd's icon: a border collie in a blue bandana">

An agentic development environment (ADE) for macOS, which can also run agents on your Linux machines. Its personal bot, a border collie, herds the other agents. Claude Code, Codex, Pi and Antigravity (`agy`) run as **real CLIs** inside [herdr-core](https://github.com/herdrdev/herdr-core) PTYs. The app shows each one either as a native chat or as the live terminal, and you can switch at any moment, even mid-turn. There is no ACP or headless protocol: the chat is a projection of the CLI's own session transcript, and its status comes from OSC 7501 (or is synthesized for Codex).

```
NSH app (app/)  ──line JSON/stdio──  ade-core (core/, Node 24)  ──framed hc connect──  herdr-core
                                         └─ tails ~/.claude, ~/.codex, ~/.pi, ~/.gemini/antigravity-cli transcripts
```

## Run

```sh
scripts/install-core.sh            # installs ~/.ade/bin/ade-core
cd app && nsh run --target macos
```

To install it as an app: `scripts/build-dmg.sh` builds `dist/Shepherd-<version>.dmg`, with the core
inside `Shepherd.app`; open it and drag Shepherd to Applications. It needs Node 24 or later, herdr-core
(`hc`) 0.1.23 or newer and the CLIs on the machine; it finds them through your login shell. Without
herdr-core, or with an older one, the sidebar's footer offers to install or update it. It is signed ad hoc,
so on another Mac, right-click ▸ Open the first time.

Pushing a tag (`git tag v0.16.61 && git push origin v0.16.61`) has GitHub Actions run the tests,
build the DMG and attach it to that tag's release (`.github/workflows/release.yml`).


Requires `hc` (herdr-core) 0.1.23 or newer, Node 24, and whichever of `claude`, `codex`, `pi` you use.

## Other machines

Shepherd can run agents on your Linux machines too, in the same sidebar, with full control. Both sides dial out to a small relay you run yourself, so neither has to reach the other, and the traffic is end-to-end encrypted. Every download below is checked against its checksum.

**1. The relay**, on a server that your Mac and your machines can reach (as root):

```sh
curl -fsSLO https://github.com/xiangsam/Bot-ADE/releases/latest/download/install-relay.sh
sudo sh install-relay.sh            # Node 24, the relay as a systemd service on port 7440
```

The relay starts with the server and logs to the journal: `systemctl status ade-relay`, `journalctl -u ade-relay -f`.

Open port 7440/tcp in your firewall yourself (the host's and your cloud provider's): the script never changes firewall rules, but tells you when `ufw` or `iptables` would block it. The operator token every machine needs is saved in `/etc/ade-relay/operator-token`.

**2. Each Linux machine.** Copy the operator token there first, as a 0600 file, then run as root:

```sh
curl -fsSLO https://github.com/xiangsam/Bot-ADE/releases/latest/download/install-linux.sh
sudo sh install-linux.sh --relay relay.example.net:7440 --token-file ~/relay-token
```

It installs Node 24, herdr-core (unless one new enough is there already) and the core in your `~/.local`, and the agents run as you. Run as root, the daemon is the system service `ade-core` (`systemctl status ade-core`, `journalctl -u ade-core -f`) and `ade-core` is on root's PATH as `/usr/local/bin/ade-core`. Run as another user, it is that user's own service (`systemctl --user status ade-core`, `journalctl --user -u ade-core -f`); turn on lingering once (`sudo loginctl enable-linger $USER`) so it keeps running after you log out. On the relay's own server, use `--relay 127.0.0.1:7440 --public relay.example.net:7440 --token-file /etc/ade-relay/operator-token`. Then install the agent CLIs you want there, for the same account, and log in to each one. Claude Code refuses its Bypass permissions mode as root; the other modes work.

**3. Pair your Mac:** on the machine, run `ade-core serve pair --wait`, and paste the link it prints in **Settings ▸ Machines ▸ Add Machine…**

To update either one, run its script again: settings, keys and pairings are kept. To install from a checkout instead of a release, `scripts/pack-core.sh --relay` builds both tarballs in `dist/`, and each script takes `--from <tarball>`. The relay also builds as a container (`docker build -t ade-relay relay`). More: [docs/remote.md](docs/remote.md) (machines, pairing, security) and [docs/relay.md](docs/relay.md) (the relay, TLS, proxies, limits). To use Shepherd from an iPhone through the same relay, with Shepherd's own app or with Alma's, see [docs/phone.md](docs/phone.md).

## Following sessions

Each CLI can change session under you (`/clear`, `/new`, `/resume`, compaction), from the chat or the terminal. The chat follows it:

| CLI | Signal |
| --- | --- |
| Claude Code | a per-launch `--settings` SessionStart hook writes the session to `$ADE_HOME/sessions/<agent>.json` |
| Pi | ADE's extension (`core/ext/ade-pi-session.ts`, loaded with `-e`) writes the same file |
| Codex | a per-launch `-c notify=…` wrapper (`core/ext/ade-codex-notify.sh`) marks each thread that finishes a turn, then runs your own `notify` command unchanged. Between turns, a new rollout holding the text ADE just sent, or one the process has open, moves the chat forward early |
| Antigravity | a per-launch `--settings` status line (`core/ext/ade-agy-status.sh`) keeps the conversation, model, effort and mode it is told in the same file, without your account's email, then runs your own status line |

Nothing is written to your CLI config files by Shepherd. Two CLIs keep a choice you make in the chat as their own default: Claude Code the effort, Antigravity the model and the effort.

## Test

```sh
cd core && npm test                # projectors, prompt parser, hc framing, codex session follow
cd app && nsh check && nsh test App.test.tsx   # incl. PromptCard on its own (test/PromptCardHarness.tsx)
ADE_HOME=/tmp/ade-test-home node scripts/drive.ts pi /tmp/x "hello" 60   # live end-to-end (see header for AGENT, PICK, KEEP)
```

The design system and motion inventory are in [app/DESIGN.md](app/DESIGN.md).
