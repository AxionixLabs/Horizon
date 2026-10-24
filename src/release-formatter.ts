import type { PublicationChange, ReleasePayload } from "./events/release.js";
import type { PipelineFailurePayload } from "./events/pipeline.js";
import { normalizeCommitMarkdown } from "./git-push-formatter.js";
import type { RenderedMessage } from "./notifications/types.js";
import { deploymentDescription } from "./pipeline/evidence.js";
import { formatAiSummary } from "./ai/summary.js";
import { publicationProjects, publicationJob } from "./events/publication-project.js";

const brand = "NEEWER · CI/CD";
const manualsName = "ERP文档中心";

function brief(value: string, maximum: number): string {
  const plain = value.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/(?:https?:\/\/|dingtalk:\/\/)\S+/gi, "")
    .replace(/@/g, "＠").replace(/\s+/g, " ").trim();
  const characters = Array.from(plain);
  return normalizeCommitMarkdown(characters.length > maximum ? characters.slice(0, maximum - 1).join("") + "…" : plain);
}

/** NEEWER 通知页脚统一展示发起人、分支与北京时间。 */
function footer(actor: string, branch: string, occurredAt: string): string[] {
  const time = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(new Date(occurredAt));
  const publisher = actor.trim().toLowerCase() === "neewer-source-watcher" ? "AstraQA（自动发布）" : actor;
  return ["---", "", `👤 发布人：${brief(publisher, 30)}  `,
    `🌿 ${brief(branch, 30)}　·　🕒 ${time}`];
}

/** NEEWER 发布卡片使用统一品牌标识、状态图标和纯文字操作按钮。 */
export function formatRelease(data: ReleasePayload): RenderedMessage {
  if (data.publications?.length) return formatPublicationRelease(data);
  if (data.group) {
    const project = publicationProjects[data.group];
    const summary = data.summary.replace(new RegExp(`^${data.group.toUpperCase()} · `), "");
    const summaryLines = data.group === "web"
      ? summary.split(/\r?\n/).filter(line => line.trim()).slice(0, 4)
        .map((line, index) => index === 0 ? brief(line, 80) : `- ${brief(line, 48)}`)
      : [brief(summary, 80)];
    const title = `NEEWER · ${project.name}｜发布成功`;
    const lines = [`### NEEWER · ${project.name}`, "", "**✅ 新版本已上线**", "",
      ...(data.reportTitles?.length ? ["**📄 测试报告**", "", ...data.reportTitles.map(name => `- ${brief(name, 48)}`)]
        : ["**📦 本次更新**  ", ...summaryLines]), "",
      data.documents ? `📚 当前已发布 **${data.documents} 份${project.unit}**` : `📚 当前暂无已发布${project.unit}。`, "",
      ...footer(data.actor, data.branch, data.occurredAt)];
    return { title, markdown: lines.join("\n"), actions: [
      { title: project.action, url: data.url, openIn: "browser" },
      { title: "查看发布记录", url: data.pipelineUrl, openIn: "browser" },
    ] };
  }
  const markdown = [
    `### ${brand} · ${manualsName}`, "", "**✅ 新版本已上线**", "",
    "**📦 本次更新**  ", normalizeCommitMarkdown(data.summary), "",
    `📚 **${data.documents} 份内容**已发布  `,
    "🌐 网页与 🤖 AI 操作指引同步更新", "",
    ...footer(data.actor, data.branch, data.occurredAt),
  ].join("\n");
  return {
    title: `${brand} · ${manualsName}｜发布成功`, markdown,
    text: `${brand} · ${manualsName}\n✅ 新版本已上线\n📦 ${data.summary}\n📚 ${data.documents} 份内容已发布\n👤 ${data.actor} · ${data.branch}\n${data.url}`,
    actions: [
      { title: "打开说明中心", url: data.url, openIn: "browser" },
      { title: "查看发布记录", url: data.pipelineUrl, openIn: "browser" },
    ],
  };
}

function formatPublicationRelease(data: ReleasePayload): RenderedMessage {
  const publications = data.publications!;
  const first = publications[0]!;
  const single = publications.length === 1;
  const publicationName = (item: PublicationChange) => item.documentSummary
    ? publicationProjects[item.group].name : `${item.group.toUpperCase()} 服务`;
  const name = single ? publicationName(first) : "文档平台";
  const lines = [`### NEEWER · ${name}`, "", "**✅ 新版本已上线**", ""];
  const summaryLines = (value: string) => value.split(/\r?\n/).filter(line => line.trim()).slice(0, 4)
    .map(line => `- ${brief(line, 100)}`);
  const codePublications = publications.filter(item => item.codeSummary);
  const commonCode = codePublications.length > 1
    && codePublications.every(item => item.codeSummary === codePublications[0]!.codeSummary) ? codePublications[0]!.codeSummary : undefined;
  if (commonCode) lines.push("**代码更新**", ...summaryLines(commonCode), "");
  for (const item of publications) {
    const section: string[] = [];
    if (item.codeSummary && !commonCode) section.push("**代码更新**", ...summaryLines(item.codeSummary));
    if (item.documentSummary) section.push("**文档更新**", ...summaryLines(item.documentSummary));
    if (item.changeType === "deployment") section.push("部署配置或运行环境已更新。");
    if (!section.length) continue;
    if (!single) lines.push(`**${publicationName(item)}**`);
    lines.push(...section, "");
  }
  lines.push(...footer(data.actor, data.branch, data.occurredAt));
  return { title: `NEEWER · ${name}｜发布成功`, markdown: lines.join("\n"), actions: [
    { title: single ? (first.documentSummary ? publicationProjects[first.group].action : "打开服务") : "打开内容中心",
      url: single ? first.url : new URL("/", first.url).href, openIn: "browser" },
    { title: "查看发布记录", url: data.pipelineUrl, openIn: "browser" },
  ] };
}

/** NEEWER 失败环节使用中文名称，具体日志通过流水线按钮查看。 */
function failureDetail(failure: string): string {
  const separator = failure.indexOf(" · ");
  const task = separator < 0 ? failure : failure.slice(0, separator);
  const reason = separator < 0 ? "执行失败" : failure.slice(separator + 3);
  const stages: Record<string, string> = {
    manuals_check: "内容校验", manuals_release: "构建与发布", manuals_notify: "发布通知",
    release_notify: "发布汇总通知",
  };
  const job = publicationJob(task);
  const label = job ? `${publicationProjects[job.group].name} · ${stages["manuals_" + job.stage]}` : stages[task] ?? task;
  return `**🛠️ 失败环节：${normalizeCommitMarkdown(label)}**  \n${normalizeCommitMarkdown(reason)}，请查看日志定位原因。`;
}

/** NEEWER 成功与失败卡片保持一致的信息层级及操作入口。 */
export function formatPipelineFailure(data: PipelineFailurePayload): RenderedMessage {
  const isManuals = data.repository.endsWith("/Neewer.Project.Docs");
  const groups = isManuals ? [...new Set(data.failures.flatMap(failure => {
    const job = publicationJob(failure.split(" · ")[0]!);
    return job ? [job.group] : [];
  }))] : [];
  const name = groups.length ? groups.map(group => publicationProjects[group].name).join(" / ") : isManuals ? manualsName : data.projectName;
  const notifyOnly = isManuals && data.failures.length > 0 && data.failures.every(failure => {
    const job = failure.split(" · ")[0]!;
    return job === "release_notify" || publicationJob(job)?.stage === "notify";
  });
  const status = notifyOnly ? "上线通知未完成，请核对线上版本" : isManuals ? "自动发布未完成" : "流水线未通过";
  if (groups.length) {
    const lines = [`### NEEWER · ${name}`, "", `**🔴 ${status}**`, "", "---", ""];
    for (const failure of data.failures.slice(0, 3)) {
      const [jobName, reason] = failure.split(" · ");
      const job = publicationJob(jobName!);
      const stage = job ? ({ check: "内容校验", release: "构建与发布", notify: "发布通知" }[job.stage] ?? job.stage) : jobName!;
      const label = job ? `${publicationProjects[job.group].name} · ${stage}` : stage;
      lines.push(`**${brief(label, 40)}**：${brief(reason ?? "执行失败", 30)}  `);
      const evidence = data.evidence?.find(item => item.jobName === jobName);
      const insight = evidence && data.aiSummary?.status === "generated"
        ? data.aiSummary.items.find(item => item.ref === `job:${evidence.jobId}` && item.text.trim())?.text : undefined;
      if (insight) lines.push(`排查：${brief(insight, 70)}  `);
      else if (evidence?.excerpt.trim()) lines.push(`线索：${brief(evidence.excerpt, 70)}  `);
      if (evidence) lines.push(`部署结果：${brief(deploymentDescription(evidence.deployment), 70)}`);
      lines.push("");
    }
    if (data.failures.length > 3) lines.push(`另有 ${data.failures.length - 3} 个失败环节，详见日志。`, "");
    if (data.evidenceStatus && data.evidenceStatus !== "complete") lines.push("部分环节未取得步骤日志，请查看失败详情。", "");
    lines.push(...footer(data.actor, data.branch, data.occurredAt));
    return { title: `${brand} · ${name}｜流水线失败`, markdown: lines.join("\n"), actions: [
      { title: "查看失败详情", url: data.pipelineUrl, openIn: "browser" },
      { title: data.jobs?.[0] ? "查看失败 Job" : "查看本次提交", url: data.jobs?.[0]?.url ?? data.commitUrl, openIn: "browser" },
    ] };
  }
  const failures = data.failures.length ? data.failures.map(failureDetail).join("\n\n") : "🛠️ 请查看失败详情，确认执行环节。";
  const safe = (value: string) => normalizeCommitMarkdown(value.replace(/@/g, "＠").replace(/\r?\n/g, " "));
  const evidence = (data.evidence ?? []).map(item => `**失败证据 · ${safe(item.jobName)}**  \n`
    + `步骤：${safe(item.step)} · 退出码：${item.exitCode ?? "未知"}  \n`
    + (item.script ? `位置：${safe(item.script)}${item.line ? `:${item.line}` : ""}  \n` : "")
    + `输出片段：${safe(item.excerpt.slice(0, 500)) || "未取得日志"}${item.truncated || item.excerpt.length > 500 ? "（已截断）" : ""}  \n`
    + `部署结果：${safe(deploymentDescription(item.deployment))}`).join("\n\n");
  const missing = data.evidenceStatus && data.evidenceStatus !== "complete" ? "部分或全部失败 Job 未取得步骤日志，请查看原始执行记录。" : "";
  const ai = formatAiSummary(data.aiSummary, new Map((data.evidence ?? []).map(item => [`job:${item.jobId}`, `${item.jobName} / ${item.step}`])), "AI 排查建议");
  const markdown = [
    `### ${brand} · ${normalizeCommitMarkdown(name)}`, "", `**🔴 ${status}**`, "",
    "**📦 本次更新**  ", normalizeCommitMarkdown(data.summary), "", failures, "", evidence, missing, ai, "",
    ...footer(data.actor, data.branch, data.occurredAt),
  ].join("\n");
  return {
    title: `${brand} · ${name}｜流水线失败`, markdown,
    text: `${brand} · ${name}\n🔴 ${status}\n📦 ${data.summary}\n👤 ${data.actor} · ${data.branch}\n${data.pipelineUrl}`,
    actions: [{ title: "查看失败详情", url: data.pipelineUrl, openIn: "browser" },
      { title: data.jobs?.[0] ? "查看失败 Job" : "查看本次提交", url: data.jobs?.[0]?.url ?? data.commitUrl, openIn: "browser" }],
  };
}
