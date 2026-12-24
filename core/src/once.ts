// A message sent once. A sender whose link gave out before the answer came can't tell whether it got
// there: it asks again with the same id (`mid`), and gets the first one's answer, marked `already`.
const KEPT_MS = 60 * 60_000;

export class SendOnce {
  #sent = new Map<string, { ms: number; done: Promise<any> }>();
  #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** Runs `send` unless this agent's message `mid` was sent, or is on its way. One that failed may
   * be sent again; without an id (an older app) it is always sent. `still`: whether what the first one
   * made is there yet (if not, asking again means a new one). */
  async run(agent: string, mid: unknown, send: () => any, still: (made: any) => boolean = () => true): Promise<any> {
    if (typeof mid !== "string" || !/^[\w-]{8,64}$/.test(mid)) return send();
    const key = `${agent}\n${mid}`;
    const first = this.#sent.get(key);
    if (first) {
      const made = await first.done;
      if (still(made)) return { ...(made ?? {}), already: true };
      if (this.#sent.get(key) === first) this.#sent.delete(key);
      return this.run(agent, mid, send, still);
    }
    const now = this.#now();
    for (const [k, m] of this.#sent) if (now - m.ms > KEPT_MS) this.#sent.delete(k);
    const done = (async () => send())();
    this.#sent.set(key, { ms: now, done });
    try {
      return await done;
    } catch (e) {
      this.#sent.delete(key);
      throw e;
    }
  }
}
