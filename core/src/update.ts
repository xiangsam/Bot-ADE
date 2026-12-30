// Shepherd updating itself on a Mac: which release is newest (GitHub's releases/latest), its DMG
// downloaded and checked against the release's SHA256SUMS, the app in it copied out and its
// signature checked; then, once the app quits, a detached script puts it in place of the running
// one and opens it. Linux machines update with `ade-core update` (bin/ade-core-update) instead.
import { spawn, execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The project's releases; ADE_UPDATE_RELEASES points elsewhere (tests, a fork). */
export const RELEASES = process.env.ADE_UPDATE_RELEASES ?? "https://github.com/xiangsam/Bot-ADE/releases";

export type UpdateStatus = "idle" | "checking" | "current" | "available" | "downloading" | "ready" | "error";
export interface UpdateState {
  status: UpdateStatus;
  current: string;
  latest?: string;
  /** 0..1 while downloading. */
  progress?: number;
  error?: string;
  checkedMs?: number;
  /** Looking for a newer one still, while one is known (`available`) or downloaded (`ready`). */
  looking?: true;
  /** False when this core doesn't run inside an installed Shepherd.app (a checkout): it can't update. */
  installable: boolean;
}

/** a > b, by numeric parts ("0.18.10" > "0.18.9"). */
export function newer(a: string, b: string): boolean {
  const pa = a.split(/[.-]/).map((x) => Number(x) || 0);
  const pb = b.split(/[.-]/).map((x) => Number(x) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  }
  return false;
}

/** The newest release's version: GitHub answers releases/latest with a redirect to its tag. */
export async function latestVersion(releases = RELEASES): Promise<string> {
  const r = await fetch(`${releases}/latest`, { redirect: "manual", signal: AbortSignal.timeout(20_000) });
  const to = r.headers.get("location") ?? (r.ok ? r.url : "");
  const m = /\/tag\/v?([0-9][\w.-]*)\/?$/.exec(to);
  if (!m) throw new Error(`Couldn't tell the newest version (${r.status}).`);
  return m[1]!;
}

/** The Shepherd.app this core is inside, or undefined (a checkout). */
export function appBundle(from = fileURLToPath(import.meta.url)): string | undefined {
  const m = /^(.*?\/[^/]+\.app)\/Contents\/Resources\//.exec(from);
  return m?.[1];
}

/** The SHA-256 a SHA256SUMS file gives for `name`. */
export function sumFor(sums: string, name: string): string | undefined {
  for (const line of sums.split("\n")) {
    const m = /^([0-9a-f]{64})\s+\*?(.+)$/.exec(line.trim());
    if (m && m[2] === name) return m[1];
  }
  return undefined;
}

const run = (cmd: string, args: string[], timeout = 120_000) =>
  new Promise<string>((resolve, reject) =>
    execFile(cmd, args, { timeout, maxBuffer: 4 << 20 }, (e, out, err) => (e ? reject(new Error(String(err || e.message).trim().slice(0, 300))) : resolve(String(out)))),
  );

export class Updater {
  state: UpdateState;
  onChange?: (s: UpdateState) => void;
  private dir: string;
  /** The downloaded app, and its version. */
  private staged?: string;
  private stagedVersion?: string;
  private looking?: Promise<UpdateState>;
  private busy?: Promise<unknown>;
  private timer?: NodeJS.Timeout;

  private o: { releases?: string; bundle?: string; cacheDir?: string; autoCheck?: () => boolean };

  constructor(current: string, o: { releases?: string; bundle?: string; cacheDir?: string; autoCheck?: () => boolean } = {}) {
    this.o = { ...o };
    const bundle = "bundle" in o ? o.bundle : appBundle();
    this.o.bundle = bundle;
    this.dir = o.cacheDir ?? join(homedir(), "Library", "Caches", "Shepherd", "updates");
    this.state = { status: "idle", current, installable: !!bundle && current !== "0.0.0" };
  }

  private set(p: Partial<UpdateState>) {
    this.state = { ...this.state, ...p };
    this.onChange?.(this.state);
  }

  /** Look a while after start, then every 6 hours, while Settings allow it. */
  start(firstMs = 15_000, everyMs = 6 * 3600_000) {
    const tick = () => {
      if (this.o.autoCheck?.() !== false && this.state.installable && this.state.status !== "downloading") void this.check().catch(() => {});
    };
    setTimeout(tick, firstMs).unref();
    this.timer = setInterval(tick, everyMs);
    this.timer.unref();
  }

  stop() {
    clearInterval(this.timer);
  }

  /** Which release is newest. One known or downloaded already stays on offer meanwhile, and after when none is newer. */
  async check(): Promise<UpdateState> {
    if (this.busy) await this.busy.catch(() => {});
    return this.look();
  }
  private look(): Promise<UpdateState> {
    return (this.looking ??= this.lookNow().finally(() => (this.looking = undefined)));
  }
  private async lookNow(): Promise<UpdateState> {
    const known = this.state.status === "available" || this.state.status === "ready";
    this.set(known ? { looking: true, error: undefined } : { status: "checking", error: undefined });
    try {
      const latest = await latestVersion(this.o.releases ?? RELEASES);
      const have = this.stagedVersion && !newer(latest, this.stagedVersion) ? this.stagedVersion : undefined;
      this.set({ status: have ? "ready" : newer(latest, this.state.current) ? "available" : "current", latest: have ?? latest, looking: undefined, progress: undefined, checkedMs: Date.now() });
    } catch (e) {
      this.set({ ...(known ? {} : { status: "error" as const }), looking: undefined, error: (e as Error).message, checkedMs: Date.now() });
    }
    return this.state;
  }

  /** Download, check and unpack the newest release; "ready" once it can go in. */
  download(): Promise<UpdateState> {
    if (this.busy) return this.busy.then(() => this.state);
    const job = this.fetchAndStage().finally(() => (this.busy = undefined));
    this.busy = job;
    return job;
  }

  private async fetchAndStage(): Promise<UpdateState> {
    if (!this.state.installable) throw new Error("This Shepherd doesn't run from an installed app, so it can't update itself.");
    // (The newest there is now, not the one found hours ago.)
    await this.look();
    const v = this.state.latest;
    if (this.state.status !== "available" || !v) return this.state;
    const releases = this.o.releases ?? RELEASES;
    const name = `Shepherd-${v}.dmg`;
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const dmg = join(this.dir, name);
    const mount = join(this.dir, `mount-${process.pid}`);
    const stage = join(this.dir, `stage-${v}`);
    try {
      this.set({ status: "downloading", progress: 0, error: undefined });
      const sums = await fetch(`${releases}/download/v${v}/SHA256SUMS`, { signal: AbortSignal.timeout(30_000) });
      const want = sums.ok ? sumFor(await sums.text(), name) : undefined;
      if (!want) throw new Error(`Shepherd ${v}'s release has no checksum for its app; it can't be installed from here.`);
      const r = await fetch(`${releases}/download/v${v}/${name}`, { signal: AbortSignal.timeout(30 * 60_000) });
      if (!r.ok || !r.body) throw new Error(`The download failed (${r.status}).`);
      const total = Number(r.headers.get("content-length")) || 0;
      const hash = createHash("sha256");
      const file = createWriteStream(dmg);
      // A full disk ends the download, rather than leave it waiting for a drain that never comes.
      const failed = new Promise<never>((_, rej) => file.once("error", rej));
      failed.catch(() => {});
      let got = 0;
      let shown = 0;
      for await (const chunk of r.body as any as AsyncIterable<Uint8Array>) {
        hash.update(chunk);
        got += chunk.length;
        if (!file.write(chunk)) await Promise.race([new Promise((res) => file.once("drain", res)), failed]);
        if (total && got / total - shown >= 0.02) {
          shown = got / total;
          this.set({ progress: Math.min(0.99, shown) });
        }
      }
      await Promise.race([new Promise<void>((res, rej) => file.end((e?: Error | null) => (e ? rej(e) : res()))), failed]);
      if (hash.digest("hex") !== want) throw new Error("The download doesn't match its checksum.");
      // The app out of the image, its signature checked, and that it is the version expected.
      rmSync(stage, { recursive: true, force: true });
      mkdirSync(stage, { recursive: true });
      mkdirSync(mount, { recursive: true });
      await run("hdiutil", ["attach", "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mount, dmg]);
      try {
        await run("ditto", [join(mount, "Shepherd.app"), join(stage, "Shepherd.app")], 300_000);
      } finally {
        await run("hdiutil", ["detach", mount, "-force"]).catch(() => {});
        rmSync(mount, { recursive: true, force: true });
      }
      const app = join(stage, "Shepherd.app");
      await run("codesign", ["--verify", "--deep", "--strict", app], 300_000);
      const got_ = JSON.parse(readFileSync(join(app, "Contents", "Resources", "core", "version.json"), "utf8"))?.version;
      if (got_ !== v) throw new Error(`The app in the download is ${got_ ?? "of no version"}, not ${v}.`);
      rmSync(dmg, { force: true });
      // (One downloaded before it goes.)
      if (this.staged && this.staged !== app) rmSync(dirname(this.staged), { recursive: true, force: true });
      this.staged = app;
      this.stagedVersion = v;
      this.set({ status: "ready", progress: 1 });
    } catch (e) {
      rmSync(dmg, { force: true });
      rmSync(stage, { recursive: true, force: true });
      // (One downloaded before can still go in.)
      const old = this.stagedVersion !== v && this.staged && existsSync(this.staged) ? this.stagedVersion : undefined;
      if (!old) this.staged = this.stagedVersion = undefined;
      this.set({ status: old ? "ready" : "error", ...(old ? { latest: old } : {}), error: (e as Error).message, progress: undefined });
    }
    return this.state;
  }

  /** Put the new app in place once this one quits, and open it. The app quits next (it asks this,
   * then calls quit). `appPid` is the app's process (the core's parent). */
  apply(appPid = process.ppid): { ok: true } {
    const bundle = this.o.bundle;
    if (this.state.status !== "ready" || !this.staged || !existsSync(this.staged)) throw new Error("No update is ready yet.");
    if (!bundle) throw new Error("This Shepherd doesn't run from an installed app.");
    try {
      accessSync(dirname(bundle), constants.W_OK);
    } catch {
      throw new Error(`Shepherd can't write to ${dirname(bundle)}. Install the update from the download instead.`);
    }
    const script = join(this.dir, "swap.sh");
    writeFileSync(script, SWAP, { mode: 0o700 });
    const child = spawn("/bin/sh", [script, String(appPid), bundle, this.staged], { detached: true, stdio: "ignore" });
    child.unref();
    return { ok: true };
  }
}

/** Waits for the app to quit (up to a minute), swaps the bundles (the old one back if that fails),
 * and opens the app. */
export const SWAP = `#!/bin/sh
pid="$1"; old="$2"; new="$3"
i=0
while kill -0 "$pid" 2>/dev/null && [ "$i" -lt 600 ]; do sleep 0.1; i=$((i+1)); done
back="$old.replaced-$$"
if mv "$old" "$back" 2>/dev/null; then
  if mv "$new" "$old" 2>/dev/null || ditto "$new" "$old"; then
    rm -rf "$back" "$new"
  else
    rm -rf "$old"; mv "$back" "$old"
  fi
fi
xattr -dr com.apple.quarantine "$old" 2>/dev/null
open "$old"
`;
