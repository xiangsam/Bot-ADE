// Shepherd.icon, the iPhone's and iPad's icon, in Apple's Icon Composer form: the collie of src/ui/shepherd.ts
// on a ground that fills the icon, light and dark (and what iOS makes of them for tinted ones). The Mac's icon
// (app/icon.svg) is a tile inside its canvas, which on a phone is a small icon with an edge.
//   node scripts/icon.ts     (macOS: WebKit draws the pictures)
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { shepherdSvg } from "../src/ui/shepherd.ts";

const dir = new URL("../Shepherd.icon/", import.meta.url).pathname;
rmSync(dir, { recursive: true, force: true });
mkdirSync(`${dir}Assets`, { recursive: true });
const draw = (name: string, inner: string) => {
  const svg = `${dir}${name}.svg`;
  writeFileSync(svg, `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">${inner}</svg>`);
  execFileSync("swift", [new URL("svg2png.swift", import.meta.url).pathname, svg, `${dir}Assets/${name}.png`, "1024"], { stdio: "inherit" });
  rmSync(svg);
};
// The head as the Mac's icon has it, its tile grown to the whole canvas.
const head = `<g transform="translate(-16 20) scale(2.06)">${shepherdSvg("sit", 0, "i")}</g>`;
draw("collie", head);
// By night: a light behind it, that its dark coat stands off the ground.
draw(
  "moon",
  `<defs><radialGradient id="m" cx="512" cy="500" r="500" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#C9D6EA" stop-opacity="0.62"/><stop offset="0.55" stop-color="#8FA3C4" stop-opacity="0.3"/><stop offset="1" stop-color="#5B6B88" stop-opacity="0"/></radialGradient></defs><circle cx="512" cy="500" r="500" fill="url(#m)"/>`,
);

const down = { start: { x: 0.5, y: 0 }, stop: { x: 0.5, y: 1 } };
const ground = (a: string, b: string) => ({ "linear-gradient": [`srgb:${a},1.00000`, `srgb:${b},1.00000`], orientation: down });
writeFileSync(
  `${dir}icon.json`,
  `${JSON.stringify(
    {
      "fill-specializations": [
        { value: ground("1.00000,1.00000,1.00000", "0.92549,0.90588,0.87451") },
        { appearance: "dark", value: ground("0.21961,0.23529,0.27059", "0.08627,0.09020,0.10588") },
      ],
      groups: [
        {
          layers: [
            { glass: false, "image-name": "collie.png", name: "collie" },
            { glass: false, "hidden-specializations": [{ value: true }, { appearance: "dark", value: false }], "image-name": "moon.png", name: "moon" },
          ],
          shadow: { kind: "none", opacity: 0.5 },
          specular: false,
          translucency: { enabled: false, value: 0.5 },
        },
      ],
      "supported-platforms": { squares: ["iOS"] },
    },
    null,
    2,
  )}\n`,
);
