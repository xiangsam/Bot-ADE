// Installing or updating this Mac's herdr-core to the version Shepherd needs, from the app: herdr-core's
// own installer (https://releases.herdr.dev/core/install.sh, which checks the download's sha256 and,
// on macOS, Herdr's signature), given that version. Running terminals keep running.
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HC_MIN, HC_PIN, hcOlder, resolveHcBinary } from "./hc.ts";

export const HC_INSTALLER = "https://releases.herdr.dev/core/install.sh";

export type Run = (bin: string, args: string[], o?: { env?: NodeJS.ProcessEnv; timeout?: number }) => Promise<string>;
const run: Run = (bin, args, o = {}) =>
  new Promise((res, rej) =>
    execFile(bin, args, { env: o.env ?? process.env, timeout: o.timeout ?? 60_000, maxBuffer: 4 << 20 }, (e, out, err) =>
      e ? rej(Object.assign(new Error(String(err || e.message).trim().split("\n").slice(-3).join(" ")), { kind: "hc_install" })) : res(String(out)),
    ),
  );

/** The herdr-core here, as `hc --version` says it ("0.1.23"); undefined when there is none. */
export async function installedHc(exec: Run = run): Promise<string | undefined> {
  const out = await exec(resolveHcBinary(), ["--version"], { timeout: 10_000 }).catch(() => "");
  return /(\d+\.\d+\.\d+)/.exec(out)?.[1];
}

/** Install herdr-core HC_PIN, or update an older one to it; one already new enough is left alone. */
export async function installHc(exec: Run = run): Promise<{ version: string; installed: boolean }> {
  const before = await installedHc(exec);
  if (before && !hcOlder(before, HC_MIN)) return { version: before, installed: false };
  const dir = mkdtempSync(join(tmpdir(), "ade-hc-"));
  try {
    const script = join(dir, "install.sh");
    await exec("/usr/bin/curl", ["-fsSL", "--max-time", "60", "-o", script, HC_INSTALLER]);
    await exec("/bin/sh", [script], { env: { ...process.env, HC_VERSION: HC_PIN }, timeout: 300_000 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const after = await installedHc(exec);
  if (!after || hcOlder(after, HC_MIN)) throw Object.assign(new Error(`herdr-core is still ${after ?? "missing"} after the install.`), { kind: "hc_install" });
  return { version: after, installed: true };
}
