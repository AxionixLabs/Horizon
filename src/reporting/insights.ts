import type { AiSummaryGenerator } from "../ai/summary.js";
import type { QaDigest } from "./digest.js";

export async function summarizeQaDigest(digest: QaDigest, generator: AiSummaryGenerator, signal: AbortSignal): Promise<QaDigest> {
  if (digest.failed || digest.aiSummary) return digest;
  const highlights = digest.highlights.map(bug => ({ ref: `bug:${bug.id}`, product: bug.product.slice(0, 100),
    title: bug.title.slice(0, 250), priority: bug.priority, assigned: Boolean(bug.owner), ageDays: bug.ageDays,
    openedToday: Boolean(bug.openedToday), changes: bug.changes ?? [] }));
  const comparison = digest.comparison ? { date: digest.comparison.date, delta: digest.comparison.delta } : undefined;
  const refs = highlights.map(item => item.ref);
  const promptVersion = "qaDigest-v6";
  const aiSummary = await generator.summarize({ kind: "qaDigest", promptVersion, maxItems: refs.length,
    refs, facts: { date: digest.date, highlights, comparison },
    instructions: "只改写程序已经选出的重点 BUG，不负责选择展示对象。"
      + "必须对 allowedRefs 中的每一个 BUG 各返回一条摘要，不能少、不能增加产品或其他引用。"
      + "每条 text 最多 30 个字符（含标点），只写设备或模块、必要触发条件和故障现象；用一句短句，不分点、不换行。"
      + "保留区分问题所必需的平台、条件和否定词，优先精简措辞，不改变原意。"
      + "changes 是程序检测到的变化标签，只能据此描述，不把存量 BUG 写成今日新建。"
      + (comparison ? "comparison.delta 是两次完整快照间的净增减；下降不等于修复量，不推断全天流转次数。"
        : "未提供昨日数据，不能描述趋势。")
      + "ageDays 只是创建至今的天数，不能断言期间无人处理。BUG编号、优先级、人员由模板展示，摘要不要重复这些字段，直接描述具体问题。"
      + "不要重复标题、计数，不添加风险推演、影响分析或建议，省略‘建议关注’‘需关注’等套话，不作发布通过或质量门禁结论。", }, signal);
  if (aiSummary?.status === "generated" && aiSummary.items.length !== refs.length) {
    return { ...digest, aiSummary: { status: "unavailable", reason: "invalid_summary", promptVersion } };
  }
  return aiSummary ? { ...digest, aiSummary } : digest;
}
