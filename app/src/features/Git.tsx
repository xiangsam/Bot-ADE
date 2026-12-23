// Git around an agent, at the foot of the Changes inspector: one action that follows the branch's
// state (Commit… / Push / Create Pull Request / the pull request itself), the commit sheet with a
// file checklist, the pull request sheet, and the pull request's pill in the header.
import { effect, Scroll, signal, Text, View } from "nsh";
import { WHEEL_LINE } from "../ui/motion";
import { Button as BaseButton, Dialog, Input } from "nsh/base";
import { windowState } from "nsh/desktop";
import type { Agent } from "../lib/core";
import { agentOffline, agentById, gitDraftOf, keepGitDraft, machineName, worktreeById } from "../store";
import { commitChanges, createPullRequest, gitStateOf, loadChanges, openWebUrl, pullRequestOf, pushBranch, showChanges, type PullRequest, type RepoState } from "../store";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Checkbox } from "../ui/Checkbox";
import { Spinner } from "../ui/Status";
import { tint } from "../ui/theme";
import { parseDiff, type FileChange } from "./Changes";
import { tip } from "../ui/Tip";

/** What the branch can do next, and why not when it can't. */
export function nextAction(st: RepoState | null | undefined, pr: PullRequest | null | undefined): { kind: "commit" | "push" | "pr" | "open-pr" | "none"; reason?: string } {
  if (!st) return { kind: "none", reason: "Not in a git repository." };
  if (st.dirty > 0) return { kind: "commit" };
  if (st.detached) return { kind: "none", reason: "Detached HEAD: check out a branch to push." };
  if (!st.hasCommits) return { kind: "none", reason: "Nothing committed yet." };
  // Ahead and behind: a plain push would be refused as non-fast-forward.
  if (st.remote && st.ahead > 0 && st.behind > 0) return { kind: "none", reason: `${st.behind} behind ${st.upstream}: pull first.` };
  if (pr && pr.state === "OPEN") return st.ahead > 0 && st.remote ? { kind: "push" } : { kind: "open-pr" };
  if (!st.remote) return { kind: "none", reason: st.ahead ? "No remote to push to." : "Everything is committed." };
  if (st.ahead > 0) return { kind: "push" };
  if (st.behind > 0) return { kind: "none", reason: `${st.behind} behind ${st.upstream}: pull first.` };
  // A pull request needs a branch other than the one it would merge into.
  if (!pr && st.branch && st.branch === st.defaultBranch) return { kind: "none", reason: "Everything is committed and pushed." };
  if (st.upstream && st.gh && !pr) return { kind: "pr" };
  if (st.upstream && !st.gh && !pr) return { kind: "none", reason: "Install gh (GitHub CLI) to open a pull request." };
  return { kind: "none", reason: "Everything is committed and pushed." };
}

/** "Push", or "Push to origin/main" when it is the default branch itself that goes out. */
export function pushLabel(st: RepoState | null | undefined): string {
  return st?.branch && st.branch === st.defaultBranch && st.upstream ? `Push to ${st.upstream}` : "Push";
}

// A request from a menu or ⌘K, answered by the agent's GitBar once the inspector shows it.
const gitAsk = signal<{ id: string; kind: "commit" | "push" | "pr" } | null>(null);

/** The branch's next step for the menus and ⌘K: Commit…, Push or Create Pull Request…, or none. */
export function gitStep(a: Agent): { label: string; onSelect: () => void } | null {
  if (a.scratch || a.provider === "shell") return null;
  const st = gitStateOf(a.id);
  const kind = nextAction(st, pullRequestOf(a.id)).kind;
  if (kind !== "commit" && kind !== "push" && kind !== "pr") return null;
  const label = kind === "commit" ? "Commit…" : kind === "push" ? pushLabel(st) : "Create Pull Request…";
  return {
    label,
    onSelect: () => {
      showChanges(a.id);
      gitAsk.set({ id: a.id, kind });
    },
  };
}

/** A pull request checked out as pr/N (a fork's): a push from it goes elsewhere. */
export const prBranchNote = (branch: string | null | undefined) => {
  const n = /^pr\/(\d+)$/.exec(branch ?? "")?.[1];
  return n ? ` · pushing won't update #${n}` : "";
};

/** "#12 · Checks passing", for the pill's tooltip and VoiceOver. */
export function prText(pr: PullRequest): string {
  const state = pr.state === "MERGED" ? "Merged" : pr.state === "CLOSED" ? "Closed" : pr.draft ? "Draft" : "Open";
  const checks = { none: "", pending: " · Checks running", pass: " · Checks passing", fail: " · Checks failing" }[pr.checks];
  const review = pr.review === "APPROVED" ? " · Approved" : pr.review === "CHANGES_REQUESTED" ? " · Changes requested" : "";
  return `#${pr.number} ${state}${checks}${review}`;
}

const checksTint = (pr: PullRequest) =>
  pr.state === "MERGED" ? "bg-merged" : pr.state === "CLOSED" || pr.draft ? "bg-faint" : pr.checks === "fail" ? "bg-destructive" : pr.checks === "pending" ? "bg-warning" : pr.checks === "pass" ? "bg-success" : "bg-faint";

/** The branch's pull request in the agent's header: number and a state dot; opens it on GitHub. */
export function PrPill(props: { id: string }) {
  const pr = () => pullRequestOf(props.id);
  return (
    <If when={pr()}>
      <BaseButton
        onPress={() => openWebUrl(pr()!.url)}
        accessibilityLabel={`Pull request ${prText(pr()!)}: ${pr()!.title}. Open on GitHub`}
        tooltip={tip(`${prText(pr()!)}\n${pr()!.title}`)}
        class="h-[24px] flex-row items-center gap-1.5 rounded-[6px] px-1.5 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
      >
        <View class={`h-[6px] w-[6px] rounded-full ${checksTint(pr()!)}`} />
        <Text class="text-[12px] text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>{`#${pr()!.number}`}</Text>
      </BaseButton>
    </If>
  );
}

/** The foot of the Changes inspector. */
export function GitBar(props: { agent: Agent }) {
  const st = () => gitStateOf(props.agent.id);
  const pr = () => pullRequestOf(props.agent.id);
  // Its machine away: the last state known stays, and nothing is offered that needs the machine.
  const away = () => agentOffline(agentById(props.agent.id) ?? props.agent);
  const next = () => (away() ? { kind: "none" as const, reason: `${machineName(props.agent.machine)} is offline` } : nextAction(st(), pr()));
  const commitOpen = signal(false);
  const prOpen = signal(false);
  const busy = signal(false);
  const doPush = async () => {
    busy.set(true);
    await pushBranch(props.agent.id);
    busy.set(false);
  };
  effect(() => {
    const q = gitAsk();
    if (!q || q.id !== props.agent.id) return;
    gitAsk.set(null);
    if (away()) return;
    if (q.kind === "commit") commitOpen.set(true);
    else if (q.kind === "pr") prOpen.set(true);
    else if (!busy()) void doPush();
  });
  return (
    <View class="min-h-[44px] flex-row items-center gap-2 border-t border-line px-3 py-2">
      <View class="min-w-0 flex-1">
        <Text class="text-[11px] text-muted-foreground" style={{ numberOfLines: 2 }}>
          {next().reason ??
            (st()?.branch
              ? `${st()!.branch}${prBranchNote(st()!.branch)}${st()!.ahead && st()!.remote ? ` · ${st()!.ahead} to push` : ""}${st()!.dirty ? ` · ${st()!.dirty} changed` : ""}`
              : "")}
        </Text>
      </View>
      <If when={next().kind === "commit"}>
        <Button label="Commit…" size="small" onPress={() => commitOpen.set(true)} />
      </If>
      <If when={next().kind === "push"}>
        <Button label={busy() ? "Pushing…" : pushLabel(st())} size="small" disabled={busy()} onPress={doPush} />
      </If>
      <If when={next().kind === "pr"}>
        <Button label="Create Pull Request…" size="small" onPress={() => prOpen.set(true)} />
      </If>
      <If when={next().kind === "open-pr"}>
        <Button label={`Open #${pr()?.number ?? ""}`} size="small" onPress={() => pr() && openWebUrl(pr()!.url)} />
      </If>
      <CommitSheet open={commitOpen()} onClose={() => commitOpen.set(false)} agent={props.agent} canPush={!!st()?.remote && !st()?.detached} />
      <PrSheet open={prOpen()} onClose={() => prOpen.set(false)} agent={props.agent} />
    </View>
  );
}

function CheckRow(props: { on: boolean; mixed?: boolean; label: string; detail?: string; header?: boolean; onToggle: () => void }) {
  return (
    <BaseButton
      onPress={props.onToggle}
      role="checkbox"
      accessibilityState={{ checked: props.mixed ? "mixed" : props.on }}
      accessibilityLabel={props.label}
      class="h-[26px] flex-row items-center gap-2 rounded-[6px] px-1.5 focus-visible:outline-2 focus-visible:outline-ring"
    >
      <Checkbox on={props.on} mixed={props.mixed} />
      <Text class={`shrink-0 text-[12px] ${props.header ? "text-muted-foreground" : "text-foreground"}`} style={{ numberOfLines: 1 }}>
        {props.label}
      </Text>
      <Text class="min-w-0 flex-1 text-[11px] text-muted-foreground" style={{ numberOfLines: 1 }}>
        {props.detail ?? ""}
      </Text>
    </BaseButton>
  );
}

/** Commit the chosen files, as git does: whatever else is staged stays staged. */
export function CommitSheet(props: { open: boolean; onClose: () => void; agent: Agent; canPush: boolean }) {
  // What isn't committed, whatever the inspector shows: loaded as the sheet opens.
  const files = signal<FileChange[]>([]);
  const picked = signal<Set<string>>(new Set());
  const message = signal("");
  const busy = signal(false);
  // The files still on their way: no count or checklist yet.
  const loading = signal(false);
  let lastOpen = false;
  let seq = 0;
  const sync = () => {
    // Each opening: every file chosen, the message this agent was left with (else its title), and
    // none of the last opening's files while its own load.
    if (props.open && !lastOpen) {
      message.set(gitDraftOf(props.agent.id).commit || props.agent.title);
      files.set([]);
      picked.set(new Set());
      loading.set(true);
      const my = ++seq;
      loadChanges(props.agent.id, "uncommitted").then(
        (r) => {
          if (my !== seq) return;
          loading.set(false);
          const list = parseDiff(r.diff ?? "");
          files.set(list);
          picked.set(new Set(list.map((f) => f.path)));
        },
        () => {
          if (my !== seq) return;
          loading.set(false);
          files.set([]);
        },
      );
    }
    lastOpen = props.open;
    return props.open;
  };
  const toggle = (p: string) => {
    const s = new Set(picked());
    if (s.has(p)) s.delete(p);
    else s.add(p);
    picked.set(s);
  };
  const go = async (andPush: boolean) => {
    if (busy()) return;
    busy.set(true);
    const id = props.agent.id;
    const ok = await commitChanges(id, [...picked()], message(), andPush);
    busy.set(false);
    if (ok) {
      keepGitDraft(id, { commit: undefined });
      props.onClose();
    }
  };
  return (
    <Dialog
      open={sync()}
      onOpenChange={(e) => !e.open && !busy() && props.onClose()}
      accessibilityLabel="Commit"
      animation="fade"
      backdropClass="bg-transparent"
      class="m-auto w-[480px] max-w-full gap-4 rounded-[14px] border border-border bg-popover p-5 shadow-2xl"
      style={{ maxHeight: Math.max(320, (windowState()?.contentBounds.size.height ?? 820) - 32) }}
    >
      <View class="gap-1">
        <Text role="header" class="text-[15px] font-semibold text-foreground">
          Commit
        </Text>
        <Text class="text-[12px] text-muted-foreground">
          {`${loading() ? "Loading changes…" : `${picked().size} of ${files().length} files`} · in ${props.agent.worktree?.branch ?? props.agent.project}`}
        </Text>
      </View>
      <If when={loading()}>
        <View class="h-[64px] items-center justify-center rounded-[8px] border border-line">
          <Spinner size={14} />
        </View>
      </If>
      <View class={`max-h-[220px] rounded-[8px] border border-line py-1 ${loading() ? "hidden" : ""}`}>
        <View class="border-b border-line pb-0.5 mb-0.5">
          <CheckRow
            on={picked().size === files().length && files().length > 0}
            mixed={picked().size > 0 && picked().size < files().length}
            label={`${files().length} file${files().length === 1 ? "" : "s"}`}
            header
            onToggle={() => picked.set(picked().size === files().length ? new Set() : new Set(files().map((f) => f.path)))}
          />
        </View>
        <Scroll wheelLineHeight={WHEEL_LINE} class="max-h-[190px]">
          <Each of={files()} key={(f) => f.path}>
            {(f) => (
              <CheckRow
                on={picked().has(f().path)}
                label={f().path.split("/").pop() ?? f().path}
                detail={`${f().path.split("/").slice(0, -1).join("/")}${f().added || f().removed ? `  +${f().added} −${f().removed}` : ""}`}
                onToggle={() => toggle(f().path)}
              />
            )}
          </Each>
        </Scroll>
      </View>
      <Text class="-mb-2 text-[11px] font-medium text-muted-foreground">Message</Text>
      <Input
        value={message()}
        onChange={({ value }) => {
          message.set(value);
          keepGitDraft(props.agent.id, { commit: value });
        }}
        multiline
        submitBehavior="newline"
        placeholder="What this commit does"
        accessibilityLabel="Commit message"
        class="min-h-[64px] max-h-[140px] rounded-[8px] border border-input bg-field px-3 py-2 text-[13px] text-foreground focus:outline-2 focus:outline-ring"
      />
      <View class="flex-row items-center justify-end gap-2">
        <Button label="Cancel" disabled={busy()} onPress={props.onClose} />
        <If when={props.canPush}>
          <Button label="Commit & Push" disabled={busy() || !picked().size || !message().trim()} onPress={() => go(true)} />
        </If>
        <Button label={busy() ? "Committing…" : "Commit"} variant="prominent" disabled={busy() || !picked().size || !message().trim()} onPress={() => go(false)} />
      </View>
    </Dialog>
  );
}

/** Open a pull request for the branch: pushed first if it needs to be. */
export function PrSheet(props: { open: boolean; onClose: () => void; agent: Agent }) {
  const title = signal("");
  const body = signal("");
  const draft = signal(false);
  const busy = signal(false);
  let lastOpen = false;
  const sync = () => {
    // What this agent was left with, else its title and no description.
    if (props.open && !lastOpen) {
      const was = gitDraftOf(props.agent.id).pr;
      title.set(was?.title || props.agent.title);
      body.set(was?.body ?? "");
      draft.set(was?.draft ?? false);
    }
    lastOpen = props.open;
    return props.open;
  };
  const keep = () => keepGitDraft(props.agent.id, { pr: { title: title(), body: body(), draft: draft() } });
  const go = async () => {
    if (busy()) return;
    busy.set(true);
    const id = props.agent.id;
    const r = await createPullRequest(id, title(), body(), draft());
    busy.set(false);
    if (r) {
      keepGitDraft(id, { pr: undefined });
      props.onClose();
      openWebUrl(r.url);
    }
  };
  return (
    <Dialog
      open={sync()}
      onOpenChange={(e) => !e.open && !busy() && props.onClose()}
      accessibilityLabel="Create pull request"
      animation="fade"
      backdropClass="bg-transparent"
      class="m-auto w-[480px] max-w-full gap-4 rounded-[14px] border border-border bg-popover p-5 shadow-2xl"
    >
      <View class="gap-1">
        <Text role="header" class="text-[15px] font-semibold text-foreground">
          Create Pull Request
        </Text>
        <Text class="text-[12px] text-muted-foreground">
          {`${props.agent.worktree?.branch ?? gitStateOf(props.agent.id)?.branch ?? "This branch"} into ${worktreeById(props.agent.worktree?.id)?.baseBranch ?? gitStateOf(props.agent.id)?.defaultBranch ?? "the default branch"}, on GitHub.`}
        </Text>
      </View>
      <Input
        value={title()}
        onChange={({ value }) => (title.set(value), keep())}
        placeholder="Title"
        accessibilityLabel="Pull request title"
        class="h-[30px] rounded-[7px] border border-input bg-field px-2.5 text-[13px] text-foreground focus:outline-2 focus:outline-ring"
      />
      <Input
        value={body()}
        onChange={({ value }) => (body.set(value), keep())}
        multiline
        submitBehavior="newline"
        placeholder="Description (optional)"
        accessibilityLabel="Pull request description"
        class="min-h-[96px] max-h-[200px] rounded-[8px] border border-input bg-field px-3 py-2 text-[13px] text-foreground focus:outline-2 focus:outline-ring"
      />
      <CheckRow on={draft()} label="Draft" detail="Not ready for review yet" onToggle={() => (draft.set(!draft()), keep())} />
      <View class="flex-row items-center justify-end gap-2">
        <Button label="Cancel" disabled={busy()} onPress={props.onClose} />
        <Button label={busy() ? "Opening…" : "Create"} variant="prominent" disabled={busy() || !title().trim()} onPress={go} />
      </View>
    </Dialog>
  );
}
