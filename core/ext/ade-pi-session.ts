// A Pi extension ADE loads into the Pi CLIs it starts (`pi -e <this file>`).
// It reports which session Pi is in, on start and whenever it changes (/new,
// /resume, /fork), to the file named by ADE_SESSION_HOOK, in the same shape as
// Claude Code's SessionStart hook: { session_id, transcript_path, source }.
import * as fs from "node:fs";
import * as path from "node:path";

export default function (pi: any) {
  const out = process.env.ADE_SESSION_HOOK;
  if (!out) return;
  let last = "";
  let seq = 0;

  const report = (ctx: any, source: string) => {
    let id = "";
    let file = "";
    try {
      id = String(ctx?.sessionManager?.getSessionId?.() ?? "");
      file = String(ctx?.sessionManager?.getSessionFile?.() ?? "");
    } catch {}
    if (!id || id === last) return;
    last = id;
    try {
      fs.mkdirSync(path.dirname(out), { recursive: true });
      const tmp = `${out}.${process.pid}.${++seq}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ session_id: id, transcript_path: file, source, at: Date.now() }));
      fs.renameSync(tmp, out);
    } catch {}
  };

  // session_start covers startup and switches; the others catch a switch that slipped by.
  pi.on("session_start", (_e: unknown, ctx: any) => report(ctx, "start"));
  pi.on("agent_start", (_e: unknown, ctx: any) => report(ctx, "turn"));
  pi.on("turn_end", (_e: unknown, ctx: any) => report(ctx, "turn"));
}
