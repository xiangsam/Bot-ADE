# ADE design system

ADE should feel like a native Mac app: quiet chrome, content first, and system materials for the sidebar and floating surfaces. Blue is the only accent; colour otherwise means state.

## Tokens (theme.json)

- **Surfaces:** `background` (content), `sidebar` (vibrant `sidebar` material behind it), `popover` (dialogs, palette, toasts), `card`, `well`, `field`, `code`, `terminal`.
- **Text:** `foreground`, `muted-foreground` (secondary), `faint` (tertiary/placeholder).
- **Lines:** `border` (control edges), `line` (hairline separators), `sidebar-border`.
- **Interaction:** `hover`, `pressed`, `selection`, `ring`, `primary` (#007aff / #0a84ff).
- **State:** `success` (done), `warning` (needs you), `info` (working), `destructive` (error), plus a `-tint` for each.
- **Radii:** 6 for controls, 8 for fields, 10 for cards and rows, 14 for dialogs, and full for bubbles and pills.
- **Type:** SF Pro. 13 is the body size in chrome, 14/21 in chat prose, 11–12 for metadata, 15 semibold for titles, and SF Mono 12 for code and tool detail.

Colours come only from tokens, never from literal hex in components. Icons are canvas line icons (`ui/Icon.tsx`), 1.5 pt stroke, tinted by token. There are no emoji or text glyphs as icons.

## Layout

- The window is 1280×820 by default with a hidden title bar 52 pt tall. The traffic lights sit over the sidebar.
- **Sidebar (280 pt):** compose button, search, then sections in this order: Needs You → Working → Review → Recent → Ended. A connection footer sits at the bottom.
- **Agent view:** a 52 pt toolbar (mark, title, provider · path, state pill, Chat/Terminal segmented control, ⋯), then the body.
- **Chat column:** max 760 pt, centred. User messages are right-aligned blue bubbles. Assistant messages are left-aligned markdown with the provider mark. Tools, thinking, commands and system notes are compact rows that expand.
- **Composer:** a 12 pt-radius field pinned to the bottom with a single send/stop control. When the CLI is blocked, a prompt card takes its place above it.

## Motion inventory

Durations are `instant 120`, `fast 180`, `base 240`, `slow 340` and `slower 480`. The easing is `settle` [0.22, 1, 0.36, 1]. Every animation is skipped when Reduce Motion is on.

| Where | What | Duration |
|---|---|---|
| Empty state | fade + rise 8 pt | slower |
| Sidebar row (new agent) | fade + rise 6 pt | base |
| Status dot (working) | breathing opacity 1 → .45 loop | 1.6 s |
| Spinner (tool running) | rotating arc | 0.9 s/turn |
| Chat row (new item only) | fade + rise 6 pt | base |
| Chat ⇄ Terminal | cross-fade of body | fast |
| Segmented control | sliding thumb | base |
| Send ⇄ Stop | glyph scale/opacity swap | fast |
| Prompt card | fade + rise 10 pt | slow |
| Buttons | press scale .97 | instant |
| Dialog / palette | system fade | system |
| Toast | fade + rise 12 pt, auto-dismiss 4 s | slow |

## Interaction

- **⌘N** new agent, **⌘K** palette, **⌘J** chat ⇄ terminal, **⌘.** interrupt, **⌥⌘↑/↓** previous/next agent, **⌘L** focus the composer.
- When a prompt card is showing, **1–9** answer it while focus is outside a text field.
- Switching to the terminal never interrupts the CLI. Both views show the same herdr-core terminal.
- Destructive actions (Archive) confirm through a system alert.

## Accessibility

Every icon-only control has an `accessibilityLabel`. State is conveyed by text (the state pill and section names) and never by colour alone. Focus rings use `ring`. Reduce Motion is honoured.
