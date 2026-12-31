// Sessions to pick up: the CLIs' own (started in a terminal, or before ADE) and the archived ones.
// A Mac list: choose a row, then Open (or double-click it, or press Return).
import { cleanup, effect, keymap, Scroll, signal, Text, View } from "nsh";
import { WHEEL_LINE } from "../ui/motion";
import { Dialog, Input } from "nsh/base";
import { windowState } from "nsh/desktop";
import { core, PROVIDER_LABEL } from "../lib/core";
import { relativeTime, shortPath } from "../lib/format";
import { matchParts } from "../lib/mentions";
import {
  archived,
  cliSessions,
  importCliSession,
  isArchiveOpen,
  machineName,
  restoreArchived,
  sessionsTabOf,
  setArchiveOpen,
  setSessionsTab,
  sessionsAsking,
  sessionsMissing,
  type SessionsTab,
} from "../store";
import { Button } from "../ui/Button";
import { Icon, ProviderGlyph } from "../ui/Icon";
import { Segmented } from "../ui/Segmented";
import { dialogSurface } from "../ui/glass";
import { tint } from "../ui/theme";

const label = (provider: string) => PROVIDER_LABEL[provider as keyof typeof PROVIDER_LABEL] ?? "Agent";

/** One row of either tab, as the list shows it. */
interface Entry {
  key: string;
  provider: string;
  title: string;
  detail: string;
  /** Words found in what was said: bolded in the detail. */
  hit?: string;
  open: () => Promise<void>;
}

/** The detail, with the found words bold inside the quoted snippet (not in "archived …" before it). */
function detailParts(e: Entry): { text: string; hit: boolean }[] {
  const at = e.detail.indexOf("“");
  if (!e.hit || at < 0) return [{ text: e.detail, hit: false }];
  return [{ text: e.detail.slice(0, at), hit: false }, ...matchParts(e.detail.slice(at), e.hit, false)];
}

function Row(props: { entry: Entry; chosen: boolean; onChoose: () => void; onOpen: () => void }) {
  let ref: any;
  // ↑ ↓ keep the chosen row in view.
  effect(() => {
    if (props.chosen) ref?.reveal({ vertical: "nearest", animated: false });
  });
  return (
    <View
      ref={(r: any) => (ref = r)}
      role="button"
      focusable
      accessibilityLabel={`${props.entry.title}, ${props.entry.detail}`}
      accessibilityState={{ selected: props.chosen }}
      onPress={(e) => (e?.clickCount === 2 ? props.onOpen() : props.onChoose())}
      class={`flex-row items-center gap-3 rounded-[6px] px-2.5 py-[7px] ${props.chosen ? "bg-selection" : "hover:bg-hover"} focus-visible:outline-2 focus-visible:outline-ring`}
    >
      <ProviderGlyph provider={props.entry.provider as any} size={16} active />
      <View class="min-w-0 flex-1">
        <Text class="text-[13px] text-foreground" style={{ numberOfLines: 1 }}>
          {props.entry.title}
        </Text>
        <Text class="text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>
          <Each of={detailParts(props.entry)} key="index">
            {(part) => <Text class={part().hit ? "font-semibold text-foreground" : ""}>{part().text}</Text>}
          </Each>
        </Text>
      </View>
    </View>
  );
}

function ArrowKeys(props: { onMove: (d: 1 | -1) => void }) {
  keymap.bind({ down: () => props.onMove(1), up: () => props.onMove(-1) }, { when: "always" });
  return null;
}

export function ArchiveDialog() {
  const query = signal("");
  const chosen = signal<string | null>(null);
  const busy = signal(false);
  // A hairline over the buttons while the list scrolls, as New Agent shows one.
  const viewportH = signal(0);
  const contentH = signal(0);
  const match = (text: string) => {
    const q = query().trim().toLowerCase();
    return !q || text.toLowerCase().includes(q);
  };
  const tab = () => sessionsTabOf();
  // Archived agents whose conversation has the query (asked of the core after a short pause).
  const said = signal<Record<string, string>>({});
  let saidTimer: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    const q = query().trim();
    clearTimeout(saidTimer);
    if (tab() !== "archived" || q.length < 3) return said.set({});
    saidTimer = setTimeout(() => {
      core
        .call<{ id: string; snippet: string }[]>("archived.search", { q })
        .then((hits) => {
          if (query().trim() === q) said.set(Object.fromEntries(hits.map((h) => [h.id, h.snippet])));
        })
        .catch(() => {});
    }, 250);
  });
  // Opened again, it starts empty (Open Session from a CLI… then shows every session).
  effect(() => {
    if (isArchiveOpen()) return;
    clearTimeout(saidTimer);
    query.set("");
    chosen.set(null);
    said.set({});
  });
  cleanup(() => clearTimeout(saidTimer));
  // Another machine's session or archived agent says which (the same folder can be on two).
  const where = (a: { machine?: string }) => (a.machine ? machineName(a.machine) : "");
  const entries = (): Entry[] =>
    tab() === "cli"
      ? (cliSessions() ?? [])
          .filter((s) => match(`${s.title} ${s.cwd} ${s.provider} ${where(s)}`))
          .map((s) => ({
            key: `${s.machine ?? ""}:${s.sessionId}`,
            provider: s.provider,
            title: s.title || `${label(s.provider)} session`,
            // The folder last: it is what a narrow row cuts.
            detail: `${where(s) ? `${where(s)} · ` : ""}${label(s.provider)} · ${relativeTime(s.mtimeMs)} · ${s.messages} message${s.messages === 1 ? "" : "s"} · ${shortPath(s.cwd)}`,
            open: () => importCliSession(s),
          }))
      : archived()
          .filter((a) => match(`${a.title ?? ""} ${a.cwd} ${a.provider} ${where(a)}`) || a.id in said())
          .map((a) => {
            const title = a.title || `${label(a.provider)} session`;
            const who = title === label(a.provider) ? "" : `${label(a.provider)} · `;
            // Found by what was said: the words that matched, in place of when and where.
            const snippet = match(`${a.title ?? ""} ${a.cwd} ${a.provider} ${where(a)}`) ? undefined : said()[a.id];
            const when = `archived ${relativeTime(a.archivedMs)}`;
            const on = where(a) ? `${where(a)} · ` : "";
            const detail = snippet ? `${on}${when} · “${snippet}”` : `${who}${when} · ${on}${shortPath(a.cwd)}`;
            const hit = snippet ? query().trim().replace(/^"(.+)"$/, "$1") : undefined;
            return { key: a.id, provider: a.provider, title, detail, hit, open: () => restoreArchived(a.id) };
          });
  // The row Return opens stays the one shown first, as other machines' newer ones come in over it.
  effect(() => {
    if (isArchiveOpen() && tab() === "cli" && chosen() === null && entries().length) chosen.set(entries()[0].key);
  });
  const current = () => entries().find((e) => e.key === chosen()) ?? entries()[0];
  const open = async (e = current()) => {
    if (!e || busy()) return;
    busy.set(true);
    await e.open();
    busy.set(false);
  };
  const move = (d: 1 | -1) => {
    const list = entries();
    if (!list.length) return;
    const i = list.findIndex((e) => e.key === current()?.key);
    chosen.set(list[Math.max(0, Math.min(list.length - 1, i + d))].key);
  };
  const empty = () =>
    query() ? "No matches" : tab() === "cli" ? (sessionsAsking() ? "Looking for sessions…" : cliSessions() === null ? "No sessions could be read" : "No other sessions in the last 30 days") : "Nothing archived";
  return (
    <Dialog
      open={isArchiveOpen()}
      onOpenChange={(e) => setArchiveOpen(e.open)}
      closeOnEscape
      accessibilityLabel="Sessions"
      animation="fade"
      backdropClass="bg-transparent"
      style={{ maxHeight: Math.max(320, (windowState()?.contentBounds.size.height ?? 820) - 32) }}
      class={`m-auto w-[580px] max-w-full gap-3 overflow-hidden p-4 ${dialogSurface()}`}
    >
      <View class="flex-row items-center gap-2">
        <Text role="header" class="flex-1 text-[15px] font-semibold text-foreground">
          Sessions
        </Text>
        <Segmented<SessionsTab>
          label="Which sessions"
          value={tab()}
          onChange={(t) => {
            chosen.set(null);
            setSessionsTab(t);
          }}
          options={[
            { value: "cli", label: "From the CLIs" },
            { value: "archived", label: "Archived" },
          ]}
        />
      </View>
      <If when={tab() === "cli"}>
        <Text class="text-[12px] text-muted-foreground">Sessions started outside Shepherd. Opening one resumes it here.</Text>
        <If when={sessionsMissing().length > 0}>
          <Text class="text-[12px] text-muted-foreground">{`Couldn't read the sessions on ${sessionsMissing().join(", ")}.`}</Text>
        </If>
      </If>
      <View class="h-[28px] flex-row items-center gap-1.5 rounded-[6px] bg-well px-2 focus-within:outline-2 focus-within:outline-ring">
        <Icon name="search" size={13} tint={tint("muted-foreground")} />
        <Input
          autoFocus
          value={query()}
          onChange={({ value }) => {
            query.set(value);
            chosen.set(null);
          }}
          onSubmit={() => void open()}
          submitBehavior="submit"
          placeholder="Search"
          accessibilityLabel="Search sessions"
          class="flex-1 text-[13px] text-foreground"
        />
      </View>
      <If
        when={entries().length > 0}
        else={
          <View class="items-center gap-1.5 py-10">
            <Icon name={tab() === "cli" ? "terminal" : "archive"} size={22} tint={tint("muted-foreground")} />
            <Text class="text-[13px] text-muted-foreground">{empty()}</Text>
          </View>
        }
      >
        {/* Up to 380 pt, less when the window is short (the dialog's height is capped to it). */}
        <Scroll wheelLineHeight={WHEEL_LINE} class="min-h-0 max-h-[380px] shrink" contentClass="gap-[1px]" onLayout={(e) => viewportH.set(e.bounds.size.height)}>
          <View class="gap-[1px]" onLayout={(e) => contentH.set(e.bounds.size.height)}>
          <Each of={entries()} key={(e) => e.key}>
            {(e) => <Row entry={e()} chosen={current()?.key === e().key} onChoose={() => chosen.set(e().key)} onOpen={() => open(e())} />}
          </Each>
          </View>
        </Scroll>
      </If>
      {/* While open, ↑ ↓ move the choice as in Spotlight (the search field keeps focus). */}
      <If when={isArchiveOpen()}>
        <ArrowKeys onMove={move} />
      </If>
      <View class={`-mx-4 -mt-3 flex-row items-center justify-end gap-2 border-t px-4 pt-3 ${entries().length && contentH() > viewportH() + 1 ? "border-line" : "border-transparent"}`}>
        <Button label="Cancel" onPress={() => setArchiveOpen(false)} />
        <Button
          label={busy() ? "Opening…" : tab() === "cli" ? "Open" : "Resume"}
          variant="prominent"
          disabled={busy() || !current()}
          onPress={() => open()}
        />
      </View>
    </Dialog>
  );
}
