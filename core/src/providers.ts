// Harness definitions: how to start/resume each CLI and where its transcript lives.
import { ClaudeProjector, claudeTranscriptPath } from "./claude.ts";
import { CodexProjector, codexRolloutPath, discoverCodexRollout } from "./codex.ts";
import { PiProjector, piSessionPath } from "./pi.ts";
import type { ProjectionUpdate } from "./chat.ts";

export type ProviderId = "claude" | "codex" | "pi" | "shell";

export interface Projector {
  push(line: string): ProjectionUpdate;
  title?: string;
  turnState?: string;
  sessionId?: string;
}

export interface ProviderDef {
  id: ProviderId;
  label: string;
  /** Does the CLI report OSC 7501 status itself? */
  reportsStatus: boolean;
  /** Does the CLI accept a session id we choose up front? */
  presetSession: boolean;
  startArgv(sessionId: string | undefined): string[];
  resumeArgv(sessionId: string): string[];
  transcriptPath(cwd: string, sessionId: string | undefined, sinceMs: number, claimed: Set<string>): string | undefined;
  projector(): Projector | undefined;
}

export const PROVIDERS: Record<ProviderId, ProviderDef> = {
  claude: {
    id: "claude",
    label: "Claude Code",
    reportsStatus: true,
    presetSession: true,
    startArgv: (sid) => ["claude", "--session-id", sid!],
    resumeArgv: (sid) => ["claude", "--resume", sid],
    transcriptPath: (cwd, sid) => (sid ? claudeTranscriptPath(cwd, sid) : undefined),
    projector: () => new ClaudeProjector(),
  },
  codex: {
    id: "codex",
    label: "Codex",
    reportsStatus: false,
    presetSession: false,
    startArgv: () => ["codex"],
    resumeArgv: (sid) => ["codex", "resume", sid],
    transcriptPath: (cwd, sid, since, claimed) => (sid ? codexRolloutPath(sid) : discoverCodexRollout(cwd, since, claimed)),
    projector: () => new CodexProjector(),
  },
  pi: {
    id: "pi",
    label: "Pi",
    reportsStatus: true,
    presetSession: true,
    startArgv: (sid) => ["pi", "--session-id", sid!],
    resumeArgv: (sid) => ["pi", "--session", sid],
    transcriptPath: (cwd, sid) => (sid ? piSessionPath(cwd, sid) : undefined),
    projector: () => new PiProjector(),
  },
  shell: {
    id: "shell",
    label: "Terminal",
    reportsStatus: false,
    presetSession: false,
    startArgv: () => [],
    resumeArgv: () => [],
    transcriptPath: () => undefined,
    projector: () => undefined,
  },
};

export function isProvider(p: unknown): p is ProviderId {
  return typeof p === "string" && p in PROVIDERS;
}
