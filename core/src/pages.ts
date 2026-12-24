// A project's own .html files in the browser pane: a small read-only server on this machine's
// loopback, one per project folder, on a port of its own so a page's /absolute links work. The
// address handed out holds a random key, which becomes a cookie: another page or another user of
// the machine can't read the project through it. Each folder has a name of its own, too
// (`p1f0….localhost`): a cookie goes to every port of its host, so on plain `localhost` any other
// server opened in the same view would be handed the key. (A Mac that doesn't know such names gets
// 127.0.0.1 instead, where the servers opened as 127.0.0.1 share it.)
// What a page may read is what git would show: no dotfile, and of what git ignores (credentials,
// databases) only scripts, styles, pictures and fonts, or the folder of an ignored page that was
// itself opened (dist/index.html).
import { randomBytes, timingSafeEqual } from "node:crypto";
import { execFile } from "node:child_process";
import { createReadStream, realpathSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, posix, relative, sep } from "node:path";
import { projectPath } from "./projectfiles.ts";

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8",
  json: "application/json", map: "application/json", txt: "text/plain; charset=utf-8", md: "text/plain; charset=utf-8", csv: "text/csv; charset=utf-8", xml: "text/xml; charset=utf-8",
  svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", ico: "image/x-icon",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", wasm: "application/wasm", pdf: "application/pdf",
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", ogg: "audio/ogg",
};
const MAX_SERVERS = 8;
const DOOR = "/__shepherd/";

/** Harmless to a page however git sees it: built scripts and styles, pictures, fonts, sound. */
const ASSET = /\.(css|m?js|wasm|map|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|mp4|webm|mov|mp3|wav|m4a|ogg)$/i;

interface Site { host: string; /** Ignored folders (or a page alone) that were opened. */ open: Set<string>; seen: Map<string, { at: number; ignored: boolean }>; root: string; key: string; cookie: string; server: Server; port: number; used: number }

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export class Pages {
  #sites = new Map<string, Promise<Site>>();

  /** Where `path` of the project at `root` opens: the port here, and the path to ask for. */
  async page(root: string, path: string): Promise<{ port: number; path: string; host: string }> {
    const file = /\.html?$/i.test(path) && !hidden(path) ? inside(root, path) : null;
    if (!file) throw Object.assign(new Error("That isn't one of this project's web pages."), { kind: "not_found" });
    let p = this.#sites.get(root);
    if (!p) {
      p = this.#serve(root);
      this.#sites.set(root, p);
      p.catch(() => this.#sites.delete(root));
      await this.#trim();
    }
    const s = await p;
    s.used = Date.now();
    if (await ignored(s, file.rel)) s.open.add(posix.dirname(file.rel) === "." ? file.rel : `${posix.dirname(file.rel)}/`);
    return { port: s.port, host: s.host, path: `${DOOR}${s.key}/${path.split("/").map(encodeURIComponent).join("/")}` };
  }

  stop(): void {
    for (const p of this.#sites.values()) p.then((s) => (s.server.close(), s.server.closeAllConnections()), () => {});
    this.#sites.clear();
  }

  async #trim(): Promise<void> {
    if (this.#sites.size <= MAX_SERVERS) return;
    const all = (await Promise.allSettled(this.#sites.values())).flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    for (const s of all.sort((a, b) => a.used - b.used).slice(0, all.length - MAX_SERVERS)) {
      this.#sites.delete(s.root);
      s.server.close();
      s.server.closeAllConnections();
    }
  }

  #serve(root: string): Promise<Site> {
    const key = randomBytes(18).toString("base64url");
    const site = { root, key, host: `p${randomBytes(6).toString("hex")}.localhost`, open: new Set<string>(), seen: new Map(), cookie: `shepherd_${randomBytes(4).toString("hex")}`, port: 0, used: Date.now() } as Site;
    site.server = createServer((q, r) => {
      this.#answer(site, q, r).catch(() => (r.headersSent ? r.destroy() : say(r, 500, "This page couldn't be read.")));
    });
    return new Promise((done, fail) => {
      site.server.once("error", fail);
      site.server.listen(0, "127.0.0.1", () => {
        site.port = (site.server.address() as AddressInfo).port;
        site.server.unref();
        done(site);
      });
    });
  }

  async #answer(s: Site, q: IncomingMessage, r: ServerResponse): Promise<void> {
    s.used = Date.now();
    // Only by this machine's own name: a site whose name was pointed here is turned away.
    const host = (q.headers.host ?? "").toLowerCase().replace(/:\d+$/, "");
    if (host !== s.host && host !== "127.0.0.1") return say(r, 403, "Not here.");
    if (q.method !== "GET" && q.method !== "HEAD") return say(r, 405, "Read-only.");
    const raw = (q.url ?? "/").split(/[?#]/)[0];
    if (raw.startsWith(DOOR)) {
      const [key, ...rest] = raw.slice(DOOR.length).split("/");
      if (!same(key, s.key)) return say(r, 403, "This link is no longer valid. Open the page again from Shepherd.");
      r.writeHead(302, { location: `/${rest.join("/")}`, "set-cookie": `${s.cookie}=${s.key}; Path=/; HttpOnly; SameSite=Strict`, "cache-control": "no-store", "referrer-policy": "no-referrer" });
      return void r.end();
    }
    const has = (q.headers.cookie ?? "").split(/;\s*/).some((c) => c.startsWith(`${s.cookie}=`) && same(c.slice(s.cookie.length + 1), s.key));
    if (!has) return say(r, 403, "Open this page from Shepherd.");
    let path: string;
    try {
      path = decodeURIComponent(raw).replace(/^\/+/, "");
    } catch {
      return say(r, 400, "Bad address.");
    }
    if (path === "" || path.endsWith("/")) path += "index.html";
    const at = path.includes("\0") || hidden(path) ? null : inside(s.root, path);
    if (!at) return say(r, 404, "There's no such file in this project.");
    if (!ASSET.test(at.rel) && ![...s.open].some((d) => (d.endsWith("/") ? at.rel.startsWith(d) : at.rel === d)) && (await ignored(s, at.rel))) return say(r, 404, "Git ignores this file, so pages can't read it.");
    const { file } = at;
    const size = statSync(file).size;
    const head: Record<string, string | number> = {
      "content-type": TYPES[extname(file).slice(1).toLowerCase()] ?? "application/octet-stream",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      // (Another port of this machine counts as the same site, so its pages send the cookie: they get nothing.)
      "cross-origin-resource-policy": "same-origin",
      "content-security-policy": "frame-ancestors 'self'",
      "referrer-policy": "same-origin",
      "accept-ranges": "bytes",
    };
    let from = 0;
    let to = size - 1;
    // (WebKit plays no video without ranges.)
    const range = /^bytes=(\d*)-(\d*)$/.exec(q.headers.range ?? "");
    if (range && (range[1] || range[2])) {
      if (range[1]) (from = Number(range[1])), range[2] && (to = Math.min(to, Number(range[2])));
      else from = Math.max(0, size - Number(range[2]));
      if (from > to) return void r.writeHead(416, { "content-range": `bytes */${size}` }).end();
      head["content-range"] = `bytes ${from}-${to}/${size}`;
    }
    r.writeHead(range && head["content-range"] ? 206 : 200, { ...head, "content-length": size ? to - from + 1 : 0 });
    if (q.method === "HEAD" || !size) return void r.end();
    createReadStream(file, { start: from, end: to }).on("error", () => r.destroy()).pipe(r);
  }
}

/** A dotfile, or anything in a dot folder (.env, .git): never served. */
const hidden = (path: string) => path.split(/[\\/]/).some((x) => x.startsWith("."));

/** The file a path leads to, by its real place in the project: a link shows as what it leads to. */
function inside(root: string, path: string): { file: string; rel: string } | null {
  const file = projectPath(root, path);
  if (!file) return null;
  const rel = relative(realpathSync(root), file).split(sep).join("/");
  return hidden(rel) ? null : { file, rel };
}
/** Whether git ignores it (never outside a repository). Asked once in a while per file. */
async function ignored(s: Site, rel: string): Promise<boolean> {
  const had = s.seen.get(rel);
  if (had && Date.now() - had.at < 10_000) return had.ignored;
  const is = await new Promise<boolean>((done) => execFile("git", ["-C", join(s.root, posix.dirname(rel)), "check-ignore", "-q", "--", `./${posix.basename(rel)}`], { timeout: 5_000 }, (e: any) => done(!e || (e.code !== 1 && e.code !== 128))));
  if (s.seen.size > 2_000) s.seen.clear();
  s.seen.set(rel, { at: Date.now(), ignored: is });
  return is;
}

function say(r: ServerResponse, status: number, text: string): void {
  r.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }).end(text);
}
