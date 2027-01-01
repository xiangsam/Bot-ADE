// The whole app on the fake core, for the Liquid Glass style: a chat with something to run under what floats.
import { platform } from "nsh";
import { core, type ChatItem } from "../src/lib/core";
import { installFakeCore, play, state } from "./fake-core";

installFakeCore();
// (Without a system under it a test says version 0, and the style wouldn't be offered.)
if (parseInt(platform.version, 10) < 26) Object.defineProperty(platform, "version", { value: "26.0" });
const REPLY = [
  "The form now checks each field as you leave it, and **Sign In** waits until both are valid.",
  "```ts\nexport function useField(check: (v: string) => string | undefined) {\n  const [value, set] = useState(\"\");\n  const [error, say] = useState<string>();\n  return { value, error, onChange: set, onBlur: () => say(check(value)) };\n}\n```",
  "- `Login.tsx` uses it for the email and the password\n- An error is said under its field, and read out\n- The 14 tests pass; I added 3 for an empty password",
].join("\n\n");
const chat: ChatItem[] = Array.from({ length: 5 }, (_, i): ChatItem[] => [
  { id: `u${i}`, kind: "user", text: ["Fix the login form: it only complains after I press Sign In", "Does it work with a password manager?", "And on a slow connection?", "Show me the hook again", "Good. Now the sign-up form, the same way"][i] },
  { id: `r${i}`, kind: "assistant", text: REPLY },
]).flat();
const fake = core.call;
core.call = (async (m: string, p: any = {}) => (m === "chat.open" && p.id === "a1" ? { items: chat, more: 0, agent: state.agents.find((a) => a.id === "a1") } : fake(m, p))) as typeof core.call;

void Promise.all([import("../src/store"), import("../App")]).then(([store]) => {
  setTimeout(() => (play.work(), setTimeout(() => store.select("a1"), 80)), 150);
});
