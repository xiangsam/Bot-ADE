// The `ade` command's way in: a socket only this user can open, at ~/.ade/core.sock. The Mac's core
// takes what the bot may do there (main.ts); a machine's daemon, `ade swarm …` alone (remote/daemon.ts).
import { chmodSync, rmSync, statSync } from "node:fs";
import { connect, createServer } from "node:net";
import { createInterface } from "node:readline";
import { installCli, socketPath } from "./bot.ts";

export interface CliSocket {
  /** false once a newer core has made its own at the same path. */
  mine(): boolean;
  close(): void;
}

/** Installs `ade` and answers it, a line at a time. Resolves once it listens (rejects when it
 * can't be opened; `gone`: whoever asked has left): whether the socket is still this core's, and what closes it again. */
export async function openCliSocket(handle: (line: string, reply: (msg: unknown) => void, gone: () => boolean) => void, log: (s: string) => void): Promise<CliSocket> {
  installCli();
  const sock = socketPath();
  let ino: number | undefined;
  rmSync(sock, { force: true });
  const server = createServer((conn) => {
    const lines = createInterface({ input: conn });
    lines.on("line", (line) => handle(line, (m) => conn.write(JSON.stringify(m) + "\n"), () => conn.destroyed));
    conn.on("error", () => {});
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(sock, () => {
      try {
        chmodSync(sock, 0o600);
        ino = statSync(sock).ino;
        resolve();
      } catch (e) {
        reject(e);
      }
    });
  });
  server.on("error", (e) => log(`cli socket: ${e.message}`));
  server.unref();
  const mine = () => {
    try {
      return statSync(sock).ino === ino;
    } catch (e: any) {
      // (Any other failure, a busy disk or too many open files, says nothing of whose it is.)
      return e?.code !== "ENOENT";
    }
  };
  // (Closing the server would remove whatever is at the path, so it is left to the process's end.)
  return { mine, close: () => void (mine() && rmSync(sock, { force: true })) };
}

/** Whether a core answers at this ADE_HOME's socket already. */
export function cliSocketLive(): Promise<boolean> {
  return new Promise((resolve) => {
    const c = connect(socketPath());
    const done = (live: boolean) => {
      c.destroy();
      resolve(live);
    };
    c.once("connect", () => done(true));
    c.once("error", () => done(false));
    c.setTimeout(2_000, () => done(false));
  });
}
