# The phone's design

Shepherd on an iPhone or iPad answers one question first: **does anyone need me?** Someone opens it a few times a day, for half a minute, with one thumb. Each page puts who waits on top, makes the answer one press, and says the rest quietly.

It is the Mac app's sibling (`../app/DESIGN.md`): the same colours, words and collie, at a finger's size. Three things make up the design and have to agree: this file, the parts in `src/ui/`, and the gallery (`test/Gallery.tsx`) that shows every part, light and dark. A change to one is a change to all three.

## Six rules

1. **Who waits comes first.** Amber, on top, one press from the answer. Nothing else is amber.
2. **Say it once, in few words.** A label that is clear needs no note. A page explains only what would surprise, cost something or be unsafe.
3. **What one changes is on the first page; what one looks up is a page further.** (Settings: the choice of notifications, against a Mac's fingerprint.)
4. **The answer shows at once.** A press changes the page before the Mac has heard of it, and goes back, with a reason, if it didn't work.
5. **White ground, hairlines, one blue.** A box only around what belongs together. No shadow but on what floats over a page.
6. **A button does what it says, no more.** An approval gets short names only when its answers are beyond doubt (`src/lib/approve.ts`).

## Colour (`theme.json`)

| Role | Is | Never |
|---|---|---|
| `primary` | what can be pressed and is the main thing; the choice made | a state |
| `primary-text` | blue words | on a filled button |
| `warning`, `warning-text`, `warning-tint` | someone waits for you; something is away | decoration, "note" |
| `info` | at work, and waiting on what it started | |
| `success`, `success-text` | connected; a new reply | at work |
| `destructive`, `destructive-text`, `danger-tint` | failed; what can't be undone | |
| `foreground` / `muted-foreground` / `faint` | what is read / beside it / times and hints | `faint` for anything one must read |
| `background`, `card`, `well` | the page, a box on it, sunk into either | |
| `selection`, `pressed` | the open row, quiet buttons; under a finger | |

Words use the `-text` roles, which keep 4.5:1 on every ground they stand on. A state is never told by colour alone: a dot has words beside it, work turns, a wait is a still ring.

## Text (`src/ui/type.ts`)

| Style | Size | For |
|---|---|---|
| `title` | 22/28 bold | the app's name, a page that is one message |
| `headline` | 17/22 semibold | a page's or sheet's title, a large button |
| `heading` | 19/25 semibold | a part of a long reply |
| `read` | 17/25 | what an agent wrote |
| `body` | 16/22 | your messages, rows, fields, answers |
| `second` | 15/20 | banners, small buttons, empty pages, a thought |
| `note` | 13/18 | under a title, a group's heading, a time |
| `mono` | 13/18 | commands, output, fingerprints (a word of code in a sentence keeps a 4 pt corner) |

Two weights: regular, and semibold for the one word that leads. Nothing is smaller than 13. All of it follows the reader's text size: what stands side by side goes underneath above 150 % (`hugeText()`), give heights as `min-h`, let a label wrap or cut itself, and never fix the height of what holds text.

## Space

- **Sides:** 16. A row's pressed ground starts at 8, so its words start at 20. A centred message has 32.
- **Between:** 4 inside a line's words, 8 between things that belong together, 12 between groups, 24 before a new subject.
- **Heights:** 44 is the least a finger gets (a smaller capsule reaches it with `hitSlop`); 50 for form rows, answers and large buttons; 52 for a page's top; 56 for list rows.
- **Corners:** 10 for fields, wells and rows; 14 for boxes, banners and buttons; 20 for bubbles, sheets, the message field and what the agent asks; full for capsules.
- **Icons:** 12 beside a note, 16 in a line, 22 on their own.
- **Wide windows:** text stays within 720 pt, a chat within 820. The list and a thread's workers stand beside the chat; their edge (`Divider`, a grip a finger wide) makes them wider, narrower or puts them away, the chat keeps 440 pt, and what was chosen is kept (`src/ui/layout.ts`). A pane put away still says who needs you, in the line over the chat.

## Parts

| Part | Where | Use it for |
|---|---|---|
| `Header`, `IconButton` | `kit` | a page's top; no line under it, what scrolls fades out (`Fade`) |
| `Section` with `NavRow`, `SwitchRow`, `InfoRow`, `ActionRow` | `kit` | anything like a form; at most one footer, one sentence |
| `Button` | `kit` | the page's one large act |
| `SmallButton`, `TextButton` | `parts` | an act inside a card, a banner, an empty page |
| `Divider` | `Divider` | the edge of a side pane |
| `Segmented` | `Segmented` | two or three views or choices, one word each |
| `Pick`, `PickList` | `Pick` | one of several: a sheet on a phone, a popover on an iPad |
| `Banner` | `parts` | what the page says about itself: one line, one button |
| `Bubble` | `parts` | what the user wrote; dashed while it isn't sent |
| `Choice` | `Choice` | a question of Shepherd's with its options: a press answers it, then it says what was chosen |
| `AsksLine` | `Choice` | over the message field: a question that waits and isn't in sight; a press goes there, × marks it as answered |
| `NewsHead`, `NewLine` | `News` | a worker's news, one line that opens to its steps; what was said since the chat was last read |
| `Decision` | `Decision` | a reply that needs your call, until it is answered or read |
| `LookLine`, `FoundHead` | `parts` | what a thread has a worker look into, and whose words the answer is |
| `PassedCard`, `PassedLine` | `parts` | what one thread handed another: there, and where it was sent from |
| `SearchField`, `Empty`, `Waiting`, `Dot` | `parts` | a list's filter, a page with nothing in it, one still coming, a state |
| `Row`, `AgentRow`, `ThreadMark`, `Heading`, `MoreRow`, `Cue` | `Row` | every list of agents and threads |
| `PromptCard`, `NextWaiting` | `screens/PromptCard` | what an agent asks, and who is next |
| `Markdown` | `Reply` | anything an agent wrote |

A screen draws none of these itself. What is missing goes into `src/ui/` and the gallery first.

## Liquid Glass (`src/ui/glass.ts`)

A **Style** in Settings beside the appearance, from iOS 26: Standard, or Liquid Glass, in light and in dark. `glass.ts` has every surface that differs; Standard is as it was. The Mac has the same (`../app/DESIGN.md`).

- **Glass is what floats:** a page's round buttons, Threads and Agents, the workers' line, the message field, choice sheets, notes, Latest. On an iPad the list is a pane 10 pt off the window's edges.
- **Solid is what is read or answered:** replies, code, questions, approvals, forms, and the amber, red and blue notes: over a chat that runs on beneath, a see-through tint can't be read.
- **One layer.** Nothing glass stands in glass, and no glass is tinted: colour means state.
- **What scrolls runs on underneath,** blurred and paler (`Under`), nearly to the end of what floats: words that show through run into those on the glass.
- **Everything between the chat and the field stands in the dock** with the field: what is laid out after the list would be behind it. A card that asks is as tall as the header and the field leave; then it scrolls.
- **Behind it is not in sight.** A list counts what a header or the field hides as in its view. `createLatest(room)` takes the two heights and measures the rows, so nothing hidden counts as read, a waiting question keeps its line, and a jump lands below the header.

## How an agent stands

One function says it, for every page, the card and the notifications: `src/lib/status.ts`, the same file as the Mac's. In this order: snoozed or ended, needs you, held by a usage limit, failed, starting, working, waiting on what it started itself, new reply, idle. A list never decides this on its own.

At the right of a row there is one cue: an amber dot, a red dot, a turning ring with its time, a still ring, two bars, a green dot, or when it last moved (`StatusMark`).

## Finding one's way

- **Home begins with who waits**, up to three with what they ask, whichever side shows; the rest are one press away. Then they are said nowhere else on it but in the count and on their thread's line. On an iPad with nothing open, the page beside the list says it instead. Its words are the question, or why the agent stopped. It stays through a drop that is over in a moment.
- **A chat opens where it was left.** With more said since, at its start, under "New"; if all of that fits on the page, that is the end. Only ids are kept (`src/ui/place.ts`).
  - Read is what was in sight, not what the page held. Steps alone are no news: whoever reads further up stays there.
  - It opens from what the phone holds, at once. When the Mac's answer comes, nothing moves under someone who has scrolled. Out of reach, it waits: what comes once the link is back is new.
  - A place on an earlier page is fetched. In the main chat "New" waits up to 5 s for every Mac that can be reached.
- **A worker's routine news is one line** and what Shepherd said of it, by the Mac's rule (`src/lib/news.ts`). A question, a failure's words and a looked-up answer are never folded. It stays folded as the next turn begins, until that has something to show (`src/lib/turns.ts`).
- **Replies have no box**, in the main chat as in the others. A box is for what is pressed or answered.

## Words

- Sentence case in sentences, Title Case on buttons and menus. No full stop after a label, one after a sentence.
- A button is a verb: Allow, Pair, Try Again. Its object only when unclear.
- Name the thing as its owner does: "Studio", not "your paired computer".
- What went wrong, then what to do, in one line each: "Studio is offline. Try Again."
- Not: please, successfully, simply, "in order to", or where a setting is stored.

## Motion and touch (`src/ui/motion.ts`, `src/platform/haptics.ts`)

- A press shrinks to 97 % in 120 ms. A choice slides in 240 ms. A page moves as iOS moves it. Nothing bounces.
- Only work moves by itself, and it stops out of sight and with Reduce Motion.
- Shepherd's face on Home is the one thing that plays: once in each part of the day it is glad to see you, a tap pats it (hearts, `tapChoice`), and on a holiday it wears something, with paper or snow past the page once on some. Its words stand beside it, "Good morning · all quiet", only when nothing needs you. Settings turns this off (the same rules as the Mac's: `../app/DESIGN.md` ▸ Shepherd says hello).
- Four taps, by what happened: a choice moved (`tapChoice`), it was sent (`tapSent`), the open chat asks (`tapAsked`), it didn't go (`tapRefused`). A press that only opens something has none.
- On a hardware keyboard Return sends and Shift-Return makes a new line, as on the Mac; the screen's keyboard makes new lines, and the button sends.
- Everything that can be pressed shows it: a smaller shape, a `pressed` ground, or paler words.

## Lock screen and Dynamic Island (`ext/flock/swift/FlockCard.swift`)

One card for all agents. `scripts/cards.sh <folder>` draws every state without a phone.

- **One asks:** its name, what it wants in amber, and **Answer**. **Several:** how many, then three lines, each opening its own chat.
- **At work:** its name and a clock the system runs. No bar: nobody knows how long it takes.
- **Done:** once, for a quarter of an hour. **Older than half an hour:** it says since when, and the collie sleeps.
- Island: the collie and one number, black on amber when someone asks, blue when not.
- Its words are the app's language, times too. At 160 pt the system cuts it off.

## The icon (`Shepherd.icon`)

`node scripts/icon.ts` draws it from the app's own collie: a warm white ground by day, a night blue one with a light behind the head in dark mode, and iOS makes the tinted and clear ones. Its ground fills the whole icon. The Mac's (`icon.svg`) is a tile with room around it, which a phone fills with an edge.

## Notifications

Off, **Needs You** (approvals, choices, errors, reminders), or Everything (also what is finished). The number on the icon is who needs you, and nothing else. What is dealt with elsewhere is taken back: its notification, the number and the lock screen. They pass through Apple: an agent's name, where, and the kind of answer, never a command, a file, a question or a reply (`docs/phone.md`).

## Before it is done

1. Light and dark, a small phone, an iPad, and text at 135 %.
2. VoiceOver reads the name, how it stands, and what a press does.
3. Offline: it says so, says what is old, and offers **Try Again**.
4. Nothing here, one, and forty.
5. Read each sentence again and take out what isn't needed.
