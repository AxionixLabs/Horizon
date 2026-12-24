import { InvalidLogSubmission } from "./submission-payload.js";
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
  const explicit = record.editedAssignedTo ?? record.source.assignedTo?.trim();
  const candidate = explicit ?? analysis.assignedTo;
  const assignedTo = explicit && !/\p{Script=Han}/u.test(explicit) ? explicit
    : candidate ? (await resolver.resolveAssignee(candidate, token))?.account : undefined;
  if (!assignedTo) throw new InvalidLogSubmission("assignedTo");
  const operationSteps = record.editedSteps !== undefined
    ? record.editedSteps.length ? record.editedSteps : ["日志未记录可复现动作"]
    : analysis.steps.length ? analysis.steps : ["日志未记录可复现动作"];
  const actualResult = record.editedActualResult ?? analysis.actualResult;
  const expectedResult = record.editedExpectedResult ?? analysis.expectedResult;
  // An explicit null clears the original versions for this creation attempt.
  const versions = record.editedPrecondition === undefined ? record.precondition : record.editedPrecondition;
  const steps = [
    ...(versions ? [`<p><strong>【前置条件】</strong><br />测试版本：${richText(versions.testVersion)}<br />系统版本：${richText(versions.osVersion)}</p>`] : []),
    `<p><strong>[操作步骤]</strong></p><ol>${operationSteps.map(step => `<li>${richText(step)}</li>`).join("")}</ol>`,
    `<p><strong>[实际结果]</strong></p><p>${richText(actualResult)}</p>`,
    `<p><strong>[期望结果]</strong></p><p>${richText(expectedResult)}</p>`,
  ].join("<p><br /></p>");
  return {
    token,
    productID: record.source.productID,
    ...(record.source.os ? { os: record.source.os } : {}),
    title: analysis.title,
    openedBuild: record.prompt?.openedBuild ?? ["trunk"],
    severity: analysis.severity,
    pri: analysis.pri,
    assignedTo,
    steps,
  };
}
