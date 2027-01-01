# ADE design system

ADE should feel like a native Mac app: quiet chrome, content first, and system materials for the sidebar and floating surfaces. Blue is the only accent; colour otherwise means state.

## Tokens (theme.json)

- **Surfaces:** `background` (content), `sidebar` (vibrant `sidebar` material behind it), `popover` (dialogs), `popover-glass` over an AppKit material (the command palette: `popover`; toasts: `hudWindow`), `card`, `well`, `field`, `code`, `terminal`. In-process test screenshots draw no materials, so glass surfaces look flatter and more see-through there than on screen.
- **Text:** `foreground`, `muted-foreground` (secondary), `faint` (tertiary/placeholder).
- **Lines:** `border` (control edges), `line` (hairline separators), `sidebar-border`.
- **No crossing lines (v0.18.122):** the window's long lines are upright: the sidebar's edge and a side pane's. A page's header has
  none under it: what scrolls beneath fades out over 16 pt (`ui/TopFade.tsx`). The side panes stand on the chat's own ground
  (`background`, no material) with no line at their header or field. One hairline (`border`) divides each of them from the
  chat, the same on all (`ui/PaneResizer.tsx`): it fades in over 20 pt under the toolbar, so it meets no other line, and
  thickens to 2 pt under the pointer, where it is dragged. (v0.18.122 had none: the pane's text then ran into the chat's.)
  Only the Browser keeps a header line, since a web page needs a frame. Lines
  are for inside a card, or between two lists that scroll apart.
- **Interaction:** `hover`, `pressed`, `selection`, `ring`, `primary` (#007aff / #0a84ff).
- **State:** `success` (done), `warning` (needs you), `info` (working), `destructive` (error), plus a `-tint` for each; `merged` (a merged pull request, purple as on GitHub).
- **Radii:** 6 for controls and rows, 8 for fields and tiles, 10 for toasts, 14 for cards and dialogs, 18 for bubbles, 20 for the composer, and full for pills.
- **Type:** SF Pro on the macOS ramp with no half sizes. 13 is the body size in chrome, 14/21 in chat prose, 11–12 for metadata, 15 semibold for titles, 17 for chat headings, and SF Mono 12 for code, tool detail and the terminal. Sidebar titles are regular weight, and semibold only while unread.

Colours come only from tokens, never from literal hex in components. Icons are canvas line icons (`ui/Icon.tsx`), 1.5 pt stroke, tinted by token. There are no emoji or text glyphs as icons.

## How an agent stands

One rule says it for every place (`src/lib/status.ts`; the phone keeps the same file): rows, dots, the Work pane,
the header, swarms, notes, the Dock badge. The first that holds is it.

| Standing | Words | Sign | Colour |
|---|---|---|---|
| Snoozed, ended | Snoozed, Ended | none (its time) | `faint` |
| Asks: a permission, a question, a plan, a thread's choice | Needs you | dot | `warning` |
| At its usage limit, and Shepherd continues it | Usage limit | clock | `faint` |
| Failed | Stopped with an error | dot | `destructive` |
| Starting, working | Starting, Working | turning ring | `info` |
| Its turn is over, but what it started still runs | Waiting on a shell, Waiting on 2 sub-agents | still ring with a dot in it | `info` |
| A reply not looked at yet | New reply | dot | `success` |
| None of these | Idle | none (its time) | `faint` |

- **Waiting isn't finished:** it stands under Working, never under Ready for review, whatever its worktree holds. No note
  says it is done and the badge doesn't count it until what it waits for has ended.
- **A server isn't waited for:** the core tells one by its command, or by its port after ten minutes.
- **Never by colour alone:** what moves is at work, a still ring waits, a full dot asks for a look.
- A machine out of reach comes first and is said by the place itself: nothing else is current then.
- What Shepherd does (send or queue, interrupt, snooze) goes by the core's `state`, not by this.

## Layout

- The window is 1280×820 by default with a hidden title bar 52 pt tall. The traffic lights sit over the sidebar.
- **Look (v0.11.1):** Alma's, not Material. A quiet light-grey sidebar (`sidebar` ≈ #f3f3f4, nearly opaque) beside a white content area, hairlines instead of fills, and line glyphs instead of tiles. A harness is a small monochrome `ProviderGlyph` (Claude's asterisk, Codex's hexagon, π, Antigravity's arch, `>_`). It takes the harness's colour only when the row is selected, unread, working or waiting, and is faint grey otherwise. `ProviderMark` tiles are no longer used in the UI.
- **Sidebar (260 pt):**
  - **Title row:** after the traffic lights, Hide Sidebar and Search (⌘K), with New Agent (⌘N) at the right.
  - **Project line** (v0.18.119, in place of the chips and the Architecture row): one 30 pt line between Shepherd and the agents. "All Projects ⌄", or the one chosen, in 13 pt semibold; pressed, every project by machine, amber where one needs the user, with a filter field over ten. While one is chosen, a dot beside it says another needs the user. At its end, the map of the project in view (blocks icon). Shepherd's own workers don't count here: its threads say so.
  - **Agent rows:** 44 pt, two lines: the title with the row's whole width, under it (11 pt, faint) the project and its machine, or in one project how the work stands (the question, the step, the last words). At the right only what needs the user, that it works, a new reply, or the time. Mode, branch and sleep are in the tooltip; a sleeping agent's title is muted. A swarm's second line has its number of workers. Workers under a coordinator and threads stay one line.
  - A project's worktrees list under "Worktrees" at the bottom, as branch rows with their status and actions.
  - **Sections:** Needs You (with a count) and Working, then Today, Yesterday, Previous 7 Days and Older by last activity.
  - **Rows:** one line, 30 pt: glyph, then the title (semibold when unread, muted when ended).
    - The right end shows a faint branch glyph for a worktree agent, then exactly one of: a faint spinning ring while it works, an orange dot when it needs you, a red dot when it failed, a green dot when unread, or else the time as Mail lists it (8:28 PM, Yesterday, Wed, 12/3).
    - The tooltip and VoiceOver carry the rest: project or branch, status, waiting question.
  - **Footer:** a 6 pt connection dot, "herdr-core 0.1.23" in faint 11 pt, and Archived Sessions.
- **Agent header (52 pt, drags the window):**
  - A breadcrumb: the project in muted 13 pt, a faint "/", then the title in medium 13 pt with a ⌄. The title is a pull-down with the agent's actions, and its tooltip gives harness · model · mode · path.
  - A worktree agent's branch follows (glyph and name), as a pull-down with the worktree's actions. "Needs you" or "Failed" appears as plain coloured text.
  - At the right: Interrupt while working, then Chat and Terminal as two line icons (the current one sits on a soft square), then Changes (±).
  - No hairline under it: the chat fades out as it scrolls beneath (`TopFade`).
- **Chat column:** max 780 pt with 28 pt padding, centred and shared by the composer, prompt card and ended bar so their edges line up. User messages are right-aligned light-grey bubbles (`bubble` #f0f0f2) with dark text. Assistant messages are plain left-aligned markdown with no mark, as in Alma. One that Claude Code kept only as a summary (what it said before a tool call) is a message too, never a thought, with a faint "Summary" under it. Tool and thinking rows are plain muted 13 pt lines (faint glyph, text, chevron) with no frame, aligned with the text, and open in place. Once a stretch of two or more tool and thinking rows is over (text, a message or the end of the turn followed it), it folds into one such line: "Ran 4 commands, edited 2 files, 1 other step · 1m 12s ›", with "· 1 failed" in red when a step failed. The stretch the agent is still in stays open while it grows. The chevron opens a fold in place (the summary line stays at its head), and Find opens one when it lands on a match inside. Tools, thinking, commands and system notes are compact rows that expand.
- **Composer:** Alma's plain box: a 12 pt-radius rectangle with a 1 px `input` border on white, and a two-line 14 pt field ("Message Claude Code"). Its 36 pt footer shows the model and mode in muted 12 pt at the left (the harness name when no model was chosen), then the context meter, then a 26 pt round send button: dark when there is something to send or something to stop, otherwise a soft grey disc with a faint arrow. When the CLI is blocked, the prompt card shows above it and the composer dims to 60 %.
- **Prompt card:** the question's first line is the semibold title. Its context lines (environment, reason) sit 4 pt below it as muted 12/16 pt text, clamped at 4 lines. A `$ command` gets its own monospaced block tinted 5 % foreground (visible on the card in both schemes). The block is never clamped. Past 124 pt it scrolls, with the last visible line cut through so it reads as partial, and a muted "N lines · scroll to see all" caption shows until it has been scrolled to the end, so an approval never looks shorter than what will run. Backtick-quoted parts of option labels render monospaced.

## Motion inventory

Durations are `instant 120`, `fast 180`, `base 240`, `slow 340` and `slower 480`. The easing is `settle` [0.22, 1, 0.36, 1]. Every animation is skipped when Reduce Motion is on.

| Where | What | Duration |
|---|---|---|
| Empty state | fade + rise 8 pt | slower |
| Empty state's harness hero (`ui/HarnessHero.tsx`, 64 pt) | strokes draw themselves in, staggered (Claude's rays grow from the centre with a 0.6 rad twist), with fade + scale .9 → 1 | 1.1 s pen, slower scale |
| Hero idle | Claude: rays breathe in counter-phase (±5 %) and the burst turns once in 150 s; Codex and Terminal: the cursor blinks; Pi: the π floats ±1 pt; Antigravity: the arch floats ±2 pt; the halo warms a little while something is typed. Native values, ≤ 30 fps, only the shown mark's loops | 5.2 s breath, 1.2 s blink |
| Hero, new harness | old mark undraws on a spring dip to .88, the new one draws in as it springs back | fast out, 820 ms in |
| Hero, first character typed | a small nod: scale 1 → 1.07 → 1, rise 2 pt | slow |
| Sidebar row (new agent only, not launch or search) | fade + rise 6 pt | base |
| Status dot (working) | breathing opacity 1 → .45 loop | 1.6 s |
| Disclosure chevron | rotate 0 → 90° | fast |
| Side pane edge | the hairline thickens under the pointer | 150 ms |
| Terminal attaching overlay | appears after a 150 ms delay | — |
| Composer dim (blocked) | opacity 1 → .6 | 200 ms |
| Spinner (tool running) | rotating arc | 0.9 s/turn |
| Chat row (new item only) | fade + rise 6 pt | base |
| Chat ⇄ Terminal | cross-fade of body | fast |
| Segmented control | sliding thumb | base |
| Send ⇄ Stop | glyph scale/opacity swap | fast |
| Prompt card | fade + rise 10 pt | slow |
| Buttons | press scale .97 (icons .94) | instant |
| Dialog / palette | system fade | system |
| Toast | fade + rise 12 pt, auto-dismiss 4 s | slow |

## Interaction

- Every command is in the menu bar (File, View, Agent, Window, Help) with its shortcut: **⌘N** new agent, **⌘K** palette, **⌘1/⌘2** chat/terminal, **⌘J** toggle, **⌃⌘S** sidebar, **⌘.** interrupt, **⇧⌘R** reveal, **⇧⌘O** open in the first installed editor, **⌘⌫** archive, **⌥⌘↑/↓** previous/next agent, **⌘↓** jump to latest. **⌘L** focuses the composer, and **⌘↩** starts from the New Agent dialog. **⌘/** (Help ▸ Keyboard Shortcuts) lists them all.
- **One list.** What a control opens (a chevron, a dialog's field, a page's ⋯, a button that asks whom) is `ui/PickMenu.tsx`'s drawn list:
  `PickDown`, or `PickIcon` for an icon alone. Titles head its groups, a CLI's glyph or an icon leads a row, a line under a name says what
  choosing it does, the current one is ticked, and more than ten choices get a filter field. Several that can be on at once keep it open (`stay`).
  At a row's trailing edge it is `flush`; under a dialog's field it is as wide as the field. A list never moves under the pointer while it is
  open: its order holds still, what a pick adds is drawn below the control, and what acts on the list itself (`always`: Other…, Refresh) or
  says why some can't be chosen (`foot`) stays under the scroll. In the filter ↑ and ↓ move a mark, on the first match to begin with, and Return takes what is marked. The system's plain menu is only
  for the menu bar and for a thing's right-click menu, also when a press opens that same menu (an agent's title, a branch, a worktree's row).
- **Open In** (Agent menu, the ⋯ menu and the row's context menu) lists the editors and terminals that are installed.
- The window's title is the selected agent's, so the Window menu, Mission Control and VoiceOver name it.
- A message sent while the CLI is busy shows at once as the user's bubble, dimmed, marked **Queued for <agent>**, until the transcript shows it. Slash commands are not marked.
- The sidebar's edge drags between 220 and 360 pt (double-click: 260); the width is kept in the core's prefs. VoiceOver adjusts it in 20 pt steps.
- Backtick spans in the user's messages show in mono, without the backticks.
- Diffs: quiet row tints (`diff-add`, `diff-del`), with only the `+`/`-` glyph in full colour; the file header is left out because the pill names the file.
- Hovering a message shows when it was sent ("Today at 14:05").
- **New Agent** takes a model (free text; Opus/Sonnet/Haiku chips for Claude Code) and one start mode per CLI: Claude Code's permissions (Plan, Auto, Accept edits), Codex's access (Read only, Ask when needed), Pi's thinking level. Nothing that bypasses approvals is offered. Both are kept for Resume and Restore, and the header's subtitle names them. **⌘↩** starts from any field.
- The header shows how full the context is: a slim gauge and a percentage when the CLI reports its window (Codex), "8.8k tokens" otherwise. The tooltip has the numbers and, for Pi, the cost so far. The gauge turns orange at 75% and red at 90%.
- Pasted and dropped files are kept in `$ADE_HOME/files/<agent>/`, so their paths still work after Resume.
- Pictures waiting on a message are numbered in the order the agent gets them: "Image 1", "Image 2 · login.png" (a pasted one has no name worth showing). The only one keeps its own name, if it has one. One taken off, the others count anew (`attachmentNames`).
- Images reach each CLI the way the CLI itself takes them. **Codex** gets each image pasted on its own, which its composer turns into a real attachment (`[Image #1]`); the message follows, then Enter. **Claude Code** and **Pi** get the paths after the text, which is what their own paste inserts, and read them with their image-reading tools. Other files are always passed as paths. Under text, the bubble says "1 image attached"; a message of images alone shows an image glyph and "1 image" at the text size, queued and sent alike. Codex's `[Image #N]` placeholders are left out of the text. The Codex paste refuses while a dialog shows, as Enter would answer it.
- A message's images show as 120 pt thumbnails above its bubble, with the bubble's 18 pt corners, two to a row; past four, the fourth says "+2". A press opens the image in Preview, and the context menu also has Show in Finder and Copy Path. They come from the CLI: images Claude Code and Pi keep inline are written once to `$ADE_HOME/images` (named by their content; one unused for 30 days is removed a minute after start, once the agents' transcripts have touched the ones still in use, and written again if a transcript still has it), Codex names its own files, and image paths in the text are picked out. The `[Image #N]` markers Codex and Claude Code put in the text are left out. The paths of files ADE attached are taken out of the text, which reads as typed. A queued message shows its thumbnails dimmed, so nothing moves when it is sent. Images with no file to show are still counted in the bubble ("1 image").
- Typing `/` in the composer suggests the CLI's commands: its built-ins, plus the skills, custom commands and prompts on disk, and, for Claude Code, the commands and skills of installed plugins (`plugin:name`), leaving out plugins turned off in Claude's settings and those installed for another project. Names sit in one column so the descriptions line up. The selected row is the accent colour, and skills and custom commands carry a small sentence-case tag. Up to six rows show, prefix matches first. **↑/↓** move, **Tab** or **Return** completes, **Esc** hides. Once an argument starts (after a space), or the text looks like a path (`/usr/local`), the list goes away. Pi's built-ins come from the installed release's own command table (read as text), so a Pi update brings its new commands. Claude Code and Codex keep theirs only inside their binaries, so their lists here are captured from the current versions; a bare slash command ("/name", nothing after it) sent to a CLI that no list has is remembered for that CLI and offered after that, with no description and a **Recent** tag. A message that only starts with a slash ("/tmp is full") is not remembered, nor are commands in old transcripts. Right-click a Recent row to **Forget** it.
- **Find** (Edit ▸ Find…, **⌘F**): a 40 pt strip under the toolbar that pushes the chat down instead of covering it. It has the field, "3 of 12", previous and next chevrons, and Done. Return or **⌘G** goes to the next match, **⇧↩** or **⇧⌘G** to the previous one, and Esc closes the strip. Each occurrence in a message counts and is highlighted where it is: the current one solid yellow with black text in bubbles and replies alike, the others a pale yellow (a white wash on the blue bubble, where yellow would turn grey). A tool or command match counts once and tints its pill (a weaker tint in dark mode). Thinking and system lines are not searched. The current match scrolls to a third of the way down, and a new search starts from the latest match. The app also has a standard Edit menu (Undo through Select All).
- Tool details and output scroll inside their frame (12 and 24 lines) instead of being cut off. A chat row carries the first 4,000 characters of an output; a longer one says "Showing the first 4,000 of 13,892 characters" with **Show All**, which loads the whole output from the core (up to 200,000 characters laid out), under a hairline like the command above it. **Copy Output** copies all of it, or says how much when an output was over the 2 MB the core keeps. The core keeps 8 MB of long outputs per agent, the newest first; an older one says the terminal still has it.
- A Claude Code **sub-agent** (Agent row) shows its work under the row: "Starting…", then "7 tool uses · Read ChatView.tsx" while it runs, "23 tool uses" once done, from the sub-agent's own transcript. A background sub-agent's row keeps its spinner until the sub-agent replies, and that reply becomes the row's output; the CLI's internal "Async agent launched" note is not shown. Interrupting the parent's turn leaves it running. If the CLI ends first, or the sub-agent writes nothing for 15 minutes, the row ends as stopped. A prompt card's command block is 124 pt tall, 88 pt in a window under 640 pt.
- A Claude Code **workflow** (Workflow row) is one line like any tool row: a flow glyph (spinner while it runs, red × when it stopped), the workflow's name, then "1 of 3 agents done" while it runs or "3 agents · 8m 19s · 468k tokens" once done. Closed, the latest running agent's step shows under it. Opened, the script's description, then each phase (semibold title, faint detail) with its agents (spinner, green check or ×; label; "3 tools · Read x" or "22 tools · 4m 24s"), a phase no agent reached saying "Waiting", then the run's result as a tool output with Show All. It never folds into a stretch of steps. The core follows the run's journal while it runs and fills the card from the run's final file at the end; Claude's `<task-notification>` messages settle their rows and are never shown as the user's bubbles.
- A row that started a **sub-agent** (an Agent row, a Codex spawn_agent row, each agent of a workflow card) ends with a quiet "Open ›" (muted 12 pt) that opens the sub-agent's own chat in a 600 pt sheet at the right of the window (hairline left edge, shadow, transparent backdrop that closes it, as does Escape or ×). Its header: status glyph, the description as a 15 pt semibold title, then "type · model · status · tokens · time" in muted 12 pt; a nested sub-agent adds breadcrumbs above it. The rows are the chat's own, read-only (no composer); a message the parent sent it carries "From the parent agent" over its bubble. With no transcript yet it says "Not written yet".
- **To-dos** (Claude Code's TodoWrite and Task tools, Codex's update_plan, Pi's todo). A call that sends the whole list (TodoWrite, update_plan) shows it under its row as a compact checklist: a faint ring to do; a blue half ring in progress, with what the agent says it is doing ("Writing the summary"); a green check and a struck, faint line when done. Codex's explanation sits above its plan. A change to one item reads "Added “x” · 0/3" or "Completed “x” · 1/3", and its list shows once the row is opened (never the tool's result text). Lists keep 50 items of 200 characters; Pi's descriptions are left out. The composer's top edge pins the latest list, under the running strip: "To-dos", the item in progress and "2/5", with a chevron. Opened, the whole list (six lines, then it scrolls) and **Show in Chat**, which goes to the call's row and opens its fold. The strip shows while a turn runs, and after it until the next message when the list was written in that turn; a finished list is dropped at the next message. An interrupted call marks it "Interrupted". Sub-agents' lists stay theirs.
- Icon buttons show a tooltip with their name and shortcut.
- When a prompt card is showing, **1–9** answer it while focus is outside a text field.
- Switching to the terminal never interrupts the CLI. Both views show the same herdr-core terminal.
- Destructive actions (Archive) confirm through a system alert. Archived sessions live in **Archived Sessions** (⇧⌘A, the palette, or the sidebar footer), where Resume brings the CLI back on the same conversation. A session with nothing in it starts fresh.
- A prompt card takes one answer. Its options go inert and the chosen one stays tinted, while the footer says the answer was sent, until the CLI shows its next prompt.

## Worktrees (v0.11)

An agent can work in its own git worktree: its own checkout and branch beside the other agents on the same repo. ADE's core owns the git side; everything that runs in a worktree (the agents, its setup, its servers) is a herdr-core terminal labelled with the worktree (`ade-worktree`, `ade-role`).

- **Where:** `~/.ade/worktrees/<repo>-<hash6>/<slug>` (the hash keeps two repos called `app` apart). The branch is `ade/<slug>`, named from the first message unless one is typed, from the chosen base (default: what the repo has checked out). An existing branch can be used instead. A branch one of ADE's worktrees already has out joins that worktree.
- **Branch prefix (v0.16.38):** Settings ▸ General ▸ Worktrees ▸ Branch prefix, `ade/` by default. It can be empty (no prefix) or anything of letters, digits and `. _ - /`. Anything else falls back to `ade/`, and the row says so in red. The New Agent preview, new branches and the rename from the title all use it.
- **Named later (v0.16.27):** a worktree started with no message and no name gets `ade/work`, marked provisional. When the agent's title arrives (Claude's own title, else its first message), the branch is renamed once with `git branch -m` to `ade/<slug>`, plus a number if that name is taken. The folder keeps its name, because the CLI is running in it. It is left alone if it isn't ADE's branch, isn't checked out there anymore, has an upstream or a remote branch of that name, or another agent shares the worktree. Slugs end on a whole word.
- **New Agent:** once the folder is in a git repo, a "Work in" segmented control offers **Project Folder** or **New Worktree**. New Worktree shows a "Branch from" pull-down and a "New branch" field whose placeholder is the name it will get. The choice is remembered. A folder that is one of ADE's worktrees says "Joins the worktree …".
- **ade.json** (else `paseo.json`), read from the repo's own checkout so a worktree can't change what runs when the next one is made: `worktree.setup`, `teardown`, `include` (plus `.worktreeinclude`: files git doesn't carry, such as `.env`, copied in when missing), `terminals` (servers) and `setupAsync`. Scripts get `ADE_WORKTREE_PATH`, `ADE_SOURCE_CHECKOUT_PATH` and `ADE_BRANCH`. Each server also gets `ADE_PORT`/`ADE_URL` (a free port from 3000–4000, kept per worktree) and its siblings' `ADE_SERVICE_<NAME>_PORT`.
- **Setup:** runs first in a "Setup" terminal (each command echoed dim, `set -e`). The agent's first message waits for it unless `setupAsync`. When setup succeeds its terminal goes and the servers start. When it fails it stays, and the chat shows "The worktree's setup failed (exit N) · Show Log". While it runs the chat shows "Setting up the worktree…".
- **Sidebar:** the search field's group button (Mail's filter button) switches **Group by Status** (the inbox sections) and **Group by Project**. By project, each repo is a disclosure header (chevron, folder, name). Its own agents come first, then each worktree as a 24 pt branch row (branch glyph, name, and "2 changed · 3 ahead", "Merged" in green, or "Folder missing"), with its agents indented 22 pt beneath, the agents before the setup and server terminals. The branch row's ⋯ (on hover) and context menu hold the worktree actions. In the status grouping, a worktree agent's subtitle is its branch.
- **Toolbar:** a worktree agent's subtitle reads "Claude Code · Opus · repo" followed by a branch token (glyph and name). The token is a pull-down with the worktree actions; its tooltip is the status.
- **Worktree actions:** Show Changes · New Agent in This Worktree… · Merge into <base>… · Copy Branch Name · Reveal in Finder · Open In · Remove Worktree…
  - **Merge** is offered only when the branch has commits, nothing uncommitted and isn't merged. It confirms, then merges `--no-ff` in the repo's own checkout. That checkout must have the base checked out, with no uncommitted tracked changes. A merge that conflicts is aborted, leaving everything as it was, with a message to have the agent merge the base first.
  - **Remove** confirms with what is at stake ("2 uncommitted files and 3 commits not merged"). It archives the worktree's agents, ends its terminals, runs teardown and deletes the folder. The branch is deleted only when ADE made it and it is merged (`git branch -d`). If teardown fails, the folder is kept and the reason shown.
- **Archive:** archiving the last agent in a worktree says what the worktree holds and offers **Keep Worktree** or **Remove Worktree**. An archived agent remembers its worktree. Restoring it after the worktree was removed makes it again on the same branch at the same path, so the CLI finds its conversation.
- **Changes inspector (⌥⌘0, the ± toolbar button, View ▸ Show Changes):** a 360 pt panel to the right of chat or terminal. A worktree agent gets a **Branch / Uncommitted** segmented control (default Branch: everything since it started, committed or not); others show "Uncommitted Changes".
  - A summary line ("2 files · +5 −1 · since main").
  - A file list: an A/M/D/R mark (green added, red deleted), name, muted folder, and +n −n in tabular figures. Its context menu offers Open, Reveal in Finder and Copy Path.
  - Below the list, the selected file's diff in the chat's diff style, capped at 4,000 lines.
  - It refreshes when the scope changes and at each turn's start and end, plus a refresh button.
  - Untracked files are diffed with `--no-index`, so the index the agent commits from is never touched.

## The personal bot (v0.12)

One Claude Code agent that runs the others. It lives in `~/.ade/bot` (ADE_BOT_DIR overrides it), with its instructions (CLAUDE.md) and its notes (PROJECTS.md).
- **Driving ADE:** it uses the `ade` command (`~/.ade/bin/ade`): overview, dispatch, inspect, message, answer, archive and worktrees. The command talks to the running core over `~/.ade/core.sock`, a user-only (0600) socket that accepts only those methods. The bot may run `ade` without asking, through `--allowedTools` on its command line. A settings file in its folder would make Claude Code ask to trust the folder again.
- **Dispatching:** `ade dispatch --repo … --worktree "<task>"` starts a worker labelled with the bot's id, usually in its own worktree. The bot's terminal is found from `HC_TERMINAL_ID`.
- **Wake notes:** when a dispatched worker finishes a turn, asks a question, fails or ends, ADE types one line into the bot's terminal: `[ADE] Worker "Fix login" (0fe8e488, app · ade/fix-login) finished its turn. Its last reply: … (ade inspect 0fe8e488)`. What the bot last heard about each worker is kept in state.json. A worker that finished while ADE or the bot was away is still reported when it comes back. A long reply is shortened in the note, which says so; `ade inspect` gives everything the worker said since its last prompt whole (`--full`: older messages too), so the bot never has to ask a worker to repeat itself.
- **Sidebar:** the bot sits pinned above the workspaces, outside the time sections and above the project line. Before it exists, the row reads "Start Bot".
- **Bot chat:**
  - `[ADE]` messages are quiet notices: a bolt and 12 pt muted text, not a bubble.
  - Each `ade thread ask` step is a line: chat icon, "Asked #app", the question (whole in the tooltip), how it stands
    (Waiting with a spinner while that thread works, Needs you, Answered, No answer, Stopped waiting; nothing when
    its end isn't loaded), and Stop Waiting. It opens the thread at the question. In the main chat the lines sit under the reply. What
    comes back is a quiet note, "From #app", or that label over the main chat's reply, its name a link.
  - Each `ade dispatch` step carries a card for its worker: glyph, title, "repo · branch", live state (spinner, "Needs you", "Done"). Pressing the card opens the worker.
  - A dispatch step never folds, so its card stays in sight.

## Alma pass 2 (v0.12)

- **Empty window:** the last harness's glyph (36 pt), "What should we work on?" (26 pt semibold) and a muted line. Below them, a composer: "Message Claude Code", with pull-downs for the harness and the project in its footer, "Options…" (which opens New Agent with the text filled in), and send. Return starts the agent in the chosen folder.
- **Running strip:** while a turn runs, a 30 pt strip sits above the composer. It shows a faint spinner, the running tool's name, its command in mono, the elapsed time ("5:17") and "■ Stop". It replaces the in-list "Working" row and the hint under the composer.
- **Composer footer:** a paperclip first (the standard Open panel), then the model and mode. The context meter reads "34.8k".
- **New Agent:** the harness is one segmented row (glyph and name, the chosen one on a white pill). Chosen project and model chips sit on `selection`, with no blue outline. Projects are listed once per real folder, and the bot's folder and ADE's worktree checkouts are left out.
- **Sidebar:**
  - A chosen project with no agents left falls back to All.
  - A worktree's setup and servers never count as Working. A running server shows a steady green dot.
  - The footer says nothing while herdr-core is healthy.
- **Chat:**
  - Replies at 15/23 pt. The user's bubble is a 12 pt-radius box.
  - Thoughts read "Thought for 11s".
  - `/clear` and `/compact` show as the "New" and "Context compacted" dividers.

## Git around the agent (v0.13)

Plain git and `gh`, run by the core in the agent's folder (core/src/git.ts); the CLI is never involved.
- **Turns as checkpoints:**
  - When you send a message, the core snapshots the whole working tree (untracked files included, ignored ones not) as a commit. It uses a temporary index, so your index and branch are untouched.
  - When the turn ends, it snapshots again. A turn started in the terminal is caught when the agent starts working.
  - The snapshots are kept by refs under `refs/ade/checkpoints/<agent>/`, for the latest 20 turns.
- **Changes inspector:**
  - Scopes: **This Turn** (between the two snapshots, or up to now while it runs), **Uncommitted**, and **Branch** in a worktree.
  - **Undo Turn…** puts back the files the latest turn changed and removes those it added. It's offered only after the turn ended, and refused while another live agent works in the same checkout. It confirms first.
  - **Discard Changes…** in a file's context menu (Uncommitted scope) goes back to the last commit, or deletes a new file, after a confirm.
- **Git bar:** the inspector's foot has one action that follows the branch: **Commit…** while anything is uncommitted, **Push** while commits are ahead, **Create Pull Request…** once pushed (needs `gh`), and **Open #12** when there is one. When nothing applies, it says why: detached HEAD, no remote, behind its upstream, or all committed and pushed.
  - **Commit sheet:** a checklist of the uncommitted files (all chosen) and a message (the agent's title to start). Only the chosen files are committed, and anything else staged stays staged. Buttons: **Commit** and **Commit & Push**.
  - **Pull request sheet:** title, description and Draft. It pushes first if needed, targets the worktree's base branch, then opens the PR in the browser.
- **Header:** the branch's pull request shows as a pill, "● #12". The dot reads purple for merged, red for failing, amber for running and green for passing. It opens the PR on GitHub, and its tooltip gives the state, checks and review. GitHub is asked at most once a minute, and again after a push or a new pull request.

## Accessibility

Every icon-only control has an `accessibilityLabel`. State is conveyed by text (the state pill and section names) and never by colour alone. Focus rings use `ring`. Reduce Motion is honoured.

## Sessions (v0.14)

- **Sessions dialog** (⇧⌘A, File menu, ⌘K, New Agent's "Open Existing Session…"): two tabs.
  *From the CLIs* lists Claude Code, Codex, Pi and Antigravity sessions of the last 30 days that ADE doesn't
  hold, newest first, as "Provider · when · N messages · folder" (the folder last, as it is what
  a narrow row cuts). Every online machine's are in the list, its name first. Open resumes it in a new agent in its own folder; a session written in the
  last two minutes asks first, as its CLI may still run in a terminal. *Archived* is as before.
- **Fork** (agent menu, ⌘K): a new agent "<title> (fork)" from the CLI's own fork, in the same
  folder; it shows the source conversation until its own transcript is written.
- **Pinned** section under Needs You; a pinned agent stays there while it works. **Mark as
  Unread** keeps the dot until another agent is chosen. **Archive** toasts with Undo.
- **Search across agents**: ⌘K asks the core for message text from three characters on
  ("quoted" for exact case); a hit opens the agent with the find bar on that text.
- **Queued messages** are ADE's, not the CLI's: dimmed bubble, "Queued · sent to X when this
  turn ends", and text actions Edit (back to the composer), Send Now (to the CLI's own queue)
  and Remove; the same in its context menu. The core sends one each time the agent rests.
- **Live duration**: a working row shows how long its turn has run beside the spinner.
- **Copy Conversation as Markdown** in the agent menu.

## Files and prompts (v0.15)

- **@ mentions**: typing `@` in the composer lists the project's files (git's tracked and
  untracked-but-not-ignored files, or a bounded walk outside git), best match first. Return or Tab
  inserts `@path` for Claude Code, Codex and Antigravity and the plain path for Pi; a path with spaces is
  quoted. Mentions are tinted in the sent bubble.
- **File links in replies**: a project path in prose or a code span (`src/app.ts`, `a.txt:12`)
  becomes a link in the link colour; code keeps its well but takes the link's colour. Clicking
  opens it in Shepherd's viewer; with ⌘, in the first installed editor at that line (VS Code, Cursor,
  Windsurf, Zed, Xcode, Sublime), else with `open`. Web links open in the browser. Fenced code is
  left alone. A link the reply wrote itself (`[a.ts](src/a.ts:42)`) opens the file too, or says it
  isn't one of the project's. In Shepherd's replies, full paths inside its agents' folders are links.
- **Prompt cards say what they ask**: a small icon and label above the title — Permission,
  Question, Plan. A plan from Claude Code's ExitPlanMode reads as Markdown in a scrolling well.
- **Jumping**: ⌃⌘↑ / ⌃⌘↓ move between your own messages; the agent menu's Go to Message lists them.
- **⌘K files**: a "Files in <project>" group opens a file in the editor; a leading `>` limits the
  palette to actions.
- **Multi-select questions** (Claude Code's AskUserQuestion with multiSelect): Mac checkboxes in the
  card; 1–9 or a click ticks an option (shown at once, then as the CLI redraws), and a prominent
  button named as the CLI names its row ("Submit", or "Next" before another question) sends them.
  The core reads the checkbox rows and the submit row from the screen and computes the keys.
- **⌥↩ in ⌘K** on a file mentions it in the chosen agent's message instead of opening it; the
  palette's footer says so while a file is highlighted.
- **Archived search**: the Sessions dialog's Archived tab also finds agents by what was said in
  them (three characters on; "quoted" for exact case), read from each CLI's transcript by its own
  projector, so tool output doesn't match. The row shows the words that matched.
- **Go back (Claude Code)**: a message's context menu has "Go Back to Before This Message…", and
  the agent menu has "Go Back to" (newest first). ADE opens Claude's own /rewind, moves to that
  message and presses Enter; Claude's next step (restore the conversation, summarize, never mind)
  is the prompt card. Restoring the conversation puts the message back in the composer (ADE clears
  it from Claude's input), and the chat drops what came after it: the projector sees a prompt whose
  parent is an earlier line. Cancel leaves Claude's list too.

## Settings (v0.16)

- ⌘, (ADE › Settings…, or "Settings" in ⌘K) opens a window of its own, 700 × 520, as System
  Settings does: a grey source list of five panes on the left, grouped inset forms on the right. A
  change is kept at once (prefs.set); there is no Apply button.
- General: the default agent (New Agent starts with it, then remembers the last one used) and the
  editor that file links and ⌘K's files open in (Automatic, or one of the installed editors).
- Agents: per CLI, the model (Claude's a pop-up of Opus / Sonnet / Haiku / Other…; a typed name is
  kept on Return or blur) and the mode (Claude's permissions, Codex's access, Pi's thinking) New
  Agent starts with. Empty means the CLI's own default.
- Notifications: needs you / finishes / stops with an error, and the Dock badge. Switches are
  ui/Toggle, AppKit's small switch (nsh's base Switch has no look of its own).
- Appearance: System / Light / Dark (setColorScheme), chat text Small / Default / Large (14/21,
  15/23, 17/26) and the terminal's font size.
- Advanced: the data folder and logs (Show in Finder), herdr-core's status, the image cache. Clear
  keeps the images loaded chats show (they aren't written again until the core restarts).
- The default agent applies when it changes, not whenever any setting does: the harness last
  picked is kept. The hidden title bar's 40 pt strip drags the window.
- **One pane structure (v0.18):** each pane opens with a header (15 pt semibold title, its main
  action at the trailing edge: Add Machine…, Pair iPhone…, Restore Defaults), then Groups only, 20 pt
  apart, rows 40 pt. No intro paragraphs or footnotes: a row's detail line is live data (a path, a
  version, a status), and a sentence that prevents a mistake is an info mark's tooltip (`Row help`).
  A remote machine's actions sit behind its "⋯" menu (Remove… last, red); its keys and relay behind a
  collapsed Details row. Empty lists are one quiet line ("No paired phones").
- The app menu is ADE's own first menu (About, Settings…, Hide, Quit). A menu shortcut is written
  `mod+,`; nsh refuses `mod+comma`, and one bad shortcut takes the whole menu bar down with it.

## Welcome (v0.16.2)

- The empty state keeps its glyph, question and composer; under them, in the same 600 pt column:
  - **Recent**: up to five git folders the CLIs were used in lately (their own session stores,
    not /tmp, the bot's folder or ADE's worktrees), plain 28 pt rows with no card, as the sidebar's
    sections. A press picks the folder in the composer and puts the cursor back in the field; it
    starts nothing.
  - **Agents on this Mac**, only while no CLI is installed or the one chosen is missing (found as a login shell
    finds them, aliases too): the version, or "Not found" with How to Install…, a sheet with the
    command in a mono well (Homebrew's too, for Codex), Copy, the docs and Check Again. A check
    that didn't finish (a timeout, an rc file that never returns) is unknown, never "missing".
- A missing CLI can't be started: it is greyed in the harness pop-up ("— not installed"), and
  Send is off with the reason. Settings ▸ Agents shows each CLI's version beside its name.

## Scripts (v0.16.4)

- A project's one-press commands, from its `ade.json` (or Paseo's `paseo.json`, T3 Code's
  `t3.json`: their shapes are read as they are), else `package.json` with the lockfile's manager.
  dev / start / serve / preview / watch, `type: "service"` and a T3 `previewUrl` mark a server.
- The toolbar's ▶ (shown when the project has scripts; a 6 pt green dot while one runs, not a
  fill, which would read as a third view mode beside Chat and Terminal) drops a native menu from
  itself, as Xcode's scheme menu: a script runs on a press; one that ran has its own menu — Open
  in Browser (the address the server printed), Show Output, Stop, Run Again. A config's script
  shows its command beside its name ("test — make check").
- Running doesn't leave the chat: a toast offers Show. A one-shot run says how it ended — "“test”
  finished" (the menu's "Done"), or "“test” failed (exit 3)" as an error — with Show Output, and
  its row turns unread. A run the user stopped, or one killed without an exit status, says nothing.
- Each run is a herdr-core terminal of its own in the agent's folder (a shell row in the sidebar,
  "script · running / done / failed (exit 3)"). A server gets a free port as $ADE_PORT, $ADE_URL
  and PORT. Two presses at once start one run. Running a script that runs returns that run; an ended run makes way for the new one.
  Runs in a worktree go with it.

## Declined: Codex status hooks (v0.16)

- gaps.md suggested per-launch Codex hooks (PermissionRequest → needs you) through `-c`. Codex
  0.174 accepts a `hooks` table, but runs a hook only once the user has trusted it in Codex's own
  "Hooks need review" screen; trust is a `hooks.state."<file>:<event>:<i>:<j>".trusted_hash` that
  Codex writes into ~/.codex/config.toml. The silent ways round it — forging that hash, or
  `--dangerously-bypass-hook-trust` (which would also run a cloned repo's hooks unreviewed) — get
  around a consent gate, so ADE doesn't. Codex's turn end already comes from `notify` and its
  questions from the screen. If wanted later: an opt-in in Settings that adds the hook and lets
  the user trust it once in Codex's own screen.

## Review comments (v0.16.8)

- The Changes panel's diff is numbered (the new file's line, or the old one's for a removed line,
  from the hunk headers). On hover a line's number turns into a blue +: a press chooses that line,
  ⇧-press takes in the lines up to another; the chosen rows take the selection fill.
- A note card opens under the chosen lines ("Comment on lines 9–11"), the field focused; Return or
  Add to Message puts `src/load.ts:9-11 — note` on a line of its own in the agent's message, and
  Escape or Cancel drops it. The comment is plain text the user can still edit, and goes with the
  next message — all the CLIs read a path:line reference.

## Shepherd's page

- Three columns: its threads in the sidebar, the conversation in the middle, the **Work** pane at the
  right. ADE shows how the work stands, so no thread keeps a list of workers.
- **Whose work:** the main chat is for everyday talk and owns work with no project (`ade dispatch
  --no-project`: a scratch folder of its own); a project's thread owns that project's. The main chat passes
  project work on with `ade thread send`. A worker answers to its project's thread, else the thread that
  started it, else the main chat (`threadOf` in store.ts, as `routeThread` in the core).
  An agent the user hands over goes to its repo's project the same way; the thread is given the project's
  instructions with it and passes on what applies, since the agent never had them in its task.
- **Sidebar:** Shepherd's row is the main chat, with a chevron that folds the threads (a dot for what
  that hides) and a + for New Thread, both shown under the pointer or the keyboard (folded, how many stays). Under it 28 pt rows: projects (#), then topics (chat glyph), each by
  name so a row keeps its place; six at rest plus any that needs the user, works or has news, then "N
  more". One cue each: red (failed), amber with a count (needs you, its workers' needs too), spinner, green
  (new reply), "N to review", else nothing; a reply behind another cue is in bold and in the label. Folded, amber
  has the number of threads that need the user, else the row says how many are folded. A worker open in the chat shows under its thread.
  "Shepherd's Workers" is there only without a Shepherd.
- **Work pane** (340 pt, resizable; toolbar list button, amber dot while hidden and something needs the
  user): opens by itself with 800 pt beside the sidebar, then as the user leaves it (`workPane`). Groups
  by what the user does next: **Needs you**, **Ready for review** (an open pull request, or commits or
  files not merged), **Working**, **Idle** (five, then "N more"). 42 pt rows: title, then one line that says
  why it is there; a right-click has the worker's menu. One question shows its card, on top, answered by a
  press only (its answers are outlined): a number typed at Shepherd must never approve a worker's command.
  The card stays on its worker until that question is answered, whoever asks meanwhile, and the next one's
  comes 0.7 s later: "Yes" never lands on another command. Rules suggested for a project are a row there
  too; a press opens its Instructions (and makes its thread if it has none).
- **Small window** (under 760 pt beside the sidebar): the pane takes the chat's place while it is open,
  until closed or another thread is chosen; that isn't kept.
- Beside the main chat: what needs the user anywhere, its own work, then a line per project with work
  going on. Tabs Routines and Notes (projects, about you) are there too; a project's thread has Instructions and Notes (its own section only).
- **A worker opened in the pane:** its state, Open Pull Request / Review Changes, Open Full Chat as an icon by its
  title, its last reply whole, its question, and a field whose draft is kept per worker. Escape goes back. A message from there leaves it Shepherd's; one from its full
  chat takes it over.
- **Instructions:** the user's text for a project, at most 8,000 characters, saved as typed (what isn't saved
  yet is kept per project in the store, so leaving the thread or a failed save loses nothing); the core
  adds it to every task dispatched there, on any machine. Shepherd only suggests rules (counted on
  the tab): Add, Keep as Note or Dismiss.
- **Instructions or notes:** instructions reach every worker, whatever the task, and only the user changes
  them. Notes are Shepherd's: background, decisions, and rules for some tasks with when they apply. It
  reads them before each task and passes on what that task needs; in doubt a rule is a note. Keep as Note
  puts a suggested rule in the project's section (`projects.answerRule` with `note`).
- **Routines:** a Reminders-style list: title, "Weekdays at 09:00 · Next: Tomorrow 09:00", then how the last run
  went on its own line (red only when it failed), Run Now (an icon) on hover, a switch; a press edits, a right-click offers Edit, Run Now,
  Delete. Empty, it offers two templates (Morning summary, Check on workers). New Routine is a
  sheet: Title, When (Once on a day, Daily, Weekdays or Weekly at a time, or Every 15 min … 8 h), Prompt; ⌘↩ saves. Once is
  a reminder, and called one; gone, it stays a week, dimmed, without a switch.
- **Routines from the chat:** Shepherd makes them with `ade routine`; the reply shows each as a card (bell or clock, title,
  when and next), a press edits, "…" has Edit, Run Now, Delete. It comes back to the thread it was asked for in. A
  reminder has its own notification at its time, whatever Shepherd is at. A check that replies `(nothing to report)` is no
  news: no notification, no unread, and one small line for all of them in a row, which opens to what is under it.
- **Today** (beside the main chat only): who needs the user anywhere, then a row for each agent that finished something that day,
  in any project and on any machine (title, time, where, up to two lines of its last result), by Evening, Afternoon, Morning, Night,
  the latest first; a routine that had something to say by its name; checks that had nothing, counted at the end. A menu has the
  last week's days. A worker's row has Shepherd's words once it reported it. An archived agent's row stays, dimmed. A swarm's
  workers and plain talk with Shepherd aren't listed. The core keeps the rows (`today.ts`); the bot reads them with `ade today`.
- **Remembered:** Shepherd writes a lasting fact about the user with `ade remember` (or `ade forget`); the reply ends with
  "Remembered · … (was: …) Undo", quiet, on two lines at most. Undone it says what holds: "Kept" or "Not remembered". Undo changes MEMORY.md back, and the thread hears of it with the next message.
- The core keeps routines in state.json and looks every 30 s while it runs: a due routine's
  prompt goes to the bot as "[ADE] Routine “title” (id): …", a reminder's as "[ADE] Reminder … (id, due …)" (started if needed; queued while it works). A
  daily run missed while ADE was closed runs once on opening the same day, never a day late; a reminder runs however late. A
  prompt can't start with "!". The built-in nightly dream sits above them (see "Shepherd's
  dream").

## Shepherd's threads

- Shepherd is several Claude Code conversations in its one folder (`~/.ade/bot`), so they share
  CLAUDE.md, MEMORY.md and PROJECTS.md but keep their own history: the **main chat** (the General
  thread; routines go to it; `inbox` is its old name in `ade`), a **project
  thread** per project (`#app`, keyed by the repo folder's name, lowercase; generic names such as
  tmp or workspace and opaque ids stay in the main chat), and **topic threads** the user opens. Each
  is told which it is on its command line (`--append-system-prompt`), and the hc labels
  `ade-thread` and `ade-project` mark it.
- **Routing:** `ade dispatch` into a project makes that project's thread if there is none and
  labels the worker with it. A worker's news goes to its project's thread, else to the thread
  that dispatched it, else to the main chat; of those, the first that is listening (else it waits).
- **A leader on its project's machine** (v0.18.140): one thread for every Mac and phone. Its row's tooltip and its profile name
  the machine; the phone says "on <machine>" for it. Its project is `buildbox:app` in the store (`rulesProject`) and shown as
  `app` (`projectShown`), so a project of the same name on this Mac keeps its own thread, notes and instructions. When a thread
  moves, the open chat and an unsent draft go along, with one toast. A chat there names its workers without the machine
  (`agentCalled`).
- **Across threads:** `ade threads`, `ade thread read <thread>` and `ade thread route --project
  <name> "<note>"`. A message the user sends to the main chat takes a `<shepherd-feed>` block before it
  (up to 4 threads active in the last 6 hours, under ~1,100 characters); the chat, Find, copy and
  search leave it out.
- **View:** see "Shepherd's page". The main chat shows its own conversation only, as bubbles; a thread
  that rests on a question for the user is marked (`asks` on its view, from the core) in the sidebar and
  under Needs you, until it is answered or read.
- **Reply** on a bubble quotes it. The message is sent as `> quote`, an empty line,
  then the text, so the bot knows what is answered. The quote (lib/quotes.ts) is the bubble's text
  without Markdown, on one line, 160 characters at most, "…" where it is cut. It is never shown as
  typed: a sent, queued or thread bubble has a quote block (2 pt primary bar at 60 %, muted 12/17 pt,
  two lines) over the text; one longer than 321 characters is the user's own quoting, left as typed. A
  reply taken back to edit has its quote in the reply bar again. The composer's top edge says "Replying to
  <thread>" over one line of the quote. The message ruler and ↑ use the user's own words, without the quote.

- **Reports as cards** (lib/choice.ts and lib/news.ts, features/Report.tsx; in threads and the main chat): Shepherd writes a
  worker's news in a fixed Markdown shape (core `bot.ts`, "Telling the user"): the outcome in bold on its own
  line, up to three "Label: fact" lines, then "Needs your call: …" with Option A / B lines. The app draws it as
  a card: worker and state, outcome (15/22 semibold), facts in two columns, the question with its options as
  buttons (recommended: blue edge and tag), then Full Report (the worker's reply as it was then), Open Pull
  Request, Review Changes. One plain sentence is routine news: a small row, no card. A reply not in the shape
  stays text, and parts that don't fit show as text in the card. Find shows the text itself.
- **A question is known however it is written** (`lib/choice.ts`, one file for the Mac, the phone and the core): other words that ask,
  no colon, more in the brackets, options as headings, letters alone, the question after its options. It is a card too when more was
  said after it in its turn, or beside a worker sent out. A letter typed ("B", "选 B") counts as that option. The phone has the
  options as buttons in the reply itself (`ios/src/ui/Choice.tsx`). Mark as Answered on the card closes it without an answer. Closed, it still says
  what each option was. No word of a reply is lost on the way (`test/fixtures/questions.ts`: replies as models write them; add one for
  each that is read wrongly).
- The note and steps that led to a card or row are hidden; Show Steps (More, or a right-click) has them. Two
  notes answered by one reply keep both. A worker that rested and then ended sends no note.
- **Answering:** a press sends "Option A: …" at once, with the outcome quoted if more was said since; the card
  then says what was chosen, with Choose Again. It ignores presses in its first 0.35 s, and gives the options
  back if sending failed. Commands a worker asks to run are never here, only in the Work pane.
- **Waiting questions** have a strip on the message field's top edge (the oldest, up to 7 days) while they
  aren't the last thing in view: a press goes there, × marks it answered.
- **Notes:** PROJECTS.md has a section per project, kept by its thread; MEMORY.md is about the user.
  Notes from before that layout are moved once (core/src/notes.ts): when Shepherd runs today's guide and
  it and the user have rested for two minutes, ADE asks it to sort them, standing rules becoming suggested
  instructions. The first copy stays in `.dreams/old-layout`; each try also has its own
  (`.dreams/move-before`), which it is checked against. If a project, a file or most of the text is gone
  afterwards that one is put back, what was there is kept in `.dreams/move-failed-<ms>`, Shepherd is told
  (it may have said it was done, and carries over what others wrote meanwhile), and it is tried once more
  an hour later.

## Shepherd's dream

- Once a night each thread tidies the notes it knows. The main chat: MEMORY.md, what Shepherd knows about
  the user, never a project's notes (it has only heard of that work). A project's thread: its own section of
  PROJECTS.md, on by default, off in that thread's Notes tab. Durable facts kept, finished work folded into a
  line, stale or wrong things dropped, duplicates merged. No idle heartbeat: this one pass only.
- **One after another:** they share PROJECTS.md, so the main chat goes first, then each project whose thread or
  workers had news since its last dream. A thread at work is looked at again on each tick; what is still waiting 3 h
  on is skipped for the night. A thread the user stopped is not started for it; a snoozed one is woken.
- **When:** built in, not a routine (`dream.get` / `dream.set` / `dream.run`, Mac-only), on at
  03:00 by default. Due as a daily routine is (missed while ADE was closed: once on opening the same
  day, never a day late). It goes only while the user is away: nothing sent from the app for 30
  min; else it looks again every 15 min and gives up 3 h
  after its time ("Skipped: you were busy"). A thread with no messages and no worker
  started, finished or failed is skipped without a turn ("Skipped: nothing new").
- **The message:** a `<shepherd-dream date="…">` block (what happened since the last dream, ≤ 3,000
  characters), then the rules, which CLAUDE.md's "Dreaming" section repeats. The whole reply is one line,
  "Dreamt: …", kept as the last result.
- **Safety net:** both files are copied to `~/.ade/bot/.dreams/<date>/` as the night begins (14 nights kept), and to
  `.dreams/before/` before each dream. A file, or a project's section, that the dream emptied or cut by more than
  80 % is put back, and the result says so (red).
- **View:** it is no message to the user. In the chat the whole turn (its message, steps and reply) is one small
  centred line, a faint moon and "Dreamt · what changed", cut short where it is longer (`lib/dreams.ts`, on the phone too): never a
  bubble, unread, a badge or a notification. A reply not read before it stays unread, and a question still waits.
  Find, search and `ade thread read` leave it out. A failure of the CLI in it still shows.
  Routines opens with a "Dream" card above the user's routines: moon glyph, "Nightly at 3:00 AM
  while you're away", the last result in faint 11 pt, Dream Now on hover, a switch. A press (or
  Change Time… in its menu) opens a small Dream Time sheet with the time field routines use.
  The Work pane shows "Last night: …" as one quiet muted line with the moon when that thread's last dream (within
  18 h) has a summary; the main chat's names the projects tidied when it had nothing of its own.

## A project's thread leads its project

- The user's decisions (2026-12-30): only the code is right about what is there now; **a worker always looks**, for a tiny question too, as exploring
  fills the thread's conversation; nobody checks a worker's result again; the thread is the project's leader and has to know what was agreed
  before it came. After pstack's `how`, `why`, `recall`, `session-pickup`, `attack-the-premise`, `correct` and `worker.md`, and Claude's Projects.
- **`ade look "<question>"`** (`core/src/looks.ts`): the core picks the place (this Mac, else where the project's last worker ran), starts a worker that only
  looks (it can't edit, and never asks) and wraps the question: as many steps as it needs, the code opened now, what it rests on, links to one to three places.
  `--after <id>` goes back to that worker for 55 minutes, while its CLI's cache lasts; then a new one starts with the earlier answer. A tiny question takes about 25 s.
- **The user reads the worker's own answer.** While it looks: one line, a spinner, "Looking into it", the question, its step and its time. Then, in that line's place, the answer whole, as a
  reply, under "From the code · 14:32", which opens the worker. The thread adds a sentence only for what the worker couldn't know; "(nothing to report)" is left out. What it adds stands under the
  answer and never takes its place (it isn't a worker's routine news: `newsOf`).
  "I'll have it looked into" is no news: one question, one notification. No answer (its CLI ended, archived, taken over, its machine silent) is said.
- One that has told its answer leaves the Work pane and is put away after a day.
- **The survey:** once for each project's thread, when the user first writes to it, and at any time with **`/explore`** in that thread (`/explore <machine>:<folder>` where it isn't known; a line in the chat while it runs). The notes are
  copied to `~/.ade/bot/.dreams/explored/` before they are written anew. A worker reads both records, what the user told earlier agents there
  (gathered in `~/.ade/surveys/` by the machine the worker runs on, so it is what was said there) and the project's documents, history and code, and brings what was agreed, each with where it holds and where not. The user's
  own words count over any document. The thread writes ### Purpose, ### Agreed and ### Next, tells the user the main agreements to correct, and asks only what is open.
- **Agreed goes with every task and look** (`withProjectRules`, 4,000 characters), beside the user's instructions: a worker sees no notes, and would assume. It says so when its work rests
  on something none of the lines says. Notes hold no progress and nothing about how the code works.

## What threads hand each other

- `ade thread send` puts a message in another thread, in the user's place though they didn't write it. There it is a card on the threads' side, grey, with
  a bent arrow and "From #app" (never the user's bubble); a long one shows its first lines and Show All. In the chat that sent it, one line: "Passed to #app" and how
  it begins, never folded with the steps. A press on either opens the other thread. The phone has both (`lib/passed.ts`), its main chat the card alone.
- The bracketed mark is never shown, nor the sender's name again when Shepherd wrote it once more. Copy gives the words alone.

## Shepherd says hello

- Its face at the top of its chats (`features/Greeting.tsx`) greets the user in the main chat: "Good morning", and how many agents
  need them, in a small bubble beside it for 7 s. Once in each part of the day, when they come to it, never while they are in it.
- **Holidays** (`lib/greet.ts`, the phone's copy too): New Year, Lunar New Year (its eve to the third day), Lantern Festival, Dragon Boat,
  Mid-Autumn, Halloween, Christmas. The day's own words first, and an outfit all day, drawn with the head's own shapes and light
  (`Wear` in `ui/shepherd.ts`), at 40 pt and more. New Year, Lunar New Year and Christmas let paper or snow fall past the page once, 5 s.
  The lunar dates are a table worked out from the new moons to 2036: the system's Chinese calendar is a day off in 2027 and 2030.
- **It moves for a moment, then rests.** It blinks now and then while it sits; a press is a pat: glad eyes and three or four hearts. It sleeps while
  it dreams. At work or needing the user it looks so, whatever the day: what it has to say comes first. Reduce Motion: no blink, no fall, no hearts.
- Worked out on this Mac: no model is asked. Settings ▸ Appearance turns greetings and outfits off.

## A message on its way

- It shows at once and gives way to its row in the transcript. A CLI at work holds a message in its own queue until the step ends, which may
  take minutes, and only then writes it down: until then it is on its way. "Not sent" only when the send failed, or the agent has
  rested and the row still isn't there.
- The time beside the CLI's own words ("Nesting… 4:40") counts from the start of the turn, as its terminal's does.

## Recall and long pastes (v0.16.13)

- **↑ recalls.** In an empty composer, ↑ brings back the last prompt sent to this agent, and ↑ again the one before (blank prompts dropped, a repeat kept once). ↓ comes forward, and past the newest leaves an empty draft. The keys are bound only while the composer has the focus and its draft is empty or still the recalled prompt, so ↑ and ↓ move the caret in anything typed. A recalled prompt of several lines gives ↑ to history only from its very start, and ↓ only from its very end. Slash and @ suggestions keep ↑ ↓ while they show.
- **A paste of 32 KiB or more, or of 200 lines or more,** goes with the message as a text file. The chip says "Pasted text · 412 lines". The file is `pasted-text-412-lines.txt` under `$ADE_HOME/files`, with no spaces, so the path the CLI gets needs no quoting. A toast, "Attached the paste as a text file", offers **Paste as Text**, which takes the chip back off and puts the text in the field. The composer stays readable, and the CLI's prompt isn't flooded with one huge input.

## Several agents on one prompt (v0.16.16–17)

- **⇧-click a harness** in New Agent to add it, as in T3's model picker. A plain click goes back to one, and the shell is never compared. With one harness chosen, a faint line under them leads there: "⇧-click another to run the same message in several, side by side." The line is in the Shortcuts sheet too. With several chosen, it says what will happen: "2 agents get the same first message, each in its own worktree with its default model (Settings ▸ Agents)." The chosen harnesses all look alike, and the first message has the focus.
- **Each agent gets its own worktree**, branched from the same base, on `<stem>-<cli>`. The stem is the "Branch name" field, or one made from the first message. A stem whose branches an earlier run already made gets `-2`, `-3`. The note names the suffixes ("on that name plus -claude and -codex"), since the stem is in the field above it. Several agents need a git repository.
- **The first message is required** with several agents: Start stays dimmed until there is one, with the tooltip "Type the message they'll all get".
- **Model and mode** are each CLI's own default, so those fields are hidden while several are chosen.
- **Everything is read once** before the first agent starts. The agents start one after another, so each worktree's folder and branch are free for the next. Cancel and Escape wait for the run, and a failure names its harness ("Couldn't start Codex"). The first agent is selected at the end, not each one in turn.
- **No CLI asks to trust a folder Shepherd starts it in** (2026-12-26, the user's decision): a workspace, a worktree or a scratch folder, on this Mac and on remote machines (core `trust.ts`). That folder's own settings, hooks, extensions and MCP servers then load without a question. Codex gets a `-c projects=…` override, Antigravity the folder in its settings layer's `trustedWorkspaces`, Pi an answer from ADE's extension: for that launch and that folder, with no CLI's settings written. Claude Code has no such option, so its question is answered on screen, and Claude Code keeps the answer: only its own words, for that very folder, and only before it has told its session in that terminal, so an agent's own question is never answered (three tries at most, then it is a card). The agent reads as starting meanwhile, and a message sent then waits. A "no" the user gave stays: Pi's saved one (also for the project's worktrees) and `defaultProjectTrust: never`, Codex's `trust_level = "untrusted"` (written in a way Shepherd can't place, Codex is told nothing). A CLI that goes to another folder by itself still asks: that card's label is "Trust Folder", with the lock glyph.
- **A file link opens any file the account can read** (2026-12-26, the user's decision): in the project or not, one git ignores too, on the machine the agent is on. The system's permissions decide; Shepherd adds none. Full paths and `~/…` paths outside the project become links by the disk's usual folders (`/Users`, `/tmp`, `/etc`, `/home`…), so a web address's path doesn't. Only the pages served to the browser pane stay inside the project, as a page's scripts can read what is served beside it: the file sheet has no Open Page for a file outside.

## Snooze: idle agents' CLIs stopped

- **Snooze is Alma's green leaf.** An agent left idle has its CLI stopped to free memory. It keeps its place in the sidebar, with a green leaf (tooltip "Snoozed: its CLI was stopped to save memory. Send a message to wake it."), and its chat. Opening it shows the chat without resuming anything. The composer stays, with a quiet line on its top edge: leaf, "Snoozed · send a message to wake it". Sending wakes it: the core resumes the CLI on its session and gives it the message once the CLI is ready, as a new agent's first message goes (Claude Code and Pi after their first idle, Codex once its composer shows). A second message sent meanwhile waits in the queue behind it. Images go too (Codex's as pastes).
- **When.** Every minute, on this Mac and on each machine (the upkeep timer), the core snoozes an agent that is a Claude Code, Codex, Pi or Antigravity agent (not Shepherd, a script or a shell); is live and idle or done (not starting, working or waiting for you); has nothing queued, no first message waiting, no "Continue at"; isn't open on screen or attached in a terminal; has a session its CLI can resume; and has been idle longer than the limit. **Settings ▸ Agents ▸ Snooze idle agents**: Off, After 1 hour, After 4 hours (the default), After 1 day (`prefs.snoozeIdleMinutes`). The hub sends it to each machine with the worktree rules (`tunnel.upkeep`).
- **Snoozed, not stopped.** The core marks the agent (`asleep` in state.json) before it stops the CLI, and the view says `asleep: true`. Resuming, Stop and Archive drop the mark. An agent that ended by itself or that you stopped keeps the Session ended bar with Resume; its row shows the leaf too, with the tooltip "Stopped: its CLI isn't running. Open it and press Resume to go on."

## Remind Me Later (v0.16.18, first called Snooze)

- **Remind Me Later… ▸ For 1 Hour / Until This Evening / Until Tomorrow / Until Next Week**, in an agent's menu next to Pin, with the times Mail uses: an hour, 6 PM (offered before 5 PM), and 9 AM. Each item shows its time ("Until Tomorrow (9:00 AM)", "Until Next Week (Mon 9:00 AM)"). Next week is the coming Monday; on a Sunday that is tomorrow, so "Until Tomorrow" isn't offered too. A reminder that a prompt ended is dropped for good, and a shell comes back only at its time, since its turns are just commands ending. While the agent works or waits for you, the item is disabled ("Can't Remind Later While Working"), since its turn ending would bring it back at once.
- **The agent moves to "Later"**, folded at the end of the sidebar, with how many it holds. The title opens it. Its rows show when they come back ("Tomorrow 9:00 AM", with a clock; read aloud as "Back tomorrow at 9:00 AM"), not when they last moved. The agent selected stays visible even while the section is folded, and ↑ ↓ skip a folded section.
- **It comes back by itself** when the time comes, when it ends another turn, or when it needs you. The core keeps `{until, turn}` per agent in state.json (`snoozed`, its old name) and sends `snoozedUntil` only while those hold. The app compares against a minute clock that ticks only when one ends. Bring Back Now is in the same menu. Archiving drops it.

## Usage, and continuing after a limit (v0.16.20)

- **Usage (⌘U, also in the palette and the app menu)** is a sheet. Its totals are set as type, not tiles: input, cached and output tokens, plus cost when some CLI records it (Pi), each a figure over its label. Below it, each open agent that used tokens gets a row, most first: glyph, title, repo, model, and the three counts, plus a Cost column when any agent has one. Pressing a row goes to that agent. The numbers come from the transcripts: Claude per message (each content block repeats its message's usage), Codex's running total (cached taken out of its input), and Pi's per-message usage. ADE keeps no price list. The footer says only main conversations of open agents count: sub-agents and archived ones aren't counted.
- **After a usage limit** (Claude Code's "5-hour limit reached ∙ resets 3pm" or "You've hit your limit · resets 7pm", older "usage limit reached|<epoch>"; Codex's "try again at 3:45 PM" or "in 2 hours 13 minutes"), the composer's top edge says "Usage limit reached" with **Continue at 4:00 PM**; the button carries the time. Only the CLI's own notice counts ("limit reached", "hit your limit"), and only since your last message. A time is read from when the notice was written, so a reset that has passed offers nothing. Pressing it has the core send "continue" a minute after the reset (one sent while the limit still holds is used up): the routine tick sends it, or queues it behind a turn or a prompt. The strip then reads "ADE sends “continue” at 4:00 PM" with Cancel. The plan survives a restart (state.json), but one more than 12 hours overdue when ADE opens again is dropped, not sent. Archiving drops it too. Dated resets ("resets Dec 21, 6am", Codex's "try again at Dec 19th, 2026 3:45 PM") are read too. The notice must start the message, so a reply that talks about a limit doesn't count, and the strip goes once the reset passes.

## Undo archive and notification sound (v0.16.24)

- **⌘Z brings back the agent just archived**, as T3 and Paseo undo an archive. It works for 30 seconds, alongside the toast's Undo. It works only during that window. With no text field focused, a binding takes ⌘Z. From an empty message field (where the focus usually is right after an archive), the Edit menu's Undo becomes "Undo Archive ⌘Z", so the menu bar says what the key will do. Any other field (find, rename, a dialog, a note) keeps its own undo. Each toast's Undo brings back its own agent, even when a later archive came after it. Archiving keeps the worktree and the conversation (removing a worktree is its own step), so Undo is a full restore: the CLI resumes the same session.
- **Settings ▸ Notifications ▸ Play a sound**, on by default, completes the T3 "Off / On / On with sound" choice. Off posts notifications silently; on uses the sound macOS plays for them. It is dimmed while every kind of notification is off. The badge row says what it counts in its tooltip.

## Rebindable shortcuts (v0.16.37)

- **One registry:** `lib/commands.ts` lists the 22 commands whose key can change, with their defaults. The menus, the palette, the sidebar's tooltips and Help ▸ Keyboard Shortcuts all ask `keyOf()` / `shortcutOf()`, so a change shows everywhere at once. The two in-component bindings (⌘U, ⌘L) go through `bindCommand`, which follows the key. Keys only a context gives (Send, ↑ to recall, 1–9 to answer, ⌘Z after an archive) stay fixed and say so by not being listed.
- **Settings ▸ Shortcuts:** the commands by group (General, Agent, Chat), each with its key as a chip. Click the chip, and it reads "Type shortcut…". The next keystroke with ⌘, ⌃ or ⌥ becomes the key (F-keys may stand alone; ⌥ letters are named by the physical key). Esc cancels, a bare ⌫ clears it (no key), and leaving the chip gives up. A key shows as quiet text; it becomes a field only while recording, at a fixed width. Right-click ▸ Restore Default puts one row back. Keys macOS, the Edit menu or a fixed ADE binding owns (⌘Q, ⌘C, ⌘Z, ⌘↩, ⌃⌘↑ …) are refused under the row: "⌘Q is taken by Quit. Choose another." A taken key saved by an older ADE says so too Punctuation is named by the physical key (⇧⌘/, not ⇧⌘?). While recording, no shortcut runs, menus included, so the keys pressed are the new one.
- **Conflicts:** a key two commands share is allowed, and both rows say so in red: "Command palette uses it too: only one of them runs." **Restore Defaults** (top right, shown once anything differs) puts every key back. Only the changed keys are saved (`settings.keys`).

## Pull requests into worktrees (v0.16.31)

- **Asking for one:** in New Agent's New Worktree, type the pull request's number (`#123`) or its link as the branch. The field's label becomes "Pull request", and the line under it says what will happen. The palette's "Check Out Pull Request…" opens New Agent on New Worktree with `#` typed. The idle line under the field mentions it too.
- **What the core does:** `worktrees.pullRequest` fetches `refs/pull/<n>/head` from `origin` (else the first remote) into a local branch. A PR from this repository keeps its own branch name and tracks the remote's, so a push updates the PR. That is what `gh pr checkout` does. A PR from a fork, a PR from the main line (`main`, `master`, the remote's HEAD), or one gh can't describe (not signed in, not GitHub) gets `pr/<n>` with no upstream. A toast then says that a push from it makes a new branch rather than updating the PR. The head is always fetched first into ADE's own ref (`refs/ade/pr/<n>`). A local branch of that name already there is fast-forwarded to it when it is behind and nothing has it checked out. Otherwise it is kept, and a toast says it differs or is checked out elsewhere. A user's commit is never moved. A missing PR says so ("No pull request #8", or git's "couldn't find remote ref").
- **Then:** the agent starts in a worktree on that branch, like any existing branch, so ADE never deletes the branch. If one of ADE's worktrees already has the branch, the agent joins it. Several agents can't share a PR checkout ("A pull request is checked out for one agent at a time").

## Automatic worktree cleanup (v0.16.33)

Both rules are off until turned on in Settings ▸ General ▸ Worktrees. The core checks a minute after it starts, then every ten minutes. The logic is in core `cleanup.ts`.

- **Clean up merged pull requests:** the PR is merged, its head commit is the worktree's HEAD, the tree is clean, and the branch is 0 ahead and 0 behind its upstream (or the remote branch is gone, as GitHub deletes it on merge). Its agents must be resting: none working, starting or blocked, and none used in the last 10 minutes. Then its agents are archived and the checkout is removed (`removeWorktree`, teardown included). This is Paseo's archive-if-safe.
- **Remove unused worktrees:** Never, or after 3, 7 or 30 days. It applies to a worktree with no agent left in it (all archived or ended), unused for that long (its creation, its agents' activity, its agents' archiving). It is kept if it has local work: uncommitted changes (every untracked file, whatever `status.showUntrackedFiles` says), commits its upstream hasn't, or, with no upstream, commits not in its base branch. "Used" also counts git activity outside ADE (HEAD's reflog).
- Either rule also keeps a worktree with ignored files of its own: an ignored file that isn't the same as the repo's (a local `.env`, a database). Ignored files inside folders count too (`data/app.db`), and so does an ignored folder (`secrets/`), unless it's one setup and builds make again (`node_modules/`, `dist/`, `build/`, `target/`, `.venv/`, …). A worktree git can't read (its repo moved) is left alone, and so is one git wouldn't remove without force (submodules, locked). That is checked before anything is archived or torn down. If a removal still fails, a toast says so, and the tick doesn't retry it until ADE restarts. Clean Up Now while a tick runs says so instead of finding nothing.
- Removal is never forced: git refuses a worktree with changes. The branch is kept, so an archived agent restored later comes back to its own commits. A restore whose branch is gone but pushed makes it again from the remote's, tracking it.
- **Clean Up Now…** (the same group) runs both rules once, with unused meaning the chosen days or 7. A dry run first lists what would go, in an alert to confirm.
- Only ADE's own worktrees are considered. Each is checked again just before it goes. One toast per sweep says what was removed and which agents were archived: Removed “ade/x”: its pull request was merged. Archived “Fix login”. Archived agents can still be restored: their worktree is made again on their branch, while it exists.

## Scratch agents (v0.16.29)

Some work needs no project: a question, a throwaway script, trying a library. This follows T3 Code's "No project".

- **Starting one:** New Agent's project chips end with **No Project**. ⌥⌘N (File ▸ New Scratch Agent…, also in the palette) opens New Agent already on it. The field reads "No Project", with a line under it saying where the folder goes. A Claude agent asks to trust each new scratch folder (the Trust Folder card); ADE never trusts one for it.
- **Its folder:** the core makes an empty folder `~/.ade/scratch/<date>-<first words>-<id4>`, for example `2026-12-17-try-the-parser-a3f9`. The words are cut on a whole word, at most 24 characters. If ADE's folder is itself inside a git repository, starting one is refused, because the folder would belong to that repository.
- **What doesn't apply:** no worktree (the core refuses one), and several agents side by side still need a repository. A scratch agent opened from New Agent's current selection keeps New Agent on No Project.
- **Where it shows:** its project reads "Scratch". All scratch agents share one "Scratch" workspace chip. Scratch folders never enter Projects or Recent Folders.
- **What a scratch agent's menu leaves out:** Show Changes (there is no repository) until it is a project.
- **Turn Into Project** is in the agent's menu. The folder becomes a project where it is, with `git init` if it isn't a repository yet. Its name drops the date and id ("try-the-parser"), and the toast uses it: “try-the-parser” is now a project. From then on it is an ordinary project. It isn't moved, because the CLI's conversation is filed under the folder's path.
- Archiving a scratch agent leaves its folder on disk.

## Deferred: other machines (gap #15)

Out of scope for now (the user's decision, 2026-12-17): kept here as the design for when a machine is added.

herdr-core already reaches other machines (`hc machine add <ssh-host>`, `run --on`, `exec --on`, `file read --on`), and that is how ADE would do Paseo's connected hosts and T3's remote routes. It is deferred, not declined, because this Mac has no machine added (`hc machine ls` is empty), so none of it could be run before shipping. It touches every path that now assumes local files:

- **Starting:** New Agent gets a "Machine" pull-down (This Mac, then `hc machine ls`), and `terminal.run` passes the machine. The folder picker becomes a path field with that machine's recent folders, from `hc exec --on m` over `ls`/`git`.
- **Transcripts:** `JsonlTail` reads with `fs`. A remote tail would poll `hc file read --on m` from a byte offset (or `hc exec --on m tail -c +N`), and the session finders (`listSessions`, Claude's project slug, Codex's sessions folder, Pi's) would run there.
- **Git and worktrees:** `git.ts` and `worktrees.ts` call `git` locally. Each call would go through `hc exec --on m git …`. Worktrees would live in that machine's `~/.ade/worktrees`.
- **Attachments and images:** `putFile` would become `hc put` (which already copies beside the terminal), and inline images would be read back with `file read --on`.
- **Also local today, and to change:** file links and Open In / Reveal in Finder (local paths); scripts (`freePort` checks the Mac's ports, a server's `localhost` URL points at the Mac, `readScripts` reads config files here); `recentFolders` and `clis.installed`, which look only at this Mac.
- **What stays local:** state.json, the bot and its routines, the image cache, and the UI.
- **Where it runs, always said:** every row and header of a remote agent names its machine in muted text ("repo · model · mini").

To build it: add a machine with `hc machine add <host>` (one you're happy for test agents to run on), and it can be built and tried end to end.

## Long and many sessions (v0.16.44–52)

- A chat opens on its latest 80 rows as it shows them ("Show Earlier Messages" above, or scroll to the top, brings 120 more): a run of tool calls and thinking, one line once over, counts as one row and comes whole (core `rowsShowing`; at most 1,000 rows or 400,000 characters of steps past the rows asked for). The app holds at most 20,000 items of a chat, and three chats. A jump to a message further back (⌘K, Go to Message) opens a window around it instead, with "Show Later Messages" below; Jump to Latest, or sending, goes back to the live end.
- Copy Conversation is built by the core and piped to pbcopy as UTF-8, so a long chat never comes into the app whole.
- Worktree status is cached in the core (10 s at least, then until its agents change state, a minute at most), shared between callers, four git checks at a time; the app asks when a worktree agent changes state, when one is selected, and each minute.
- Ended agents' transcripts are read in the background one at a time, then rest (no timer, no watcher) until resumed. A missing one is looked for less often the longer it stays missing, and at once after a send.
- Codex looks for a new thread only within two minutes of a send; one screen read at a time. hc calls time out after 30 s.
- Tool outputs kept for Show All share one 48M-character budget across agents (8M each). The archive search keeps up to 50M characters of what it read, and a newer query stops an older one.
- Automatic cleanup rules a worktree out without git when no rule could hold.
- An ended agent with a long chat (2,000 items or more) that isn't open is shelved: the core keeps only what the sidebar shows (title, first message, last text, count, usage, image paths) and reads the transcript again when the chat opens, is copied or inspected, or the agent resumes. ⌘K search reads a shelved chat through the archive search's bounded reader.

## Mode mid-session (v0.16.58)

Next Mode (⇧⌘M, rebindable) presses ⇧⇥ in a Claude Code or Pi agent's own box, as Paseo does, then reads the new mode off the CLI's screen. That is Claude Code's line under its box (Plan, Auto, Manual, Accept edits) or Pi's thinking level in its status line. The composer's mode pull-down, the Agent menu, ⌘K and the Shortcuts sheet all offer it. It is refused while a question card waits, because the key would answer the question instead. Codex picks its access level in its own `/approvals` menu, so it keeps "Change in Terminal…". Claude Code switches models in place with `/model <alias>` from the model pull-down; the other CLIs choose a model in their own menu.

## Gap status (Paseo and T3 Code review)

Every item of both reviews is done, except those marked otherwise. Versions are where each one landed or was last reworked.

| Item | Where | Status |
|---|---|---|
| Changes panel: This Turn, Uncommitted, Branch, review comments; a grey dot and the count on the toolbar button while files are uncommitted | `Changes.tsx`, `lib/diff.ts`, `AgentView.tsx` | done (badge v0.16.59). Split view skipped: unified only, as Alma shows diffs |
| Per-turn diffs and file restore | core `agents.ts` (`restoreTurn`) | done |
| Git actions, each explaining why it's unavailable | `Git.tsx` (`gitStep`) | done |
| PR status pill, CI and review | `Git.tsx` (`PrPill`) | done. Merging is local only (into the base branch); a PR's merge, squash or auto-merge is left to GitHub, as the first review advised |
| Safe archive with stakes, ⌘Z undo | `actions.ts` (`stakeText`, `archiveAsks`), `undoArchive` | done |
| Import CLI sessions | `sessions.import`, "Open Session from a CLI…" | done |
| Fork a session | `agents.fork` | done |
| Search across agents, including shelved and archived transcripts | `agents.search` | done (v0.16.55–57) |
| Model and mode mid-session | `Composer.tsx` `modelMenu`/`modeMenu`, `agents.cycleMode` | done (v0.16.58). A Claude model chosen mid-turn shows "Switches to Opus after this turn" under the field (v0.16.59) |
| Folded turns, "Worked for" | `ChatView.tsx` | done |
| Settings window, rebindable shortcuts with clashes | `Settings.tsx`, `lib/commands.ts` | done |
| @-mentions and file quick open in ⌘K | `lib/mentions.ts`, `Shell.tsx` | done |
| Prompt type, plan card, multi-select checkboxes | `lib/promptkind.ts`, `Composer.tsx`, core `prompt.ts` | done |
| Pin (⇧⌘P, v0.16.59), Remind Me Later, auto-snooze, mark unread, group by repo; working rows keep their place (by turn start, v0.16.59) | `actions.ts`, `Sidebar.tsx`, `store.ts` `timeSections` | done |
| Live durations, go to message, rewind, copy as Markdown | `ChatView.tsx`, `actions.ts`, `markdown.ts` | done |
| Onboarding: installed CLIs, recent folders | `Welcome.tsx` | done |
| File paths as links | `lib/filelinks.ts` | done |
| Queued messages: edit, send now, remove | `ChatView.tsx`, `agents.sendQueued` | done |
| Project scripts and services with ports | core `scripts.ts`, `AgentView.tsx` | done |
| Same prompt in several agents | `NewAgent.tsx` (`toggleHarness`) | done |
| Notification preferences and sound | `Settings.tsx`, `attention.ts` | done |
| Usage view, resume at reset | `Usage`, `resumeAgentAt` | done |
| Large pastes become files; recall earlier prompts | `lib/paste.ts`, `lib/history.ts` | done. Recall only: T3's draft stash (⌘S) isn't built; each agent keeps its own draft, which covers most of it |
| Shepherd's page: threads, Work, routines | `Sidebar.tsx`, `Work.tsx`, `BotHub.tsx` | done |
| Worktrees §4.1–4.10: hashed folders, `ade.json`/`paseo.json`/`t3.json`, `.worktreeinclude`, `ADE_*` env and ports, setup terminal, PR checkout, provisional branch rename, archive safety, automatic cleanup, shared-checkout guard, scratch agents with Turn Into Project | core `worktrees.ts`, `scripts.ts`, `cleanup.ts`, `agents.ts` | done |
| Worktree location, `ADE_AGENT_ID` | core `worktrees.ts`, `agents.ts` `worktreeEnv` | `ADE_AGENT_ID` done (v0.16.59). The folder is fixed at `~/.ade/worktrees`, as the goal set; no setting moves it |
| Existing worktrees ADE didn't make | — | partial: choose the worktree's folder in New Agent and the agent runs there as a project; there's no `git worktree list` picker |
| Background start, from T3 (not in either review) | `NewAgent.tsx` | done (v0.16.59): ⌥⌘↩ starts the agent and keeps New Agent open with the same choices. "Send and go to the next agent" not built |
| Codex status from Codex hooks (#4) | — | declined: it needs Codex's hook-trust consent, which ADE won't forge or bypass; screen reading stays |
| Claude's Notification/idle_prompt hook (#4) | — | declined as redundant: herdr-core already reports Claude Code's status, needs-you included (`reportsStatus`) |
| Other machines (#15) | — | out of scope, by the user's choice |
| Section 3 (ACP/SDK drivers, structured rewind, CLI handoff, mobile, voice, browser tab, plugins, cloud automation, MCP server, bypass modes) | — | skipped, for the reasons the review gives |

## Models from the CLIs, picked in place (v0.16.61)

Each CLI's models are read from the CLI itself (core `models.ts`, RPC `providers.models`, cached five minutes):
- **Claude Code:** its aliases, plus `modelPicker.options` from `~/.claude/settings.json`. Its default comes from that file's `"model"`.
- **Codex:** `codex debug models`, which includes custom providers and their catalogs. Hidden models are left out. Its default is the top-level `model` in `config.toml`, which is only read.
- **Pi:** `pi --list-models`, as `provider/model`. Its default comes from its `settings.json`. A Pi model starts with `--provider p --model rest`, because its own id may contain slashes.

The empty window's composer has Model and Mode pull-downs beside the harness and project, so starting an agent never needs another dialog. The "…" button there still opens New Agent for a branch, base or pull request. New Agent, Settings ▸ Agents and the chat's Claude model menu use the same pop-up (`ModelPicker.tsx`). Its first row is the default the CLI's own config names, and the models follow under their group. "Other…" takes any name. A typed field shows only when that is chosen, or when the CLI lists nothing.

## Shepherd: the name and the character (v0.16.62)

The app is **Shepherd**, and its personal bot is Shepherd too: a tricolour border collie in a blue bandana that herds the other agents. That fits herdr-core and the bot's job. `app/src/ui/shepherd.ts` holds the dog as SVG paths on a 100-point grid, and those same shapes draw two things:
- The app icon. `scripts/make-icon.ts` writes `app/icon.svg`, with a sky over a meadow on the macOS tile, and `build-dmg.sh` regenerates it.
- `ShepherdAvatar`, a Canvas drawn with `Path2D`. It is the bot's mark in the sidebar row, Start Shepherd, the bot's header and ⌘K, and it is faded while the bot isn't running.

A bot started before the rename is still labelled "Bot", and the view calls it Shepherd. Paths and ids keep the old name (`~/.ade`, `ade-core`, `dev.ade.app`, the `[ADE]` note prefix), so existing state, permissions and notifications carry over.

## Shepherd sits, and acts out the state (v0.16.63)

Shepherd is now a sitting collie, drawn from parts (`shepherd(mood, phase)` in `ui/shepherd.ts`). Its mood follows the bot's state (`moodOf`):

| State | Mood | What it does |
|---|---|---|
| idle | sit | sits, tongue out |
| working, starting | work | tilts its head, looks down at its work, wags its tail |
| needs you | alert | raises a front paw (it bobs), brows up, mouth open |
| done, unread | happy | happy eyes, tongue out, wags its tail |
| error | sad | ears and tail down, sad brows |
| ended | sleep | eyes closed, head lowered, "z z" |

The wag and the paw bob redraw the canvas about every 60 ms, only in those moods, and not at all with Reduce Motion. The SVG paths are parsed once and cached. A 56-point Shepherd: asleep when the bot is stopped, a paw up while agents need you, at work while they run, pleased once they've finished. The app icon is the sitting dog in its "sit" mood.

## A cuter, simpler Shepherd (v0.16.64)

The detailed collie gave way to a chibi puppy in the spirit of QQ's penguin or Codex's mark. It has no fine detail:
- an egg-shaped body with a white front
- darker floppy ears, two tan brow dots and big shiny eyes
- blush, a blue scarf and two little paws

The moods are the same, carried by a few parts:
- **Ears:** they lift when it needs you or is pleased, and drop when it's sad or asleep.
- **Eyes and mouth:** they change with each mood.
- **Paw:** one is raised and bobs when it needs you.
- **Tail and head:** the tail wags and the head tilts at work.

The icon tile is a plain warm yellow instead of the sky and meadow.

## Shepherd after the reference drawing (v0.16.65)

`app/shepherd.jpeg` is the reference: a chibi tricolour collie, sitting, with dark cartoon outlines. One ear stands up and one is folded, it has big brown eyes and an open smile, and it wears a red bandana with a brass whistle and holds a shepherd's crook with a sheep charm. `ui/shepherd.ts` redraws it in vector paths with the same mood system:
- **Herding (work):** the crook sways and the tail wags.
- **Needs you (alert):** the other paw goes up.
- **Sad or asleep:** the ears and tail drop and the crook leans.

Below 40 points, `ShepherdAvatar` draws only the head, so the sidebar and header marks stay readable. The icon puts the whole dog on a sky-to-field tile with a cloud and sparkles, as the reference has.

## Shepherd as a vinyl-toy character (v0.16.66)

The flat, thick-outlined clipart gave way to a refined, softly shaded character, like a vinyl toy:
- **Shading:** volumes lit from the upper left, with gentle shading at the edges and a cool rim light on the right. There are no outlines.
- **Surfaces:** glossy eyes and nose.
- **Proportions:** calm.
- **Expression:** composed. Lids clipped inside each eye give a clever, attentive look at rest.

The breed's marks come from `app/shepherd.jpeg`: one ear folded at its tip, a white blaze and muzzle, and tan brows and cheeks. It wears a terracotta neckerchief with a brass tag. The crook and the open-mouthed grin are gone.
- **Gradients:** shapes carry `Paint` values. The SVG renderer writes them as `userSpaceOnUse` gradients, and the canvas renderer uses `createLinearGradient` and `createRadialGradient`, so the icon and the in-app bot still come from one source.
- **Poses:** the whole sitting dog (56 points and up), the head alone (below 40 points), and the head and shoulders (`"bust"`) for the app icon. The bust sits on a light cool tile with a glow behind it and a soft cast shadow.
- **Moods:** the same as before. The mouth opens only when it's happy.

## Shepherd as a plush head (v0.16.67)

The body is gone. Shepherd is now only the plush, flocked collie head of the user's `app/shepherd.svg` and `app/shepherd.jpeg`, ported shape for shape onto that file's 512 grid (`GRID`):
- **Look:** warm grey fur, a cream blaze and chin, a puffed double muzzle under a glossy bead nose, bead eyes, caramel brow dots, the left ear flopped over the brow and the right ear upright, and cloud-like cheek tufts.
- **Materials:** the reference's bounding-box gradients are placed as `userSpaceOnUse` on the grid. Its drop shadows are `Shadow` values: `feDropShadow` in the SVG, canvas shadows in the app, sized by `pointsPerUnit`. Its soft fur edges (`soften`, a Gaussian blur) are drawn in the SVG only, because at the app's sizes they come to less than a point. The head's own soft drop is also SVG only.
- **One pose at every size:** the sidebar and header marks all draw the same head. The app icon puts it, at 1.66×, on a warm white tile with a glow.
- **Moods,** carried by the face and ears:
  - work: eyes look down toward the work, the head tilts, and the upright ear twitches.
  - alert: ears perked and bobbing, brows up, eyes wide.
  - happy: smiling ∩ eyes and a bob.
  - sad: ears down, worried brows, smaller eyes, and a downturned muzzle.
  - sleep: closed eyes, relaxed ears, and "z z".

## Translation and the answer line (v0.18.108)

- **Nothing until it is set up:** without an engine in Settings ▸ Translation the chat has no translate control at all.
- **Reading:** one muted icon beside Copy, only under a finished reply (and in an Inbox bubble's footer). The translation takes the text's place; the icon turns accent and "Show Original" stands after the time. No "Translated" label. An opened thought has the same as a small text action; a closed one stays one line.
- **Sending:** the bubble keeps the user's words, with "Sent in English" under it. While a message is translated it stays in the locked field, under a line with Cancel and Send Original. One that fails isn't sent.
- **A composer's footer, narrow (itself under 680 pt):** the language and Hand Over are glyphs alone; under 600 pt the mode too. What is on the left gives way; the context meter and Send never move.
- **A quote** leads to its message, which is tinted once: in the Inbox the bubble, or the text's column; in a chat the column.
- **Files under a reply:** one closed line with its counts; opened, a row a file.

## Swarms (v0.18.109)

- **What it is:** several agents on one task, talking on one board. It stands beside Shepherd, not under it: the bot
  runs the user's work across projects; a swarm is one task's team, started by the user, seen on its own board.
- **Starting:** `/swarm <task>` in any coding agent's chat (first in the slash list), New Swarm… (the + menu, File, ⌘K),
  or the swarm button on the start screen. That agent coordinates; the task is the user's bubble, "Started a swarm" over it.
- **Sidebar:** workers sit under their coordinator on tree lines, by their name in the swarm. The coordinator's row
  stands where the swarm does (a question or a blocked worker: Needs You; anyone at work: Working). Its chevron, ← and →
  fold it. It is folded until opened (a swarm has 12 workers or more), and what the user opened is kept across
  launches (`openSwarms`). Folded, its row has in amber "2/8" for how
  many need the user; the selected worker and the first two that need the user show under it.
- **Strip:** one 38 pt card over the composer of every member's chat: dots that take turns while someone works, the title,
  "1 working · 2 waiting", "profiler needs you" (orange, opens that chat), "waiting for your reply" (orange, with the question under it, "1 of 2" when more wait, Reply and Dismiss), a ring of tasks done.
  A press opens the pane. Finished, it can be closed, and goes by itself after an hour.
- **Pane** (380 pt, one side pane at a time): **Board** (sender, chevron, whom it names, the time; names in the accent open
  that chat; a post over 700 characters or 14 lines folds; "New" after what was read; the field answers the question shown, else
  goes to the coordinator; a name no one has is refused, and the text stays; "profiler gets it when its turn ends" under
  a post of the user's that waits), **Members** (state, model, tasks, last words), **Graph** (below).
- **Graph** (`features/SwarmGraph.tsx`, `lib/swarmgraph.ts`; its shape learned from Alma's): the coordinator in the middle,
  the workers on a ring clockwise from the top, the user over them once they are in it. A disc has what its member runs on, at its
  edge how it stands, a green tick once all its tasks are done; dashed, it hasn't started. A name goes where the fewest lines run;
  one without room shows when its member is pointed at. A line is wider for more posts and stronger for newer ones (faint 24 posts
  later), so an old talk doesn't hide the one going on; lines to and from the user are blue. Pointed at, or with the focus, a member's
  own lines are blue and the others step back. A new post travels its line as a dot. **Replay** (the clock at the top right) runs the
  board again, four posts a second and about a minute at most, with each post's words under it. With Reduce Motion nothing travels.
  17 workers or more stand on two rings, and the graph scrolls.
- **In a chat** the board's posts and a worker's brief are a card, never the user's bubble: ↑, the ruler, Go Back and Copy
  leave them out.
- **Quiet:** a turn the board began isn't news. The user is told when a member asks (`@you`), when one is blocked, when all
  went quiet with the task unfinished, when the coordinator's CLI ended, and when it is finished. A member whose command or
  helper runs on in the background isn't quiet: the strip counts it ("1 in the background"), the coordinator is told
  after 15 min and then each hour. Told four times with nothing new, the user sees it too, with the command: it may be a server
  no list knows. A known server or watcher (`neverEnds`, by its command) doesn't count at all.
- **The user's words always arrive:** `done` is refused over a post of theirs no one was given; a post wakes a stopped
  coordinator and continues a paused swarm; an answer written in the coordinator's chat takes the open questions along.
- **An answer goes to the question it was begun for**, never to the next one: closed meanwhile, it is refused and the text
  stays. In little room the strip gives up, in order: the counts and Coordinator, "name in", "waiting for your reply" beside
  "profiler needs you", then the ring; under 340 pt the question's buttons go under it.
- **On another machine** (v0.18.110) a swarm runs whole on that machine, started from an agent or a workspace there: the
  same strip, pane and rows. Its machine away, it stays as it last was: "Offline" on the strip, "buildbox offline since
  14:02" in the pane, no orange on them, no Reply or Dismiss, the pane's buttons dimmed, hollow dots on the graph; back, the
  board is read again, and what was there stays in view meanwhile. (The sidebar keeps its rule for any remote agent: one
  that needed the user stays under Needs You, dimmed.) What was pressed and takes over 250 ms is dimmed, and the strip and
  pane say "Pausing…". Where the core there is too old, `/swarm` isn't listed, and typed it says to update it; with New
  Swarm… on, the start screen's button is dimmed and says so, and nothing starts. No swarm spans two machines.
- **iPhone:** no board; a question stands on the coordinator ("Needs you") and over its field.
- **The team is the coordinator's to design** (v0.18.113). No roles to set up: one list can't fit every task, and what it says
  pulls each swarm its way. The coordinator reads the task, decides who does what, how many, and how hard each one thinks
  (`ade swarm add --effort`). Settings ▸ Swarms holds two things, by machine: the most workers a swarm has at a time
  (12; 4 to 48; `swarmWorkers`, sent to each machine with the upkeep rules, so it holds for swarms under way; lowered, none
  is stopped), and the models workers may run on besides their coordinator's. Never what for: nobody can say that for tasks to come. None by default; a swarm keeps those it began with. What
  the user says in the task comes first. New Swarm… starts its coordinator as the start screen's row says.

## Links, files and the way back (v0.18.132)

- **What becomes a link**: also a file named by its end alone (`Files.tsx`), when one file of the project ends so, or from the top
  of its repository; and an address alone in code (`localhost:5173`). Worked out from the list held: no disk is asked. A bare word
  without an extension, and a name two files share, stay text.
- **One rule for every link** (`features/links.ts`): replies, reports, thinking, the Work and bot pages, Markdown files. Its right
  click has Open and Copy Link or Path. nsh shows an app's own items everywhere in a text, not over links alone, so there are no more.
- **The viewer** (`features/FileView.tsx`; the pane and the sheet): code in its colours, the line a link named marked and in the
  middle; one whose lines over 1,000 characters come to more than 50,000 has no colours (they
  would hold the window up, or take gigabytes). A picture whole, never enlarged past
  its size, on a mid grey where dark and light lines both show. A PDF in a web view; an SVG there too, as a picture on a white card.
  From any machine: fetched when opened, 25 MB at most, the latest asked for first, kept as a copy named by when it was written, so a
  plot drawn again isn't the old one. The copies have a folder and a limit of their own (`remote/shown`). A chat's thumbnail opens there too.
- **The open agent stays in Working when its turn ends**, until another is opened or it needs you: its row doesn't leave from under
  the reader. Its own mark says it is done. Left, it holds still for a double-click's length, then moves.
- **⌘K opens on Recent**: the five agents seen last, not the open one, so ⌘K ↩ goes back. Back and Forward are in the Agent menu,
  without keys (the user's choice) until given some. From a map or Settings, Back goes to the chat under it first.
- **A project chosen** takes the chat to an agent there that needs you, else the one last open there; else it stays, since opening
  one marks it read. Shepherd's own chat, a map, the start screen and a new session stay too. A new session with words not sent yet is
  never dropped by the app: it is listed. When the core clears it away (unused for a day), the words go to New Agent.

## Naming a thread in a message (v0.18.133)

- In any of Shepherd's chats, `#` or `@` lists its other threads, anywhere in the message; the one picked is written in it (`#app`,
  `#main`, `#"Release notes"`). Shepherd asks that thread, or passes it work, as the message wants. Only at the start of a message in
  the main chat is it where the message goes, shown as a chip.
- A list over the field stays while the pointer is on it: a press on a row takes the focus from the field first.

## Your other Macs (v0.18.133; docs/remote.md)

- A Mac hosts the Daemon a Linux machine runs, over the core that is there already (`core/src/remote/mac-host.ts`), so the other Mac
  meets a machine like any other. The switch, the link and the Macs let in are one group in Settings ▸ Machines, off until turned on.
- Its place is under the machines this Mac uses: those are the other way round. A token the relay refuses is asked for again there.
- Only ids exactly as given out are taken from another Mac, so none has a second spelling. A session of Shepherd's is no session there.
- **What stays**: Shepherd's threads (also by id, archive and search), paired machines, upkeep settings. Ids of either are "no such agent".
- **Whose worker**: `hub:<device>` as dispatcher is another Mac's Shepherd. Where a Shepherd runs (`hasShepherd`) it isn't followed.
- A chat open on both is closed when both let go; a message given back goes to the Mac that asked for it.

## The side panes
- One pane beside the chat at a time: Changes, Files, Swarm, Browser. Each has its own toolbar button, ⌘K entry
  and width; opening one puts the other away. Their words are English, as the CLIs' are.

## The browser (v0.18.111)
- For looking at what an agent made, not a browser to live in: an address field, back, forward, reload, open outside. No tabs,
  bookmarks or history.
- **The same here and there.** The start page lists the web servers of the agent's machine, the project's first. A remote
  page's address is shown as the machine has it (`buildbox · localhost:3000`), never the local port that carries it.
- A `localhost` link in a chat opens here, since it means the agent's machine. Other links open in the user's browser.
- Each agent has its own web view, and comes back to its own page as it was left: the last three stay, out of sight, for twenty minutes
  (`BrowserLayer`, over the room the agent's view leaves; moved aside at full size: WebKit draws a page no more once its view was hidden, and one laid out at no width loses its place). Aside,
  its animations stand still and its timers run at most once a second, as in a browser's hidden tab (REST and WAKE in `pagescripts.ts`;
  a frame's timers go on, and one of another site can't be reached), and it keeps its width while the pane's edge is dragged. A page that can't be reached
  gives up its web view, and with it its history and, on another machine, its sign-in. A machine that comes back opens its page
  again, never the pane.
- **From the page to the message**, never by itself: Pick an Element (its selector, text, HTML and components), and Add Page Errors, with a
  button in the bar only when something broke. Both are files on the message that say first that they are the page's words, not instructions. What is typed in a field, and what a hidden one holds, is never told;
  addresses go without their query.
- A link that asks for a new window opens here. Phone Width shows the page 390 pt wide.
- A page that can't be reached says what is wrong and what to do (start the server, update the core), in the pane.

## Architecture (v0.18.113; docs/architecture.md)

- **Loading:** the page shows the diagram as it was last seen at once (`~/.ade/arch` on the Mac, for a project on any machine,
  also one that is away), with "Reading…", when it was read, and no marks, and takes what the core finds when it comes. When the project can't be
  read, or its machine is away, that date stays. Only the project's own map is kept, not an agent's worktree's. What the core read of the
  files is kept on their own machine, so a restart reads only what changed. Each file is still looked at (its time and size): on
  a network's disk that is the wait, so 16 go at once (`UV_THREADPOOL_SIZE`), beside git.
- It belongs to the **workspace**, not to an agent: a row in the sidebar between Shepherd and the workspaces (naming which one), a chip's menu, ⌘K
  and the View menu. It is a page over the chat, never a pane beside it, and no button on an agent opens it. A press on an agent
  goes back. It needs no agent.
- It has its **own project switcher**, the name in its header, and remembers the last one. It never follows the sidebar's filter or
  the chat, and never changes them: most people keep the sidebar on All.
- It is a **drawing**. Areas are regions, blocks are tiles in them, arrows run from what uses to what is used, so users stand above
  what they use. Words are for the column beside it (under it below 780 pt).
- At most 24 ties are drawn block to block, and only while each area's blocks stand in one line. Otherwise arrows join areas, and
  one that a way through other areas says already is left out. A block chosen draws its own ties, always; with none chosen, the
  one pointed at does. The pointer never takes the drawing from a block that is chosen.
- **One grid.** All tiles stand in the same columns, whatever their area, so the gaps between them run straight down the drawing and
  lines pass rows without turning. Each row is a band of the full width; an area with fewer blocks keeps the room. A name too
  long for its tile takes a second line (the whole row's tiles grow with it).
- **A block of a large map has two lines at most**, however many ties: one out of it (bright) that branches to all it uses, one into it
  (grey) that gathers all that use it, each in a lane of its own (`star`). Once it is chosen the areas' arrows go; while the pointer only
  passes they stay, faint. The side column shows each line's tone beside "Uses" and "Used by". No line runs on a band's edge.
  Arrows run straight, through the space between blocks: never behind a block that isn't their end, or through a title, since a
  line that comes out from under a block reads as that block's. Those of one block share a trunk; others run side by side. With nothing chosen, ties inside an area of
  several lines aren't drawn. A lit tile is outlined and says "Uses it" or "Used by it". Dimming takes a tile's words, not
  its ground.
- Tiles keep their places while ties change; only a block that comes, goes or changes area moves them.
- The code is the truth: ties, files and marks are read from the code and git; only names, purposes and decisions come from the
  map. It never asks an agent to read the map.
- The marks are those named at the top (uncommitted, an agent's last turn, a worktree's branch); while others are read, none show.
- Colour says one thing: the accent marks what changed (a chosen block is filled grey). Amber is only for what must be fixed in the map.
- All its words are in the Chinese dictionary, what the core finds wrong in the map too (each problem carries its wording and values,
  `say`); `core/test/words.test.ts` fails on one that isn't. Names and descriptions show as the map has them.
- Work is asked of an agent **you pick** (a new one, or one already here). **Change…** writes into a message field and sends nothing.

## Starting an agent

- **A new coding agent always begins on its start screen**, where the CLI, model, mode and first message are
  seen before anything runs: from New Agent, New Workspace (Continue), New Agent in This Worktree, and the
  architecture page's Create, Update, Convert and Tidy with New Agent (the request is written in the field, to
  look over and send). Work on the architecture and in a worktree starts in that very folder: the New
  Worktree choice isn't offered. A terminal opens at once. An agent that is there already is asked directly.
- **Back** (and Escape) returns to the agent or map it was opened from. A request ADE wrote there says so ("Nothing runs until you
  do") and goes with its place: left as it was, it is dropped with another place or on the way back, and the draft it set aside
  returns. One the user changed is kept.

## Whose answer it is (v0.18.122)

- An answer belongs to the question it quotes, else to the one right above, else, when it names an option, to the only one open.
  A command and a question back settle nothing. "Answer in Your Own Words" quotes the question, so it always finds its card.
- Closed at once when sent; open again if it can't be sent or is taken out of the queue. Choose Again takes a queued answer back; one
  already read is followed by "Option B … (instead of Option A)".
- The strip over the field names only questions that are out of sight. Outside the thread its amber dot stays for a question with
  options whatever news follows, for seven days (`lastAsk` in the core).
- Pressing an option clears a reply begun to that question. Files wait with the draft that is set aside.

## Jumps (v0.18.122)

- A list glides to a row only over six rows or fewer; further, it is there at once (`glides` in `ui/motion.ts`). After a long
  glide nsh 0.10 leaves words of the rows it passed painted over those it lands on. Every jump in a chat goes by it.

## Antigravity, the fourth CLI

- `agy` stands wherever the others do: New Agent, defaults, worker profiles, swarms, other machines, the iPhone. Its mark is an arch
  lifting off its two feet, in blue (#3b78e7; #78a7ff in dark, as Pi's is #8f8ff2). A machine whose core is older lists no agy and offers none.
- **Modes** (⇧⇥, as Claude Code's): Request review, Plan, Auto, Accept edits. Always proceed is only for its start; the others are
  then dimmed, and the menu says so. **Model and effort** are picked in place and taken mid-turn, for the next turn; agy keeps both as
  its default, and the menus end with "Also used for new sessions." (Claude Code's effort menu too).
- **A plan** it wrote waits on the card the others have, with the plan in it: Approve and start (it leaves Plan mode for Request
  review), or Ask for changes, in words. agy draws no menu for it: the core makes the card and answers with a message. A message from
  the field is a reply to the plan; what was queued before it came waits until it is answered. Cancel puts the card away; the plan
  stays in the chat. An answer is to the one plan it was read for. A model picked meanwhile is taken at once. The iPhone's card shows the plan too.
- **Going back** restores the conversation at once; files stay as they are, as with Pi. **Goals** can be set and cleared, not paused; clearing shows as a quiet
  `/goal clear` row, whatever the model answers.
- "Sign in required" in its first seconds is agy reading its login, not a question: shown only if it stays 4 s.

## Side panes in small places

- In a window too small for the sidebar, the chat (380 pt) and a pane (300 pt), the sidebar gives way while the pane is on screen.
  Shown again by hand, it stays until the panes are closed.
- With under 420 pt for the field's footer, effort is its glyph alone and Hand Over is only in the ⋯ menu.
- A pane keeps the width it was seen at: dragged past its limit, it doesn't grow with the window later.
- The Files pane names the open file on a row of its own; what to do with it is on the next. Text and controls start 12 pt in.

## Liquid Glass

A **Style** (Settings ▸ Appearance: Standard, Liquid Glass) beside the appearance, not a fourth one: glass is light and dark too.
Offered from macOS 26. `ui/glass.ts` has every surface that differs; Standard is as it was.

- **Glass is what floats:** the toolbar's buttons in one capsule, the message field, menus, the palette, dialogs, notes, Jump to Latest.
  The sidebar floats 8 pt off the window's edges, in the system's own sidebar material (it shows the desktop).
- **Solid is what is read:** replies, code, what an agent asks, settings, the New page's field (nothing runs on under it).
- **One layer.** Nothing glass stands in glass; what is chosen or pressed inside is a wash. No glass is tinted: colour means state.
- **The chat runs on under the toolbar** (`BAR`) and is gone behind the title, fading in just below it (`TopFade`'s `under`). Lists keep that much room
  at their start, and a jump lands below it (`viewOffset`). AppKit doesn't draw a blur with a mask, so the fade is the page's colour.
- A dialog's wash is denser than a menu's: the words behind it mustn't be read through it.
