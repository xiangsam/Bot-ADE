// The empty agent page alone (no core), to preview the harness hero (nsh run, or a screenshot test). ⌃1–⌃5 switch the
// harness as the Harness pull-down does (Claude Code, Codex, Pi, Antigravity, Terminal); with ⌥ the switch
// waits a second, and ⌃0 opens the page again a second later, so a test can shoot the motion
// in real time without the step itself waiting for it to end. A step lets finite animations
// finish, so ⌃⇧1–⌃⇧9 hold the hero's pen at 0.1–0.9 of its draw (the frames of the entrance and
// of a switch), and ⌃⇧0 lets it go.
import { keymap, mount, signal } from "nsh";
import { Window } from "nsh/desktop";
import { lastProvider } from "../src/features/NewMenu";
import { EmptyState } from "../src/features/Shell";
import { heroPen } from "../src/ui/HarnessHero";

const order = ["claude", "codex", "pi", "agy", "shell"] as const;
order.forEach((p, i) => {
  keymap.bind(`ctrl+${i + 1}`, () => lastProvider.set(p), { when: "always" });
  keymap.bind(`ctrl+alt+${i + 1}`, () => setTimeout(() => lastProvider.set(p), 1000), { when: "always" });
});
for (let d = 0; d <= 9; d++) keymap.bind(`ctrl+shift+${d}`, () => heroPen.set(d ? d / 10 : null), { when: "always" });
const page = signal(true);
keymap.bind(
  "ctrl+0",
  () => {
    page.set(false);
    setTimeout(() => page.set(true), 1000);
  },
  { when: "always" },
);

mount(() => (
  <Window id="main" defaultSize={{ width: 900, height: 600 }}>
    <If when={page()}>
      <EmptyState />
    </If>
  </Window>
));
