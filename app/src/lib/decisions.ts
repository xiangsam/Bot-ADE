// A reply that asks the user to decide (choose between options, confirm before going on), as the
// core's bot.ts and the Paseo personal bot read them: the Inbox marks it until it is read.
const STRONG_DECISION_RE =
  /Needs Your Call(?!\??\s*(?:\*{0,2}\s*)?(?:无需|不用|暂无|不需要|no\s+(?:reply|action|decision)\s+needed|none\b))|(?<![不无])需要你(?:拍板|决策|确认)|待拍板|一键拍板|请拍板|等你拍板|待决策|待你确认|请确认(?:下一步|是否)|ready for your decision|please confirm\b|which option\b|approve before\b/i;
const OPTION_PAIR_RE = /(?:Option\s*A[\s\S]{1,400}Option\s*B|方案\s*A[\s\S]{1,400}方案\s*B|选项\s*A[\s\S]{1,400}选项\s*B|\b1A\b[\s\S]{1,400}\b1B\b)/i;
const PASSIVE_NO_ACTION_CALL_RE =
  /(?:\*{0,2}|_{0,2})(?:Needs\s+your\s+call\??|是否需要(?:你)?(?:拍板|决策|确认)[？?：:]?|需要你(?:拍板|决策|确认)吗[？?：:]?)(?:\*{0,2}|_{0,2})\s*(?:[：:—–-]\s*)?(?:\*{0,2}|_{0,2})(?:无需(?:回复|操作|拍板|确认)|不用(?:回复|操作|拍板|确认)|暂无需(?:回复|操作|拍板|确认)?|不需要(?:回复|操作|拍板|确认)|暂无|no\s+(?:reply|action|decision)\s+needed|none\b)/i;
const NO_ACTION_RE =
  /(?:^|[\n。；！!？?：:]\s*(?:\*{0,2}|_{0,2})\s*)(?:无需(?:回复|操作|拍板|确认)|不用(?:回复|操作|拍板|确认)|暂无需(?:回复|操作|拍板|确认)|不需要(?:回复|操作|拍板|确认)|no\s+(?:reply|action|decision)\s+needed)/i;

const cache = new Map<string, boolean>();
/** Does this reply ask the user to decide? (Cached by text: the Inbox asks on every update.) */
export function isDecisionRequest(text: string | undefined): boolean {
  const t = (text ?? "").trim();
  if (t.length < 12) return false;
  const hit = cache.get(t);
  if (hit !== undefined) return hit;
  const r = OPTION_PAIR_RE.test(t) || (!PASSIVE_NO_ACTION_CALL_RE.test(t) && !NO_ACTION_RE.test(t) && STRONG_DECISION_RE.test(t));
  if (cache.size > 2000) cache.clear();
  cache.set(t, r);
  return r;
}

const OPTION = /(Option|方案|选项)\s*([A-H]|[1-9])(?![A-Za-z0-9])/i;
const PICK = /\brecommend(?:ed)?\b|推荐|建议(?:选|采用|用|走)|[（(]建议[）)]|\bI(?:'d| would) (?:pick|go with|choose)\b|我倾向/i;
const NOT_PICK = /(?:\b(?:not|never|cannot)\b|n['’]t\b)[^.;]{0,24}\brecommend|不[^，。；,;]{0,4}(?:推荐|建议)|没有?(?:推荐|建议)|\brecommend(?:ed)?\s+(?:against|not)\b|\b(?:least|less|avoid|against|although|though|unlike)\b|避免|别选|虽然|尽管/i;

/** The answer a decision request itself recommends ("Option A", "方案 B"), for the message field to
 * offer. Nothing when it names none, or more than one: Shepherd doesn't choose for the user. */
export function recommendedAnswer(text: string | undefined): string | undefined {
  if (!text || !isDecisionRequest(text)) return undefined;
  const picks = new Set<string>();
  for (const line of text.replace(/[*_`]/g, "").split(/\n|(?<=[。；;])|(?<=\.)\s/)) {
    if (!PICK.test(line) || NOT_PICK.test(line)) continue;
    const all = [...line.matchAll(new RegExp(OPTION, "gi"))];
    // "Option A (recommended): …" names one; a sentence that weighs two doesn't say which.
    if (new Set(all.map((m) => m[2]!.toUpperCase())).size !== 1) continue;
    const [, word, letter] = all[0]!;
    picks.add(`${/[a-z]/i.test(word!) ? "Option" : word} ${letter!.toUpperCase()}`);
  }
  return picks.size === 1 ? [...picks][0] : undefined;
}
