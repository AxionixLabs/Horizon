import { taskWorkflow } from "../release-testing/workflow-profiles.js";
import { createHash, randomUUID } from "node:crypto";
import type { ReleaseTestingRepository, ReleaseCandidate, SoftwareTarget, PlatformProgress } from "../release-testing/types.js";
import { orderedTargetIds, platformLabel, TARGET_PLATFORM_IDS } from "../release-testing/catalog.js";
import { isStoredTaskOwner, taskOwnerIssue, reportOwnerBlockedReason, requireReportOwner, type TaskActor } from "../release-testing/task-permissions.js";
import type { DeletedTestReport, ReportTaskWorkspace, ReportRequirementAttachment, ReportInbox, ReportScopeInput, ReportTaskScope, ReportReleaseSelection, ReportRequirementSelection } from "./types.js";
import { releasePlatformOptions, releaseRequirementScopes } from "./release-plan.js";
import { aggregatePlatformProgress } from "../release-testing/workflow.js";
import { scopedTaskFingerprint as taskFingerprint, scopedTaskFacts } from "../release-testing/task-approval.js";
import { taskReportSources } from "./task-sources.js";
import { frozenReportScopes, normalizedScopes, reportContains, reportScopes, scopeKeys } from "./scopes.js";
import { reportDeletionVersion } from "./report-list.js";
import { editableReportContent, parseReportContent, reportSourceBugs } from "./content.js";
import type { ZentaoBug } from "../reporting/zentao.js";
import type { ReportBug, ReportRuleSet, ReportPlatformResult, TestReport, TestReportList, TestReportListQuery, TestReportModel, TestReportRepository, RegressionScopeRule, ReportSigner, ReportVersionEntry, ReportWorkflowEvent } from "./types.js";
import { createReportSignature, reportSignatureStatus, type TestReportSigningConfig } from "./signing.js";

/** Old JSON snapshots can carry the retired confirmation step; it never gates current reports. */
function clearLegacyConfirmations(report: TestReport): void {
  for (const key of ["ownerConfirmations", "confirmationStatus", "submissionBlockedReason"]) Reflect.deleteProperty(report, key);
}

export interface TestReportZentaoSource {
  baseUrl: string;
  bugs(productId: number): Promise<ZentaoBug[]>;
}

type ReportGenerator = TaskActor & Partial<Pick<ReportSigner, "id" | "username" | "displayName">>;

export class TestReportNotFoundError extends Error {
  constructor(id: string) { super(`test report '${id}' was not found`); this.name = "TestReportNotFoundError"; }
}

export class TestReportValidationError extends Error {
  constructor(message: string) { super(message); this.name = "TestReportValidationError"; }
}

export class TestReportSourceError extends Error {
  constructor(message: string) { super(message); this.name = "TestReportSourceError"; }
}

function now(): string { return new Date().toISOString(); }

function parseReleaseSelection(value: unknown, candidateId: string): ReportReleaseSelection {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TestReportValidationError("请选择需求和平台");
  const input = value as Record<string, unknown>;
  // Accept the retired field from an older browser, but never persist or use it.
  if (Object.keys(input).some(key => !["version", "candidateIds", "platforms"].includes(key))) throw new TestReportValidationError("报告范围参数无效");
  if (!Array.isArray(input.candidateIds) || !input.candidateIds.length || input.candidateIds.length > 50
    || input.candidateIds.some(id => typeof id !== "string" || !id.trim() || id.length > 128)
    || new Set(input.candidateIds).size !== input.candidateIds.length || !input.candidateIds.includes(candidateId)) throw new TestReportValidationError("请选择 1–50 个不重复的需求，并包含当前需求");
  if (!Array.isArray(input.platforms) || !input.platforms.length || input.platforms.some(platform => !TARGET_PLATFORM_IDS.includes(platform))
    || new Set(input.platforms).size !== input.platforms.length) throw new TestReportValidationError("请选择不重复的有效发布平台");
  return { candidateIds: [...input.candidateIds as string[]].sort(),
    platforms: TARGET_PLATFORM_IDS.filter(platform => (input.platforms as string[]).includes(platform)) };
}

function unique(values: string[]): string[] { return [...new Set(values.map(value => value.trim()).filter(Boolean))]; }

function isSignedReport(record: TestReport | DeletedTestReport): record is TestReport {
  return !("deletedAt" in record) && record.approvalState === "signed";
}

function stable(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(item => stable(item)).join(",")}]`;
  return `{${Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined).sort(([left], [right]) => left.localeCompare(right))
    .map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(",")}}`;
}

function fingerprint(model: TestReportModel): string {
  return createHash("sha256").update(stable(model), "utf8").digest("hex");
}

function scopeIssue(report: TestReport, candidate: ReleaseCandidate): string | undefined {
  if (report.targetIds.some(id => !candidate.linkedTargets.includes(id) || !candidate.targetProgress?.[id])) return "报告覆盖的平台已移除或数据不完整";
  if (report.targetIds.some(id => candidate.targetProgress![id]!.currentProgress !== "release-flow")) return "报告覆盖的平台尚未完成内测";
}

function contentBlock(report: TestReport, candidate: ReleaseCandidate): string | undefined {
  const issue = scopeIssue(report, candidate);
  if (issue) return issue;
  if (fingerprint(report.model) !== report.fingerprint) return "报告内容校验失败，请重新生成报告";
  if (report.approvalState === "signed") {
    if (report.targetIds.some(id => !["pending-release", "launched"].includes(candidate.targetProgress![id]!.releaseState ?? "") || candidate.targetProgress![id]!.releaseReportId !== report.id)) return "报告覆盖的平台签发已失效，请重新生成报告";
    return;
  }
  if (report.taskSnapshotFingerprint !== taskFingerprint(candidate, report.targetIds)) return "任务共用内容或报告覆盖的平台已变化，请重新生成报告后签发";
}

function signingBlock(report: TestReport, candidate: ReleaseCandidate): string | undefined {
  const issue = contentBlock(report, candidate);
  if (issue) return issue;
  if (report.approvalState === "signed") return "报告已签发";
  if (report.approvalState !== "pending-signature") return "仅主责已申请签发的报告可以签发或打回";
  const application = report.application;
  if (!application || application.revision !== report.reviewRevision || application.fingerprint !== report.fingerprint
    || stable(application.targetIds) !== stable(report.targetIds)) return "签发申请与当前报告不一致，请主责撤回后重新申请";
  if (report.targetIds.some(id => candidate.targetProgress![id]!.releaseState !== "pending-signature"
    || candidate.targetProgress![id]!.releaseReportId !== report.id)) return "签发申请已失效，请主责重新确认";
}

export class TestReportForbiddenError extends Error {
  constructor() { super("仅超级管理员可以删除报告快照"); this.name = "TestReportForbiddenError"; }
}

export class TestReportConflictError extends Error {
  constructor() { super("报告内容或状态已变化，请刷新列表后重新确认删除"); this.name = "TestReportConflictError"; }
}

function sourceFingerprint(ruleSet: ReportRuleSet, candidate: ReleaseCandidate, bugs: ZentaoBug[], targets: SoftwareTarget[], scope: string, sources: ReturnType<typeof taskReportSources>, requirementAttachments: ReportRequirementAttachment[]): string {
  return createHash("sha256").update(stable({
    ruleSet,
    candidate: scopedTaskFacts(candidate, targets.map(target => target.id)),
    bugs,
    targets,
    scope,
    sources,
    requirementAttachments,
  }), "utf8").digest("hex");
}

function bugUrl(baseUrl: string, id: number): string {
  return new URL(`bug-view-${id}.html`, baseUrl).href;
}

function reportBug(bug: ZentaoBug, baseUrl: string): ReportBug {
  return { id: bug.id, title: bug.title, priority: bug.priority, severity: bug.severity ?? 0,
    status: bug.status, owner: bug.owner, url: bugUrl(baseUrl, bug.id), openedAt: new Date(bug.openedAt).toISOString() };
}

function targetLabel(target: SoftwareTarget): string { return `${target.name} · ${target.platform}`; }

function reportProgress(progress: Pick<PlatformProgress, "currentProgress"> | ReleaseCandidate): string {
  return progress.currentProgress === "release-flow" ? "install-running" : progress.currentProgress;
}

function platformResults(candidate: ReleaseCandidate, targets: SoftwareTarget[]): ReportPlatformResult[] {
  return orderedTargetIds(candidate.linkedTargets, targets).map(id => {
    const target = targets.find(item => item.id === id);
    if (!target) throw new TestReportValidationError("任务适配平台不存在，请先检查平台配置");
    const progress = candidate.targetProgress?.[id];
    if (!progress) throw new TestReportValidationError("任务平台进度数据不完整");
    return { targetId: target.id, platform: target.platform, name: targetLabel(target), progress: reportProgress(progress),
      status: progress.currentProgress === "release-flow" ? "completed" : progress.progressStatus };
  });
}

function scopeCopy(scope: RegressionScopeRule[]): RegressionScopeRule[] {
  return scope.map(item => ({ module: item.module.trim(), points: item.points.trim() }))
    .filter(item => item.module && item.points);
}

export class TestReportService {
  constructor(
    private readonly repository: TestReportRepository,
    private readonly releaseRepository: ReleaseTestingRepository,
    private readonly zentao?: TestReportZentaoSource,
    private readonly signing?: TestReportSigningConfig,
  ) {}

  async listRuleSets(): Promise<ReportRuleSet[]> { return this.repository.listRuleSets(); }

  async saveRuleSet(input: ReportRuleSet): Promise<ReportRuleSet> {
    if (!input.id.trim() || !input.projectName.trim()) throw new TestReportValidationError("规则集标识和项目集不能为空");
    if (!Number.isSafeInteger(input.zentaoProductId) || input.zentaoProductId < 1) throw new TestReportValidationError("禅道产品 ID 无效");
    if (!input.versionContentSource || !input.regressionScopeSource) throw new TestReportValidationError("规则来源不能为空");
    this.validateCompatibilityPlatforms(input);
    const value: ReportRuleSet = { ...structuredClone(input), projectName: input.projectName.trim(), title: input.title.trim(),
      testType: input.testType.trim(), clientVersions: unique(input.clientVersions), versionContents: input.versionContents.map(item => ({ ...item, title: item.title.trim() })).filter(item => item.title),
      regressionScope: scopeCopy(input.regressionScope), riskWarnings: unique(input.riskWarnings), compatibilityTargets: input.compatibilityTargets.map(item => ({ ...item, deviceType: item.deviceType.trim(), model: item.model.trim(), systemVersion: item.systemVersion.trim() })).filter(item => item.enabled && item.model),
      unresolvedBugStatuses: [...new Set(input.unresolvedBugStatuses)], updatedAt: now() };
    await this.repository.saveRuleSet(value);
    return value;
  }

  private async requireReportWorkflow(task: ReleaseCandidate): Promise<void> {
    if (!taskWorkflow(task, await this.releaseRepository.listProjects()).reports) throw new TestReportValidationError("当前业务无需测试报告或签发");
  }

  private lockReport<T>(report: TestReport, run: (reports: TestReportRepository, tasks: ReleaseTestingRepository) => Promise<T>): Promise<T> {
    return this.repository.withTaskLocks(reportScopes(report).map(scope => scope.candidateId), this.releaseRepository, run);
  }

  private async reportMembers(report: TestReport) {
    return Promise.all(frozenReportScopes(report).map(async scope => {
      const task = await this.releaseRepository.findCandidate(scope.candidateId);
      if (!task) throw new TestReportNotFoundError(scope.candidateId);
      return { task, scope };
    }));
  }

  private updateTaskFingerprint(report: TestReport, task: ReleaseCandidate, targetIds: string[]): void {
    const value = taskFingerprint(task, targetIds);
    if (task.id === report.candidateId) report.taskSnapshotFingerprint = value;
    const scope = report.scopes?.find(item => item.candidateId === task.id);
    if (scope) scope.taskSnapshotFingerprint = value;
  }

  private async reportBlock(report: TestReport, signing = false): Promise<string | undefined> {
    const projects = await this.releaseRepository.listProjects();
    const catalog = report.model.release ? await this.releaseRepository.listTargets() : [];
    if (signing && report.scopes && report.approvalState === "pending-signature"
      && stable(normalizedScopes(report.application?.scopes ?? [])) !== stable(normalizedScopes(reportScopes(report)))) return "签发申请与关联需求范围不一致，请撤回后重新申请";
    for (const scope of frozenReportScopes(report)) {
      const task = await this.releaseRepository.findCandidate(scope.candidateId);
      if (!task) return "关联任务已删除，此报告仅供查阅";
      if (task.projectId !== report.projectId) return `「${task.title}」已不属于本报告项目`;
      if (!taskWorkflow(task, projects).reports) return "项目所属业务不使用测试报告，此报告仅供查阅";
      if (task.archivedAt && report.approvalState !== "signed") return `「${task.title}」已归档，此报告仅供查阅`;
      if (report.model.release) {
        const expected = task.linkedTargets.filter(id => catalog.some(target => target.id === id && report.model.release!.platforms.includes(target.platform)));
        if (stable([...expected].sort()) !== stable([...scope.targetIds].sort())) return `「${task.title}」的平台适用范围已变化，请重新生成版本报告`;
      }
      const projection = { ...report, targetIds: scope.targetIds, taskSnapshotFingerprint: scope.taskSnapshotFingerprint,
        application: report.application ? { ...report.application, targetIds: scope.targetIds } : undefined };
      const issue = signing ? signingBlock(projection, task) : contentBlock(projection, task);
      if (issue) return report.scopes ? `「${task.title}」${issue}` : issue;
    }
  }

  async generate(candidateId: string, ruleSetId?: string, targetIds?: string[], actor?: ReportGenerator, requestedScopes?: unknown, requestedRelease?: unknown): Promise<TestReport> {
    const release = requestedRelease === undefined ? undefined : parseReleaseSelection(requestedRelease, candidateId);
    if (release && (requestedScopes !== undefined || targetIds !== undefined)) throw new TestReportValidationError("版本报告由需求和发布平台计算范围，不能同时指定任务平台范围");
    let scopes: ReportScopeInput[] | undefined;
    if (requestedScopes !== undefined) {
      if (!Array.isArray(requestedScopes) || !requestedScopes.length || requestedScopes.length > 50) throw new TestReportValidationError("请选择 1–50 个需求");
      scopes = requestedScopes.map((value: unknown) => {
        if (!value || typeof value !== "object" || Array.isArray(value)) throw new TestReportValidationError("关联需求格式无效");
        const item = value as Record<string, unknown>;
        if (Object.keys(item).some(key => !["candidateId", "targetIds"].includes(key))
          || typeof item.candidateId !== "string" || !item.candidateId.trim() || item.candidateId.length > 128
          || !Array.isArray(item.targetIds) || !item.targetIds.length || item.targetIds.length > 64
          || item.targetIds.some(id => typeof id !== "string" || !id.trim() || id.length > 128)
          || new Set(item.targetIds).size !== item.targetIds.length) throw new TestReportValidationError("关联需求及其平台不能为空或重复");
        return { candidateId: item.candidateId, targetIds: item.targetIds as string[] };
      });
      if (new Set(scopes.map(scope => scope.candidateId)).size !== scopes.length || !scopes.some(scope => scope.candidateId === candidateId)) throw new TestReportValidationError("关联需求不能重复，且须包含当前需求");
      const entry = scopes.find(scope => scope.candidateId === candidateId)!;
      if (targetIds && stable([...targetIds].sort()) !== stable([...entry.targetIds].sort())) throw new TestReportValidationError("当前需求平台与关联范围不一致");
      scopes = normalizedScopes(scopes);
    }
    return this.repository.withTaskLocks(release?.candidateIds ?? scopes?.map(scope => scope.candidateId) ?? [candidateId], this.releaseRepository, async (reports, tasks) => {
      await requireReportOwner(tasks, candidateId, actor);
      return new TestReportService(reports, tasks, this.zentao, this.signing).generateLocked(candidateId, ruleSetId, targetIds, actor, scopes, release);
    });
  }

  private async generateLocked(candidateId: string, ruleSetId?: string, requestedTargets?: string[], actor?: ReportGenerator, requestedScopes?: ReportScopeInput[], release?: ReportReleaseSelection): Promise<TestReport> {
    const candidate = await this.releaseRepository.findCandidate(candidateId);
    if (!candidate) throw new TestReportNotFoundError(candidateId);
    const [projects, catalog, matrix, personnel] = await Promise.all([this.releaseRepository.listProjects(), this.releaseRepository.listTargets(), this.releaseRepository.listCompatibilityMatrix(), this.releaseRepository.listPersonnel()]);
    if (release) {
      const requirements: ReportRequirementSelection[] = [];
      for (const id of release.candidateIds) {
        const task = await this.releaseRepository.findCandidate(id);
        if (!task) throw new TestReportNotFoundError(id);
        requirements.push({ candidateId: id, title: task.title, targets: task.linkedTargets.map(targetId => {
          const target = catalog.find(item => item.id === targetId), progress = task.targetProgress?.[targetId];
          if (!target) throw new TestReportValidationError(`「${task.title}」平台配置已失效`);
          return { id: targetId, platform: target.platform, ready: progress?.currentProgress === "release-flow" && progress.releaseState === "report-preparation",
            phase: progress?.releaseState === "pending-signature" ? "待签发" : progress?.releaseState === "pending-release" ? "待发布" : progress?.releaseState === "launched" ? "已上线" : "内测未完成" };
        }) });
      }
      const choices = releasePlatformOptions(requirements);
      for (const platform of release.platforms) {
        const choice = choices.find(item => item.platform === platform);
        if (!choice?.ready) throw new TestReportValidationError(`${platformLabel(platform)} 暂不可纳入报告：${choice?.members.filter(member => member.applicable && !member.ready).map(member => `${member.title}（${member.reason}）`).join("、") || "所选需求均不涉及该平台"}`);
      }
      requestedScopes = releaseRequirementScopes(requirements, release.platforms);
      const uncovered = requirements.filter(task => !requestedScopes!.find(scope => scope.candidateId === task.candidateId)?.targetIds.length);
      if (uncovered.length) throw new TestReportValidationError(`「${uncovered.map(task => task.title).join("、")}」未覆盖任何所选发布平台，请调整需求或平台`);
    }
    const scopes = requestedScopes ?? [{ candidateId, targetIds: requestedTargets ?? candidate.linkedTargets }];
    const combined = scopes.length > 1;
    const project = projects.find(item => item.id === candidate.projectId);
    if (!project) throw new TestReportValidationError("测试任务所属项目不存在");
    const members: Array<{ task: ReleaseCandidate; scope: ReportTaskScope }> = [];
    for (const selection of scopes) {
      const task = await this.releaseRepository.findCandidate(selection.candidateId);
      if (!task) throw new TestReportNotFoundError(selection.candidateId);
      await this.requireReportWorkflow(task);
      if (task.projectId !== candidate.projectId) throw new TestReportValidationError("只能关联同一项目的需求");
      if (task.archivedAt) throw new TestReportValidationError(`「${task.title}」已归档，不能生成报告`);
      const ownerIssue = taskOwnerIssue(task, personnel);
      if (ownerIssue) throw new TestReportValidationError(`「${task.title}」${ownerIssue}`);
      const ids = selection.targetIds;
      if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== "string" || !task.linkedTargets.includes(id)) || new Set(ids).size !== ids.length) throw new TestReportValidationError("请选择任务内的报告平台，平台不能为空或重复");
      if (ids.some(id => task.targetProgress?.[id]?.currentProgress !== "release-flow" || task.targetProgress[id]!.releaseState !== "report-preparation")) throw new TestReportValidationError(`「${task.title}」所选平台须处于报告准备；已申请签发的平台请先撤回申请`);
      const scope = { candidateId: task.id, targetIds: [...ids].sort(), taskSnapshotFingerprint: taskFingerprint(task, ids) };
      members.push({ task, scope });
    }
    members.sort((a, b) => Number(b.task.id === candidateId) - Number(a.task.id === candidateId) || a.task.createdAt.localeCompare(b.task.createdAt) || a.task.id.localeCompare(b.task.id));
    const ruleSets = await this.repository.listRuleSets();
    const ruleSet = ruleSetId ? ruleSets.find(item => item.id === ruleSetId) : ruleSets.find(item => item.projectName === project.name && item.enabled);
    if (!ruleSet) throw new TestReportValidationError(`项目集 '${project.name}' 没有启用报告规则集`);
    if (!ruleSet.enabled) throw new TestReportValidationError("指定的报告规则未启用");
    if (ruleSet.projectName !== project.name) throw new TestReportValidationError("报告规则与任务所属项目不一致");
    if (!this.zentao) throw new TestReportSourceError("禅道报告数据源未配置");
    let bugs: ZentaoBug[];
    try { bugs = await this.zentao.bugs(ruleSet.zentaoProductId); }
    catch { throw new TestReportSourceError("禅道未解决 BUG 查询失败，报告未生成"); }
    const unresolved = [...new Map(bugs.filter(bug => ruleSet.unresolvedBugStatuses.includes(bug.status)).map(bug => [bug.id, bug])).values()].sort((a, b) => a.id - b.id);
    const regressionScopeText = project.regressionScope ?? "";
    const parts = await Promise.all(members.map(async ({ task, scope }) => {
      const targets = catalog.filter(target => scope.targetIds.includes(target.id));
      const platforms = platformResults({ ...task, linkedTargets: scope.targetIds }, targets);
      const sources = taskReportSources(task, platforms, matrix);
      const attachments = (await this.releaseRepository.listAttachments(task.id)).filter(attachment => attachment.category === "requirement")
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
        .map(({ id, fileName, size }) => ({ id, fileName, size, ...(combined ? { candidateId: task.id, taskTitle: task.title } : {}) }));
      const summary = task.requirement?.summary?.trim() ?? "", sourceUrl = task.requirement?.sourceUrl?.trim();
      const requirements = [summary, sourceUrl && !summary.includes(sourceUrl) ? sourceUrl : ""].filter(Boolean).join("\n");
      return { task, scope, targets, platforms, sources, attachments, summary, sourceUrl, requirements,
        source: sourceFingerprint(ruleSet, task, unresolved, targets, regressionScopeText, sources, attachments) };
    }));
    for (const { task, scope } of members) {
      const current = await this.releaseRepository.findCandidate(task.id);
      if (!current || taskFingerprint(current, scope.targetIds) !== scope.taskSnapshotFingerprint) throw new TestReportValidationError("生成期间任务已变化，请重新生成报告");
    }
    const inputFingerprint = combined || release ? createHash("sha256").update(stable({ candidateId, sources: parts.map(part => part.source), ...(release ? { release } : {}) })).digest("hex") : parts[0]!.source;
    const entryScope = members.find(member => member.task.id === candidateId)!.scope;
    const latest = await this.repository.findLatestReport(candidateId, entryScope.targetIds[0]);
    if (latest?.approvalState === "draft" && latest.sourceFingerprint === inputFingerprint && latest.ruleSetId === ruleSet.id && !await this.reportBlock(latest) && !await this.replacement(latest)) return this.withSigningStatus(latest, actor);
    const previousTimes = await Promise.all(scopes.map(scope => this.repository.latestReportTime(scope.candidateId)));
    const generatedAt = new Date(Math.max(Date.now(), ...previousTimes.map(time => time ? Date.parse(time) + 1 : 0))).toISOString();
    const warnings = parts.flatMap(part => [...part.sources.warnings, ...(!part.requirements && !part.attachments.length ? ["需求说明尚未填写，也未上传需求附件。"] : [])].map(warning => combined ? `${part.task.title}：${warning}` : warning));
    if (combined) {
      for (const platform of new Set(parts.flatMap(part => part.platforms.map(item => item.platform)))) {
        const versions = new Set(parts.flatMap(part => part.platforms.filter(item => item.platform === platform).map(item => part.task.submissions?.[item.targetId]?.version?.trim())).filter(Boolean));
        if (versions.size > 1) warnings.push(`${platform} 包含不同提测版本，请按各需求的版本核对测试结论。`);
      }
    }
    const model: TestReportModel = {
      document: { projectName: project.name, taskTitle: members.map(member => member.task.title).join("、"), reportTitle: `${project.name} 测试报告`,
        testType: unique(members.map(member => member.task.taskType)).join("、"), clientVersions: unique(parts.flatMap(part => part.sources.clientVersions)),
        owner: unique(members.map(member => member.task.owner)).join("、"), testSupports: unique(members.flatMap(member => member.task.testSupports)), developers: unique(members.flatMap(member => member.task.developers)),
        generatedAt, templateId: ruleSet.templateId, ruleSetId: ruleSet.id, ruleSetVersion: ruleSet.version },
      ...(combined || release ? { requirements: parts.map(part => ({ candidateId: part.task.id, title: part.task.title, owner: part.task.owner, testType: part.task.taskType,
        summary: part.summary, ...(part.sourceUrl ? { sourceUrl: part.sourceUrl } : {}), platforms: part.platforms.map(({ targetId, platform, progress, status }) => ({ targetId, platform, progress, status, ...(part.task.submissions?.[targetId]?.version ? { version: part.task.submissions[targetId]!.version } : {}) })) })) } : {}),
      conclusion: { status: "pending", unresolvedBugCount: unresolved.length, reviewText: "本报告覆盖的平台已完成内测。测试结果、遗留缺陷及兼容范围详见正文。", gateReasons: [] },
      risks: ["AI 风险评估尚未接入，请结合本次禅道未解决 BUG 清单人工复核风险。"],
      versionContents: parts.flatMap(part => part.requirements ? [{ title: combined ? `${part.task.title}\n${part.requirements}` : part.requirements, source: "requirements" as const }] : []),
      requirementAttachments: parts.flatMap(part => part.attachments), regressionScopeText,
      bugs: unresolved.map(bug => reportBug(bug, this.zentao!.baseUrl)),
      compatibilitySystems: parts.flatMap(part => part.sources.systems.map(system => ({ ...system, ...(combined ? { candidateId: part.task.id, taskTitle: part.task.title } : {}) }))),
      platformResults: parts.flatMap(part => part.platforms.map(platform => ({ ...platform, ...(combined ? { candidateId: part.task.id, taskTitle: part.task.title, name: `${part.task.title} · ${platform.name}` } : {}) }))),
      dataQualityWarnings: [...warnings, ...(regressionScopeText.trim() ? ["通用回归范围来自项目配置，内容在生成时冻结。"] : []),
        "遗留缺陷按禅道产品查询，尚未按本次任务或版本筛选。", "报告签发记录与内容指纹将作为本次报告的审计依据。"],
    };
    const requestedScopeKey = scopes.map(scope => ({ candidateId: scope.candidateId, targetIds: [...scope.targetIds].sort() }))
      .sort((left, right) => left.candidateId.localeCompare(right.candidateId) || left.targetIds.join("\u0000").localeCompare(right.targetIds.join("\u0000")));
    const sameWorkingScope = latest && stable(reportScopes(latest).map(scope => ({ candidateId: scope.candidateId, targetIds: [...scope.targetIds].sort() }))
      .sort((left, right) => left.candidateId.localeCompare(right.candidateId) || left.targetIds.join("\u0000").localeCompare(right.targetIds.join("\u0000")))) === stable(requestedScopeKey);
    // A matching draft was already returned above. When its frozen source
    // changes, create a new draft so the old editable snapshot remains
    // auditable and the workspace can open the new report. Returned reports
    // retain their identity when they are regenerated in the same scope.
    const working = latest && sameWorkingScope && latest.approvalState === "returned" ? latest : undefined;
    const report: TestReport = { id: working?.id ?? randomUUID(),
      generatedBy: actor?.displayName?.trim() || actor?.username?.trim() || actor?.id || "系统",
      candidateId, ...(combined ? { scopes: members.map(member => member.scope) } : {}), projectId: project.id, projectName: project.name, ruleSetId: ruleSet.id, templateId: ruleSet.templateId,
      generatedAt, sourceFingerprint: inputFingerprint, targetIds: unique(scopes.flatMap(scope => scope.targetIds)).sort(), taskSnapshotFingerprint: entryScope.taskSnapshotFingerprint,
      status: "ready", approvalState: "draft", signatures: [], reviewRevision: 0, workflowHistory: [], fingerprint: fingerprint(model), model };
    if (working) {
      clearLegacyConfirmations(report);
      delete report.version; delete report.application; delete report.revisedFromId; delete report.returnReview;
      delete report.contentHistory; delete report.signedAt; delete report.signedTargetIds; delete report.signedTaskSnapshotFingerprint;
      delete report.latestReportId; delete report.invalidReason; delete report.signingBlockedReason; delete report.actions;
    }
    await this.repository.saveReport(report);
    return this.withSigningStatus(report, actor);
  }

  async sign(reportId: string, actor: ReportSigner, expectedReviewRevision = 0): Promise<TestReport> {
    const report = await this.repository.findReport(reportId);
    if (!report) throw new TestReportNotFoundError(reportId);
    return this.lockReport(report, (reports, tasks) => new TestReportService(reports, tasks, this.zentao, this.signing).signLocked(reportId, actor, expectedReviewRevision));
  }

  private async signLocked(reportId: string, actor: ReportSigner, expectedReviewRevision: number): Promise<TestReport> {
    const report = await this.repository.findReport(reportId);
    if (!report) throw new TestReportNotFoundError(reportId);
    const candidate = await this.releaseRepository.findCandidate(report.candidateId);
    if (!candidate) throw new TestReportNotFoundError(report.candidateId);
    await this.requireReportWorkflow(candidate);
    if (await this.replacement(report)) throw new TestReportValidationError("这份报告覆盖的平台已有新报告，请打开最新报告签发");
    const blocked = await this.reportBlock(report, true);
    if (blocked) throw new TestReportValidationError(blocked);
    this.checkReviewRevision(report, expectedReviewRevision);
    const role: "admin" | "super_admin" | undefined = actor.roles.includes("super_admin") ? "super_admin" : actor.roles.includes("admin") ? "admin" : undefined;
    if (!role) throw new TestReportValidationError("只有管理员或超管可以签发测试报告");
    if (report.version === undefined) {
      const related = (await Promise.all(reportScopes(report).map(scope => this.repository.listTaskReportRecords(scope.candidateId)))).flat();
      report.version = Math.max(0, ...related.filter(isSignedReport).map(record => record.version ?? 0)) + 1;
    }
    const signatures = [...(report.signatures ?? [])];
    if (signatures.some(signature => signature.algorithm !== "Ed25519" || !signature.signature || !signature.payload || !signature.keyId)) {
      throw new TestReportValidationError("这份报告包含旧版签发记录，请先执行数字签名迁移");
    }
    if (signatures.some(signature => signature.userId === actor.id)) throw new TestReportValidationError("当前账号已经签发过这份报告");
    if (!this.signing?.privateKeyPem) throw new TestReportValidationError("测试报告数字签名未配置，暂不能签发");
    const signedAt = now();
    const record = createReportSignature(report, actor, signedAt, this.signing);
    signatures.push(record);
    report.signatures = signatures;
    report.approvalState = "signed";
    report.signedAt = signatures.at(-1)!.signedAt;
    this.recordWorkflow(report, "signed", actor, report.signedAt);
    report.signedTargetIds = [...report.targetIds];
    for (const { task, scope } of await this.reportMembers(report)) {
      task.updatedAt = report.signedAt;
      for (const targetId of scope.targetIds) {
        const progress = task.targetProgress![targetId]!;
        progress.releaseState = "pending-release"; progress.releaseReportId = report.id;
        progress.progressStatus = "in-progress"; progress.updatedAt = task.updatedAt;
      }
      aggregatePlatformProgress(task);
      if (task.id === report.candidateId) report.signedTaskSnapshotFingerprint = taskFingerprint(task, scope.targetIds);
      await this.releaseRepository.saveCandidate(task);
    }
    await this.repository.saveReport(report);
    return this.withSigningStatus(report, actor);
  }

  async updateContent(reportId: string, input: unknown, actor: ReportSigner & TaskActor): Promise<TestReport> {
    const content = parseReportContent(input);
    const existing = await this.repository.findReport(reportId);
    if (!existing) throw new TestReportNotFoundError(reportId);
    return this.lockReport(existing, async (reports, tasks) => {
      await requireReportOwner(tasks, existing.candidateId, actor);
      const service = new TestReportService(reports, tasks, this.zentao, this.signing);
      const report = await reports.findReport(reportId), task = await tasks.findCandidate(existing.candidateId);
      if (!report || !task) throw new TestReportNotFoundError(reportId);
      await service.requireReportWorkflow(task);
      if (await service.replacement(report)) throw new TestReportValidationError("这份报告已有新版，请打开最新报告修正");
      if (report.approvalState !== "draft") throw new TestReportValidationError("仅当前草稿报告可编辑，请先撤回申请或修订打回报告");
      const blocked = await service.reportBlock(report);
      if (blocked) throw new TestReportValidationError(blocked);
      service.checkReviewRevision(report, content.expectedRevision);
      const sourceBugs = reportSourceBugs(report);
      if (content.bugIds.some(id => !sourceBugs.some(bug => bug.id === id))) throw new TestReportValidationError("只能选择本报告生成时采集的遗留缺陷");
      const before = editableReportContent(report), { expectedRevision: _revision, ...after } = content;
      const labels: Record<keyof typeof before, string> = { reportTitle: "报告标题", conclusion: "测试结论", risks: "风险及预警", versionContents: "版本内容", regressionScopeText: "通用回归范围", bugIds: "遗留缺陷" };
      const fields = (Object.keys(labels) as Array<keyof typeof before>).filter(key => stable(before[key]) !== stable(after[key])).map(key => labels[key]);
      if (!fields.length) return service.withSigningStatus(report, actor);
      const revision = (report.reviewRevision ?? 0) + 1;
      report.contentHistory = [...(report.contentHistory ?? []), { revision, editedAt: now(), userId: actor.id,
        displayName: actor.displayName?.trim() || actor.username?.trim() || actor.id, fields,
        removedBugIds: before.bugIds.filter(id => !content.bugIds.includes(id)), restoredBugIds: content.bugIds.filter(id => !before.bugIds.includes(id)),
        previousFingerprint: report.fingerprint, previousModel: structuredClone(report.model) }];
      report.model.document.reportTitle = content.reportTitle;
      report.model.conclusion.reviewText = content.conclusion;
      report.model.risks = content.risks;
      report.model.versionContents = content.versionContents.map(item => ({ ...item,
        source: report.model.versionContents.find(previous => previous.title === item.title)?.source ?? "manual" }));
      report.model.regressionScopeText = content.regressionScopeText;
      report.model.bugs = sourceBugs.filter(bug => content.bugIds.includes(bug.id));
      report.model.conclusion.unresolvedBugCount = report.model.bugs.length;
      report.reviewRevision = revision;
      report.fingerprint = fingerprint(report.model);
      await reports.saveReport(report);
      return service.withSigningStatus(report, actor);
    });
  }

  async returnForRevision(reportId: string, reason: unknown, expectedRevision: number, actor: ReportSigner): Promise<TestReport> {
    if (!actor.roles.some(role => role === "admin" || role === "super_admin")) throw new TestReportValidationError("只有管理员或超管可以打回报告");
    if (typeof reason !== "string" || !reason.trim() || reason.trim().length > 2000) throw new TestReportValidationError("请填写打回原因，最多 2000 字");
    const existing = await this.repository.findReport(reportId);
    if (!existing) throw new TestReportNotFoundError(reportId);
    return this.lockReport(existing, async (reports, tasks) => {
      const service = new TestReportService(reports, tasks, this.zentao, this.signing);
      const report = await reports.findReport(reportId);
      if (!report) throw new TestReportNotFoundError(reportId);
      const task = await tasks.findCandidate(report.candidateId);
      if (!task) throw new TestReportNotFoundError(report.candidateId);
      await service.requireReportWorkflow(task);
      if (await service.replacement(report)) throw new TestReportValidationError("这份报告已被更新，请打开最新报告");
      const blocked = await service.reportBlock(report, true);
      if (blocked) throw new TestReportValidationError(blocked);
      service.checkReviewRevision(report, expectedRevision);
      report.approvalState = "returned";
      report.reviewRevision = (report.reviewRevision ?? 0) + 1;
      report.returnReview = { reason: reason.trim(), userId: actor.id, displayName: actor.displayName?.trim() || actor.username?.trim() || actor.id,
        returnedAt: now(), revision: report.reviewRevision };
      service.recordWorkflow(report, "returned", actor, report.returnReview.returnedAt, reason.trim());
      for (const { task: member, scope } of await service.reportMembers(report)) {
        service.releaseApplication(member, report, scope.targetIds, report.returnReview.returnedAt);
        service.updateTaskFingerprint(report, member, scope.targetIds);
        await tasks.saveCandidate(member);
      }
      await reports.saveReport(report);
      return service.withSigningStatus(report, actor);
    });
  }

  private recordWorkflow(report: TestReport, action: ReportWorkflowEvent["action"], actor: ReportSigner, at = now(), reason?: string): void {
    report.workflowHistory = [...(report.workflowHistory ?? []), { action, userId: actor.id,
      displayName: actor.displayName?.trim() || actor.username || actor.id, at, revision: report.reviewRevision ?? 0,
      applicationId: report.application!.id, ...(reason ? { reason } : {}) }];
  }

  private releaseApplication(task: ReleaseCandidate, report: TestReport, targetIds: string[], at: string): void {
    for (const id of targetIds) {
      const progress = task.targetProgress?.[id];
      if (progress?.releaseState !== "pending-signature" || progress.releaseReportId !== report.id) continue;
      progress.releaseState = "report-preparation"; delete progress.releaseReportId; progress.updatedAt = at;
    }
    aggregatePlatformProgress(task); task.updatedAt = at;
  }

  async changeApplication(reportId: string, action: "submit" | "withdraw", expectedRevision: number, actor: ReportSigner & TaskActor): Promise<TestReport> {
    const existing = await this.repository.findReport(reportId);
    if (!existing) throw new TestReportNotFoundError(reportId);
    return this.lockReport(existing, async (reports, tasks) => {
      await requireReportOwner(tasks, existing.candidateId, actor);
      const service = new TestReportService(reports, tasks, this.zentao, this.signing);
      const report = await reports.findReport(reportId), task = await tasks.findCandidate(existing.candidateId);
      if (!report || !task) throw new TestReportNotFoundError(reportId);
      await service.requireReportWorkflow(task);
      service.checkReviewRevision(report, expectedRevision);
      if (await service.replacement(report)) throw new TestReportValidationError("请打开当前报告版本操作");
      const issue = await service.reportBlock(report), at = now();
      const members = action === "submit" ? await service.reportMembers(report) : (await Promise.all(frozenReportScopes(report).map(async scope => {
        const member = await tasks.findCandidate(scope.candidateId);
        return member ? { task: member, scope } : undefined;
      }))).filter(member => member !== undefined);
      if (action === "submit") {
        if (report.approvalState !== "draft") throw new TestReportValidationError("仅草稿报告可以申请签发");
        if (issue) throw new TestReportValidationError(issue);
        if (members.some(({ task: member, scope }) => scope.targetIds.some(id => member.targetProgress![id]!.releaseState !== "report-preparation"))) throw new TestReportValidationError("报告覆盖的平台已有签发申请或已发布");
        report.reviewRevision = expectedRevision + 1;
        report.application = { id: randomUUID(), userId: actor.id, displayName: actor.displayName?.trim() || actor.username || actor.id,
          requestedAt: at, revision: report.reviewRevision, fingerprint: report.fingerprint, targetIds: [...report.targetIds],
          ...(report.scopes ? { scopes: normalizedScopes(reportScopes(report)) } : {}) };
        report.approvalState = "pending-signature";
        for (const { task: member, scope } of members) {
          for (const id of scope.targetIds) {
            const progress = member.targetProgress![id]!;
            progress.releaseState = "pending-signature"; progress.releaseReportId = report.id; progress.updatedAt = at;
          }
          aggregatePlatformProgress(member); member.updatedAt = at;
        }
        service.recordWorkflow(report, "submitted", actor, at);
      } else {
        if (report.approvalState !== "pending-signature" || !report.application) throw new TestReportValidationError("申请已被处理，不能撤回");
        report.reviewRevision = expectedRevision + 1;
        service.recordWorkflow(report, "withdrawn", actor, at);
        for (const { task: member, scope } of members) service.releaseApplication(member, report, scope.targetIds, at);
        report.approvalState = "draft"; delete report.application;
      }
      // An expired application must not turn outdated source content into a valid draft.
      for (const { task: member, scope } of members) {
        if (!issue) service.updateTaskFingerprint(report, member, scope.targetIds);
        await tasks.saveCandidate(member);
      }
      await reports.saveReport(report);
      return service.withSigningStatus(report, actor);
    });
  }

  async revise(reportId: string, expectedRevision: number, actor: ReportSigner & TaskActor): Promise<TestReport> {
    const existing = await this.repository.findReport(reportId);
    if (!existing) throw new TestReportNotFoundError(reportId);
    return this.lockReport(existing, async (reports, tasks) => {
      await requireReportOwner(tasks, existing.candidateId, actor);
      const service = new TestReportService(reports, tasks, this.zentao, this.signing);
      const previous = await reports.findReport(reportId), task = await tasks.findCandidate(existing.candidateId);
      if (!previous || !task) throw new TestReportNotFoundError(reportId);
      await service.requireReportWorkflow(task);
      service.checkReviewRevision(previous, expectedRevision);
      if (previous.approvalState !== "returned" || await service.replacement(previous)) throw new TestReportValidationError("仅当前已打回报告可以修订");
      const issue = await service.reportBlock(previous);
      if (issue) throw new TestReportValidationError(issue);
      if ((await service.reportMembers(previous)).some(({ task: member, scope }) => scope.targetIds.some(id => member.targetProgress![id]!.releaseState !== "report-preparation"))) throw new TestReportValidationError("所选平台不在报告准备状态");
      const relatedRecords = (await Promise.all(reportScopes(previous).map(scope => reports.listTaskReportRecords(scope.candidateId)))).flat();
      const generatedAt = new Date(Math.max(Date.now(), ...relatedRecords.map(record => Date.parse(record.generatedAt) + 1))).toISOString();
      const model = structuredClone(previous.model); model.document.generatedAt = generatedAt;
      const report: TestReport = { ...structuredClone(previous),
        generatedAt, generatedBy: actor.displayName || actor.username || actor.id,
        model, fingerprint: fingerprint(model), approvalState: "draft", reviewRevision: 0, signatures: [], workflowHistory: [] };
      clearLegacyConfirmations(report);
      delete report.version; delete report.revisedFromId; delete report.supersedesReportIds;
      delete report.returnReview; delete report.application; delete report.actions; delete report.invalidReason; delete report.signingBlockedReason;
      delete report.latestReportId; delete report.signedAt; delete report.signedTargetIds; delete report.signedTaskSnapshotFingerprint;
      await reports.saveReport(report);
      return service.withSigningStatus(report, actor);
    });
  }

  async getVersions(reportId: string): Promise<ReportVersionEntry[]> {
    const report = await this.repository.findReport(reportId);
    if (!report) throw new TestReportNotFoundError(reportId);
    // The standalone report can show its own unsent correction audit so an
    // owner can verify deleted/restored defects. Workspace history remains
    // limited to signed snapshots.
    return this.listTaskVersions(report.candidateId, true);
  }

  async getTaskVersions(candidateId: string): Promise<ReportVersionEntry[]> {
    if (!await this.releaseRepository.findCandidate(candidateId)) throw new TestReportNotFoundError(candidateId);
    return this.listTaskVersions(candidateId);
  }

  private async listTaskVersions(candidateId: string, includeDraftCorrections = false): Promise<ReportVersionEntry[]> {
    const records = await this.repository.listTaskReportRecords(candidateId);
    const decorated = await Promise.all(records.map(record => "deletedAt" in record ? record : this.withSigningStatus(record)));
    const history = decorated.filter(record => "deletedAt" in record ? record.version !== undefined
      : record.approvalState === "signed" || (includeDraftCorrections && record.approvalState === "draft" && Boolean(record.contentHistory?.length)));
    return this.taskVersions(history);
  }

  private taskVersions(records: Array<TestReport | DeletedTestReport>, allRecords = records): ReportVersionEntry[] {
    const newest = new Map<string, string>();
    for (const record of allRecords) for (const target of scopeKeys(record)) if (!newest.has(target)) newest.set(target, record.id);
    return records.map(record => ({ id: record.id, version: record.version, generatedAt: record.generatedAt,
      ...("deletedAt" in record ? { platforms: [], signers: [], deletedAt: record.deletedAt, isCurrent: false } : {
        generatedBy: record.generatedBy, platforms: [...new Set(record.model.platformResults.map(platform => platform.platform))],
        application: record.application, workflowHistory: record.workflowHistory, revisedFromId: record.revisedFromId, invalidReason: record.invalidReason,
        corrections: record.contentHistory?.map(({ previousModel: _model, ...entry }) => entry),
        approvalState: record.approvalState, returnReview: record.returnReview,
        signingBlockedReason: record.signingBlockedReason, latestReportId: record.latestReportId, supersedesReportIds: record.supersedesReportIds,
        signers: (record.signatures ?? []).map(signature => signature.displayName),
        isCurrent: scopeKeys(record).length > 0 && scopeKeys(record).every(target => newest.get(target) === record.id) && !record.latestReportId && record.invalidReason !== "最新报告已删除，此报告仅供查阅",
      }),
    }));
  }

  async getWorkspace(candidateId: string, actor: TaskActor): Promise<ReportTaskWorkspace> {
    const task = await this.releaseRepository.findCandidate(candidateId);
    if (!task) throw new TestReportNotFoundError(candidateId);
    await this.requireReportWorkflow(task);
    const [projects, targets, records, personnel] = await Promise.all([
      this.releaseRepository.listProjects(), this.releaseRepository.listTargets(), this.repository.listTaskReportRecords(candidateId),
      this.releaseRepository.listPersonnel(),
    ]);
    const generationBlockedReason = task.archivedAt ? "任务已归档，仅供查阅" : reportOwnerBlockedReason(actor, task, personnel);
    const canGenerate = !generationBlockedReason;
    const project = projects.find(item => item.id === task.projectId);
    const recordsById = new Map(records.map(record => [record.id, record]));
    const reports = await Promise.all(this.taskVersions(records).map(async ({ id, version, generatedAt, platforms, approvalState, isCurrent, deletedAt }) => {
      const record = recordsById.get(id)!;
      const report = "deletedAt" in record ? undefined : await this.withSigningStatus(record);
      return { id, version, generatedAt, platforms, approvalState, isCurrent: report ? !await this.replacement(report) : isCurrent, deletedAt,
        signingBlockedReason: report?.signingBlockedReason, latestReportId: report?.latestReportId, supersedesReportIds: report?.supersedesReportIds,
        invalidReason: report?.invalidReason, corrections: report?.contentHistory?.length ?? 0,
        targetIds: report ? reportScopes(report).find(scope => scope.candidateId === candidateId)?.targetIds ?? [] : [], scopes: report ? reportScopes(report) : undefined, release: report?.model.release, blockedReason: !isCurrent ? "报告已替换，仅供查阅" : report?.signingBlockedReason };
    }));
    const taskTargets = (member: ReleaseCandidate) => orderedTargetIds(member.linkedTargets, targets).flatMap(id => {
      const target = targets.find(item => item.id === id), progress = member.targetProgress?.[id];
      if (!target) return [];
      const ownerIssue = taskOwnerIssue(member, personnel);
      const phase = member.archivedAt ? "已归档" : ownerIssue ?? (progress?.releaseState === "pending-signature" ? "待签发" : progress?.releaseState === "pending-release" ? "待发布" : progress?.releaseState === "launched" ? "已上线" : progress?.releaseState === "report-preparation" ? "报告准备" : "内测未完成");
      return [{ id, platform: target.platform, phase, version: member.submissions?.[id]?.version,
        ready: !member.archivedAt && !ownerIssue && progress?.currentProgress === "release-flow" && progress.releaseState === "report-preparation" }];
    });
    const candidates = [...new Map((await this.releaseRepository.listCandidates()).map(member => [member.id, member])).values()].filter(member => member.id !== candidateId && member.projectId === task.projectId && !member.archivedAt);
    const relatedTasks = await Promise.all(candidates.map(async member => {
      const saved = await this.repository.listTaskReportRecords(member.id);
      const current = await Promise.all(saved.flatMap(record => "deletedAt" in record ? [] : [record]).map(async record => ({ record, replaced: await this.replacement(record) })));
      return { candidateId: member.id, title: member.title, owner: member.owner, targets: taskTargets(member),
        reports: current.filter(item => !item.replaced && item.record.approvalState === "draft").map(({ record }) => ({ id: record.id,
          targetIds: reportScopes(record).find(scope => scope.candidateId === member.id)!.targetIds, corrections: record.contentHistory?.length ?? 0 })) };
    }));
    return { candidateId, title: task.title, owner: task.owner, projectName: project?.name ?? task.projectId, projectLogoDataUrl: project?.logoDataUrl, canGenerate, generationBlockedReason,
      targets: taskTargets(task), relatedTasks, reports };
  }

  private checkReviewRevision(report: TestReport, revision: number): void {
    if (!Number.isSafeInteger(revision) || revision < 0 || revision !== (report.reviewRevision ?? 0)) throw new TestReportValidationError("报告内容或状态已变化，请重新读取后确认");
  }

  /** New snapshots supersede only overlapping platform scopes; tombstones never resurrect old approval. */
  private async replacement(report: TestReport): Promise<{ id?: string } | undefined> {
    const signed = report.approvalState === "signed";
    for (const scope of reportScopes(report)) for (const targetId of scope.targetIds) {
      const latest = (await this.repository.listTaskReportRecords(scope.candidateId))
        .filter((record): record is TestReport => !("deletedAt" in record)
          && (signed ? isSignedReport(record) : record.approvalState !== undefined && ["draft", "returned", "pending-signature"].includes(record.approvalState))
          && reportContains(record, scope.candidateId, targetId))
        .sort((left, right) => right.generatedAt.localeCompare(left.generatedAt) || right.id.localeCompare(left.id))[0];
      if (!latest || latest.id !== report.id) return { id: latest?.id };
    }
  }

  private async withSigningStatus(report: TestReport, actor?: TaskActor): Promise<TestReport> {
    delete report.signingBlockedReason; delete report.latestReportId; delete report.invalidReason; delete report.actions;
    report.signatureStatus = reportSignatureStatus(report, this.signing);
    clearLegacyConfirmations(report);
    const candidate = await this.releaseRepository.findCandidate(report.candidateId);
    const replacement = await this.replacement(report);
    const reportWorkflow = candidate ? taskWorkflow(candidate, await this.releaseRepository.listProjects()).reports : false;
    if (!candidate) report.invalidReason = "原任务已删除，此报告仅供查阅";
    else if (!reportWorkflow) report.invalidReason = "项目所属业务不使用测试报告，此报告仅供查阅";
    else if (replacement) {
      report.latestReportId = replacement.id;
      report.invalidReason = replacement.id ? "报告范围内已有更新，请打开最新报告" : "最新报告已删除，此报告仅供查阅";
    } else report.invalidReason = await this.reportBlock(report, report.approvalState === "pending-signature");
    report.signingBlockedReason = report.invalidReason || await this.reportBlock(report, true);
    const owner = actor ? await isStoredTaskOwner(this.releaseRepository, report.candidateId, actor) : false;
    const administrator = Boolean(actor?.roles.some(role => role === "admin" || role === "super_admin"));
    const available = !report.invalidReason;
    report.actions = {
      edit: owner && available && report.approvalState === "draft",
      submit: owner && available && report.approvalState === "draft",
      withdraw: owner && reportWorkflow && !replacement && report.approvalState === "pending-signature" && Boolean(report.application),
      revise: owner && available && report.approvalState === "returned",
      sign: administrator && !report.signingBlockedReason,
      return: administrator && !report.signingBlockedReason,
    };
    return report;
  }

  async getReport(id: string, actor?: TaskActor): Promise<TestReport> {
    const report = await this.repository.findReport(id);
    if (!report) throw new TestReportNotFoundError(id);
    return this.withSigningStatus(report, actor);
  }

  async deleteReport(id: string, expectedVersion: unknown, actor: ReportSigner): Promise<void> {
    if (!actor.roles.includes("super_admin")) throw new TestReportForbiddenError();
    if (typeof expectedVersion !== "string" || !/^[a-f0-9]{64}$/.test(expectedVersion)) throw new TestReportValidationError("请提供当前报告版本后确认删除");
    const existing = await this.repository.findReport(id);
    if (!existing) throw new TestReportNotFoundError(id);
    await this.lockReport(existing, async (reports, tasks) => {
      const report = await reports.findReport(id);
      if (!report) throw new TestReportNotFoundError(id);
      if (reportDeletionVersion(report) !== expectedVersion) throw new TestReportConflictError();
      const deletedAt = now();
      if (report.approvalState === "signed" || report.approvalState === "pending-signature") {
        for (const scope of reportScopes(report)) {
          const task = await tasks.findCandidate(scope.candidateId);
          const profile = task ? taskWorkflow(task, await tasks.listProjects()) : undefined;
          let changed = false;
          for (const targetId of scope.targetIds) {
            if (!task?.linkedTargets.includes(targetId)) continue;
            const progress = task.targetProgress?.[targetId];
            if (progress?.currentProgress === "release-flow" && ["pending-release", "pending-signature"].includes(progress.releaseState ?? "") && progress.releaseReportId === report.id) {
              if (profile?.reports) progress.releaseState = "report-preparation";
              delete progress.releaseReportId; progress.updatedAt = deletedAt; changed = true;
            }
          }
          if (task && changed) { aggregatePlatformProgress(task, profile); task.updatedAt = deletedAt; await tasks.saveCandidate(task); }
        }
      }
      // Keep a content-free marker so a previous signed report can never become current again.
      await reports.deleteReport({ id, candidateId: report.candidateId, projectId: report.projectId,
        version: report.version, generatedAt: report.generatedAt, targetIds: report.targetIds, ...(report.scopes ? { scopes: normalizedScopes(reportScopes(report)) } : {}), deletedAt, deletedBy: actor.id });
    });
  }

  async getInbox(actor: ReportSigner & { permissions: readonly string[] }): Promise<ReportInbox> {
    const items: ReportInbox["items"] = [];
    const seen = new Set<string>();
    for (let page = 1; ; page++) {
      const batch = await this.repository.listReports({ query: "", projectId: "", approval: "all", versions: "latest", page, pageSize: 50 });
      for (const item of batch.items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        const saved = await this.repository.findReport(item.id);
        // A partial replacement or deleted task must never remain in the signing queue.
        if (!saved || saved.approvalState !== "pending-signature" || !await this.releaseRepository.findCandidate(saved.candidateId) || await this.replacement(saved)) continue;
        const report = await this.withSigningStatus(saved, actor);
        items.push({ id: report.id, candidateId: report.candidateId, candidateIds: reportScopes(report).map(scope => scope.candidateId), projectId: report.projectId,
          projectName: report.projectName, taskTitle: item.taskTitle, platforms: item.platforms,
          version: report.version, state: report.invalidReason ? "invalid" : report.approvalState ?? "draft",
          approvalState: report.approvalState, invalidReason: report.invalidReason,
          generatedAt: report.generatedAt, requestedAt: report.application?.requestedAt,
          requestedBy: report.application?.displayName, signedAt: report.signedAt,
          canSign: actor.permissions.includes("report:sign") && Boolean(report.actions?.sign) });
      }
      if (page * 50 >= batch.total) break;
    }
    items.sort((left, right) => {
      const pending = Number(right.state === "pending-signature") - Number(left.state === "pending-signature");
      return pending || (left.state === "pending-signature"
        ? (left.requestedAt ?? left.generatedAt).localeCompare(right.requestedAt ?? right.generatedAt)
        : right.generatedAt.localeCompare(left.generatedAt)) || left.id.localeCompare(right.id);
    });
    return { items };
  }

  async listReports(input: Partial<Record<keyof TestReportListQuery, unknown>> = {}): Promise<TestReportList> {
    const text = (value: unknown, max: number) => {
      if (value === undefined || value === null) return "";
      if (typeof value !== "string" || value.trim().length > max) throw new TestReportValidationError("报告筛选条件无效");
      return value.trim();
    };
    const integer = (value: unknown, fallback: number, max: number) => {
      if (value === undefined || value === null) return fallback;
      if ((typeof value !== "number" && typeof value !== "string") || !/^\d+$/.test(String(value))) throw new TestReportValidationError("报告页码无效");
      const number = Number(value);
      if (!Number.isSafeInteger(number) || number < 1 || number > max) throw new TestReportValidationError("报告页码超出范围");
      return number;
    };
    const approval = input.approval ?? "all", versions = input.versions ?? "latest";
    if (approval !== "all" && approval !== "draft" && approval !== "signed" && approval !== "pending-signature" && approval !== "returned") throw new TestReportValidationError("签发状态无效");
    if (versions !== "all" && versions !== "latest") throw new TestReportValidationError("报告版本范围无效");
    const query: TestReportListQuery = { query: text(input.query, 200), projectId: text(input.projectId, 128), approval, versions,
      page: integer(input.page, 1, 1_000_000), pageSize: integer(input.pageSize, 7, 50) };
    const decorate = async (item: TestReportList["items"][number]) => {
      const saved = await this.repository.findReport(item.id);
      if (!saved) return undefined;
      const report = await this.withSigningStatus(saved);
      return { ...item, invalidReason: report.invalidReason, signingBlockedReason: report.signingBlockedReason, latestReportId: report.latestReportId,
        supersedesReportIds: report.supersedesReportIds };
    };
    if (approval === "pending-signature") {
      // This is an actionable queue: expired applications cannot occupy its count or pages.
      const items: TestReportList["items"] = [];
      let batch = await this.repository.listReports({ ...query, page: 1, pageSize: 50 });
      const projects = batch.projects;
      for (let page = 1; ; page++) {
        for (const item of await Promise.all(batch.items.map(decorate))) if (item && !item.signingBlockedReason) items.push(item);
        if (page * 50 >= batch.total) break;
        batch = await this.repository.listReports({ ...query, page: page + 1, pageSize: 50 });
      }
      const page = Math.min(query.page, Math.max(1, Math.ceil(items.length / query.pageSize)));
      return { items: items.slice((page - 1) * query.pageSize, page * query.pageSize), total: items.length, page, pageSize: query.pageSize, projects };
    }
    const result = await this.repository.listReports(query);
    result.items = (await Promise.all(result.items.map(decorate))).filter(item => item !== undefined);
    return result;
  }

  private validateCompatibilityPlatforms(ruleSet: ReportRuleSet): void {
    if (ruleSet.compatibilityTargets.some(item => !TARGET_PLATFORM_IDS.includes(item.platform))) {
      throw new TestReportValidationError("兼容机型必须配置有效的所属平台");
    }
  }

  async getLatestReport(candidateId: string, targetId?: string): Promise<TestReport | undefined> {
    const candidate = await this.releaseRepository.findCandidate(candidateId);
    if (!candidate) throw new TestReportNotFoundError(candidateId);
    const report = await this.repository.findLatestReport(candidateId, targetId);
    return report ? this.withSigningStatus(report) : undefined;
  }
}
