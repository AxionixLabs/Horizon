import { AiSummaryGenerator } from "../../src/ai/summary.js";
import type { AiTextRequest, AiTextResult } from "../../src/ai/types.js";
import { aiConfig } from "./ai-fixture.js";
import type { QaDigest } from "../../src/reporting/digest.js";

export const summaryConfig = { ...aiConfig, summaries: { qaDigest: true, webTasks: true, timeoutMs: 1000 } };
export const qaDigest = (): QaDigest => ({ date: "2026-09-22", collectedAt: "2026-09-22T09:30:00Z",
  products: [{ id: 23, name: "NEEWER Teleprompter", url: "http://zentao.test/product/23", active: 3, regression: 2, opened: 1, resolved: 0, closed: 0 }],
  highlights: [{ id: 5, product: "NEEWER Teleprompter", title: "断连后无法恢复", priority: 1, owner: "private-owner", ageDays: 8,
    url: "http://zentao.test/bug/5" }] });

export function summaryResult(ref: string, text = "建议确认验收条件"): AiTextResult {
  return { id: "test-summary", model: "qwen3.8-max", apiStyle: "responses", text: JSON.stringify({ items: [{ ref, text }] }),
    usage: { inputTokens: 20, outputTokens: 30, totalTokens: 50 } };
}

export function summaryGenerator(generate: (input: AiTextRequest, signal: AbortSignal) => Promise<AiTextResult>) {
  return new AiSummaryGenerator(summaryConfig, generate);
}
