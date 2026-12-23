// What a message answers, above its text: a bar and two lines at most of the quoted message.
import { Text, View } from "nsh";

export function QuoteBlock(props: { text: string }) {
  return (
    <View class="border-l-2 border-primary/60 pl-2.5" accessible accessibilityLabel={`In reply to: ${props.text}`}>
      <Text class="text-[13px] leading-[18px] text-muted-foreground" style={{ numberOfLines: 2 }}>{props.text.replace(/`([^`]+)`/g, "$1")}</Text>
    </View>
  );
}
