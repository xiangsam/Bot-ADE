// What the phone sends, one message after another. NSH's WebSocket holds eight operations at once (its read is
// one) and refuses more, and the Mac can't read on past a message that is missing, as each is numbered: a burst
// of requests used to lose its end, and with it the connection. One that fails ends the connection for the same reason.
export function oneByOne(write: (data: Uint8Array) => Promise<unknown>, failed: (e: any) => void) {
  const queue: Uint8Array[] = [];
  let waiting = 0;
  let writing = false;
  const go = async () => {
    if (writing) return;
    writing = true;
    try {
      for (let d = queue.shift(); d; d = queue.shift()) {
        await write(d);
        waiting = Math.max(0, waiting - d.byteLength);
      }
    } catch (e) {
      clear();
      failed(e);
    } finally {
      writing = false;
    }
  };
  const clear = () => {
    queue.length = 0;
    waiting = 0;
  };
  return {
    send(data: Uint8Array) {
      waiting += data.byteLength;
      queue.push(data);
      void go();
    },
    /** Bytes not written yet. */
    get waiting() {
      return waiting;
    },
    /** The connection ended: what waits goes nowhere. */
    clear,
  };
}
