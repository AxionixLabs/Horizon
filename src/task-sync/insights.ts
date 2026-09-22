import type { AiSummaryGenerator } from "../ai/summary.js";
import type { WebTaskBatch } from "./tasks.js";

export async function summarizeWebTasks(batch: WebTaskBatch, generator: AiSummaryGenerator, signal: AbortSignal): Promise<WebTaskBatch> {
  if (batch.aiSummary) return batch;
  const tasks = batch.tasks.map(task => ({ ref: task.id, name: task.name.slice(0, 120), system: task.system.slice(0, 80),
    status: task.status.slice(0, 80), details: task.details.slice(0, 1500), detailsTruncated: task.details.length > 1500,
    change: task.change }));
  const aiSummary = await generator.summarize({ kind: "webTasks", maxItems: Math.min(5, tasks.length),
    refs: tasks.map(task => task.ref), facts: { tasks },
    instructions: "每个任务至多一条，简述当前需求；仅在当前描述确有不清楚之处时附一句建议确认的验收条件。"
      + "change.fields 仅表示哪些字段更新了，没有更新前的值。不能编造前后对比、人员调动或优先级调整。"
      + "detailsTruncated=true 表示内容截断，不能把未看到的内容认定为需求缺失。不要替需求方确定范围或验收标准。", }, signal);
  return aiSummary ? { ...batch, aiSummary } : batch;
}
