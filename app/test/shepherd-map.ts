// Shepherd's own map, as the core read it once: a real one's size and tangle (34 blocks, 108 ties).
const B: [area: number, name: string, files: number, uses: number[]][] = [
  [0, "Window and menus", 7, [10, 2, 1, 8, 7, 5, 4, 9, 6]],
  [0, "Starting agents", 6, [10, 9, 8, 7]],
  [0, "Agent chat", 14, [8, 9, 10, 4, 0, 5, 3, 6, 1, 7]],
  [0, "Terminal pane", 3, [9, 8, 10]],
  [0, "Files and git panes", 4, [10, 8, 9]],
  [0, "Shepherd views", 3, [10, 9, 8, 2, 0]],
  [0, "Swarm views", 1, [9, 8, 10]],
  [0, "Settings window", 5, [9, 8, 10, 2, 1, 0]],
  [1, "App state", 12, [9, 10]],
  [1, "Core client", 1, []],
  [1, "Mac UI kit", 20, [9, 8]],
  [2, "Phone screens", 8, [13, 12, 14]],
  [2, "Phone UI kit", 15, []],
  [2, "Phone state", 3, [14, 12]],
  [2, "Phone link", 12, []],
  [3, "Mac core", 4, [25, 19, 16, 24, 26, 18, 17, 27, 28, 21]],
  [3, "Core methods", 4, [19, 20, 23, 24, 22, 26]],
  [3, "ade command", 2, [20, 21]],
  [3, "Translator", 1, [26]],
  [4, "Agent manager", 1, [24, 23, 25, 26, 22, 20, 21]],
  [4, "Shepherd bot", 3, [26]],
  [4, "Swarms", 1, [24, 20, 26]],
  [4, "Worktrees and git", 5, [26]],
  [5, "CLI launchers", 9, [22, 25, 24, 26]],
  [5, "Transcripts", 13, [23, 26]],
  [5, "Terminal host client", 1, []],
  [5, "Core storage", 4, [20, 22]],
  [6, "Machine hub", 2, [19, 16, 30, 29, 26]],
  [6, "Phone host", 2, [16, 30, 29, 26]],
  [6, "Machine daemon", 3, [26, 30, 19, 16, 17, 21]],
  [6, "Secure link", 9, [26]],
  [7, "Relay server", 20, []],
  [7, "Packaging and install", 10, [10]],
  [7, "Manual probes", 2, []],
];
/** Ties the map tells of and no import shows. */
const TOLD: [number, number][] = [[9, 15], [14, 31], [14, 28], [28, 27], [30, 31], [32, 15], [32, 29], [32, 31], [33, 15]];
const AREAS = ["Mac app screens", "Mac app foundations", "iPhone app", "Core entry points", "Agents", "CLI adapters", "Other machines", "Relay and delivery"];
const id = (n: string) => n.toLowerCase().replace(/ /g, "-");
export const SHEPHERD = {
  state: "map", git: true, file: "ARCHITECTURE.md", inside: "", title: "Shepherd", intro: "",
  areas: AREAS.map((name) => ({ name, text: `The part called ${name}.` })),
  blocks: B.map(([a, name, files, uses], i) => ({ id: id(name), area: AREAS[a]!, name, purpose: `What ${name} is for.`, paths: [`src/${id(name)}/**`], decisions: [], files, uses: TOLD.filter(([x]) => x === i).map(([, u]) => ({ id: id(B[u]![1]), name: B[u]![1], why: "over a wire" })), links: uses.map((u) => ({ id: id(B[u]![1]), file: `src/${id(name)}/main.ts` })) })),
  problems: [],
  touched: ["agent-chat", "app-state", "agent-manager"].filter((x) => B.some((b) => id(b[1]) === x)).map((x, i) => ({ id: x, add: 120 - i * 30, del: 8 + i, files: [{ path: `src/${x}/main.ts`, add: 120 - i * 30, del: 8 + i, state: "changed" }] })),
  outside: [], removed: [],
};
