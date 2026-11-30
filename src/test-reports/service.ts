import { taskWorkflow } from "../release-testing/workflow-profiles.js";
import { createHash, randomUUID } from "node:crypto";
import type { ReleaseTestingRepository, ReleaseCandidate, SoftwareTarget, PlatformProgress } from "../release-testing/types.js";
import { orderedTargetIds, TARGET_PLATFORM_IDS } from "../release-testing/catalog.js";
import { isStoredTaskOwner, reportOwnerBlockedReason, requireReportOwner, type TaskActor } from "../release-testing/task-permissions.js";
import type { DeletedTestReport, ReportTaskWorkspace, ReportRequirementAttachment, ReportInbox } from "./types.js";
import { aggregatePlatformProgress } from "../release-testing/workflow.js";
import { scopedTaskFingerprint as taskFingerprint, scopedTaskFacts } from "../release-testing/task-approval.js";
import { taskReportSources } from "./task-sources.js";
import { reportDeletionVersion } from "./report-list.js";
import { editableReportContent, parseReportContent, reportSourceBugs } from "./content.js";
import type { ZentaoBug } from "../reporting/zentao.js";
import type { ReportBug, ReportRuleSet, ReportPlatformResult, TestReport, TestReportList, TestReportListQuery, TestReportModel, TestReportRepository, RegressionScopeRule, ReportSigner, ReportVersionEntry, ReportWorkflowEvent } from "./types.js";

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

function unique(values: string[]): string[] { return [...new Set(values.map(value => value.trim()).filter(Boolean))]; }

function stable(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(item => stable(item)).join(",")}]`;
  return `{${Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right))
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

  async generate(candidateId: string, ruleSetId?: string, targetIds?: string[], actor?: ReportGenerator): Promise<TestReport> {
    return this.repository.withTaskLock(candidateId, this.releaseRepository, async (reports, tasks) => {
      await requireReportOwner(tasks, candidateId, actor);
      return new TestReportService(reports, tasks, this.zentao).generateLocked(candidateId, ruleSetId, targetIds, actor);
    });
  }

  private async generateLocked(candidateId: string, ruleSetId?: string, requestedTargets?: string[], actor?: ReportGenerator): Promise<TestReport> {
    const candidate = await this.releaseRepository.findCandidate(candidateId);
    if (!candidate) throw new TestReportNotFoundError(candidateId);
    await this.requireReportWorkflow(candidate);
    const targetIds = requestedTargets ?? candidate.linkedTargets;
    if (!Array.isArray(targetIds) || !targetIds.length || targetIds.some(id => typeof id !== "string" || !candidate.linkedTargets.includes(id)) || new Set(targetIds).size !== targetIds.length) {
      throw new TestReportValidationError("请选择任务内的报告平台，平台不能为空或重复");
    }
    const scopeIds = [...targetIds].sort();
    if (scopeIds.some(id => candidate.targetProgress?.[id]?.currentProgress !== "release-flow" || candidate.targetProgress[id]!.releaseState !== "report-preparation")) {
      throw new TestReportValidationError("所选平台须处于报告准备；已申请签发的平台请先撤回申请");
    }
    const projects = await this.releaseRepository.listProjects();
    const project = projects.find(item => item.id === candidate.projectId);
    if (!project) throw new TestReportValidationError("测试任务所属项目不存在");
    const ruleSets = await this.repository.listRuleSets();
    const ruleSet = ruleSetId ? ruleSets.find(item => item.id === ruleSetId) : ruleSets.find(item => item.projectName === project.name && item.enabled);
    if (!ruleSet) throw new TestReportValidationError(`项目集 '${project.name}' 没有启用报告规则集`);
    if (!ruleSet.enabled) throw new TestReportValidationError("指定的报告规则未启用");
    if (ruleSet.projectName !== project.name) throw new TestReportValidationError("报告规则与任务所属项目不一致");
    const latest = await this.repository.findLatestReport(candidateId, scopeIds[0]);
    if (!this.zentao) throw new TestReportSourceError("禅道报告数据源未配置");

    let bugs: ZentaoBug[];
    try { bugs = await this.zentao.bugs(ruleSet.zentaoProductId); }
    catch { throw new TestReportSourceError("禅道未解决 BUG 查询失败，报告未生成"); }
    const unresolved = bugs.filter(bug => ruleSet.unresolvedBugStatuses.includes(bug.status)).sort((left, right) => left.id - right.id);
    const targets = (await this.releaseRepository.listTargets()).filter(target => scopeIds.includes(target.id));
    const platforms = platformResults({ ...candidate, linkedTargets: scopeIds }, targets);
    const sources = taskReportSources(candidate, platforms, await this.releaseRepository.listCompatibilityMatrix());
    const scope = project.regressionScope ?? "";
    const requirementAttachments = (await this.releaseRepository.listAttachments(candidateId))
      .filter(attachment => attachment.category === "requirement")
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
      .map(({ id, fileName, size }) => ({ id, fileName, size }));
    const current = await this.releaseRepository.findCandidate(candidateId);
    if (!current) throw new TestReportNotFoundError(candidateId);
    aggregatePlatformProgress(current);
    if (taskFingerprint(current, scopeIds) !== taskFingerprint(candidate, scopeIds)) throw new TestReportValidationError("生成期间任务已变化，请重新生成报告");
    const inputFingerprint = sourceFingerprint(ruleSet, candidate, unresolved, targets, scope, sources, requirementAttachments);
    if (latest?.approvalState === "draft" && latest.ruleSetId === ruleSet.id && latest.sourceFingerprint === inputFingerprint && !contentBlock(latest, candidate) && !(await this.replacement(latest))) return this.withSigningStatus(latest, actor);
    const summary = candidate.requirement?.summary?.trim() ?? "";
    const sourceUrl = candidate.requirement?.sourceUrl?.trim();
    const requirements = [summary, sourceUrl && !summary.includes(sourceUrl) ? sourceUrl : ""].filter(Boolean).join("\n");
    const latestTime = await this.repository.latestReportTime(candidateId);
    const generatedAt = new Date(Math.max(Date.now(), latestTime ? Date.parse(latestTime) + 1 : 0)).toISOString();
    const model: TestReportModel = {
      document: { projectName: project.name, taskTitle: candidate.title, reportTitle: `${project.name} 测试报告`, testType: candidate.taskType,
        clientVersions: sources.clientVersions, owner: candidate.owner, testSupports: [...candidate.testSupports], developers: [...candidate.developers],
        generatedAt, templateId: ruleSet.templateId, ruleSetId: ruleSet.id, ruleSetVersion: ruleSet.version },
      conclusion: { status: "pending", unresolvedBugCount: unresolved.length,
        reviewText: "本报告覆盖的平台已完成内测。测试结果、遗留缺陷及兼容范围详见正文。", gateReasons: [] },
      risks: ["AI 风险评估尚未接入，请结合本次禅道未解决 BUG 清单人工复核风险。"],
      versionContents: requirements ? [{ title: requirements, source: "requirements" }] : [], requirementAttachments, regressionScopeText: scope,
      bugs: unresolved.map(bug => reportBug(bug, this.zentao!.baseUrl)),
      compatibilitySystems: sources.systems,
      platformResults: platforms, dataQualityWarnings: [
        ...sources.warnings,
        ...(!requirements && !requirementAttachments.length ? ["需求说明尚未填写，也未上传需求附件。"] : []),
        ...(scope.trim() ? ["通用回归范围来自项目配置，内容在生成时冻结。"] : []),
        "遗留缺陷按禅道产品查询，尚未按本次任务或版本筛选。",
        "报告签发记录与内容指纹将作为本次报告的审计依据。",
      ],
    };
    const records = await this.repository.listTaskReportRecords(candidateId);
    const predecessors = await Promise.all(scopeIds.map(targetId => this.repository.findLatestReport(candidateId, targetId)));
    const report: TestReport = { id: randomUUID(), version: records.length + 1,
      generatedBy: actor?.displayName?.trim() || actor?.username?.trim() || actor?.id || "系统",
      supersedesReportIds: [...new Set(predecessors.flatMap(value => value ? [value.id] : []))],
      candidateId, projectId: project.id, projectName: project.name, ruleSetId: ruleSet.id,
      templateId: ruleSet.templateId, generatedAt, sourceFingerprint: inputFingerprint, targetIds: scopeIds, taskSnapshotFingerprint: taskFingerprint(candidate, scopeIds), status: "ready", approvalState: "draft", signatures: [], reviewRevision: 0, workflowHistory: [], fingerprint: fingerprint(model), model };
    await this.repository.saveReport(report);
    return this.withSigningStatus(report, actor);
  }

  async sign(reportId: string, actor: ReportSigner, expectedReviewRevision = 0): Promise<TestReport> {
    const report = await this.repository.findReport(reportId);
    if (!report) throw new TestReportNotFoundError(reportId);
    return this.repository.withTaskLock(report.candidateId, this.releaseRepository, (reports, tasks) => new TestReportService(reports, tasks, this.zentao).signLocked(reportId, actor, expectedReviewRevision));
  }

  private async signLocked(reportId: string, actor: ReportSigner, expectedReviewRevision: number): Promise<TestReport> {
    const report = await this.repository.findReport(reportId);
    if (!report) throw new TestReportNotFoundError(reportId);
    const candidate = await this.releaseRepository.findCandidate(report.candidateId);
    if (!candidate) throw new TestReportNotFoundError(report.candidateId);
    await this.requireReportWorkflow(candidate);
    if (await this.replacement(report)) throw new TestReportValidationError("这份报告覆盖的平台已有新报告，请打开最新报告签发");
    const blocked = signingBlock(report, candidate);
    if (blocked) throw new TestReportValidationError(blocked);
    this.checkReviewRevision(report, expectedReviewRevision);
    const role: "admin" | "super_admin" | undefined = actor.roles.includes("super_admin") ? "super_admin" : actor.roles.includes("admin") ? "admin" : undefined;
    if (!role) throw new TestReportValidationError("只有管理员或超管可以签发测试报告");
    const signatures = [...(report.signatures ?? [])];
    if (signatures.some(signature => signature.userId === actor.id)) throw new TestReportValidationError("当前账号已经签发过这份报告");
    signatures.push({ userId: actor.id, displayName: actor.displayName?.trim() || actor.username?.trim() || actor.id, role, signedAt: now(), reviewRevision: report.reviewRevision ?? 0 });
    report.signatures = signatures;
    report.approvalState = "signed";
    report.signedAt = signatures.at(-1)!.signedAt;
    this.recordWorkflow(report, "signed", actor, report.signedAt);
    candidate.updatedAt = report.signedAt;
    report.signedTargetIds = [...report.targetIds];
    for (const targetId of report.targetIds) {
      const progress = candidate.targetProgress![targetId]!;
      progress.releaseState = "pending-release";
      progress.releaseReportId = report.id;
      progress.progressStatus = "in-progress";
      progress.updatedAt = candidate.updatedAt;
    }
    aggregatePlatformProgress(candidate);
    report.signedTaskSnapshotFingerprint = taskFingerprint(candidate, report.targetIds);
    await this.repository.saveReport(report);
    await this.releaseRepository.saveCandidate(candidate);
    return this.withSigningStatus(report, actor);
  }

  async updateContent(reportId: string, input: unknown, actor: ReportSigner & TaskActor): Promise<TestReport> {
    const content = parseReportContent(input);
    const existing = await this.repository.findReport(reportId);
    if (!existing) throw new TestReportNotFoundError(reportId);
    return this.repository.withTaskLock(existing.candidateId, this.releaseRepository, async (reports, tasks) => {
      await requireReportOwner(tasks, existing.candidateId, actor);
      const service = new TestReportService(reports, tasks, this.zentao);
      const report = await reports.findReport(reportId), task = await tasks.findCandidate(existing.candidateId);
      if (!report || !task) throw new TestReportNotFoundError(reportId);
      await service.requireReportWorkflow(task);
      if (await service.replacement(report)) throw new TestReportValidationError("这份报告已有新版，请打开最新报告修正");
      if (report.approvalState !== "draft") throw new TestReportValidationError("仅草稿报告可编辑，请先撤回申请或创建修订版");
      const blocked = contentBlock(report, task);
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
    return this.repository.withTaskLock(existing.candidateId, this.releaseRepository, async (reports, tasks) => {
      const service = new TestReportService(reports, tasks, this.zentao);
      const report = await reports.findReport(reportId);
      if (!report) throw new TestReportNotFoundError(reportId);
      const task = await tasks.findCandidate(report.candidateId);
      if (!task) throw new TestReportNotFoundError(report.candidateId);
      await service.requireReportWorkflow(task);
      if (await service.replacement(report)) throw new TestReportValidationError("这份报告已被更新，请打开最新报告");
      const blocked = signingBlock(report, task);
      if (blocked) throw new TestReportValidationError(blocked);
      service.checkReviewRevision(report, expectedRevision);
      report.approvalState = "returned";
      report.reviewRevision = (report.reviewRevision ?? 0) + 1;
      report.returnReview = { reason: reason.trim(), userId: actor.id, displayName: actor.displayName?.trim() || actor.username?.trim() || actor.id,
        returnedAt: now(), revision: report.reviewRevision };
      service.recordWorkflow(report, "returned", actor, report.returnReview.returnedAt, reason.trim());
      service.releaseApplication(task, report, report.returnReview.returnedAt);
      report.taskSnapshotFingerprint = taskFingerprint(task, report.targetIds);
      await tasks.saveCandidate(task);
      await reports.saveReport(report);
      return service.withSigningStatus(report, actor);
    });
  }

  private recordWorkflow(report: TestReport, action: ReportWorkflowEvent["action"], actor: ReportSigner, at = now(), reason?: string): void {
    report.workflowHistory = [...(report.workflowHistory ?? []), { action, userId: actor.id,
      displayName: actor.displayName?.trim() || actor.username || actor.id, at, revision: report.reviewRevision ?? 0,
      applicationId: report.application!.id, ...(reason ? { reason } : {}) }];
  }

  private releaseApplication(task: ReleaseCandidate, report: TestReport, at: string): void {
    for (const id of report.targetIds) {
      const progress = task.targetProgress?.[id];
      if (progress?.releaseState !== "pending-signature" || progress.releaseReportId !== report.id) continue;
      progress.releaseState = "report-preparation"; delete progress.releaseReportId; progress.updatedAt = at;
    }
    aggregatePlatformProgress(task); task.updatedAt = at;
  }

  async changeApplication(reportId: string, action: "submit" | "withdraw", expectedRevision: number, actor: ReportSigner & TaskActor): Promise<TestReport> {
    const existing = await this.repository.findReport(reportId);
    if (!existing) throw new TestReportNotFoundError(reportId);
    return this.repository.withTaskLock(existing.candidateId, this.releaseRepository, async (reports, tasks) => {
      await requireReportOwner(tasks, existing.candidateId, actor);
      const service = new TestReportService(reports, tasks, this.zentao);
      const report = await reports.findReport(reportId), task = await tasks.findCandidate(existing.candidateId);
      if (!report || !task) throw new TestReportNotFoundError(reportId);
      await service.requireReportWorkflow(task);
      service.checkReviewRevision(report, expectedRevision);
      if (await service.replacement(report)) throw new TestReportValidationError("请打开当前报告版本操作");
      const issue = contentBlock(report, task), at = now();
      if (action === "submit") {
        if (report.approvalState !== "draft") throw new TestReportValidationError("仅草稿报告可以申请签发");
        if (issue) throw new TestReportValidationError(issue);
        if (report.targetIds.some(id => task.targetProgress![id]!.releaseState !== "report-preparation")) throw new TestReportValidationError("报告覆盖的平台已有签发申请或已发布");
        report.reviewRevision = expectedRevision + 1;
        report.application = { id: randomUUID(), userId: actor.id, displayName: actor.displayName?.trim() || actor.username || actor.id,
          requestedAt: at, revision: report.reviewRevision, fingerprint: report.fingerprint, targetIds: [...report.targetIds] };
        report.approvalState = "pending-signature";
        for (const id of report.targetIds) {
          const progress = task.targetProgress![id]!;
          progress.releaseState = "pending-signature"; progress.releaseReportId = report.id; progress.updatedAt = at;
        }
        aggregatePlatformProgress(task); task.updatedAt = at;
        service.recordWorkflow(report, "submitted", actor, at);
      } else {
        if (report.approvalState !== "pending-signature" || !report.application) throw new TestReportValidationError("申请已被处理，不能撤回");
        report.reviewRevision = expectedRevision + 1;
        service.recordWorkflow(report, "withdrawn", actor, at);
        service.releaseApplication(task, report, at);
        report.approvalState = "draft"; delete report.application;
      }
      // Withdrawing an expired application must not make an outdated document valid again.
      if (!issue) report.taskSnapshotFingerprint = taskFingerprint(task, report.targetIds);
      await tasks.saveCandidate(task); await reports.saveReport(report);
      return service.withSigningStatus(report, actor);
    });
  }

  async revise(reportId: string, expectedRevision: number, actor: ReportSigner & TaskActor): Promise<TestReport> {
    const existing = await this.repository.findReport(reportId);
    if (!existing) throw new TestReportNotFoundError(reportId);
    return this.repository.withTaskLock(existing.candidateId, this.releaseRepository, async (reports, tasks) => {
      await requireReportOwner(tasks, existing.candidateId, actor);
      const service = new TestReportService(reports, tasks, this.zentao);
      const previous = await reports.findReport(reportId), task = await tasks.findCandidate(existing.candidateId);
      if (!previous || !task) throw new TestReportNotFoundError(reportId);
      await service.requireReportWorkflow(task);
      service.checkReviewRevision(previous, expectedRevision);
      if (previous.approvalState !== "returned" || await service.replacement(previous)) throw new TestReportValidationError("仅当前已打回报告可以创建修订版");
      const issue = contentBlock(previous, task);
      if (issue) throw new TestReportValidationError(issue);
      if (previous.targetIds.some(id => task.targetProgress![id]!.releaseState !== "report-preparation")) throw new TestReportValidationError("所选平台不在报告准备状态");
      const generatedAt = new Date(Math.max(Date.now(), Date.parse((await reports.latestReportTime(task.id))!) + 1)).toISOString();
      const model = structuredClone(previous.model); model.document.generatedAt = generatedAt;
      const report: TestReport = { ...structuredClone(previous), id: randomUUID(), version: (await reports.listTaskReportRecords(task.id)).length + 1,
        generatedAt, generatedBy: actor.displayName || actor.username || actor.id, revisedFromId: previous.id, supersedesReportIds: [previous.id],
        model, fingerprint: fingerprint(model), approvalState: "draft", reviewRevision: 0, signatures: [], workflowHistory: [] };
      delete report.returnReview; delete report.application; delete report.actions; delete report.invalidReason; delete report.signingBlockedReason;
      delete report.latestReportId; delete report.signedAt; delete report.signedTargetIds; delete report.signedTaskSnapshotFingerprint;
      await reports.saveReport(report);
      return service.withSigningStatus(report, actor);
    });
  }

  async getVersions(reportId: string): Promise<ReportVersionEntry[]> {
    const report = await this.repository.findReport(reportId);
    if (!report) throw new TestReportNotFoundError(reportId);
    return this.listTaskVersions(report.candidateId);
  }

  async getTaskVersions(candidateId: string): Promise<ReportVersionEntry[]> {
    if (!await this.releaseRepository.findCandidate(candidateId)) throw new TestReportNotFoundError(candidateId);
    return this.listTaskVersions(candidateId);
  }

  private async listTaskVersions(candidateId: string): Promise<ReportVersionEntry[]> {
    const records = await this.repository.listTaskReportRecords(candidateId);
    return this.taskVersions(await Promise.all(records.map(record => "deletedAt" in record ? record : this.withSigningStatus(record))));
  }

  private taskVersions(records: Array<TestReport | DeletedTestReport>): ReportVersionEntry[] {
    const newest = new Map<string, string>();
    for (const record of records) for (const target of record.targetIds) if (!newest.has(target)) newest.set(target, record.id);
    return records.map(record => ({ id: record.id, version: record.version, generatedAt: record.generatedAt,
      ...("deletedAt" in record ? { platforms: [], signers: [], deletedAt: record.deletedAt, isCurrent: false } : {
        generatedBy: record.generatedBy, platforms: record.model.platformResults.map(platform => platform.platform),
        application: record.application, workflowHistory: record.workflowHistory, revisedFromId: record.revisedFromId, invalidReason: record.invalidReason,
        corrections: record.contentHistory?.map(({ previousModel: _model, ...entry }) => entry),
        approvalState: record.approvalState, returnReview: record.returnReview,
        signingBlockedReason: record.signingBlockedReason, latestReportId: record.latestReportId, supersedesReportIds: record.supersedesReportIds,
        signers: (record.signatures ?? []).map(signature => signature.displayName),
        isCurrent: record.targetIds.length > 0 && record.targetIds.every(target => newest.get(target) === record.id),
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
    const generationBlockedReason = reportOwnerBlockedReason(actor, task, personnel);
    const canGenerate = !generationBlockedReason;
    const project = projects.find(item => item.id === task.projectId);
    const recordsById = new Map(records.map(record => [record.id, record]));
    const reports = await Promise.all(this.taskVersions(records).map(async ({ id, version, generatedAt, platforms, approvalState, isCurrent, deletedAt }) => {
      const record = recordsById.get(id)!;
      const report = "deletedAt" in record ? undefined : await this.withSigningStatus(record);
      return { id, version, generatedAt, platforms, approvalState, isCurrent, deletedAt,
        signingBlockedReason: report?.signingBlockedReason, latestReportId: report?.latestReportId, supersedesReportIds: report?.supersedesReportIds,
        invalidReason: report?.invalidReason, corrections: report?.contentHistory?.length ?? 0,
        targetIds: report?.targetIds ?? [], blockedReason: !isCurrent ? "报告已替换，仅供查阅" : report?.signingBlockedReason };
    }));
    return { candidateId, title: task.title, projectName: project?.name ?? task.projectId, projectLogoDataUrl: project?.logoDataUrl, canGenerate, generationBlockedReason,
      targets: orderedTargetIds(task.linkedTargets, targets).flatMap(id => {
        const target = targets.find(item => item.id === id);
        return target ? [{ id, platform: target.platform, phase: task.targetProgress?.[id]?.releaseState === "pending-signature" ? "待签发" : task.targetProgress?.[id]?.releaseState === "pending-release" ? "待发布" : task.targetProgress?.[id]?.releaseState === "launched" ? "已上线" : task.targetProgress?.[id]?.releaseState === "report-preparation" ? "报告准备" : "内测未完成", ready: task.targetProgress?.[id]?.currentProgress === "release-flow" && task.targetProgress[id]!.releaseState === "report-preparation" }] : [];
      }), reports };
  }

  private checkReviewRevision(report: TestReport, revision: number): void {
    if (!Number.isSafeInteger(revision) || revision < 0 || revision !== (report.reviewRevision ?? 0)) throw new TestReportValidationError("报告内容或状态已变化，请重新读取后确认");
  }

  /** New snapshots supersede only overlapping platform scopes; tombstones never resurrect old approval. */
  private async replacement(report: TestReport): Promise<{ id?: string } | undefined> {
    for (const targetId of report.targetIds) {
      const latest = await this.repository.findLatestReport(report.candidateId, targetId);
      if (!latest || latest.id !== report.id) return { id: latest?.id };
    }
  }

  private async withSigningStatus(report: TestReport, actor?: TaskActor): Promise<TestReport> {
    delete report.signingBlockedReason; delete report.latestReportId; delete report.invalidReason; delete report.actions;
    const candidate = await this.releaseRepository.findCandidate(report.candidateId);
    const replacement = await this.replacement(report);
    const reportWorkflow = candidate ? taskWorkflow(candidate, await this.releaseRepository.listProjects()).reports : false;
    if (!candidate) report.invalidReason = "原任务已删除，此报告仅供查阅";
    else if (!reportWorkflow) report.invalidReason = "项目所属业务不使用测试报告，此报告仅供查阅";
    else if (replacement) {
      report.latestReportId = replacement.id;
      report.invalidReason = replacement.id ? "报告范围内已有更新，请打开最新报告" : "最新报告已删除，此报告仅供查阅";
    } else report.invalidReason = report.approvalState === "pending-signature" ? signingBlock(report, candidate) : contentBlock(report, candidate);
    report.signingBlockedReason = report.invalidReason || (candidate ? signingBlock(report, candidate) : "原任务已删除");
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
    await this.repository.withTaskLock(existing.candidateId, this.releaseRepository, async (reports, tasks) => {
      const report = await reports.findReport(id);
      if (!report) throw new TestReportNotFoundError(id);
      if (reportDeletionVersion(report) !== expectedVersion) throw new TestReportConflictError();
      const deletedAt = now();
      if (report.approvalState === "signed" || report.approvalState === "pending-signature") {
        const task = await tasks.findCandidate(report.candidateId);
        const profile = task ? taskWorkflow(task, await tasks.listProjects()) : undefined;
        let changed = false;
        for (const targetId of report.targetIds) {
          if (!task?.linkedTargets.includes(targetId)) continue;
          const progress = task.targetProgress?.[targetId];
          if (progress?.currentProgress === "release-flow" && ["pending-release", "pending-signature"].includes(progress.releaseState ?? "") && progress.releaseReportId === report.id) {
            if (profile?.reports) progress.releaseState = "report-preparation";
            delete progress.releaseReportId;
            progress.updatedAt = deletedAt;
            changed = true;
          }
        }
        if (task && changed) { aggregatePlatformProgress(task, profile); task.updatedAt = deletedAt; await tasks.saveCandidate(task); }
      }
      // Keep a content-free marker so a previous signed report can never become current again.
      await reports.deleteReport({ id, candidateId: report.candidateId, projectId: report.projectId,
        version: report.version, generatedAt: report.generatedAt, targetIds: report.targetIds, deletedAt, deletedBy: actor.id });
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
        if (!saved || !await this.releaseRepository.findCandidate(saved.candidateId) || await this.replacement(saved)) continue;
        const report = await this.withSigningStatus(saved, actor);
        items.push({ id: report.id, candidateId: report.candidateId, projectId: report.projectId,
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
