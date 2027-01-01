// A workspace's architecture, drawn: its areas with their blocks, arrows from what uses to what is
// used, and what some work touched marked on them. It is a page of the window, not of an agent; work
// asked for here goes to an agent you pick. A block chosen shows its own ties, as the code has them now.
import { Canvas, computed, effect, keymap, Scroll, signal, Text, untracked, View } from "nsh";
import { Menu } from "nsh/desktop";
import {
  agentById, agents, archProjects, archShown, archTarget, draftOf, focusComposer, isSidebarShown, machineBySlug, machineName,
  fileSheet, isArchiveOpen, isNewWorkspaceOpen, isPaletteOpen, isResumeOpen, openLinkedFile, placeOf, realFolder, repoKey, select, setDraft, setSetting, settings, showArch, startNewAgent, toast, toggleSidebar, turnTick,
} from "../store";
import { HARNESSES, type ProviderId } from "../lib/core";
import { installedOn } from "./NewMenu";
import { archAsked, archCurrent, archError, archLoading, archMarks, archOf, archRead, askArch, chooseBlock, chosenBlock, recallArch, refreshArch, setArchMarks, type ArchAsk, type ArchBlock, type ArchFile, type ArchMarks, type ArchProblem, type ArchSay } from "../lib/arch";
import { HEAD, layOut, planAreas, route, star, TILE_H, type Point } from "../lib/archlayout";
import type { Agent } from "../lib/core";
import { keyLabel } from "../lib/commands";
import { Button, ButtonFace, IconButton, type ButtonSize, type ButtonVariant } from "../ui/Button";
import { barSurface } from "../ui/glass";
import { Icon } from "../ui/Icon";
import { reduced, WHEEL_LINE } from "../ui/motion";
import { PickDown, PickIcon, type PickItem } from "../ui/PickMenu";
import { language, tr } from "../lib/i18n";
import { Spinner } from "../ui/Status";
import { tint } from "../ui/theme";
import { TopFade } from "../ui/TopFade";
import { tip } from "../ui/Tip";
import { lastProvider } from "./NewMenu";
import { whenText } from "./BotHub";
import { isShortcutsOpen } from "./Shortcuts";
import { isUsageOpen } from "./Usage";
import { isInstallOpen } from "./Welcome";

/** While an agent works, what it touches shows this often. */
const LOOK_MS = 5_000;
/** The column beside the diagram; under it when the page is narrower than this. */
const SIDE = 300;
const NARROW = 780;
/** Up to this many ties are drawn block to block; more would be a tangle, so areas stand for them. */
const FEW_TIES = 24;
/** "3 blocks": each count's two forms are in the dictionary. */
const plural = (n: number, one: "block" | "file" | "import" | "thing to fix in the map") => (one === "thing to fix in the map" ? tr(n === 1 ? "%{n} thing to fix in the map" : "%{n} things to fix in the map", { n }) : tr(n === 1 ? `%{n} ${one}` : `%{n} ${one}s`, { n }));
/** What the core says is wrong, in the app's language (an older core gives the English alone). */
const phrase = (s: ArchSay): string => tr(s.key, Object.fromEntries(Object.entries(s.vars ?? {}).map(([k, v]) => [k, typeof v === "object" ? phrase(v) : v])));
const problemText = (p: ArchProblem) => (p.say ? phrase(p.say) : p.text).replace(/`/g, "");

/** A press that asks an agent you pick: a list of them, or, with none here, what a new one is asked at once. */
function AskButton(props: { label: string; items: () => PickItem[] | null; go: () => void; /** Already has its "…". */ whole?: boolean; variant?: ButtonVariant; size?: ButtonSize; disabled?: boolean; tooltip?: string }) {
  const some = () => !!props.items();
  const label = () => `${props.label}${some() && !props.whole ? "…" : ""}`;
  return (
    <If when={some() && !props.disabled} else={<Button label={label()} variant={props.variant} size={props.size} disabled={props.disabled} tooltip={props.tooltip} onPress={props.go} />}>
      <PickDown label="" a11y="" placement="bottom" align="end" width={260} items={() => props.items() ?? []} trigger={<ButtonFace label={label()} variant={props.variant} size={props.size} tooltip={props.tooltip} />} />
    </If>
  );
}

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

export function ArchPage(props: { ws: string }) {
  const ws = () => props.ws;
  // Esc lets go of the block, then goes back to the chat, wherever the focus is. (What lies over the page has it first.)
  effect(() => {
    if (isShortcutsOpen() || fileSheet() || isPaletteOpen() || isArchiveOpen() || isNewWorkspaceOpen() || isResumeOpen() || isUsageOpen() || isInstallOpen()) return;
    return keymap.bind("escape", () => (untracked(chosen) ? chooseBlock(ws(), undefined) : showArch(null)), { when: "notEditing" });
  });
  const place = computed(() => placeOf(ws()));
  const name = () => (archTarget()?.key === ws() ? archTarget()!.name : (place().path.split("/").pop() ?? ""));
  const view = computed(() => archOf(ws()));
  const off = computed(() => !!place().machine && machineBySlug(place().machine)?.state !== "online");
  const offText = () => {
    const name = machineName(place().machine), state = machineBySlug(place().machine)?.state;
    return state === "revoked" ? tr("%{name} revoked this Mac", { name }) : state === "incompatible" ? tr("%{name} needs an update", { name }) : tr("%{name} is offline.", { name });
  };
  /** The agents here, the newest first; a terminal isn't one to ask. (By when they were made, which
   * holds still: by their work, a list open would move under the pointer.) */
  const askedOf = () => agentById(archAsked(ws())?.agent ?? "");
  const team = computed(() => agents().filter((a) => a.role !== "bot" && a.provider !== "shell" && repoKey(a) === ws()).sort((a, b) => b.createdMs - a.createdMs));
  const marks = () => archMarks(ws());
  const marker = () => (marks().agent ? agentById(marks().agent!) : undefined);
  /** Those whose work can change what shows. */
  const watched = computed(() => (marker() ? [marker()!] : team().filter((a) => realFolder(a) === place().path)));
  const working = computed(() => watched().some((a) => a.state === "working"));
  /** Read again when this changes: other marks, or a turn starting or ending of an agent whose work
   * shows, or of the one at what was asked for. (A string: not at each word an agent writes.) */
  const beat = computed(() => JSON.stringify([ws(), marks(), [...watched(), ...(askedOf() ? [askedOf()!] : [])].map((a) => [a.id, a.state, turnTick(a.id)])]));
  effect(() => {
    beat();
    const id = untracked(ws);
    void recallArch(id);
    if (off()) return;
    untracked(() => void refreshArch(id, { quiet: !!archOf(id) && archCurrent(id) }));
  });
  effect(() => {
    if (!working() || off()) return;
    const id = ws();
    const t = setInterval(() => void refreshArch(id, { quiet: true, poll: true }), LOOK_MS);
    return () => clearInterval(t);
  });

  const blocks = () => view()?.blocks ?? [];
  const byId = computed(() => new Map(blocks().map((b) => [b.id, b])));
  /** The marks are those named above them, or none are drawn: another's would mislead. */
  const current = () => archCurrent(ws());
  const touched = computed(() => new Map((current() ? (view()?.touched ?? []) : []).map((t) => [t.id, t])));
  const problems = computed(() => (view()?.problems ?? []).filter((p) => p.fix));
  const advice = () => (view()?.problems ?? []).filter((p) => !p.fix);
  const wrong = computed(() => new Set(problems().map((p) => p.block).filter(Boolean)));
  const chosen = computed(() => byId().get(chosenBlock(ws()) ?? ""));
  const over = signal<string | null>(null);
  /** The block whose ties are lit: the one chosen, else the one under the pointer (which passes over
   * others on its way along a line: what was chosen stays). */
  const lit = computed(() => chosen() ?? byId().get(over() ?? ""));
  const idsOf = (b: ArchBlock | undefined) => new Set([...(b?.links ?? []), ...(b?.uses ?? [])].map((x) => x.id));
  const usersOf = (b: ArchBlock | undefined) => new Set(b ? blocks().filter((x) => tieTo(x, b.id)).map((x) => x.id) : []);
  const uses = computed(() => idsOf(chosen()));
  const usedBy = computed(() => usersOf(chosen()));
  const litUses = computed(() => idsOf(lit()));
  const litUsers = computed(() => usersOf(lit()));
  const near = (id: string) => lit()?.id === id || litUses().has(id) || litUsers().has(id);

  // ---- where things are drawn
  const size = signal({ w: 0, h: 0 });
  const wide = () => size().w >= NARROW;
  const width = () => (wide() ? size().w - SIDE : size().w);
  // The rows are worked out when blocks come, go or move to another area; ties that change while an
  // agent works change the arrows and leave every block where it is.
  const shape = computed(() => JSON.stringify([view()?.areas?.map((a) => a.name), blocks().map((b) => [b.id, b.area, b.name])]));
  const plan = computed(() => (shape(), untracked(() => planAreas((view()?.areas ?? []).map((a) => a.name), blocks()))));
  const arrows = computed(() => planAreas((view()?.areas ?? []).map((a) => a.name), blocks()).ties);
  const laid = computed(() => layOut(plan(), untracked(blocks), Math.max(280, width())));
  // (And where every area has its blocks in one line: folded in a narrow window, there is no room for them.)
  const few = computed(() => blocks().reduce((n, b) => n + b.links.length + b.uses.length, 0) <= FEW_TIES && laid().open.size === laid().areas.size);
  /** Every tie. `dash`: told by the map alone. */
  const ties = computed(() =>
    blocks().flatMap((x) => [...idsOf(x)].map((to) => ({ from: x.id, to, dash: !x.links.some((l) => l.id === to) }))),
  );
  /** The arrows with nothing pointed at: they stay as they are while blocks light up. */
  const resting = computed(() =>
    few()
      ? route(ties().map((t) => ({ ...t, group: `${t.from}${t.dash ? " told" : ""}`, alone: t.dash })), laid(), "tiles").map(({ wire, points }) => ({ from: wire.from, to: wire.to, points, both: false, dash: wire.dash }))
      : route(arrows().map((t) => ({ ...t, group: t.both ? `${t.from} ${t.to}` : t.from, alone: t.both })), laid(), "areas").map(({ wire, points }) => ({ from: wire.from, to: wire.to, points, both: wire.both, dash: wire.told })),
  );
  const drawn = computed(() => {
    const b = lit();
    const mine = (t: { from: string; to: string }) => !!b && (t.from === b.id || t.to === b.id);
    if (few() || !b) return resting().map((x) => ({ ...x, lit: mine(x) as boolean | "in" })).sort((x, y) => Number(x.lit) - Number(y.lit));
    // Its ties alone, as two lines that branch: the areas' arrows would only cross them. (They stay, faint,
    // while the pointer passes over blocks with none chosen, so the drawing doesn't blink.)
    const told = new Set(ties().filter((t) => t.dash).map((t) => `${t.from}\0${t.to}`));
    const own = star(b.id, [...litUses()], [...litUsers()], laid()).map((x) => ({ ...x, both: false, dash: told.has(`${x.from}\0${x.to}`), lit: (x.from === b.id ? true : "in") as boolean | "in" }));
    // (What uses it under what it uses, and a line the map alone tells of over none.)
    own.sort((x, y) => Number(x.lit === true) - Number(y.lit === true) || Number(y.dash) - Number(x.dash));
    return [...(chosen() ? [] : resting().map((x) => ({ ...x, lit: false as boolean | "in" }))), ...own];
  });

  // A block chosen from a reply or a tie is brought into view.
  // One that has left the map (removed, renamed) is let go of, and said.
  const kept = signal<{ id: string; name: string } | null>(null);
  effect(() => {
    const at = chosenBlock(ws()), b = chosen(), v = view();
    if (b) return void kept.set({ id: b.id, name: b.name });
    // (One this map hasn't shown yet may be in the newer one on its way.)
    if (!at || v?.state !== "map" || !current() || untracked(kept)?.id !== at) return;
    untracked(() => {
      toast(tr("%{name} is no longer in the map", { name: kept()!.name }), "info");
      chooseBlock(ws(), undefined);
    });
  });
  let list: { scrollTo(o: { y: number; animated?: boolean }): void } | undefined;
  let top = 0;
  let room = 0;
  // Another project: from its top.
  effect(() => {
    ws();
    untracked(() => list?.scrollTo({ y: 0, animated: false }));
  });
  // (Once for each choice: a map read again while an agent works leaves the view where it is.)
  const chosenId = computed(() => chosen()?.id);
  effect(() => {
    const id = chosenId();
    if (!id) return;
    const t = setTimeout(() => untracked(() => {
      const b = laid().tiles.get(id);
      if (b && (b.y < top + 8 || b.y + b.h > top + room - 8)) list?.scrollTo({ y: Math.max(0, b.y - Math.max(8, (room - b.h) / 2)), animated: !reduced() });
    }), 60);
    return () => clearTimeout(t);
  });

  // ---- work asked for here
  /** Whom to ask: a new agent, or one that is here already; null with none here, when a press is a new
   * one's at once. `here`: only those in the folder itself (the map is written there, not in some worktree). */
  const whom = (fresh: () => void, one: (a: Agent) => void, here = false): PickItem[] | null => {
    const some = team().filter((a) => !here || realFolder(a) === place().path);
    if (!some.length) return null;
    return [
      { label: tr("New Agent"), icon: "plus", symbol: "plus", onSelect: fresh },
      { type: "separator" },
      ...some.map((a) => ({ label: a.title, detail: a.worktree?.branch, glyph: a.provider, symbol: "bubble.left", onSelect: () => one(a) })),
    ];
  };
  /** Into a message field, ready to be finished: what is sent is what is read there. */
  const write = (text: string) => {
    const add = (had: string) => (had.trimEnd().endsWith(text.trimEnd()) ? had : `${had.trimEnd()}${had.trim() ? "\n" : ""}${text}`);
    const go = () => startNewAgent(place(), text);
    return { go, items: () => whom(go, (a) => (setDraft(a.id, add(draftOf(a.id))), select(a.id), focusComposer())) };
  };
  // By its files, not by the map: the agent goes to the code, and needs nothing else to start.
  const files = (b: ArchBlock) => `${b.paths.slice(0, 4).join(", ")}${b.paths.length > 4 ? ` +${b.paths.length - 4}` : ""}`;
  const change = (b: ArchBlock) =>
    b.planned
      ? write(tr("Build %{name}: %{purpose} Then, in %{file}, give it a “- Paths:” line in place of its “- Status: planned”. ", { name: b.name, purpose: b.purpose, file: view()?.file ?? "" }))
      : write(tr("Change %{name} (%{files}): ", { name: b.name, files: files(b) }));
  const planNew = () => write(tr("Add a block to %{file} with “Status: planned” and no code yet. What it is for: ", { file: view()?.file ?? "" }));
  const ask = (kind: ArchAsk) => {
    const go = () => {
      const from = ws();
      void askArch(from, kind, {
        open: (text, started) => {
          // (Left the page meanwhile: nothing opens over what is there now.)
          if (untracked(archShown) !== from) return;
          const { machine } = place();
          const can = (p: ProviderId) => p !== "shell" && installedOn(p, machine);
          if (!can(lastProvider())) lastProvider.set(HARNESSES.find(can) ?? "claude");
          // The map is written in the folder itself, not in some new worktree.
          startNewAgent({ ...place(), here: true, started }, text);
        },
      });
    };
    return { go, items: () => whom(go, (a) => void askArch(ws(), kind, { id: a.id }), true) };
  };
  const asked = () => archAsked(ws());

  /** The agent whose folder the map shown was read in: it opens its files. */
  const reader = () => marker() ?? team().find((a) => realFolder(a) === place().path);
  const openFile = (path: string) => {
    const a = reader(), inside = view()?.inside ?? "";
    if (!a) return void toast(tr("Start an agent in this folder to open its files here."));
    if (inside && !path.startsWith(`${inside}/`)) return void toast(tr("That file is outside this workspace's folder."));
    openLinkedFile(a.id, inside ? path.slice(inside.length + 1) : path);
  };
  const keep = () => settings().archKeep !== false;
  /** An item that asks someone: whom, in a list beside it. */
  const asking = (label: string, icon: PickItem["icon"], to: { go: () => void; items: () => PickItem[] | null }, disabled: boolean): PickItem => {
    const items = to.items();
    return items && !disabled ? { label, icon, submenu: items } : { label, icon, disabled, onSelect: to.go };
  };
  const more = (): PickItem[] => [
    asking(tr("Plan a New Block"), "plus", planNew(), off()),
    asking(tr("Tidy the Map"), "sparkle", ask("tidy"), off() || !!asked()),
    { label: tr("Open %{file}", { file: view()?.file ?? "" }), icon: "doc", disabled: !reader() || !!view()?.inside, onSelect: () => openFile(view()!.file!) },
    { type: "separator" },
    { label: tr("Remind Agents to Update It"), detail: tr("In all projects: an agent whose work made a part the map has no place for is asked once to add it."), checked: keep(), stay: true, onSelect: () => setSetting("archKeep", keep() ? false : undefined) },
  ];

  // ---- which project
  const others = () => archProjects().some((p) => p.key !== ws());
  const projectItems = (): PickItem[] => {
    const all = archProjects();
    const list = (machine?: string): PickItem[] =>
      all.filter((p) => p.machine === machine).map((p) => {
        return { label: p.name, detail: p.twin ? placeOf(p.key).path : undefined, checked: p.key === ws(), onSelect: () => showArch(p.key) };
      });
    const machines = [...new Set(all.map((p) => p.machine).filter((m): m is string => !!m))];
    const here = list();
    return [
      ...(machines.length && here.length ? [{ label: tr("On this Mac"), disabled: true, unsearched: true }] : []),
      ...here,
      ...machines.flatMap((m): PickItem[] => [{ type: "separator" }, { label: tr("On %{name}", { name: machineName(m) }), disabled: true }, ...list(m)]),
    ];
  };

  // ---- whose changes are marked
  const marksText = () => {
    const a = marker();
    return !a ? tr("Uncommitted changes") : marks().scope === "branch" ? tr("Branch %{name}", { name: a.worktree?.branch ?? "" }) : tr("Last turn of %{name}", { name: a.title });
  };
  const marksItems = (): PickItem[] => {
    const is = (m: ArchMarks) => marks().agent === m.agent && marks().scope === m.scope;
    const item = (label: string, m: ArchMarks, more?: PickItem): PickItem => ({ label, checked: is(m), onSelect: () => setArchMarks(ws(), m), ...more });
    const trees = team().filter((a) => a.worktree);
    return [
      item(tr("Uncommitted changes"), { scope: "uncommitted" }, { icon: "diff", detail: tr("All that isn't committed in the project's folder") }),
      ...(team().length ? [{ type: "separator" as const }, { label: tr("An agent's last turn"), disabled: true }, ...team().map((a) => item(a.title, { agent: a.id, scope: "turn" }, { glyph: a.provider }))] : []),
      ...(trees.length ? [{ type: "separator" as const }, { label: tr("A worktree's branch"), disabled: true }, ...trees.map((a) => item(a.worktree!.branch, { agent: a.id, scope: "branch" }, { icon: "branch", detail: a.title }))] : []),
    ];
  };

  /** What the ties of a block leave out, so that one that isn't there is not taken for none. */
  const unseen = (b: ArchBlock) => {
    const { imports = 0, kinds = [] } = b.blind ?? {};
    const what = [imports ? tr("%{imports} couldn't be followed", { imports: plural(imports, "import") }) : "", kinds.length ? tr("imports in .%{kinds} files aren't read", { kinds: kinds.join(", .") }) : ""].filter(Boolean).join("; ");
    return what && tr("Ties may be missing: %{what}.", { what });
  };
  const summary = () => {
    if (off() && !current()) return "";
    if (!current()) return archError(ws()) ? "" : tr("Reading…");
    if (!view()?.git) return tr("%{blocks}. Not a git repository, so no changes are marked.", { blocks: plural(blocks().length, "block") });
    const t = view()?.touched ?? [];
    const add = t.reduce((s, x) => s + x.add, 0);
    const del = t.reduce((s, x) => s + x.del, 0);
    return [t.length ? tr("%{n} of %{blocks}", { n: t.length, blocks: plural(blocks().length, "block") }) : tr("None of %{blocks}", { blocks: plural(blocks().length, "block") }), add || del ? `+${add} −${del}` : ""].filter(Boolean).join(" · ");
  };

  const Tile = (p: { block: ArchBlock }) => {
    const b = () => p.block;
    const at = () => laid().tiles.get(b().id) ?? { x: 0, y: 0, w: 0, h: 0 };
    const t = () => touched().get(b().id);
    const on = () => chosen()?.id === b().id;
    // (Its words alone: lines run behind the tile, never through them.)
    const dim = () => !!chosen() && !near(b().id);
    /** To the block lit, in the tile's own words. */
    const rel = () => (lit()?.id === b().id ? "" : litUses().has(b().id) ? (litUsers().has(b().id) ? tr("Uses it, used by it") : tr("Used by it")) : litUsers().has(b().id) ? tr("Uses it") : "");
    const mark = () => (t()?.map === "new" ? tr("New") : b().planned ? tr("Planned") : t()?.map === "edited" && !t()?.files.length ? tr("Map edited") : "");
    const said = () => [b().name, mark(), t()?.files.length ? tr("%{add} lines added, %{del} removed", { add: t()!.add, del: t()!.del }) : "", wrong().has(b().id) ? tr("to fix in the map") : "", usedBy().has(b().id) ? tr("uses %{name}", { name: chosen()!.name }) : "", uses().has(b().id) ? tr("used by %{name}", { name: chosen()!.name }) : ""].filter(Boolean).join(", ");
    let me: any;
    return (
      <View
        ref={(r: any) => (me = r)}
        role="button"
        focusable
        accessibilityLabel={said()}
        accessibilityState={{ selected: on() }}
        tooltip={on() ? undefined : tip(b().purpose)}
        onMouseEnter={() => over.set(b().id)}
        onMouseLeave={() => over() === b().id && over.set(null)}
        onPress={() => (me?.focus?.(), chooseBlock(ws(), on() ? undefined : b().id))}
        onContextMenu={(e) => {
          const to = change(b()), items = to.items(), label = b().planned ? tr("Build This Block") : tr("Change This Block");
          Menu.popup([{ label, symbol: "pencil", disabled: off(), ...(items && !off() ? { submenu: items as any[] } : { onSelect: to.go }) }], e.pagePosition);
        }}
        class={`absolute justify-center gap-0.5 rounded-[8px] border px-2.5 focus-visible:outline-2 focus-visible:outline-ring ${b().planned ? "border-dashed" : ""} ${on() ? (t() ? "border-primary bg-background" : "border-foreground bg-background") : t() ? "border-primary bg-background" : rel() ? "border-muted-foreground bg-background" : "border-line bg-background hover:border-muted-foreground"}`}
        style={{ left: at().x, top: at().y, width: at().w, height: at().h }}
      >
        {/* (The selection's grey is see-through: a ground under it, so no line shows in the tile.) */}
        <If when={on()}>
          <View class="absolute rounded-[7px] bg-selection" style={{ left: 0, top: 0, right: 0, bottom: 0 }} />
        </If>
        <View class={`flex-row items-center gap-1.5 transition-opacity duration-150 ${dim() ? "opacity-40" : ""}`}>
          <Text class="min-w-0 flex-1 text-[12px] leading-[15px] font-medium text-foreground" style={{ numberOfLines: at().h > TILE_H ? 2 : 1 }}>
            {b().name}
          </Text>
          <If when={wrong().has(b().id)}>
            <Icon name="warning" size={11} tint={tint("warning")} />
          </If>
        </View>
        <View class={`flex-row items-center gap-1.5 transition-opacity duration-150 ${dim() ? "opacity-40" : ""}`}>
          <If when={!t()?.files.length || mark() || rel()}>
            <Text class={`min-w-0 shrink text-[11px] ${rel() ? "text-foreground" : "text-muted-foreground"}`} style={{ numberOfLines: 1 }}>
              {rel() || mark() || plural(b().files, "file")}
            </Text>
          </If>
          <If when={t()?.files.length}>
            <Counts add={t()!.add} del={t()!.del} />
          </If>
        </View>
      </View>
    );
  };

  const Diagram = () => (
    <Scroll
      ref={(r: any) => (list = r)}
      onScroll={(e) => (top = e.offset.y)}
      onLayout={(e) => (room = e.bounds.size.height)}
      wheelLineHeight={WHEEL_LINE}
      class="min-h-0 min-w-0 flex-1"
      accessibilityLabel={tr("Diagram")}
    >
      {/* (A press beside the blocks lets go of the one chosen.) */}
      <View style={{ height: Math.max(laid().height, room), width: width() }} onPress={() => chosen() && chooseBlock(ws(), undefined)}>
        <Each of={view()?.areas ?? []} key={(x) => x.name}>
          {(area) => {
            const at = () => laid().areas.get(area().name);
            return (
              <If when={at()}>
                <View class="absolute rounded-[12px] bg-well" style={{ left: at()!.x, top: at()!.y, width: at()!.w, height: at()!.h }} />
              </If>
            );
          }}
        </Each>
        <Canvas
          style={{ position: "absolute", left: 0, top: 0, width: width(), height: laid().height, pointerEvents: "none" }}
          draw={(c) => {
            const some = !!lit();
            for (const { points, lit: bright, both, dash } of drawn()) {
              c.strokeStyle = c.fillStyle = tint(bright === "in" ? "muted-foreground" : bright ? "foreground" : some ? "border" : "faint");
              c.lineWidth = 1.25;
              /** A head at `p`, coming from `q`; the line then ends behind it. */
              const head = (p: Point, q: Point): Point => {
                const n = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1, ux = (p[0] - q[0]) / n, uy = (p[1] - q[1]) / n;
                c.beginPath();
                c.moveTo(p[0], p[1]);
                c.lineTo(p[0] - ux * 6 - uy * 3.5, p[1] - uy * 6 + ux * 3.5);
                c.lineTo(p[0] - ux * 6 + uy * 3.5, p[1] - uy * 6 - ux * 3.5);
                c.closePath();
                c.fill();
                return [p[0] - ux * 5, p[1] - uy * 5];
              };
              const pts = [...points];
              const n = pts.length;
              pts[n - 1] = head(points[n - 1]!, points[n - 2]!);
              if (both) pts[0] = head(points[0]!, points[1]!);
              c.setLineDash(dash ? [4, 3] : []);
              c.beginPath();
              c.moveTo(...pts[0]!);
              for (let k = 1; k < n - 1; k++) {
                const [a, p, b] = [pts[k - 1]!, pts[k]!, pts[k + 1]!];
                const la = Math.hypot(p[0] - a[0], p[1] - a[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
                const r = Math.min(7, la / 2, lb / 2);
                c.lineTo(p[0] - ((p[0] - a[0]) / (la || 1)) * r, p[1] - ((p[1] - a[1]) / (la || 1)) * r);
                c.quadraticCurveTo(p[0], p[1], p[0] + ((b[0] - p[0]) / (lb || 1)) * r, p[1] + ((b[1] - p[1]) / (lb || 1)) * r);
              }
              c.lineTo(...pts[n - 1]!);
              c.stroke();
            }
            c.setLineDash([]);
          }}
        />
        <Each of={view()?.areas ?? []} key={(x) => x.name}>
          {(area) => {
            const at = () => laid().areas.get(area().name);
            return (
              <If when={at()}>
                <View class="absolute flex-row items-center px-2" style={{ left: at()!.x, top: at()!.y, width: at()!.w, height: HEAD }}>
                  <Text role="header" class="min-w-0 shrink px-1 text-[11px] font-semibold text-muted-foreground" style={{ numberOfLines: 1 }} tooltip={tip(area().text)}>
                    {area().name}
                  </Text>
                </View>
              </If>
            );
          }}
        </Each>
        <Each of={blocks()} key={(b) => b.id}>
          {(b) => <Tile block={b()} />}
        </Each>
      </View>
    </Scroll>
  );

  /** Ties between blocks: a file that makes each, or what the map says of it. */
  const Links = (p: { title: string; /** The tone of its line in the drawing. */ line: string; list: { id: string; why?: string; file?: boolean }[] }) => (
    <If when={p.list.length}>
      <View class="gap-0.5 pt-2.5">
        <View class="flex-row items-center gap-1.5">
          <Text class="text-[11px] font-medium text-muted-foreground">{p.title}</Text>
          <If when={!few()}>
            <View class={`h-[2px] w-[14px] rounded-full ${p.line}`} />
          </If>
        </View>
        <Each of={p.list} key={(x) => x.id}>
          {(x) => (
            <View
              role="button"
              focusable
              accessibilityLabel={`${byId().get(x().id)?.name ?? x().id}. ${x().why ?? ""}`}
              onPress={() => byId().has(x().id) && chooseBlock(ws(), x().id)}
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
                accessibilityLabel={`${f().path}, ${f().state === "deleted" ? tr("deleted") : tr("%{add} lines added, %{del} removed", { add: f().add, del: f().del })}`}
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
            <View role="button" focusable accessibilityLabel={tr("Show all %{n}", { n: p.files.length })} onPress={() => all.set(true)} class="self-start rounded-[5px] py-[4px] focus-visible:outline-2 focus-visible:outline-ring">
              <Text class="text-[12px] text-primary">{tr("Show all %{n}", { n: p.files.length })}</Text>
            </View>
          </If>
        </View>
      </If>
    );
  };

  /** Beside the diagram: what changed and what to put right, or the block chosen. */
  const Side = () => (
    <View class={`${wide() ? "h-full" : "h-[42%]"} shrink-0`} style={{ width: wide() ? SIDE : size().w }}>
      <If when={!wide()}>
        <View class="mx-3 h-px shrink-0 bg-line" />
      </If>
      <If when={chosen()} else={<Overview />}>
        <View class="flex-row items-center gap-2 px-4 pt-3">
          <View class="min-w-0 flex-1">
            <Text role="header" class="text-[14px] font-semibold text-foreground" style={{ numberOfLines: 2 }}>{chosen()!.name}</Text>
            <Text class="text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>{chosen()!.area}</Text>
          </View>
          <AskButton whole label={chosen()!.planned ? tr("Build It…") : tr("Change…")} size="small" variant="prominent" disabled={off()} tooltip={tr("Starts a message about this block to an agent you pick")} items={() => change(chosen()!).items()} go={() => change(chosen()!).go()} />
          <IconButton icon="close" label={tr("Close Block")} size="small" tone="muted" onPress={() => chooseBlock(ws(), undefined)} />
        </View>
        <Scroll wheelLineHeight={WHEEL_LINE} class="min-h-0 flex-1" contentClass="px-4 pb-4 pt-2">
          <Text class="select-text text-[13px] leading-[18px] text-foreground">{chosen()!.purpose}</Text>
          <If when={off()}>
            <Text class="pt-2 text-[12px] leading-[17px] text-muted-foreground">{offText()}</Text>
          </If>
          {/* What is wrong with it in the map, and the way to put it right. */}
          <If when={wrong().has(chosen()!.id)}>
            <View class="gap-1.5 pt-3">
              <Each of={problems().filter((p) => p.block === chosen()!.id)} key={(p) => p.text}>
                {(p) => (
                  <View class="flex-row gap-1.5">
                    <Icon name="warning" size={12} tint={tint("warning")} />
                    <Text class="min-w-0 flex-1 select-text text-[12px] leading-[17px] text-foreground">{problemText(p())}</Text>
                  </View>
                )}
              </Each>
              <If when={asked()} else={<View class="flex-row"><AskButton label={tr("Update Map")} size="small" disabled={off()} tooltip={tr("Asks an agent you pick")} {...ask("update")} /></View>}>
                <Doing />
              </If>
            </View>
          </If>
          <FileRows title={tr("Changed")} files={touched().get(chosen()!.id)?.files ?? []} />
          <Links title={tr("Uses")} line="bg-foreground" list={[...chosen()!.links, ...chosen()!.uses].map((x) => ({ id: x.id, why: reason(x), file: "file" in x }))} />
          <Links title={tr("Used by")} line="bg-muted-foreground" list={blocks().filter((b) => usedBy().has(b.id)).map((b) => ({ b, x: tieTo(b, chosen()!.id) })).map(({ b, x }) => ({ id: b.id, why: reason(x), file: !!x && "file" in x }))} />
          <If when={unseen(chosen()!)}>
            <Text class="pt-2 text-[11px] leading-[15px] text-muted-foreground">{unseen(chosen()!)}</Text>
          </If>
          <Lines title={tr("Decisions")} list={chosen()!.decisions} />
          <If when={chosen()!.paths.length}>
            <View class="gap-1 pt-2.5">
              <Text class="text-[11px] font-medium text-muted-foreground">{tr("Files (%{n})", { n: chosen()!.files })}</Text>
              <Text class="select-text font-mono text-[11px] leading-[16px] text-muted-foreground">{chosen()!.paths.join("\n")}</Text>
            </View>
          </If>
        </Scroll>
      </If>
    </View>
  );
  /** The diagram isn't of now: it says of when. */
  const old = () => {
    const { ms, kept } = archRead(ws());
    if (!view() || !ms || (!off() && !archError(ws()) && !(kept && !current()))) return "";
    return tr("The diagram is as last read: %{when}.", { when: whenText(ms) });
  };
  const Overview = () => (
    <Scroll wheelLineHeight={WHEEL_LINE} class="min-h-0 flex-1" contentClass="px-4 pb-4 pt-3">
      <If when={off() || archError(ws())}>
        <View class="gap-1.5 pb-3">
          <Text class={`text-[12px] leading-[17px] ${off() ? "text-muted-foreground" : "text-warning-text"}`}>{off() ? offText() : tr(archRead(ws()).kept ? "Couldn't read the project: %{why}" : "Couldn't read the changes: %{why}", { why: archError(ws())! })}</Text>
          <If when={!off()}>
            <View class="flex-row"><Button label={tr("Try Again")} size="small" onPress={() => void refreshArch(ws(), { fresh: true })} /></View>
          </If>
        </View>
      </If>
      <If when={old()}>
        <Text class="pb-3 text-[12px] leading-[17px] text-foreground">{old()}</Text>
      </If>
      <If when={summary()}>
        <Text role="header" class="text-[13px] font-semibold text-foreground">{marksText()}</Text>
        <Text class="pt-0.5 text-[12px] text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>{summary()}</Text>
      </If>
      <If when={touched().size}>
        <View class="pt-2">
          <Each of={[...touched().values()]} key={(t) => t.id}>
            {(t) => (
              <View
                role="button"
                focusable
                accessibilityLabel={tr("%{name}: show it", { name: byId().get(t().id)?.name ?? t().id })}
                onPress={() => chooseBlock(ws(), t().id)}
                class="-mx-1.5 min-h-[26px] flex-row items-center gap-2 rounded-[5px] px-1.5 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
              >
                <Text class="min-w-0 flex-1 text-[12px] text-foreground" style={{ numberOfLines: 1 }}>{byId().get(t().id)?.name ?? t().id}</Text>
                <If when={t().files.length} else={<Text class="text-[11px] text-muted-foreground">{t().map === "new" ? tr("New") : tr("Map edited")}</Text>}>
                  <Counts add={t().add} del={t().del} />
                </If>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={current() && view()?.removed?.length}>
        <Lines title={tr("Removed from the map")} list={view()!.removed!} />
      </If>
      <If when={current() && view()?.outside?.length}>
        <FileRows title={tr("Changed in no block")} files={view()!.outside!} />
      </If>
      <If when={problems().length}>
        <View class="gap-1.5 pt-5">
          <View class="flex-row items-center gap-1.5">
            <Icon name="warning" size={13} tint={tint("warning")} />
            <Text role="header" class="min-w-0 flex-1 text-[13px] font-semibold text-foreground">{plural(problems().length, "thing to fix in the map")}</Text>
          </View>
          <Each of={problems()} key={(p) => p.text}>
            {(p) => <Text class="select-text text-[12px] leading-[17px] text-muted-foreground">{problemText(p())}</Text>}
          </Each>
          <If when={asked()} else={<View class="flex-row pt-1"><AskButton label={tr("Update Map")} size="small" disabled={off()} tooltip={tr("Asks an agent you pick")} {...ask("update")} /></View>}>
            <Doing />
          </If>
        </View>
      </If>
      <If when={!problems().length && asked()}>
        <View class="pt-5"><Doing /></View>
      </If>
      <If when={advice().length}>
        <View class="pt-2"><Lines title={tr("Worth a thought")} list={advice().map(problemText)} /></View>
      </If>
      <Text class="pt-5 text-[11px] leading-[16px] text-muted-foreground">
        {few() ? tr("Arrows run from what uses to what is used, as the code has it.")
          : tr("Arrows run from the areas that use to those used, as the code has it. Point at a block for its own ties.")}
        {ties().some((t) => t.dash) ? `${language() === "zh" ? "" : " "}${tr("Dashed ones are told by the map, not seen in the code.")}` : ""}
      </Text>
    </Scroll>
  );
  /** Who is at what was asked for, a press away. */
  const Doing = () => (
    <View class="flex-row items-center gap-2">
      <Spinner size={12} />
      <Text class="min-w-0 shrink text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>{askedOf() ? tr("%{name} is at it", { name: askedOf()!.providerLabel }) : tr("Asking…")}</Text>
      <If when={askedOf()}>
        <Button label={tr("Open Chat")} size="small" onPress={() => select(askedOf()!.id)} />
      </If>
    </View>
  );

  /** No map: what one is for, and the one press that makes it. */
  const Empty = () => {
    const foreign = () => view()?.state === "foreign";
    // A document elsewhere (docs/…) can stay as it is beside a new map; one in the map's own place can't.
    const beside = () => foreign() && (view()?.file ?? "").includes("/");
    const doing = () => asked()?.kind === "create" || asked()?.kind === "convert";
    return (
      <View class="flex-1 items-center justify-center gap-2 px-8 pb-10">
        <Icon name="blocks" size={26} tint={tint("muted-foreground")} />
        <Text class="text-center text-[13px] font-medium text-foreground">{doing() ? tr("The map of %{name} is being written…", { name: name() }) : foreign() && !beside() ? tr("%{file} isn't a map yet", { file: view()?.file ?? "" }) : tr("No architecture of %{name} yet", { name: name() })}</Text>
        <Text class="max-w-[400px] text-center text-[12px] leading-[17px] text-muted-foreground">
          {doing()
            ? tr("The agent reads the project first, so this takes a few minutes. The diagram shows here once it is written.")
            : foreign() && !beside()
              ? tr("This project describes its architecture in a form of its own. Converting rewrites that file as areas and blocks, and keeps what still holds.")
              : tr("A diagram of the project's parts and who uses whom, read from the code. You see which parts each change touches, and ask for changes part by part. Agents don't need it to work.")}
        </Text>
        <View class="pt-1">
          <If when={!doing()} else={<Doing />}>
            <View class="flex-row gap-2">
              <AskButton label={foreign() && !beside() ? tr("Convert to a Map") : tr("Create Architecture")} variant="prominent" disabled={off() || !!asked()} {...ask(foreign() && !beside() ? "convert" : "create")} />
              <If when={beside()}>
                <AskButton label={tr("Convert That File")} disabled={off() || !!asked()} tooltip={tr("Rewrites %{file} as the map", { file: view()?.file ?? "" })} {...ask("convert")} />
              </If>
            </View>
          </If>
        </View>
        <If when={off()}>
          <Text class="text-center text-[12px] text-muted-foreground">{offText()}</Text>
        </If>
        <If when={!doing() && !off()}>
          <Text class="max-w-[400px] text-center text-[11px] text-muted-foreground">{beside() ? tr("An agent writes ARCHITECTURE.md. %{file} is there already and stays as it is, unless you convert it.", { file: view()?.file ?? "" }) : foreign() ? tr("An agent rewrites that file in this folder.") : tr("An agent writes ARCHITECTURE.md in this folder.")}</Text>
        </If>
      </View>
    );
  };

  return (
    <View
      role="region"
      accessibilityLabel={tr("Architecture")}
      class="flex-1 bg-background"
    >
      <View desktop={{ windowDrag: true }} class={`h-[52px] flex-row items-center gap-1 pr-3 ${!isSidebarShown() ? "pl-[84px]" : "pl-4"}`}>
        <If when={!isSidebarShown()}>
          <IconButton icon="sidebar" label={tr("Show Sidebar")} shortcut={keyLabel("sidebar")} tone="muted" onPress={toggleSidebar} />
        </If>
        <Text class="shrink-0 text-[13px] font-medium text-foreground">{tr("Architecture")}</Text>
        <Text class="pl-1 text-[13px] text-faint">/</Text>
        {/* The page's own switcher: the sidebar's filter and the chat stay as they are. */}
        <PickDown placement="bottom" label={`${place().machine ? `${machineName(place().machine)} · ` : ""}${name()}`} a11y={tr("Project: %{name}. Switch", { name: name() })} tooltip={others() ? tr("Show another project") : undefined} searchLabel={tr("Filter projects")} items={projectItems} />
        <View class="flex-1" />
        <View class={`flex-row items-center ${barSurface()}`}>
        <If when={view()?.state === "map" && view()?.git}>
          <PickDown keep placement="bottom" align="end" width={280} label={marksText()} a11y={tr("Marked: %{what}. Change", { what: marksText() })} tooltip={tr("Whose changes are marked")} items={marksItems} />
        </If>
        <If when={!archLoading(ws())} else={<View class="h-[28px] w-[28px] items-center justify-center"><Spinner size={12} /></View>}>
          <IconButton icon="refresh" label={tr("Refresh")} tone="muted" disabled={off()} onPress={() => void refreshArch(ws(), { fresh: true })} />
        </If>
        <If when={view()?.state === "map"}>
          <PickIcon icon="more" label={tr("Map Actions")} width={280} items={more} />
        </If>
        <IconButton icon="close" label={tr("Close Architecture")} shortcut={keyLabel("arch")} tone="muted" onPress={() => showArch(null)} />
        </View>
      </View>
      <View class="min-h-0 flex-1" onLayout={(e) => size.set({ w: Math.round(e.bounds.size.width), h: Math.round(e.bounds.size.height) })}>
        <If
          when={view()}
          else={
            <View class="flex-1 items-center justify-center gap-2 px-6 pb-10">
              <Text class="max-w-[400px] text-center text-[12px] text-muted-foreground">{off() ? offText() : (archError(ws()) ?? tr("Reading the project…"))}</Text>
              <If when={!off() && archError(ws())}>
                <Button label={tr("Try Again")} size="small" onPress={() => void refreshArch(ws(), { fresh: true })} />
              </If>
            </View>
          }
        >
          <If when={view()?.state === "map"} else={<Empty />}>
            <If when={size().w}>
              <TopFade />
              <View class={`min-h-0 flex-1 ${wide() ? "flex-row" : ""}`}>
                <Diagram />
                <Side />
              </View>
            </If>
          </If>
        </If>
      </View>
    </View>
  );
}

/** From under a reply that edited files: the block they are in, on its workspace's map, with that
 * agent's turn marked. */
export const showBlock = (id: string, block: string) => {
  const a = agentById(id);
  if (!a) return;
  const ws = repoKey(a);
  setArchMarks(ws, { agent: id, scope: "turn" });
  chooseBlock(ws, block);
  if (archShown() !== ws) showArch(ws);
};
