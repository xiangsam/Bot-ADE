# Shepherd for iPhone and iPad

An NSH app that pairs with your Macs through your own relay and drives each Mac's core from the phone: its agents, Shepherd's threads, and the other machines the Mac reaches (their agents' ids start with the machine, as in `buildbox:1a2b3c4d`). No terminal, files or git on the phone.

## What's here

| Path | What it is |
|---|---|
| `src/remote/` | The protocol, with no NSH imports: the relay link, the Noise XK initiator (`Noise_XK_25519_ChaChaPoly_SHA256`), the framed records, the tunnel's calls and events, pairing links (`ade://pair#…`) and a session that reconnects with backoff. `noise/` and `records.ts` are copies of `core/src/remote`'s; keep them in step. `core/test/remote/phone-client-interop.test.ts` runs this code against the real daemon and relay. |
| `src/mac.ts` | Every method and event the phone uses on the Mac, with the Mac app's names and params. Change names here when the Mac side's `docs/phone.md` settles them. It also puts the Mac's key before every id that comes in and takes it off every id that goes out (`src/lib/ids.ts`): two Macs can use the same ids. |
| `src/platform/` | NSH's WebSocket as the protocol's socket, where the paired Macs' records are kept, and what this device is called. |
| `src/store.ts` | The app's state: the paired Macs, each with its own link, and what it does with their events. |
| `src/screens/` | Welcome (pairing, also of another Mac), Home, Chat, Crew (a thread's workers, or a swarm's members), New Agent (a sheet) and Settings. |
| `src/lib/`, `src/ui/` | Copied from `app/src`: the data types, formatting, prompt kinds, icons, Shepherd's head, the status dot and spinner, the Markdown look. |
| `test/` | Two fake Macs (`fake-mac.ts`; `crowded` is a busy day) and the harnesses the `*.test.tsx` files open. |

Pairing: on the Mac, **Pair iPhone…** shows a QR code. The iPhone's Camera reads it and opens Shepherd with the link, because the app claims the `ade` scheme (`nsh.json` `"schemes"`). **Paste Link**, or the field under it, takes a copied link. Before **Pair**, the app shows the Mac's name, relay and fingerprint, so you can compare the fingerprint with the one the Mac shows. NSH has no QR scanner of its own; the `nsh-extra` camera only takes photos.

The paired Macs' records (each Mac's key, route and relay, and this phone's key and relay token for it) are kept in `pairing/macs.json` in the app's data folder. A `mac.json` from before several Macs is moved into it. That folder is created 0700 and sits inside the iOS app sandbox. NSH doesn't expose the keychain yet; when it does, the secrets belong there. **Settings ▸ Forget** deletes a Mac's record. Remove the iPhone on that Mac too.

Several Macs: **Settings ▸ Pair Another Mac**, or the Camera's link while one is paired. Pairing a Mac again replaces its old pairing. Each Mac has its own connection, and one that is out of reach doesn't hold up the others. With one Mac nothing says which Mac a thing is on; with several, threads, the main chat's bubbles, machines and errors do. **Shepherd** is every Mac's main chat together, and a row over the field picks the Shepherd that hears a new message. A machine that several Macs reach is recognized by its key's fingerprint and listed once.

Home has two sides. **Threads** is Shepherd's: its main chat, the project threads and the topics. The main chat shows its own conversation only, as on the Mac; a project's or topic's replies are in its thread, where one that needs your call can be marked read. Each says how its workers stand; one that asks something is in the block over both sides, with whoever else needs you. **Agents** has only the user's own, in the Mac sidebar's sections, and a menu narrows them to a project or a machine. Shepherd's workers are never among them (`src/lib/crew.ts` says whose each agent is, by the Mac's own rule): open a thread and its workers are a line over the chat. A swarm is one row, its coordinator's. The search field finds all of them.

The look is the Mac app's (`app/DESIGN.md`) at a finger's size: rows with no boxes or lines, the CLI's glyph in its colour while it is active, blue as the only accent, amber for what needs you. The collie in the header is the flock's: its ears go up when someone needs you. A Mac that is connected says nothing.

A chat folds its steps, by the Mac's rule (`src/lib/folds.ts`): two or more tool and thinking rows in a row are one line, "Ran 4 commands, edited 2 files · 1m 12s", which opens in place. While the agent works, its last two steps show under the line. A thought by itself is one line too.

The message box holds the words and, under them, what runs the agent: its model, how hard it thinks, and its permissions (`src/lib/controls.ts` has the names, levels and rules, the Mac app's). Each opens a list (`src/ui/Pick.tsx`): a sheet on a phone, a popover on an iPad. A pick shows at once and gives way to the Mac's word; one that has to wait for the turn's end is said over the box. New Agent uses the same lists, as pages of its own sheet. An agent's actions are the system's menu, which headless tests can only open with `platform: "macos"`.

A reply's words can be selected; its web links open, a link to a file copies the path (the files are on the Mac), and Copy stands under the last reply of a turn. Dark mode follows the system, or what **Settings ▸ Appearance** says. Its colours are `theme.json`'s: `primary-text` and `destructive-text` are for blue and red words, which need more contrast than fills do.

iPad: when the window is wide enough (700 pt and a regular size class), Home stays beside the open page (`src/App.tsx`). It is the same navigation stack at every width, so turning the iPad or narrowing the window keeps the chat and what you typed. With room for it, a thread's workers stand beside its chat, as in the Mac's Work pane. The button at the chat's top left puts the list away.

The app reconnects with backoff (1 s, doubling, up to 30 s). It reconnects at once when it comes back to the foreground, when the network returns, after pull to refresh, and when you tap **Try Again**. While it's offline, the banner and chats say so and Send is off.

## Notifications and the lock screen

The Mac sends notifications through Apple (`docs/phone.md`, "Notifications"); `src/platform/notify.ts` asks for them (**Settings ▸ Notifications**), hands each Mac this device's token and opens what a press names. NSH's `nsh-extra` receives them.

One card for all agents, "2 need you · 4 working", stands on the lock screen and in the Dynamic Island (iOS 16.2 or later): `ext/flock` is a small crate whose Swift starts and updates it, and `ext/flock/swift/FlockWidget.swift` draws it in an extension of its own. iOS puts it up only from the app in front. After that a push wakes the app, which updates it from what the push carries. (A push certificate can't update it directly: Apple wants an APNs key for that.) After 30 minutes without news it says how old it is. `src/lib/flock.ts` puts several Macs' counts together.

The collie's faces are drawn by `node scripts/collie.ts`.

## Develop

Needs NSH 0.11 or later (`brew upgrade nsh`), for the icon with a dark version, and Rust for the native parts.

NSH builds the two native modules with Rust ([rustup](https://rustup.rs)); for iOS add its targets: `rustup target add aarch64-apple-ios aarch64-apple-ios-sim`.

```sh
cd ios
npm ci                 # @noble/* for the Noise code (NSH bundles them from node_modules)
nsh check              # type check
nsh test               # headless tests on the fake Mac
```

From `core/`, the interop test runs the protocol against a real daemon and relay. It is skipped when `ios/node_modules` is missing:

```sh
node --test test/remote/phone-client-interop.test.ts
```

## Run on a simulator or an iPhone

This needs full Xcode (not just the Command Line Tools) with an iOS runtime. Build the lock screen extension first, for the id the app is signed with; its own id is that with `.Flock` after it, and it needs a provisioning profile too (a wildcard one will do):

```sh
cd ios && npm ci
scripts/widget.sh dev.ade.shepherd       # your own app id
nsh run --target ios                     # the simulator
nsh run --target ios --device <udid>     # a phone, with a development profile
```

`capabilities.network.hosts` is `["*"]`, because the relay is whatever host your pairing link names. NSH takes no narrower pattern for a host the user enters.

To put it on a device under an id that isn't in `nsh.json`, package it (the id, identity and profiles stay out of the repository):

```sh
scripts/widget.sh "$APP_ID" iphoneos
nsh package --target ios --id "$APP_ID" --sign "$IDENTITY" --profile App.mobileprovision --profile Flock.mobileprovision
```

## TestFlight

Things you set up with Apple once:

1. Join the Apple Developer Program.
2. In Certificates, Identifiers & Profiles, register an App ID with a bundle id that you own. Put that id in `nsh.json` `"id"`. The placeholder `dev.ade.shepherd` isn't yours to use.
3. In App Store Connect, create the app record with that bundle id. Note its numeric Apple ID.
4. In App Store Connect ▸ Users and Access ▸ Integrations, create a team API key with the App Manager role. Download the `.p8` once and keep it outside this repository. `nsh` looks in `~/.appstoreconnect/private_keys/AuthKey_<key id>.p8` by default.
5. Create a TestFlight group, and put its name in `nsh.json` `store.ios.betaGroups`. The placeholder is "Internal Testers".

Never commit key ids, issuer ids, the app id or `.p8` paths. Pass them in the environment instead:

```sh
export NSH_APP_STORE_KEY_ID=…  NSH_APP_STORE_ISSUER_ID=…  NSH_APP_STORE_APP_ID=…
cd ios
nsh publish doctor ios                      # checks the credentials and the store config, read-only
nsh package --target ios                    # App Store-signed IPA; raise "build" in nsh.json each upload
nsh publish ios --testflight-only <the .ipa>
```

`store.ios.usesNonExemptEncryption` is `false`: the app uses encryption only to protect its own connection, which is exempt. Confirm this for your own export situation before you upload.

## Design

[DESIGN.md](DESIGN.md) has the rules, `src/ui/` the parts, and `test/Gallery.tsx` shows every part in each state. `scripts/cards.sh <folder>` draws the lock screen's card and the Dynamic Island in every state, on the Mac. `src/lib/status.ts` is the Mac app's own file: change it there and copy it.
