// Which Shepherd core this is. A packed core (scripts/pack-core.sh, build-dmg.sh) carries
// version.json; one run from a checkout asks git, as scripts/version.sh does: the newest commit
// subject "vX.Y.Z: …" is the version, HEAD the commit.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface Version {
  version: string;
  commit?: string;
}

export function readVersion(root: string): Version {
  try {
    const v = JSON.parse(readFileSync(`${root}/version.json`, "utf8"));
    if (typeof v?.version === "string" && v.version) return { version: v.version, commit: typeof v.commit === "string" ? v.commit : undefined };
  } catch {}
  const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    const subject = git("log", "-1", "--format=%s", "-E", "--grep=^v[0-9]+\\.[0-9]+\\.[0-9]+:");
    const m = subject.match(/^v(\d+\.\d+\.\d+):/);
    if (m) {
      const dirty = git("status", "--porcelain", "--", ".") ? "-dirty" : "";
      return { version: m[1]!, commit: git("rev-parse", "--short=7", "HEAD") + dirty };
    }
  } catch {}
  return { version: "0.0.0" };
}

const v = readVersion(fileURLToPath(new URL("..", import.meta.url)));
export const CORE_VERSION: string = v.version;
export const CORE_COMMIT: string | undefined = v.commit;
/** "0.18.15 (1a2b3c4)". */
export const versionText = (x: Version) => (x.commit ? `${x.version} (${x.commit})` : x.version);
export const CORE_VERSION_TEXT = versionText(v);

/** The exit code that has systemd start the daemon again on the core installed over it. */
export const RESTART_EXIT = 75;
const CORE_ROOT = fileURLToPath(new URL("..", import.meta.url));
/** The core installed where this one was started from (its version.json), when it is a packed one:
 * the daemon restarts on it when it differs from the one running. */
export function installedVersion(root = CORE_ROOT): string | undefined {
  if (!existsSync(`${root}/version.json`)) return undefined;
  const v = readVersion(root);
  return v.version === "0.0.0" ? undefined : versionText(v);
}
