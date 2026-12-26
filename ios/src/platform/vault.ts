// Where the paired Macs' records live: a 0600-style file in a 0700 folder of the app's own data
// directory (inside the iOS app sandbox, under the system's data protection). NSH exposes no
// keychain; when it does, the records' secrets (device.sec, relayToken) belong there.
// Without a data directory (a host that has none) the app's key-value Storage holds them.
import { exists, mkdir, readFile, rename, unlink, writeFile } from "fs/promises";
import { Storage } from "nsh";
import process from "process";
import { readRecord, type MacRecord } from "../remote/link.ts";

export interface Vault {
  /** Every paired Mac, in the order they were paired. Fails when what is kept can't be read. */
  load(): Promise<MacRecord[]>;
  /** Keeps exactly these. */
  save(list: readonly MacRecord[]): Promise<void>;
}

/** One place that holds text: a file, or a Storage key. `read` fails when it can't tell; null: nothing kept. */
interface Slot {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
  remove(): Promise<void>;
}

/** The list as kept: a damaged record is left out, never the others. */
export function readRecords(text: string | null): MacRecord[] | null {
  if (!text) return null;
  try {
    const x = JSON.parse(text) as { macs?: unknown };
    return Array.isArray(x?.macs) ? x.macs.map(readRecord).filter((r): r is MacRecord => !!r) : null;
  } catch {
    return null;
  }
}

/** `single`: where versions before several Macs kept their one record. Read once, then moved. */
export function slotVault(list: Slot, single: Slot): Vault {
  let last: Promise<unknown> = Promise.resolve();
  const save = (l: readonly MacRecord[]) => {
    const text = JSON.stringify({ v: 1, macs: l });
    // One write after another: the latest list is the one that stays.
    const next = last.catch(() => {}).then(async () => {
      await list.write(text);
      await single.remove();
    });
    last = next;
    return next;
  };
  return {
    save,
    async load() {
      const kept = readRecords(await list.read());
      if (kept) return kept;
      const text = await single.read();
      let r: MacRecord | null = null;
      try {
        r = text ? readRecord(JSON.parse(text)) : null;
      } catch {
        // Damaged: no pairing.
      }
      if (!r) return [];
      await save([r]).catch(() => {});
      return [r];
    },
  };
}

function fileSlot(folder: string, name: string): Slot {
  const path = `${folder}/${name}`;
  return {
    read: async () => ((await exists(path)) ? await readFile(path, "utf8") : null),
    async write(text) {
      await mkdir(folder, { recursive: true, mode: 0o700 });
      // Whole or not at all: a write cut short would lose every pairing.
      await writeFile(`${path}.new`, text);
      await rename(`${path}.new`, path);
    },
    remove: () => unlink(path).catch(() => {}),
  };
}

const storageSlot = (key: string): Slot => ({
  read: async () => (await Storage.getItem(key)) ?? null,
  write: (text) => Storage.setItem(key, text),
  remove: () => Storage.removeItem(key),
});

/** An in-memory vault, for tests. */
export function memoryVault(initial: MacRecord[] = []): Vault & { current(): readonly MacRecord[] } {
  let list: readonly MacRecord[] = initial;
  return {
    current: () => list,
    load: async () => [...list],
    save: async (l) => void (list = [...l]),
  };
}

export function defaultVault(): Vault {
  const dir = process.dataDir;
  return dir ? slotVault(fileSlot(`${dir}/pairing`, "macs.json"), fileSlot(`${dir}/pairing`, "mac.json")) : slotVault(storageSlot("shepherd.macs"), storageSlot("shepherd.mac"));
}
