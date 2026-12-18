// Imported before App.tsx by AppHarness: the core is never started under test, so no test can
// reach the user's own ~/.ade (the core App.tsx would start is ~/.ade/bin/ade-core). The app
// sees what it sees when its core can't start.
import { core } from "../src/lib/core";

core.start = () => {
  (core as any).emit("core", { running: false, error: "No core in tests" });
};
