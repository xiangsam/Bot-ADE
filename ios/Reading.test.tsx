// Finding one's way in a chat: who waits first on Home, a question further up, a worker's routine news as a line, and
// where the reader left off (ui/place.ts).
import { expect, open, test, type App } from "nsh/test";

/** The strip of controls takes some 340 pt of it: what is left for the app is a phone's. */
const TALL = 1180;
const inSight = (app: App, sel: string) => {
  const l = app.shows(sel) ? app.layout(sel) : undefined;
  return !!l && !l.clipped && l.y > 0 && l.y < TALL;
};
const day = async () => {
  const app = await open("test/PairedHarness.tsx", { width: 390, height: TALL });
  await app.waitFor("label:Connected to Studio");
  await app.press("Play a long day");
  await app.press("label:/^app, Project thread/");
  await app.waitFor("text:Part 13 is tidy.");
  return app;
};

test("Home begins with who waits and for what, whichever side shows; each opens from there, the rest are a press away", async () => {
  const app = await open("test/CrewHarness.tsx", { width: 390, height: TALL });
  await app.waitFor("label:Who needs you");
  for (const side of ["Agents", "Threads"]) {
    await app.press(`label:/^${side}(, needs you)?$/`);
    expect(app.shows("text:Which region first?")).toBe(true);
    expect(app.count("label:Ship relay 1.4, Needs you")).toBe(1);
    // Said once: no dot on the side.
    expect(app.shows(`label:${side}`)).toBe(true);
  }
  await app.press("label:Ship relay 1.4, Needs you");
  await app.waitFor("label:The agent asks");
});

test("a question behind later news has a line over the field that leads to it, and is gone while it is in sight", async () => {
  const app = await day();
  await app.waitFor("label:/^Waits for you: which plan leads the page/");
  expect(inSight(app, "label:/^Option B: Solo/")).toBe(false);
  await app.press("label:/^Waits for you/");
  await app.waitUntil(() => inSight(app, "label:/^Option B: Solo/"));
  await app.waitUntil(() => !app.shows("label:/^Waits for you/"));
  await app.press("label:/^Option B: Solo/");
  await app.waitFor("text:You chose B: Solo");
  // Answered, it isn't pointed at from the end either.
  await app.press("label:/^Latest Messages/");
  await app.wait(600);
  expect(app.shows("label:/^Waits for you/")).toBe(false);
});

test("a worker's routine news is one line; a press shows its steps and leads to the worker", async () => {
  const app = await day();
  expect(app.texts().some((t) => /finished its turn/.test(t))).toBe(false);
  expect(app.shows("text:Look at part 13")).toBe(false);
  await app.press("label:Tidy part 13 finished. Show its steps");
  await app.waitFor("text:Look at part 13");
  await app.press("label:Open Worker");
  await app.waitFor("text:/^Claude Code · Studio/");
});

test("left scrolled up, a chat opens there again; with more said since, where that begins, under New", async () => {
  const app = await day();
  await app.scroll("text:Part 13 is tidy.", -500);
  await app.wait(400);
  const top = () => app.texts().map((t) => /^Part (\d+) is tidy/.exec(t)?.[1]).filter((n) => n && inSight(app, `text:Part ${n} is tidy.`)).map(Number)[0];
  const was = top();
  expect(was !== undefined && was < 11).toBe(true);
  await app.press("label:Home");
  await app.press("label:/^app, Project thread/");
  await app.waitUntil(() => app.shows(`text:Part ${was} is tidy.`));
  await app.wait(400);
  expect(top()).toBe(was);
  expect(app.shows("label:New since you were here")).toBe(false);
  // Its end seen, then left: what comes meanwhile is new.
  await app.press("label:/^Latest Messages/");
  await app.waitUntil(() => inSight(app, "text:Part 13 is tidy."));
  await app.wait(300);
  await app.press("label:Home");
  await app.press("Play news while away");
  await app.press("label:/^app, Project thread/");
  await app.waitFor("label:New since you were here");
  await app.waitUntil(() => inSight(app, "label:New since you were here"));
  expect(inSight(app, "text:/^Later part 0/")).toBe(true);
  // Read: the next time it opens at its end.
  await app.press("label:/^Latest Messages/");
  await app.wait(600);
  await app.press("label:Home");
  await app.press("label:/^app, Project thread/");
  await app.waitUntil(() => inSight(app, "text:/^Later part 7/"));
  expect(app.shows("label:New since you were here")).toBe(false);
  // Only ids are kept, no words.
  expect(app.storage().places).not.toContain("tidy");
});

/** The first part in sight, of "Part 3 is tidy." or "Later part 3 is tidy.". */
const topOf = (app: App, name: string) => {
  const re = new RegExp(`^${name} (\\d+) is tidy`);
  return app.texts().map((t) => re.exec(t)?.[1]).filter((n) => n && inSight(app, `text:/^${name} ${n} is tidy/`)).map(Number)[0];
};
const NEW = "label:New since you were here";
/** Up to one part, and the page at rest. */
const upTo = async (app: App) => {
  await app.scroll("text:Part 13 is tidy.", -500);
  await app.wait(400);
  return topOf(app, "Part")!;
};
const reopen = (app: App) => app.press("label:/^app, Project thread/");

test("a question settled in other words is put away from the line, or where it stands", async () => {
  const app = await day();
  await app.waitFor("label:/^Waits for you: which plan leads the page/");
  await app.press("label:Mark as Answered >> nth=1");
  await app.waitUntil(() => !app.shows("label:/^Waits for you/"));
  await app.waitFor("text:/\"bot2:1f2e:0\"/");
  // Not back after a look elsewhere.
  await app.press("label:Home");
  await reopen(app);
  await app.wait(600);
  expect(app.shows("label:/^Waits for you/")).toBe(false);
});

test("of what is new, only what was in sight is read", async () => {
  const app = await day();
  await app.wait(300);
  await app.press("label:Home");
  await app.press("Play news while away");
  await reopen(app);
  await app.waitUntil(() => app.shows(NEW) && inSight(app, NEW));
  await app.wait(500);
  expect(inSight(app, "text:/^Later part 7/")).toBe(false);
  await app.press("label:Home");
  await app.press("Play one more in app");
  await reopen(app);
  await app.waitUntil(() => app.shows(NEW) && inSight(app, NEW));
  await app.wait(400);
  // From the first one not seen, not over the last.
  const first = topOf(app, "Later part");
  expect(first !== undefined && first > 0 && first < 7).toBe(true);
  expect(inSight(app, "text:/^Extra 1/")).toBe(false);
});

test("a step that comes while one is away doesn't lose the place", async () => {
  const app = await day();
  const was = await upTo(app);
  await app.press("label:Home");
  await app.press("Play a step in app");
  await reopen(app);
  await app.wait(600);
  expect(topOf(app, "Part")).toBe(was);
  expect(app.shows(NEW)).toBe(false);
});

test("an answer that is slow to come finds the place kept, and moves no one who reads", async () => {
  const app = await day();
  const was = await upTo(app);
  await app.press("Play chats open slowly");
  await app.press("label:Home");
  await reopen(app);
  // There from what is held, before the answer.
  await app.wait(400);
  expect(topOf(app, "Part")).toBe(was);
  await app.wait(1600);
  expect(topOf(app, "Part")).toBe(was);
  await app.press("label:/^Latest Messages/");
  await app.waitUntil(() => inSight(app, "text:Part 13 is tidy."));
  await app.wait(400);
  await app.press("label:Home");
  await app.press("Play news while away");
  await reopen(app);
  // Reading further up before it came: "New" is there, further down.
  await app.waitFor("text:Part 13 is tidy.");
  await app.wait(200);
  await app.scroll("text:Part 13 is tidy.", -500);
  const at = topOf(app, "Part");
  await app.wait(2000);
  expect(topOf(app, "Part")).toBe(at);
  expect(app.shows(NEW) && inSight(app, NEW)).toBe(false);
});

test("a place on an earlier page is fetched, and so is where news began when it is more than a page", async () => {
  const app = await day();
  await app.press("Play short pages");
  const was = await upTo(app);
  await app.press("label:Home");
  const { places } = app.storage();
  // Opened by a new app, which holds the last page alone.
  const again = await open("test/PairedHarness.tsx", { width: 390, height: TALL, storage: { places } });
  await again.waitFor("label:Connected to Studio");
  await again.press("Play a long day");
  await again.press("Play short pages");
  await reopen(again);
  await again.waitUntil(() => topOf(again, "Part") === was);
  await again.press("label:/^Latest Messages/");
  await again.waitUntil(() => inSight(again, "text:Part 13 is tidy."));
  await again.wait(400);
  await again.press("label:Home");
  await again.press("Play news while away");
  await reopen(again);
  await again.waitUntil(() => again.shows(NEW) && inSight(again, NEW));
  expect(inSight(again, "text:/^Later part 0/")).toBe(true);
});

test("news stays folded as the next turn begins, until that has something to show", async () => {
  const app = await day();
  await app.press("Play app works");
  await app.waitFor("text:/Shepherd · Working/");
  await app.wait(200);
  expect(app.shows("text:Look at part 13")).toBe(false);
  expect(app.shows("label:Tidy part 13 finished. Show its steps")).toBe(true);
});

test("with several Macs, what is new in the main chat may be another's, and come later", async () => {
  const first = await open("test/TwoMacsHarness.tsx", { width: 390, height: TALL });
  await first.waitFor("label:/Connected to/");
  await first.press("label:/^Shepherd, /");
  await first.waitFor("text:/Which option do you want next/");
  await first.wait(500);
  await first.press("label:Home");
  const { places } = first.storage();
  const app = await open("test/TwoMacsHarness.tsx", { width: 390, height: TALL, storage: { places } });
  await app.waitFor("label:/Connected to/");
  await app.press("Play a slow Laptop's news");
  await app.press("label:/^Shepherd, /");
  await app.waitUntil(() => app.shows(NEW) && inSight(app, NEW));
  expect(inSight(app, "text:/^Laptop news 0/")).toBe(true);
});

test("who waits says why it stopped, and stays through a short drop", async () => {
  const app = await open("test/PairedHarness.tsx", { width: 390, height: TALL });
  await app.waitFor("label:Connected to Studio");
  await app.press("Play app fails");
  await app.waitFor("text:The user_id file is missing");
  expect(app.shows("label:app, Needs you")).toBe(false);
  expect(app.shows("label:/^app, (Stopped|Error|Failed)/")).toBe(true);
  const y = app.layout("label:/^Shepherd, /")!.y;
  await app.press("Play a short drop");
  for (let i = 0; i < 12; i++) {
    await app.wait(100);
    expect(app.layout("label:/^Shepherd, /")!.y).toBe(y);
  }
});

test("opened before the link is back, a chat still says what is new once it answers", async () => {
  for (const [row, first] of [["label:/^app, Project thread/", "text:/^Later part 0/"], ["label:/^Shepherd, /", "text:/^Studio news 0/"]] as const) {
    const app = await day();
    await app.wait(300);
    await app.press("label:Home");
    // Both read to their ends, and held.
    await app.press("label:/^Shepherd, /");
    await app.waitFor("text:All quiet across your projects.");
    await app.wait(400);
    await app.press("label:Home");
    await app.press("Play news out of reach");
    await app.press(row);
    await app.wait(300);
    expect(app.shows(first)).toBe(false);
    await app.waitUntil(() => app.shows(NEW) && inSight(app, NEW));
    expect(inSight(app, first)).toBe(true);
  }
});

test("a question that isn't loaded is put away under its whole name", async () => {
  // (A low window: a tall one fetches back to the question by itself, to fill its page.)
  const app = await open("test/PairedHarness.tsx", { width: 390, height: 844 });
  await app.waitFor("label:Connected to Studio");
  await app.press("Play a long day");
  await app.press("Play short pages");
  await reopen(app);
  await app.waitFor("label:/^A question further up waits for you/");
  await app.press("label:Mark as Answered");
  await app.waitFor("text:/^marked: .*\"bot2:1f2e:0\"/");
  await app.waitUntil(() => !app.shows("label:/waits for you/"));
});

test("what was seen last taken back on the Mac, a chat opens at its end, not with all of it new", async () => {
  const app = await day();
  await app.wait(300);
  await app.press("label:Home");
  await app.press("Play app is rewound");
  await reopen(app);
  await app.waitUntil(() => app.shows("text:Again, from there.") && inSight(app, "text:Again, from there."));
  await app.wait(500);
  expect(inSight(app, "text:Again, from there.")).toBe(true);
  expect(app.shows(NEW)).toBe(false);
});

test("half read and opened again, New stays where it stands when a slow answer comes", async () => {
  const app = await day();
  await app.wait(300);
  await app.press("label:Home");
  await app.press("Play news while away");
  await reopen(app);
  await app.waitUntil(() => app.shows(NEW) && inSight(app, NEW));
  await app.wait(500);
  await app.press("label:Home");
  await app.press("Play chats open slowly");
  await reopen(app);
  await app.waitUntil(() => app.shows(NEW) && inSight(app, NEW));
  await app.wait(400);
  const first = topOf(app, "Later part");
  const y = app.layout(NEW)!.y;
  await app.wait(2200);
  expect(topOf(app, "Later part")).toBe(first);
  expect(app.layout(NEW)!.y).toBe(y);
});

test("the last message seen is another Mac's that is away now: what is new of the others is still said", async () => {
  const first = await open("test/TwoMacsHarness.tsx", { width: 390, height: TALL });
  await first.waitFor("label:/Connected to/");
  await first.press("label:/^Shepherd, /");
  await first.waitFor("text:/Which option do you want next/");
  await first.wait(500);
  await first.press("label:Home");
  const { places } = first.storage();
  const app = await open("test/TwoMacsHarness.tsx", { width: 390, height: TALL, storage: { places } });
  await app.waitFor("label:/Connected to/");
  await app.press("Play Studio's news, Laptop away");
  await app.press("label:/^Shepherd, /");
  await app.waitUntil(() => app.shows(NEW) && inSight(app, NEW));
  expect(inSight(app, "text:/^Studio news 0/")).toBe(true);
});
