import { expect, open, test } from "nsh/test";
import { choose, offers } from "./test/choose";

const OPTS = { platform: "macos", width: 700, height: 640 } as const;
const prefs = (app: { texts(): string[] }) => app.texts().find((t) => t.startsWith("prefs: "));

test("Settings ▸ General ▸ Language: 中文 turns every pane Chinese, the CLIs' terms stay English, and back", async () => {
  const app = await open("test/MachinesHarness.tsx", OPTS);
  await app.waitFor("text:buildbox");
  await app.press("General");
  await app.waitFor("text:Language");
  expect(app.texts()).toContain("English");
  expect(app.texts()).toContain("中文");

  await app.press("中文");
  await app.waitFor("text:语言");
  expect(prefs(app)).toBe(`prefs: ${JSON.stringify({ language: "zh" })}`);
  let texts = app.texts();
  // The source list and this pane.
  for (const t of ["通用", "智能体", "机器", "手机", "通知", "外观", "快捷键", "高级", "默认智能体", "工作树", "立即清理…"]) expect(texts).toContain(t);
  // The two languages keep their own names.
  expect(texts).toContain("English");
  expect(texts).toContain("中文");
  expect(texts).not.toContain("General");

  // Agents: Chinese around the CLIs' own terms, which stay as the CLIs say them.
  await app.press("智能体");
  await app.waitFor("text:空闲时休眠");
  texts = app.texts();
  expect(texts).toContain("行为");
  expect(texts).toContain("4 小时后");
  for (const t of ["Model", "Permissions", "Effort", "CLI 默认", "默认模型", "Claude Code", "Codex"]) expect(texts).toContain(t);
  await app.press("label:Claude Code default Permissions");
  offers(app, "CLI 默认", "Plan", "Accept edits");
  await choose(app, "Plan");
  await app.waitFor("text:Plan");

  // Machines: the header's action, this Mac, a machine's state and its menu.
  await app.press("机器");
  await app.waitFor("text:添加机器…");
  texts = app.texts();
  expect(texts).toContain("这台 Mac");
  expect(texts).toContain("在线 · 42 ms");
  await app.press("buildbox 的操作");
  await app.waitFor("text:重命名…");
  for (const t of ["重新连接", "移除…"]) expect(app.texts()).toContain(t);

  // Phone.
  await app.press("手机");
  await app.waitFor("text:手机访问");
  texts = app.texts();
  expect(texts).toContain("配对 iPhone…");
  expect(texts).toContain("没有已配对的手机");
  expect(texts).toContain("中继");
  expect(texts).toContain("操作员 token");
  expect(texts).toContain("TLS");

  // Appearance: the terminal's rows.
  await app.press("外观");
  await app.waitFor("text:聊天文字");
  texts = app.texts();
  for (const t of ["终端", "字体", "大小", "SF Mono", "12 pt", "浅色", "深色"]) expect(texts).toContain(t);
  await app.press("终端字体：SF Mono。更改");
  await app.waitFor("text:系统 (SF Mono)");
  expect(app.texts()).toContain("其他…");

  // Back to English.
  await app.press("通用");
  await app.waitFor("text:语言");
  await app.press("English");
  await app.waitFor("text:Language");
  texts = app.texts();
  for (const t of ["General", "Agents", "Machines", "Phone", "Appearance", "Default agent", "Clean Up Now…"]) expect(texts).toContain(t);
  expect(texts).not.toContain("通用");
  expect(texts).toContain("中文");
});
