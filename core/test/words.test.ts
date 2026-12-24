// Every sentence of the architecture page, and of what the core says is wrong in a map, has its
// Chinese in the app's dictionary: a new one without it would show in English among the others.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const keys = (src: string, call: RegExp) => [...src.matchAll(call)].map((m) => JSON.parse(`"${m[1]}"`) as string);
const either = (src: string, fn: string) => [...src.matchAll(new RegExp(`\\b${fn}\\([^"()]*\\? ${STR} : ${STR}`, "g"))].flatMap((m) => [m[1], m[2]]).map((x) => JSON.parse(`"${x}"`) as string);
const STR = `"((?:[^"\\\\]|\\\\.)*)"`;

test("the architecture page's words are all in the Chinese dictionary, with the same placeholders", () => {
  const dict = new Map([...read("app/src/lib/i18n.ts").matchAll(new RegExp(`^  (?:${STR}|(\\w+)): ${STR},$`, "gm"))].map((m) => [m[1] === undefined ? m[2]! : (JSON.parse(`"${m[1]}"`) as string), JSON.parse(`"${m[3]}"`) as string]));
  const page = ["app/src/features/Arch.tsx", "app/src/lib/arch.ts", "app/src/ui/PickMenu.tsx"].map(read).join("\n");
  const core = ["core/src/arch.ts", "core/src/archmap.ts"].map(read).join("\n");
  const found = new Set([
    ...keys(page, new RegExp(`\\btr\\(${STR}`, "g")),
    ...either(page, "tr"),
    ...keys(core, new RegExp(`\\bsay\\(${STR}`, "g")),
    ...either(core, "say"),
    ...keys(core, new RegExp(`\\bkey: ${STR}`, "g")),
    ...["block", "file", "import"].flatMap((x) => [`%{n} ${x}`, `%{n} ${x}s`]),
  ]);
  assert.ok(found.size > 100, `only ${found.size} found`);
  assert.deepEqual([...found].filter((k) => !dict.has(k)), []);
  const holes = (s: string) => [...s.matchAll(/%\{(\w+)\}/g)].map((m) => m[1]).sort();
  assert.deepEqual([...found].filter((k) => holes(k).join() !== holes(dict.get(k)!).join()), []);
});
