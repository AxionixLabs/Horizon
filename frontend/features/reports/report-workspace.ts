import type { ReportReleaseSelection, ReportRequirementSelection, ReportScopeInput, ReportTaskWorkspace, TestReport } from "../../../src/test-reports/types.js";
import { renderRelatedRequirements, renderReleasePlatforms, releasePlatformPhase, retainWorkspaceRequirements, workspaceRequirements, reportWorkspaceUrl, workspaceFeedback } from "../../../src/test-reports/workspace-view.js";
import type { TargetPlatformId } from "../../../src/release-testing/catalog.js";
import { releasePlatformOptions, releaseRequirementScopes } from "../../../src/test-reports/release-plan.js";
import { mountReportBranding } from "./report-branding.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { normalizedScopes } from "../../../src/test-reports/scopes.js";
import { requestJson } from "../../shared/api.js";
import { showGenerationReceipt, startReportGeneration } from "./report-generation.js";

/** Generation has one writer; a lost response is reconciled by reading history, never replaying POST. */
export function mountReportWorkspace(root: HTMLElement, signal: AbortSignal) {
  const candidateId = root.dataset.workspaceTask;
  if (!candidateId) return;
  showGenerationReceipt(root);
  const endpoint = `/api/v1/test-reports/workspace/data?candidateId=${encodeURIComponent(candidateId)}`;
  const unsaved = root.dataset.workspaceUnsaved === "true";
  const form = root.querySelector<HTMLFormElement>("[data-workspace-generate]")!;
  const button = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
  const buttonLabel = button.querySelector<HTMLElement>("[data-workspace-generate-label]")!;
  const selectionLabel = form.querySelector<HTMLElement>("[data-workspace-selection]")!;
  const feedback = root.querySelector<HTMLElement>("[data-workspace-feedback]")!;
  const historyTrigger = root.querySelector<HTMLButtonElement>("[data-report-history-open]")!;
  const versionInput = form.querySelector<HTMLInputElement>('[name="releaseVersion"]')!;
  let workspace: ReportTaskWorkspace | undefined, busy = false, reading = false, leaving = false, readFailed = false;
  const requirementIds = () => [...new Set([candidateId, ...[...form.querySelectorAll<HTMLInputElement>('input[name="requirement"]:checked')].map(input => input.value)])];
  const platforms = () => [...form.querySelectorAll<HTMLInputElement>('input[name="target"]:checked')].filter(input => !input.disabled).map(input => input.value as TargetPlatformId);
  const requirements = () => workspace ? workspaceRequirements(workspace).filter(task => requirementIds().includes(task.candidateId)) : [];
  const selection = (): ReportScopeInput[] => normalizedScopes(releaseRequirementScopes(requirements(), platforms()));
  const releaseSelection = (): ReportReleaseSelection => ({ version: versionInput.value.trim(), candidateIds: requirementIds().sort(), platforms: platforms().sort() });
  const releaseKey = (release: ReportReleaseSelection | undefined) => release ? JSON.stringify({ version: release.version, candidateIds: [...release.candidateIds].sort(), platforms: [...release.platforms].sort() }) : "";
  const selectionKey = (scopes: ReportScopeInput[]) => JSON.stringify(normalizedScopes(scopes));
  const initialSelection: { platforms?: TargetPlatformId[]; requirements?: (ReportRequirementSelection & { owner: string })[] } = JSON.parse(form.dataset.workspaceInitialSelection || "{}");
  const platformPreferences = new Map<string, boolean>();
  if (initialSelection.platforms) form.querySelectorAll<HTMLInputElement>('input[name="target"]').forEach(input => {
    platformPreferences.set(input.value, initialSelection.platforms!.includes(input.value as TargetPlatformId));
  });
  let relatedMarkup = "", platformMarkup = "";
  const refreshPlatforms = () => {
    if (!workspace) return;
    const choices = releasePlatformOptions(requirements());
    const checked = choices.filter(choice => choice.ready && (platformPreferences.get(choice.platform) ?? true)).map(choice => choice.platform);
    const markup = renderReleasePlatforms(workspace, requirementIds(), checked);
    if (markup !== platformMarkup) { form.querySelector(".rw-targets")!.innerHTML = markup; platformMarkup = markup; mountReportBranding(root, signal); }
    form.querySelector<HTMLElement>("[data-release-platform-status]")!.textContent = choices.filter(choice => !choice.ready && !releasePlatformPhase(choice)).map(choice => `${platformLabel(choice.platform)}：${choice.members.filter(member => member.applicable && !member.ready).map(member => `${member.title}（${member.reason}）`).join("、")}`).join("；");
  };
  const controls = () => {
    if (signal.aborted) return;
    const editing = root.dataset.reportEditing === "true" || root.dataset.reportMutating === "true";
    const scopes = selection(), ids = requirementIds(), selectedPlatforms = platforms();
    const missing = requirements().filter(task => !scopes.find(scope => scope.candidateId === task.candidateId)?.targetIds.length);
    const validVersion = Boolean(versionInput.value.trim()) && versionInput.value.trim().length <= 80 && !/[\u0000-\u001f\u007f]/u.test(versionInput.value);
    historyTrigger.disabled = busy || editing;
    form.querySelector("fieldset")!.disabled = busy || editing || readFailed || unsaved || !workspace?.canGenerate;
    button.disabled = busy || editing || readFailed || !workspace?.canGenerate || unsaved || !validVersion || !selectedPlatforms.length || ids.length > 50 || missing.length > 0;
    button.setAttribute("aria-busy", String(busy));
    buttonLabel.textContent = busy ? "正在生成报告" : "生成测试报告";
    selectionLabel.innerHTML = `<span class="rw-selection-total"><strong>${ids.length}</strong> 个需求 · <strong>${selectedPlatforms.length}</strong> 个平台</span><span class="rw-selection-result">→ <strong>1</strong> 份报告</span>`;
    const versions = new Map<string, Set<string>>();
    for (const task of requirements()) for (const target of task.targets) {
      if (!selectedPlatforms.includes(target.platform) || !target.version?.trim()) continue;
      const label = platformLabel(target.platform);
      versions.set(label, new Set([...(versions.get(label) ?? []), target.version.trim()]));
    }
    const conflicts = [...versions].filter(([, values]) => values.size > 1).map(([label]) => label);
    const warning = form.querySelector<HTMLElement>("[data-workspace-version-warning]")!;
    warning.textContent = ids.length > 50 ? "单份报告最多关联 50 个需求，请缩小选择范围。" : missing.length && selectedPlatforms.length ? `以下需求未覆盖任何所选平台：${missing.map(task => task.title).join("、")}。请调整需求或平台。` : conflicts.length ? `${conflicts.join("、")} 的需求提测版本不一致，报告会保留各自实际测试版本，请核对发布范围。` : "";
    warning.hidden = !warning.textContent;
    form.querySelector<HTMLElement>("[data-related-count]")!.textContent = `已选 ${ids.length} 个`;
    button.title = editing ? "请先保存或取消报告修改" : unsaved ? "请先保存任务修改" : !workspace?.canGenerate ? workspace?.generationBlockedReason ?? "仅当前任务主责可生成" : !validVersion ? "请填写发布版本" : missing.length ? "请让每个需求覆盖至少一个所选平台" : !selectedPlatforms.length ? "请选择已就绪的发布平台" : "生成版本测试报告";
  };
  const apply = (value: ReportTaskWorkspace) => {
    if (signal.aborted) return;
    const selected = requirementIds();
    // Keep lost selections visible and blocking until the user removes them.
    // A refresh must never silently turn a release into a smaller requirement set.
    value = retainWorkspaceRequirements(value, (workspace?.relatedTasks ?? initialSelection.requirements ?? []).filter(task => selected.includes(task.candidateId)));
    const related = form.querySelector<HTMLElement>("[data-related-requirements]")!;
    const selectable = workspaceRequirements(value).map(task => task.candidateId);
    const markup = renderRelatedRequirements(value, selected.filter(id => selectable.includes(id)));
    if (markup !== relatedMarkup) { related.innerHTML = markup; relatedMarkup = markup; }
    workspace = value;
    root.querySelector<HTMLElement>("[data-workspace-controls]")!.dataset.workspaceOwner = String(value.canGenerate);
    refreshPlatforms();
    const count = root.querySelector("[data-report-history-count]");
    if (count) count.textContent = String(value.reports.length);
    if (!busy && (readFailed || feedback.dataset.error !== "true")) {
      feedback.dataset.error = "false";
      feedback.textContent = workspaceFeedback(value, unsaved);
    }
    readFailed = false;
    controls();
  };
  const reload = async () => {
    const value = await requestJson<ReportTaskWorkspace>(endpoint, { signal });
    apply(value); return value;
  };
  const refresh = async () => {
    if (busy || reading || signal.aborted) return;
    reading = true;
    try { await reload(); }
    catch { if (!signal.aborted) { readFailed = true; feedback.dataset.error = "true"; feedback.textContent = "任务状态暂时无法读取，请刷新页面后重试。"; controls(); } }
    finally { reading = false; }
  };
  const showReport = (id: string) => { if (!signal.aborted) { leaving = true; location.assign(reportWorkspaceUrl(candidateId, id)); } };
  form.addEventListener("input", () => controls(), { signal });
  form.addEventListener("change", event => {
    if (event.target instanceof HTMLInputElement && event.target.name === "target") platformPreferences.set(event.target.value, event.target.checked);
    if (event.target instanceof HTMLInputElement && event.target.name === "requirement") refreshPlatforms();
    if (!busy && workspace && !readFailed) {
      feedback.dataset.error = "false";
      feedback.textContent = workspaceFeedback(workspace, unsaved);
    }
    controls();
  }, { signal });
  const generate = (confirmed = false) => {
    if (busy || button.disabled || !workspace?.canGenerate || !form.reportValidity()) return;
    const release = releaseSelection();
    const scopes = selection(), targetIds = scopes.find(scope => scope.candidateId === candidateId)!.targetIds, previousIds = new Set(workspace.reports.map(report => report.id));
    const correctedTargets: string[] = JSON.parse(root.dataset.reportCorrectedTargets || "[]");
    const hasCorrections = correctedTargets.some(id => targetIds.includes(id)) || workspace.reports.some(report => report.isCurrent && (report.corrections ?? 0) > 0 && report.targetIds.some(id => targetIds.includes(id)));
    const replacements = new Set<string>();
    for (const scope of scopes) {
      const existing = scope.candidateId === candidateId ? workspace.reports.filter(report => report.isCurrent && !report.deletedAt && (report.approvalState === "draft" || report.approvalState === "returned"))
        : workspace.relatedTasks?.find(task => task.candidateId === scope.candidateId)?.reports ?? [];
      for (const report of existing) if (report.targetIds.some(id => scope.targetIds.includes(id))) replacements.add(report.id);
    }
    const matching = workspace.reports.some(report => report.isCurrent && selectionKey(report.scopes ?? [{ candidateId, targetIds: report.targetIds }]) === selectionKey(scopes) && releaseKey(report.release) === releaseKey(release));
    const replacing = replacements.size > 0 && !matching;
    regenerationDialog.querySelector("p")!.textContent = `${replacing ? `本次范围将替换 ${replacements.size} 份已有报告的重叠范围。` : ""}发布范围或源数据有变化时，将覆盖当前未签发报告，人工修正和已移除的缺陷不会自动沿用。已签发报告保留在报告记录中。`;
    const relatedCorrections = workspace.relatedTasks?.some(task => scopes.some(scope => scope.candidateId === task.candidateId && task.reports.some(report => report.corrections > 0 && report.targetIds.some(id => scope.targetIds.includes(id)))));
    if (!confirmed && (hasCorrections || relatedCorrections || replacing)) { regenerationDialog.showModal(); return; }
    busy = true; controls(); feedback.dataset.error = "false"; feedback.textContent = "正在读取任务与缺陷快照。";
    const animation = startReportGeneration(root, signal, workspace.projectName);
    const complete = async (report: { id: string; version?: number }) => {
      if (await animation.finish(report, !previousIds.has(report.id))) showReport(report.id);
    };
    void (async () => {
      try {
        const report = await requestJson<TestReport>("/api/v1/test-reports", { method: "POST", body: JSON.stringify({ candidateId, release }), signal }, 60000);
        await complete(report);
      } catch (cause) {
        if (signal.aborted) return;
        try {
          const saved = await reload();
          const recovered = saved.reports.find(report => !previousIds.has(report.id) && !report.deletedAt && report.isCurrent
            && selectionKey(report.scopes ?? [{ candidateId, targetIds: report.targetIds }]) === selectionKey(scopes) && releaseKey(report.release) === releaseKey(release));
          if (recovered) { await complete(recovered); return; }
        } catch { readFailed = true; }
        if (signal.aborted) return;
        feedback.dataset.error = "true";
        feedback.textContent = cause instanceof Error ? cause.message : "生成未完成，请检查任务状态后重试。";
      } finally { if (!leaving) { animation.dispose(); busy = false; controls(); } }
    })();
  };
  const regenerationDialog = root.querySelector<HTMLDialogElement>(".rw-regenerate-dialog")!;
  regenerationDialog.querySelector("[data-regenerate-cancel]")!.addEventListener("click", () => regenerationDialog.close(), { signal });
  regenerationDialog.querySelector("[data-regenerate-confirm]")!.addEventListener("click", () => { regenerationDialog.close(); generate(true); }, { signal });
  form.addEventListener("click", event => {
    if (!(event.target instanceof Element) || busy || !workspace?.canGenerate || unsaved || form.querySelector("fieldset")!.disabled) return;
    const all = Boolean(event.target.closest("[data-related-select-all]")), clear = Boolean(event.target.closest("[data-related-clear]"));
    if (!all && !clear) return;
    form.querySelectorAll<HTMLInputElement>('input[name="requirement"]').forEach(input => { if (!input.disabled) input.checked = all; });
    refreshPlatforms(); controls();
  }, { signal });
  form.addEventListener("submit", event => { event.preventDefault(); generate(); }, { signal });
  // While a generation is pending, history navigation cannot silently abandon its result.
  root.addEventListener("click", event => { if (busy && event.target instanceof Element && event.target.closest("a")) event.preventDefault(); }, { signal });
  window.addEventListener("beforeunload", event => { if (busy && !leaving) event.preventDefault(); }, { signal });
  root.addEventListener("report-refresh", () => void refresh(), { signal });
  root.addEventListener("report-updated", () => { controls(); void refresh(); }, { signal });
  root.addEventListener("report-editing", controls, { signal });
  root.addEventListener("report-mutating", controls, { signal });
  controls();
  void refresh();
}
