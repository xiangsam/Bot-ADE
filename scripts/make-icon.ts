// Writes app/icon.svg, Shepherd's app icon: the collie of app/src/ui/shepherd.ts, head and
// shoulders, on a macOS icon tile (an 824-point rounded square inside 1024, with a soft shadow):
// a cool light gradient, a glow behind its head, and a faint inner edge.
//   node scripts/make-icon.ts
import { writeFileSync } from "node:fs";
import { shepherdSvg } from "../app/src/ui/shepherd.ts";

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
<defs>
  <linearGradient id="tileFill" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#EEF4FC"/>
    <stop offset="1" stop-color="#B7CBE8"/>
  </linearGradient>
  <radialGradient id="glow" cx="512" cy="420" r="380" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.85"/>
    <stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="edge" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.9"/>
    <stop offset="1" stop-color="#FFFFFF" stop-opacity="0.15"/>
  </linearGradient>
  <clipPath id="tile"><rect x="100" y="100" width="824" height="824" rx="185"/></clipPath>
  <filter id="shadow" x="-10%" y="-10%" width="120%" height="125%">
    <feDropShadow dx="0" dy="12" stdDeviation="16" flood-color="#1B2A44" flood-opacity="0.28"/>
  </filter>
  <filter id="soft" x="-10%" y="-10%" width="120%" height="120%">
    <feDropShadow dx="0" dy="18" stdDeviation="22" flood-color="#2B3E60" flood-opacity="0.30"/>
  </filter>
</defs>
<g filter="url(#shadow)">
  <rect x="100" y="100" width="824" height="824" rx="185" fill="url(#tileFill)"/>
</g>
<g clip-path="url(#tile)">
  <circle cx="512" cy="420" r="380" fill="url(#glow)"/>
  <g filter="url(#soft)" transform="translate(132 214) scale(7.6)">
${shepherdSvg("sit", 0, "bust", "i")}
  </g>
</g>
<rect x="101.5" y="101.5" width="821" height="821" rx="183.5" fill="none" stroke="url(#edge)" stroke-width="3"/>
</svg>
`;
const out = new URL("../app/icon.svg", import.meta.url);
writeFileSync(out, svg);
console.log(decodeURIComponent(out.pathname));
