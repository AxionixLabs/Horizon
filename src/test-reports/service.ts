import { createHash, randomUUID } from "node:crypto";
import type { ReleaseTestingRepository, ReleaseCandidate, SoftwareTarget, PlatformProgress } from "../release-testing/types.js";
import { orderedTargetIds, TARGET_PLATFORM_IDS } from "../release-testing/catalog.js";
import { aggregatePlatformProgress } from "../release-testing/workflow.js";
import { taskSnapshotFingerprint as taskFingerprint } from "../release-testing/task-approval.js";
import type { ZentaoBug } from "../reporting/zentao.js";
import type { ReportBug, ReportRuleSet, ReportPlatformResult, TestReport, TestReportModel, TestReportRepository, RegressionScopeRule, ReportSigner } from "./types.js";

export interface TestReportZentaoSource {
  baseUrl: string;
  bugs(productId: number): Promise<ZentaoBug[]>;
}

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

function signingBlock(report: TestReport, candidate: ReleaseCandidate): string | undefined {
  if (report.approvalState === "signed") return "任务已重新进入待签发，请重新生成报告";
  if (!report.taskSnapshotFingerprint) return "报告缺少任务校验信息，请重新生成后签发";
  if (report.taskSnapshotFingerprint !== taskFingerprint(candidate)) return "任务内容或平台已变化，请重新生成报告后签发";
  if (fingerprint(report.model) !== report.fingerprint) return "报告内容校验失败，请重新生成报告";
}

function sourceFingerprint(ruleSet: ReportRuleSet, candidate: ReleaseCandidate, bugs: ZentaoBug[], targets: SoftwareTarget[]): string {
  return createHash("sha256").update(stable({
    ruleSet,
    candidate,
    bugs,
    targets,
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
    return { targetId: target.id, platform: target.platform, name: targetLabel(target), progress: reportProgress(progress ?? candidate),
      status: progress?.currentProgress === "release-flow" ? "completed" : progress?.progressStatus ?? candidate.progressStatus };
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

  async generate(candidateId: string, ruleSetId?: string): Promise<TestReport> {
    return this.repository.withTaskLock(candidateId, this.releaseRepository, (reports, tasks) => new TestReportService(reports, tasks, this.zentao).generateLocked(candidateId, ruleSetId));
  }

  private async generateLocked(candidateId: string, ruleSetId?: string): Promise<TestReport> {
    const candidate = await this.releaseRepository.findCandidate(candidateId);
    if (!candidate) throw new TestReportNotFoundError(candidateId);
    aggregatePlatformProgress(candidate);
    if (candidate.currentProgress !== "release-flow" || candidate.releaseState !== "pending-signature") {
      throw new TestReportValidationError("所有平台完成内测后才能生成测试报告");
    }
    const platformProgresses = candidate.linkedTargets.map(id => candidate.targetProgress?.[id]).filter((value): value is PlatformProgress => Boolean(value));
    if (candidate.linkedTargets.length && (platformProgresses.length !== candidate.linkedTargets.length
      || platformProgresses.some(progress => progress.currentProgress !== "release-flow"))) {
      throw new TestReportValidationError("所有平台必须完成内测后才能生成测试报告");
    }
    const projects = await this.releaseRepository.listProjects();
    const project = projects.find(item => item.id === candidate.projectId);
    if (!project) throw new TestReportValidationError("测试任务所属项目不存在");
    const ruleSets = await this.repository.listRuleSets();
    const ruleSet = ruleSetId ? ruleSets.find(item => item.id === ruleSetId) : ruleSets.find(item => item.projectName === project.name && item.enabled);
    if (!ruleSet) throw new TestReportValidationError(`项目集 '${project.name}' 没有启用报告规则集`);
    if (!ruleSet.enabled) throw new TestReportValidationError("指定的报告规则未启用");
    if (ruleSet.projectName !== project.name) throw new TestReportValidationError("报告规则与任务所属项目不一致");
    const latest = await this.repository.findLatestReport(candidateId);
    if (latest?.signatures?.length && !signingBlock(latest, candidate)) return latest;
    this.validateCompatibilityPlatforms(ruleSet);
    if (!this.zentao) throw new TestReportSourceError("禅道报告数据源未配置");

    let bugs: ZentaoBug[];
    try { bugs = await this.zentao.bugs(ruleSet.zentaoProductId); }
    catch { throw new TestReportSourceError("禅道未解决 BUG 查询失败，报告未生成"); }
    const unresolved = bugs.filter(bug => ruleSet.unresolvedBugStatuses.includes(bug.status)).sort((left, right) => left.id - right.id);
    const targets = await this.releaseRepository.listTargets();
    const platforms = platformResults(candidate, targets);
    const selectedPlatforms = new Set(platforms.map(item => item.platform));
    const current = await this.releaseRepository.findCandidate(candidateId);
    if (!current) throw new TestReportNotFoundError(candidateId);
    aggregatePlatformProgress(current);
    if (taskFingerprint(current) !== taskFingerprint(candidate)) throw new TestReportValidationError("生成期间任务已变化，请重新生成报告");
    const inputFingerprint = sourceFingerprint(ruleSet, candidate, unresolved, targets);
    if (latest?.ruleSetId === ruleSet.id && latest.sourceFingerprint === inputFingerprint && !signingBlock(latest, candidate)) return latest;
    const warnings = [...ruleSet.riskWarnings];
    if (ruleSet.sourceDocumentCounts?.unresolvedBugs !== undefined && ruleSet.sourceDocumentCounts.unresolvedBugs !== unresolved.length) {
      warnings.push(`源文档记录未解决 BUG ${ruleSet.sourceDocumentCounts.unresolvedBugs} 条，当前禅道快照为 ${unresolved.length} 条，已按禅道快照生成。`);
    }
    const testPassed = true;
    warnings.push("AI 风险评估尚未接入，当前报告仅展示规则风险和禅道未解决 BUG。");
    const generatedAt = new Date(Math.max(Date.now(), latest ? Date.parse(latest.generatedAt) + 1 : 0)).toISOString();
    const model: TestReportModel = {
      document: { projectName: project.name, taskTitle: candidate.title, reportTitle: ruleSet.title, testType: ruleSet.testType,
        clientVersions: [...ruleSet.clientVersions], owner: candidate.owner, testSupports: [...candidate.testSupports], developers: [...candidate.developers],
        generatedAt, templateId: ruleSet.templateId, ruleSetId: ruleSet.id, ruleSetVersion: ruleSet.version },
      conclusion: { status: testPassed ? ruleSet.defaultConclusion : "pending",
        unresolvedBugCount: unresolved.length, reviewText: ruleSet.defaultReviewText,
        gateReasons: testPassed ? [] : ["任务及适配平台尚未全部测试通过"] },
      risks: warnings,
      versionContents: structuredClone(ruleSet.versionContents), regressionScope: scopeCopy(ruleSet.regressionScope),
      bugs: unresolved.map(bug => reportBug(bug, this.zentao!.baseUrl)),
      compatibilityTargets: structuredClone(ruleSet.compatibilityTargets.filter(item => item.enabled && selectedPlatforms.has(item.platform))),
      platformResults: platforms, dataQualityWarnings: [
        "版本内容、回归范围和兼容机型来自报告规则；任务需求文档、提测附件、测试计划和设置页兼容矩阵尚未纳入。",
        "遗留缺陷按禅道产品查询，尚未按本次任务或版本筛选。",
        "报告签发记录与内容指纹将作为本次报告的审计依据。",
        ...(ruleSet.sourceDocumentCounts?.defectTotal !== undefined
          ? [`源文档缺陷统计 ${ruleSet.sourceDocumentCounts.defectTotal} 条仅作为参考，报告以禅道未解决 BUG 清单为准。`] : []),
      ],
    };
    const report: TestReport = { id: randomUUID(), candidateId, projectId: project.id, projectName: project.name, ruleSetId: ruleSet.id,
      templateId: ruleSet.templateId, generatedAt, sourceFingerprint: inputFingerprint, taskSnapshotFingerprint: taskFingerprint(candidate), status: "ready", approvalState: "pending-signature", signatures: [], fingerprint: fingerprint(model), model };
    await this.repository.saveReport(report);
    return report;
  }

  async sign(reportId: string, actor: ReportSigner): Promise<TestReport> {
    const report = await this.repository.findReport(reportId);
    if (!report) throw new TestReportNotFoundError(reportId);
    return this.repository.withTaskLock(report.candidateId, this.releaseRepository, (reports, tasks) => new TestReportService(reports, tasks, this.zentao).signLocked(reportId, actor));
  }

  private async signLocked(reportId: string, actor: ReportSigner): Promise<TestReport> {
    const report = await this.repository.findReport(reportId);
    if (!report) throw new TestReportNotFoundError(reportId);
    const candidate = await this.releaseRepository.findCandidate(report.candidateId);
    if (!candidate) throw new TestReportNotFoundError(report.candidateId);
    aggregatePlatformProgress(candidate);
    if (candidate.currentProgress !== "release-flow" || candidate.releaseState !== "pending-signature") {
      throw new TestReportValidationError("当前任务不在待签发状态");
    }
    if ((await this.repository.findLatestReport(candidate.id))?.id !== reportId) throw new TestReportValidationError("这份报告已被更新，请打开最新报告签发");
    const blocked = signingBlock(report, candidate);
    if (blocked) throw new TestReportValidationError(blocked);
    const role: "admin" | "super_admin" | undefined = actor.roles.includes("super_admin") ? "super_admin" : actor.roles.includes("admin") ? "admin" : undefined;
    if (!role) throw new TestReportValidationError("只有管理员或超管可以签发测试报告");
    const signatures = [...(report.signatures ?? [])];
    if (signatures.some(signature => signature.userId === actor.id)) throw new TestReportValidationError("当前账号已经签发过这份报告");
    if (signatures.some(signature => signature.role === role)) throw new TestReportValidationError(`${role === "admin" ? "管理员" : "超管"}签名已存在`);
    signatures.push({ userId: actor.id, displayName: actor.displayName?.trim() || actor.username?.trim() || actor.id, role, signedAt: now() });
    report.signatures = signatures;
    report.approvalState = signatures.some(signature => signature.role === "admin") && signatures.some(signature => signature.role === "super_admin") ? "signed" : "pending-signature";
    if (report.approvalState === "signed") {
      report.signedAt = now();
      candidate.releaseState = "pending-release";
      candidate.progressStatus = "in-progress";
      candidate.updatedAt = now();
      if (candidate.targetProgress) {
        for (const targetId of candidate.linkedTargets) {
          const progress = candidate.targetProgress[targetId];
          if (!progress || progress.releaseState === "pending-release" || progress.releaseState === "launched") continue;
          progress.releaseState = "pending-release";
          progress.progressStatus = "in-progress";
          progress.updatedAt = candidate.updatedAt;
        }
      }
    }
    await this.repository.saveReport(report);
    if (report.approvalState === "signed") await this.releaseRepository.saveCandidate(candidate);
    return report;
  }

  async getReport(id: string): Promise<TestReport> {
    const report = await this.repository.findReport(id);
    if (!report) throw new TestReportNotFoundError(id);
    return report;
  }

  private validateCompatibilityPlatforms(ruleSet: ReportRuleSet): void {
    if (ruleSet.compatibilityTargets.some(item => !TARGET_PLATFORM_IDS.includes(item.platform))) {
      throw new TestReportValidationError("兼容机型必须配置有效的所属平台");
    }
  }

  async getLatestReport(candidateId: string): Promise<TestReport | undefined> {
    const candidate = await this.releaseRepository.findCandidate(candidateId);
    if (!candidate) throw new TestReportNotFoundError(candidateId);
    aggregatePlatformProgress(candidate);
    const report = await this.repository.findLatestReport(candidateId);
    if (report && candidate.currentProgress !== "release-flow") report.signingBlockedReason = "当前任务尚未完成全部平台测试，此报告为历史快照";
    else if (report && candidate.releaseState === "pending-signature") report.signingBlockedReason = signingBlock(report, candidate);
    return report;
  }
}
