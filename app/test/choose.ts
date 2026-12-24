import { expect, type App } from "nsh/test";
const ROLES = ["menuitemradio", "menuitemcheckbox", "menuitem"];
const row = (app: App, name: string) => ROLES.map((r) => `role:${r}[${name}]`).find((s) => app.shows(s));
/** Presses a row of the list a control opened (ui/PickMenu.tsx); right-click menus are the system's
 * (`app.chooseMenuItem`). */
export const choose = async (app: App, name: string, nth?: number) => {
  await app.waitUntil(() => !!row(app, name));
  await app.press(`${row(app, name)!}${nth === undefined ? "" : ` >> nth=${nth}`}`);
};
/** Whether such a row is there. */
export const offers = (app: App, ...names: string[]) => names.forEach((n) => expect([n, !!row(app, n)]).toEqual([n, true]));
