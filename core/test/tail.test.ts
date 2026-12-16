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
