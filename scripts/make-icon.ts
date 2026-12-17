// Writes app/icon.svg, Shepherd's app icon: the sitting dog from app/src/ui/shepherd.ts on a macOS icon
// tile (an 824-point rounded square inside 1024, with a soft shadow), a sky over a meadow.
//   node scripts/make-icon.ts
import { writeFileSync } from "node:fs";
import { shepherdSvg } from "../app/src/ui/shepherd.ts";

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
<defs>
  <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#D8ECFF"/>
    <stop offset="1" stop-color="#A9D1FF"/>
  </linearGradient>
  <linearGradient id="meadow" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#8FD07F"/>
    <stop offset="1" stop-color="#57A85F"/>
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
  <path d="M60 760 C260 650 480 690 620 720 C760 750 880 700 980 660 L980 980 L60 980 Z" fill="url(#meadow)"/>
  <g transform="translate(172 178) scale(6.8)">
${shepherdSvg("sit")}
  </g>
</g>
</svg>
`;
const out = new URL("../app/icon.svg", import.meta.url);
writeFileSync(out, svg);
console.log(decodeURIComponent(out.pathname));
