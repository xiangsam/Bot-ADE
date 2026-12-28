// The images of a user's message, as files the app can show as thumbnails: images the CLI keeps
// inline (base64 in the transcript) are written once under $ADE_HOME/images, and image paths in
// the text (how ADE attaches them for Claude Code and Pi) are picked out.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { adeHome } from "./state.ts";

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
const PATH = /"(\/[^"\n]+?\.(?:png|jpe?g|gif|webp|heic|tiff?|bmp))"|(\/[^\s"]+?\.(?:png|jpe?g|gif|webp|heic|tiff?|bmp))(?=\s|$)/gi;

/** Drop saved inline images not touched in `days` days, except those in `keep` (shown by a chat
 * that is loaded now, which would not write them again). A transcript that still has one writes
 * it again when it is read. */
export function pruneImages(days = 30, keep: ReadonlySet<string> = new Set()) {
  const dir = join(adeHome(), "images");
  const cutoff = Date.now() - days * 86_400_000;
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const n of names) {
    try {
      if (!keep.has(join(dir, n)) && statSync(join(dir, n)).mtimeMs < cutoff) rmSync(join(dir, n));
    } catch {
      // Gone already, or not ours to remove.
    }
  }
}

/** An inline image's file, written the first time it is seen (named by its content). */
/** Read `f` without writing out the pictures it comes across: a search only wants the words. */
let wordsOnly = false;
export function withoutImages<T>(f: () => T): T {
  const was = wordsOnly;
  wordsOnly = true;
  try {
    return f();
  } finally {
    wordsOnly = was;
  }
}

export function inlineImage(mediaType: string | undefined, base64: string | undefined): string | undefined {
  if (wordsOnly || !base64 || typeof base64 !== "string") return undefined;
  const ext = EXT[String(mediaType ?? "").toLowerCase()];
  if (!ext) return undefined;
  const dir = join(adeHome(), "images");
  const path = join(dir, `${createHash("sha1").update(base64).digest("hex").slice(0, 20)}.${ext}`);
  if (existsSync(path)) {
    // Still in use: keep it past the next prune.
    try {
      const now = new Date();
      utimesSync(path, now, now);
    } catch {}
  } else {
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(path, Buffer.from(base64, "base64"));
    } catch {
      return undefined;
    }
  }
  return path;
}

/** The image files a message's text names. Paths of files ADE attached (under $ADE_HOME) are
 * taken out of the text, which then reads as the user typed it. */
export function textImages(text: string): { text: string; paths: string[] } {
  const home = adeHome() + "/";
  const paths: string[] = [];
  const rest = text.replace(PATH, (whole, quoted: string | undefined, bare: string | undefined) => {
    const p = quoted ?? bare ?? "";
    if (!existsSync(p)) return whole;
    if (!paths.includes(p)) paths.push(p);
    return p.startsWith(home) ? "" : whole;
  });
  const tidy = rest
    .split("\n")
    .map((l) => l.replace(/[ \t]{2,}/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text: tidy, paths };
}
