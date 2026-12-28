// How Markdown reads in Shepherd (a reply in the chat, a plan, a .md file in Files): every part
// TextView draws gets a look of its own, from the theme, so nothing falls back to the framework's
// defaults (tables, rules, alerts, task boxes, the smaller headings).
import type { TextViewClasses } from "nsh/base";

/** `text` is the body text's size and leading (the chat's setting, or a smaller one). */
export function markdownClasses(text: string, opts: { compact?: boolean } = {}): TextViewClasses {
  const small = opts.compact;
  return {
    root: small ? "gap-2" : "gap-2.5",
    paragraph: `${text} text-foreground`,
    heading: "font-semibold text-foreground",
    heading1: small ? "text-[14px] mt-0.5" : "text-[19px] leading-[26px] mt-1.5",
    heading2: small ? "text-[13px] mt-0.5" : "text-[16px] leading-[23px] mt-1",
    heading3: small ? "text-[13px]" : "text-[15px] leading-[22px] mt-0.5",
    heading4: small ? "text-[13px]" : "text-[14px] leading-[21px]",
    heading5: "text-[13px] leading-[19px] text-muted-foreground",
    heading6: "text-[12px] leading-[18px] text-muted-foreground",
    strong: "font-semibold text-foreground",
    list: "gap-1",
    listItem: `${text} text-foreground`,
    listMarker: "text-muted-foreground",
    taskMarker: "text-muted-foreground",
    taskMarkerChecked: "text-primary",
    // No colour of its own: code in a file link takes the link's.
    code: "font-mono bg-code rounded-[4px] px-1",
    keyboard: "font-mono bg-well border border-line rounded-[4px] px-1",
    codeBlock: `${small ? "rounded-[8px]" : "rounded-[10px]"} bg-code border border-line`,
    // The copy button, on the block's own ground: a long first line runs under it.
    codeBlockHeader: "mr-1 mt-1 rounded-[6px] bg-code text-[11px] text-muted-foreground",
    codeBlockCode: `font-mono text-[12px] ${small ? "leading-[16px] px-3 py-2" : "leading-[18px] px-3 py-2.5"} text-foreground`,
    blockquote: "border-l-2 border-line pl-3 text-muted-foreground",
    // GitHub's > [!NOTE] and the like: a tinted well with a coloured edge.
    alert: "rounded-[8px] border-0 border-l-[3px] px-3 py-2",
    alertNote: "bg-info-tint border-info",
    alertTip: "bg-success-tint border-success",
    alertImportant: "bg-well border-violet",
    alertWarning: "bg-warning-tint border-warning",
    alertCaution: "bg-danger-tint border-destructive",
    alertIcon: "text-[12px] font-semibold",
    link: "text-primary no-underline hover:underline",
    highlight: "bg-find rounded-[3px]",
    rule: "border-t border-line my-1",
    image: "rounded-[8px]",
    table: "rounded-[8px] overflow-hidden border border-line",
    tableGrid: "border-line",
    tableHead: "bg-well",
    tableRow: "border-line",
    tableCell: `px-2.5 py-1.5 border-line ${small ? "text-[12px] leading-[17px]" : "text-[13px] leading-[19px]"} text-foreground`,
    tableHeaderCell: "font-semibold",
    mathBlock: "rounded-[8px] bg-code border border-line px-3 py-2",
    details: "gap-1.5",
    summary: `${text} font-medium text-foreground`,
    summaryMarker: "text-muted-foreground",
    footnotes: "border-t border-line pt-2 gap-1",
    footnote: `text-[12px] leading-[17px] text-muted-foreground`,
    footnoteLabel: "text-muted-foreground",
    footnoteReference: "text-primary",
  };
}

/** The same, in the quieter colour of what is beside the point (an agent's thinking). */
export function quietMarkdown(text: string): TextViewClasses {
  const c = markdownClasses(text, { compact: true });
  const quiet = `${text} text-muted-foreground`;
  return { ...c, paragraph: quiet, listItem: quiet, heading: "font-semibold text-muted-foreground", strong: "font-semibold text-muted-foreground", codeBlockCode: `${c.codeBlockCode} text-muted-foreground` };
}
