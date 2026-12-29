// The collie's faces for the lock screen's card, drawn from the app's own shapes (src/ui/shepherd.ts):
//   node scripts/collie.ts     (macOS: WebKit draws the pictures)
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { shepherdSvg, type Mood } from "../src/ui/shepherd.ts";

const out = new URL("../ext/flock/art/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
for (const mood of ["alert", "work", "happy", "sleep"] as Mood[]) {
  const svg = `${out}${mood}.svg`;
  writeFileSync(svg, `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="${mood === "sleep" ? "72 44 400 400" : "74 58 368 368"}">${shepherdSvg(mood)}</svg>`);
  execFileSync("swift", [new URL("svg2png.swift", import.meta.url).pathname, svg, `${out}${mood}.png`, "192"], { stdio: "inherit" });
  rmSync(svg);
}
