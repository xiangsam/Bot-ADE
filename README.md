# Shepherd

<img src="app/icon.svg" width="128" alt="Shepherd's icon: a border collie in a blue bandana">

An agentic development environment (ADE) for macOS. Its personal bot, a border collie, herds the other agents. Claude Code, Codex and Pi run as **real CLIs** inside [herdr-core](https://github.com/herdrdev/herdr-core) PTYs. The app shows each one either as a native chat or as the live terminal, and you can switch at any moment, even mid-turn. There is no ACP or headless protocol: the chat is a projection of the CLI's own session transcript, and its status comes from OSC 7501 (or is synthesized for Codex).

```
NSH app (app/)  ──line JSON/stdio──  ade-core (core/, Node 24)  ──framed hc connect──  herdr-core
                                         └─ tails ~/.claude, ~/.codex, ~/.pi transcripts
```

## Run

```sh
scripts/install-core.sh            # installs ~/.ade/bin/ade-core
cd app && nsh run --target macos
```

To install it as an app: `scripts/build-dmg.sh` builds `dist/Shepherd-<version>.dmg`, with the core
inside `Shepherd.app`; open it and drag Shepherd to Applications. It needs Node 24 or later, herdr-core
(`hc`) and the CLIs on the machine; it finds them through your login shell. It is signed ad hoc,
so on another Mac, right-click ▸ Open the first time.

Pushing a tag (`git tag v0.16.61 && git push origin v0.16.61`) has GitHub Actions run the tests,
build the DMG and attach it to that tag's release (`.github/workflows/release.yml`).


Requires `hc` (herdr-core), Node 24, and whichever of `claude`, `codex`, `pi` you use.

## Following sessions

Each CLI can change session under you (`/clear`, `/new`, `/resume`, compaction), from the chat or the terminal. The chat follows it:

| CLI | Signal |
| --- | --- |
| Claude Code | a per-launch `--settings` SessionStart hook writes the session to `$ADE_HOME/sessions/<agent>.json` |
| Pi | ADE's extension (`core/ext/ade-pi-session.ts`, loaded with `-e`) writes the same file |
| Codex | a per-launch `-c notify=…` wrapper (`core/ext/ade-codex-notify.sh`) marks each thread that finishes a turn, then runs your own `notify` command unchanged. Between turns, a new rollout holding the text ADE just sent, or one the process has open, moves the chat forward early |

Nothing is written to your CLI config files.

## Test

```sh
cd core && npm test                # projectors, prompt parser, hc framing, codex session follow
cd app && nsh check && nsh test App.test.tsx   # incl. PromptCard on its own (test/PromptCardHarness.tsx)
ADE_HOME=/tmp/ade-test-home node scripts/drive.ts pi /tmp/x "hello" 60   # live end-to-end (see header for AGENT, PICK, KEEP)
```

The design system and motion inventory are in [app/DESIGN.md](app/DESIGN.md).
