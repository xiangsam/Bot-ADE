// A hover hint as the toolbar buttons show theirs: nsh's `tooltip` shows the element it is given
// as it is, so plain text needs this bubble to show at all.
import { Text } from "nsh";
import { Tooltip } from "nsh/base";

/** The bubble for `tooltip={tip(text)}`; none when there is no text. */
export function tip(text: string | null | undefined | false, placement: "top" | "bottom" = "top") {
  if (!text) return undefined;
  return (
    <Tooltip placement={placement} delay={300} class="max-w-[300px] rounded-[6px] border border-border bg-popover px-2 py-[3px] shadow-md">
      <Text class="text-[11px] leading-[15px] text-foreground">{text}</Text>
    </Tooltip>
  );
}
