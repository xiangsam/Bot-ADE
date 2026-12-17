// The terminal with the app's palette and faint filter, showing the attributes CLIs draw with. A
// screenshot check on a real host: `nsh test --target macos` with a test that calls app.screenshot.
import { mount, View } from "nsh";
import { Window } from "nsh/desktop";
import { Terminal } from "nsh/base";
import { tint } from "../src/ui/theme";
import { ANSI, faintFilter } from "../src/lib/termfaint";

const E = "\x1b[";
const lines = [
  `plain user input text`,
  `${E}2mfaint (SGR 2): Try "fix lint errors"${E}22m`,
  `${E}90mbright black (SGR 90) tip${E}39m`,
  `${E}38;5;244m256-colour grey 244${E}39m`,
  `${E}38;2;153;153;153mtruecolor #999999${E}39m`,
  `${E}7minverse (SGR 7)${E}27m <- block cursor: > ${E}7m ${E}27m`,
  `${E}1mbold${E}22m ${E}3mitalic${E}23m ${E}4munderline${E}24m`,
  `${E}31mred ${E}32mgreen ${E}33myellow ${E}34mblue ${E}35mmagenta ${E}36mcyan${E}39m`,
  `${E}38;2;215;119;87mclaude orange${E}39m`,
  `faint inverse cursor on placeholder: > ${E}2m${E}7mT${E}27mry "fix"${E}22m`,
  `hidden real cursor next (?25l then ?25h at end):`,
  `real cursor after this:`,
];
mount(() => (
  <Window id="main" defaultSize={{ width: 700, height: 360 }}>
    <View class="flex-1 bg-terminal p-3">
      <Terminal
        class="flex-1"
        fontSize={13}
        lineHeight={18}
        cursorBlink={false}
        cursorClass="bg-primary"
        palette={{ foreground: tint("terminal-foreground"), background: tint("terminal"), ansi: ANSI }}
        ref={(r) => {
          const faint = faintFilter(tint("terminal-foreground"), tint("terminal"));
          // In two chunks cut inside an escape, as a stream may come.
          const all = lines.join("\r\n");
          const cut = all.indexOf("\x1b[2m") + 3;
          r.write(faint(all.slice(0, cut)));
          r.write(faint(all.slice(cut)));
          r.focus();
        }}
      />
    </View>
  </Window>
));
