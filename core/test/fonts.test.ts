import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { monoFonts } from "../src/mac.ts";

test("monoFonts: the known monospaced families whose files are installed, in the menu's order", () => {
  const root = mkdtempSync(join(process.env.ADE_TEST_TMP ?? tmpdir(), "ade-fonts-"));
  try {
    const sys = join(root, "sys");
    const user = join(root, "user");
    mkdirSync(sys);
    mkdirSync(user);
    for (const f of ["Menlo.ttc", "Helvetica.ttc"]) writeFileSync(join(sys, f), "");
    for (const f of ["JetBrainsMono-Regular.ttf", "Sarasa Mono SC Regular.ttf", "Hack-Bold.ttf", "Hackney.otf"]) writeFileSync(join(user, f), "");
    assert.deepEqual(monoFonts([sys, user, join(root, "missing")]), ["Menlo", "JetBrains Mono", "Hack", "Sarasa Mono SC"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
