# ADE

An agentic development environment for macOS. Claude Code, Codex and Pi run as **real CLIs** inside [herdr-core](https://github.com/herdrdev/herdr-core) PTYs. The app shows each one either as a native chat or as the live terminal, and you can switch at any moment, even mid-turn. There is no ACP or headless protocol: the chat is a projection of the CLI's own session transcript, and its status comes from OSC 7501 (or is synthesized for Codex).

```
NSH app (app/)  ──line JSON/stdio──  ade-core (core/, Node 24)  ──framed hc connect──  herdr-core
                                         └─ tails ~/.claude, ~/.codex, ~/.pi transcripts
```

## Run

```sh
scripts/install-core.sh            # installs ~/.ade/bin/ade-core
cd app && nsh run --target macos
```

Requires `hc` (herdr-core), Node 24, and whichever of `claude`, `codex`, `pi` you use.

## Test

```sh
cd core && npm test                # projectors, prompt parser, hc framing
cd app && nsh check && nsh test App.test.tsx
ADE_HOME=/tmp/ade-test-home node scripts/drive.ts pi /tmp/x "hello" 60   # live end-to-end
```

The design system and motion inventory are in [app/DESIGN.md](app/DESIGN.md).
