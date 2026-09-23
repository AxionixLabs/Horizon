import type { AiSummaryGenerator } from "../ai/summary.js";
import type { QaDigest } from "./digest.js";

export async function summarizeQaDigest(digest: QaDigest, generator: AiSummaryGenerator, signal: AbortSignal): Promise<QaDigest> {
  if (digest.failed || digest.aiSummary) return digest;
  const products = digest.products.map(product => ({ ref: `product:${product.id}`, name: product.name.slice(0, 100),
    pendingFix: product.active, awaitingVerification: product.regression, openedToday: product.opened,
    resolvedToday: product.resolved, closedToday: product.closed }));
  const highlights = digest.highlights.map(bug => ({ ref: `bug:${bug.id}`, product: bug.product.slice(0, 100),
    title: bug.title.slice(0, 250), priority: bug.priority, assigned: Boolean(bug.owner), ageDays: bug.ageDays }));
  const comparison = digest.comparison ? { date: digest.comparison.date, delta: digest.comparison.delta } : undefined;
  const aiSummary = await generator.summarize({ kind: "qaDigest", promptVersion: "qaDigest-v5", maxItems: 3,
    refs: [...highlights, ...products].map(item => item.ref), facts: { date: digest.date, products, highlights, comparison,
      backlog: digest.backlog },
    instructions: "生成最多三条简短问题描述，摘要将替代重点关注正文。"
      + "每条 text 最多 30 个字符（含标点），只写设备或模块、必要触发条件和故障现象；用一句短句，不分点、不换行。"
      + "保留区分问题所必需的平台、条件和否定词，优先精简措辞，不改变原意。"
      + "有 highlights 时优先概括其中的具体问题，不写风险延伸或处理建议。highlights 只是规则筛选的少量重点，不代表全部缺陷。"
      + "pendingFix 是当前待修复的存量，不是今日新增；awaitingVerification 是已解决且修复完成、等待测试验证的存量，"
      + "只能称为待回归或待验证，绝不是新发生的回归缺陷，不能由此推断修复质量差或测试覆盖不足。"
      + "openedToday/resolvedToday/closedToday 是当天对应时间字段统计，不能相加、相减或当作历史状态流转。"
      + (comparison ? "comparison.delta 是两次完整快照间的净增减；下降不等于修复量，不推断全天流转次数。"
        : "未提供昨日数据，不能描述趋势。")
      + "ageDays 只是创建至今的天数，不能断言期间无人处理。产品/系统名称、BUG编号、优先级、人员由模板展示，摘要不要重复这些字段，直接描述具体问题。"
      + "不要重复标题、计数，不添加风险推演、影响分析或建议，省略‘建议关注’‘需关注’等套话，不作发布通过或质量门禁结论。", }, signal);
  return aiSummary ? { ...digest, aiSummary } : digest;
}
