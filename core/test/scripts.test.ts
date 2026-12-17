import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packageScripts, parseScripts, readScripts, serverUrl } from "../src/scripts.ts";

test("ade.json and paseo.json scripts, object and array shapes", () => {
  assert.deepEqual(parseScripts({ test: "pnpm test", web: { command: "pnpm dev", type: "service" } }, "paseo.json"), [
    { name: "test", command: "pnpm test", service: false, source: "paseo.json" },
    { name: "web", command: "pnpm dev", service: true, source: "paseo.json" },
  ]);
  assert.deepEqual(parseScripts([{ name: "Dev", command: "pnpm dev", previewUrl: "http://localhost:3000" }, { name: "x" }, { name: "Lint", command: "pnpm lint" }], "t3.json"), [
    { name: "Dev", command: "pnpm dev", service: true, source: "t3.json" },
    { name: "Lint", command: "pnpm lint", service: false, source: "t3.json" },
  ]);
  assert.deepEqual(parseScripts("nope", "ade.json"), []);
});

test("package.json: the lockfile's manager, hooks left out, dev servers marked", () => {
  const dir = mkdtempSync(join(tmpdir(), "ade-scripts-"));
  try {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { pretest: "x", test: "vitest", dev: "vite", "build:web": "vite build", prepare: "husky", "bad name;rm": "x", "--version": "x" } }));
    writeFileSync(join(dir, "pnpm-lock.yaml"), "");
    assert.deepEqual(
      packageScripts(dir).map((s) => [s.name, s.command, s.service]),
      [
        ["test", "pnpm run test", false],
        ["dev", "pnpm run dev", true],
        ["build:web", "pnpm run build:web", false],
        ["prepare", "pnpm run prepare", false],
      ],
    );
    // A config with scripts wins over package.json.
    writeFileSync(join(dir, "ade.json"), JSON.stringify({ scripts: [{ name: "check", command: "make check" }] }));
    assert.deepEqual(readScripts(dir).map((s) => s.name), ["check"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a server's address from its output", () => {
  assert.equal(serverUrl("  ➜  Local:   http://localhost:5173/\n  ➜  Network: use --host"), "http://localhost:5173/");
  assert.equal(serverUrl("Listening on http://0.0.0.0:3001."), "http://localhost:3001");
  assert.equal(serverUrl("ready - started server on [::]:3000, url: http://127.0.0.1:3000"), "http://127.0.0.1:3000");
  assert.equal(serverUrl("no address"), undefined);
});
