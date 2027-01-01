// The paired harness in the Liquid Glass style: for what a header and a field that float may get wrong.
import { Storage } from "nsh";

await Storage.setItem("style", "glass");
const glass = await import("../src/ui/glass");
glass.setLook("glass");
await import("./PairedHarness");
