// The browser pane's pages, one per agent: what it was asked to show, where the core found it
// (`web.open`: a machine's localhost comes through a port of this Mac), and what the web view says
// of it. The address shown is always the machine's own, whatever port it comes through here.
import { batch, signal, untracked } from "nsh";
import { errorText, isRemote, agentById, ownerOf, showSide } from "../store";
import { core } from "./core";

/** What to show: an address, or one of the project's own .html files. */
export type WebTarget = { url: string } | { path: string };
export interface WebPort { port: number; command?: string; folder?: string; project?: boolean }
export interface WebPage {
  target: WebTarget;
  /** opening: asked of the core. waiting: nothing answers there yet. shown: the web view has it. */
  state: "opening" | "waiting" | "shown" | "failed";
  /** What the web view loads; `n` counts the asks, so the same address again loads again. */
  src?: string;
  n: number;
  error?: string;
  /** This Mac's port → the machine's. */
  ports?: Record<string, number>;
  /** The project's other ports that something on this Mac already uses. */
  taken?: number[];
  /** Another machine's page is on this port of this Mac just now. */
  heldBy?: string;
  /** Times its server let go of it since it last loaded. */
  drops?: number;
  /** From the web view: where it is (its own address, not the machine's). */
  at?: string;
  title?: string;
  loading?: boolean;
  back?: boolean;
  forward?: boolean;
}
interface Opened { heldBy?: string; url: string; listening: boolean; ports?: Record<string, number>; taken?: number[] }

const pages = signal<Record<string, WebPage | undefined>>({});
export const webPage = (id: string) => pages()[id];
const put = (id: string, p: Partial<WebPage>) => pages.update((m) => (m[id] ? { ...m, [id]: { ...m[id]!, ...p } } : m));
export const forgetWebPage = (id: string) => untracked(pages)[id] && pages.update((m) => ({ ...m, [id]: undefined }));

/** A host that means the machine itself: the core's own rule (`loopback`, core/src/remote/ids.ts). */
const isLocal = (host: string) => {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return h === "localhost" || h.endsWith(".localhost") || /^127(\.\d{1,3}){3}$/.test(h) || h === "0.0.0.0" || h === "::1" || h === "::" || /^::ffff:(127\.|7f)/.test(h);
};
const parse = (u: string | undefined) => {
  try {
    return u ? new URL(u) : null;
  } catch {
    return null;
  }
};
/** An address of the machine it is written on (localhost, 127/8, ::1). */
export const isLoopback = (url: string) => isLocal(parse(url)?.hostname ?? "");

/** What was typed, as something to open: a port alone, an address with or without its scheme, a
 * page of the project. null when it is none of these. */
export function readAddress(text: string, files: readonly string[] = []): WebTarget | null {
  const s = text.trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return parse(s) ? { url: s } : null;
  const file = s.replace(/^\.?\//, "");
  if (/\.html?$/i.test(file) && files.includes(file)) return { path: file };
  const port = /^:?(\d{2,5})(\/\S*)?$/.exec(s);
  if (port) return Number(port[1]) <= 65535 ? { url: `http://localhost:${port[1]}${port[2] ?? ""}` } : null;
  if (/\s/.test(s) || /^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return null;
  const host = s.split(/[/?#]/)[0]!.replace(/:\d+$/, "");
  if (isLocal(host) || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return parse(`http://${s}`) ? { url: `http://${s}` } : null;
  return host.includes(".") && parse(`https://${s}`) ? { url: `https://${s}` } : null;
}

/** The address as the machine knows it: its own port, and a project's page by its path. */
export function shownAddress(p: WebPage | undefined): string {
  if (!p) return "";
  const u = parse(p.at ?? p.src ?? ("url" in p.target ? p.target.url : undefined));
  if (!u) return "path" in p.target ? p.target.path : p.target.url;
  if ("path" in p.target && u.origin === parse(p.src)?.origin) {
    const path = u.pathname.replace(/^\/__shepherd\/[^/]*/, "").replace(/^\//, "");
    try {
      return decodeURIComponent(path) || p.target.path;
    } catch {
      return path;
    }
  }
  const real = isLocal(u.hostname) ? p.ports?.[u.port] : undefined;
  if (real) u.port = String(real);
  // "http://" says nothing on a local page; "https://" of a site, neither: only what is unusual stays.
  return u.href.replace(isLocal(u.hostname) ? /^http:\/\// : /^https:\/\//, "").replace(/^([^/?#]+)\/$/, "$1");
}
/** The same, whole: to copy, or to ask the core for again. */
export function machineUrl(p: WebPage): string {
  const u = parse(p.at ?? p.src);
  if (!u) return "url" in p.target ? p.target.url : "";
  const real = isLocal(u.hostname) ? p.ports?.[u.port] : undefined;
  if (real) u.port = String(real);
  return u.href;
}

const asks: Record<string, number> = {};
/** Show `target` in the agent's browser pane (opened if it isn't). */
export function openPage(id: string, target: WebTarget): Promise<void> {
  batch(() => {
    showSide("browser");
    pages.update((m) => ({ ...m, [id]: { target, state: "opening", n: m[id]?.n ?? 0 } }));
  });
  return ask(id);
}
async function ask(id: string): Promise<void> {
  const page = untracked(pages)[id];
  if (!page) return;
  const my = (asks[id] = (asks[id] ?? 0) + 1);
  try {
    const r = await core.call<Opened>("web.open", { id, ...page.target });
    if (asks[id] !== my) return;
    if (!r.listening) return put(id, { state: "waiting", ports: r.ports, heldBy: r.heldBy, error: undefined });
    put(id, { state: "shown", src: r.url, n: page.n + 1, at: undefined, error: undefined, ports: r.ports, taken: r.taken, loading: true });
  } catch (e) {
    if (asks[id] === my) put(id, { state: "failed", error: errorText(e, id) });
  }
}
/** Nothing answered: asked again, quietly. */
export const retryPage = (id: string) => ask(id);
/** Where the page is now, to be asked for again: it may have gone on from what was opened. */
function where(p: WebPage): WebTarget {
  if (!("path" in p.target)) return { url: machineUrl(p) || p.target.url };
  const path = shownAddress(p).split(/[?#]/)[0]!;
  return /\.html?$/i.test(path) ? { path } : p.target;
}
/** From the page's own address again: after its server, its machine or this app came back. */
export function reopenPage(id: string): Promise<void> {
  const p = untracked(pages)[id];
  if (!p) return Promise.resolve();
  return openPage(id, where(p));
}

/** What the web view says of the page it shows. */
export function noteNavigation(id: string, e: { url: string; title: string; loading: boolean; canGoBack: boolean; canGoForward: boolean }) {
  const p = untracked(pages)[id];
  if (!p || p.state !== "shown" || !/^https?:/i.test(e.url)) return;
  const u = parse(e.url);
  // A link to another port of that machine: this Mac's port of that number would be another thing.
  if (u && isRemote(agentById(ownerOf(id))) && isLocal(u.hostname) && p.ports && !(u.port in p.ports)) return void openPage(id, { url: e.url });
  put(id, { at: e.url, title: e.title, loading: e.loading, back: e.canGoBack, forward: e.canGoForward });
}
/** A page came through whole. */
export const noteLoaded = (id: string) => untracked(pages)[id]?.drops && put(id, { drops: 0 });
export function noteError(id: string, message: string, code?: string) {
  const p = untracked(pages)[id];
  if (p?.state !== "shown") return;
  // Its server went away (a dev server starting again): waited for, as one not up yet. Not for ever:
  // one that takes every connection and drops it says so.
  const local = "path" in p.target || isLoopback(p.at ?? p.target.url);
  if (local && (p.drops ?? 0) < 3 && !/^ERR_/.test(code ?? "")) return put(id, { target: where(p), state: "waiting", loading: false, drops: (p.drops ?? 0) + 1 });
  put(id, { state: "failed", error: message, loading: false });
}
/** While the pane shows a machine's page, its ports here stay open. */
export const holdPage = (id: string) => {
  const p = untracked(pages)[id];
  if (p?.state !== "shown" || !p.ports) return;
  core.call<Opened>("web.open", { id, url: machineUrl(p) }).then(
    // (Its port here was closed meanwhile and is another now: the old one may be anyone's.)
    (r) => r.listening && untracked(pages)[id]?.at === p.at && parse(r.url)?.port !== parse(p.at ?? p.src)?.port && void reopenPage(id),
    () => {},
  );
};
/** An address the default browser can open now. */
export async function browserUrl(id: string): Promise<string | undefined> {
  const p = untracked(pages)[id];
  if (!p) return undefined;
  const ask = "path" in p.target ? { path: p.target.path } : { url: machineUrl(p) };
  return (await core.call<Opened>("web.open", { id, ...ask })).url;
}

const portsSig = signal<Record<string, { list?: WebPort[]; error?: string } | undefined>>({});
export const webPorts = (id: string) => portsSig()[id];
export async function refreshPorts(id: string) {
  try {
    const r = await core.call<WebPort[]>("web.ports", { id });
    const list = (Array.isArray(r) ? r : []).filter((p) => Number.isInteger(p?.port));
    portsSig.update((m) => (JSON.stringify(m[id]?.list) === JSON.stringify(list) && !m[id]?.error ? m : { ...m, [id]: { list } }));
  } catch (e) {
    portsSig.update((m) => ({ ...m, [id]: { ...m[id], error: errorText(e, id) } }));
  }
}
