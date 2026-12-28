// The commands whose shortcuts the user can change (Settings ▸ Shortcuts): their defaults, and
// the key each has now. Menus, the palette, tooltips and the Shortcuts sheet all ask keyOf(), so
// a change shows everywhere at once. Keys only a context gives (Send, ↑ to recall, 1–9 to answer)
// aren't here: they stay as they are.
import { cleanup, effect, keymap, signal } from "nsh";
import type { KeyBindingOptions } from "nsh";
import { setSetting, settings } from "../store";

export interface Command {
  id: string;
  label: string;
  group: "General" | "Agent" | "Chat";
  key: string;
}

// Few keys by default (the user's choice): new agent, the palette, Settings, Find. ⌘1–⌘9 go to
// the sidebar's agents (fixed, below). The rest have none until given one in Settings ▸ Shortcuts; menus and ⌘K still have them.
export const COMMANDS: readonly Command[] = [
  { id: "newAgent", label: "New agent", group: "General", key: "mod+n" },
  { id: "newScratch", label: "New scratch agent", group: "General", key: "" },
  { id: "palette", label: "Command palette", group: "General", key: "mod+k" },
  { id: "settings", label: "Settings", group: "General", key: "mod+," },
  { id: "archived", label: "Archived sessions", group: "General", key: "" },
  { id: "usage", label: "Usage", group: "General", key: "" },
  { id: "sidebar", label: "Show or hide the sidebar", group: "General", key: "" },
  { id: "arch", label: "Show or hide the architecture", group: "General", key: "" },
  { id: "shortcuts", label: "Keyboard shortcuts", group: "General", key: "" },
  { id: "back", label: "Back to the last agent", group: "Agent", key: "" },
  { id: "forward", label: "Forward", group: "Agent", key: "" },
  { id: "prevAgent", label: "Previous agent", group: "Agent", key: "" },
  { id: "nextAgent", label: "Next agent", group: "Agent", key: "" },
  { id: "focusComposer", label: "Go to the message field", group: "Agent", key: "" },
  { id: "pin", label: "Pin or unpin", group: "Agent", key: "" },
  { id: "interrupt", label: "Interrupt", group: "Agent", key: "" },
  { id: "cycleMode", label: "Next mode (all but Codex)", group: "Agent", key: "" },
  { id: "reveal", label: "Reveal in Finder", group: "Agent", key: "" },
  { id: "openEditor", label: "Open in editor", group: "Agent", key: "" },
  { id: "archive", label: "Archive", group: "Agent", key: "" },
  { id: "changes", label: "Show or hide changes", group: "Agent", key: "" },
  { id: "browser", label: "Show or hide the browser", group: "Agent", key: "" },
  { id: "work", label: "Show or hide Shepherd's work", group: "Agent", key: "" },
  { id: "chat", label: "Chat", group: "Chat", key: "" },
  { id: "terminal", label: "Terminal", group: "Chat", key: "" },
  { id: "switchView", label: "Switch view", group: "Chat", key: "" },
  { id: "find", label: "Find in chat", group: "Chat", key: "mod+f" },
  { id: "findNext", label: "Next match", group: "Chat", key: "" },
  { id: "findPrev", label: "Previous match", group: "Chat", key: "" },
];
export type CommandId = (typeof COMMANDS)[number]["id"];
const byId = new Map(COMMANDS.map((c) => [c.id, c]));

const MODS = ["ctrl", "alt", "shift", "mod"] as const;
/** One spelling for a keystroke ("shift+mod+A" and "mod+shift+a" are one), for comparing. */
export function normalizeKey(k: string): string {
  const parts = k.toLowerCase().split("+").filter(Boolean);
  const key = parts.filter((p) => !(MODS as readonly string[]).includes(p) && p !== "cmd").join("+");
  const mods = MODS.filter((m) => parts.includes(m) || (m === "mod" && parts.includes("cmd")));
  return [...mods, key].join("+");
}

/** While a shortcut is being recorded, no shortcut runs: the keys pressed are the new one. */
export const recordingKey = signal(false);

/** The key a command has now: the user's ("" for none), else its default. */
export function keyOf(id: CommandId | string): string {
  const own = settings().keys?.[id];
  return own ?? byId.get(id)?.key ?? "";
}
/** For a menu item or a binding: nothing while recording or when unset. */
export const shortcutOf = (id: CommandId | string): string | undefined => (recordingKey() ? undefined : keyOf(id) || undefined);
/** How a command's key reads ("⇧⌘A"), or "" when it has none. */
export const keyLabel = (id: CommandId | string) => (keyOf(id) ? keymap.label(keyOf(id)) : "");

/** Set a command's key ("" for none); its default again when `key` is undefined. */
export function setKey(id: string, key: string | undefined) {
  const keys = { ...(settings().keys ?? {}) };
  const def = byId.get(id)?.key;
  if (key === undefined || normalizeKey(key) === normalizeKey(def ?? "")) delete keys[id];
  else keys[id] = key;
  setSetting("keys", Object.keys(keys).length ? keys : undefined);
}
export const resetKeys = () => setSetting("keys", undefined);

/** Keys a command can't take: macOS's own, the Edit menu's, and the fixed ones ADE binds where
 * they apply (a recorded one would take them over, or never run). What has each, for the refusal. */
const TAKEN: Record<string, string> = {
  ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`mod+${i + 1}`, `Go to agent ${i + 1}`])),
  "mod+q": "Quit", "mod+h": "Hide", "alt+mod+h": "Hide Others", "mod+m": "Minimize", "mod+w": "Close Window",
  "mod+tab": "App switcher", "mod+space": "Spotlight", "mod+`": "Window switching", "ctrl+mod+f": "Full Screen",
  "mod+c": "Copy", "mod+v": "Paste", "mod+x": "Cut", "mod+a": "Select All", "mod+z": "Undo", "shift+mod+z": "Redo",
  "mod+enter": "Send or Save", "alt+enter": "Start (empty window)",
  "ctrl+mod+up": "Previous message", "ctrl+mod+down": "Next message", "mod+down": "Jump to latest", "mod+up": "Jump to top",
};
/** What already has `key` outside the registry ("Copy"), or null. */
export function takenBy(key: string): string | null {
  return TAKEN[normalizeKey(key)] ?? null;
}

/** The other commands that have the same key as `id`. */
export function conflictsOf(id: string): Command[] {
  const k = keyOf(id);
  if (!k) return [];
  const n = normalizeKey(k);
  return COMMANDS.filter((c) => c.id !== id && keyOf(c.id) && normalizeKey(keyOf(c.id)) === n);
}

const NAMED: Record<string, string> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Backspace: "backspace",
  Delete: "delete",
  Enter: "enter",
  Tab: "tab",
  " ": "space",
  Home: "home",
  End: "end",
  PageUp: "pageup",
  PageDown: "pagedown",
};
/** A pressed key as a shortcut ("mod+shift+k"), or null when it can't be one: a modifier alone,
 * or a plain key without ⌘, ⌃ or ⌥ (it would type text). F-keys may stand alone. */
export function keystrokeOf(e: { key: string; code?: string; modifiers: { control: boolean; alt: boolean; shift: boolean; platform: boolean } }): string | null {
  if (["Shift", "Control", "Alt", "Meta", "CapsLock", "Unidentified", "Escape"].includes(e.key)) return null;
  // ⌥ and ⇧ change the character a key types (⌥N is "˜", ⇧/ is "?"): the physical key names it.
  const PUNCT: Record<string, string> = { Slash: "/", Comma: ",", Period: ".", Semicolon: ";", Quote: "'", BracketLeft: "[", BracketRight: "]", Minus: "-", Equal: "=", Backquote: "`", Backslash: "\\" };
  const fromCode = e.code && /^(Key[A-Z]|Digit[0-9])$/.test(e.code) ? e.code.slice(-1).toLowerCase() : e.code ? PUNCT[e.code] ?? null : null;
  const key = /^F([1-9]|1[0-9])$/.test(e.key) ? e.key.toLowerCase() : NAMED[e.key] ?? fromCode ?? e.key.toLowerCase();
  const m = e.modifiers;
  if (!m.platform && !m.control && !m.alt && !/^f\d+$/.test(key)) return null;
  return normalizeKey([m.control && "ctrl", m.alt && "alt", m.shift && "shift", m.platform && "mod", key].filter(Boolean).join("+"));
}

/** keymap.bind for a command: follows its key as the user changes it, and rests while recording. */
export function bindCommand(id: CommandId | string, handler: () => void, options?: KeyBindingOptions) {
  effect(() => {
    const k = shortcutOf(id);
    if (!k) return;
    const off = keymap.bind(k, handler, options);
    cleanup(off);
  });
}
