// Drive ade-core over stdio for manual integration checks.
// usage: node scripts/drive.ts <provider> <cwd> <prompt> [seconds]
import { spawn } from "node:child_process";
const [provider, cwd, prompt, secs = "40"] = process.argv.slice(2);
const core = spawn("node", [new URL("../core/src/main.ts", import.meta.url).pathname], { stdio: ["pipe", "pipe", "inherit"] });
let buf = ""; let n = 1; const pending = new Map<number, (v: any) => void>();
let agentId = ""; let lastState = "";
core.stdout.on("data", (d) => {
  buf += d; let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    const m = JSON.parse(line);
    if (m.id && pending.has(m.id)) { pending.get(m.id)!(m); pending.delete(m.id); continue; }
    if (m.ev === "agents") for (const a of m.d.agents) if (a.id === agentId && a.state !== lastState) { lastState = a.state; console.log("STATE", a.state, a.title, a.prompt ? JSON.stringify(a.prompt) : ""); }
    if (m.ev === "chat.items") for (const it of m.d.items) console.log("ITEM", it.kind, (it.text ?? it.title ?? "").slice(0, 100), it.status ?? "");
  }
});
const call = (m: string, p: any = {}) => new Promise<any>((res) => { const id = n++; pending.set(id, res); core.stdin.write(JSON.stringify({ id, m, p }) + "\n"); });
await new Promise((r) => setTimeout(r, 1500));
const c = await call("agents.create", { provider, cwd, prompt });
if (c.e) { console.log("ERR", c.e); process.exit(1); }
agentId = c.r.id; console.log("CREATED", c.r.terminal, c.r.state);
await call("chat.open", { id: agentId });
await new Promise((r) => setTimeout(r, Number(secs) * 1000));
const fin = await call("chat.open", { id: agentId });
console.log("FINAL", fin.r.agent.state, fin.r.agent.title, fin.r.items.length, "items");
if (process.env.KEEP !== "1") await call("agents.archive", { id: agentId });
core.stdin.end();
