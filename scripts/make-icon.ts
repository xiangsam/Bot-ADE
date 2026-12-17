// Writes app/icon.svg, Shepherd's app icon after app/shepherd.jpeg: the sitting collie from
// app/src/ui/shepherd.ts on a macOS icon tile (an 824-point rounded square inside 1024, with a
// soft shadow): a sky fading to a warm field, a cloud, two sparkles and its shadow on the grass.
//   node scripts/make-icon.ts
import { writeFileSync } from "node:fs";
import { shepherdSvg } from "../app/src/ui/shepherd.ts";

const sparkle = (x: number, y: number, r: number) =>
  `<path d="M${x} ${y - r} C${x + r * 0.18} ${y - r * 0.18} ${x + r * 0.18} ${y - r * 0.18} ${x + r} ${y} C${x + r * 0.18} ${y + r * 0.18} ${x + r * 0.18} ${y + r * 0.18} ${x} ${y + r} C${x - r * 0.18} ${y + r * 0.18} ${x - r * 0.18} ${y + r * 0.18} ${x - r} ${y} C${x - r * 0.18} ${y - r * 0.18} ${x - r * 0.18} ${y - r * 0.18} ${x} ${y - r} Z" fill="#FFFFFF"/>`;

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
<defs>
  <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#9FD0F2"/>
    <stop offset="0.62" stop-color="#DDEFF3"/>
    <stop offset="1" stop-color="#F7E7B4"/>
  </linearGradient>
  <clipPath id="tile"><rect x="100" y="100" width="824" height="824" rx="185"/></clipPath>
  <filter id="shadow" x="-10%" y="-10%" width="120%" height="125%">
    <feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#000" flood-opacity="0.22"/>
  </filter>
</defs>
<g filter="url(#shadow)">
  <rect x="100" y="100" width="824" height="824" rx="185" fill="url(#sky)"/>
</g>
<g clip-path="url(#tile)">
  <path d="M700 270 C700 238 728 222 752 236 C764 210 806 212 814 242 C842 240 856 262 846 282 L712 282 C702 282 700 276 700 270 Z" fill="#FFFFFF" opacity="0.85"/>
  <path d="M190 330 C190 306 212 294 230 304 C240 286 272 288 278 310 C298 308 308 324 300 338 L202 338 C194 338 190 336 190 330 Z" fill="#FFFFFF" opacity="0.7"/>
  ${sparkle(250, 470, 22)}${sparkle(285, 520, 12)}${sparkle(800, 380, 18)}
  <ellipse cx="512" cy="862" rx="270" ry="26" fill="#9CC3DC" opacity="0.55"/>
  <g transform="translate(152 165) scale(7.1)">
${shepherdSvg("sit")}
  </g>
</g>
</svg>
`;
const out = new URL("../app/icon.svg", import.meta.url);
writeFileSync(out, svg);
console.log(decodeURIComponent(out.pathname));
