// Who talks to whom in a swarm: the coordinator in the middle, its workers on a ring, the user on top once they are in
// it. A line is wider for more posts and stronger for newer ones; a post that comes travels along it, and Replay runs the
// board again. A press on a member opens its chat.
import { Canvas, cleanup, computed, effect, Scroll, signal, Text, untracked, View } from "nsh";
import type { Swarm, SwarmPost } from "../lib/core";
import { statusOf } from "../lib/status";
import { along, curve, edgesNow, edgesOf, FLIGHT_MS, freshness, nameSpots, replayStep, ringNodes, weight, YOU, type GraphNode, type Spot } from "../lib/swarmgraph";
import { boardOf, boardStale, COORDINATOR, loadBoard, nameOf, postsOf } from "../lib/swarms";
import { agentById, agentOffline, select, selectedAgentId, swarmAway } from "../store";
import { IconButton } from "../ui/Button";
import { Icon, ProviderGlyph } from "../ui/Icon";
import { reduced, WHEEL_LINE } from "../ui/motion";
import { StatusDot } from "../ui/Status";
import { tint } from "../ui/theme";
import { tip } from "../ui/Tip";

/** A member's agent, while it is still in the app. */
export const memberAgent = (s: Swarm, name: string) => {
  const m = s.members.find((x) => x.name === name && !x.removed);
  return m?.agent ? agentById(m.agent) : undefined;
};

/** So many posts that came at once are shown on their way; of more, the last ones. */
const FLIGHTS = 6;
type Flight = { from: string; to: string; at: number };

export function SwarmGraph(props: { swarm: Swarm }) {
  const s = () => props.swarm;
  const id = untracked(() => props.swarm.id);
  const posts = () => postsOf(id);
  effect(() => {
    if (swarmAway(s())) return;
    if (s().seq > (posts().at(-1)?.seq ?? 0) || !boardOf(id) || boardStale(id)) void loadBoard(id);
  });

  // ---- the shape. (By what it hangs on, as text: a post more moves nobody.)
  const size = signal({ w: 0, h: 0 });
  const shape = computed(() => JSON.stringify([s().members.filter((m) => !m.removed && m.name !== COORDINATOR).map((m) => m.name), s().links.some((l) => l.from === YOU || l.to === YOU), size().w, size().h]));
  const ring = computed(() => ringNodes(...(JSON.parse(shape()) as [string[], boolean, number, number])));
  const nodes = () => ring().nodes;
  const at = computed(() => new Map(nodes().map((n) => [n.name, n])));
  const links = computed(() => s().links.filter((l) => l.from !== l.to && at().has(l.from) && at().has(l.to)));
  // (All there are, also while a replay has drawn only some: a name that moved with each post would hop about.)
  const pairs = computed(() => links().map((l) => `${l.from} ${l.to}`).sort().join("\n"));
  const spots = computed(() => nameSpots(nodes(), pairs().split("\n").filter(Boolean).map((p) => ({ from: p.split(" ")[0]!, to: p.split(" ")[1]! })), size().w, ring().tall));
  const over = signal<string | null>(null);

  // ---- what moves
  const now = signal(0);
  const flights = signal<readonly Flight[]>([]);
  const replay = signal<{ at: number; step: number; posts: readonly SwarmPost[] } | null>(null);
  let frame: number | undefined;
  let drawn = 0;
  const tick = () => {
    frame = undefined;
    const t = Date.now();
    // (Thirty a second are enough for a dot.)
    if (t - drawn >= 30) {
      drawn = t;
      now.set(t);
      const r = untracked(replay);
      if (r && t - r.at > (r.posts.length + 4) * r.step) replay.set(null);
      if (untracked(flights).some((f) => t - f.at > FLIGHT_MS)) flights.update((l) => l.filter((f) => t - f.at <= FLIGHT_MS));
    }
    if (untracked(replay) || untracked(flights).length) run();
  };
  const run = () => void (frame ??= requestAnimationFrame(tick));
  cleanup(() => frame !== undefined && cancelAnimationFrame(frame));
  let top = untracked(() => boardOf(id)?.at(-1)?.seq);
  effect(() => {
    const list = boardOf(id);
    const last = list?.at(-1)?.seq;
    if (last === undefined) return;
    const was = top;
    top = last;
    // The board as it was found is no news.
    if (was === undefined || last <= was || untracked(replay) || reduced()) return;
    const t = Date.now();
    const came = list!.filter((p) => p.seq > was).slice(-FLIGHTS);
    untracked(() => flights.update((l) => [...l, ...came.flatMap((p, i) => p.to.map((to) => ({ from: p.from, to, at: t + i * 120 })))]));
    untracked(run);
  });
  const play = () => {
    if (untracked(replay)) return replay.set(null);
    const list = untracked(posts);
    if (!list.length) return;
    flights.set([]);
    const t = Date.now();
    now.set(t);
    replay.set({ at: t, step: replayStep(list.length), posts: list });
    run();
  };
  /** The post a replay is at. */
  const upto = computed(() => {
    const r = replay();
    return r ? Math.max(0, Math.min(r.posts.length - 1, Math.floor((now() - r.at) / r.step))) : -1;
  });
  const edges = computed(() => (upto() >= 0 ? edgesOf(untracked(replay)!.posts, upto() + 1).filter((e) => e.from !== e.to && at().has(e.from) && at().has(e.to)) : edgesNow(links(), posts())));
  const newest = () => (upto() >= 0 ? untracked(replay)!.posts[upto()]!.seq : (posts().at(-1)?.seq ?? s().seq));
  const moving = (): Flight[] => {
    const r = replay();
    if (!r) return [...flights()];
    if (reduced()) return [];
    const i = upto();
    return r.posts.slice(Math.max(0, i - Math.ceil(FLIGHT_MS / r.step)), i + 1).flatMap((p) => p.to.map((to) => ({ from: p.from, to, at: r.at + r.posts.indexOf(p) * r.step })));
  };
  const caption = () => {
    const p = upto() >= 0 ? untracked(replay)?.posts[upto()] : undefined;
    return p && `#${p.seq}  ${nameOf(p.from)}: ${p.text.replace(/\s+/g, " ").slice(0, 200)}`;
  };

  const sum = (key: "from" | "to", name: string) => links().filter((l) => l[key] === name).reduce((n, l) => n + l.n, 0);
  return (
    <View class="min-h-0 flex-1">
      <View class="min-h-0 flex-1" onLayout={(e) => size.set({ w: Math.round(e.bounds.size.width), h: Math.round(e.bounds.size.height) })}>
        <If when={size().w > 0}>
          <Scroll wheelLineHeight={WHEEL_LINE} class="flex-1">
            <View style={{ height: ring().tall }}>
              <Canvas
                style={{ position: "absolute", left: 0, top: 0, width: size().w, height: ring().tall, pointerEvents: "none" }}
                draw={(c) => {
                  const hot = over();
                  const last = newest();
                  // (The newest on top, and those of the member pointed at over all.)
                  const lit = (e: { from: string; to: string }) => hot === e.from || hot === e.to;
                  const list = [...edges()].sort((x, y) => Number(lit(x)) - Number(lit(y)) || (x.last ?? 0) - (y.last ?? 0));
                  for (const e of list) {
                    const k = curve(at().get(e.from)!, at().get(e.to)!);
                    const you = e.from === YOU || e.to === YOU;
                    const f = freshness(e, last);
                    c.globalAlpha = lit(e) ? 0.9 : hot ? 0.07 : you ? 0.25 + 0.5 * f : 0.12 + 0.4 * f;
                    c.strokeStyle = c.fillStyle = tint(lit(e) || you ? "primary" : "foreground");
                    c.lineWidth = weight(e.n);
                    const l = Math.hypot(k.x1 - k.qx, k.y1 - k.qy) || 1;
                    const ux = (k.x1 - k.qx) / l, uy = (k.y1 - k.qy) / l;
                    const head = 4.5 + c.lineWidth;
                    c.beginPath();
                    c.moveTo(k.x0, k.y0);
                    // (To the head's foot: a line under it would show through.)
                    c.quadraticCurveTo(k.qx, k.qy, k.x1 - ux * head, k.y1 - uy * head);
                    c.stroke();
                    c.beginPath();
                    c.moveTo(k.x1, k.y1);
                    c.lineTo(k.x1 - ux * head - uy * head * 0.55, k.y1 - uy * head + ux * head * 0.55);
                    c.lineTo(k.x1 - ux * head + uy * head * 0.55, k.y1 - uy * head - ux * head * 0.55);
                    c.closePath();
                    c.fill();
                  }
                }}
              />
              <Each of={nodes()} key={(n) => n.name}>{(n) => <Name node={n()} spot={spots().get(n().name)} shown={over() === n().name} />}</Each>
              <Canvas
                style={{ position: "absolute", left: 0, top: 0, width: size().w, height: ring().tall, pointerEvents: "none" }}
                draw={(c) => {
                  for (const f of moving()) {
                    const a = at().get(f.from), b = at().get(f.to);
                    const t = (now() - f.at) / FLIGHT_MS;
                    if (!a || !b || a === b || t < 0 || t > 1) continue;
                    const [x, y] = along(curve(a, b), 1 - (1 - t) ** 3);
                    const fade = t > 0.85 ? (1 - t) / 0.15 : 1;
                    c.fillStyle = tint("primary");
                    for (const [r, o] of [[7, 0.2], [3.25, 1]] as const) {
                      c.globalAlpha = o * fade;
                      c.beginPath();
                      c.arc(x, y, r, 0, Math.PI * 2);
                      c.fill();
                    }
                  }
                }}
              />
              <Each of={nodes()} key={(n) => n.name}>
                {(n) => <Member swarm={s()} node={n()} words={`${nameOf(n().name)}: wrote ${sum("from", n().name)}, was written to ${sum("to", n().name)}`} onOver={(on) => (on ? over.set(n().name) : over() === n().name && over.set(null))} />}
              </Each>
            </View>
          </Scroll>
        </If>
        <View class="absolute right-2 top-1">
          <IconButton icon={replay() ? "stop" : "history"} label={replay() ? "Stop Replay" : "Replay"} size="small" tone="muted" disabled={!posts().length} onPress={play} />
        </View>
      </View>
      <Text class={`px-4 pb-3 text-center text-[11px] ${caption() ? "text-muted-foreground" : "text-faint"}`} style={{ numberOfLines: 1 }}>
        {caption() ?? (links().length ? "Wider for more posts, stronger for newer ones." : "Lines show here as members write to each other.")}
      </Text>
    </View>
  );
}

function Name(props: { node: GraphNode; spot: Spot | undefined; shown: boolean }) {
  return (
    <If when={props.spot && (!props.spot.hidden || props.shown)}>
      {/* (Where a line runs through it all the same, it stops short of the letters, as on a printed map.) */}
      <View class={`absolute h-[16px] justify-center rounded-[4px] ${props.spot!.crossed || props.spot!.hidden ? "bg-background" : ""}`} style={{ left: props.spot!.x, top: props.spot!.y, width: props.spot!.w, pointerEvents: "none" }} accessibilityElementsHidden>
        <Text class={`text-center text-[12px] leading-[16px] ${props.node.name === COORDINATOR ? "font-semibold" : ""} text-foreground`} style={{ numberOfLines: 1 }}>{nameOf(props.node.name)}</Text>
      </View>
    </If>
  );
}

/** A member's disc: what it runs on, and how it stands at its edge; a tick once all that was given to it is done. */
function Member(props: { swarm: Swarm; node: GraphNode; words: string; onOver: (on: boolean) => void }) {
  const n = () => props.node;
  const a = () => memberAgent(props.swarm, n().name);
  const you = () => n().name === YOU;
  const lead = () => n().name === COORDINATOR;
  const here = () => !!a() && selectedAgentId() === a()!.id;
  const st = () => (a() && !agentOffline(a()) ? statusOf({ ...a()!, unread: false }) : undefined);
  const done = () => {
    const own = props.swarm.tasks.filter((t) => t.owner === n().name && !t.dropped);
    return st()?.mark === "none" && own.length > 0 && own.every((t) => t.doneMs);
  };
  const ground = () => (you() ? "bg-primary" : lead() ? "border-2 border-foreground bg-card" : a() ? "border border-border bg-card" : "border border-dashed border-border bg-background");
  return (
    <View
      role="button"
      focusable
      accessibilityLabel={`${props.words}${a() ? ". Open its chat" : ""}`}
      tooltip={tip(props.words)}
      onMouseEnter={() => props.onOver(true)}
      onMouseLeave={() => props.onOver(false)}
      onFocus={() => props.onOver(true)}
      onBlur={() => props.onOver(false)}
      onPress={() => a() && select(a()!.id)}
      class={`absolute items-center justify-center rounded-full ${ground()} ${here() ? "border-primary" : ""} hover:border-primary focus-visible:outline-2 focus-visible:outline-ring`}
      style={{ left: n().x - n().r, top: n().y - n().r, width: n().r * 2, height: n().r * 2 }}
    >
      <If when={!you()} else={<Text class="text-[11px] font-semibold text-primary-foreground">You</Text>}>
        <If when={a()}>
          <ProviderGlyph provider={a()!.provider} size={lead() ? 20 : n().r > 14 ? 15 : 12} active={!!st() && st()!.mark !== "none"} />
        </If>
        <View class="absolute h-[12px] w-[12px] items-center justify-center rounded-full bg-background" style={{ left: n().r * 1.72 - 7, top: n().r * 1.72 - 7 }}>
          <If when={st()} else={<View class="h-[6px] w-[6px] rounded-full border border-faint" />}>
            <If when={done()} else={<StatusDot status={st()!} size={7} />}>
              <Icon name="check" size={9} tint={tint("success")} />
            </If>
          </If>
        </View>
      </If>
    </View>
  );
}
