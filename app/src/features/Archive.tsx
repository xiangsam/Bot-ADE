// Archived sessions: what was put away, and a way to bring each one back.
import { Scroll, signal, Text, View } from "nsh";
import { Dialog, Input } from "nsh/base";
import { PROVIDER_LABEL } from "../lib/core";
import { relativeTime, shortPath } from "../lib/format";
import { archived, isArchiveOpen, restoreArchived, setArchiveOpen, type ArchivedAgent } from "../store";
import { Button } from "../ui/Button";
import { Icon, ProviderGlyph } from "../ui/Icon";
import { tint } from "../ui/theme";

const label = (a: ArchivedAgent) => PROVIDER_LABEL[a.provider] ?? "Agent";
const titleOf = (a: ArchivedAgent) => a.title || `${label(a)} session`;

function ArchivedRow(props: { item: () => ArchivedAgent }) {
  const busy = signal(false);
  const restore = async () => {
    busy.set(true);
    await restoreArchived(props.item().id);
    busy.set(false);
  };
  return (
    <View class="flex-row items-center gap-3 rounded-[8px] px-2.5 py-2">
      <ProviderGlyph provider={props.item().provider} size={16} active />
      <View class="min-w-0 flex-1">
        <Text class="text-[13px] text-foreground" style={{ numberOfLines: 1 }}>
          {titleOf(props.item())}
        </Text>
        <Text class="text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>
          {`${label(props.item())} · ${shortPath(props.item().cwd)} · archived ${relativeTime(props.item().archivedMs)}`}
        </Text>
      </View>
      <Button
        label={busy() ? "Restoring…" : props.item().sessionId ? "Resume" : "Reopen"}
        size="small"
        disabled={busy()}
        accessibilityLabel={`Restore ${titleOf(props.item())}`}
        onPress={restore}
      />
    </View>
  );
}

export function ArchiveDialog() {
  const query = signal("");
  const list = () => {
    const q = query().trim().toLowerCase();
    return archived().filter((a) => !q || `${a.title ?? ""} ${a.cwd} ${a.provider}`.toLowerCase().includes(q));
  };
  return (
    <Dialog
      open={isArchiveOpen()}
      onOpenChange={(e) => setArchiveOpen(e.open)}
      closeOnEscape
      accessibilityLabel="Archived sessions"
      animation="fade"
      backdropClass="bg-transparent"
      class="mx-auto mt-[10%] w-[560px] max-w-full gap-3 overflow-hidden rounded-[14px] border border-border bg-popover p-4 shadow-2xl"
    >
      <View class="flex-row items-center gap-2">
        <Text role="header" class="flex-1 text-[15px] font-semibold text-foreground">
          Archived Sessions
        </Text>
      </View>
      <View class="h-[28px] flex-row items-center gap-1.5 rounded-[6px] bg-selection px-2 focus-within:outline-2 focus-within:outline-ring">
        <Icon name="search" size={13} tint={tint("muted-foreground")} />
        <Input autoFocus value={query()} onChange={({ value }) => query.set(value)} placeholder="Search" accessibilityLabel="Search archived sessions" class="flex-1 text-[13px] text-foreground" />
      </View>
      <If
        when={list().length > 0}
        else={
          <View class="items-center gap-1.5 py-10">
            <Icon name="archive" size={22} tint={tint("muted-foreground")} />
            <Text class="text-[13px] text-muted-foreground">{query() ? "No matches" : "Nothing archived"}</Text>
          </View>
        }
      >
        <Scroll class="max-h-[380px]" contentClass="gap-[1px]">
          <Each of={list()} key={(a) => a.id}>
            {(a) => <ArchivedRow item={a} />}
          </Each>
        </Scroll>
      </If>
      <View class="flex-row justify-end">
        <Button label="Done" variant="prominent" onPress={() => setArchiveOpen(false)} />
      </View>
    </Dialog>
  );
}
