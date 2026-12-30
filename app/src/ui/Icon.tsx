// Line icons in one family (SF Symbols' proportions), drawn on a 20 × 20 grid
// with the tint as stroke. Every icon in the app comes from here.
import { standingOf, type Seen, type Standing } from "../lib/status";
import { Animated, AnimatedValue, Canvas, colorScheme, cleanup, computed, effect, lifecycle, Path2D, signal, type CanvasRenderingContext2D } from "nsh";
import { bitsOf, drawShepherd, shepherdPose, type Mood, type ShepherdMotion, type Sprinkle, type Wear } from "./shepherd";
import { reduced } from "./motion";
import { tint } from "./theme";

export type IconName =
  | "plus"
  | "passed"
  | "paperclip"
  | "compose"
  | "sidebar"
  | "search"
  | "chat"
  | "terminal"
  | "stop"
  | "send"
  | "more"
  | "folder"
  | "check"
  | "close"
  | "chevron-right"
  | "chevron-left"
  | "chevron-down"
  | "chevron-up"
  | "arrow-down"
  | "tray"
  | "hash"
  | "play"
  | "archive"
  | "pencil"
  | "gear"
  | "warning"
  | "lock"
  | "bell"
  | "contrast"
  | "copy"
  | "bolt"
  | "tool"
  | "sparkle"
  | "reveal"
  | "command"
  | "doc"
  | "image"
  | "globe"
  | "translate"
  | "list"
  | "clock"
  | "circle"
  | "circle-half"
  | "branch"
  | "laptop"
  | "diff"
  | "refresh"
  | "target"
  | "bars"
  | "shield"
  | "shield-check"
  | "eye"
  | "pause"
  | "leaf"
  | "flow"
  | "history"
  | "moon"
  | "phone"
  | "info"
  | "swarm"
  | "browser"
  | "blocks";

type Draw = (c: CanvasRenderingContext2D) => void;

const line = (c: CanvasRenderingContext2D, pts: number[]) => {
  c.beginPath();
  c.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]);
  c.stroke();
};

const roundRect = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  c.beginPath();
  c.moveTo(x + r, y);
  c.lineTo(x + w - r, y);
  c.arcTo(x + w, y, x + w, y + r, r);
  c.lineTo(x + w, y + h - r);
  c.arcTo(x + w, y + h, x + w - r, y + h, r);
  c.lineTo(x + r, y + h);
  c.arcTo(x, y + h, x, y + h - r, r);
  c.lineTo(x, y + r);
  c.arcTo(x, y, x + r, y, r);
  c.closePath();
};

const glyphs: Record<IconName, Draw> = {
  plus: (c) => {
    line(c, [10, 4, 10, 16]);
    line(c, [4, 10, 16, 10]);
  },
  swarm: (c) => {
    // One that leads and two that work, joined.
    line(c, [8.7, 7.6, 6.3, 12]);
    line(c, [11.3, 7.6, 13.7, 12]);
    line(c, [7.6, 14.2, 12.4, 14.2]);
    for (const [x, y] of [[10, 5.4], [5.2, 14.2], [14.8, 14.2]]) {
      c.beginPath();
      c.arc(x, y, 2.4, 0, Math.PI * 2);
      c.stroke();
    }
  },
  browser: (c) => {
    // A page under its bar.
    roundRect(c, 2.5, 4, 15, 12, 2.6);
    c.stroke();
    line(c, [2.5, 7.8, 17.5, 7.8]);
    line(c, [5.2, 5.9, 5.3, 5.9]);
    line(c, [7.4, 5.9, 7.5, 5.9]);
  },
  blocks: (c) => {
    // One block over two, joined.
    roundRect(c, 6.5, 3, 7, 4.6, 1.3);
    c.stroke();
    roundRect(c, 2.5, 12.4, 6.2, 4.6, 1.3);
    c.stroke();
    roundRect(c, 11.3, 12.4, 6.2, 4.6, 1.3);
    c.stroke();
    line(c, [10, 7.6, 10, 10]);
    line(c, [5.6, 12.4, 5.6, 10, 14.4, 10, 14.4, 12.4]);
  },
  compose: (c) => {
    // An open-cornered square with a pencil resting in the gap (square.and.pencil).
    c.beginPath();
    c.moveTo(10, 4.5);
    c.lineTo(6.5, 4.5);
    c.arcTo(3.5, 4.5, 3.5, 7.5, 3);
    c.lineTo(3.5, 13.5);
    c.arcTo(3.5, 16.5, 6.5, 16.5, 3);
    c.lineTo(12.5, 16.5);
    c.arcTo(15.5, 16.5, 15.5, 13.5, 3);
    c.lineTo(15.5, 10);
    c.stroke();
    line(c, [8.6, 11.4, 15.6, 4.4]);
    line(c, [14.4, 3.2, 16.8, 5.6]);
  },
  sidebar: (c) => {
    roundRect(c, 2.5, 4, 15, 12, 2.6);
    c.stroke();
    line(c, [7.5, 4, 7.5, 16]);
  },
  search: (c) => {
    c.beginPath();
    c.arc(8.75, 8.75, 5, 0, Math.PI * 2);
    c.stroke();
    line(c, [12.5, 12.5, 16.5, 16.5]);
  },
  chat: (c) => {
    c.beginPath();
    c.moveTo(6.5, 15.8);
    c.lineTo(6.5, 13.6);
    c.arcTo(3, 13.6, 3, 10, 3.6);
    c.lineTo(3, 7.6);
    c.arcTo(3, 4, 6.6, 4, 3.6);
    c.lineTo(13.4, 4);
    c.arcTo(17, 4, 17, 7.6, 3.6);
    c.lineTo(17, 10);
    c.arcTo(17, 13.6, 13.4, 13.6, 3.6);
    c.lineTo(9.6, 13.6);
    c.closePath();
    c.stroke();
  },
  terminal: (c) => {
    roundRect(c, 2.5, 4, 15, 12, 2.6);
    c.stroke();
    line(c, [6, 8, 8.6, 10, 6, 12]);
    line(c, [10, 12.2, 13.5, 12.2]);
  },
  stop: (c) => {
    roundRect(c, 5.5, 5.5, 9, 9, 2);
    c.fill();
  },
  send: (c) => {
    line(c, [10, 15.5, 10, 4.8]);
    line(c, [5.6, 9, 10, 4.6, 14.4, 9]);
  },
  more: (c) => {
    for (const x of [5, 10, 15]) {
      c.beginPath();
      c.arc(x, 10, 1.25, 0, Math.PI * 2);
      c.fill();
    }
  },
  folder: (c) => {
    c.beginPath();
    c.moveTo(2.8, 6.2);
    c.arcTo(2.8, 4.4, 4.6, 4.4, 1.6);
    c.lineTo(7.6, 4.4);
    c.lineTo(9.2, 6);
    c.lineTo(15.4, 6);
    c.arcTo(17.2, 6, 17.2, 7.8, 1.6);
    c.lineTo(17.2, 14);
    c.arcTo(17.2, 15.8, 15.4, 15.8, 1.6);
    c.lineTo(4.6, 15.8);
    c.arcTo(2.8, 15.8, 2.8, 14, 1.6);
    c.closePath();
    c.stroke();
  },
  check: (c) => line(c, [4.6, 10.4, 8.4, 14, 15.4, 6.2]),
  close: (c) => {
    line(c, [5.5, 5.5, 14.5, 14.5]);
    line(c, [14.5, 5.5, 5.5, 14.5]);
  },
  "chevron-right": (c) => line(c, [8, 5, 13, 10, 8, 15]),
  "chevron-left": (c) => line(c, [12, 5, 7, 10, 12, 15]),
  "chevron-down": (c) => line(c, [5, 8, 10, 13, 15, 8]),
  "chevron-up": (c) => line(c, [5, 12, 10, 7, 15, 12]),
  // Handed on: down, then across to another (what one thread passes to the next).
  passed: (c) => {
    c.beginPath();
    c.moveTo(4, 4);
    c.lineTo(4, 8.4);
    c.arcTo(4, 12, 7.6, 12, 3.6);
    c.lineTo(16, 12);
    c.stroke();
    line(c, [12.2, 8.2, 16, 12, 12.2, 15.8]);
  },
  "arrow-down": (c) => {
    line(c, [10, 4, 10, 16]);
    line(c, [5, 11, 10, 16, 15, 11]);
  },
  hash: (c) => {
    // number: two slanted uprights through two bars (a project thread).
    line(c, [8.2, 3.5, 6.6, 16.5]);
    line(c, [13.4, 3.5, 11.8, 16.5]);
    line(c, [4, 7.5, 16.5, 7.5]);
    line(c, [3.5, 12.5, 16, 12.5]);
  },
  tray: (c) => {
    line(c, [3, 11, 3, 16, 17, 16, 17, 11]);
    line(c, [3, 11, 7, 11, 8, 13, 12, 13, 13, 11, 17, 11]);
    line(c, [5, 11, 6.5, 4, 13.5, 4, 15, 11]);
  },
  play: (c) => {
    c.beginPath();
    c.moveTo(6.5, 4.8);
    c.lineTo(15, 10);
    c.lineTo(6.5, 15.2);
    c.closePath();
    c.fill();
  },
  archive: (c) => {
    roundRect(c, 2.8, 4, 14.4, 3.6, 1.2);
    c.stroke();
    c.beginPath();
    c.moveTo(4, 7.6);
    c.lineTo(4, 14.4);
    c.arcTo(4, 16, 5.6, 16, 1.6);
    c.lineTo(14.4, 16);
    c.arcTo(16, 16, 16, 14.4, 1.6);
    c.lineTo(16, 7.6);
    c.stroke();
    line(c, [8, 10.6, 12, 10.6]);
  },
  pencil: (c) => {
    c.beginPath();
    c.moveTo(4, 16);
    c.lineTo(4.8, 12.6);
    c.lineTo(13, 4.4);
    c.lineTo(15.6, 7);
    c.lineTo(7.4, 15.2);
    c.closePath();
    c.stroke();
    line(c, [11.2, 6.2, 13.8, 8.8]);
  },
  gear: (c) => {
    c.beginPath();
    c.arc(10, 10, 2.6, 0, Math.PI * 2);
    c.stroke();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      line(c, [10 + Math.cos(a) * 5.2, 10 + Math.sin(a) * 5.2, 10 + Math.cos(a) * 7, 10 + Math.sin(a) * 7]);
    }
    c.beginPath();
    c.arc(10, 10, 5.2, 0, Math.PI * 2);
    c.stroke();
  },
  lock: (c) => {
    roundRect(c, 5, 9, 10, 8, 2);
    c.stroke();
    c.beginPath();
    c.moveTo(7, 9);
    c.lineTo(7, 7);
    c.arc(10, 7, 3, Math.PI, 0);
    c.lineTo(13, 9);
    c.stroke();
  },
  warning: (c) => {
    c.beginPath();
    c.moveTo(10, 3.6);
    c.lineTo(17, 16);
    c.lineTo(3, 16);
    c.closePath();
    c.stroke();
    line(c, [10, 8.2, 10, 11.6]);
    c.beginPath();
    c.arc(10, 13.8, 0.9, 0, Math.PI * 2);
    c.fill();
  },
  copy: (c) => {
    roundRect(c, 6.5, 6.5, 10, 10, 2.2);
    c.stroke();
    c.beginPath();
    c.moveTo(13.5, 6.5);
    c.lineTo(13.5, 5.6);
    c.arcTo(13.5, 3.5, 11.4, 3.5, 2.1);
    c.lineTo(5.6, 3.5);
    c.arcTo(3.5, 3.5, 3.5, 5.6, 2.1);
    c.lineTo(3.5, 11.4);
    c.arcTo(3.5, 13.5, 5.6, 13.5, 2.1);
    c.lineTo(6.5, 13.5);
    c.stroke();
  },
  bolt: (c) => {
    c.beginPath();
    c.moveTo(11.2, 2.8);
    c.lineTo(4.8, 11.2);
    c.lineTo(9.6, 11.2);
    c.lineTo(8.8, 17.2);
    c.lineTo(15.2, 8.8);
    c.lineTo(10.4, 8.8);
    c.closePath();
    c.stroke();
  },
  tool: (c) => {
    c.beginPath();
    c.arc(13, 7, 3.2, Math.PI * 0.75, Math.PI * 2.25);
    c.stroke();
    line(c, [10.8, 9.2, 4.4, 15.6]);
  },
  paperclip: (c) => {
    // A clip leaning right: an outer loop, and the inner leg that holds the page.
    c.beginPath();
    c.moveTo(13.5, 7);
    c.lineTo(13.5, 13.5);
    c.arc(10.5, 13.5, 3, 0, Math.PI);
    c.lineTo(7.5, 5.5);
    c.arc(9.75, 5.5, 2.25, Math.PI, 0);
    c.lineTo(12, 13);
    c.arc(10.5, 13, 1.5, 0, Math.PI);
    c.lineTo(9, 7.5);
    c.stroke();
  },
  sparkle: (c) => {
    // A four-pointed star with concave sides, and a small one beside it.
    const star = (x: number, y: number, r: number) => {
      const k = r * 0.28;
      c.beginPath();
      c.moveTo(x, y - r);
      c.quadraticCurveTo(x + k, y - k, x + r, y);
      c.quadraticCurveTo(x + k, y + k, x, y + r);
      c.quadraticCurveTo(x - k, y + k, x - r, y);
      c.quadraticCurveTo(x - k, y - k, x, y - r);
      c.closePath();
      c.stroke();
    };
    star(8.5, 11, 6);
    star(15, 5, 2.4);
  },
  reveal: (c) => {
    roundRect(c, 3, 3, 14, 14, 3);
    c.stroke();
    line(c, [8.5, 11.5, 13.5, 6.5]);
    line(c, [9.5, 6.5, 13.5, 6.5, 13.5, 10.5]);
  },
  command: (c) => {
    c.beginPath();
    for (const [x, y] of [
      [6.5, 6.5],
      [13.5, 6.5],
      [13.5, 13.5],
      [6.5, 13.5],
    ]) {
      c.moveTo(x + 2, y);
      c.arc(x, y, 2, 0, Math.PI * 2);
    }
    c.stroke();
    roundRect(c, 6.5, 6.5, 7, 7, 0.1);
    c.stroke();
  },
  image: (c) => {
    roundRect(c, 3, 4, 14, 12, 2.6);
    c.stroke();
    c.beginPath();
    c.arc(7.4, 8.2, 1.3, 0, Math.PI * 2);
    c.stroke();
    line(c, [3.6, 14.2, 8, 10.6, 11, 13, 13.2, 11.2, 16.4, 14]);
  },
  doc: (c) => {
    c.beginPath();
    c.moveTo(5, 3.5);
    c.lineTo(11.5, 3.5);
    c.lineTo(15, 7);
    c.lineTo(15, 16.5);
    c.lineTo(5, 16.5);
    c.closePath();
    c.stroke();
    line(c, [11.5, 3.5, 11.5, 7, 15, 7]);
  },
  bell: (c) => {
    c.beginPath();
    c.moveTo(4.6, 13.8);
    c.lineTo(5.6, 12.2);
    c.lineTo(5.6, 8.6);
    c.bezierCurveTo(5.6, 5.9, 7.6, 4, 10, 4);
    c.bezierCurveTo(12.4, 4, 14.4, 5.9, 14.4, 8.6);
    c.lineTo(14.4, 12.2);
    c.lineTo(15.4, 13.8);
    c.closePath();
    c.stroke();
    c.beginPath();
    c.arc(10, 15.4, 1.6, 0, Math.PI);
    c.stroke();
  },
  contrast: (c) => {
    c.beginPath();
    c.arc(10, 10, 6.4, 0, Math.PI * 2);
    c.stroke();
    c.beginPath();
    c.arc(10, 10, 6.4, -Math.PI / 2, Math.PI / 2);
    c.closePath();
    c.fill();
  },
  // Two overlapping letters: 文 behind, A in front.
  translate: (c) => {
    line(c, [2.6, 5.4, 10.8, 5.4]);
    line(c, [6.7, 3.4, 6.7, 5.4]);
    c.beginPath();
    c.moveTo(9.2, 5.4);
    c.quadraticCurveTo(8, 9.6, 3, 11.8);
    c.stroke();
    c.beginPath();
    c.moveTo(4.4, 5.4);
    c.quadraticCurveTo(5.4, 8.6, 8.8, 10.6);
    c.stroke();
    line(c, [9.4, 16.8, 13.2, 8.2, 17, 16.8]);
    line(c, [10.7, 13.9, 15.7, 13.9]);
  },
  globe: (c) => {
    c.beginPath();
    c.arc(10, 10, 6.6, 0, Math.PI * 2);
    c.stroke();
    c.beginPath();
    c.ellipse(10, 10, 3, 6.6, 0, 0, Math.PI * 2);
    c.stroke();
    line(c, [3.4, 10, 16.6, 10]);
  },
  list: (c) => {
    for (const y of [6, 10, 14]) {
      line(c, [7.5, y, 16, y]);
      c.beginPath();
      c.arc(4.5, y, 0.95, 0, Math.PI * 2);
      c.fill();
    }
  },
  // A clock face drawn as an arc running back to an arrowhead at its start (SF's clock.arrow.circlepath).
  history: (c) => {
    c.beginPath();
    c.arc(10, 10, 6.6, Math.PI * 1.05, Math.PI * 2.85);
    c.stroke();
    line(c, [2.6, 7.2, 3.4, 10.3, 6.3, 9.1]);
    line(c, [10, 6.6, 10, 10, 12.6, 11.5]);
  },
  clock: (c) => {
    c.beginPath();
    c.arc(10, 10, 6.6, 0, Math.PI * 2);
    c.stroke();
    line(c, [10, 6, 10, 10, 13, 11.6]);
  },
  circle: (c) => {
    c.beginPath();
    c.arc(10, 10, 6, 0, Math.PI * 2);
    c.stroke();
  },
  // SF's info.circle: a ring with a dot and a stem.
  info: (c) => {
    c.beginPath();
    c.arc(10, 10, 7, 0, Math.PI * 2);
    c.stroke();
    line(c, [10, 9, 10, 13.8]);
    c.beginPath();
    c.arc(10, 6.4, 0.95, 0, Math.PI * 2);
    c.fill();
  },
  // A to-do in progress: a ring with its right half filled (◐ turned, as Reminders' partial state).
  "circle-half": (c) => {
    c.beginPath();
    c.arc(10, 10, 6, 0, Math.PI * 2);
    c.stroke();
    c.beginPath();
    c.arc(10, 10, 6, -Math.PI / 2, Math.PI / 2);
    c.closePath();
    c.fill();
  },
  // A branch: a trunk with a side line curving off it, rings at the ends (SF's arrow.triangle.branch family).
  // In place, in the project's own checkout (SF's laptopcomputer): a screen on a base.
  phone: (c) => {
    roundRect(c, 6, 2.8, 8, 14.4, 2);
    c.stroke();
    line(c, [8.8, 14.6, 11.2, 14.6]);
  },
  laptop: (c) => {
    roundRect(c, 4.5, 5, 11, 7.6, 1.4);
    c.stroke();
    line(c, [2.5, 15, 17.5, 15]);
  },
  branch: (c) => {
    line(c, [6.5, 6.8, 6.5, 13.2]);
    c.beginPath();
    c.moveTo(13.5, 6.8);
    c.bezierCurveTo(13.5, 10.5, 6.5, 9.5, 6.5, 13.2);
    c.stroke();
    for (const [x, y] of [[6.5, 4.8], [13.5, 4.8], [6.5, 15.2]]) {
      c.beginPath();
      c.arc(x, y, 2, 0, Math.PI * 2);
      c.stroke();
    }
  },
  // Refresh: an open circle with an arrowhead at its end (arrow.clockwise).
  refresh: (c) => {
    c.beginPath();
    c.arc(10, 10.5, 5.6, -Math.PI * 0.35, Math.PI * 1.45);
    c.stroke();
    line(c, [13.2, 3.6, 13.7, 6.3, 11, 6.9]);
  },
  // Changes: a plus over a minus, as in a diff.
  diff: (c) => {
    line(c, [10, 3.8, 10, 10.2]);
    line(c, [6.8, 7, 13.2, 7]);
    line(c, [6.8, 14.6, 13.2, 14.6]);
  },
  // A goal: two rings round a centre dot (scope).
  target: (c) => {
    for (const r of [6.6, 3.6]) {
      c.beginPath();
      c.arc(10, 10, r, 0, Math.PI * 2);
      c.stroke();
    }
    c.beginPath();
    c.arc(10, 10, 1.1, 0, Math.PI * 2);
    c.fill();
  },
  // A workflow: two steps fanning into a third, as a small graph.
  flow: (c) => {
    for (const [x, y] of [[4.6, 5.5], [4.6, 14.5], [15.4, 10]]) {
      c.beginPath();
      c.arc(x, y, 2, 0, Math.PI * 2);
      c.stroke();
    }
    c.beginPath();
    c.moveTo(6.6, 5.5);
    c.lineTo(8, 5.5);
    c.arcTo(10, 5.5, 10, 7.5, 2);
    c.lineTo(10, 12.5);
    c.arcTo(10, 14.5, 8, 14.5, 2);
    c.lineTo(6.6, 14.5);
    c.stroke();
    line(c, [10, 10, 13.4, 10]);
  },
  // Effort: three rising bars, as a signal-strength meter.
  bars: (c) => {
    line(c, [5, 15.5, 5, 12]);
    line(c, [10, 15.5, 10, 8.5]);
    line(c, [15, 15.5, 15, 4.5]);
  },
  // Permission modes: asks first (a shield), decides itself (a shield with a check), only looks
  // (an eye), plans before acting (paused, as Claude Code's ⏸ plan mode).
  shield: (c) => shieldPath(c),
  "shield-check": (c) => {
    shieldPath(c);
    line(c, [7.4, 10.1, 9.3, 12, 12.7, 8.4]);
  },
  eye: (c) => {
    c.beginPath();
    c.moveTo(2.8, 10);
    c.quadraticCurveTo(10, 2.2, 17.2, 10);
    c.quadraticCurveTo(10, 17.8, 2.8, 10);
    c.closePath();
    c.stroke();
    c.beginPath();
    c.arc(10, 10, 2.3, 0, Math.PI * 2);
    c.stroke();
  },
  pause: (c) => {
    line(c, [7.5, 5.5, 7.5, 14.5]);
    line(c, [12.5, 5.5, 12.5, 14.5]);
  },
  // An agent whose CLI sleeps (resumes where it left off): a leaf, its stem at the lower left.
  leaf: (c) => {
    c.beginPath();
    c.moveTo(4.6, 15.4);
    c.bezierCurveTo(4.2, 8.6, 8.6, 4.4, 15.8, 4.2);
    c.bezierCurveTo(15.8, 11.4, 11.6, 15.8, 4.6, 15.4);
    c.closePath();
    c.stroke();
    line(c, [3.4, 16.6, 11.4, 8.6]);
  },
  // Shepherd's nightly dream: a crescent (SF's moon), opening to the upper right.
  moon: (c) => {
    c.beginPath();
    c.arc(10, 10.4, 6.4, 0.168, 4.544, false);
    c.arc(13.6, 6.8, 5.4, -2.616, 1.045, true);
    c.closePath();
    c.stroke();
  },
};

function shieldPath(c: CanvasRenderingContext2D) {
  c.beginPath();
  c.moveTo(10, 2.8);
  c.lineTo(15.8, 5);
  c.lineTo(15.8, 9.6);
  c.bezierCurveTo(15.8, 13.2, 13.4, 15.8, 10, 17.2);
  c.bezierCurveTo(6.6, 15.8, 4.2, 13.2, 4.2, 9.6);
  c.lineTo(4.2, 5);
  c.closePath();
  c.stroke();
}

export function Icon(props: { name: IconName; size?: number; tint: string; weight?: number }) {
  const size = () => props.size ?? 16;
  // Read through computeds: a caller's expression over a busy signal (an agent) redraws only when
  // what the icon shows changes.
  const color = computed(() => props.tint);
  const name = computed(() => props.name);
  const weight = computed(() => props.weight ?? 1.55);
  return (
    <Canvas
      style={{ pointerEvents: "none", width: size(), height: size() }}
      accessibilityElementsHidden
      draw={(cx, { width }) => {
        cx.scale(width / 20, width / 20);
        cx.strokeStyle = color();
        cx.fillStyle = color();
        cx.lineWidth = weight();
        cx.lineCap = "round";
        cx.lineJoin = "round";
        glyphs[name()](cx);
      }}
    />
  );
}

/** The harness's mark: a small rounded tile in its brand color with its glyph. */
export function ProviderMark(props: { provider: string; size?: number }) {
  const size = () => props.size ?? 18;
  const provider = computed(() => props.provider);
  return (
    <Canvas
      style={{ pointerEvents: "none", width: size(), height: size() }}
      accessibilityElementsHidden
      draw={(c, { width }) => {
        c.scale(width / 20, width / 20);
        const tile = (fill: string) => {
          roundRect(c, 0, 0, 20, 20, 5.2);
          c.fillStyle = fill;
          c.fill();
          // A hairline edge keeps dark tiles visible on dark surfaces.
          roundRect(c, 0.4, 0.4, 19.2, 19.2, 4.9);
          c.strokeStyle = tint("border");
          c.lineWidth = 0.8;
          c.stroke();
        };
        c.lineCap = "round";
        c.lineJoin = "round";
        switch (provider()) {
          case "claude": {
            tile("#d97757");
            c.strokeStyle = "#fff8f3";
            c.lineWidth = 1.9;
            for (let i = 0; i < 8; i++) {
              const a = (i * Math.PI) / 4 + Math.PI / 8;
              const r = i % 2 ? 5.6 : 6.6;
              line(c, [10 + Math.cos(a) * 1.6, 10 + Math.sin(a) * 1.6, 10 + Math.cos(a) * r, 10 + Math.sin(a) * r]);
            }
            break;
          }
          case "codex": {
            tile("#1c1c1f");
            c.strokeStyle = "#ffffff";
            c.lineWidth = 1.6;
            // A hexagonal knot.
            c.beginPath();
            for (let i = 0; i <= 6; i++) {
              const a = (i * Math.PI) / 3 + Math.PI / 6;
              const x = 10 + Math.cos(a) * 5.6;
              const y = 10 + Math.sin(a) * 5.6;
              if (i === 0) c.moveTo(x, y);
              else c.lineTo(x, y);
            }
            c.stroke();
            line(c, [7.6, 8.4, 9.6, 10, 7.6, 11.6]);
            line(c, [10.8, 12, 12.8, 12]);
            break;
          }
          case "agy": {
            tile("#3b78e7");
            c.strokeStyle = "#ffffff";
            c.lineWidth = 1.9;
            // An arch lifting off its two feet.
            c.beginPath();
            c.moveTo(5, 14.8);
            c.bezierCurveTo(7.3, 12.6, 7.4, 5.4, 10, 5.4);
            c.bezierCurveTo(12.6, 5.4, 12.7, 12.6, 15, 14.8);
            c.stroke();
            break;
          }
          case "pi": {
            tile("#5b5bd6");
            c.strokeStyle = "#ffffff";
            c.lineWidth = 1.8;
            line(c, [5, 7, 15, 7]);
            line(c, [8, 7, 7.4, 14.6]);
            c.beginPath();
            c.moveTo(12.4, 7);
            c.lineTo(12.4, 13);
            c.quadraticCurveTo(12.4, 14.6, 14.2, 14.4);
            c.stroke();
            break;
          }
          default: {
            tile("#3a3a3c");
            c.strokeStyle = "#ffffff";
            c.lineWidth = 1.7;
            line(c, [5.6, 7, 8.6, 10, 5.6, 13]);
            line(c, [10.4, 13.2, 14.4, 13.2]);
          }
        }
      }}
    />
  );
}

/** The brand colour each harness's glyph takes when it is active (selected, working, unread). */
export const PROVIDER_COLOR: Record<string, string> = { claude: "#d97757", codex: "#1d1d1f", pi: "#5b5bd6", agy: "#3b78e7", shell: "#6e6e73" };
/** On a dark ground, where those two would sink in (as ui/HarnessHero.tsx has them). */
const PROVIDER_DARK: Record<string, string> = { pi: "#8f8ff2", agy: "#78a7ff" };

/** A harness as a small line glyph, no tile: the sidebar's and header's mark (Alma's style).
 * `tone` "active" draws it in the harness's colour, else in the faint grey of a quiet row. */
export function ProviderGlyph(props: { provider: string; size?: number; active?: boolean }) {
  const size = () => props.size ?? 14;
  // Redrawn only when its CLI or color changes, not on every update of the agent it stands for.
  const provider = computed(() => props.provider);
  const color = computed(() => (props.active ? (props.provider === "codex" ? tint("foreground") : ((colorScheme() === "dark" ? PROVIDER_DARK[props.provider] : undefined) ?? PROVIDER_COLOR[props.provider] ?? tint("foreground"))) : tint("faint")));
  return (
    <Canvas
      style={{ pointerEvents: "none", width: size(), height: size() }}
      accessibilityElementsHidden
      draw={(c, { width }) => {
        c.scale(width / 20, width / 20);
        c.strokeStyle = color();
        c.fillStyle = color();
        c.lineCap = "round";
        c.lineJoin = "round";
        switch (provider()) {
          case "claude": {
            c.lineWidth = 2.1;
            for (let i = 0; i < 8; i++) {
              const a = (i * Math.PI) / 4 + Math.PI / 8;
              const r = i % 2 ? 7.4 : 8.6;
              line(c, [10 + Math.cos(a) * 1.8, 10 + Math.sin(a) * 1.8, 10 + Math.cos(a) * r, 10 + Math.sin(a) * r]);
            }
            break;
          }
          case "codex": {
            c.lineWidth = 1.8;
            c.beginPath();
            for (let i = 0; i <= 6; i++) {
              const a = (i * Math.PI) / 3 + Math.PI / 6;
              const x = 10 + Math.cos(a) * 8;
              const y = 10 + Math.sin(a) * 8;
              if (i === 0) c.moveTo(x, y);
              else c.lineTo(x, y);
            }
            c.stroke();
            line(c, [6.8, 7.6, 9.4, 10, 6.8, 12.4]);
            line(c, [11, 12.6, 13.6, 12.6]);
            break;
          }
          case "agy": {
            c.lineWidth = 2.3;
            // An arch lifting off its two feet.
            c.beginPath();
            c.moveTo(2.8, 16.2);
            c.bezierCurveTo(6.6, 13.2, 6.6, 3.8, 10, 3.8);
            c.bezierCurveTo(13.4, 3.8, 13.4, 13.2, 17.2, 16.2);
            c.stroke();
            break;
          }
          case "pi": {
            c.lineWidth = 2;
            line(c, [3.6, 5.6, 16.4, 5.6]);
            line(c, [7.6, 5.6, 6.8, 15.8]);
            c.beginPath();
            c.moveTo(12.8, 5.6);
            c.lineTo(12.8, 13.6);
            c.quadraticCurveTo(12.8, 15.8, 15.2, 15.4);
            c.stroke();
            break;
          }
          default: {
            c.lineWidth = 2;
            line(c, [4, 5.6, 8.6, 10, 4, 14.4]);
            line(c, [10.6, 14.6, 16, 14.6]);
          }
        }
      }}
    />
  );
}

/** Shepherd, the personal bot: the plush collie head of the app icon (the same shapes,
 * ui/shepherd.ts), acting out its state. Working, an ear twitches; done, it bobs; needing you,
 * its perked ears bob (still with Reduce Motion). `quiet` fades it, for a bot that isn't running. */
export function ShepherdAvatar(props: { size?: number; mood?: Mood; quiet?: boolean; /** What it has on today. */ wear?: Wear; /** Blinks now and then while it sits: only a large one, where it is looked at. */ blinks?: boolean }) {
  const size = () => props.size ?? 16;
  // A computed: callers pass moodOf(agent), which changes with every update of the agent; only a
  // new mood restarts its moves and draws it again.
  const mood = computed(() => props.mood ?? "sit");
  // Its moves play natively, as animated values the canvas reads while it draws: the head is
  // drawn once per mood, never again each frame (a redraw each frame blinked it).
  const motion = signal<ShepherdMotion | undefined>(undefined);
  effect(() => {
    const m = mood();
    if (reduced() || (m !== "work" && m !== "happy" && m !== "alert")) return motion.set(undefined);
    const played = moveShepherd(m);
    motion.set(played.motion);
    return () => played.stop();
  });
  // One value for all its blinks: it moves for a sixth of a second, and nothing is drawn between two.
  const lids = new AnimatedValue(1);
  effect(() => {
    if (!props.blinks || mood() !== "sit" || reduced() || lifecycle() !== "active") return;
    let t: ReturnType<typeof setTimeout>;
    const wait = () => (t = setTimeout(() => (void lids.keyframes([1, 0.08, 1], { duration: 170, easing: "easeInOut" }), wait()), 4000 + Math.random() * 5000));
    wait();
    return () => {
      clearTimeout(t);
      lids.set(1);
    };
  });
  return (
    <Canvas
      style={{ pointerEvents: "none", width: size(), height: size(), opacity: props.quiet ? 0.45 : 1 }}
      accessibilityElementsHidden
      draw={(c, { width }) => {
        c.scale(width / 512, width / 512);
        drawShepherd(c as any, pathOf, mood(), 0, width / 512, props.blinks && mood() === "sit" ? { blink: lids } : motion(), props.wear);
      }}
    />
  );
}

/** A mood's moves as looping animated values: each a sine sampled over one swing (as the phase
 * advanced before), working without end; done or needing you, a few seconds, ending at rest. */
function moveShepherd(m: Mood): { motion: ShepherdMotion; stop: () => void } {
  // One swing: the phase went 0.55 rad (0.35 needing you) every 60 ms.
  const period = Math.round(((2 * Math.PI) / (m === "alert" ? 0.35 : 0.55)) * 60);
  const iterations: number | "infinite" = m === "work" ? "infinite" : Math.max(1, Math.round(4000 / period));
  const SAMPLES = 16;
  const poses = Array.from({ length: SAMPLES + 1 }, (_, i) => shepherdPose(m, (2 * Math.PI * i) / SAMPLES));
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const channels: { key: keyof ShepherdMotion; at: (p: ReturnType<typeof shepherdPose>) => number }[] = [
    { key: "earUp", at: (p) => rad(p.earUp) },
    { key: "earFlop", at: (p) => rad(p.earFlop) },
    { key: "tilt", at: (p) => rad(p.tilt) },
    { key: "drop", at: (p) => p.drop },
  ];
  const motion: ShepherdMotion = {};
  const runs: { stop(): void }[] = [];
  for (const ch of channels) {
    const frames = poses.map(ch.at);
    // A part this mood doesn't move stays a number in the drawing.
    if (frames.every((v) => Math.abs(v - frames[0]) < 1e-6)) continue;
    const v = new AnimatedValue(frames[0]);
    const run = Animated.keyframes(v, { keyframes: frames, duration: period, easing: "linear", iterations, frameRate: 30 });
    void run.start();
    runs.push(run);
    motion[ch.key] = v;
  }
  return { motion, stop: () => runs.forEach((r) => r.stop()) };
}

/** Paper, snow or hearts past Shepherd, once: drawn by the canvas alone from one running value, and gone when
 * it ends. Nothing with Reduce Motion. */
export function Falls(props: { kind: Sprinkle; width: number; height: number; onDone: () => void }) {
  const kind = props.kind;
  const [width, height] = [props.width, props.height];
  const up = kind === "hearts";
  const p = new AnimatedValue(0);
  const bits = bitsOf(kind).map((b) => {
    const over = (outputRange: number[], inputRange = [b.from, b.until]) => p.interpolate({ inputRange, outputRange });
    return {
      ...b,
      px: over([b.x * width, b.to * width]),
      py: over(up ? [height - 8, 8] : [-8, height + 8]),
      alpha: over([0, 1, 1, 0], [b.from, b.from + 0.06, b.until - 0.14, b.until]),
      turn: b.turns ? over([0, b.turns * 2 * Math.PI]) : 0,
    };
  });
  const run = Animated.keyframes(p, { keyframes: [0, 1], duration: up ? 1500 : 5200, easing: "linear", iterations: 1 });
  let on = true;
  void run.start().then(() => on && props.onDone());
  cleanup(() => {
    on = false;
    run.stop();
  });
  return (
    <Canvas
      style={{ pointerEvents: "none", width, height }}
      accessibilityElementsHidden
      draw={(c) => {
        for (const b of bits) {
          c.save();
          c.translate(b.px, b.py);
          if (b.turn) c.rotate(b.turn as any);
          c.scale(b.size, b.size);
          c.globalAlpha = b.alpha as any;
          c.fillStyle = b.color;
          c.fill(pathOf(b.d));
          c.restore();
        }
      }}
    />
  );
}

/** Parsed once: the dog redraws each frame while it wags. */
const paths = new Map<string, Path2D>();
const pathOf = (d: string) => paths.get(d) ?? (paths.set(d, new Path2D(d)), paths.get(d)!);

/** The mood an agent's state puts Shepherd in. */
export function moodOf(a: Seen | undefined): Mood {
  return a ? MOODS[standingOf(a)] : "sleep";
}
const MOODS: Record<Standing, Mood> = { snoozed: "sleep", ended: "sleep", needs: "alert", paused: "sit", error: "sad", starting: "work", working: "work", waiting: "sit", new: "happy", idle: "sit" };
