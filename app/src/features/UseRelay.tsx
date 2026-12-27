// "Use relay.example.net:7440": the relay this Mac knows already, offered under an empty address.
import { Text } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { tr } from "../lib/i18n";

export function UseRelay(props: { relay: string; onPress: () => void }) {
  const text = () => tr("Use %{relay}", { relay: props.relay });
  const short = () => tr("Use %{relay}", { relay: props.relay.replace(/^https?:\/\//, "") });
  return (
    <BaseButton onPress={() => props.onPress()} accessibilityLabel={text()} tooltip={text()} class="self-start rounded-[4px] focus-visible:outline-2 focus-visible:outline-ring">
      <Text class="text-[11px] text-primary" style={{ numberOfLines: 1 }}>{short()}</Text>
    </BaseButton>
  );
}
