// Shepherd's character: a tricolour border collie's head on a 100 × 100 grid. One set of shapes
// draws the app icon (scripts/make-icon.ts writes app/icon.svg from it) and the personal bot's
// avatar in the app (ShepherdAvatar), so the two are always the same dog.

export interface Part {
  /** An SVG path. */
  d: string;
  fill?: string;
  stroke?: string;
  width?: number;
}

const FUR = "#2E3038";
const INNER = "#565B68";
const WHITE = "#FBFAF6";
const TAN = "#D8925A";
const INK = "#15161A";
export const BANDANA = "#2F7CF6";

/** A path of plain "x y" points (no arcs), mirrored left to right. */
const mirror = (d: string) => d.replace(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g, (_, x, y) => `${+(100 - +x).toFixed(2)} ${y}`);
const circle = (x: number, y: number, r: number) => `M${x - r} ${y} A${r} ${r} 0 1 0 ${x + r} ${y} A${r} ${r} 0 1 0 ${x - r} ${y} Z`;
const ellipse = (x: number, y: number, rx: number, ry: number) => `M${x - rx} ${y} A${rx} ${ry} 0 1 0 ${x + rx} ${y} A${rx} ${ry} 0 1 0 ${x - rx} ${y} Z`;

const EAR = "M21 44 C16 30 18 15 27 7 C35 12 41 23 43 33 Z";
const INNER_EAR = "M26 36 C24 27 25 19 29 14 C33 19 36 25 37.5 31 Z";
const EYE = circle(37, 50, 4.4);
const GLINT = circle(38.6, 48.4, 1.5);
const BROW = ellipse(37, 41.5, 3.4, 2.1);

export const SHEPHERD: Part[] = [
  // Its bandana, behind the chin.
  { d: "M27 82 C40 90 60 90 73 82 L50 99 Z", fill: BANDANA },
  { d: EAR, fill: FUR },
  { d: mirror(EAR), fill: FUR },
  { d: INNER_EAR, fill: INNER },
  { d: mirror(INNER_EAR), fill: INNER },
  { d: "M50 25 C70 25 82 39 82 56 C82 74 68 87 50 87 C32 87 18 74 18 56 C18 39 30 25 50 25 Z", fill: FUR },
  // The white blaze, from the forehead down to the muzzle and chin.
  {
    d: "M47.4 26 C49 25.4 51 25.4 52.6 26 L55 43 C56 50 62 54 69 59 C76 64 78 73 72.5 80 C66.5 86.5 58 88.5 50 88.5 C42 88.5 33.5 86.5 27.5 80 C22 73 24 64 31 59 C38 54 44 50 45 43 Z",
    fill: WHITE,
  },
  { d: BROW, fill: TAN },
  { d: ellipse(63, 41.5, 3.4, 2.1), fill: TAN },
  { d: EYE, fill: INK },
  { d: circle(63, 50, 4.4), fill: INK },
  { d: GLINT, fill: WHITE },
  { d: circle(64.6, 48.4, 1.5), fill: WHITE },
  // A tongue, then the mouth over it, then the nose.
  { d: "M46.6 72 C46.6 78.5 53.4 78.5 53.4 72 Z", fill: "#EE7C85" },
  { d: "M50 67 L50 71 M50 71 C47.5 74 43.5 73.6 42 71 M50 71 C52.5 74 56.5 73.6 58 71", stroke: INK, width: 1.9 },
  { d: "M43.5 61.5 C43.5 58.6 56.5 58.6 56.5 61.5 C56.5 64.8 52.4 67.4 50 67.4 C47.6 67.4 43.5 64.8 43.5 61.5 Z", fill: INK },
  { d: ellipse(47.8, 60.6, 1.9, 1.05), fill: "#4A4D57" },
];

/** The dog as SVG elements, for a 100 × 100 viewBox. */
export function shepherdSvg(): string {
  return SHEPHERD.map((p) =>
    p.stroke
      ? `<path d="${p.d}" fill="none" stroke="${p.stroke}" stroke-width="${p.width ?? 1.5}" stroke-linecap="round" stroke-linejoin="round"/>`
      : `<path d="${p.d}" fill="${p.fill}"/>`,
  ).join("\n");
}
