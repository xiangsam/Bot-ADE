// `ade-core serve …`: the headless daemon and its setup commands (see remote/cli.ts).
import { adeHome } from "./state.ts";
import { runServe } from "./remote/cli.ts";
import { CORE_VERSION_TEXT } from "./version.ts";

// `serve status | head`: a reader that has gone is the end of the output, not a crash.
for (const s of [process.stdout, process.stderr]) s.on("error", (e: NodeJS.ErrnoException) => (e.code === "EPIPE" ? process.exit(0) : undefined));

const args = process.argv.slice(2);
if (args[0] === "serve") args.shift();
if (args[0] === "--version" || args[0] === "version") {
  process.stdout.write(`ade-core ${CORE_VERSION_TEXT}\n`);
  process.exit(0);
}
const code = await runServe(args, {
  home: adeHome(),
  out: (s) => process.stdout.write(s + "\n"),
  err: (s) => process.stderr.write(s + "\n"),
  stdin: async () => {
    let s = "";
    for await (const c of process.stdin) s += c;
    return s;
  },
  isTTY: !!process.stdout.isTTY,
});
// The daemon's manager keeps timers of its own: once it has stopped, nothing is left to wait for.
if (args.length === 0) process.exit(code);
process.exitCode = code;
