// The app on a busy day, all of the window: for pictures of its styles (no strip of test buttons).
import { mount } from "nsh";
import { fakes, installFakeMac } from "./fake-mac";

installFakeMac({ paired: true, crowded: true });
setTimeout(() => {
  fakes.Studio?.leaderNews();
  fakes.Studio?.mainAsks();
  // (A question as tall as they come.)
  fakes.Studio?.set("a1", { prompt: { question: "Which region first, now that the relay has to move before the certificates run out and both of them have room for it?", options: [{ label: "Europe", detail: "Most of the machines are there; the move takes a night.", keys: ["1"] }, { label: "US", detail: "Fewer machines, and the new certificates are ready.", keys: ["2"] }, { label: "Both at once", detail: "Quicker, with nothing to go back to.", keys: ["3"] }, { label: "Neither yet", keys: ["4"] }] } });
}, 1200);
void Promise.all([import("../src/App"), import("../src/ui/glass")]).then(([{ App }, { setLook }]) => {
  setLook("glass");
  mount(() => <App />);
});
