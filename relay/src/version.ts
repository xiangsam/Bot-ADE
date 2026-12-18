// Which Shepherd relay this is. A packed relay (scripts/pack-core.sh --relay) carries
// version.json; one run from a checkout asks git, as scripts/version.sh does: the newest commit
// subject "vX.Y.Z: …" is the version, HEAD the commit.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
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
export const RELAY_VERSION: string = v.version;
export const RELAY_COMMIT: string | undefined = v.commit;
/** "0.18.15 (1a2b3c4)". */
export const versionText = (x: Version) => (x.commit ? `${x.version} (${x.commit})` : x.version);
export const RELAY_VERSION_TEXT = versionText(v);
