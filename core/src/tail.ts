// Incremental JSONL file follower (poll + fs.watch), tolerant of the file
// appearing later and of partial trailing lines.
import { StringDecoder } from "node:string_decoder";
import { closeSync, existsSync, fstatSync, openSync, readSync, watch, type FSWatcher } from "node:fs";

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

  start(intervalMs = 500) {
    this.poll();
    this.timer = setInterval(() => this.poll(), intervalMs);
    this.tryWatch();
  }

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

  /** Read whatever was appended since last time. */
  poll() {
    if (this.stopped) return;
    if (!existsSync(this.path) && this.resolvePath) {
      const p = this.resolvePath();
      if (p !== this.path) {
        this.path = p;
        this.offset = 0;
        this.partial = "";
        this.decoder = new StringDecoder("utf8");
      }
    }
    if (!existsSync(this.path)) return;
    this.tryWatch();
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
      const len = size - this.offset;
      const buf = Buffer.alloc(len);
      let read = 0;
      while (read < len) {
        const n = readSync(fd, buf, read, len - read, this.offset + read);
        if (n <= 0) break;
        read += n;
      }
      this.offset += read;
      const text = this.partial + this.decoder.write(buf.subarray(0, read));
      const parts = text.split("\n");
      this.partial = parts.pop() ?? "";
      const lines = parts.filter((l) => l.trim().length > 0);
      if (lines.length) this.onLines(lines);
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
