# Shepherd for iPhone

An NSH app that pairs with your Mac through your own relay and drives the Mac's core from the phone: its agents, Shepherd's threads, and the other machines the Mac reaches (their agents' ids start with the machine, as in `buildbox:1a2b3c4d`). No terminal, files or git on the phone.

## What's here

| Path | What it is |
|---|---|
| `src/remote/` | The protocol, with no NSH imports: the relay link, the Noise XK initiator (`Noise_XK_25519_ChaChaPoly_SHA256`), the framed records, the tunnel's calls and events, pairing links (`ade://pair#…`) and a session that reconnects with backoff. `noise/` and `records.ts` are copies of `core/src/remote`'s; keep them in step. `core/test/remote/phone-client-interop.test.ts` runs this code against the real daemon and relay. |
| `src/mac.ts` | Every method and event the phone uses on the Mac, with the Mac app's names and params. Change names here when the Mac side's `docs/phone.md` settles them. |
| `src/platform/` | NSH's WebSocket as the protocol's socket, and where the paired Mac's record is kept. |
| `src/store.ts` | The app's state, and what it does with the Mac's events. |
| `src/screens/` | Welcome (pairing), Home, Chat, New Agent (a sheet) and Settings. |
| `src/lib/`, `src/ui/` | Copied from `app/src`: the data types, formatting, prompt kinds, icons, Shepherd's head, the status dot and spinner, the Markdown look. |
| `test/` | A fake Mac (`fake-mac.ts`) and the harnesses the `*.test.tsx` files open. |

Pairing: on the Mac, **Pair iPhone…** shows a QR code. The iPhone's Camera reads it and opens Shepherd with the link, because the app claims the `ade` scheme (`nsh.json` `"schemes"`). **Paste Link**, or the field under it, takes a copied link. Before **Pair**, the app shows the Mac's name, relay and fingerprint, so you can compare the fingerprint with the one the Mac shows. NSH has no QR scanner of its own; the `nsh-extra` camera only takes photos.

The paired Mac's record (its key, route and relay, and this phone's key and relay token) is kept in `pairing/mac.json` in the app's data folder. That folder is created 0700 and sits inside the iOS app sandbox. NSH doesn't expose the keychain yet; when it does, the secrets belong there. **Settings ▸ Forget This Mac** deletes the record. Remove the iPhone on the Mac too.

The app reconnects with backoff (1 s, doubling, up to 30 s). It reconnects at once when it comes back to the foreground, when the network returns, after pull to refresh, and when you tap **Try Again**. While it's offline, the banner and chats say so and Send is off.

## Develop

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

This needs full Xcode (not just the Command Line Tools) with an iOS runtime:

```sh
cd ios && npm ci
nsh run --target ios                     # the simulator
nsh run --target ios --device <udid>     # a phone, with a development profile
```

`capabilities.network.hosts` is `["*"]`, because the relay is whatever host your pairing link names. NSH takes no narrower pattern for a host the user enters.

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
