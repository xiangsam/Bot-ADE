// Ids across several Macs. A Mac names its agents, threads, chats and machines as it likes
// ("1a2b3c4d", "buildbox:1a2b3c4d", "local"), and two Macs can use the same names. So the app holds
// each with its Mac's key before it: "<mac>/<the Mac's own id>". Only mac.ts adds and removes it.

/** The Mac's id for something of its own, as the app holds it. (A Mac's key is base64url: no "/".) */
export const appId = (mac: string, own: string) => `${mac}/${own}`;
/** Which Mac an app id belongs to. */
export const macOf = (id: string) => id.slice(0, Math.max(0, id.indexOf("/")));
/** The id as its Mac wrote it. */
export const ownId = (id: string) => id.slice(id.indexOf("/") + 1);

/** The Mac itself ("local", or nothing from an older core), not a machine it reaches. */
export const isLocalSlug = (machine: string | undefined) => !machine || ownId(machine) === "local" || ownId(machine) === "";
/** An agent's id on its own machine: "buildbox:1a2b" on one Mac and "bb:1a2b" on another are one agent. */
export const idOnMachine = (id: string) => ownId(id).slice(ownId(id).lastIndexOf(":") + 1);
