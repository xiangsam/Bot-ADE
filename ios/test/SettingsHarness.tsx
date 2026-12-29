// Settings as on a device that has notifications and the lock screen's card (a test runner has neither).
import { mount, Text, View } from "nsh";
import { Button } from "nsh/base";
import { fakes, installFakeMac } from "./fake-mac";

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
      <Button accessibilityLabel="Play answered on the Mac" class="h-[2px]" onPress={() => fakes.Studio?.set("a2", { state: "done", prompt: null, unread: true })} />
      <Text class="absolute text-[1px] opacity-0">{`wants: ${JSON.stringify(notify.wants())}`}</Text>
      <Text class="absolute text-[1px] opacity-0">{`badge: ${notify.badge() ?? "-"}`}</Text>
    </View>
  ));
});
