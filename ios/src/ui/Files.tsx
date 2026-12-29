// Files a message carried, as the composer's chips: an icon and the name, not the raw path.
import { Text, View } from "nsh";
import { fileName } from "../lib/attached";
import { Icon } from "./Icon";
import { tint } from "./theme";
import { type } from "./type";

export function FileChips(props: { files: string[] }) {
  return (
    <View class="max-w-[85%] flex-row flex-wrap justify-end gap-2">
      <Each of={props.files} key="index">
        {(p) => (
          <View class="min-h-[28px] flex-row items-center gap-2 rounded-full bg-bubble px-3" accessible accessibilityLabel={`File ${fileName(p())}`}>
            <Icon name="doc" size={12} tint={tint("muted-foreground")} />
            <Text class={`${type.note} max-w-[200px] text-bubble-foreground`} style={{ numberOfLines: 1 }}>
              {fileName(p())}
            </Text>
          </View>
        )}
      </Each>
    </View>
  );
}
