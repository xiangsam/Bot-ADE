// A PDF or an SVG for the app's file viewer: a web view draws those, and one loads addresses, not paths. So
// a small server on this Mac's loopback hands out the files it was given, each under a random key: another
// page or another user of the Mac can't ask for them. Only copies in Shepherd's own cache are given to it.
import { randomBytes } from "node:crypto";
import { createReadStream, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { extname } from "node:path";

const TYPES: Record<string, string> = { pdf: "application/pdf", svg: "image/svg+xml" };
/** Whether a file of this extension is shown by the web view. */
export const throughDoor = (ext: string) => Object.hasOwn(TYPES, ext);
/** The files that can be asked for: the latest few. */
const HELD = 16;

/** An SVG as a picture (which runs no script), in the middle of the viewer's quiet ground on a white card: most are
 * drawn for paper. */
const svgPage = (key: string) => `<!doctype html><meta name="viewport" content="width=device-width"><style>
:root { color-scheme: light dark; background: #f4f4f6 } @media (prefers-color-scheme: dark) { :root { background: #2a2a2c } }
body { margin: 0; box-sizing: border-box; min-height: 100vh; padding: 16px; display: grid; place-items: center }
img { max-width: calc(100vw - 32px); max-height: calc(100vh - 32px); background: #fff; border-radius: 6px; padding: 8px; box-sizing: border-box }
</style><img src="/${key}" alt="">`;

export class FileDoor {
  #files = new Map<string, string>();
  #server: Promise<Server> | null = null;

  /** The address `path` can be loaded from. */
  async url(path: string): Promise<string> {
    const had = [...this.#files].find(([, p]) => p === path)?.[0];
    const key = had ?? randomBytes(18).toString("base64url");
    this.#files.delete(key);
    this.#files.set(key, path);
    for (const k of [...this.#files.keys()].slice(0, -HELD)) this.#files.delete(k);
    this.#server ??= this.#serve();
    const s = await this.#server.catch((e) => {
      this.#server = null;
      throw e;
    });
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}/${key}${/\.svg$/i.test(path) ? "/view" : ""}`;
  }

  stop(): void {
    this.#server?.then((s) => (s.close(), s.closeAllConnections()), () => {});
    this.#server = null;
    this.#files.clear();
  }

  #serve(): Promise<Server> {
    const server = createServer((q, r) => {
      const no = (code: number) => void r.writeHead(code).end();
      // Only by this address: a site whose name was pointed here is turned away.
      if ((q.headers.host ?? "").replace(/:\d+$/, "") !== "127.0.0.1") return no(403);
      if (q.method !== "GET" && q.method !== "HEAD") return no(405);
      const [key, view] = (q.url ?? "").slice(1).split(/[?#]/)[0]!.split("/");
      const path = this.#files.get(key!);
      if (!path || (view !== undefined && view !== "view")) return no(404);
      if (view) {
        r.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'" });
        return void r.end(q.method === "HEAD" ? undefined : svgPage(key!));
      }
      let size: number;
      try {
        size = statSync(path).size;
      } catch {
        return no(404);
      }
      const ext = extname(path).slice(1).toLowerCase();
      r.writeHead(200, {
        "content-type": TYPES[ext] ?? "application/octet-stream",
        "content-length": size,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "cross-origin-resource-policy": "same-origin",
        "referrer-policy": "no-referrer",
        // (An SVG may hold scripts, and ask for things elsewhere.)
        ...(ext === "svg" ? { "content-security-policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:" } : {}),
      });
      if (q.method === "HEAD") return void r.end();
      createReadStream(path).on("error", () => r.destroy()).pipe(r);
    });
    return new Promise((done, fail) => {
      server.once("error", fail);
      server.listen(0, "127.0.0.1", () => {
        server.unref();
        done(server);
      });
    });
  }
}
