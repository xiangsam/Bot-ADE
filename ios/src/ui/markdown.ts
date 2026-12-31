// How Markdown reads in Shepherd (a reply in the chat, a plan, a .md file in Files): every part
// TextView draws gets a look of its own, from the theme, so nothing falls back to the framework's
// defaults (tables, rules, alerts, task boxes, the smaller headings).
import type { TextViewClasses } from "nsh/base";
import { type } from "./type";

/** `text`: the style of the words around it (type.ts). */
export function markdownClasses(text: string, opts: { /** Beside the replies, not one: a thought. */ quiet?: boolean } = {}): TextViewClasses {
  const ink = opts.quiet ? "text-muted-foreground" : "text-foreground";
  return {
    root: opts.quiet ? "gap-2" : "gap-3",
    paragraph: `${text} ${ink}`,
    heading: "font-semibold text-foreground",
    // (Never smaller than the words under them.)
    heading1: opts.quiet ? type.headline : `${type.title} mt-3`,
    heading2: opts.quiet ? type.body : `${type.heading} mt-3`,
    heading3: opts.quiet ? type.second : `${type.headline} mt-2`,
    heading4: opts.quiet ? type.second : `${type.headline} text-muted-foreground`,
    heading5: `${type.note} text-muted-foreground`,
    heading6: `${type.note} text-muted-foreground`,
    strong: `font-semibold ${ink}`,
    list: opts.quiet ? "gap-1" : "gap-1.5",
    listItem: `${text} ${ink}`,
    listMarker: "text-muted-foreground",
    taskMarker: "text-muted-foreground",
    taskMarkerChecked: "text-primary-text",
    // No colour of its own: code in a file link takes the link's. (Inside a line, the page's corners would
    // make a pill of it.)
    code: "font-mono bg-code rounded-[4px] px-1",
    keyboard: "font-mono bg-well border border-line rounded-[4px] px-1",
    codeBlock: "rounded-[10px] bg-code border border-line",
    codeBlockHeader: `${type.note} px-3 pt-2 text-muted-foreground`,
    codeBlockCode: `${type.mono} px-3 py-2 text-foreground`,
    blockquote: "border-l-2 border-line pl-3 text-muted-foreground",
    // GitHub's > [!NOTE] and the like: a tinted well with a coloured edge.
    alert: "rounded-[10px] border-0 border-l-2 px-3 py-2",
    alertNote: "bg-info-tint border-info",
    alertTip: "bg-success-tint border-success",
    alertImportant: "bg-well border-violet",
    alertWarning: "bg-warning-tint border-warning",
    alertCaution: "bg-danger-tint border-destructive",
    alertIcon: `${type.note} font-semibold`,
    link: "text-primary-text no-underline hover:underline",
    highlight: "bg-find rounded-[4px]",
    rule: "border-t border-line my-1",
    image: "rounded-[10px]",
    table: "rounded-[10px] overflow-hidden border border-line",
    tableGrid: "border-line",
    tableHead: "bg-well",
    tableRow: "border-line",
    tableCell: `${type.note} px-3 py-2 border-line text-foreground`,
    tableHeaderCell: "font-semibold",
    mathBlock: "rounded-[10px] bg-code border border-line px-3 py-2",
    details: "gap-2",
    summary: `${text} font-semibold text-foreground`,
    summaryMarker: "text-muted-foreground",
    footnotes: "border-t border-line pt-2 gap-1",
    footnote: `${type.note} text-muted-foreground`,
    footnoteLabel: "text-muted-foreground",
    footnoteReference: "text-primary-text",
  };
}
