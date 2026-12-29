// The app with a Mac whose Shepherd has workers at it, and the user agents of their own (test/fake-mac.ts, `crowded`).
// No strip of controls: also what the pictures are taken of.
import { mount, View } from "nsh";
import { installFakeMac } from "./fake-mac";

installFakeMac({ paired: true, crowded: true });

void import("../src/App").then(({ App }) =>
  mount(() => (
    <View class="flex-1">
      <App />
    </View>
  )),
);
