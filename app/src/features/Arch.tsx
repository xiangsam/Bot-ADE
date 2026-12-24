// The architecture pane: the project's map (ARCHITECTURE.md) as areas of blocks, with what the
// agent's work touched marked on it. A block chosen shows what it uses and what uses it, as the code
// has it now, and starts a change of it in the message field.
import { computed, effect, Scroll, signal, Text, untracked, View } from "nsh";
import { Menu } from "nsh/desktop";
import { agentById, agentOffline, draftOf, focusComposer, offlineText, openLinkedFile, setDraft, setSetting, settings, showProjectFile, toast, toggleArch, turnTick } from "../store";
import { archAskDone, archAsked, archError, archLoading, archOf, archScope, askArch, chooseBlock, chosenBlock, refreshArch, setArchScope, type ArchAsk, type ArchBlock, type ArchFile, type ArchScope } from "../lib/arch";
import { keyLabel } from "../lib/commands";
import { Button, IconButton } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { reduced, WHEEL_LINE } from "../ui/motion";
import { PaneResizer, shownPaneWidth } from "../ui/PaneResizer";
import { Segmented } from "../ui/Segmented";
import { Spinner } from "../ui/Status";
import { tint } from "../ui/theme";
import { tip } from "../ui/Tip";

/** While the agent works, what it touches shows this often. */
const LOOK_MS = 5_000;
const GAP = 8;
const PAD = 12;
const TILE_MIN = 148;
const TILE_H = 46;
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** +12 −3, in the colours of a diff. */
function Counts(props: { add: number; del: number }) {
  return (
    <View class="shrink-0 flex-row gap-1">
      <If when={props.add}>
        <Text class="text-[11px] text-success" style={{ fontVariant: ["tabular-nums"] }}>{`+${props.add}`}</Text>
      </If>
      <If when={props.del}>
        <Text class="text-[11px] text-destructive" style={{ fontVariant: ["tabular-nums"] }}>{`−${props.del}`}</Text>
      </If>
    </View>
  );
}

/** How a block uses another: by an import, or as the map tells it. */
const tieTo = (b: ArchBlock, id: string) => b.links.find((l) => l.id === id) ?? b.uses.find((u) => u.id === id);
const reason = (x: ArchBlock["links"][number] | ArchBlock["uses"][number] | undefined) => (!x ? "" : "file" in x ? x.file : (x.why ?? ""));

export function ArchPanel(props: { id: string }) {
  const a = () => agentById(props.id);
  const view = () => archOf(props.id);
  const off = computed(() => agentOffline(a()));
  const working = computed(() => a()?.state === "working" || a()?.state === "starting");
  const scope = () => archScope(props.id);
  // On opening, for another scope, and as each turn starts or ends.
  effect(() => {
    turnTick(props.id);
    scope();
    if (off()) return;
    const id = props.id;
    untracked(() => void refreshArch(id, { quiet: !!archOf(id) && archOf(id)!.scope === scope() }));
  });
  effect(() => {
    if (!working() || off()) return;
    const id = props.id;
    const t = setInterval(() => void refreshArch(id, { quiet: true, poll: true }), LOOK_MS);
    return () => clearInterval(t);
  });
  // What was asked for is done when the turn that does it is.
  let busy = false;
  effect(() => {
    const now = working() || a()?.state === "blocked" || (a()?.queued?.length ?? 0) > 0;
    if (busy && !now) untracked(() => archAskDone(props.id));
    busy = now;
  });

  const blocks = () => view()?.blocks ?? [];
  const byId = computed(() => new Map(blocks().map((b) => [b.id, b])));
  /** The marks are of the scope named above them, or none are drawn: another's would mislead. */
  const current = () => view()?.scope === scope();
  const touched = computed(() => new Map((current() ? (view()?.touched ?? []) : []).map((t) => [t.id, t])));
  const problems = computed(() => (view()?.problems ?? []).filter((p) => p.fix));
  const advice = () => (view()?.problems ?? []).filter((p) => !p.fix);
  const wrong = computed(() => new Set(problems().map((p) => p.block).filter(Boolean)));
  const chosen = computed(() => byId().get(chosenBlock(props.id) ?? ""));
  const uses = computed(() => new Set([...(chosen()?.links ?? []), ...(chosen()?.uses ?? [])].map((x) => x.id)));
  const usedBy = computed(() => new Set(chosen() ? blocks().filter((b) => tieTo(b, chosen()!.id)).map((b) => b.id) : []));
  const listed = signal(false);

  // A block chosen from a reply or a tie is brought into view, once its panel below has taken its room.
  let list: { scrollTo(o: { y: number; animated?: boolean }): void } | undefined;
  let top = 0;
  let room = 0;
  const heights = new Map<string, number>();
  const reveal = (id: string) => {
    let y = 4;
    for (const area of view()?.areas ?? []) {
      const i = blocks().filter((b) => b.area === area.name).findIndex((b) => b.id === id);
      const h = heights.get(area.name) ?? 0;
      if (i < 0) {
        y += h;
        continue;
      }
      const rows = Math.ceil(blocks().filter((b) => b.area === area.name).length / cols());
      const at = y + h - rows * (TILE_H + GAP) + GAP + Math.floor(i / cols()) * (TILE_H + GAP);
      if (at < top + 8 || at + TILE_H > top + room - 8) list?.scrollTo({ y: Math.max(0, at - Math.max(8, (room - TILE_H) / 2)), animated: !reduced() });
      return;
    }
  };
  // (Once for each choice: a map read again while the agent works leaves the view where it is.)
  const chosenId = computed(() => chosen()?.id);
  effect(() => {
    const id = chosenId();
    if (!id) return;
    const t = setTimeout(() => untracked(() => reveal(id)), 60);
    return () => clearTimeout(t);
  });

  const width = () => shownPaneWidth("arch");
  const cols = () => Math.max(1, Math.floor((width() - 2 * PAD + GAP) / (TILE_MIN + GAP)));
  const tile = () => Math.floor((width() - 1 - 2 * PAD - GAP * (cols() - 1)) / cols());

  /** Into the message field, ready to be finished: what is sent is what is read there. */
  const write = (text: string) => {
    const draft = draftOf(props.id).trimEnd();
    // (Pressed twice: it is there.)
    if (!draft.endsWith(text.trimEnd())) setDraft(props.id, `${draft}${draft ? "\n" : ""}${text}`);
    focusComposer();
  };
  // By its files, not by the map: the agent goes to the code, and needs nothing else to start.
  const files = (b: ArchBlock) => `${b.paths.slice(0, 4).join(", ")}${b.paths.length > 4 ? ` and ${b.paths.length - 4} more` : ""}`;
  const change = (b: ArchBlock) => write(`Change ${b.name} (${files(b)}): `);
  const build = (b: ArchBlock) => write(`Build ${b.name}: ${b.purpose} Then, in ${view()?.file}, give it a “- Paths:” line in place of its “- Status: planned”. `);
  const plan = () => write(`Add a block to ${view()?.file} with “Status: planned” and no code yet. What it is for: `);
  const openMap = () => {
    const f = view()?.file;
    if (f && !view()?.inside) showProjectFile(props.id, f);
  };
  /** A file of the map as the agent's folder has it, when it is inside that folder. */
  const mine = (path: string) => {
    const inside = view()?.inside ?? "";
    return !inside ? path : path.startsWith(`${inside}/`) ? path.slice(inside.length + 1) : null;
  };
  const openFile = (path: string) => {
    const p = mine(path);
    if (p) openLinkedFile(props.id, p);
    else toast("That file is outside this agent's folder.");
  };
  const keep = () => settings().archKeep !== false;
  const more = (e?: { pagePosition?: { x: number; y: number } }) =>
    Menu.popup(
      [
        { label: "Plan a New Block", symbol: "plus.square.dashed", disabled: off(), onSelect: plan },
        { label: "Tidy the Map", symbol: "wand.and.stars", disabled: off() || !!archAsked(props.id), onSelect: () => void askArch(props.id, "tidy") },
        { label: `Open ${view()?.file ?? "the Map"}`, symbol: "doc.text", disabled: !!view()?.inside, onSelect: openMap },
        { type: "separator" as const },
        { label: "Remind Agents to Update It", checked: keep(), onSelect: () => setSetting("archKeep", keep() ? false : undefined) },
      ],
      e?.pagePosition,
    );

  /** What the ties of a block leave out, so that one that isn't there is not taken for none. */
  const unseen = (b: ArchBlock) => {
    const { imports = 0, kinds = [] } = b.blind ?? {};
    return [imports ? `${plural(imports, "import")} couldn't be followed` : "", kinds.length ? `imports in .${kinds.join(", .")} files aren't read` : ""].filter(Boolean).join("; ").replace(/^(.+)$/, "Ties may be missing: $1.");
  };
  const who = () => a()?.providerLabel ?? "the agent";
  const ask = (kind: ArchAsk) => void askArch(props.id, kind);
  const summary = () => {
    if (!current()) return "Reading…";
    const t = view()?.touched ?? [];
    const n = t.length;
    const add = t.reduce((s, x) => s + x.add, 0);
    const del = t.reduce((s, x) => s + x.del, 0);
    const out = view()?.outside?.length ?? 0;
    const gone = view()?.removed ?? [];
    return [
      n ? `${plural(n, "block")} touched of ${blocks().length}` : `${plural(blocks().length, "block")}, none touched`,
      add || del ? `+${add} −${del}` : "",
      gone.length ? `${gone.join(", ")} removed` : "",
      out ? `${plural(out, "file")} outside the map` : "",
    ].filter(Boolean).join(" · ");
  };

  const Tile = (p: { block: ArchBlock }) => {
    const b = () => p.block;
    const t = () => touched().get(b().id);
    const on = () => chosen()?.id === b().id;
    // In the tile's own words: the block chosen uses this one, so this one is used by it.
    const it = () => ((chosen()?.name.length ?? 99) <= 12 ? chosen()!.name : "it");
    const rel = () => (uses().has(b().id) ? (usedBy().has(b().id) ? "Uses it, used by it" : `Used by ${it()}`) : usedBy().has(b().id) ? `Uses ${it()}` : "");
    const dim = () => !!chosen() && !on() && !rel();
    const mark = () => (t()?.map === "new" ? "New" : b().planned ? "Planned" : t()?.map === "edited" && !t()?.files.length ? "Map edited" : "");
    const said = () => [b().name, mark(), t()?.files.length ? `${t()!.add} lines added, ${t()!.del} removed` : "", wrong().has(b().id) ? "to fix in the map" : "", usedBy().has(b().id) ? `uses ${chosen()!.name}` : "", uses().has(b().id) ? `used by ${chosen()!.name}` : ""].filter(Boolean).join(", ");
    let me: any;
    return (
      <View
        ref={(r: any) => (me = r)}
        role="button"
        focusable
        accessibilityLabel={said()}
        accessibilityState={{ selected: on() }}
        tooltip={tip(b().purpose)}
        onPress={() => (me?.focus?.(), chooseBlock(props.id, on() ? undefined : b().id))}
        onKeyDown={(e: any) => e.key === "Escape" && on() && chooseBlock(props.id, undefined)}
        onContextMenu={(e) => Menu.popup([{ label: "Change This Block", disabled: off(), onSelect: () => change(b()) }], e.pagePosition)}
        class={`h-[46px] shrink-0 justify-center gap-0.5 rounded-[8px] border px-2.5 transition-opacity duration-150 focus-visible:outline-2 focus-visible:outline-ring ${b().planned ? "border-dashed" : ""} ${on() ? (t() ? "border-primary bg-selection" : "border-muted-foreground bg-selection") : t() ? "border-primary bg-card hover:bg-hover" : "border-line bg-card hover:bg-hover"} ${dim() ? "opacity-40" : ""}`}
        style={{ width: tile() }}
      >
        <View class="flex-row items-center gap-1.5">
          <Text class="min-w-0 flex-1 text-[13px] text-foreground" style={{ numberOfLines: 1 }}>
            {b().name}
          </Text>
          <If when={wrong().has(b().id)}>
            <Icon name="warning" size={11} tint={tint("warning")} />
          </If>
        </View>
        <View class="flex-row items-center gap-1.5">
          <Text class={`min-w-0 flex-1 text-[11px] ${rel() ? "text-foreground" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>
            {rel() || mark() || (t()?.files.length ? `${t()!.files.length} changed` : plural(b().files, "file"))}
          </Text>
          <If when={t()?.files.length}>
            <Counts add={t()!.add} del={t()!.del} />
          </If>
        </View>
      </View>
    );
  };

  /** Ties between blocks: a file that makes each, or what the map says of it. */
  const Links = (p: { title: string; list: { id: string; why?: string; file?: boolean }[] }) => (
    <If when={p.list.length}>
      <View class="gap-0.5 pt-2.5">
        <Text class="text-[11px] font-medium text-muted-foreground">{p.title}</Text>
        <Each of={p.list} key={(x) => x.id}>
          {(x) => (
            <View
              role="button"
              focusable
              accessibilityLabel={`${byId().get(x().id)?.name ?? x().id}. ${x().why ?? ""}`}
              onPress={() => byId().has(x().id) && chooseBlock(props.id, x().id)}
              class="-mx-1.5 flex-row items-baseline gap-2 rounded-[5px] px-1.5 py-[4px] hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
            >
              <Text class="shrink-0 text-[12px] text-foreground">{byId().get(x().id)?.name ?? x().id}</Text>
              <Text class={`min-w-0 flex-1 text-muted-foreground ${x().file ? "font-mono text-[11px]" : "text-[12px]"}`} style={{ numberOfLines: x().file ? 1 : 2 }}>
                {x().why ?? ""}
              </Text>
            </View>
          )}
        </Each>
      </View>
    </If>
  );
  const Lines = (p: { title: string; list: string[] }) => (
    <If when={p.list.length}>
      <View class="gap-1 pt-2.5">
        <Text class="text-[11px] font-medium text-muted-foreground">{p.title}</Text>
        <Each of={p.list} key={(x) => x}>
          {(x) => <Text class="select-text text-[12px] leading-[17px] text-foreground">{x().replace(/`/g, "")}</Text>}
        </Each>
      </View>
    </If>
  );
  const FileRows = (p: { title: string; files: ArchFile[] }) => {
    const all = signal(false);
    return (
      <If when={p.files.length}>
        <View class="gap-0.5 pt-2.5">
          <Text class="text-[11px] font-medium text-muted-foreground">{p.title}</Text>
          <Each of={all() ? p.files : p.files.slice(0, 8)} key={(f) => f.path}>
            {(f) => (
              <View
                role="button"
                focusable
                disabled={f().state === "deleted"}
                accessibilityLabel={`${f().path}, ${f().state === "deleted" ? "deleted" : `${f().add} lines added, ${f().del} removed`}`}
                onPress={() => f().state !== "deleted" && openFile(f().path)}
                class="-mx-1.5 flex-row items-center gap-2 rounded-[5px] px-1.5 py-[4px] hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
              >
                <Text class={`min-w-0 flex-1 text-[12px] ${f().state === "deleted" ? "text-muted-foreground line-through" : "text-foreground"}`} style={{ numberOfLines: 1 }}>
                  {f().path}
                </Text>
                <Counts add={f().add} del={f().del} />
              </View>
            )}
          </Each>
          <If when={!all() && p.files.length > 8}>
            <View role="button" focusable accessibilityLabel={`Show all ${p.files.length} files`} onPress={() => all.set(true)} class="self-start rounded-[5px] py-[4px] focus-visible:outline-2 focus-visible:outline-ring">
              <Text class="text-[12px] text-primary">{`Show all ${p.files.length}`}</Text>
            </View>
          </If>
        </View>
      </If>
    );
  };

  /** No map: what one is for, and the one press that makes it. */
  const Empty = () => {
    const foreign = () => view()?.state === "foreign";
    const doing = () => archAsked(props.id) === "create" || archAsked(props.id) === "convert";
    return (
      <View class="flex-1 items-center justify-center gap-2 px-8 pb-10">
        <Icon name="blocks" size={26} tint={tint("muted-foreground")} />
        <Text class="text-center text-[13px] font-medium text-foreground">{doing() ? `${who()} is writing the map…` : foreign() ? `${view()?.file} isn't a map yet` : "No architecture map yet"}</Text>
        <Text class="max-w-[380px] text-center text-[12px] leading-[17px] text-muted-foreground">
          {doing()
            ? "It reads the project first, so this takes a few minutes. The map shows here once it is written."
            : foreign()
              ? "This project describes its architecture in a form of its own. Converting rewrites that file as areas and blocks, and keeps what still holds."
              : "A map of the project's parts: what each is for and which files are its own. You see which parts each change touches, and ask for changes part by part. The code stays what counts: agents don't need the map to work."}
        </Text>
        <If when={!doing()} else={<Spinner size={14} />}>
          <View class="pt-1">
            <Button label={foreign() ? "Convert to a Map" : "Create Architecture"} variant="prominent" disabled={off() || !!archAsked(props.id)} onPress={() => ask(foreign() ? "convert" : "create")} />
          </View>
          <Text class="text-center text-[11px] text-muted-foreground">{`Asks ${who()} in this chat${foreign() ? "." : " to write ARCHITECTURE.md."}`}</Text>
        </If>
      </View>
    );
  };

  return (
    <View
      role="region"
      accessibilityLabel="Architecture"
      class="h-full border-l border-sidebar-border bg-sidebar"
      style={{ width: width() }}
      macos={{ backdrop: { material: "sidebar", blending: "behindWindow" } }}
    >
      <PaneResizer pane="arch" label="Architecture width" />
      <View class="gap-2 border-b border-line px-3 pb-2.5 pt-2.5">
        <View class="flex-row items-center gap-1">
          <View class="flex-1">
            <If when={view()?.state === "map" && view()?.git} else={<Text class="text-[13px] font-medium text-foreground">Architecture</Text>}>
              <Segmented<ArchScope>
                label="Mark what changed in"
                value={scope()}
                disabled={off()}
                onChange={(v) => setArchScope(props.id, v)}
                options={[
                  { value: "turn", label: "This Turn" },
                  { value: "uncommitted", label: "Uncommitted" },
                  ...(view()?.branch ? [{ value: "branch" as const, label: "Branch" }] : []),
                ]}
                class="self-start"
              />
            </If>
          </View>
          <If when={!archLoading(props.id)} else={<View class="h-[24px] w-[24px] items-center justify-center"><Spinner size={12} /></View>}>
            <IconButton icon="refresh" label="Refresh" size="small" tone="muted" disabled={off()} onPress={() => void refreshArch(props.id, { fresh: true })} />
          </If>
          <If when={view()?.state === "map"}>
            <IconButton icon="more" label="Map Actions" size="small" tone="muted" onPress={more} />
          </If>
          <IconButton icon="close" label="Hide Architecture" shortcut={keyLabel("arch")} size="small" tone="muted" onPress={() => toggleArch(false)} />
        </View>
        <If when={view()?.state === "map"}>
          <If
            when={!off() && archError(props.id)}
            else={
              <Text class="text-[11px] text-muted-foreground" style={{ fontVariant: ["tabular-nums"], numberOfLines: 1 }}>
                {off() ? offlineText(a()!) : summary()}
              </Text>
            }
          >
            <View class="flex-row items-center gap-2">
              <Text class="min-w-0 flex-1 text-[11px] text-warning-text" style={{ numberOfLines: 2 }}>
                {`Couldn't read the changes: ${archError(props.id)}`}
              </Text>
              <Button label="Try Again" size="small" onPress={() => void refreshArch(props.id, { fresh: true })} />
            </View>
          </If>
        </If>
      </View>
      <If
        when={view()}
        else={
          <View class="flex-1 items-center justify-center px-6 pb-10">
            <Text class="text-center text-[12px] text-muted-foreground">{off() ? offlineText(a()!) : (archError(props.id) ?? "Reading the project…")}</Text>
          </View>
        }
      >
        <If when={view()?.state === "map"} else={<Empty />}>
          <If when={problems().length}>
            <View class="border-b border-line px-3 py-2">
              <View class="flex-row items-center gap-2">
                <View role="button" focusable accessibilityLabel={`${plural(problems().length, "thing")} to fix in the map`} accessibilityState={{ expanded: listed() }} onPress={() => listed.set(!listed())} class="min-h-[24px] min-w-0 flex-1 flex-row items-center gap-1.5 rounded-[5px] focus-visible:outline-2 focus-visible:outline-ring">
                  <Icon name="warning" size={13} tint={tint("warning")} />
                  <Text class="shrink text-[12px] text-foreground" style={{ numberOfLines: 1 }}>
                    {problems().length === 1 ? problems()[0]!.text : `${problems().length} things to fix in the map`}
                  </Text>
                  <Icon name={listed() ? "chevron-down" : "chevron-right"} size={9} tint={tint("muted-foreground")} />
                </View>
                <Button label={archAsked(props.id) === "update" ? "Asked" : "Update Map"} size="small" disabled={off() || !!archAsked(props.id)} tooltip={`Asks ${who()} in this chat`} onPress={() => ask("update")} />
              </View>
              <If when={listed()}>
                <Scroll wheelLineHeight={WHEEL_LINE} class="mt-1.5 max-h-[160px]" contentClass="gap-1">
                  <Each of={problems()} key={(p) => p.text}>
                    {(p) => <Text class="select-text text-[12px] leading-[17px] text-muted-foreground">{p().text.replace(/`/g, "")}</Text>}
                  </Each>
                </Scroll>
              </If>
            </View>
          </If>
          <Scroll
            ref={(r: any) => (list = r)}
            onScroll={(e) => (top = e.offset.y)}
            onLayout={(e) => (room = e.bounds.size.height)}
            wheelLineHeight={WHEEL_LINE}
            class="min-h-0 flex-1"
            contentClass="px-3 pb-4 pt-1"
            accessibilityLabel="Blocks"
          >
            <Each of={view()?.areas ?? []} key={(x) => x.name}>
              {(area) => (
                <View class="pt-2.5" onLayout={(e) => heights.set(area().name, e.bounds.size.height)}>
                  <View class="flex-row items-baseline gap-2 pb-1.5">
                    <Text role="header" class="shrink-0 text-[12px] font-semibold text-foreground">
                      {area().name}
                    </Text>
                    <Text class="min-w-0 flex-1 text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }} tooltip={tip(area().text)}>
                      {area().text}
                    </Text>
                  </View>
                  <View class="flex-row flex-wrap" style={{ gap: GAP }}>
                    <Each of={blocks().filter((b) => b.area === area().name)} key={(b) => b.id}>
                      {(b) => <Tile block={b()} />}
                    </Each>
                  </View>
                </View>
              )}
            </Each>
            <If when={!chosen() && current() && view()?.outside?.length}>
              <FileRows title="Changed outside the map" files={view()!.outside!} />
            </If>
            <If when={!chosen() && advice().length}>
              <Lines title="Worth a thought" list={advice().map((p) => p.text)} />
            </If>
          </Scroll>
          <If when={chosen()}>
            <View class="max-h-[52%] shrink-0 border-t border-line bg-background" onKeyDown={(e: any) => e.key === "Escape" && chooseBlock(props.id, undefined)}>
              <View class="flex-row items-center gap-2 px-3 pt-2.5">
                <Text role="header" class="min-w-0 shrink text-[13px] font-semibold text-foreground" style={{ numberOfLines: 1 }}>
                  {chosen()!.name}
                </Text>
                <Text class="min-w-0 flex-1 text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>
                  {chosen()!.area}
                </Text>
                <Button label={chosen()!.planned ? "Build It…" : "Change…"} size="small" variant="prominent" disabled={off()} tooltip="Starts a message about this block" onPress={() => (chosen()!.planned ? build(chosen()!) : change(chosen()!))} />
                <IconButton icon="close" label="Close Block" size="small" tone="muted" onPress={() => chooseBlock(props.id, undefined)} />
              </View>
              <Scroll wheelLineHeight={WHEEL_LINE} class="min-h-0" contentClass="px-3 pb-3 pt-1">
                <Text class="select-text text-[13px] leading-[18px] text-foreground">{chosen()!.purpose}</Text>
                <FileRows title="Changed" files={touched().get(chosen()!.id)?.files ?? []} />
                <Links title="Uses" list={[...chosen()!.links, ...chosen()!.uses].map((x) => ({ id: x.id, why: reason(x), file: "file" in x }))} />
                <Links title="Used by" list={blocks().filter((b) => usedBy().has(b.id)).map((b) => ({ b, x: tieTo(b, chosen()!.id) })).map(({ b, x }) => ({ id: b.id, why: reason(x), file: !!x && "file" in x }))} />
                <If when={unseen(chosen()!)}>
                  <Text class="pt-2 text-[11px] leading-[15px] text-muted-foreground">{unseen(chosen()!)}</Text>
                </If>
                <Lines title="Decisions" list={chosen()!.decisions} />
                <If when={chosen()!.paths.length}>
                  <View class="gap-1 pt-2.5">
                    <Text class="text-[11px] font-medium text-muted-foreground">{`Files (${chosen()!.files})`}</Text>
                    <Text class="select-text font-mono text-[11px] leading-[16px] text-muted-foreground">{chosen()!.paths.join("\n")}</Text>
                  </View>
                </If>
              </Scroll>
            </View>
          </If>
        </If>
      </If>
    </View>
  );
}

/** Under a reply that edited files: the blocks they are in, a press away from the map. */
export const showBlock = (id: string, block: string) => {
  chooseBlock(id, block);
  toggleArch(true);
};
