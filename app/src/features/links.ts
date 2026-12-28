// What a press on a link in a reply (or a document) does, and its right-click menu. One place, so a link does
// the same wherever it is written.
import { Clipboard, openUrl } from "nsh";
import { linkedFile, parseFileLink } from "../lib/filelinks";
import { tr } from "../lib/i18n";
import { isLoopback, openPage } from "../lib/web";
import { workerOfLink } from "../lib/workerlinks";
import { agentById, capsOf, closeFileSheet, closeSubSheet, isPicturePath, openLinkedFile, openProjectFile, select, showProjectFile, toast } from "../store";

export interface LinkPress {
  url: string;
  modifiers?: { platform: boolean };
}

/** A web address: a page of the agent's own machine beside the chat, wherever it runs; any other in the
 * browser, as is one pressed with ⌘. */
export function followWeb(id: string, { url, modifiers }: LinkPress) {
  const a = agentById(id);
  if (/^https?:/i.test(url) && isLoopback(url) && a && a.role !== "bot" && !(modifiers?.platform && capsOf(id).openIn)) {
    // (The sheets lie over the pane; and it is drawn beside its own agent only, not beside Shepherd's chat.)
    closeFileSheet();
    closeSubSheet();
    select(id);
    return void openPage(id, { url });
  }
  void openUrl(url);
}

/** A link in what `id` wrote. A file opens in Shepherd's viewer, and with ⌘ in the editor (a picture isn't text). `worker`: the one
 * the text is about (see openLinkedFile). */
export function followLink(id: string, press: LinkPress, worker?: string) {
  const { url } = press;
  const w = workerOfLink(url);
  if (w) return void (agentById(w) && select(w));
  if (/^(https?|mailto):/i.test(url)) return followWeb(id, press);
  const file = parseFileLink(url);
  // (Shepherd's own name files of its workers, which may be on other machines: the viewer finds whose.)
  const own = press.modifiers?.platform && capsOf(id).openIn && agentById(id)?.role !== "bot" ? file ?? linkedFile(url) : null;
  if (own && !isPicturePath(own.path)) return openProjectFile(id, own.path, own.line);
  if (file) return showProjectFile(id, file.path, file.line);
  // A link the reply wrote itself, to a file: `[a.ts](src/a.ts:42)`.
  openLinkedFile(id, url, worker);
}

/** What Copy gives for a link: a file's path, else the address. */
export const copiedOf = (url: string) => (/^(https?|mailto):/i.test(url) ? url : (parseFileLink(url) ?? linkedFile(url))?.path ?? url);

/** A text's links under a right click. (The view has its items over a link or everywhere, so these fit both
 * kinds of link; outside links the chat's own menu opens.) */
export const linkMenu = () => ({
  contextMenu: [{ id: "openLink", label: tr("Open") }, { id: "copyLink", label: tr("Copy Link or Path") }],
  onContextMenuSelect: ({ id, url }: { id: string; url?: string | null }) => {
    if (id !== "copyLink" || !url) return;
    const text = copiedOf(url);
    // The view has copied the link as it is written: a file's is Shepherd's own ("ade-file:…"), of no use elsewhere.
    if (text !== url) void Clipboard.writeText(text).then(() => toast("Copied the path"), () => {});
  },
});
/** The button over a code block. */
export const codeActions = () => [{ id: "copy", label: tr("Copy Code") }];
