// Drive ade-core over stdio for manual integration checks.
// usage: node scripts/drive.ts <provider> <cwd> <prompt> [seconds]
//   AGENT=<ade-id>   send <prompt> to an existing agent instead of creating one ("-": just watch)
//   PICK=<regex>     answer a blocking menu by option label, like the prompt card does
//   KEEP=1           keep the agent (default: archive it at the end)
import { spawn } from "node:child_process";
const [provider, cwd, prompt, secs = "40"] = process.argv.slice(2);
const core = spawn("node", [new URL("../core/src/main.ts", import.meta.url).pathname], { stdio: ["pipe", "pipe", "inherit"] });
let buf = ""; let n = 1; const pending = new Map<number, (v: any) => void>();
let agentId = process.env.AGENT ?? ""; let lastState = ""; let lastPrompt = "";
core.stdout.on("data", (d) => {
  buf += d; let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    const m = JSON.parse(line);
    if (m.id && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); continue; }
    if (m.ev === "agents") for (const a of m.d.agents) if (a.id === agentId && (a.state !== lastState || JSON.stringify(a.prompt ?? null) !== lastPrompt)) {
      lastState = a.state; lastPrompt = JSON.stringify(a.prompt ?? null); console.log("STATE", a.state, a.title, a.prompt ? JSON.stringify(a.prompt) : "");
      const pick = process.env.PICK && a.prompt?.options?.find((o: any) => new RegExp(process.env.PICK!, "i").test(o.label));
      if (pick) { console.log("PICK", pick.label); call("agents.keys", { id: agentId, keys: pick.keys, option: pick.label }); }
    }
    if (m.ev === "chat.reset" && m.d?.id === agentId) console.log("RESET");
    if (m.ev === "chat.items") for (const it of m.d.items) console.log("ITEM", it.kind, (it.text ?? it.title ?? "").slice(0, 100), it.status ?? "");
  }
});
const call = (m: string, p: any = {}) => new Promise<any>((res) => { const id = n++; pending.set(id, res); core.stdin.write(JSON.stringify({ id, m, p }) + "\n"); });
await new Promise((r) => setTimeout(r, 1500));
if (agentId) {
  const o = await call("chat.open", { id: agentId });
  if (o.e) { console.log("ERR", o.e); process.exit(1); }
  console.log("OPENED", o.r.agent.state, o.r.items.length, "items");
  // prompt "-": only watch (e.g. while typing in the terminal with hc send).
  const s = prompt === "-" ? {} : await call("agents.send", { id: agentId, text: prompt });
  if ((s as any).e) { console.log("ERR", (s as any).e); process.exit(1); }
} else {
  const c = await call("agents.create", { provider, cwd, prompt });
  if (c.e) { console.log("ERR", c.e); process.exit(1); }
  agentId = c.r.id; console.log("CREATED", c.r.terminal, c.r.state);
  await call("chat.open", { id: agentId });
}
await new Promise((r) => setTimeout(r, Number(secs) * 1000));
const fin = await call("chat.open", { id: agentId });
console.log("FINAL", fin.r.agent.state, fin.r.agent.title, fin.r.items.length, "items");
if (process.env.KEEP !== "1") await call("agents.archive", { id: agentId });
core.stdin.end();
