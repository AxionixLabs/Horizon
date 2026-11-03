import type { LogSubmissionRecord, ZentaoBugsClient } from "./types.js";

function richText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/\r?\n/g, "<br />");
}

export async function submissionBugRequest(record: LogSubmissionRecord, token: string,
  resolver: Pick<ZentaoBugsClient, "resolveAssignee">): Promise<Record<string, unknown>> {
  if (record.status !== "analyzed" || !record.analysis) throw new Error("analysis unavailable");
  if (!record.source.productID) throw new Error("product unavailable");
  const analysis = record.analysis;
  const resolvedAssignee = record.source.assignedTo ? undefined
    : analysis.assignedTo ? await resolver.resolveAssignee(analysis.assignedTo, token) : undefined;
  const assignedTo = record.source.assignedTo ?? resolvedAssignee?.account;
  const operationSteps = analysis.steps.length ? analysis.steps : ["日志未记录可复现操作步骤"];
  const steps = [
    `<p><strong>[操作步骤]</strong></p><ol>${operationSteps.map(step => `<li>${richText(step)}</li>`).join("")}</ol>`,
    `<p><strong>[实际结果]</strong></p><p>${richText(analysis.actualResult)}</p>`,
    `<p><strong>[期望结果]</strong></p><p>${richText(analysis.expectedResult)}</p>`,
    `<p><strong>[分析摘要]</strong></p><p>${richText(analysis.summary)}</p>`,
    `<p><strong>[疑似原因]</strong></p><p>${richText(analysis.suspectedCause)}</p>`,
  ].join("");
  return {
    token,
    productID: record.source.productID,
    title: analysis.title,
    openedBuild: record.prompt?.openedBuild ?? ["trunk"],
    severity: record.source.severity,
    pri: record.source.pri,
    ...(record.source.type ? { type: record.source.type } : {}),
    ...(record.source.project === undefined ? {} : { project: record.source.project }),
    ...(record.source.execution === undefined ? {} : { execution: record.source.execution }),
    ...(record.source.story === undefined ? {} : { story: record.source.story }),
    ...(assignedTo ? { assignedTo } : {}),
    steps,
  };
}
