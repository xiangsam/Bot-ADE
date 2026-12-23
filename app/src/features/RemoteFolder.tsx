// New Agent's folder on another machine: this Mac's Open panel can't see it, so the machine's own
// projects and recent folders, a path typed and checked there (fs.isDir), and a small browser of
// its folders (fs.listDirs).
import { effect, Scroll, signal, Text, untracked, View } from "nsh";
import { WHEEL_LINE } from "../ui/motion";
import { Button as BaseButton, Input } from "nsh/base";
import { errorText, isDirOn, listDirsOn, machineName, projectsOn, recentOn } from "../store";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Spinner } from "../ui/Status";
import { tint } from "../ui/theme";
import { tip } from "../ui/Tip";

/** The last part of a path, for a chip ("/home/ade/app" → "app"). */
const baseName = (p: string) => p.replace(/\/+$/, "").split("/").pop() || p;
/** A chip's words: the home folder is "~", as it is typed. */
const placeLabel = (p: { path: string; name: string }) => (/^\/(home\/[^/]+|root|Users\/[^/]+)\/?$/.test(p.path) ? "~" : p.name || baseName(p.path));

/** The folder field for a remote machine. `onCheck` hears whether the path is a folder there, and
 * its resolved form (`~` expanded); a start waits for that. */
export function RemoteFolderPicker(props: {
  machine: string;
  value: string;
  onChange: (path: string) => void;
  onCheck: (ok: boolean, resolved: string) => void;
  invalid?: boolean;
}) {
  const places = signal<Array<{ path: string; name: string }>>([]);
  const browsing = signal(false);
  const problem = signal("");
  // A path asked about whose answer hasn't come yet.
  const checking = signal(false);
  // The machine's projects and recent folders, once per machine chosen.
  effect(() => {
    const m = props.machine;
    let live = true;
    Promise.all([projectsOn(m), recentOn(m)]).then(([projects, recent]) => {
      if (!live) return;
      const seen = new Set<string>();
      const list = [...projects, ...recent.map((r) => ({ path: r.path, name: r.name }))].filter((p) => !seen.has(p.path) && seen.add(p.path));
      places.set(list.slice(0, 6));
      // An empty field starts on its first project, as New Agent does on this Mac.
      if (!untracked(() => props.value) && list[0]) props.onChange(list[0].path);
    });
    return () => (live = false);
  });
  // Is it a folder there? Checked once typing pauses; the latest answer wins, and until it comes
  // the old one no longer counts, so a start can't use the previous folder.
  let asked = 0;
  effect(() => {
    const path = props.value.trim();
    const m = props.machine;
    const n = ++asked;
    problem.set("");
    untracked(() => props.onCheck(false, ""));
    checking.set(!!path);
    if (!path) return;
    const t = setTimeout(
      () =>
        isDirOn(m, path).then(
          (r) => {
            if (n !== asked) return;
            checking.set(false);
            problem.set(r.ok ? "" : `No folder ${path} on ${machineName(m)}.`);
            props.onCheck(r.ok, r.ok ? r.path : "");
          },
          (e) => {
            if (n !== asked) return;
            checking.set(false);
            problem.set(`${errorText(e, undefined, m)}.`);
          },
        ),
      250,
    );
    return () => clearTimeout(t);
  });
  return (
    <View class="gap-2">
      <View class="flex-row items-center gap-2">
        <View class={`h-[34px] flex-1 flex-row items-center gap-2 rounded-[8px] border bg-field px-3 ${props.invalid || problem() ? "border-destructive" : "border-input"}`}>
          <Icon name="folder" size={15} tint={tint("muted-foreground")} />
          <Input
            value={props.value}
            onChange={({ value }) => props.onChange(value)}
            placeholder="~/project"
            accessibilityLabel={`Folder on ${machineName(props.machine)}`}
            autoCorrect={false}
            autoCapitalize="none"
            class="h-[30px] flex-1 font-mono text-[12px] text-foreground"
          />
          <If when={checking()}>
            <Text class="text-[11px] text-faint">Checking…</Text>
          </If>
        </View>
        <Button label={browsing() ? "Done" : "Browse…"} onPress={() => browsing.set(!browsing())} />
      </View>
      <If when={browsing()}>
        <RemoteBrowser
          machine={props.machine}
          start={props.value.trim() || "~"}
          onPick={(path) => {
            props.onChange(path);
            browsing.set(false);
          }}
        />
      </If>
      {/* One row under the field: what's wrong with the folder, else the machine's projects and
          recent folders to pick from. Kept the same height, so the dialog doesn't jump. */}
      <View class="min-h-[24px] flex-row flex-wrap items-center gap-1.5">
        <If when={problem()}>
          <Text class="text-[11px] text-destructive" style={{ numberOfLines: 1 }}>
            {problem()}
          </Text>
        </If>
        <If when={!problem() && places().length}>
          <Text class="pr-0.5 text-[11px] text-faint">Recent</Text>
        </If>
        <Each of={problem() ? [] : places()} key={(p) => p.path}>
          {(p) => (
            <BaseButton
              onPress={() => props.onChange(p().path)}
              accessibilityLabel={`Use ${p().name} on ${machineName(props.machine)}`}
              tooltip={tip(p().path)}
              class={`h-[24px] flex-row items-center rounded-[7px] px-2.5 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-ring ${props.value === p().path ? "bg-selection" : "hover:bg-hover"}`}
            >
              <Text class={`text-[12px] ${props.value === p().path ? "font-medium text-foreground" : "text-muted-foreground"}`}>{placeLabel(p())}</Text>
            </BaseButton>
          )}
        </Each>
      </View>
    </View>
  );
}

/** A remote machine's folders, one level at a time: press one to go in, ↑ to go up, then Use. */
export function RemoteBrowser(props: { machine: string; start: string; onPick: (path: string) => void }) {
  const at = signal<{ path: string; dirs: string[]; truncated: boolean } | null>(null);
  const error = signal("");
  // A listing on its way: the folder shown is no longer the one to use.
  const loading = signal(false);
  // The latest listing asked for wins.
  let asked = 0;
  const go = (path: string) => {
    const n = ++asked;
    const m = props.machine;
    error.set("");
    loading.set(true);
    listDirsOn(m, path).then(
      (r) => {
        if (n !== asked) return;
        loading.set(false);
        at.set(r);
      },
      (e) => {
        if (n !== asked) return;
        loading.set(false);
        // A typed path that isn't a folder there: start from home instead.
        if (!at() && path !== "~") return go("~");
        error.set(errorText(e, undefined, m));
      },
    );
  };
  // Starts again when another machine is chosen.
  effect(() => {
    props.machine;
    untracked(() => {
      at.set(null);
      go(props.start);
    });
  });
  // Up to the machine's root, as far as its account can read.
  const parent = () => {
    const p = at()?.path ?? "/";
    return p === "/" ? null : p.replace(/\/[^/]+\/?$/, "") || "/";
  };
  const join = (dir: string) => `${at()!.path === "/" ? "" : at()!.path}/${dir}`;
  return (
    <View class="overflow-hidden rounded-[10px] border border-line bg-card" accessibilityLabel={`Folders on ${machineName(props.machine)}`}>
      <View class="h-[32px] flex-row items-center gap-2 border-b border-line px-2.5">
        <BaseButton
          onPress={() => parent() && go(parent()!)}
          disabled={!parent()}
          accessibilityLabel="Enclosing folder"
          class={`h-[22px] w-[22px] items-center justify-center rounded-[5px] hover:bg-hover ${parent() ? "" : "opacity-40"}`}
        >
          <Icon name="chevron-up" size={11} tint={tint("muted-foreground")} />
        </BaseButton>
        <Text class="min-w-0 flex-1 font-mono text-[12px] text-foreground" style={{ numberOfLines: 1 }}>
          {at()?.path ?? "…"}
        </Text>
        <Button label="Use This Folder" size="small" variant="prominent" disabled={!at() || loading()} onPress={() => at() && !loading() && props.onPick(at()!.path)} />
      </View>
      <Scroll wheelLineHeight={WHEEL_LINE} class="max-h-[168px]">
        <If when={loading()}>
          <View class="h-[26px] flex-row items-center gap-2 px-3">
            <Spinner size={11} />
            <Text class="text-[12px] text-faint">Loading…</Text>
          </View>
        </If>
        <If when={error()}>
          <Text class="px-3 py-2 text-[12px] text-destructive">{error()}</Text>
        </If>
        <If when={at() && !loading() && !at()!.dirs.length && !error()}>
          <Text class="px-3 py-2 text-[12px] text-faint">No folders in here.</Text>
        </If>
        <Each of={loading() ? [] : (at()?.dirs ?? [])} key={(d) => d}>
          {(d) => (
            <BaseButton
              onPress={() => go(join(d()))}
              accessibilityLabel={`Open folder ${d()}`}
              class="h-[26px] flex-row items-center gap-2 px-3 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
            >
              <Icon name="folder" size={13} tint={tint("muted-foreground")} />
              <Text class="min-w-0 flex-1 text-[12px] text-foreground" style={{ numberOfLines: 1 }}>
                {d()}
              </Text>
              <Icon name="chevron-right" size={9} tint={tint("faint")} />
            </BaseButton>
          )}
        </Each>
        <If when={at()?.truncated}>
          <Text class="px-3 py-1.5 text-[11px] text-faint">Only the first 500 are listed. Type the path to go further.</Text>
        </If>
      </Scroll>
    </View>
  );
}
