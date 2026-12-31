// The app on a busy day, all of the window: for pictures of its styles (no strip of test buttons).
import { mount } from "nsh";
import { fakes, installFakeMac } from "./fake-mac";

installFakeMac({ paired: true, crowded: true });
setTimeout(() => fakes.Studio?.leaderNews(), 1200);
void Promise.all([import("../src/App"), import("../src/ui/glass")]).then(([{ App }, { setLook }]) => {
  setLook("glass");
  mount(() => <App />);
});
