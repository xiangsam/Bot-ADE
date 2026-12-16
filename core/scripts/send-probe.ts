// Probe: run the core, send a message with images to one agent through agents.send, print
// what came back and the agent's chat items after the turn.
// Usage: node scripts/send-probe.ts <agent-id> <text> <image>...
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const [id, text, ...images] = process.argv.slice(2);
const core = spawn(process.execPath, [new URL("../src/main.ts", import.meta.url).pathname], { stdio: ["pipe", "pipe", "inherit"] });
const lines = createInterface({ input: core.stdout });
const waiting = new Map<number, (v: any) => void>();
lines.on("line", (l) => {
  try {
    const m = JSON.parse(l);
    if (m.id && waiting.has(m.id)) waiting.get(m.id)!(m);
  } catch {}
});
let n = 0;
const call = (m: string, p: any) =>
  new Promise<any>((res) => {
    const i = ++n;
    waiting.set(i, res);
    core.stdin.write(JSON.stringify({ id: i, m, p }) + "\n");
  });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

await call("hello", {});
await wait(2500);
const t0 = Date.now();
console.log("send:", JSON.stringify(await call("agents.send", { id, text, images })).slice(0, 200), Date.now() - t0, "ms");
await wait(20000);
const chat = await call("chat.open", { id });
const items = chat.r?.items ?? chat.r;
console.log("users:", JSON.stringify((Array.isArray(items) ? items : []).filter((x: any) => x.kind === "user").slice(-2)));
core.kill();
process.exit(0);
