import type { AiSummaryGenerator } from "../ai/summary.js";
import type { WebTaskBatch } from "./tasks.js";

export async function summarizeWebTasks(batch: WebTaskBatch, generator: AiSummaryGenerator, signal: AbortSignal): Promise<WebTaskBatch> {
  if (batch.aiSummary) return batch;
  const tasks = batch.tasks.map(task => ({ ref: task.id, name: task.name.slice(0, 120), system: task.system.slice(0, 80),
    status: task.status.slice(0, 80), details: task.details.slice(0, 1500), detailsTruncated: task.details.length > 1500,
    change: task.change }));
  const aiSummary = await generator.summarize({ kind: "webTasks", promptVersion: "webTasks-v2", maxItems: Math.min(5, tasks.length),
    refs: tasks.map(task => task.ref), facts: { tasks },
    instructions: "每个任务至多一条，摘要将替代需求正文，只概括当前需求的动作和范围，保留关键要求。"
      + "任务名称、所属系统、状态、人员和变更字段由模板显示，不要重复这些信息，不添加建议、追问或验收条件。"
      + "change.fields 仅表示哪些字段更新了，没有更新前的值。不能编造前后对比、人员调动或优先级调整。"
      + "detailsTruncated=true 表示内容截断，不能把未看到的内容认定为需求缺失。不要替需求方确定范围或验收标准。", }, signal);
  return aiSummary ? { ...batch, aiSummary } : batch;
}
