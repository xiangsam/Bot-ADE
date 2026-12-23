// Files a message carried, as the composer's chips: an icon and the name, not the raw path.
import { Text, View } from "nsh";
import { fileName } from "../lib/attached";
import { Icon } from "./Icon";
import { tint } from "./theme";

export function FileChips(props: { files: string[] }) {
  return (
    <View class="max-w-[85%] flex-row flex-wrap justify-end gap-1.5">
      <Each of={props.files} key="index">
        {(p) => (
          <View class="h-[28px] flex-row items-center gap-1.5 rounded-[9px] bg-bubble px-2.5" accessible accessibilityLabel={`File ${fileName(p())}`}>
            <Icon name="doc" size={14} tint={tint("muted-foreground")} />
            <Text class="max-w-[200px] text-[13px] text-bubble-foreground" style={{ numberOfLines: 1 }}>
              {fileName(p())}
            </Text>
          </View>
        )}
      </Each>
    </View>
  );
}
