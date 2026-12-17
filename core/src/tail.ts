// Incremental JSONL file follower (poll + fs.watch), tolerant of the file
// appearing later and of partial trailing lines.
import { StringDecoder } from "node:string_decoder";
import { closeSync, existsSync, fstatSync, openSync, readSync, watch, type FSWatcher } from "node:fs";

/** The most read at once: a transcript of hundreds of megabytes is taken in pieces, never as one string. */
const CHUNK = 8 * 1024 * 1024;
/** A partial line longer than this is dropped. */
const MAX_LINE = 64 * 1024 * 1024;

export class JsonlTail {
  private offset = 0;
  private partial = "";
  // Keeps a multi-byte character split across two reads whole.
  private decoder = new StringDecoder("utf8");
  private timer?: NodeJS.Timeout;
  private watcher?: FSWatcher;
  private stopped = false;
  private path: string;
  private onLines: (lines: string[]) => void;
  private resolvePath?: () => string;

  /** The file it follows now. */
  get file(): string {
    return this.path;
  }

  constructor(path: string, onLines: (lines: string[]) => void, resolvePath?: () => string) {
    this.path = path;
    this.onLines = onLines;
    this.resolvePath = resolvePath;
  }

  private intervalMs = 500;
  private failed = false;
  private skipping = false;
  /** Where a failed read is reported (the core's log). */
  onError?: (message: string) => void;

  /** Something was sent to the CLI: a missing transcript is about to appear, so look at once. */
  lookSoon() {
    this.missedTries = 0;
    this.nextLookMs = 0;
  }

  start(intervalMs = 500) {
    this.intervalMs = intervalMs;
    this.poll();
    this.timer = setInterval(() => this.poll(), intervalMs);
    this.tryWatch();
  }

  /** The CLI ended: one last read, then no timer or watcher until `wake` (a resume). A read asked
   * for meanwhile (`poll`, as a chat opening does) still works. */
  rest() {
    this.poll();
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.watcher?.close();
    this.watcher = undefined;
  }

  /** Following again, after `rest`. */
  wake() {
    if (this.stopped || this.timer) return;
    this.missedTries = 0;
    this.nextLookMs = 0;
    this.start(this.intervalMs);
  }

  /** While the file is missing: the next time to look for it, later each time (2 s up to a minute). */
  private nextLookMs = 0;
  private missedTries = 0;

  private tryWatch() {
    if (this.watcher || !existsSync(this.path)) return;
    try {
      this.watcher = watch(this.path, () => this.poll());
      this.watcher.on("error", () => {
        this.watcher?.close();
        this.watcher = undefined;
      });
    } catch {}
  }

  /** Whether it has read at all yet (an ended session's is read later, or on opening). */
  get everRead(): boolean {
    return this.offset > 0 || this.polled;
  }
  private polled = false;

  /** Read whatever was appended since last time. A failure (a file gone mid-read, a projector's
   * throw) is left for the next poll: it never stops the timer or the caller's connect. */
  poll() {
    this.polled = true;
    try {
      this.read();
    } catch (e) {
      // Said once per tail: the lines of that read are skipped, as a projector's throw always did.
      if (!this.failed) this.onError?.(`transcript ${this.path}: ${(e as Error)?.message ?? e}`);
      this.failed = true;
    }
  }

  private read() {
    if (this.stopped) return;
    if (!existsSync(this.path) && this.resolvePath) {
      // Finding it may scan a folder of projects: not on every poll while it stays missing.
      const now = Date.now();
      if (now < this.nextLookMs) return;
      this.missedTries++;
      this.nextLookMs = this.missedTries < 5 ? 0 : now + Math.min(60_000, 2_000 * 2 ** (this.missedTries - 5));
      const p = this.resolvePath();
      if (p !== this.path) {
        this.path = p;
        this.offset = 0;
        this.partial = "";
        this.decoder = new StringDecoder("utf8");
      }
    }
    if (!existsSync(this.path)) return;
    this.missedTries = 0;
    this.nextLookMs = 0;
    if (this.timer) this.tryWatch();
    let fd: number;
    try {
      fd = openSync(this.path, "r");
    } catch {
      return;
    }
    try {
      const size = fstatSync(fd).size;
      if (size < this.offset) {
        // Truncated or replaced: start over.
        this.offset = 0;
        this.partial = "";
        this.decoder = new StringDecoder("utf8");
      }
      if (size === this.offset) return;
      const buf = Buffer.allocUnsafe(Math.min(CHUNK, size - this.offset));
      while (this.offset < size && !this.stopped) {
        const n = readSync(fd, buf, 0, Math.min(buf.length, size - this.offset), this.offset);
        if (n <= 0) break;
        this.offset += n;
        let text = this.partial + this.decoder.write(buf.subarray(0, n));
        // The rest of a line too long to keep: skipped to its end, not read as a broken line.
        if (this.skipping) {
          const nl = text.indexOf("\n");
          if (nl < 0) text = "";
          else {
            text = text.slice(nl + 1);
            this.skipping = false;
          }
        }
        const parts = text.split("\n");
        this.partial = parts.pop() ?? "";
        // No line is this long: a file without newlines (binary, corrupt) isn't held whole.
        if (this.partial.length > MAX_LINE) {
          this.partial = "";
          this.skipping = true;
        }
        const lines = parts.filter((l) => l.trim().length > 0);
        if (lines.length) this.onLines(lines);
      }
    } finally {
      closeSync(fd);
    }
  }

  get currentPath() {
    return this.path;
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.watcher?.close();
  }
}
