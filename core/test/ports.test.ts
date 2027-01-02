import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer, get } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { answers, isAppProgram, listening, parseLsof, parseProcNet, parsePs, webPorts } from "../src/ports.ts";
import { Pages } from "../src/pages.ts";

const dir = mkdtempSync(join(tmpdir(), "ade-pages-"));
const root = join(dir, "site");
mkdirSync(join(root, "docs"), { recursive: true });
writeFileSync(join(root, "docs/a page.html"), "<h1>hi</h1>");
writeFileSync(join(root, "style.css"), "b{}");
writeFileSync(join(root, ".env"), "SECRET=1");
writeFileSync(join(dir, "outside.html"), "no");
symlinkSync(join(dir, "outside.html"), join(root, "link.html"));
const pages = new Pages();
after(() => (pages.stop(), rmSync(dir, { recursive: true, force: true })));

const ask = (port: number, path: string, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; body: string; headers: any }>((done, fail) =>
    get({ host: "127.0.0.1", port, path, headers: { host: `127.0.0.1:${port}`, ...headers } }, (r) => {
      let body = "";
      r.on("data", (d) => (body += d)).on("end", () => done({ status: r.statusCode!, body, headers: r.headers }));
    }).on("error", fail),
  );

test("a project's page opens by its key alone, then by the cookie; nothing outside the project or hidden is served", async () => {
  const p = await pages.page(root, "docs/a page.html");
  assert.equal((await ask(p.port, "/docs/a%20page.html")).status, 403);
  assert.equal((await ask(p.port, "/__shepherd/wrong/style.css")).status, 403);
  const door = await ask(p.port, p.path);
  assert.equal(door.status, 302);
  assert.equal(door.headers.location, "/docs/a%20page.html");
  const cookie = String(door.headers["set-cookie"][0]).split(";")[0];
  const page = await ask(p.port, "/docs/a%20page.html", { cookie });
  assert.deepEqual([page.status, page.body, page.headers["content-type"]], [200, "<h1>hi</h1>", "text/html; charset=utf-8"]);
  assert.equal((await ask(p.port, "/style.css", { cookie })).body, "b{}");
  for (const x of ["/.env", "/link.html", "/../outside.html", "/%2e%2e/outside.html", "/nope", "/docs/"]) assert.equal((await ask(p.port, x, { cookie })).status, 404, x);
  assert.equal((await ask(p.port, "/style.css", { cookie, host: "evil.example" })).status, 403);
  const part = await ask(p.port, "/style.css", { cookie, range: "bytes=1-1" });
  assert.deepEqual([part.status, part.body, part.headers["content-range"]], [206, "{", "bytes 1-1/3"]);
  assert.equal((await ask(p.port, "/style.css", { cookie, range: "bytes=9-" })).status, 416);
  // The same project again: the same server. Not a page, or not this project's: refused.
  assert.equal((await pages.page(root, "docs/a page.html")).port, p.port);
  for (const x of ["style.css", "link.html", "../outside.html", ".x.html"]) await assert.rejects(pages.page(root, x));
});

test("a page can't read what git ignores, nor a hidden file through a link; an ignored page has its folder", async () => {
  const repo = join(dir, "repo");
  for (const d of ["dist/data", ".git-is-not-here"]) mkdirSync(join(repo, d), { recursive: true });
  const put = (f: string, t: string) => writeFileSync(join(repo, f), t);
  put(".gitignore", "credentials.json\nlocal.js\ndist/\n");
  for (const f of ["index.html", "credentials.json", "local.js", "shown.json", ".env", "dist/index.html", "dist/data/a.json"]) put(f, f);
  symlinkSync(join(repo, ".env"), join(repo, "env.txt"));
  execFileSync("git", ["init", "-q"], { cwd: repo });
  symlinkSync(join(repo, ".git"), join(repo, "g"));
  const p = await pages.page(repo, "index.html");
  assert.match(p.host, /^p[0-9a-f]{12}\.localhost$/);
  const door = await ask(p.port, p.path, { host: `${p.host}:${p.port}` });
  const cookie = String(door.headers["set-cookie"][0]).split(";")[0];
  const get = async (f: string) => (await ask(p.port, `/${f}`, { cookie })).status;
  assert.deepEqual(await Promise.all(["index.html", "shown.json", "local.js", "credentials.json", "env.txt", "g/config", "dist/data/a.json"].map(get)), [200, 200, 200, 404, 404, 404, 404]);
  await pages.page(repo, "dist/index.html");
  assert.deepEqual([await get("dist/data/a.json"), await get("credentials.json")], [200, 404]);
  assert.equal((await ask(p.port, "/index.html", { cookie })).headers["cross-origin-resource-policy"], "same-origin");
  // Another server's name for this machine isn't this project's.
  assert.equal((await ask(p.port, "/index.html", { cookie, host: `localhost:${p.port}` })).status, 403);
});

test("lsof's and /proc's listings are read", () => {
  assert.deepEqual(parseLsof("p10\ncnode\nf3\nn*:3000\nf4\nn[::1]:5173\np11\ncMy\\x20App\nn127.0.0.1:99\n"), [
    { pid: 10, command: "node", names: ["*:3000", "[::1]:5173"] },
    { pid: 11, command: "My App", names: ["127.0.0.1:99"] },
  ]);
  const row = (local: string, st: string, inode: number) => `   0: ${local} 00000000:0000 ${st} 00000000:00000000 00:00000000 00000000  0 0 ${inode} 1`;
  assert.deepEqual(parseProcNet(["head", row("00000000:0BB8", "0A", 1), row("0100007F:1F90", "0A", 2), row("0100007F:1F91", "01", 3), row("0501A8C0:0050", "0A", 4), row("00000000000000000000000001000000:1435", "0A", 5)].join("\n")), [
    { port: 3000, inode: "1" },
    { port: 8080, inode: "2" },
    { port: 5173, inode: "5" },
  ]);
});

test("the agent's project comes first; system services and this core are left out", () => {
  const all = [
    { port: 5000, command: "ControlCenter", cwd: "/", pid: 1 },
    { port: 22, command: "sshd", cwd: "/x", pid: 2 },
    { port: 8080, command: "python", cwd: join(dir), pid: 3 },
    { port: 5173, command: "node", cwd: join(root, "docs"), pid: 4 },
    { port: 3000, command: "node", cwd: root, pid: 5 },
    { port: 5432, command: "com.docker.backend", cwd: "/", pid: 6 },
    { port: 9999, command: "node", cwd: root, pid: 77 },
    { port: 4444 },
  ];
  assert.deepEqual(webPorts(all, root, 77).map((p) => [p.port, !!p.project]), [[3000, true], [5173, true], [8080, false]]);
});

test("what an installed app keeps open for itself isn't offered; Docker's, Python's and the project's own are", () => {
  const ps = parsePs("  10 /Applications/WeChat.app/Contents/MacOS/WeChat\n11 /Applications/AdsPower Global.app/Contents/Frameworks/AdsPower Global Helper.app/Contents/MacOS/AdsPower Global Helper\n\n");
  assert.deepEqual([...ps.keys()], [10, 11]);
  for (const x of [...ps.values(), "/Applications/Alma.app/Contents/Resources/alma-server/go/alma-server"]) assert.equal(isAppProgram(x), true, x);
  for (const x of [
    "",
    "node",
    "/Users/me/.opencode/bin/opencode",
    "/opt/homebrew/Cellar/python@3.13/3.13.1/Frameworks/Python.framework/Versions/3.13/Resources/Python.app/Contents/MacOS/Python",
    "/Applications/Xcode.app/Contents/Developer/Library/Frameworks/Python3.framework/Versions/3.9/Resources/Python.app/Contents/MacOS/Python",
    "/Applications/Xcode.app/Contents/Developer/usr/bin/git",
    "/opt/miniconda3/python.app/Contents/MacOS/python",
    "/Users/me/shop/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron",
    "/Users/me/Library/Developer/Xcode/DerivedData/Shop-abc/Build/Products/Debug/Shop.app/Contents/MacOS/Shop",
  ]) assert.equal(isAppProgram(x), false, x);
  const app = true as const;
  const all = [
    { port: 14013, command: "WeChat", cwd: join(dir, "Data"), pid: 1, app },
    { port: 8080, command: "com.docker.backend", cwd: "/", pid: 2, app },
    { port: 8000, command: "Python", cwd: dir, pid: 3 },
    { port: 3000, command: "Electron", cwd: root, pid: 4, app },
  ];
  assert.deepEqual(webPorts(all, root, 77).map((p) => [p.port, !!p.project]), [[3000, true], [8000, false], [8080, false]]);
});

test("a server of this machine is found and answers", async () => {
  const s = createServer((_q, r) => r.end("x"));
  await new Promise<void>((d) => s.listen(0, "127.0.0.1", d));
  const { port } = s.address() as AddressInfo;
  assert.equal(await answers(port), true);
  assert.ok((await listening(Date.now() + 60_000)).some((l) => l.port === port && l.pid === process.pid));
  await new Promise((d) => s.close(d));
  assert.equal(await answers(port), false);
});
