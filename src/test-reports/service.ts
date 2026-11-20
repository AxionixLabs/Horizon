import { createHash, randomUUID } from "node:crypto";
import type { ReleaseTestingRepository, ReleaseCandidate, SoftwareTarget } from "../release-testing/types.js";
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
    const progress = candidate.targetProgress?.[id];
    return { name: target ? targetLabel(target) : id, progress: progress?.currentProgress ?? candidate.currentProgress,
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
    if (!this.zentao) throw new TestReportSourceError("禅道报告数据源未配置");

    let bugs: ZentaoBug[];
    try { bugs = await this.zentao.bugs(ruleSet.zentaoProductId); }
    catch { throw new TestReportSourceError("禅道未解决 BUG 查询失败，报告未生成"); }
    const unresolved = bugs.filter(bug => ruleSet.unresolvedBugStatuses.includes(bug.status)).sort((left, right) => left.id - right.id);
    const targets = await this.releaseRepository.listTargets();
    const inputFingerprint = sourceFingerprint(ruleSet, candidate, unresolved, targets);
    const existing = await this.repository.findReportBySource(candidate.id, ruleSet.id, inputFingerprint);
    if (existing) return existing;
    const warnings = [...ruleSet.riskWarnings];
    if (ruleSet.sourceDocumentCounts?.unresolvedBugs !== undefined && ruleSet.sourceDocumentCounts.unresolvedBugs !== unresolved.length) {
      warnings.push(`源文档记录未解决 BUG ${ruleSet.sourceDocumentCounts.unresolvedBugs} 条，当前禅道快照为 ${unresolved.length} 条，已按禅道快照生成。`);
    }
    if (candidate.currentProgress !== "release-ready" && candidate.currentProgress !== "launched") {
      warnings.push(`当前任务处于${candidate.currentProgress}阶段，AI 风险评估和上线门禁尚未完成。`);
    }
    warnings.push("AI 风险评估尚未接入，当前报告仅展示规则风险和禅道未解决 BUG。");
    const generatedAt = now();
    const model: TestReportModel = {
      document: { projectName: project.name, taskTitle: candidate.title, reportTitle: ruleSet.title, testType: ruleSet.testType,
        clientVersions: [...ruleSet.clientVersions], owner: candidate.owner, testSupports: [...candidate.testSupports], developers: [...candidate.developers],
        generatedAt, templateId: ruleSet.templateId, ruleSetId: ruleSet.id, ruleSetVersion: ruleSet.version },
      conclusion: { status: candidate.currentProgress === "release-ready" || candidate.currentProgress === "launched" ? ruleSet.defaultConclusion : "pending",
        unresolvedBugCount: unresolved.length, reviewText: ruleSet.defaultReviewText,
        gateReasons: candidate.currentProgress === "release-ready" || candidate.currentProgress === "launched" ? [] : ["任务尚未到达测试完成可上线阶段"] },
      risks: warnings,
      versionContents: structuredClone(ruleSet.versionContents), regressionScope: scopeCopy(ruleSet.regressionScope),
      bugs: unresolved.map(bug => reportBug(bug, this.zentao!.baseUrl)), compatibilityTargets: structuredClone(ruleSet.compatibilityTargets),
      platformResults: platformResults(candidate, targets), dataQualityWarnings: ruleSet.sourceDocumentCounts?.defectTotal !== undefined
        ? [`源文档缺陷统计 ${ruleSet.sourceDocumentCounts.defectTotal} 条仅作为参考，报告以禅道未解决 BUG 清单为准。`] : [],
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
}
