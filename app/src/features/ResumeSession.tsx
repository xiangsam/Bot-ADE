// Resume Session…: paste a Claude Code, Codex, Pi or Antigravity session id and it goes on as a new agent, on this
// Mac or another machine. Its CLI and folder come from the session's own transcript; either can be
// given (a folder given is where it resumes).
import { cleanup, signal, Text, View } from "nsh";
import { Dialog, Input } from "nsh/base";
import { Menu } from "nsh/desktop";
import { HARNESSES, PROVIDER_LABEL, type ProviderId } from "../lib/core";
import { isLocalSlug, isResumeOpen, localName, machineBySlug, machineName, machines, resumeSessionById, setResumeOpen } from "../store";
import { Button } from "../ui/Button";
import { FieldSelect } from "./NewMenu";
import { Icon } from "../ui/Icon";
import { dialogSurface } from "../ui/glass";
import { tint } from "../ui/theme";

const CLIS = HARNESSES;

export function ResumeSessionDialog() {
  const machine = signal("local");
  const provider = signal<ProviderId | "">("");
  const id = signal("");
  const folder = signal("");
  const busy = signal(false);
  let gone = false;
  cleanup(() => (gone = true));
  const away = () => !isLocalSlug(machine()) && machineBySlug(machine())?.state !== "online";
  const ready = () => !busy() && !away() && /^[\w.-]{8,}$/.test(id().trim());
  const go = async () => {
    if (!ready()) return;
    busy.set(true);
    const a = await resumeSessionById({ sessionId: id(), provider: provider() || undefined, cwd: folder(), machine: machine() });
    if (gone) return;
    busy.set(false);
    if (a) setResumeOpen(false);
  };
  return (
    <Dialog
      open={isResumeOpen()}
      onOpenChange={(e) => setResumeOpen(e.open)}
      accessibilityLabel="Resume session"
      animation="fade"
      backdropClass="bg-transparent"
      class={`m-auto w-[440px] max-w-full gap-4 p-5 ${dialogSurface()}`}
    >
      <Text role="header" class="text-[15px] font-semibold text-foreground">
        Resume Session
      </Text>
      <View class="gap-2">
        <Text class="text-[12px] font-medium text-muted-foreground">Session ID</Text>
        <Input
          value={id()}
          onChange={({ value }) => id.set(value)}
          onSubmit={() => void go()}
          autoFocus
          placeholder="e.g. 01a2807a-adb3-7661-9c7f-e424dcd1d20a"
          accessibilityLabel="Session ID"
          autoCorrect={false}
          autoCapitalize="none"
          class="h-[34px] rounded-[8px] border border-input bg-field px-3 font-mono text-[12px] text-foreground focus:outline-2 focus:outline-ring"
        />
        <Text class="text-[11px] leading-[15px] text-faint">The id from claude --resume, codex resume, pi --session or agy --conversation. Its first 8 characters are enough.</Text>
      </View>
      <View class="flex-row gap-3">
        <View class="flex-1 gap-2">
          <Text class="text-[12px] font-medium text-muted-foreground">Machine</Text>
          <FieldSelect
            icon={isLocalSlug(machine()) ? "laptop" : "globe"}
            label={isLocalSlug(machine()) ? localName() : machineName(machine())}
            a11y={`Machine: ${isLocalSlug(machine()) ? localName() : machineName(machine())}. Change`}
            items={() => [
              { label: localName(), icon: "laptop" as const, checked: isLocalSlug(machine()), onSelect: () => machine.set("local") },
              ...machines()
                .filter((m) => m.slug !== "local")
                .map((m) => ({ label: m.name, icon: "globe" as const, checked: m.slug === machine(), disabled: m.state !== "online", onSelect: () => machine.set(m.slug) })),
            ]}
          />
        </View>
        <View class="flex-1 gap-2">
          <Text class="text-[12px] font-medium text-muted-foreground">CLI</Text>
          <FieldSelect
            glyph={(provider() || undefined) as ProviderId | undefined}
            label={provider() ? PROVIDER_LABEL[provider() as ProviderId] : "Find it"}
            a11y={`CLI: ${provider() ? PROVIDER_LABEL[provider() as ProviderId] : "Find it"}. Change`}
            items={() => [
              { label: "Find It from the ID", checked: !provider(), onSelect: () => provider.set("") },
              ...CLIS.map((c) => ({ label: PROVIDER_LABEL[c], glyph: c as ProviderId, checked: provider() === c, onSelect: () => provider.set(c) })),
            ]}
          />
        </View>
      </View>
      <View class="gap-2">
        <Text class="text-[12px] font-medium text-muted-foreground">Folder (optional)</Text>
        <Input
          value={folder()}
          onChange={({ value }) => folder.set(value)}
          onSubmit={() => void go()}
          placeholder="Where the session ran"
          accessibilityLabel="Folder"
          autoCorrect={false}
          autoCapitalize="none"
          class="h-[34px] rounded-[8px] border border-input bg-field px-3 text-[13px] text-foreground focus:outline-2 focus:outline-ring"
        />
      </View>
      <View class="flex-row items-center justify-end gap-2">
        <Button label="Cancel" onPress={() => setResumeOpen(false)} />
        <Button label={busy() ? "Resuming…" : "Resume"} variant="prominent" disabled={!ready()} onPress={() => void go()} />
      </View>
    </Dialog>
  );
}
