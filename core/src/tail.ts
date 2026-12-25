// Incremental JSONL file follower (poll + fs.watch), tolerant of the file
// appearing later and of partial trailing lines.
import { StringDecoder } from "node:string_decoder";
import { closeSync, existsSync, fstatSync, openSync, readSync, watch, type FSWatcher } from "node:fs";

/** The most read at once: a transcript of hundreds of megabytes is taken in pieces, never as one string. */
const CHUNK = 8 * 1024 * 1024;
/** A partial line longer than this is dropped. */
const MAX_LINE = 64 * 1024 * 1024;
/** While following, one turn reads in pieces this size for about this long; the rest comes in the
 * next turns, so a long transcript's first read doesn't hold up the core. */
const PIECE = 1024 * 1024;
const TURN_MS = 20;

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
    // Followed from here on: read, as far as anything waiting on it goes.
    this.polled = true;
    this.follow();
    this.timer = setInterval(() => this.follow(), intervalMs);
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
      this.watcher = watch(this.path, () => this.follow());
      this.watcher.on("error", () => {
        this.watcher?.close();
        this.watcher = undefined;
      });
    } catch {}
  }

  /** Whether it has read at all yet (an ended session's is read later, or on opening). */
  get everRead(): boolean {
    return this.polled;
  }
  private polled = false;
  /** Partway through a long file: the rest comes in the next turns. */
  get behind(): boolean {
    return !!this.more;
  }
  private more?: NodeJS.Immediate;
  /** There is a transcript, and it hasn't been read to its end yet (or can't be): what it holds isn't known. */
  get unread(): boolean {
    return (this.failed || !this.caught) && existsSync(this.path);
  }
  private caught = false;

  /** Read whatever was appended since last time. A failure (a file gone mid-read, a projector's
   * throw) is left for the next poll: it never stops the timer or the caller's connect. */
  poll() {
    this.polled = true;
    this.tryRead(false);
  }

  /** Some of what is unread (about one turn's worth): true once it has read to the end. */
  readSome(): boolean {
    const done = this.tryRead(true);
    if (done) this.polled = true;
    return done;
  }

  /** A turn's worth now, the rest in the turns after. */
  private follow() {
    if (this.more || this.readSome() || this.stopped) return;
    this.more = setImmediate(() => {
      this.more = undefined;
      this.follow();
    });
  }

  private tryRead(some: boolean): boolean {
    try {
      const done = this.read(some);
      if (done && this.offset > 0) this.caught = true;
      return done;
    } catch (e) {
      // Said once per tail: the lines of that read are skipped, as a projector's throw always did.
      if (!this.failed) this.onError?.(`transcript ${this.path}: ${(e as Error)?.message ?? e}`);
      this.failed = true;
      return true;
    }
  }

  /** True when nothing is left unread; `some`: stop after about a turn's worth. */
  private read(some = false): boolean {
    if (this.stopped) return true;
    if (!existsSync(this.path) && this.resolvePath) {
      // Finding it may scan a folder of projects: not on every poll while it stays missing.
      const now = Date.now();
      if (now < this.nextLookMs) return true;
      this.missedTries++;
      this.nextLookMs = this.missedTries < 5 ? 0 : now + Math.min(60_000, 2_000 * 2 ** (this.missedTries - 5));
      const p = this.resolvePath();
      if (p !== this.path) {
        this.path = p;
        this.caught = false;
        this.offset = 0;
        this.partial = "";
        this.decoder = new StringDecoder("utf8");
      }
    }
    if (!existsSync(this.path)) return true;
    this.missedTries = 0;
    this.nextLookMs = 0;
    if (this.timer) this.tryWatch();
    let fd: number;
    try {
      fd = openSync(this.path, "r");
    } catch {
      return true;
    }
    try {
      const size = fstatSync(fd).size;
      if (size < this.offset) {
        // Truncated or replaced: start over.
        this.offset = 0;
        this.partial = "";
        this.decoder = new StringDecoder("utf8");
      }
      if (size === this.offset) return (this.caught = true);
      const buf = Buffer.allocUnsafe(Math.min(some ? PIECE : CHUNK, size - this.offset));
      const until = Date.now() + TURN_MS;
      while (this.offset < size && !this.stopped) {
        if (some && Date.now() > until) return false;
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
      return true;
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
    if (this.more) clearImmediate(this.more);
    this.watcher?.close();
  }
}
