import { test } from "node:test";
import assert from "node:assert/strict";
import { ClaudeProjector } from "../src/claude.ts";
import { CodexProjector } from "../src/codex.ts";
import { PiProjector } from "../src/pi.ts";
import { TODO_CHARS, TODO_MAX } from "../src/todos.ts";

const j = (o: unknown) => JSON.stringify(o);
const tool = (upd: { upserts: any[] }, id: string) => upd.upserts.find((u) => u.id === id);
const marks = (items: { status: string; text: string }[]) => items.map((t) => `${t.status === "completed" ? "x" : t.status === "in_progress" ? ">" : "o"} ${t.text}`).join(", ");

// Claude Code 2.1.351 with CLAUDE_CODE_ENABLE_TODO_TOOLS=1, as a live run wrote them (ids shortened).
const cUser = (uuid: string, parent: string | null, text: string) => ({ type: "user", uuid, parentUuid: parent, isSidechain: false, message: { role: "user", content: text } });
const cCall = (uuid: string, parent: string, id: string, name: string, input: object) => ({
  type: "assistant", uuid, parentUuid: parent, isSidechain: false, message: { id: "msg_1", role: "assistant", content: [{ id, input, name, type: "tool_use" }] },
});
const cResult = (uuid: string, parent: string, id: string, content: string, toolUseResult: object) => ({
  type: "user", uuid, parentUuid: parent, isSidechain: false, toolUseResult, sourceToolAssistantUUID: parent,
  message: { role: "user", content: [{ tool_use_id: id, type: "tool_result", content }] },
});
const created = (n: number, subject: string) => ({ task: { id: String(n), subject, description: subject } });

test("claude Task tools: created and updated one at a time, the list kept whole", () => {
  const p = new ClaudeProjector();
  const L = (o: object) => p.push(j(o));
  L(cUser("u0", null, "make a list"));
  L(cCall("A1", "u0", "toolu_S", "ToolSearch", { query: "select:TaskCreate,TaskUpdate" }));
  L({ type: "user", uuid: "U1", parentUuid: "A1", isSidechain: false, toolUseResult: { matches: ["TaskCreate", "TaskUpdate"] }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_S", content: [{ type: "tool_reference", tool_name: "TaskCreate" }] }] } });
  // Records that aren't the conversation repeat the call: they change nothing.
  L({ type: "call-started", toolUseId: "toolu_C1", name: "TaskCreate", input: { subject: "read notes" } });
  const c1 = L(cCall("A2", "U1", "toolu_C1", "TaskCreate", { subject: "read notes", description: "read notes" }));
  assert.equal(tool(c1, "toolu_C1").title, "Added “read notes”");
  assert.equal(tool(c1, "toolu_C1").todos, undefined);
  const r1 = L(cResult("U2", "A2", "toolu_C1", "Task #1 created successfully: read notes", created(1, "read notes")));
  assert.equal(tool(r1, "toolu_C1").title, "Added “read notes” · 0/1");
  L(cCall("A3", "U2", "toolu_C2", "TaskCreate", { subject: "write summary", description: "write summary", activeForm: "Writing the summary" }));
  L(cResult("U3", "A3", "toolu_C2", "Task #2 created successfully: write summary", created(2, "write summary")));
  // Without toolUseResult the result's text names the id.
  L(cCall("A4", "U3", "toolu_C3", "TaskCreate", { subject: "check spelling", description: "check spelling" }));
  L(cResult("U4", "A4", "toolu_C3", "Task #3 created successfully: check spelling", {}));
  assert.equal(marks(p.todos.list!.items), "o read notes, o write summary, o check spelling");
  L(cCall("A5", "U4", "toolu_U1", "TaskUpdate", { taskId: "1", status: "completed" }));
  const u1 = L(cResult("U5", "A5", "toolu_U1", "Updated task #1 status", { success: true, taskId: "1", updatedFields: ["status"], statusChange: { from: "pending", to: "completed" } }));
  const row = tool(u1, "toolu_U1");
  assert.equal(row.title, "Completed “read notes” · 1/3");
  assert.equal(marks(row.todos), "x read notes, o write summary, o check spelling");
  L(cCall("A6", "U5", "toolu_U2", "TaskUpdate", { taskId: "2", status: "in_progress" }));
  L(cResult("U6", "A6", "toolu_U2", "Updated task #2 status", { success: true, statusChange: { from: "pending", to: "in_progress" } }));
  const now = p.todos.current()!;
  assert.equal(now.toolId, "toolu_U2");
  assert.equal(now.current, true);
  assert.deepEqual(now.items[1], { id: "2", text: "write summary", active: "Writing the summary", status: "in_progress" });
  // A failed update changes nothing; deleting takes the task out.
  L(cCall("A7", "U6", "toolu_U3", "TaskUpdate", { taskId: "3", status: "completed" }));
  L({ ...cResult("U7", "A7", "toolu_U3", "No task #3", {}), message: { role: "user", content: [{ tool_use_id: "toolu_U3", type: "tool_result", content: "No task #3", is_error: true }] } });
  assert.equal(p.todos.list!.toolId, "toolu_U2");
  L(cCall("A8", "U7", "toolu_U4", "TaskUpdate", { taskId: "3", status: "deleted" }));
  L(cResult("U8", "A8", "toolu_U4", "Updated task #3 status", { success: true }));
  assert.equal(marks(p.todos.list!.items), "x read notes, > write summary");
});

test("claude TodoWrite: each call's whole list, an error takes it back, sidechains are their own", () => {
  const p = new ClaudeProjector();
  p.push(j(cUser("u0", null, "go")));
  const todos = [
    { content: "read notes", status: "completed", activeForm: "Reading notes" },
    { content: "write summary", status: "in_progress", activeForm: "Writing the summary" },
    { content: "gone", status: "deleted" },
  ];
  const c = p.push(j(cCall("a1", "u0", "toolu_T1", "TodoWrite", { todos })));
  const row = tool(c, "toolu_T1");
  assert.equal(row.title, "To-dos · 1/3");
  assert.equal(marks(row.todos), "x read notes, > write summary");
  assert.equal(p.todos.list!.toolId, "toolu_T1");
  p.push(j(cResult("r1", "a1", "toolu_T1", "Todos have been modified successfully.", { oldTodos: [], newTodos: todos })));
  p.push(j(cCall("a2", "r1", "toolu_T2", "TodoWrite", { todos: [{ content: "x", status: "pending" }] })));
  p.push(j({ ...cResult("r2", "a2", "toolu_T2", "bad", {}), message: { role: "user", content: [{ tool_use_id: "toolu_T2", type: "tool_result", content: "bad", is_error: true }] } }));
  assert.equal(p.todos.list!.toolId, "toolu_T1");
  p.push(j({ ...cCall("s1", "r2", "toolu_X", "TodoWrite", { todos: [{ content: "sub", status: "pending" }] }), isSidechain: true }));
  assert.equal(p.todos.list!.toolId, "toolu_T1");
});

test("claude /rewind: the list goes back to the latest call left, and the Task tools go on from it", () => {
  const p = new ClaudeProjector();
  const L = (o: object) => p.push(j(o));
  L(cUser("u1", null, "plan"));
  L(cCall("a1", "u1", "toolu_C1", "TaskCreate", { subject: "one" }));
  L(cResult("r1", "a1", "toolu_C1", "Task #1 created successfully: one", created(1, "one")));
  L({ type: "system", uuid: "s1", parentUuid: "r1", subtype: "turn_duration" });
  L(cUser("u2", "s1", "more"));
  L(cCall("a2", "u2", "toolu_C2", "TaskCreate", { subject: "two" }));
  L(cResult("r2", "a2", "toolu_C2", "Task #2 created successfully: two", created(2, "two")));
  assert.equal(p.todos.list!.items.length, 2);
  // Back to before "more".
  const r = L(cUser("u3", "s1", "instead"));
  assert.ok(r.removes?.includes("toolu_C2"));
  assert.equal(p.todos.list!.toolId, "toolu_C1");
  L(cCall("a3", "u3", "toolu_U1", "TaskUpdate", { taskId: "1", status: "completed" }));
  L(cResult("r3", "a3", "toolu_U1", "Updated task #1 status", { success: true }));
  assert.equal(marks(p.todos.list!.items), "x one");
  // All done in this turn: still pinned until the next message, then gone.
  assert.equal(p.todos.current()?.current, true);
  L(cUser("u4", "r3", "thanks"));
  assert.equal(p.todos.current(), undefined);
});

test("claude: an interrupted TodoWrite leaves its list stale", () => {
  const p = new ClaudeProjector();
  p.push(j(cUser("u0", null, "go")));
  p.push(j(cCall("a1", "u0", "toolu_T1", "TodoWrite", { todos: [{ content: "a", status: "in_progress" }] })));
  p.push(j({ type: "user", uuid: "u1", parentUuid: "a1", message: { content: [{ type: "text", text: "[Request interrupted by user]" }] } }));
  assert.equal(p.todos.current()?.stale, true);
});

// Codex 0.174 with tools.update_plan.enabled=true, as a live run wrote them.
const xCall = (call: string, plan: object[]) => ({
  timestamp: "2026-01-01T00:00:01.000Z", ordinal: 14, type: "response_item",
  payload: { type: "function_call", status: "completed", id: "f0", name: "update_plan", arguments: j({ plan }), call_id: call, internal_chat_message_metadata_passthrough: { turn_id: "T1" } },
  metadata: { history_sequence: 8 },
});
const xOut = (call: string, output: string) => ({ timestamp: "2026-01-01T00:00:02.000Z", ordinal: 16, type: "response_item", payload: { type: "function_call_output", id: "fco", call_id: call, output } });

test("codex update_plan: each call's plan, settled by its output; an error takes it back", () => {
  const p = new CodexProjector();
  p.push(j({ type: "event_msg", payload: { type: "task_started", turn_id: "T1" } }));
  p.push(j({ type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", id: "um1", content: [{ type: "text", text: "plan it" }] } } }));
  const c = p.push(j(xCall("call_P1", [{ step: "read notes", status: "in_progress" }, { step: "write summary", status: "pending" }, { step: "check spelling", status: "pending" }])));
  assert.equal(tool(c, "call_P1").title, "Updated plan · 0/3");
  assert.equal(marks(tool(c, "call_P1").todos), "> read notes, o write summary, o check spelling");
  const o = p.push(j(xOut("call_P1", "Plan updated")));
  assert.equal(tool(o, "call_P1").status, "done");
  p.push(j(xCall("call_P2", [{ step: "read notes", status: "completed" }, { step: "write summary", status: "in_progress" }, { step: "check spelling", status: "pending" }])));
  p.push(j(xOut("call_P2", "Plan updated")));
  assert.equal(p.todos.current()!.toolId, "call_P2");
  // Plan mode refuses it.
  p.push(j(xCall("call_P3", [{ step: "other", status: "pending" }])));
  const e = p.push(j(xOut("call_P3", "update_plan is not allowed in Plan mode")));
  assert.equal(tool(e, "call_P3").status, "error");
  assert.equal(tool(e, "call_P3").todos, undefined);
  assert.equal(p.todos.current()!.toolId, "call_P2");
});

// Pi's todo tool (verified shapes): each result carries the whole list.
const piCall = (id: string, call: string, args: object) => ({ type: "message", id, parentId: "p", message: { role: "assistant", content: [{ type: "toolCall", id: call, name: "todo", arguments: args }], stopReason: "toolUse" } });
const piResult = (id: string, call: string, text: string, details: object, isError = false) => ({
  type: "message", id, parentId: "p", message: { role: "toolResult", toolCallId: call, toolName: "todo", content: [{ type: "text", text }], details, isError },
});
const task = (id: number, subject: string, status: string, activeForm?: string) => ({ id, subject, status, description: "a long description with /tmp/x paths", ...(activeForm ? { activeForm } : {}) });

test("pi todo: the result's tasks are the list; descriptions and deleted ones are left out", () => {
  const p = new PiProjector();
  p.push(j({ type: "message", id: "u1", message: { role: "user", content: "go" } }));
  const c = p.push(j(piCall("a1", "call_00_X", { action: "create", subject: "read notes", description: "d", activeForm: "Reading notes" })));
  assert.equal(tool(c, "call_00_X").title, "Added “read notes”");
  const r = p.push(j(piResult("r1", "call_00_X", "Created #1", { action: "create", params: { action: "create" }, tasks: [task(1, "read notes", "pending", "Reading notes")], nextId: 2 })));
  assert.equal(tool(r, "call_00_X").title, "Added “read notes” · 0/1");
  p.push(j(piCall("a2", "call_00_Y", { action: "update", id: 1, status: "in_progress" })));
  const u = p.push(
    j(piResult("r2", "call_00_Y", "Updated #1 (pending → in_progress)", {
      action: "update", params: { action: "update", id: 1, status: "in_progress" },
      tasks: [task(1, "read notes", "in_progress", "Reading notes"), task(2, "write summary", "pending"), task(3, "old", "deleted")], nextId: 4,
    })),
  );
  const row = tool(u, "call_00_Y");
  assert.equal(row.title, "Started “read notes” · 0/2");
  assert.deepEqual(row.todos, [{ id: "1", text: "read notes", active: "Reading notes", status: "in_progress" }, { id: "2", text: "write summary", status: "pending" }]);
  // An error result leaves the list as it was.
  p.push(j(piCall("a3", "call_00_Z", { action: "update", id: 9, status: "completed" })));
  p.push(j(piResult("r3", "call_00_Z", "No task #9", {}, true)));
  assert.equal(p.todos.current()!.toolId, "call_00_Y");
});

test("a list keeps at most 50 items of at most 200 characters", () => {
  const p = new PiProjector();
  const tasks = Array.from({ length: 80 }, (_, i) => task(i + 1, `${"x".repeat(300)} ${i}`, "pending"));
  p.push(j(piCall("a1", "c1", { action: "list" })));
  const r = p.push(j(piResult("r1", "c1", "[pending] #1 …", { action: "list", params: { action: "list" }, tasks, nextId: 81 })));
  const row = tool(r, "c1");
  assert.equal(row.todos.length, TODO_MAX);
  assert.equal(row.todos[0].text.length, TODO_CHARS);
  assert.equal(row.title, "Listed to-dos · 0/50");
  // Claude's TaskCreate stops adding past the cap.
  const c = new ClaudeProjector();
  for (let i = 1; i <= 55; i++) {
    c.push(j(cCall(`a${i}`, `p${i}`, `toolu_${i}`, "TaskCreate", { subject: `t${i}` })));
    c.push(j(cResult(`r${i}`, `a${i}`, `toolu_${i}`, `Task #${i} created successfully: t${i}`, created(i, `t${i}`))));
  }
  assert.equal(c.todos.list!.items.length, TODO_MAX);
});
