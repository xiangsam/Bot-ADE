import { expect, open, test, type App } from "nsh/test";
import { isLoopback, readAddress, shownAddress, type WebPage } from "./src/lib/web";

const OPTS = { platform: "macos", width: 1280, height: 780 } as const;
const read = (app: App, k: string) => JSON.parse(app.texts().find((t) => t.startsWith(`${k}: `))!.slice(k.length + 2));
const pick = async (app: App, title: string) => {
  await app.waitUntil(() => app.texts().includes(title));
  await app.press(`text:${title} >> nth=0`);
};

test("what is typed: a port, an address, a page of the project; nothing else", () => {
  const files = ["docs/index.html", "a.ts"];
  expect(readAddress("3000")).toEqual({ url: "http://localhost:3000" });
  expect(readAddress(" :3000/cart?x=1 ")).toEqual({ url: "http://localhost:3000/cart?x=1" });
  expect(readAddress("localhost:5173/a")).toEqual({ url: "http://localhost:5173/a" });
  expect(readAddress("192.168.1.4:80")).toEqual({ url: "http://192.168.1.4:80" });
  expect(readAddress("example.com/docs")).toEqual({ url: "https://example.com/docs" });
  expect(readAddress("https://example.com")).toEqual({ url: "https://example.com" });
  expect(readAddress("./docs/index.html", files)).toEqual({ path: "docs/index.html" });
  expect(["localhost.", "[::ffff:127.0.0.1]", "a.b.localhost", "127.1.2.3"].map((h) => isLoopback(`http://${h}:3000/`))).toEqual([true, true, true, true]);
  expect(isLoopback("http://localhost.example.com")).toBe(false);
  for (const bad of ["", "  ", "hello", "how do I", "99999", "file:///etc/passwd", "javascript:alert(1)"]) expect([bad, readAddress(bad, files)]).toEqual([bad, null]);
});

test("the address shown is the machine's, whatever port it comes through; a project's page is its path", () => {
  const p = (x: Partial<WebPage>): WebPage => ({ target: { url: "http://localhost:3000" }, state: "shown", n: 1, ...x });
  expect(shownAddress(p({ at: "http://localhost:54021/cart", ports: { "54021": 3000 } }))).toBe("localhost:3000/cart");
  expect(shownAddress(p({ src: "http://localhost:3000/" }))).toBe("localhost:3000");
  expect(shownAddress(p({ at: "https://example.com/a?b" }))).toBe("example.com/a?b");
  expect(shownAddress(p({ target: { path: "docs/a b.html" }, src: "http://localhost:61000/__shepherd/KEY/docs/a%20b.html" }))).toBe("docs/a b.html");
  expect(shownAddress(p({ target: { path: "docs/a.html" }, src: "http://localhost:61000/__shepherd/KEY/docs/a.html", at: "http://localhost:61000/docs/b.html" }))).toBe("docs/b.html");
});

test("the start page: the project's servers first, a press opens one; the same on another machine", async () => {
  const app = await open("test/BrowserHarness.tsx", OPTS);
  await pick(app, "Fix the login form");
  await app.press("label:Show Browser");
  await app.waitFor("text:localhost:3000");
  const texts = app.texts();
  expect(texts.indexOf("localhost:3000")).toBeLessThan(texts.indexOf("Also running on this Mac"));
  expect(texts.indexOf("Also running on this Mac")).toBeLessThan(texts.indexOf("localhost:8080"));
  await app.press("label:Open localhost:3000");
  await app.waitUntil(() => read(app, "page")?.state === "shown");
  expect(read(app, "opens").at(-1)).toEqual({ id: "a1", url: "http://localhost:3000" });
  // Another pane takes its place, and it comes back on its page.
  await app.press("label:Show Files");
  expect(app.shows("label:Browser width")).toBe(false);
  await app.press("label:Show Browser");
  expect(read(app, "page").state).toBe("shown");

  await pick(app, "Port the parser");
  await app.waitFor("text:Also running on buildbox");
  await app.press("Play taken");
  await app.press("label:Open localhost:3000");
  await app.waitUntil(() => read(app, "page")?.state === "shown");
  expect(app.texts().some((t) => t === "Port 8000 is in use on this Mac. If this page calls it, it reaches this Mac, not buildbox.")).toBe(true);
  await app.press("label:Dismiss");
  expect(app.texts().some((t) => t.startsWith("Port 8000 is in use"))).toBe(false);
  // The web view is at this Mac's port; the address and what is asked for next are the machine's.
  await app.press("Play went to cart");
  expect(app.value("label:Address on buildbox")).toBe("localhost:3000/cart?x=1");
  await app.press("Play went to other port");
  await app.waitUntil(() => read(app, "opens").at(-1).url === "http://localhost:8000/admin");
  await app.press("Play offline");
  await app.waitFor("text:The page opens again when the machine is back.");
  expect(app.shows("label:Running Servers")).toBe(false);
  await app.press("Play online");
  await app.waitUntil(() => !app.shows("text:The page opens again when the machine is back."));
});

test("each agent comes back to its own page; a server that goes away is waited for", async () => {
  const app = await open("test/BrowserHarness.tsx", OPTS);
  await pick(app, "Fix the login form");
  await app.press("label:Show Browser");
  await app.press("label:Open localhost:3000");
  await app.waitFor("label:Web page");
  await app.press("Play went to cart");
  await pick(app, "Port the parser");
  await app.waitFor("text:localhost:8000");
  await app.press("label:Open localhost:8000");
  await app.waitFor("label:Web page");
  await pick(app, "Fix the login form");
  expect(app.value("label:Address")).toBe("localhost:18473/cart?x=1");
  await app.press("Play dropped");
  await app.waitFor("text:Nothing answers at localhost:18473 on this Mac");
  const asked = read(app, "opens").length;
  await app.waitUntil(() => read(app, "page")?.state === "shown", { timeout: 8000 });
  expect(read(app, "opens").slice(asked)).toEqual([{ id: "a1", url: "http://localhost:18473/cart?x=1" }]);
});

test("a server not up yet: said, and opened by itself once it answers; a typed port; an old core's reason", async () => {
  const app = await open("test/BrowserHarness.tsx", OPTS);
  await pick(app, "Port the parser");
  await app.press("label:Show Browser");
  await app.waitFor("text:localhost:3000");
  await app.type("label:Address on buildbox", "4000");
  await app.keyboard.press("Enter");
  await app.waitFor("text:Nothing answers at localhost:4000 on buildbox");
  await app.press("Play server up");
  await app.waitUntil(() => read(app, "page")?.state === "shown", { timeout: 8000 });
  await app.press("Play old core");
  await app.type("label:Address on buildbox", "3000");
  await app.keyboard.press("Enter");
  await app.waitFor("text:Update Shepherd's core on buildbox to see its pages here.");
  await app.press("label:Running Servers");
  await app.waitFor("text:Running in this project");
});
