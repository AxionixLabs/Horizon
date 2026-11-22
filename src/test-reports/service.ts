import { createHash, randomUUID } from "node:crypto";
import type { ReleaseTestingRepository, ReleaseCandidate, SoftwareTarget } from "../release-testing/types.js";
import { WORKFLOW_PROGRESS_LABELS } from "../release-testing/types.js";
import { TARGET_PLATFORM_IDS } from "../release-testing/catalog.js";
import type { ZentaoBug } from "../reporting/zentao.js";
import type { ReportBug, ReportRuleSet, ReportPlatformResult, TestReport, TestReportModel, TestReportRepository, RegressionScopeRule } from "./types.js";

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

function platformResults(candidate: ReleaseCandidate, targets: SoftwareTarget[]): ReportPlatformResult[] {
  return candidate.linkedTargets.map(id => {
    const target = targets.find(item => item.id === id);
    if (!target) throw new TestReportValidationError("任务适配平台不存在，请先检查平台配置");
    const progress = candidate.targetProgress?.[id];
    return { targetId: target.id, platform: target.platform, name: targetLabel(target), progress: progress?.currentProgress ?? candidate.currentProgress,
      status: progress?.progressStatus ?? candidate.progressStatus };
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
    const candidate = await this.releaseRepository.findCandidate(candidateId);
    if (!candidate) throw new TestReportNotFoundError(candidateId);
    const projects = await this.releaseRepository.listProjects();
    const project = projects.find(item => item.id === candidate.projectId);
    if (!project) throw new TestReportValidationError("测试任务所属项目不存在");
    const ruleSets = await this.repository.listRuleSets();
    const ruleSet = ruleSetId ? ruleSets.find(item => item.id === ruleSetId) : ruleSets.find(item => item.projectName === project.name && item.enabled);
    if (!ruleSet) throw new TestReportValidationError(`项目集 '${project.name}' 没有启用报告规则集`);
    this.validateCompatibilityPlatforms(ruleSet);
    if (!this.zentao) throw new TestReportSourceError("禅道报告数据源未配置");

    let bugs: ZentaoBug[];
    try { bugs = await this.zentao.bugs(ruleSet.zentaoProductId); }
    catch { throw new TestReportSourceError("禅道未解决 BUG 查询失败，报告未生成"); }
    const unresolved = bugs.filter(bug => ruleSet.unresolvedBugStatuses.includes(bug.status)).sort((left, right) => left.id - right.id);
    const targets = await this.releaseRepository.listTargets();
    const platforms = platformResults(candidate, targets);
    const selectedPlatforms = new Set(platforms.map(item => item.platform));
    const inputFingerprint = sourceFingerprint(ruleSet, candidate, unresolved, targets);
    const existing = await this.repository.findReportBySource(candidate.id, ruleSet.id, inputFingerprint);
    if (existing) return existing;
    const warnings = [...ruleSet.riskWarnings];
    if (ruleSet.sourceDocumentCounts?.unresolvedBugs !== undefined && ruleSet.sourceDocumentCounts.unresolvedBugs !== unresolved.length) {
      warnings.push(`源文档记录未解决 BUG ${ruleSet.sourceDocumentCounts.unresolvedBugs} 条，当前禅道快照为 ${unresolved.length} 条，已按禅道快照生成。`);
    }
    const testPassed = ["test-passed", "launched"].includes(candidate.currentProgress)
      && candidate.linkedTargets.every(id => {
        const progress = candidate.targetProgress?.[id] ?? candidate;
        return ["test-passed", "launched"].includes(progress.currentProgress) && progress.progressStatus !== "blocked";
      });
    if (!testPassed) {
      warnings.push(`当前任务处于${WORKFLOW_PROGRESS_LABELS[candidate.currentProgress]}阶段，尚未全部测试通过。`);
    }
    warnings.push("AI 风险评估尚未接入，当前报告仅展示规则风险和禅道未解决 BUG。");
    const generatedAt = now();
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
        "报告指纹为内容摘要，尚未提供签名或真伪验证。",
        ...(ruleSet.sourceDocumentCounts?.defectTotal !== undefined
          ? [`源文档缺陷统计 ${ruleSet.sourceDocumentCounts.defectTotal} 条仅作为参考，报告以禅道未解决 BUG 清单为准。`] : []),
      ],
    };
    const report: TestReport = { id: randomUUID(), candidateId, projectId: project.id, projectName: project.name, ruleSetId: ruleSet.id,
      templateId: ruleSet.templateId, generatedAt, sourceFingerprint: inputFingerprint, status: "ready", fingerprint: fingerprint(model), model };
    await this.repository.saveReport(report);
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
    if (!await this.releaseRepository.findCandidate(candidateId)) throw new TestReportNotFoundError(candidateId);
    return this.repository.findLatestReport(candidateId);
  }
}
