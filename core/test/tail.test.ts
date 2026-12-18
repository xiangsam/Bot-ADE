import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JsonlTail } from "../src/tail.ts";

test("tail keeps a multi-byte character split across two writes", () => {
  const dir = mkdtempSync(join(tmpdir(), "ade-tail-"));
  const file = join(dir, "t.jsonl");
  writeFileSync(file, "");
  const got: string[] = [];
  const tail = new JsonlTail(file, (lines) => got.push(...lines));
  const bytes = Buffer.from('{"t":"héllo → 世界"}\n', "utf8");
  const cut = bytes.indexOf(0xe4) + 1; // inside 世
  appendFileSync(file, bytes.subarray(0, cut));
  tail.poll();
  appendFileSync(file, bytes.subarray(cut));
  tail.poll();
  tail.stop();
  assert.deepEqual(got, ['{"t":"héllo → 世界"}']);
});

test("tail reads a long transcript a turn at a time, then is caught up", () => {
  const dir = mkdtempSync(join(tmpdir(), "ade-tail-"));
  const file = join(dir, "t.jsonl");
  const line = JSON.stringify({ t: "x".repeat(1000) }) + "\n";
  writeFileSync(file, line.repeat(20_000));
  let got = 0;
  const tail = new JsonlTail(file, (lines) => {
    got += lines.length;
    // Slow lines: a turn's worth is far less than the whole file.
    const until = Date.now() + 5;
    while (Date.now() < until);
  });
  assert.equal(tail.readSome(), false);
  assert.equal(tail.everRead, false);
  assert.ok(got > 0 && got < 20_000);
  while (!tail.readSome());
  assert.equal(tail.everRead, true);
  assert.equal(got, 20_000);
  tail.stop();
});
