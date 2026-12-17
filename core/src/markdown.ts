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

/** Onto the macOS clipboard, as text. */
export function toClipboard(text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = execFile("/usr/bin/pbcopy", (e) => (e ? reject(e) : resolve()));
    p.stdin?.end(text, "utf8");
  });
}
