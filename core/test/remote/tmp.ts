// Where the remote tests put their scratch homes: $ADE_TEST_TMP, else the system's temp folder (/tmp on macOS, whose own is long).
// Kept short: hc's socket path inside it must fit in 103 bytes on macOS.
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function testRoot(): string {
  const root = process.env.ADE_TEST_TMP || join(process.platform === "darwin" ? "/tmp" : tmpdir(), "ade-remote");
  mkdirSync(root, { recursive: true });
  return root;
}
