// A reply as Markdown, the same everywhere: its words can be selected, its code copied, and its links
// followed. A web link opens in the browser; a file is on the Mac, so its path is copied.
import { Clipboard, openUrl } from "nsh";
import { TextView, type TextViewProps } from "nsh/base";
import { toast } from "../store";
import { markdownClasses } from "./markdown";

export function copy(text: string, what: string) {
  Clipboard.writeText(text).then((r) => (r === "failed" ? toast(`Couldn't copy the ${what.toLowerCase()}`, "error") : toast(`${what} copied`)), () => toast(`Couldn't copy the ${what.toLowerCase()}`, "error"));
}

export function follow(url: string) {
  // (A heading of the reply itself.)
  if (url.startsWith("#")) return;
  if (/^https?:/i.test(url)) return void openUrl(url).then((r) => !r.opened && toast("Couldn't open the link", "error"), () => toast("Couldn't open the link", "error"));
  let path = url.replace(/^file:\/\//, "");
  try {
    path = decodeURIComponent(path);
  } catch {
    // Not encoded after all: as it is.
  }
  copy(path, "Path");
}

export function Markdown(props: { text: string; class: string; quiet?: boolean; extensions?: TextViewProps["extensions"]; renderCustom?: TextViewProps["renderCustom"] }) {
  return (
    <TextView
      markdown={props.text}
      selectable
      links="report"
      onLinkPress={(e) => follow(e.url)}
      codeBlockActions={[{ id: "copy", label: "Copy Code" }]}
      extensions={props.extensions}
      renderCustom={props.renderCustom}
      classes={markdownClasses(props.class, { quiet: props.quiet })}
    />
  );
}
