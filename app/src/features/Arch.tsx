// A workspace's architecture, drawn: its areas with their blocks, arrows from what uses to what is
// used, and what some work touched marked on them. It is a page of the window, not of an agent; work
// asked for here goes to an agent you pick. A block chosen shows its own ties, as the code has them now.
import { Canvas, computed, effect, keymap, Scroll, signal, Text, untracked, View } from "nsh";
import { Menu } from "nsh/desktop";
import {
  agentById, agents, archShown, createAgent, draftOf, emptyDraft, focusComposer, isSidebarShown, launchEffortOf, launchFastOf, launchModelOf, launchModeOf, machineBySlug, machineName, machineStuckText, mapped,
  fileSheet, isArchiveOpen, isNewWorkspaceOpen, isPaletteOpen, isResumeOpen, openLinkedFile, placeOf, projects, repoKey, select, setDraft, setSetting, settings, showArch, startNewAgent, toast, toggleSidebar, turnTick,
} from "../store";
import { archAsked, archCurrent, archError, archLoading, archMarks, archOf, askArch, chooseBlock, chosenBlock, refreshArch, setArchMarks, type ArchAsk, type ArchBlock, type ArchFile, type ArchMarks } from "../lib/arch";
import { HEAD, layOut, planAreas, route, type Point } from "../lib/archlayout";
import type { Agent } from "../lib/core";
import { keyLabel } from "../lib/commands";
import { Button, IconButton } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { reduced, WHEEL_LINE } from "../ui/motion";
import { PullDown } from "../ui/PullDown";
import { Spinner } from "../ui/Status";
import { tint } from "../ui/theme";
import { tip } from "../ui/Tip";
import { lastProvider } from "./NewMenu";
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
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
type At = { pagePosition?: { x: number; y: number } };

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
  const name = () => mapped().find((w) => w.key === ws())?.name ?? projects().find((p) => p.path === ws())?.name ?? place().path.split("/").pop() ?? "";
  const view = computed(() => archOf(ws()));
  const off = computed(() => !!place().machine && machineBySlug(place().machine)?.state !== "online");
  const offText = () => machineStuckText(place().machine) ?? `${machineName(place().machine)} is offline.`;
  /** The agents here, the latest first; a terminal isn't one to ask. */
  const askedOf = () => agentById(archAsked(ws())?.agent ?? "");
  const team = computed(() => agents().filter((a) => a.role !== "bot" && a.provider !== "shell" && repoKey(a) === ws()).sort((a, b) => b.activityMs - a.activityMs));
  const marks = () => archMarks(ws());
  const marker = () => (marks().agent ? agentById(marks().agent!) : undefined);
  /** Those whose work can change what shows. */
  const watched = computed(() => (marker() ? [marker()!] : team().filter((a) => a.cwd === place().path)));
  const working = computed(() => watched().some((a) => a.state === "working"));
  /** Read again when this changes: other marks, or a turn starting or ending of an agent whose work
   * shows, or of the one at what was asked for. (A string: not at each word an agent writes.) */
  const beat = computed(() => JSON.stringify([ws(), marks(), [...watched(), ...(askedOf() ? [askedOf()!] : [])].map((a) => [a.id, a.state, turnTick(a.id)])]));
  effect(() => {
    beat();
    const id = untracked(ws);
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
  /** The block whose ties are lit: the one under the pointer, else the one chosen. */
  const lit = computed(() => byId().get(over() ?? "") ?? chosen());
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
  const shape = computed(() => JSON.stringify([view()?.areas?.map((a) => a.name), blocks().map((b) => [b.id, b.area])]));
  const plan = computed(() => (shape(), untracked(() => planAreas((view()?.areas ?? []).map((a) => a.name), blocks()))));
  const arrows = computed(() => planAreas((view()?.areas ?? []).map((a) => a.name), blocks()).ties);
  const laid = computed(() => layOut(plan(), untracked(blocks), Math.max(280, width())));
  const few = () => blocks().reduce((n, b) => n + b.links.length + b.uses.length, 0) <= FEW_TIES;
  /** Every tie. `tight`: between two blocks of an area with several lines of them, where an arrow
   * would have to squeeze between tiles: those say it in words, on the tile. */
  const ties = computed(() =>
    blocks().flatMap((x) => [...idsOf(x)].map((to) => ({ from: x.id, to, dash: !x.links.some((l) => l.id === to), tight: x.area === byId().get(to)?.area && !laid().open.has(x.area) }))),
  );
  /** The arrows with nothing pointed at: they stay as they are while blocks light up. */
  const resting = computed(() =>
    few()
      ? route(ties().filter((t) => !t.tight).map((t) => ({ ...t, group: `${t.from}${t.dash ? " told" : ""}`, alone: t.dash })), laid(), "tiles").map(({ wire, points }) => ({ from: wire.from, to: wire.to, points, both: false, dash: wire.dash }))
      : route(arrows().map((t) => ({ ...t, group: t.both ? `${t.from} ${t.to}` : t.from, alone: t.both })), laid(), "areas").map(({ wire, points }) => ({ from: wire.from, to: wire.to, points, both: wire.both, dash: wire.told })),
  );
  const drawn = computed(() => {
    const b = lit();
    const all = ties().filter((t) => !t.tight);
    const mine = (t: { from: string; to: string }) => !!b && (t.from === b.id || t.to === b.id);
    const out: { points: Point[]; lit: boolean; both?: boolean; dash?: boolean }[] = few()
      ? resting().map((x) => ({ ...x, lit: mine(x) }))
      : [...resting().map((x) => ({ ...x, lit: false })), ...route(all.filter(mine).map((t) => ({ ...t, group: t.from === b!.id ? "out" : "in" })), laid(), "tiles").map(({ wire, points }) => ({ points, lit: true, dash: wire.dash }))];
    out.sort((x, y) => Number(x.lit) - Number(y.lit));
    return out;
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
      toast(`${kept()!.name} is no longer in the map`, "info");
      chooseBlock(ws(), undefined);
    });
  });
  let list: { scrollTo(o: { y: number; animated?: boolean }): void } | undefined;
  let top = 0;
  let room = 0;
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
  /** Whom to ask: a new agent, or one that is here already. `here`: only those in the folder itself
   * (the map is written there, not in some worktree). Alone, a new one is what a press starts. */
  const whom = (e: At | undefined, fresh: () => void, one: (a: Agent) => void, here = false) => {
    const some = team().filter((a) => !here || a.cwd === place().path).slice(0, 6);
    if (!some.length) return fresh();
    Menu.popup(
      [
        { label: "New Agent", symbol: "plus", onSelect: fresh },
        { type: "separator" as const },
        ...some.map((a) => ({ label: `${a.title}${a.worktree ? ` · ${a.worktree.branch}` : ""}`, symbol: "bubble.left", onSelect: () => one(a) })),
      ],
      e?.pagePosition,
    );
  };
  /** Into a message field, ready to be finished: what is sent is what is read there. */
  const write = (e: At | undefined, text: string) => {
    const add = (had: string) => (had.trimEnd().endsWith(text.trimEnd()) ? had : `${had.trimEnd()}${had.trim() ? "\n" : ""}${text}`);
    whom(
      e,
      () => (startNewAgent(place()), emptyDraft.set(add(emptyDraft()))),
      (a) => (setDraft(a.id, add(draftOf(a.id))), select(a.id), focusComposer()),
    );
  };
  // By its files, not by the map: the agent goes to the code, and needs nothing else to start.
  const files = (b: ArchBlock) => `${b.paths.slice(0, 4).join(", ")}${b.paths.length > 4 ? ` and ${b.paths.length - 4} more` : ""}`;
  const change = (b: ArchBlock, e?: At) => write(e, `Change ${b.name} (${files(b)}): `);
  const build = (b: ArchBlock, e?: At) => write(e, `Build ${b.name}: ${b.purpose} Then, in ${view()?.file}, give it a “- Paths:” line in place of its “- Status: planned”. `);
  const planNew = (e?: At) => write(e, `Add a block to ${view()?.file} with “Status: planned” and no code yet. What it is for: `);
  const provider = () => (lastProvider() === "shell" ? "claude" : lastProvider());
  const start = (text: string) => {
    const p = provider(), machine = place().machine, model = launchModelOf(p);
    return createAgent({ provider: p, cwd: place().path, machine, prompt: text, model: model.trim() || undefined, mode: launchModeOf(p) || undefined, effort: launchEffortOf(p, model, machine) || undefined, fast: launchFastOf(p, model, machine) || undefined }, { select: false });
  };
  const ask = (kind: ArchAsk, e?: At) => whom(e, () => void askArch(ws(), kind, { start }), (a) => void askArch(ws(), kind, { id: a.id }), true);
  /** "…" when a press asks whom; with no agent in the folder it starts one. */
  const dots = () => (team().some((a) => a.cwd === place().path) ? "…" : "");
  const asked = () => archAsked(ws());
  

  /** The agent whose folder the map shown was read in: it opens its files. */
  const reader = () => marker() ?? team().find((a) => a.cwd === place().path);
  const openFile = (path: string) => {
    const a = reader(), inside = view()?.inside ?? "";
    if (!a) return void toast("Start an agent in this folder to open its files here.");
    if (inside && !path.startsWith(`${inside}/`)) return void toast("That file is outside this workspace's folder.");
    openLinkedFile(a.id, inside ? path.slice(inside.length + 1) : path);
  };
  const keep = () => settings().archKeep !== false;
  const more = (e?: At) =>
    Menu.popup(
      [
        { label: "Plan a New Block…", symbol: "plus.square.dashed", disabled: off(), onSelect: () => planNew(e) },
        { label: `Tidy the Map${dots()}`, symbol: "wand.and.stars", disabled: off() || !!asked(), onSelect: () => ask("tidy", e) },
        { label: `Open ${view()?.file ?? "the Map"}`, symbol: "doc.text", disabled: !reader() || !!view()?.inside, onSelect: () => openFile(view()!.file!) },
        { type: "separator" as const },
        { label: "Remind Agents to Update It, in All Projects", checked: keep(), onSelect: () => setSetting("archKeep", keep() ? false : undefined) },
      ],
      e?.pagePosition,
    );

  // ---- whose changes are marked
  const marksText = () => {
    const a = marker();
    return !a ? "Uncommitted changes" : marks().scope === "branch" ? `Branch ${a.worktree?.branch ?? ""}` : `Last turn of ${a.title}`;
  };
  const pickMarks = (e?: At) => {
    const is = (m: ArchMarks) => marks().agent === m.agent && marks().scope === m.scope;
    const item = (label: string, m: ArchMarks) => ({ label, checked: is(m), onSelect: () => setArchMarks(ws(), m) });
    const trees = team().filter((a) => a.worktree).slice(0, 8);
    Menu.popup(
      [
        { label: "Mark what changed in", disabled: true },
        item("Uncommitted Changes", { scope: "uncommitted" }),
        ...(team().length ? [{ type: "separator" as const }, { label: "An agent's last turn", disabled: true }, ...team().slice(0, 8).map((a) => item(a.title, { agent: a.id, scope: "turn" }))] : []),
        ...(trees.length ? [{ type: "separator" as const }, { label: "A worktree's branch", disabled: true }, ...trees.map((a) => item(a.worktree!.branch, { agent: a.id, scope: "branch" }))] : []),
      ],
      e?.pagePosition,
    );
  };

  /** What the ties of a block leave out, so that one that isn't there is not taken for none. */
  const unseen = (b: ArchBlock) => {
    const { imports = 0, kinds = [] } = b.blind ?? {};
    return [imports ? `${plural(imports, "import")} couldn't be followed` : "", kinds.length ? `imports in .${kinds.join(", .")} files aren't read` : ""].filter(Boolean).join("; ").replace(/^(.+)$/, "Ties may be missing: $1.");
  };
  const summary = () => {
    if (off() && !current()) return "";
    if (!current()) return archError(ws()) ? "" : "Reading…";
    if (!view()?.git) return `${plural(blocks().length, "block")}. Not a git repository, so no changes are marked.`;
    const t = view()?.touched ?? [];
    const add = t.reduce((s, x) => s + x.add, 0);
    const del = t.reduce((s, x) => s + x.del, 0);
    return [t.length ? `${t.length} of ${plural(blocks().length, "block")}` : `None of ${plural(blocks().length, "block")}`, add || del ? `+${add} −${del}` : ""].filter(Boolean).join(" · ");
  };

  const Tile = (p: { block: ArchBlock }) => {
    const b = () => p.block;
    const at = () => laid().tiles.get(b().id) ?? { x: 0, y: 0, w: 0, h: 0 };
    const t = () => touched().get(b().id);
    const on = () => chosen()?.id === b().id;
    // (Its words alone: lines run behind the tile, never through them.)
    const dim = () => !!chosen() && !near(b().id);
    /** To the block lit, in the tile's own words. */
    const rel = () => (lit()?.id === b().id ? "" : litUses().has(b().id) ? (litUsers().has(b().id) ? "Uses it, used by it" : "Used by it") : litUsers().has(b().id) ? "Uses it" : "");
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
        tooltip={on() ? undefined : tip(b().purpose)}
        onMouseEnter={() => over.set(b().id)}
        onMouseLeave={() => over() === b().id && over.set(null)}
        onPress={() => (me?.focus?.(), chooseBlock(ws(), on() ? undefined : b().id))}
        onContextMenu={(e) => Menu.popup([{ label: "Change This Block…", symbol: "pencil", disabled: off(), onSelect: () => (b().planned ? build(b(), e) : change(b(), e)) }], e.pagePosition)}
        class={`absolute justify-center gap-0.5 rounded-[8px] border px-2.5 focus-visible:outline-2 focus-visible:outline-ring ${b().planned ? "border-dashed" : ""} ${on() ? (t() ? "border-primary bg-background" : "border-foreground bg-background") : t() ? "border-primary bg-background" : rel() ? "border-muted-foreground bg-background" : "border-line bg-background hover:border-muted-foreground"}`}
        style={{ left: at().x, top: at().y, width: at().w, height: at().h }}
      >
        {/* (The selection's grey is see-through: a ground under it, so no line shows in the tile.) */}
        <If when={on()}>
          <View class="absolute rounded-[7px] bg-selection" style={{ left: 0, top: 0, right: 0, bottom: 0 }} />
        </If>
        <View class={`flex-row items-center gap-1.5 transition-opacity duration-150 ${dim() ? "opacity-40" : ""}`}>
          <Text class="min-w-0 flex-1 text-[12px] font-medium text-foreground" style={{ numberOfLines: 1 }}>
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
      accessibilityLabel="Diagram"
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
              c.strokeStyle = c.fillStyle = tint(bright ? "foreground" : some ? "border" : "faint");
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

  /** Beside the diagram: what changed and what to put right, or the block chosen. */
  const Side = () => (
    <View class={`${wide() ? "h-full border-l" : "h-[42%] border-t"} shrink-0 border-line`} style={{ width: wide() ? SIDE : size().w }}>
      <If when={chosen()} else={<Overview />}>
        <View class="flex-row items-center gap-2 px-4 pt-3">
          <View class="min-w-0 flex-1">
            <Text role="header" class="text-[14px] font-semibold text-foreground" style={{ numberOfLines: 2 }}>{chosen()!.name}</Text>
            <Text class="text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>{chosen()!.area}</Text>
          </View>
          <Button label={chosen()!.planned ? "Build It…" : "Change…"} size="small" variant="prominent" disabled={off()} tooltip="Starts a message about this block to an agent you pick" onPress={((e?: At) => (chosen()!.planned ? build(chosen()!, e) : change(chosen()!, e))) as () => void} />
          <IconButton icon="close" label="Close Block" size="small" tone="muted" onPress={() => chooseBlock(ws(), undefined)} />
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
                    <Text class="min-w-0 flex-1 select-text text-[12px] leading-[17px] text-foreground">{p().text.replace(/`/g, "")}</Text>
                  </View>
                )}
              </Each>
              <If when={asked()} else={<View class="flex-row"><Button label={`Update Map${dots()}`} size="small" disabled={off()} tooltip="Asks an agent you pick" onPress={((e?: At) => ask("update", e)) as () => void} /></View>}>
                <Doing />
              </If>
            </View>
          </If>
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
      </If>
    </View>
  );
  const Overview = () => (
    <Scroll wheelLineHeight={WHEEL_LINE} class="min-h-0 flex-1" contentClass="px-4 pb-4 pt-3">
      <If when={off() || archError(ws())}>
        <View class="gap-1.5 pb-3">
          <Text class={`text-[12px] leading-[17px] ${off() ? "text-muted-foreground" : "text-warning-text"}`}>{off() ? offText() : `Couldn't read the changes: ${archError(ws())}`}</Text>
          <If when={!off()}>
            <View class="flex-row"><Button label="Try Again" size="small" onPress={() => void refreshArch(ws(), { fresh: true })} /></View>
          </If>
        </View>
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
                accessibilityLabel={`${byId().get(t().id)?.name ?? t().id}: show it`}
                onPress={() => chooseBlock(ws(), t().id)}
                class="-mx-1.5 min-h-[26px] flex-row items-center gap-2 rounded-[5px] px-1.5 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
              >
                <Text class="min-w-0 flex-1 text-[12px] text-foreground" style={{ numberOfLines: 1 }}>{byId().get(t().id)?.name ?? t().id}</Text>
                <If when={t().files.length} else={<Text class="text-[11px] text-muted-foreground">{t().map === "new" ? "New" : "Map edited"}</Text>}>
                  <Counts add={t().add} del={t().del} />
                </If>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={current() && view()?.removed?.length}>
        <Lines title="Removed from the map" list={view()!.removed!} />
      </If>
      <If when={current() && view()?.outside?.length}>
        <FileRows title="Changed in no block" files={view()!.outside!} />
      </If>
      <If when={problems().length}>
        <View class="gap-1.5 pt-5">
          <View class="flex-row items-center gap-1.5">
            <Icon name="warning" size={13} tint={tint("warning")} />
            <Text role="header" class="min-w-0 flex-1 text-[13px] font-semibold text-foreground">{`${plural(problems().length, "thing")} to fix in the map`}</Text>
          </View>
          <Each of={problems()} key={(p) => p.text}>
            {(p) => <Text class="select-text text-[12px] leading-[17px] text-muted-foreground">{p().text.replace(/`/g, "")}</Text>}
          </Each>
          <If when={asked()} else={<View class="flex-row pt-1"><Button label={`Update Map${dots()}`} size="small" disabled={off()} tooltip="Asks an agent you pick" onPress={((e?: At) => ask("update", e)) as () => void} /></View>}>
            <Doing />
          </If>
        </View>
      </If>
      <If when={!problems().length && asked()}>
        <View class="pt-5"><Doing /></View>
      </If>
      <If when={advice().length}>
        <View class="pt-2"><Lines title="Worth a thought" list={advice().map((p) => p.text)} /></View>
      </If>
      <Text class="pt-5 text-[11px] leading-[16px] text-muted-foreground">
        {few() && !ties().some((t) => t.tight) ? "Arrows run from what uses to what is used, as the code has it."
          : few() ? "Arrows run from what uses to what is used, as the code has it. Point at a block for its ties inside its area." : "Arrows run from the areas that use to those used, as the code has it. Point at a block for its own ties."}
        {ties().some((t) => t.dash) ? " Dashed ones are told by the map, not seen in the code." : ""}
      </Text>
    </Scroll>
  );
  /** Who is at what was asked for, a press away. */
  const Doing = () => (
    <View class="flex-row items-center gap-2">
      <Spinner size={12} />
      <Text class="min-w-0 shrink text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>{askedOf() ? `${askedOf()!.providerLabel} is at it` : "Asking…"}</Text>
      <If when={askedOf()}>
        <Button label="Open Chat" size="small" onPress={() => select(askedOf()!.id)} />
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
        <Text class="text-center text-[13px] font-medium text-foreground">{doing() ? `The map of ${name()} is being written…` : foreign() && !beside() ? `${view()?.file} isn't a map yet` : `No architecture of ${name()} yet`}</Text>
        <Text class="max-w-[400px] text-center text-[12px] leading-[17px] text-muted-foreground">
          {doing()
            ? "The agent reads the project first, so this takes a few minutes. The diagram shows here once it is written."
            : foreign() && !beside()
              ? "This project describes its architecture in a form of its own. Converting rewrites that file as areas and blocks, and keeps what still holds."
              : "A diagram of the project's parts and who uses whom, read from the code. You see which parts each change touches, and ask for changes part by part. Agents don't need it to work."}
        </Text>
        <View class="pt-1">
          <If when={!doing()} else={<Doing />}>
            <View class="flex-row gap-2">
              <Button label={foreign() && !beside() ? `Convert to a Map${dots()}` : `Create Architecture${dots()}`} variant="prominent" disabled={off() || !!asked()} onPress={((e?: At) => ask(foreign() && !beside() ? "convert" : "create", e)) as () => void} />
              <If when={beside()}>
                <Button label={`Convert That File${dots()}`} disabled={off() || !!asked()} tooltip={`Rewrites ${view()?.file} as the map`} onPress={((e?: At) => ask("convert", e)) as () => void} />
              </If>
            </View>
          </If>
        </View>
        <If when={off()}>
          <Text class="text-center text-[12px] text-muted-foreground">{offText()}</Text>
        </If>
        <If when={!doing() && !off()}>
          <Text class="max-w-[400px] text-center text-[11px] text-muted-foreground">{beside() ? `An agent writes ARCHITECTURE.md. ${view()?.file} is there already and stays as it is, unless you convert it.` : `An agent ${foreign() ? "rewrites that file" : "writes ARCHITECTURE.md"} in this folder.`}</Text>
        </If>
      </View>
    );
  };

  return (
    <View
      role="region"
      accessibilityLabel="Architecture"
      class="flex-1 bg-background"
    >
      <View desktop={{ windowDrag: true }} class={`h-[52px] flex-row items-center gap-1 border-b border-line pr-3 ${!isSidebarShown() ? "pl-[84px]" : "pl-4"}`}>
        <If when={!isSidebarShown()}>
          <IconButton icon="sidebar" label="Show Sidebar" shortcut={keyLabel("sidebar")} tone="muted" onPress={toggleSidebar} />
        </If>
        <If when={place().machine}>
          <Text class="max-w-[160px] shrink text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>{machineName(place().machine)}</Text>
          <Text class="text-[13px] text-faint">·</Text>
        </If>
        <Text class="min-w-0 shrink text-[13px] text-muted-foreground" style={{ numberOfLines: 1 }}>{name()}</Text>
        <Text class="text-[13px] text-faint">/</Text>
        <Text class="shrink-0 text-[13px] font-medium text-foreground">Architecture</Text>
        <View class="flex-1" />
        <If when={view()?.state === "map" && view()?.git}>
          <PullDown keep label={marksText()} a11y={`Marked: ${marksText()}. Change`} tooltip="Whose changes are marked" onPress={pickMarks} />
        </If>
        <If when={!archLoading(ws())} else={<View class="h-[28px] w-[28px] items-center justify-center"><Spinner size={12} /></View>}>
          <IconButton icon="refresh" label="Refresh" tone="muted" disabled={off()} onPress={() => void refreshArch(ws(), { fresh: true })} />
        </If>
        <If when={view()?.state === "map"}>
          <IconButton icon="more" label="Map Actions" tone="muted" onPress={more} />
        </If>
        <IconButton icon="close" label="Close Architecture" shortcut={keyLabel("arch")} tone="muted" onPress={() => showArch(null)} />
      </View>
      <View class="min-h-0 flex-1" onLayout={(e) => size.set({ w: Math.round(e.bounds.size.width), h: Math.round(e.bounds.size.height) })}>
        <If
          when={view()}
          else={
            <View class="flex-1 items-center justify-center gap-2 px-6 pb-10">
              <Text class="max-w-[400px] text-center text-[12px] text-muted-foreground">{off() ? offText() : (archError(ws()) ?? "Reading the project…")}</Text>
              <If when={!off() && archError(ws())}>
                <Button label="Try Again" size="small" onPress={() => void refreshArch(ws(), { fresh: true })} />
              </If>
            </View>
          }
        >
          <If when={view()?.state === "map"} else={<Empty />}>
            <If when={size().w}>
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
