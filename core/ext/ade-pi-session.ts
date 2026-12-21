// A Pi extension ADE loads into the Pi CLIs it starts (`pi -e <this file>`).
// It reports which session Pi is in, on start and whenever it changes (/new,
// /resume, /fork), to the file named by ADE_SESSION_HOOK, in the same shape as
// Claude Code's SessionStart hook: { session_id, transcript_path, source }.
// Beside it (<hook>.commands.json) it lists Pi's commands for ADE's "/" menu,
// and it adds /ade-rewind <entry id>, which ADE sends for Go back and Edit.
import * as fs from "node:fs";
import * as path from "node:path";

export default function (pi: any) {
  const out = process.env.ADE_SESSION_HOOK;
  if (!out) return;
  let last = "";
  let seq = 0;

  const write = (file: string, data: unknown) => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.${++seq}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data));
      fs.renameSync(tmp, file);
    } catch {}
  };

  const report = (ctx: any, source: string) => {
    let id = "";
    let file = "";
    try {
      id = String(ctx?.sessionManager?.getSessionId?.() ?? "");
      file = String(ctx?.sessionManager?.getSessionFile?.() ?? "");
    } catch {}
    if (!id || id === last) return;
    last = id;
    write(out, { session_id: id, transcript_path: file, source, at: Date.now() });
  };

  // Extension commands, prompts and skills as Pi has loaded them (packages included).
  const commands = () => {
    try {
      const list = (pi.getCommands?.() ?? []) as { name?: unknown; description?: unknown; source?: unknown }[];
      const rows = list
        .filter((c) => typeof c?.name === "string" && !c.name.startsWith("ade-"))
        .map((c) => ({ name: String(c.name), description: typeof c.description === "string" ? c.description : "", source: String(c.source ?? "") }));
      write(`${out.replace(/\.json$/, "")}.commands.json`, rows);
    } catch {}
  };

  // Go back to before one of the user's messages: Pi's /tree on it, without a summary. The
  // message is ADE's to put back in its composer, so Pi's editor is left as it was.
  pi.registerCommand?.("ade-rewind", {
    description: "Used by Shepherd: go back to before a message",
    handler: async (args: string, ctx: any) => {
      const id = String(args ?? "").trim();
      if (!id) return;
      const before = String(ctx?.ui?.getEditorText?.() ?? "");
      const r = await ctx.navigateTree(id, { summarize: false });
      if (!r?.cancelled && !before.trim()) ctx?.ui?.setEditorText?.("");
    },
  });

  // session_start covers startup and switches; the others catch a switch that slipped by.
  pi.on("session_start", (_e: unknown, ctx: any) => {
    report(ctx, "start");
    commands();
  });
  pi.on("agent_start", (_e: unknown, ctx: any) => report(ctx, "turn"));
  pi.on("turn_end", (_e: unknown, ctx: any) => report(ctx, "turn"));
}
