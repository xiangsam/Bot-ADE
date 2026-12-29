// Settings as on a device that has notifications and the lock screen's card (a test runner has neither).
import { mount, Text, View } from "nsh";
import { installFakeMac } from "./fake-mac";

installFakeMac({ paired: true, both: true } as never);

void Promise.all([import("../src/App"), import("../src/platform/notify")]).then(([{ App }, notify]) => {
  setTimeout(() => {
    notify.allowed.set("granted");
    notify.cardSupport.set("on");
    notify.setWants({ on: true, done: true });
  }, 300);
  mount(() => (
    <View class="flex-1">
      <App />
      <Text class="absolute text-[1px] opacity-0">{`wants: ${JSON.stringify(notify.wants())}`}</Text>
    </View>
  ));
});
