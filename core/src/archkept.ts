// What the architecture page needn't wait for, kept in ~/.ade/arch: each project's diagram as it was last seen
// (on the Mac, whatever machine the project is on), and what its files were last read to import (on its own machine).
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { adeHome } from "./state.ts";

const dir = () => join(adeHome(), "arch");
const name = (kind: string, key: string) => join(dir(), `${kind}-${createHash("sha256").update(key).digest("base64url").slice(0, 22)}.json`);
/** Kept of each kind, the latest used. */
const MOST = 30;
export const VIEW_MAX = 4 * 1024 * 1024;

async function read(path: string, key: string): Promise<any> {
  try {
    const o = JSON.parse(await readFile(path, "utf8"));
    return o?.v === 1 && o.key === key ? o.is : undefined;
  } catch {
    return undefined;
  }
}
let writes = 0;
async function write(kind: string, key: string, text: string): Promise<void> {
  const to = name(kind, key);
  const own = `${to}.${process.pid}.${++writes}`;
  try {
    await mkdir(dir(), { recursive: true });
    await writeFile(own, text, { mode: 0o600 });
    await rename(own, to);
    const all = (await readdir(dir())).filter((f) => f.startsWith(`${kind}-`));
    if (all.length <= MOST) return;
    const at = await Promise.all(all.map(async (f) => ({ f, ms: await stat(join(dir(), f)).then((s) => s.mtimeMs, () => 0) })));
    for (const { f } of at.sort((a, b) => b.ms - a.ms).slice(MOST)) await rm(join(dir(), f), { force: true });
  } catch {
    // (A full disk, or a CLI's sandbox: it is only read again next time.)
    await rm(own, { force: true }).catch(() => {});
  }
}

/** The page as it was last shown for a workspace. What some work touched, and what is wrong, isn't kept: it would
 * be another day's. */
export async function keepView(ws: string, view: any): Promise<void> {
  if (!ws || view?.state !== "map" || !Array.isArray(view.blocks)) return void (ws && (await rm(name("view", ws), { force: true }).catch(() => {})));
  const text = JSON.stringify({ v: 1, key: ws, is: { ...view, readMs: Date.now(), hash: "", problems: [], touched: [], outside: [], removed: [] } });
  if (text.length <= VIEW_MAX) await write("view", ws, text);
}
/** With when it was read (`readMs`). One that isn't whole is as none. */
export const lastView = async (ws: string): Promise<any> => {
  const v = await read(name("view", ws), ws);
  const list = (l: unknown, ok: (x: any) => boolean) => Array.isArray(l) && l.every((x) => !!x && typeof x === "object" && ok(x));
  const whole = v?.state === "map" && list(v.areas, (a) => typeof a.name === "string") && list(v.blocks, (b) => [b.id, b.name, b.area, b.purpose].every((x) => typeof x === "string") && list(b.links, (l) => typeof l.id === "string") && list(b.uses, (l) => typeof l.id === "string") && Array.isArray(b.paths) && Array.isArray(b.decisions));
  return whole ? v : null;
};

/** What was read of a project's files, by its folder; `reader`: the version of what read them. */
export const keepScan = (root: string, files: Iterable<[string, unknown]>, reader = 1) => write("scan", root, JSON.stringify({ v: 1, key: root, is: { reader, files: [...files] } }));
export const lastScan = async <T>(root: string, reader = 1): Promise<Map<string, T> | undefined> => {
  const is = await read(name("scan", root), root);
  return is?.reader === reader && Array.isArray(is.files) ? new Map(is.files.filter((x: unknown) => Array.isArray(x) && typeof x[0] === "string")) : undefined;
};
