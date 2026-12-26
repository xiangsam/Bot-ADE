// The app with two Macs already paired, "Studio" and "Laptop" (a fake one: test/fake-mac.ts).
import { mount, View } from "nsh";
import { installFakeMac } from "./fake-mac";
import { Controls } from "./Controls";

installFakeMac({ paired: true, two: true });

void import("../src/App").then(({ App }) =>
  mount(() => (
    <View class="flex-1">
      <View class="flex-1">
        <App />
      </View>
      <Controls />
    </View>
  )),
);
