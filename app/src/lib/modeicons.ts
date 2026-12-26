// An icon for each start or running mode, by its id or its label (as the composer, New Agent and
// a running CLI's screen name them). Claude Code's permission modes and Codex's access levels go
// from "asks first" to "asks nothing", as Antigravity's modes do; Pi's modes are thinking levels.
import type { IconName } from "../ui/Icon";

const BY_NAME: Record<string, IconName> = {
  // Claude Code
  manual: "shield",
  default: "shield",
  "default permissions": "shield",
  plan: "pause",
  "plan mode": "pause",
  acceptedits: "pencil",
  "accept edits": "pencil",
  auto: "shield-check",
  bypasspermissions: "bolt",
  "bypass permissions": "bolt",
  // Codex
  "read-only": "eye",
  "read only": "eye",
  "on-request": "shield",
  "ask for approval": "shield",
  "default access": "shield",
  "approve-for-me": "shield-check",
  "approve for me": "shield-check",
  "full-access": "bolt",
  "full access": "bolt",
  // Antigravity
  "request review": "shield",
  "accept-edits": "pencil",
  "always-proceed": "bolt",
  "always proceed": "bolt",
};

export function modeIcon(provider: string, mode: string | undefined): IconName {
  // Pi's mode is how hard it thinks: the effort's bars.
  if (provider === "pi") return "bars";
  return BY_NAME[(mode ?? "").trim().toLowerCase()] ?? "shield";
}

