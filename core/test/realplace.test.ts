import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { realPlace } from "../src/agents.ts";

test("a folder reached by a link keeps one path, also once it is deleted", () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "ade-place-")));
  try {
    mkdirSync(join(top, "disk", "app"), { recursive: true });
    symlinkSync(join(top, "disk"), join(top, "link"));
    const by = join(top, "link", "app"), own = join(top, "disk", "app");
    assert.equal(realPlace(by), own);
    rmSync(own, { recursive: true });
    assert.equal(realPlace(by), own);
    assert.equal(realPlace(own), own);
    assert.equal(realPlace(join(by, "a", "b")), join(own, "a", "b"));
    assert.equal(realPlace("/"), "/");
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});
