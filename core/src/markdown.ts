// A conversation as Markdown, for Copy Conversation: built here so a long chat never travels to
// the app (whose JavaScript heap is small) only to be put on the clipboard.
import { execFile } from "node:child_process";
import type { ChatItem } from "./chat.ts";

export function conversationMarkdown(title: string, who: string, items: Iterable<ChatItem>): string {
  const out: string[] = [`# ${title}`];
  let steps: string[] = [];
  const flush = () => {
    if (steps.length) out.push(steps.map((s) => `- ${s}`).join("\n"));
    steps = [];
  };
  for (const it of items as Iterable<any>) {
    if (it.kind === "user") {
      flush();
      out.push(`## You\n\n${it.text.trim()}`);
    } else if (it.kind === "assistant") {
      flush();
      out.push(`## ${who}\n\n${it.text.trim()}`);
    } else if (it.kind === "tool") steps.push(`${it.title}${it.detail ? ` \`${it.detail.replace(/`/g, "'").slice(0, 120)}\`` : ""}`);
    else if (it.kind === "command") steps.push(`\`${it.text}\``);
  }
  flush();
  return out.join("\n\n") + "\n";
}

/** pbcopy and pbpaste read and write by the locale: the core started from the Dock has none
 * (launchd's environment), and without UTF-8 they drop or garble anything past ASCII. */
const UTF8_ENV = () => ({ ...process.env, LC_CTYPE: "UTF-8", LC_ALL: "", LANG: process.env.LANG || "en_US.UTF-8" });

/** Onto the macOS clipboard, as text; read back to be sure it arrived whole. */
export async function toClipboard(text: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const p = execFile("/usr/bin/pbcopy", { env: UTF8_ENV() }, (e) => (e ? reject(e) : resolve()));
    p.stdin?.end(text, "utf8");
  });
  const back = await new Promise<string>((resolve) =>
    execFile("/usr/bin/pbpaste", { env: UTF8_ENV(), maxBuffer: Math.max(1 << 20, text.length * 4 + 1024), encoding: "utf8" }, (e, out) => resolve(e ? "" : out)),
  );
  if (back !== text) throw new Error("The clipboard didn't take the whole conversation.");
}
