// What each effort level and permission mode does, in a line: the pull-downs show it under the name.

const EFFORT: Record<string, string> = {
  off: "Answers without thinking first",
  minimal: "Barely thinks before answering",
  low: "Quick answers with light reasoning",
  medium: "Balanced speed and depth",
  high: "Thinks longer on tricky work",
  xhigh: "Longer reasoning for hard problems",
  max: "Deepest reasoning: slowest, most tokens",
};
/** A reasoning level's line: by its id ("xhigh") or its name ("Extra High"). */
export function effortDetail(idOrLabel: string): string | undefined {
  const k = idOrLabel.toLowerCase().replace(/^thinking /, "").replace(/\s+/g, "");
  return EFFORT[k === "extrahigh" ? "xhigh" : k];
}

const MODE: Record<string, string> = {
  default: "Asks before editing files or running commands",
  "default permissions": "Asks before editing files or running commands",
  plan: "Reads and plans; changes nothing",
  "plan mode": "Reads and plans; changes nothing",
  auto: "Decides for itself what is safe to run",
  "accept edits": "Edits files without asking; asks before commands",
  "bypass permissions": "Never asks: only for a sandbox you trust",
  manual: "Asks before every action",
  "read only": "Reads files; changes nothing",
  "default access": "Codex's own setting from its config",
  "ask for approval": "Asks before anything outside its sandbox",
  "approve for me": "Codex reviews and approves routine requests",
  "full access": "No sandbox and never asks",
};
export const modeDetail = (label: string) => MODE[label.toLowerCase().trim()] ?? effortDetail(label);

/** What the effort pull-down explains at its end. */
export const EFFORT_NOTE = "How long the model reasons before it answers. Higher is slower and uses more tokens.";
