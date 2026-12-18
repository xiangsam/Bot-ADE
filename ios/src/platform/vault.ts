// Where the paired Mac's record lives: a 0600-style file in a 0700 folder of the app's own data
// directory (inside the iOS app sandbox, under the system's data protection). NSH exposes no
// keychain; when it does, the record's secrets (device.sec, relayToken) belong there.
// Without a data directory (a host that has none) the app's key-value Storage holds it.
import { mkdir, readFile, unlink, writeFile } from "fs/promises";
import { Storage } from "nsh";
import process from "process";
import { readRecord, type MacRecord } from "../remote/link.ts";

export interface Vault {
  load(): Promise<MacRecord | null>;
  save(r: MacRecord): Promise<void>;
  clear(): Promise<void>;
}

const KEY = "shepherd.mac";

function fileVault(dir: string): Vault {
  const folder = `${dir}/pairing`;
  const path = `${folder}/mac.json`;
  return {
    async load() {
      try {
        return readRecord(JSON.parse(await readFile(path, "utf8")));
      } catch {
        return null;
      }
    },
    async save(r) {
      await mkdir(folder, { recursive: true, mode: 0o700 });
      await writeFile(path, JSON.stringify(r));
    },
    async clear() {
      await unlink(path).catch(() => {});
    },
  };
}

export const storageVault: Vault = {
  async load() {
    try {
      const s = await Storage.getItem(KEY);
      return s ? readRecord(JSON.parse(s)) : null;
    } catch {
      return null;
    }
  },
  save: (r) => Storage.setItem(KEY, JSON.stringify(r)),
  clear: () => Storage.removeItem(KEY),
};

/** An in-memory vault, for tests. */
export function memoryVault(initial: MacRecord | null = null): Vault & { current(): MacRecord | null } {
  let rec = initial;
  return {
    current: () => rec,
    load: async () => rec,
    save: async (r) => void (rec = r),
    clear: async () => void (rec = null),
  };
}

export function defaultVault(): Vault {
  const dir = process.dataDir;
  return dir ? fileVault(dir) : storageVault;
}
