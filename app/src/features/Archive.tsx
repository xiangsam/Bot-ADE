// Sessions to pick up: the CLIs' own (started in a terminal, or before ADE) and the archived ones.
import { Scroll, signal, Text, View } from "nsh";
import { Dialog, Input } from "nsh/base";
import { PROVIDER_LABEL } from "../lib/core";
import { relativeTime, shortPath } from "../lib/format";
import {
  archived,
  cliSessions,
  importCliSession,
  isArchiveOpen,
  restoreArchived,
  sessionsTabOf,
  setArchiveOpen,
  setSessionsTab,
  type ArchivedAgent,
  type CliSession,
  type SessionsTab,
} from "../store";
import { Button } from "../ui/Button";
import { Icon, ProviderGlyph } from "../ui/Icon";
import { Segmented } from "../ui/Segmented";
import { tint } from "../ui/theme";

const label = (provider: string) => PROVIDER_LABEL[provider as keyof typeof PROVIDER_LABEL] ?? "Agent";
const titleOf = (a: ArchivedAgent) => a.title || `${label(a.provider)} session`;

function Row(props: { provider: string; title: string; detail: string; action: string; busyAction: string; onPress: () => Promise<void> }) {
  const busy = signal(false);
  const press = async () => {
    busy.set(true);
    await props.onPress();
    busy.set(false);
  };
  return (
    <View class="flex-row items-center gap-3 rounded-[8px] px-2.5 py-2">
      <ProviderGlyph provider={props.provider as any} size={16} active />
      <View class="min-w-0 flex-1">
        <Text class="text-[13px] text-foreground" style={{ numberOfLines: 1 }}>
          {props.title}
        </Text>
        <Text class="text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>
          {props.detail}
        </Text>
      </View>
      <Button label={busy() ? props.busyAction : props.action} size="small" disabled={busy()} accessibilityLabel={`${props.action} ${props.title}`} onPress={press} />
    </View>
  );
}

const cliTitle = (s: CliSession) => s.title || `${label(s.provider)} session`;
// The folder last: it is what a narrow row cuts.
const cliDetail = (s: CliSession) =>
  `${label(s.provider)} · ${relativeTime(s.mtimeMs)} · ${s.messages} message${s.messages === 1 ? "" : "s"} · ${shortPath(s.cwd)}`;

export function ArchiveDialog() {
  const query = signal("");
  const match = (text: string) => {
    const q = query().trim().toLowerCase();
    return !q || text.toLowerCase().includes(q);
  };
  const archivedList = () => archived().filter((a) => match(`${a.title ?? ""} ${a.cwd} ${a.provider}`));
  const cliList = () => (cliSessions() ?? []).filter((s) => match(`${s.title} ${s.cwd} ${s.provider}`));
  const tab = () => sessionsTabOf();
  const count = () => (tab() === "cli" ? cliList().length : archivedList().length);
  const empty = () =>
    query() ? "No matches" : tab() === "cli" ? (cliSessions() === null ? "Looking for sessions…" : "No other sessions in the last 30 days") : "Nothing archived";
  return (
    <Dialog
      open={isArchiveOpen()}
      onOpenChange={(e) => setArchiveOpen(e.open)}
      closeOnEscape
      accessibilityLabel="Sessions"
      animation="fade"
      backdropClass="bg-transparent"
      class="mx-auto mt-[10%] w-[580px] max-w-full gap-3 overflow-hidden rounded-[14px] border border-border bg-popover p-4 shadow-2xl"
    >
      <View class="flex-row items-center gap-2">
        <Text role="header" class="flex-1 text-[15px] font-semibold text-foreground">
          Sessions
        </Text>
        <Segmented<SessionsTab>
          label="Which sessions"
          value={tab()}
          onChange={setSessionsTab}
          options={[
            { value: "cli", label: "From the CLIs" },
            { value: "archived", label: "Archived" },
          ]}
        />
      </View>
      <If when={tab() === "cli"}>
        <Text class="text-[12px] text-muted-foreground">
          Claude Code, Codex and Pi sessions started outside ADE. Opening one resumes it here, in its own folder.
        </Text>
      </If>
      <View class="h-[28px] flex-row items-center gap-1.5 rounded-[6px] bg-selection px-2 focus-within:outline-2 focus-within:outline-ring">
        <Icon name="search" size={13} tint={tint("muted-foreground")} />
        <Input autoFocus value={query()} onChange={({ value }) => query.set(value)} placeholder="Search" accessibilityLabel="Search sessions" class="flex-1 text-[13px] text-foreground" />
      </View>
      <If
        when={count() > 0}
        else={
          <View class="items-center gap-1.5 py-10">
            <Icon name={tab() === "cli" ? "terminal" : "archive"} size={22} tint={tint("muted-foreground")} />
            <Text class="text-[13px] text-muted-foreground">{empty()}</Text>
          </View>
        }
      >
        <Scroll class="max-h-[380px]" contentClass="gap-[1px]">
          <If
            when={tab() === "cli"}
            else={
              <Each of={archivedList()} key={(a) => a.id}>
                {(a) => (
                  <Row
                    provider={a().provider}
                    title={titleOf(a())}
                    detail={`${label(a().provider)} · archived ${relativeTime(a().archivedMs)} · ${shortPath(a().cwd)}`}
                    action={a().sessionId ? "Resume" : "Reopen"}
                    busyAction="Restoring…"
                    onPress={() => restoreArchived(a().id)}
                  />
                )}
              </Each>
            }
          >
            <Each of={cliList()} key={(s) => s.sessionId}>
              {(s) => <Row provider={s().provider} title={cliTitle(s())} detail={cliDetail(s())} action="Open" busyAction="Opening…" onPress={() => importCliSession(s())} />}
            </Each>
          </If>
        </Scroll>
      </If>
      <View class="flex-row justify-end">
        <Button label="Done" variant="prominent" onPress={() => setArchiveOpen(false)} />
      </View>
    </Dialog>
  );
}
