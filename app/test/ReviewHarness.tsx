// The changes panel's diff with review comments, on a fixture: for screenshots.
import { mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { ReviewDiff } from "../src/features/Changes";

const DIFF = `@@ -8,6 +8,8 @@ export function load(path: string) {
   const text = readFileSync(path, "utf8");
-  const rows = text.split("\\n");
+  const rows = text.split(/\\r?\\n/);
+  if (!rows.at(-1)) rows.pop();
   return rows.map(parse);
 }
@@ -40,3 +42,3 @@ function parse(line: string) {
-  return JSON.parse(line);
+  return line ? JSON.parse(line) : null;
 }`;
const added = signal<string[]>([]);
mount(() => (
  <Window id="main" defaultSize={{ width: 380, height: 560 }}>
    <View class="flex-1 gap-2 bg-sidebar p-3">
      <ReviewDiff diff={DIFF} path="src/load.ts" onComment={(t) => added.update((l) => [...l, t])} />
      <Text class="font-mono text-[11px] text-foreground">{added().join("\n") || "(nothing added)"}</Text>
    </View>
  </Window>
));
