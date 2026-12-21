// A PromptCard on its own, with a fixture card, for headless tests (no core needed).
import { mount, signal, View } from "nsh";
import { Button as BaseButton, Input } from "nsh/base";
import { Window } from "nsh/desktop";
import { PromptCard } from "../src/features/Composer";
import { setChatFixture, setMessageFocus } from "../src/store";
import type { Agent, PromptCard as Card } from "../src/lib/core";

const command = ["$ cat <<'EOF' > notes.txt", ...Array.from({ length: 14 }, (_, i) => `line ${i + 1}`), "EOF"].join("\n");
const make = (): Card => ({
  question: `Would you like to run the following command?\n\nReason: write notes\n\n${command}`,
  options: [
    { label: "Yes, proceed (y)", keys: ["1"], selected: true },
    { label: "No (esc)", keys: ["2"], selected: false },
  ],
  hint: "Press enter to confirm or esc to cancel",
});
// Claude Code's multi-select question, as the core parses it.
const multi = (): Card => ({
  question: "Which fruits?",
  options: [
    { label: "Apple", detail: "Crisp and sweet", keys: ["1"], selected: true, checked: false },
    { label: "Banana", detail: "Soft and creamy", keys: ["2"], selected: false, checked: true },
    { label: "Cherry", detail: "Small and tart", keys: ["3"], selected: false, checked: false },
  ],
  hint: "↑/↓ to navigate · space to toggle · esc to cancel",
  submit: { label: "Submit", keys: ["down", "down", "down", "enter"] },
});
// Claude Code's question with its "Type something else" row.
const typed = (): Card => ({
  question: "Pick a colour",
  options: [
    { label: "Red", keys: ["1"], selected: true },
    { label: "Blue", keys: ["2"], selected: false },
    { label: "Type something else", keys: ["3"], selected: false, input: true },
  ],
  hint: "↑/↓ to navigate · enter to select · esc to cancel",
});
// Codex's menu after Plan mode's plan; the plan is in the chat above it.
const plan = (): Card => ({
  question: "Implement this plan?",
  options: [
    { label: "Yes, implement this plan", detail: "Switch to Default and start coding", keys: ["1"], selected: true },
    { label: "Yes, clear context and implement", detail: "Fresh thread with this plan", keys: ["2"], selected: false },
    { label: "No, stay in Plan mode", detail: "Continue planning with the model", keys: ["3"], selected: false },
  ],
  hint: "Press enter to confirm or esc to go back",
});
const card = signal<Card>(make());
const agent: Agent = {
  id: "fixture", terminal: "t0", provider: "codex", providerLabel: "Codex", cwd: "/tmp", project: "tmp",
  title: "Fixture", state: "blocked", turn: 1, unread: false, createdMs: 0, activityMs: 0, items: 0,
};

mount(() => (
  <Window id="main" defaultSize={{ width: 900, height: 700 }}>
    <View class="flex-1 justify-end p-6 gap-3 bg-background">
      {/* An agent update: the same card, as a new object. */}
      <BaseButton testID="resend" onPress={() => card.set(make())} accessibilityLabel="Resend card">
        <View class="h-4 w-4" />
      </BaseButton>
      <BaseButton testID="multi" onPress={() => card.set(multi())} accessibilityLabel="Multi-select card">
        <View class="h-4 w-4" />
      </BaseButton>
      <BaseButton testID="typed" onPress={() => card.set(typed())} accessibilityLabel="Typed-answer card">
        <View class="h-4 w-4" />
      </BaseButton>
      <BaseButton
        testID="plan"
        onPress={() => {
          setChatFixture("fixture", [
            { id: "u1", kind: "user", text: "plan the parser fix" },
            { id: "a1:plan", kind: "tool", name: "proposed_plan", title: "Proposed a plan", detail: "# Fix the parser\n\n- Read the grammar\n- Patch the tokenizer", status: "done" },
          ]);
          card.set(plan());
        }}
        accessibilityLabel="Codex plan card"
      >
        <View class="h-4 w-4" />
      </BaseButton>
      <PromptCard agent={agent} card={card()} />
      {/* The message field keeps the focus after a send, as the composer's does. */}
      <Input accessibilityLabel="Message field" autoFocus defaultValue="" onFocus={() => setMessageFocus(true)} onBlur={() => setMessageFocus(false)} class="h-8 border border-border" />
      {/* Any other field: ⌘K's, Find's, a branch or a commit message. Its digits are its own. */}
      <Input accessibilityLabel="Other field" defaultValue="" class="h-8 border border-border" />
    </View>
  </Window>
));
