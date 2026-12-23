// The changes panel's diff with review comments, on a fixture: for screenshots, and for another file
// shown in the same panel.
import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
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
// One hunk of added lines: its row 7 is a line where the first file has its second header.
const OTHER = `@@ -0,0 +1,10 @@\n${Array.from({ length: 10 }, (_, i) => `+line ${i + 1}`).join("\n")}`;
const added = signal<string[]>([]);
const other = signal(false);
const agent = signal("a1");
mount(() => (
  <Window id="main" defaultSize={{ width: 380, height: 560 }}>
    <View class="flex-1 gap-2 bg-sidebar p-3">
      <Button onPress={() => other.set(!other())} accessibilityLabel="Play other file"><Text>Other file</Text></Button>
      <Button onPress={() => agent.set(agent() === "a1" ? "a2" : "a1")} accessibilityLabel="Play other agent"><Text>Other agent</Text></Button>
      <ReviewDiff id={agent()} diff={other() ? OTHER : DIFF} path={other() ? "src/other.ts" : "src/load.ts"} onComment={(t) => added.update((l) => [...l, t])} />
      <Text class="font-mono text-[11px] text-foreground">{added().join("\n") || "(nothing added)"}</Text>
    </View>
  </Window>
));
