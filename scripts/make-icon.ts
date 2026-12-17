// Writes app/icon.svg, Shepherd's app icon: the plush collie head of app/src/ui/shepherd.ts (after
// app/shepherd.svg) on a macOS icon tile (an 824-point rounded square inside 1024, with a soft
// shadow): a warm white gradient, a glow behind its head, and a faint inner edge.
//   node scripts/make-icon.ts
import { writeFileSync } from "node:fs";
import { shepherdSvg } from "../app/src/ui/shepherd.ts";

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
<defs>
  <linearGradient id="tileFill" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#FFFFFF"/>
    <stop offset="1" stop-color="#ECE7DF"/>
  </linearGradient>
  <radialGradient id="glow" cx="512" cy="470" r="400" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.85"/>
    <stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="edge" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.9"/>
    <stop offset="1" stop-color="#FFFFFF" stop-opacity="0.15"/>
  </linearGradient>
  <clipPath id="tile"><rect x="100" y="100" width="824" height="824" rx="185"/></clipPath>
  <filter id="shadow" x="-10%" y="-10%" width="120%" height="125%">
    <feDropShadow dx="0" dy="12" stdDeviation="16" flood-color="#2B2724" flood-opacity="0.24"/>
  </filter>
</defs>
<g filter="url(#shadow)">
  <rect x="100" y="100" width="824" height="824" rx="185" fill="url(#tileFill)"/>
</g>
<g clip-path="url(#tile)">
  <circle cx="512" cy="470" r="400" fill="url(#glow)"/>
  <g transform="translate(87 116) scale(1.66)">
${shepherdSvg("sit", 0, "i")}
  </g>
</g>
<rect x="101.5" y="101.5" width="821" height="821" rx="183.5" fill="none" stroke="url(#edge)" stroke-width="3"/>
</svg>
`;
const out = new URL("../app/icon.svg", import.meta.url);
writeFileSync(out, svg);
console.log(decodeURIComponent(out.pathname));
