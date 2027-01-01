// The app (no core) with three agents in its sidebar: ⌘1–⌘9 and the numbers ⌘ shows.
import "./no-core";
import { setAgentFixture } from "../src/store";

const base = { provider: "claude", providerLabel: "Claude Code", state: "idle", project: "p", cwd: "/tmp/p", turn: 1, unread: false, createdMs: 0, items: 0 } as any;
setAgentFixture({ ...base, id: "a1", title: "First agent", activityMs: Date.now() - 1000 });
setAgentFixture({ ...base, id: "a2", title: "Second agent", activityMs: Date.now() - 2000 });
setAgentFixture({ ...base, id: "a3", title: "Third agent", activityMs: Date.now() - 3000 });
await import("../App");
