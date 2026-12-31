// Under the empty state's composer (W6): the folders the CLIs were used in lately, one press to
// pick one in the composer; and, only while no CLI is installed or the one
// chosen is missing, which are, with a way to get the others. One screen, no wizard.
import { Clipboard, openUrl, signal, Text, View } from "nsh";
import { Button as BaseButton, Dialog } from "nsh/base";
import { PROVIDER_LABEL } from "../lib/core";
import { relativeTime, shortPath } from "../lib/format";
import { lastProvider } from "./NewMenu";
import { installedClis, recentFolders, refreshWelcome, toast, type CliInstall } from "../store";
import { Button } from "../ui/Button";
import { Icon, ProviderGlyph } from "../ui/Icon";
import { dialogSurface } from "../ui/glass";
import { tint } from "../ui/theme";

type CliId = CliInstall["id"];
const INSTALL: Record<CliId, { command?: string; alt?: string; docs: string; note?: string }> = {
  claude: { command: "curl -fsSL https://claude.ai/install.sh | bash", docs: "https://docs.claude.com/en/docs/claude-code/setup" },
  codex: { command: "npm install -g @openai/codex", alt: "brew install --cask codex", docs: "https://github.com/openai/codex" },
  pi: { command: "curl -fsSL https://pi.dev/install.sh | sh", docs: "https://pi.dev" },
  agy: { command: "curl -fsSL https://antigravity.google/cli/install.sh | bash", docs: "https://antigravity.google/docs/cli" },
};

/** Whether a CLI can be started: unknown (not looked yet) counts as installed. */
export function cliMissing(id: string): boolean {
  const l = installedClis();
  const c = l?.find((x) => x.id === id);
  return !!c && !c.path;
}

const installing = signal<CliId | null>(null);
export const isInstallOpen = () => !!installing();
export const showInstall = (id: CliId) => installing.set(id);

export function Welcome(props: { folder: string; onPick: (path: string) => void }) {
  void refreshWelcome();
  // (A CLI the user never chose isn't missing.)
  const missing = () => {
    const l = installedClis() ?? [];
    return l.length > 0 && (l.every((c) => !c.path) || cliMissing(lastProvider()));
  };
  return (
    <View class="w-[600px] max-w-full gap-6">
      <If when={recentFolders().length > 0}>
        <View class="gap-1" role="list" accessibilityLabel="Recent folders">
          <Text class="px-3.5 text-[12px] font-semibold text-muted-foreground">Recent</Text>
          <Each of={recentFolders().slice(0, 5)} key={(f) => f.path}>
            {(f) => (
              <BaseButton
                role="button"
                onPress={() => props.onPick(f().path)}
                accessibilityLabel={`Start in ${f().name}, ${shortPath(f().path)}, last used ${relativeTime(f().lastUsed)}`}
                accessibilityState={{ selected: props.folder === f().path }}
                class="h-[28px] flex-row items-center gap-2.5 rounded-[6px] px-3.5 hover:bg-hover active:bg-pressed focus-visible:outline-2 focus-visible:outline-ring"
              >
                <Icon name="folder" size={14} tint={tint("muted-foreground")} />
                <Text class="text-[13px] text-foreground">{f().name}</Text>
                <Text class="flex-1 text-[12px] text-muted-foreground" style={{ numberOfLines: 1 }}>
                  {shortPath(f().path)}
                </Text>
                <Text class="text-[11px] text-faint">{relativeTime(f().lastUsed)}</Text>
              </BaseButton>
            )}
          </Each>
        </View>
      </If>
      <If when={missing()}>
        <View class="gap-1.5">
          <Text class="px-3.5 text-[12px] font-semibold text-muted-foreground">Agents on this Mac</Text>
          <View class="overflow-hidden rounded-[10px] border border-line bg-card">
            <Each of={installedClis() ?? []} key={(c) => c.id}>
              {(c, i) => (
                <View class={`min-h-[40px] flex-row items-center gap-2.5 px-3.5 py-1.5 ${i() > 0 ? "border-t border-line" : ""}`}>
                  <ProviderGlyph provider={c().id} size={14} active={!!c().path} />
                  <Text class="flex-1 text-[13px] text-foreground">{PROVIDER_LABEL[c().id]}</Text>
                  <If
                    when={c().path}
                    else={
                      <View class="flex-row items-center gap-2.5">
                        <Text class="text-[12px] text-muted-foreground">Not found</Text>
                        <Button label="How to Install…" size="small" onPress={() => showInstall(c().id)} />
                      </View>
                    }
                  >
                    <Text class="text-[12px] text-muted-foreground">{c().version ?? "Installed"}</Text>
                  </If>
                </View>
              )}
            </Each>
          </View>
        </View>
      </If>
    </View>
  );
}

/** How to install a CLI: its command in a well to copy, and its docs. */
export function InstallSheet() {
  const id = () => installing();
  const info = () => (id() ? INSTALL[id()!] : null);
  const close = () => installing.set(null);
  return (
    <Dialog
      open={!!id()}
      onOpenChange={(e) => !e.open && close()}
      closeOnEscape
      accessibilityLabel={id() ? `Install ${PROVIDER_LABEL[id()!]}` : "Install"}
      animation="fade"
      backdropClass="bg-transparent"
      class={`mx-auto mt-[18%] w-[440px] max-w-full gap-3 p-4 ${dialogSurface()}`}
    >
      <If when={id()}>
        <View class="flex-row items-center gap-2">
          <ProviderGlyph provider={id()!} size={16} active />
          <Text role="header" class="text-[15px] font-semibold text-foreground">{`Install ${PROVIDER_LABEL[id()!]}`}</Text>
        </View>
        <If when={info()?.command}>
          <Text class="text-[12px] text-muted-foreground">Run this in Terminal, then come back; Shepherd finds it on its own.</Text>
          <CommandWell command={info()!.command!} />
        </If>
        <If when={info()?.alt}>
          <Text class="text-[12px] text-muted-foreground">Or with Homebrew:</Text>
          <CommandWell command={info()!.alt!} />
        </If>
        <If when={info()?.note}>
          <Text class="text-[12px] text-muted-foreground">{info()!.note}</Text>
        </If>
        <View class="-mx-4 h-px bg-line" />
        <View class="flex-row items-center gap-2">
          <Button label="Open the Docs" onPress={() => void openUrl(info()!.docs)} />
          <View class="flex-1" />
          <Button
            label="Check Again"
            onPress={() => void refreshWelcome(true)}
          />
          <Button label="Done" variant="prominent" onPress={close} />
        </View>
      </If>
    </Dialog>
  );
}

function CommandWell(props: { command: string }) {
  return (
    <View class="flex-row items-center gap-2 rounded-[8px] bg-well px-3 py-2">
      <Text class="flex-1 select-text font-mono text-[12px] text-foreground">{props.command}</Text>
      <Button label="Copy" size="small" onPress={() => Clipboard.writeText(props.command).then(() => toast("Copied the command"), () => {})} />
    </View>
  );
}
