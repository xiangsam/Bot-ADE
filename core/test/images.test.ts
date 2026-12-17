import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("images: inline data becomes a file once; image paths come out of the text", async () => {
  const home = mkdtempSync(join(tmpdir(), "ade-img-"));
  process.env.ADE_HOME = home;
  const { inlineImage, textImages } = await import("../src/images.ts");
  const png = Buffer.from("89504e470d0a1a0a", "hex").toString("base64");
  const a = inlineImage("image/png", png)!;
  assert.ok(a.startsWith(join(home, "images")) && a.endsWith(".png"));
  assert.equal(inlineImage("image/png", png), a);
  assert.deepEqual(readFileSync(a), Buffer.from(png, "base64"));
  assert.equal(inlineImage("application/pdf", png), undefined);

  mkdirSync(join(home, "files", "ag"), { recursive: true });
  const mine = join(home, "files", "ag", "my shot.png");
  writeFileSync(mine, "x");
  const other = join(home, "..", "elsewhere.jpg");
  writeFileSync(other, "x");
  // ADE's own attachment leaves the text; a path the user typed stays, but both show.
  const r = textImages(`What is this?\n"${mine}" ${other}`);
  assert.equal(r.text, `What is this?\n${other}`);
  assert.deepEqual(r.paths, [mine, other]);
  // A missing file is left as text.
  assert.deepEqual(textImages("see /nope/x.png").paths, []);
});
