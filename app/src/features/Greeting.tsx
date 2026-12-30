// Shepherd's face where it is met (the top of its chats): it says hello once in each part of the day, wears
// something on a holiday, blinks while it sits, sleeps while it dreams, and is glad of a pat. Everything moves
// for a moment and then rests; nothing moves with Reduce Motion. Settings ▸ Appearance turns the greetings and
// the outfits off.
import { cleanup, computed, effect, lifecycle, signal, Text, untracked, View } from "nsh";
import { greetingAt, wearOn } from "../lib/greet";
import { tr } from "../lib/i18n";
import { attentionCount, agentById, dream, setSetting, settings, settingsRead, settingsWindow, steady, threadKind } from "../store";
import { Falls, moodOf, ShepherdAvatar } from "../ui/Icon";
import { reduced } from "../ui/motion";
import { Presence } from "../ui/Presence";
import type { Mood, Sprinkle } from "../ui/shepherd";

const SAID_MS = 7_000;
const GLAD_MS = 2_200;
/** (Worked out apart: another setting's change is no new visit.) */
const wanted = computed(() => settings().greetings !== false);

const said = signal<string | undefined>(undefined);
const falling = signal<{ kind: Sprinkle; n: number } | undefined>(undefined);
/** Glad for a moment. */
function createGlad() {
  const on = signal(false);
  let t: ReturnType<typeof setTimeout> | undefined;
  return {
    on: () => on(),
    cheer() {
      on.set(true);
      clearTimeout(t);
      t = setTimeout(() => on.set(false), GLAD_MS);
    },
    end: () => clearTimeout(t),
  };
}
/** Of the hello: the main chat's faces. A pat is the face's own. */
const hello = createGlad();

/** Says hello in the main chat, when it is come to: opened, or its window brought to the front. */
export function followGreetings() {
  let quiet: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    if (lifecycle() !== "active" || !settingsRead() || settingsWindow().open) return;
    if (!wanted()) return;
    // (A moment for the chat to be there first.)
    const t = setTimeout(() => {
      const g = greetingAt(new Date(), untracked(settings).greeted);
      if (!g) return;
      setSetting("greeted", g.mark);
      said.set(g.words);
      hello.cheer();
      if (g.falls && !reduced()) falling.set({ kind: g.falls, n: (untracked(falling)?.n ?? 0) + 1 });
      clearTimeout(quiet);
      quiet = setTimeout(() => said.set(undefined), SAID_MS);
    }, 700);
    return () => clearTimeout(t);
  });
  cleanup(() => {
    clearTimeout(quiet);
    said.set(undefined);
    falling.set(undefined);
  });
}

/** What falls past the top of the main chat, once, on some holidays. Over everything, and in nobody's way. */
export function HolidayFalls() {
  return (
    <If when={falling()}>
      <View class="absolute top-0" style={{ pointerEvents: "none" }}>
        <Falls kind={falling()!.kind} width={520} height={280} onDone={() => falling.set(undefined)} />
      </View>
    </If>
  );
}

/** The face at `size`; a press pats it. `badge`: in a round badge of its own, over the chat. */
export function ShepherdFace(props: { agentId: string; size: number; badge?: string }) {
  const agent = () => agentById(props.agentId);
  const main = () => threadKind(agent()) === "general";
  const patted = createGlad();
  const hearts = signal(0);
  const pat = () => {
    patted.cheer();
    if (!reduced()) hearts.set(untracked(hearts) + 1);
  };
  // The day's outfit: looked at again as the app comes to the front, and past midnight while it stays there.
  const now = signal(Date.now());
  effect(() => {
    if (lifecycle() !== "active") return;
    now.set(Date.now());
    const day = setInterval(() => now.set(Date.now()), 10 * 60_000);
    return () => clearInterval(day);
  });
  cleanup(() => patted.end());
  const dreams = () => {
    const d = dream();
    return !!d?.running && (d.projects?.find((p) => p.running)?.project ?? "") === (main() ? "" : (agent()?.thread?.project ?? "-"));
  };
  const mood = (): Mood => {
    if (dreams()) return "sleep";
    const m = moodOf(steady(agent()));
    // (What it has to say comes first: at work, or needing the user, it isn't only glad.)
    return (patted.on() || (main() && hello.on())) && (m === "sit" || m === "happy") ? "happy" : m;
  };
  const face = () => <ShepherdAvatar size={props.size} mood={mood()} wear={wanted() ? wearOn(new Date(now())) : undefined} blinks />;
  return (
    // (A screen reader hears how it is from the badge; a pat is only for the eye.)
    <View onPress={pat} accessible={!!props.badge} role={props.badge ? "image" : undefined} accessibilityLabel={props.badge} accessibilityElementsHidden={!props.badge}>
      <If when={props.badge} else={face()}>
        <View
          class="items-center justify-center overflow-hidden rounded-full border border-border bg-popover-glass shadow-md"
          style={{ width: props.size + 4, height: props.size + 4 }}
          macos={{ backdrop: { material: "popover", blending: "withinWindow" } }}
        >
          {face()}
        </View>
      </If>
      <If when={hearts()}>
        {/* (Over the badge, which cuts off what is in it.) */}
        <View class="absolute" style={{ pointerEvents: "none", left: 0, top: props.badge ? 0 : -props.size * 0.3 }}>
          <Each of={[hearts()]} key={(n) => n}>
            {() => <Falls kind="hearts" width={props.size} height={props.size * 0.6} onDone={() => hearts.set(0)} />}
          </Each>
        </View>
      </If>
    </View>
  );
}

/** "Good morning · 2 agents need you", beside the face in the main chat for a few seconds. */
export function SaidBeside(props: { agentId: string; size: number }) {
  const needs = () => attentionCount();
  const count = () => (needs() === 1 ? tr("1 agent needs you") : tr("%{n} agents need you", { n: needs() }));
  const on = () => !!said() && threadKind(agentById(props.agentId)) === "general";
  let words = "";
  // (Kept while it fades out.)
  const text = () => (words = said() ? tr(said()!) : words);
  return (
    <View class="absolute w-[260px] items-start" style={{ pointerEvents: "none", left: props.size + 12, top: props.size / 2 - (needs() ? 24 : 16) }}>
      <Presence when={on()} rise={4}>
        <View class="gap-0.5 rounded-[14px] rounded-bl-[4px] border border-border bg-popover px-3 py-1.5 shadow-md" accessibilityLiveRegion="polite" accessible accessibilityLabel={needs() ? `${text()}. ${count()}` : text()}>
          <Text class="text-[13px] font-medium text-foreground" style={{ numberOfLines: 1 }}>{text()}</Text>
          <If when={needs()}>
            <Text class="text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>{count()}</Text>
          </If>
        </View>
      </Presence>
    </View>
  );
}
