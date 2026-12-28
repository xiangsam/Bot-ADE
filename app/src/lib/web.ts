// The browser pane's pages, one per agent: what it was asked to show, where the core found it
// (`web.open`: a machine's localhost comes through a port of this Mac), and what the web view says
// of it. The address shown is always the machine's own, whatever port it comes through here.
import { batch, signal, untracked } from "nsh";
import { errorText, isRemote, agentById, ownerOf, showSide } from "../store";
import { core } from "./core";
import { withError, type PageError } from "./pagescripts";

/** What to show: an address, or one of the project's own .html files. */
export type WebTarget = { url: string } | { path: string };
export interface WebPort { port: number; command?: string; folder?: string; project?: boolean }
export interface WebPage {
  target: WebTarget;
  /** opening: asked of the core. waiting: nothing answers there yet. shown: the web view has it. */
  state: "opening" | "waiting" | "shown" | "failed";
  /** What the web view loads, while there is one; `n` counts the asks, so the same address again loads again. */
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
  /** The last page that came through whole in it, and how it was asked for. */
  on?: Pick<WebPage, "at" | "src" | "target" | "ports">;
  title?: string;
  loading?: boolean;
  /** Stopped by the user: the web view may still be on the page before. */
  stopped?: boolean;
  back?: boolean;
  forward?: boolean;
  /** What went wrong in it since it loaded, as the page tells. */
  errors?: readonly PageError[];
  /** Its web view was let go of: asked for again when it is next seen. */
  parked?: boolean;
  /** Asked for again where its web view already is: reloaded, which keeps its place on the page. */
  again?: boolean;
}
interface Opened { heldBy?: string; url: string; listening: boolean; ports?: Record<string, number>; taken?: number[] }

const pages = signal<Record<string, WebPage | undefined>>({});
export const webPage = (id: string) => pages()[id];
const put = (id: string, p: Partial<WebPage>) => pages.update((m) => (m[id] ? { ...m, [id]: { ...m[id]!, ...p } } : m));
/** Tests: a page as if it were shown. */
export const setPageFixture = (id: string, p: WebPage | undefined) => pages.update((m) => ({ ...m, [id]: p }));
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
  // (The page before is still on show: this is the one asked for.)
  if (p.state === "opening" && "path" in p.target) return p.target.path;
  const u = parse(p.state === "opening" && "url" in p.target ? p.target.url : p.at ?? p.src ?? ("url" in p.target ? p.target.url : undefined));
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
  if (p.state === "opening" && "url" in p.target) return p.target.url;
  const u = parse(p.at ?? p.src);
  if (!u) return "url" in p.target ? p.target.url : "";
  const real = isLocal(u.hostname) ? p.ports?.[u.port] : undefined;
  if (real) u.port = String(real);
  return u.href;
}

const asks: Record<string, number> = {};
/** The ask still unanswered, by agent. */
const asking: Record<string, number> = {};
/** Every port of this Mac an agent's pages came through, and the machine's it was: Back may go to one closed since. */
const known: Record<string, Record<string, number>> = {};
/** Messages of a page since it loaded. */
const said: Record<string, number> = {};
const SAID = 200;
/** Show `target` in the agent's browser pane, opened if it isn't (`show`: not when nobody asked just now). */
export function openPage(id: string, target: WebTarget, show = true): Promise<void> {
  batch(() => {
    if (show) showSide("browser");
    // Its web view stays, on the page it has, until there is another: its history and sign-ins go with it.
    pages.update((m) => {
      const was = m[id];
      // (One still loading isn't there yet: a reload would be of the page before it.)
      return { ...m, [id]: { target, state: "opening", n: was?.n ?? 0, src: was?.src, at: was?.loading || was?.stopped ? undefined : was?.at, on: was?.on } };
    });
  });
  return ask(id);
}
const NO_VIEW = { src: undefined, at: undefined, on: undefined, parked: undefined, again: undefined };
/** The core's address for `target` is the page at `at`. (A project's page has its key in the address at first.) */
function sameSpot(url: string, at: string | undefined, target: WebTarget): boolean {
  const a = parse(url), b = parse(at);
  if (!a || !b || a.origin !== b.origin) return false;
  const path = (u: URL) => u.pathname.replace(/^\/__shepherd\/[^/]*/, "");
  return "path" in target ? path(a) === path(b) : a.href === b.href;
}
async function ask(id: string): Promise<void> {
  const page = untracked(pages)[id];
  if (!page) return;
  const my = (asks[id] = (asks[id] ?? 0) + 1);
  asking[id] = my;
  try {
    const r = await core.call<Opened>("web.open", { id, ...page.target });
    if (asks[id] !== my) return;
    known[id] = { ...known[id], ...r.ports };
    // (No page, no web view: what it had must not be named, nor loaded again from a port that may be anyone's.)
    if (!r.listening) return put(id, { state: "waiting", ...NO_VIEW, ports: r.ports, heldBy: r.heldBy, error: undefined });
    said[id] = 0;
    const again = sameSpot(r.url, page.at, page.target);
    put(id, { state: "shown", ...NO_VIEW, on: page.on, again, at: again ? page.at : undefined, src: r.url, n: page.n + 1, error: undefined, ports: r.ports, taken: r.taken, loading: true });
  } catch (e) {
    if (asks[id] !== my) return;
    // (Its machine went away meanwhile: it opens again when that is back.)
    if ((e as { kind?: string })?.kind === "machine_offline") return put(id, { state: "opening", ...NO_VIEW, parked: true });
    put(id, { state: "failed", ...NO_VIEW, error: errorText(e, id) });
  } finally {
    if (asking[id] === my) delete asking[id];
  }
}
/** Nothing answered: asked again, quietly. Not while an answer is still to come: a slow machine's would never count. */
export const retryPage = (id: string) => (asking[id] !== undefined && asking[id] === asks[id] ? Promise.resolve() : ask(id));
/** Where the page is now, to be asked for again: it may have gone on from what was opened. */
function where(p: WebPage): WebTarget {
  if (p.state === "opening") return p.target;
  if (!("path" in p.target)) return { url: machineUrl(p) || p.target.url };
  const path = shownAddress(p).split(/[?#]/)[0]!;
  return /\.html?$/i.test(path) ? { path } : p.target;
}
/** From the page's own address again: after its server, its machine or this app came back. */
export function reopenPage(id: string): Promise<void> {
  const p = untracked(pages)[id];
  if (!p) return Promise.resolve();
  return openPage(id, where(p), false);
}
/** Its web view is gone, or must go (its machine is away, a page that never stops loading): where it was is kept. */
export function parkPage(id: string) {
  const p = untracked(pages)[id];
  if (!p || (p.state !== "shown" && p.state !== "opening")) return;
  // (What the core was asked meanwhile no longer counts.)
  asks[id] = (asks[id] ?? 0) + 1;
  put(id, { target: where(p), state: "opening", ...NO_VIEW, parked: true, loading: false });
}

/** What the web view says of the page it shows. */
export function noteNavigation(id: string, e: { url: string; title: string; loading: boolean; canGoBack: boolean; canGoForward: boolean }) {
  const p = untracked(pages)[id];
  if (!p || p.state !== "shown" || !/^https?:/i.test(e.url)) return;
  if (e.loading && !p.loading) {
    said[id] = 0;
    put(id, { errors: undefined, stopped: undefined });
  }
  const u = parse(e.url);
  // A link to another port of that machine: this Mac's port of that number would be another thing.
  if (u && isRemote(agentById(ownerOf(id))) && isLocal(u.hostname) && p.ports && !(u.port in p.ports)) {
    const real = known[id]?.[u.port];
    if (real) u.port = String(real);
    return void openPage(id, { url: real ? u.href : e.url }, false);
  }
  // (No load between: the page changed its own address.)
  const on = !e.loading && !p.loading && p.on ? { ...p.on, at: e.url } : p.on;
  put(id, { at: e.url, on, title: e.title, loading: e.loading, back: e.canGoBack, forward: e.canGoForward });
}
/** Stop was pressed (WebKit tells of it only as a load that failed). */
export const noteStopped = (id: string) => put(id, { loading: false, stopped: true });
/** What the page says of itself (its errors). */
export function noteMessage(id: string, data: string) {
  const p = untracked(pages)[id];
  if (p?.state !== "shown" || (said[id] = (said[id] ?? 0) + 1) > SAID) return;
  const errors = withError(p.errors ?? [], data);
  if (errors !== p.errors && errors.length) put(id, { errors });
}
/** A page came through whole. */
export function noteLoaded(id: string) {
  const p = untracked(pages)[id];
  if (p?.state === "shown") put(id, { drops: 0, on: { at: p.at, src: p.src, target: p.target, ports: p.ports } });
}
export function noteError(id: string, message: string, code?: string) {
  const p = untracked(pages)[id];
  if (p?.state !== "shown") return;
  // Not the page's end: a load given up for another one or with Stop, and an address no page can have (another app's).
  // (The words around a code are in the Mac's language.)
  if (/NSURLErrorDomain\D*-999\b/.test(message)) return;
  if (code === "ERR_ACCESS_DENIED") return put(id, { loading: false });
  // A download, or an answer with nothing in it: the page before it is still there.
  if (/Frame load interrupted|WebKitErrorDomain\D*102\b/i.test(message))
    return put(id, p.on ? { ...p.on, loading: false } : { state: "failed", ...NO_VIEW, error: "It is a file to download, or has nothing to show. Open in Default Browser can save it.", loading: false });
  // Its server went away (a dev server starting again): waited for, as one not up yet. Not for ever:
  // one that takes every connection and drops it says so.
  const local = "path" in p.target || isLoopback(p.at ?? p.target.url);
  if (local && (p.drops ?? 0) < 3 && !/^ERR_/.test(code ?? "")) return put(id, { target: where(p), state: "waiting", ...NO_VIEW, loading: false, drops: (p.drops ?? 0) + 1 });
  put(id, { target: where(p), state: "failed", ...NO_VIEW, error: message, loading: false });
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

// ---- pages kept while out of sight ------------------------------------------------------------------
/** So many web views stay when another agent or another pane is on show, the last seen, and for so long. */
const KEPT = 3;
const KEPT_MS = 20 * 60_000;
const keptSig = signal<{ id: string; at: number }[]>([]);
export const keptBrowsers = () => keptSig().map((x) => x.id);
/** `on`: the agent whose browser is on show, or null. One without a page isn't kept. */
export function keepBrowsers(on: string | null, now = Date.now()) {
  const was = untracked(keptSig);
  const rest = was
    // (`at`: when it was last seen; the one that was on show until now, now.)
    .map((x, i) => (i === 0 && x.at === Infinity ? { ...x, at: now } : x))
    .filter((x) => x.id !== on && now - x.at < KEPT_MS && !!untracked(pages)[x.id]?.src && !!untracked(() => agentById(x.id)))
    .slice(0, KEPT);
  const next = on ? [{ id: on, at: Infinity }, ...rest] : rest;
  if (JSON.stringify(next) !== JSON.stringify(was)) keptSig.set(next);
}
const narrowSig = signal<Record<string, boolean>>({});
/** Shown as wide as a phone. */
export const isNarrow = (id: string) => !!narrowSig()[id];
export const setNarrow = (id: string, on: boolean) => narrowSig.update((m) => ({ ...m, [id]: on }));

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
