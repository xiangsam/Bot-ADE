// The app on a busy day, all of the window: for pictures of its styles (no strip of test buttons).
import { mount } from "nsh";
import { calls, fakes, installFakeMac } from "./fake-mac";

installFakeMac({ paired: true, crowded: true });
setTimeout(() => {
  fakes.Studio?.leaderNews();
  fakes.Studio?.mainAsks();
  // (A question as tall as they come; its answer brings another as tall.)
  const options = [{ label: "Europe", detail: "Most of the machines are there; the move takes a night.", keys: ["1"] }, { label: "US", detail: "Fewer machines, and the new certificates are ready.", keys: ["2"] }, { label: "Both at once", detail: "Quicker, with nothing to go back to.", keys: ["3"] }, { label: "Neither yet", keys: ["4"] }];
  const ask = (id: string, question: string) => fakes.Studio?.set("a1", { state: "blocked", prompt: { id, question, options } as never });
  ask("first", "Which region first, now that the relay has to move before the certificates run out and both of them have room for it?");
  const t = setInterval(() => {
    if (!calls().some((c) => c.m === "agents.keys")) return;
    clearInterval(t);
    ask("second", "And which one after that, once the first has run for a day and the old machines can be given back to their owners?");
  }, 200);
}, 1200);
void Promise.all([import("../src/App"), import("../src/ui/glass")]).then(([{ App }, { setLook }]) => {
  setLook("glass");
  mount(() => <App />);
});
