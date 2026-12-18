// How the app reaches a Mac: the real relay connection, or (under test) a fake Mac. The store
// asks only this, so a test harness swaps the whole network side with `setConnector`.
import { pairWithLink, type MacRecord } from "./remote/link.ts";
import { MacSession, type MacLink } from "./remote/session.ts";
import { openNshSocket } from "./platform/socket.ts";
import { defaultVault, type Vault } from "./platform/vault.ts";

export interface Connector {
  /** Pairs with the Mac the link names: the record to keep, and the live link. */
  pair(link: string, deviceName: string): Promise<{ record: MacRecord; link: MacLink }>;
  /** A standing link to an already paired Mac. */
  connect(record: MacRecord): MacLink;
}

export const relayConnector: Connector = {
  async pair(link, deviceName) {
    const r = await pairWithLink(link, { open: openNshSocket, deviceName });
    return { record: r.record, link: new MacSession(r.record, { open: openNshSocket, tunnel: r.tunnel, hello: r.hello }) };
  },
  connect: (record) => new MacSession(record, { open: openNshSocket }),
};

let connector: Connector = relayConnector;
let vault: Vault | null = null;

export const getConnector = () => connector;
export const setConnector = (c: Connector) => void (connector = c);
export const getVault = () => (vault ??= defaultVault());
export const setVault = (v: Vault) => void (vault = v);
