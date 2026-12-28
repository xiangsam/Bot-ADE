// What a file looks like, in the Files pane and in the sheet over the window: code in its colours with line
// numbers, a picture, or (drawn by a web view) a PDF or an SVG.
import { computed, Image, signal, Text, View, WebView } from "nsh";
import { Editor } from "nsh/base";
import { Menu } from "nsh/desktop";
import { fileUrl, type FileText } from "../store";

const NO_LINE = { decorations: [] };
/** Lines longer than this are coloured only while they come to no more than that in all (characters). */
const LONG_LINE = 1_000;
const LONG_IN_ALL = 50_000;

/** A text file, read only. `line`: the one a link named, marked and brought to the middle. */
export function CodeView(props: { text: string; path: string; line?: number }) {
  const lines = () => props.text.split("\n").length;
  // A file built into a few long lines: its colours would hold the window for seconds, or take gigabytes.
  const plain = computed(() => props.text.length > LONG_IN_ALL && props.text.split("\n").reduce((n, l) => n + (l.length > LONG_LINE ? l.length : 0), 0) > LONG_IN_ALL);
  const mark = () => {
    const n = props.line ? Math.min(props.line, lines()) - 1 : -1;
    return n < 0 ? NO_LINE : { decorations: [{ range: { start: { line: n, column: 0 }, end: { line: n, column: 0 } }, lineClass: "bg-find" }] };
  };
  return (
    <Editor
      ref={(r) => r && props.line && r.revealPosition({ line: Math.min(props.line, lines()) - 1, column: 0 }, true)}
      value={props.text}
      readOnly
      language={plain() ? null : props.path.slice(props.path.lastIndexOf("/") + 1)}
      fontSize={12}
      lineHeight={17}
      activeLine={false}
      folding={false}
      scrollBeyondLastLine={false}
      decorations={mark().decorations}
      onContextMenu={(e) => Menu.popup([{ role: "copy" }, { role: "selectAll" }], { x: e.x, y: e.y })}
      accessibilityLabel="File text"
      classes={{ gutter: "pl-2 pr-3", lineNumber: "text-faint" }}
      class="min-h-0 flex-1 bg-background"
    />
  );
}

/** A picture, whole and never larger than it is; or a document, which scrolls and zooms by itself. */
export function PictureView(props: { path: string; view: NonNullable<FileText["view"]> }) {
  const failed = signal(false);
  // The picture's own box, whole in the room there is and never larger than it is: its ground is a grey on which
  // dark lines and light ones both show, for a plot saved without a background.
  const room = signal<{ width: number; height: number } | null>(null);
  const size = signal<{ width: number; height: number } | null>(null);
  const box = () => {
    const r = room(), s = size();
    if (!r || !s || !s.width || !s.height) return { width: "100%" as const, height: "100%" as const, opacity: 0 };
    const k = Math.min(1, r.width / s.width, r.height / s.height);
    return { width: Math.max(1, s.width * k), height: Math.max(1, s.height * k), opacity: 1 };
  };
  const name = () => props.path.slice(props.path.lastIndexOf("/") + 1);
  return (
    <View accessibilityLabel={name()} class="min-h-0 flex-1">
      <If when={!failed()} else={<Text class="px-4 py-3 text-[12px] text-muted-foreground">This file can't be shown: it may be damaged, or of another kind than its name says.</Text>}>
        <If when={props.view.url} else={
          <View class="min-h-0 flex-1 bg-well p-4">
            <View class="min-h-0 flex-1 items-center justify-center" onLayout={(e) => room.set(e.bounds.size)}>
              <View class="bg-[#8e8e93]" style={box()}>
                <Image src={fileUrl(props.view.path ?? "")} class="h-full w-full" style={{ objectFit: "contain" }} onLoad={(e) => size.set(e.size)} onError={() => failed.set(true)} />
              </View>
            </View>
          </View>
        }>
          <WebView
            src={props.view.url!}
            incognito
            zoomable
            javaScriptEnabled={!/\.svg$/i.test(props.path)}
            allowNavigation={["127.0.0.1"]}
            class="min-h-0 flex-1 bg-well"
            onError={() => failed.set(true)}
          />
        </If>
      </If>
    </View>
  );
}
