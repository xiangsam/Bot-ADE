# Shepherd on your iPhone or iPad

An iPhone or iPad can pair with your Mac, or with several Macs, and drive Shepherd from anywhere. From the phone you can see your agents and Shepherd's threads, read their chats as they happen, answer their questions, send and queue messages, and start new coding agents. That covers the agents on this Mac and those on the machines the Mac is paired with ([remote.md](remote.md)).

The phone dials your Mac through your own relay ([relay.md](relay.md)), the same one your machines use. The Mac hosts a route of its own there, as `ade-core serve` does on a Linux machine, and traffic is encrypted end to end between the phone and the Mac.

## How it connects

Every connection goes through your relay, and the phone talks only to your Mac:

```
Linux machines (ade-core serve)  ⇄  relay  ⇄  Mac (Shepherd's core)  ⇄  relay  ⇄  iPhone
```

- Each machine dials the relay; your Mac reaches it there, as it does today.
- The phone dials the relay too, and reaches only your Mac. It never connects to a machine, holds no machine's key, and needs nothing set up on the machines.
- The Mac passes the phone's calls on: the phone sees every machine your Mac is paired with, with its agents (ids like `buildbox:1a2b3c4d`), and hears when a machine goes offline or comes back.
- **So the phone needs the Mac awake and online, with Shepherd running.** While the Mac sleeps or is offline, the phone can't reach it or any machine, even if the machines are up.

## Turn on Phone access

1. On the Mac, open **Settings ▸ Phone**.
2. Under **Relay**, enter the relay's `host:port`. When your machines already use a relay, the row offers it: click **Use It**. Turn on **TLS** once the relay has a certificate.
3. Under **Operator token**, paste the relay's operator token (on the relay host, it is in `/etc/ade-relay/operator-token`). It is entered once and kept in `~/.ade/remote/host/operator-token` (0600). Shepherd never shows it again, never logs it and never sends it to the phone.
4. Turn on **Phone access**. When the Mac is on the relay, the row says **Ready for your phone**.

The Mac connects to the relay only while Phone access is on. It reconnects by itself, with backoff, and at once after the Mac wakes from sleep.

## Pair an iPhone

1. Click **Pair iPhone…** (for an iPad too). The sheet shows a QR code, this Mac's key ("sha256:…") and how long the code is good for (5 minutes).
2. On the iPhone, point the Camera at the code and open the link (`ade://pair#…`). The Shepherd app shows the Mac's name and key: check that the key is the one on the Mac's sheet, then pair.
3. The sheet says **Paired: <phone>** and closes. The phone is listed under **Paired phones**.

**Copy Link** puts the same link on the clipboard, for a phone that can't scan the screen. Shepherd writes the clipboard only when you click it.

A code works once. Anyone who has the code or the link before it is used can pair with it, so treat it like a password until it expires.

## Several Macs

A phone can pair with more than one Mac. Turn on Phone access on each, then in the phone app choose **Settings ▸ Pair Another Mac**, or point the Camera at the other Mac's code. The Macs can share a relay or use different ones, and they learn nothing of each other.

- Home's **Agents** side lists the agents of every Mac and of the machines it reaches, together; each row says where it runs, and the menu over the list narrows it to one machine or project. A machine paired with several of your Macs is there once, and the phone reaches it through whichever Mac is online. Shepherd's workers are in its threads, not in this list.
- **Shepherd** is every Mac's main chat in one timeline, and each message says which Mac it came from. Projects and topics have their own threads under it. A reply goes to that Mac. For a new message, choose the Mac above the field.
- When one Mac sleeps, its own agents, its Shepherd and threads, and the machines that no other Mac reaches are out of reach. The rest goes on.
- Pairing with the same Mac again replaces the old pairing in the app. The Mac still lists the old one under **Paired phones** until you remove it.

## Notifications

The Mac tells your phones when an agent needs you, stops with an error or finishes, when one of Shepherd's threads has news, and when a reminder is due. Apple delivers them, and takes them only from someone who holds the app's push certificate:

1. Export the app's push certificate **with its private key** from Keychain Access as a `.p12` file.
2. On the Mac, open **Settings ▸ Phone ▸ Notifications**, choose the file and enter its password. The app it is for is read from the certificate; it has to be the app on your phone.
3. In the phone app, turn on **Settings ▸ Notifications**. **Lock Screen Status** there is the card that says how many agents need you and how many work, on the lock screen and in the Dynamic Island. It goes up while the app is open; from then on each notification brings it up to date, and after 30 minutes without news it says how old it is.

- They pass through Apple unencrypted, so they name the agent, its project and machine, and the kind of answer it waits for ("Wants to run a command."). A command, a file, a question's text and a reply are never in them. An agent that still goes by the first words you wrote to it is called by its kind ("Codex agent").
- A worker's end isn't told: its thread tells you. Its question is.
- The number on the app's icon is how many need you, as its home page counts them.
- The Mac waits a few seconds first, and a minute while you are using it. What you answer or read meanwhile isn't sent, and what was sent is taken back once you have dealt with it elsewhere. Neither is anything while the phone app is open.
- The Mac has to be awake, as for everything else on the phone.

The certificate and its key are kept in `~/.ade/remote/host/push.pem` and the phones' push tokens in `push.json` beside it (both 0600). Whoever has the certificate and a token can send that phone notifications in the app's name, but can't read anything.

## Remove a phone

In **Settings ▸ Phone**, click **Remove…** beside the phone. Its connection closes at once, and the relay stops admitting it. To use that phone again, pair it with a new code.

## What a phone can and can't do

A phone is you, away from the Mac. It can:

- list agents and Shepherd's threads, and hear when they change;
- open a chat, page back through it, and get its new rows as they come;
- send a message, queue one, take it back or send it now, interrupt, and answer a permission prompt or a question;
- change what runs an agent: its model, its mode (permissions, access or thinking) and its effort;
- mark an agent seen or unread, rename it, pin it, stop it, and resume it;
- start Claude Code, Codex, Pi or Antigravity on this Mac or another machine, with the model, mode and effort you choose, as the Mac's New Agent does;
- start a thread.

It can't:

- start a terminal (the `shell` harness), see one, or type into one. That includes the terminals ADE runs for worktree setups, servers and scripts;
- read or browse files, attach files or images, or use git;
- change settings, routines or the nightly dream;
- pair, rename or remove machines, or pair another phone;
- use the bot's `ade` socket.

On this Mac, a phone starts an agent only in your home folder, in a project Shepherd knows, or in a new scratch folder. A machine checks its own folders, as it does for the Mac.

## Security

The phone and the Mac speak Noise (`Noise_XK_25519_ChaChaPoly_SHA256`), and both ends are authenticated by key. The phone pins the Mac's key when it pairs. The Mac keeps the phone's key and refuses any other.

As for your machines, the relay is plain `ws://` by default, and TLS is optional. Without TLS, someone on the network path can see the bearer values (the route secret, the operator token, a phone's admission token) and use them to deny service, but not to read or change anything, or to pair.

| Who | Can | Can't |
|---|---|---|
| The relay's operator, or someone on the path | see IPs, timing and sizes; capture the bearer values and use them to deny service | read or forge traffic; pair a phone; pose as the Mac |
| Someone with an unused pairing code or link | pair before it expires (5 minutes) | use it after it has been used or has expired |
| Someone with a paired phone, unlocked | what you can do from it (above) | use a terminal, files, git or settings; pair another device |
| Someone with a copy of `~/.ade/remote/host/` | pose as this Mac to your phones, and use the relay as the Mac does | anything once you start over with a new key (below) and pair the phones again |
| A compromised remote machine | lie in what it sends | reach the phone, or anything else the Mac refuses it |

`~/.ade/remote/host/` (0700) holds the Mac's host key and route secret (`host.json`), the operator token, the paired phones (`devices.json`) and the codes not yet used (`pairing/`), all 0600. Like the keys for your machines, it is readable by every program you run as yourself. If you think it has leaked, start over with a new key: turn Phone access off, quit Shepherd, delete `~/.ade/remote/host/`, then set up Phone access again and pair your phones with new codes (remove the Mac in the phone app first).

## Phone API

What follows is what the phone app implements. The wire is the same as between a Mac and a machine ([remote.md](remote.md)), with the phone in the Mac's place:

1. **Pairing link.** `ade://pair#<base64url of JSON>`:

   ```json
   {"v":1,"name":"Studio","sid":"<route id, 43>","dk":"<Mac's X25519 key, b64url 43>","relay":{"endpoint":"relay.example.net:7440","useTls":false},"pt":"<pairing token>","ct":"<admission token>","exp":1797000000000}
   ```

   `exp` is in ms. The Mac's name in a link is cut to 32 characters, so most links stay under 400 characters and scan easily. The format is the one `ade-core serve pair` prints.

2. **Relay socket.** `ws(s)://<relay.endpoint>/ws?role=client&serverId=<sid>&v=2`, with the header `Authorization: Bearer <admission>`. While pairing, `<admission>` is the link's `ct`, and after that the `relayToken` from `tunnel.hello`. Per-message deflate off. The relay answers 401 for an admission it doesn't know (an expired, spent or revoked one, or a link the Mac hasn't published yet: try again once a few seconds later), 404 when the Mac isn't on the relay, and 503 while its route restarts.

3. **Noise XK.** The phone is the initiator, with its own static X25519 key and the Mac's key from `dk`. The prologue is `"ade-relay-e2ee/1\0" + sid`. Binary messages: `0x01` msg1 (empty payload), `0x02` msg2 (payload `{"v":1}`), `0x03` msg3 with payload `{"v":1,"pair":"<pt>","name":"<phone's name>"}` while pairing and `{"v":1}` after. Then `0x10` protected records, framed as in `core/src/remote/records.ts`. The Mac closes with 4003 when it refuses the phone (an unknown key, or a spent or expired `pt`).

4. **Tunnel.** One JSON message per frame. Request `{"id":1,"m":"…","p":{…}}`; reply `{"id":1,"r":…}` or `{"id":1,"e":{"message":"…","kind":"…"}}`; event `{"ev":"…","d":…}`. The phone sends `tunnel.ping` at least every 15 s: the Mac closes a tunnel it hasn't heard from in 45 s.

5. **Close codes.** 4000 another session of the same phone took over, or the Mac woke from sleep (reconnect); 4003 refused; 4004 protocol error; 4009 or 1008 "Revoked": the phone was removed (don't reconnect; pair again); 1001 the Mac turned Phone access off or quit (reconnect with backoff).

### Methods

Ids are the Mac app's: an agent on the Mac has a bare id (`1a2b3c4d`), and one on a machine a namespaced id (`buildbox:1a2b3c4d`). Every agent carries `machine`: `"local"` or the machine's slug. Params not listed are dropped. Any other method is refused with `kind: "phone_refused"`.

| Method | Params | Result |
|---|---|---|
| `tunnel.hello` | `{proto: 1, minProto: 1}` | `{proto, minProto, core, os, arch, host, home, hcConnected, caps, device, kind: "mac", relayToken?}`. `relayToken` comes once, in the first hello after pairing: keep it (Keychain), it is the phone's admission from then on. |
| `tunnel.ping` | `{t?}` | `{t}` |
| `tunnel.revokeSelf` | | `{revoked: true}`; the Mac forgets the phone and closes with 4009. |
| `hello` | | `{version, core, connected, hc, machines: Machine[], device}` |
| `push.register` | `{token, sandbox?, app?, done?, card?}` | `{on, reason?}`: this phone's push token (hex). `app`: its bundle id, which has to be the certificate's. `done: false`: not when work finishes. `card`: its lock screen shows the flock. `reason`: `no_certificate` or `other_app`. |
| `push.unregister` | | `null` |
| `push.front` | `{on}` | `null`: whether the app is in front. While it is (a new connection counts as in front), nothing is pushed. |
| `push.card` | `{on}` | `Card`: the lock screen's card came or went; how things stand now |
| `agents.list` | | `Agent[]` (as `app/src/lib/core.ts` declares it) |
| `agents.create` | `{provider: "claude"\|"codex"\|"pi", cwd?, prompt?, title?, model?, mode?, effort?, fast?, worktree?: {branch?, base?, name?}, scratch?, machine?}` | `Agent`. `machine` is a machine's slug (absent or `"local"`: this Mac); `cwd` is a path there. `scratch: true` needs no `cwd`. Modes and efforts are those `providers.modes` / `providers.efforts` list. |
| `agents.send` | `{id, text, mid?}` | `null`. `mid`: the message's own id (8–64 of `\w-`): sent again under it, it goes only if it hadn't. |
| `agents.keys` | `{id, keys: string[], option?: string, text?, question?, ask?}` | `null`: answers the agent's `prompt` card, with an option's `keys` and label (and `text` for an input row). `question` and `ask` are the card's `question` and `id`: refused when that one was answered or another is up, also one with the same words. |
| `agents.queue` | `{id, text, mid?}` | |
| `agents.unqueue` | `{id, key}` | |
| `agents.sendQueued` | `{id, key}` | |
| `agents.interrupt` | `{id}` | |
| `agents.setMode` | `{id, mode}` | `{mode?, queued?, confirming?}`: a mode by its label ("Plan", "Full Access", "High" for Pi). `queued`: once the turn ends; `confirming`: the CLI asks first, with a card. |
| `agents.setEffort` | `{id, effort}` | `{effort?, queued?}`: a level's id ("xhigh") |
| `agents.setPlan` | `{id, on}` | `{plan}`: Codex's Plan mode |
| `agents.resume` | `{id}` | `Agent` |
| `agents.stop` | `{id}` | |
| `agents.seen` / `agents.unread` | `{id}` | |
| `agents.rename` | `{id, title}` | |
| `agents.pin` | `{id, pinned: boolean}` | |
| `chat.open` | `{id}` | `{items: ChatItem[], more, agent}`: the last page; `more` rows come before it. The phone then hears the chat's events until `chat.close`. |
| `chat.page` | `{id, before?, limit?, item?, room?}` | `{items, more}`: rows before `before` (the oldest row the phone holds). |
| `chat.around` | `{id, item}` | `{items, more, later}`: a window around an old row; `chat.later` pages forward from it. |
| `chat.later` | `{id, after}` | `{items, later}` |
| `chat.users` | `{id}` | `{users: [{id, text, n, images?}]}` |
| `chat.close` | `{id}` | `null` |
| `threads.list` | | `[{id, title, kind: "general"\|"project"\|"custom", project?, state, unread, activity, lastReply?}]` |
| `threads.create` | `{title?, project?}` | `Agent` (a thread is an agent with `role: "bot"`) |
| `projects.list` | `{machine?}` | `[{path, name}]` |
| `machines.list` | | `Machine[]` (the first is this Mac, slug `"local"`) |
| `providers.models` | `{machine?, fresh?}` | the models per harness |
| `providers.modes` | `{machine?}` | `{claude: {label, options: [{id, label}]}, …}` |
| `providers.efforts` | `{machine?}` | the effort levels per harness |

The model has no method of its own: it is a `/model <id>` message (`agents.send`, or `agents.queue` while Codex or Pi works). A Mac from before `agents.setMode`, `agents.setEffort` and `agents.setPlan` refuses them with `phone_refused`.

A push carries, beside Apple's `aps`, `shepherd: {v: 1, mac, agent?, kind?, card}`. `mac` is the last 16 characters of the Mac's fingerprint, `agent` the id its press opens, `kind` one of `needs`, `error`, `done`, `reminder` and `over` (what an earlier one told is answered or gone: it takes that one's place without a sound, and `close` is the notification's id for the app to remove), and `card` is `{at, needs, working, rows: [{agent, title, place?, ask?, failed?, since?, wait?}], ended?, front?}`, as things stood at `at` (ms): `rows` names three at most, who asks first (`ask`), then who has worked the longest (`since`, ms), and `front` is the first of them for an app from before `rows`. An alert also has `content-available`, so that the woken app can bring the lock screen up to date; a silent push has the card alone.

Refused for a terminal agent (`provider: "shell"`, or a `role` of `setup`, `service` or `script`): `agents.send`, `agents.keys`, `agents.queue`, `agents.sendQueued`, `agents.interrupt`, `agents.resume`, `agents.setMode`, `agents.setEffort` and `agents.setPlan`.

Error kinds the phone should know: `phone_refused` (not a phone's to call), `forbidden` (a folder outside the home folder and the known projects), `not_found`, `machine_offline` (the agent's machine is out of reach), `unknown_machine`, `bad_request`.

### Events

| Event | Data | Sent |
|---|---|---|
| `agents` | `{agents: Agent[], full?: true}` | Always. With `full`, it is the whole list; without, the agents that changed. Threads change through it too (agents with `role: "bot"`). |
| `agent.removed` | `{id}` | Always. |
| `machines` | `{machines: Machine[]}` | Always. |
| `chat.items` | `{id, items: ChatItem[]}` | For a chat this phone has open: rows that changed and new rows. An old row from outside the phone's own window isn't sent: the Mac app and each phone hold their own part of the chat. |
| `chat.reset` | `{id, items, more}` | For a chat this phone has open: replace what it holds. |

Image paths in chat rows (`imagePaths`) are files on the Mac: the phone gets `""` for each, so it can count them but not fetch them.

## Alma's app instead

[Alma](https://alma.now)'s iPhone and iPad app can also show the agents on this Mac and its machines. Shepherd answers it in Alma's place; Alma itself isn't needed on the Mac. Alma can change its app at any time, so an update of it may break this.

1. On the Mac, open **Settings ▸ Phone** and go to **Alma's iPhone app**.
2. Choose how the phone connects:
   - **This network**: straight to this Mac, on the same Wi-Fi or over a VPN. Nothing else is needed.
   - **Relay**: from anywhere, through the relay your machines use (v0.18.129 or later) or an [alma-relay](https://github.com/yetone/alma-relay). For Shepherd's relay, **Operator token or key** is its operator token.
3. Turn on **Allow Alma's app**, click **Show Code…** and scan the code with Alma. The code holds the address: scan it again after changing how the phone connects.

If `/etc/ade-relay/operator-token` isn't on the relay's host (an older install), the same token is `operatorToken` in `~/.ade/remote/daemon.json` on any machine that uses the relay. That file holds private keys too: copy only the token.

Unlike a Shepherd pairing code, this one keeps working, and for any number of phones. Whoever has it can use your agents, until you click **New Code…**, which cuts off every phone. The code is kept in `~/.ade/remote/alma/alma.json` (0600). Chats are encrypted between the phone and the Mac, so a relay can't read them. There are no notifications while Alma's app is closed. Editing a message with pictures from the phone sends it again without them (Retry keeps them).
