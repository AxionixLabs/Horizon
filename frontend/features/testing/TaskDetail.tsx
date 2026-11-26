import { TaskNotificationDialog } from "./TaskNotificationDialog.js";
import { useAuth } from "../../app/auth.js";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PlatformSubmission, PlatformTesting, ReleaseCandidate, RequirementContent, TaskAttachmentSummary, WorkflowBoard, WorkflowProgressStatus } from "../../../src/release-testing/types.js";
import { isCorrectableProgress, supportsProgressStatus } from "../../../src/release-testing/types.js";
import { platformAdvanceState } from "../../../src/release-testing/workflow.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { Dialog } from "../../shared/Dialog.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import { requestJson } from "../../shared/api.js";
import { Select, type SelectOption } from "../../shared/Select.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import type { BoardStore } from "./board-store.js";
import { taskProgressLabel, targetsForTask } from "./board-model.js";
import { ProgressControl } from "./ProgressControl.js";
import { useTaskReport } from "./use-task-report.js";
import { TaskReportAction } from "./TaskReportAction.js";
import { TaskReportOverview } from "./TaskReportOverview.js";
import { TASK_PERSON_LABELS } from "./task-labels.js";
import { StageCorrectionDialog, type StageCorrectionSelection } from "./StageCorrectionDialog.js";
import { contentFingerprint, draftFor, fingerprint, recordsFor, requirementForEditor, type Draft, type Library, type View } from "./task-detail-model.js";
import { DetailAttachments, DetailAttachmentPager, DetailNavigation, DetailPage, DetailPlatforms } from "./TaskDetailLayout.js";
import { TaskDetailHeader, TaskDetailRoute } from "./TaskDetailHeader.js";
import { DetailList, DetailPager } from "./TaskDetailList.js";
import { RequirementFields, SubmissionFields, TestingFields } from "./TaskDetailContent.js";
import "./task-detail.css";
import "./task-report.css";

interface Props {
  board: WorkflowBoard;
  store: BoardStore;
  taskId: string;
  focusedTarget?: string;
  onClose: () => void;
}

export function TaskDetail({ board, store, taskId, focusedTarget = "", onClose }: Props) {
  const feedback = useFeedback();
  const { permissions, user } = useAuth();
  const canEdit = permissions.includes("task:content:write");
  const canProgress = permissions.includes("task:progress:write");
  const canCorrectStage = Boolean(user?.roles.includes("super_admin") && permissions.includes("task:stage:correct"));
  const [stageCorrection, setStageCorrection] = useState<StageCorrectionSelection>();
  const canStatus = permissions.includes("task:status:write");
  const canSave = canEdit || canProgress || canStatus;
  const canUpload = permissions.includes("task:evidence:upload");
  const task = board.candidates.find(value => value.id === taskId);
  const closeRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const initialTargetId = focusedTarget || (task ? targetsForTask(board, task)[0]?.id : "") || "";
  const [draft, setDraft] = useState<Draft | undefined>(() => task ? draftFor(task, initialTargetId) : undefined);
  const [baseline, setBaseline] = useState(() => task ? fingerprint(draftFor(task, initialTargetId)) : "");
  const draftRevision = useRef(task?.updatedAt);
  const [requirement, setRequirement] = useState<RequirementContent>(() => requirementForEditor(task?.requirement));
  const [submissions, setSubmissions] = useState<Record<string, PlatformSubmission>>(() => task?.submissions ?? {});
  const [testing, setTesting] = useState<Record<string, PlatformTesting>>(() => task?.testing ?? {});
  const [contentBaseline, setContentBaseline] = useState(() => contentFingerprint({ requirement: requirementForEditor(task?.requirement), submissions: task?.submissions ?? {}, testing: task?.testing ?? {} }));
  const [view, setView] = useState<View>("execute");
  const [pageTargetId, setPageTargetId] = useState(initialTargetId);
  const lastTaskId = useRef<string | undefined>(undefined);
  const [pages, setPages] = useState<Record<Library, number>>({ records: 0, files: 0, plan: 0, requirement: 0 });
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [planFiles, setPlanFiles] = useState<File[]>([]);
  const [requirementFiles, setRequirementFiles] = useState<File[]>([]);
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [scopeTargetId, setScopeTargetId] = useState(focusedTarget);
  const targetScope = scopeTargetId && task?.linkedTargets.includes(scopeTargetId) ? scopeTargetId : "";
  const reportState = useTaskReport(task, Boolean(targetScope), targetScope);
  const [taskBusy, setBusy] = useState(false);
  const busy = taskBusy || Boolean(reportState.operation);
  const busyRef = useRef(false);
  const [message, setMessage] = useState("修改后保存任务状态");
  const [messageKind, setMessageKind] = useState<"" | "error">("");
  const dirty = Boolean(draft && (fingerprint(draft) !== baseline || contentFingerprint({ requirement, submissions, testing }) !== contentBaseline));
  const reportUnsaved = dirty || Boolean(selectedFiles.length || planFiles.length || requirementFiles.length);
  const refreshedSignedReport = useRef("");
  useEffect(() => {
    const report = reportState.report;
    const progress = task?.targetProgress?.[targetScope];
    if (!report || report.signingBlockedReason || progress?.currentProgress !== "release-flow") return;
    const changed = report.approvalState === "signed" ? progress.releaseState === "pending-signature" : progress.releaseState === "pending-release";
    const key = `${report.id}:${report.reviewRevision ?? 0}:${report.approvalState}`;
    if (!changed || refreshedSignedReport.current === key) return;
    refreshedSignedReport.current = key;
    void store.refresh().catch(() => { setMessage("报告已更新，任务状态刷新失败，请稍后刷新"); setMessageKind("error"); });
  }, [reportState.report, task?.updatedAt, targetScope, store]);

  useEffect(() => {
    if (!reportUnsaved) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [reportUnsaved]);
  useLayoutEffect(() => {
    document.body.classList.add("task-detail-open");
    return () => document.body.classList.remove("task-detail-open");
  }, []);

  useLayoutEffect(() => {
    if (!task || dirty || busy) return;
    const next = draftFor(task, pageTargetId);
    draftRevision.current = task.updatedAt;
    setDraft(next);
    setBaseline(fingerprint(next));
    const nextRequirement = requirementForEditor(task.requirement);
    const nextSubmissions = task.submissions ?? {};
    const nextTesting = task.testing ?? {};
    setRequirement(nextRequirement);
    setSubmissions(nextSubmissions);
    setTesting(nextTesting);
    setContentBaseline(contentFingerprint({ requirement: nextRequirement, submissions: nextSubmissions, testing: nextTesting }));
  }, [task, dirty, busy, pageTargetId]);
  useEffect(() => {
    setView("execute");
  }, [task?.id]);
  // 保存会刷新任务对象和 linkedTargets 数组；只有切换任务时才初始化平台页。
  useEffect(() => {
    if (!task?.id || task.id === lastTaskId.current) return;
    lastTaskId.current = task.id;
    setPageTargetId(current => {
      if (focusedTarget && task.linkedTargets.includes(focusedTarget)) return focusedTarget;
      return task.linkedTargets.includes(current) ? current : initialTargetId;
    });
  }, [focusedTarget, task?.id]);

  const project = task ? board.projects.find(value => value.id === task.projectId) : undefined;
  const selectedTargetSet = new Set(draft?.linkedTargets ?? []);
  const allowedTargetIds = new Set(project?.targets ?? []);
  // The summary can edit the full project platform list; execution pages only use platforms selected on this task.
  const targets = board.targets.filter(target => ((target.enabled && allowedTargetIds.has(target.id)) || Boolean(task?.linkedTargets.includes(target.id))) && (!targetScope || target.id === targetScope));
  const taskTargets = targets.filter(target => selectedTargetSet.has(target.id));
  const visibleSelectedTargetCount = targetScope ? targets.filter(target => selectedTargetSet.has(target.id)).length : draft?.linkedTargets.length ?? 0;
  const files = board.attachments.filter(value => value.candidateId === taskId);
  const requirementAttachments = files.filter(value => value.category === "requirement");
  const progressOptions: SelectOption[] = board.stages.map(stage => ({ value: stage.id, label: taskProgressLabel(board, { currentProgress: stage.id, releaseState: task?.targetProgress?.[pageTargetId]?.releaseState ?? task?.releaseState }), disabled: !isCorrectableProgress(stage.id) }));
  const statusOptions: SelectOption[] = [
    { value: "in-progress", label: "测试中" },
    { value: "blocked", label: "待修复" },
    { value: "paused", label: "已暂停" },
    { value: "completed", label: "已完成" },
  ];
  const statusEnabled = Boolean(task?.targetProgress?.[pageTargetId] && draft && supportsProgressStatus(draft.progress));
  const showBlockers = Boolean(draft?.blockers.trim()) || (statusEnabled && (draft?.progressStatus === "paused" || draft?.progressStatus === "blocked"));

  const updateDraft = (change: Partial<Draft>) => setDraft(value => value ? { ...value, ...change } : value);
  const activeTarget = taskTargets.find(target => target.id === pageTargetId) ?? taskTargets.find(target => target.id === targetScope) ?? taskTargets[0];
  const activeTargetId = activeTarget?.id ?? "";
  const activeProgress = task ? task.targetProgress?.[activeTargetId] ?? task : undefined;
  const records = task ? recordsFor(board, task, activeProgress ?? task, activeTargetId) : [];
  const targetAttachment = (value: TaskAttachmentSummary) => !value.targetId || value.targetId === activeTargetId;
  const submissionAttachments = files.filter(value => value.category === "submission" && targetAttachment(value));
  const testingAttachments = files.filter(value => value.category === "testing" && targetAttachment(value));
  const activeSubmission = activeTargetId ? submissions[activeTargetId] ?? {} : {};
  const activeTesting = activeTargetId ? testing[activeTargetId] ?? {} : {};
  const selectedCompatibilityVersionIds = new Set(activeTesting.compatibilityVersionIds ?? []);
  const compatibilitySystems = activeTarget
    ? (board.compatibilityMatrix ?? []).filter(system => system.enabled && system.targetPlatforms.includes(activeTarget.platform)
      && system.versions.some(version => version.enabled || selectedCompatibilityVersionIds.has(version.id))).sort((left, right) => left.sortOrder - right.sortOrder)
    : [];
  const updateSubmission = (change: Partial<PlatformSubmission>) => {
    if (!activeTargetId) return;
    setSubmissions(value => ({ ...value, [activeTargetId]: { ...value[activeTargetId], ...change, updatedAt: new Date().toISOString() } }));
  };
  const updateTesting = (change: Partial<PlatformTesting>) => {
    if (!activeTargetId) return;
    setTesting(value => ({ ...value, [activeTargetId]: { ...value[activeTargetId], ...change, updatedAt: new Date().toISOString() } }));
  };
  const toggleCompatibilityVersion = (versionId: string) => {
    const next = new Set(activeTesting.compatibilityVersionIds ?? []);
    if (next.has(versionId)) next.delete(versionId); else next.add(versionId);
    updateTesting({ compatibilityVersionIds: [...next] });
  };
  const setFeedback = (value: string, error = false) => { setMessage(value); setMessageKind(error ? "error" : ""); };
  const scopeViews = useRef(new Map<string, View>());
  const scopeScrolls = useRef(new Map<string, number>());
  const switchScope = (targetId: string) => {
    if (busy) return;
    if (reportUnsaved) { setFeedback("请先保存修改，并上传或移除待上传附件，再切换范围", true); return; }
    scopeViews.current.set(targetScope, view);
    scopeScrolls.current.set(targetScope, document.querySelector(".detail-page:not([hidden]) .detail-page-scroll")?.scrollTop ?? 0);
    setScopeTargetId(targetId);
    if (targetId) setPageTargetId(targetId);
    setView(scopeViews.current.get(targetId) ?? "execute");
  };
  useLayoutEffect(() => {
    const body = document.querySelector(".detail-page:not([hidden]) .detail-page-scroll");
    if (body) body.scrollTop = scopeScrolls.current.get(targetScope) ?? 0;
  }, [targetScope]);
  const switchTarget = (targetId: string) => {
    if (targetId === activeTargetId) return;
    if (dirty) { setFeedback("请先保存当前平台的修改", true); return; }
    setPageTargetId(targetId);
    if (task) {
      const next = draftFor(task, targetId);
      setDraft(next);
      setBaseline(fingerprint(next));
    }
  };
  const refreshAfter = async (success: string) => {
    try { await store.refresh(); setFeedback(success); }
    catch { setFeedback(`${success}，列表刷新失败，请稍后刷新`, true); }
  };

  const selectStage = (progress: string) => {
    if (!canCorrectStage || !task || !activeTarget || !activeProgress || busy || !isCorrectableProgress(progress) || activeProgress.currentProgress === progress) return;
    if (reportUnsaved) { setFeedback("请先保存当前修改，并上传或移除待上传附件，再调整阶段", true); return; }
    setStageCorrection({ taskId: task.id, targetId: activeTargetId, platformLabel: platformLabel(activeTarget.platform), fromLabel: taskProgressLabel(board, activeProgress), progress, expectedUpdatedAt: task.updatedAt });
  };
  const stageCorrected = (updated: ReleaseCandidate) => {
    const next = draftFor(updated, activeTargetId);
    draftRevision.current = updated.updatedAt;
    setDraft(next); setBaseline(fingerprint(next)); setStageCorrection(undefined);
    store.updateBoard(value => ({ ...value, candidates: value.candidates.map(candidate => candidate.id === updated.id ? updated : candidate) }));
    void refreshAfter("平台阶段已调整，调整原因已记录");
    void reportState.reload();
  };

  const save = async (previewNotification = false) => {
    if (!canSave || !task || !draft || busy || busyRef.current || !dirty) return;
    if (targetScope && statusEnabled && draft.progressStatus === "paused" && !draft.blockers.trim()) { setFeedback("暂停状态必须填写阻塞说明", true); return; }
    busyRef.current = true; setBusy(true); setFeedback("保存中…");
    try {
      const targetIdForSave = activeTargetId && draft.linkedTargets.includes(activeTargetId) ? activeTargetId : undefined;
      const canSaveStatus = Boolean(targetScope) && canStatus && statusEnabled && Boolean(targetIdForSave);
      const updated = await requestJson<ReleaseCandidate>(`/api/v1/management/tasks/${encodeURIComponent(task.id)}`, { method: "PATCH", body: JSON.stringify({ targetId: targetScope || undefined,
        expectedUpdatedAt: draftRevision.current,
        ...(canSaveStatus ? { progressStatus: draft.progressStatus, progressPercent: draft.progressPercent, blockers: draft.blockers.split(/[；;\n]/).map(value => value.trim()).filter(Boolean) } : {}),
        ...(canEdit ? { linkedTargets: draft.linkedTargets, requirement, submissions, testing } : {}),
      }) });
      const next = draftFor(updated, activeTargetId);
      draftRevision.current = updated.updatedAt;
      setDraft(next); setBaseline(fingerprint(next));
      const nextRequirement = requirementForEditor(updated.requirement);
      const nextSubmissions = updated.submissions ?? {};
      const nextTesting = updated.testing ?? {};
      setRequirement(nextRequirement); setSubmissions(nextSubmissions); setTesting(nextTesting);
      setContentBaseline(contentFingerprint({ requirement: nextRequirement, submissions: nextSubmissions, testing: nextTesting }));
      store.updateBoard(value => ({ ...value, candidates: value.candidates.map(candidate => candidate.id === updated.id ? updated : candidate) }));
      await refreshAfter("任务状态已保存");
      if (previewNotification) setNotificationOpen(true);
    } catch (error) { setFeedback(error instanceof Error ? error.message : "保存失败，请重试", true); }
    finally { busyRef.current = false; setBusy(false); }
  };

  const deleteTask = async () => {
    if (!task || busy || busyRef.current || !permissions.includes("task:delete")) return;
    if (!await feedback.confirm("删除任务", `确定删除“${task.title}”？任务的附件和阶段记录也将删除，已生成的报告快照保留。`, "删除任务")) return;
    busyRef.current = true; setBusy(true);
    try {
      await requestJson(`/api/v1/management/tasks/${encodeURIComponent(task.id)}`, { method: "DELETE" });
      store.updateBoard(value => ({ ...value, candidates: value.candidates.filter(item => item.id !== task.id), attachments: value.attachments.filter(item => item.candidateId !== task.id), evidence: value.evidence.filter(item => item.candidateId !== task.id) }));
      onClose(); feedback.notify("任务已删除。");
    } catch (error) { setFeedback(error instanceof Error ? error.message : "删除失败，请重试", true); }
    finally { busyRef.current = false; setBusy(false); }
  };

  const advance = async () => {
    if (!canProgress || !task || !targetScope || busy || busyRef.current || reportUnsaved || platformAdvanceState(task, targetScope).reason) return;
    busyRef.current = true; setBusy(true); setFeedback("推进中…");
    try {
      const updated = await requestJson<ReleaseCandidate>(`/api/v1/management/tasks/${encodeURIComponent(task.id)}/advance`, { method: "POST", body: JSON.stringify({ expectedUpdatedAt: task.updatedAt, targetId: targetScope }) });
      const next = draftFor(updated, activeTargetId);
      setDraft(next); setBaseline(fingerprint(next));
      store.updateBoard(value => ({ ...value, candidates: value.candidates.map(candidate => candidate.id === updated.id ? updated : candidate) }));
      if (updated.targetProgress?.[targetScope]?.currentProgress === "release-flow" && updated.targetProgress[targetScope]!.releaseState === "pending-signature") {
        await refreshAfter("当前平台已进入待签发；可生成本平台报告，或返回总览选择多个平台合并生成");
      } else if (updated.targetProgress?.[targetScope]?.releaseState === "launched") {
        await refreshAfter("当前平台已确认上线");
      } else {
        await refreshAfter("当前平台已推进至下一阶段");
      }
    } catch (error) { setFeedback(error instanceof Error ? error.message : "推进失败，请重试", true); }
    finally { busyRef.current = false; setBusy(false); }
  };

  const upload = async (kind: "submission" | "plan" | "requirement") => {
    const queue = kind === "plan" ? planFiles : kind === "requirement" ? requirementFiles : selectedFiles;
    if (!canUpload || !task || busy || busyRef.current) return;
    if (!queue.length) { setFeedback("请先选择附件", true); return; }
    busyRef.current = true; setBusy(true); setFeedback("上传中…");
    let completed = 0;
    try {
      for (const file of queue) {
        const data = new FormData(); data.append("attachment", file);
        data.append("category", kind === "plan" ? "testing" : kind);
        if (kind !== "requirement" && activeTargetId) data.append("targetId", activeTargetId);
        await requestJson<ReleaseCandidate>(`/api/v1/management/tasks/${encodeURIComponent(task.id)}/attachment`, { method: "POST", body: data });
        completed++;
        if (kind === "plan") setPlanFiles(value => value.filter(item => item !== file));
        else if (kind === "requirement") setRequirementFiles(value => value.filter(item => item !== file));
        else setSelectedFiles(value => value.filter(item => item !== file));
      }
      await refreshAfter(`${kind === "plan" ? "测试附件" : kind === "requirement" ? "需求材料" : "提测内容"}已上传${completed > 1 ? `（${completed} 个）` : ""}`);
    } catch (error) { setFeedback(completed ? `已上传 ${completed}/${queue.length} 个，${error instanceof Error ? error.message : "后续上传失败"}` : (error instanceof Error ? error.message : "上传失败，请稍后重试"), true); }
    finally { busyRef.current = false; setBusy(false); }
  };

  const close = async () => {
    if (busy) { setFeedback("操作进行中，请稍候"); return; }
    if ((dirty || selectedFiles.length || planFiles.length || requirementFiles.length) && !(await feedback.confirm("关闭任务详情？", "未保存的修改和未上传的文件将被丢弃", "放弃并关闭"))) return;
    onClose();
  };

  const generateReport = async () => {
    if (busy || !task) return;
    if (reportUnsaved) { setFeedback("请先保存修改并上传或移除待上传附件，再生成报告", true); return; }
    const generated = await reportState.generate();
    if (generated) setFeedback("报告已生成，点击查看测试报告将在新标签页打开");
  };

  if (!task || !draft) return null;
  const updatePage = (kind: Library, page: number) => setPages(value => ({ ...value, [kind]: page }));
  const releaseWaiting = activeProgress?.currentProgress === "release-flow" && activeProgress.releaseState === "pending-signature";
  const releaseReady = activeProgress?.currentProgress === "release-flow" && activeProgress.releaseState === "pending-release";
  const releaseLaunched = activeProgress?.currentProgress === "release-flow" && activeProgress.releaseState === "launched";
  const advancement = platformAdvanceState(task, targetScope);
  const advanceDisabled = !canProgress || busy || reportUnsaved || Boolean(advancement.reason);
  const advanceTitle = !canProgress ? "当前账号没有推进权限" : reportUnsaved ? "请先保存修改并处理待上传附件" : advancement.reason ?? `仅推进 ${activeTarget ? platformLabel(activeTarget.platform) : "当前平台"}`;
  const nextStage = board.stages[board.stages.findIndex(stage => stage.id === activeProgress?.currentProgress) + 1];
  return <><Dialog id="evidence-modal" titleId="evidence-title" className="evidence-dialog" backdropClassName="evidence-modal" initialFocus={closeRef} returnFocus={returnFocus.current} onClose={() => void close()}>
    <TaskDetailHeader task={task} project={project} target={targetScope ? activeTarget : undefined}
      report={reportState} busy={busy} closeRef={closeRef} onClose={() => void close()} onGenerate={() => void generateReport()} onOverview={() => switchScope("")} onReports={() => { setView("execute"); requestAnimationFrame(() => document.getElementById("task-report-overview")?.scrollIntoView({ block: "nearest" })); }} />
    {targetScope ? <TaskDetailRoute stages={board.stages} progress={activeProgress ?? task} /> : <div className="detail-overview-intro"><strong>各平台独立推进</strong><span>选择平台查看内容、管理进度；任务共用信息在此维护</span></div>}
    <DetailNavigation overview={!targetScope} active={view} counts={{ requirement: requirementAttachments.length, files: submissionAttachments.length, plan: testingAttachments.length, records: records.length }} onChange={setView} />
    <div className="detail-content" id="stream-body" data-view={view}>
      <DetailPage view="execute" active={view}>
        {!targetScope && <div className="detail-platform-entries" aria-label="平台详情入口">{taskTargets.map(target => <button type="button" className="detail-platform-entry" key={target.id} data-detail-open-platform={target.id} onClick={() => switchScope(target.id)}>
          <PlatformIcon platform={target.platform} /><strong>{platformLabel(target.platform)}</strong><span>{taskProgressLabel(board, task.targetProgress?.[target.id] ?? task)}</span><span aria-hidden="true">›</span>
        </button>)}</div>}
        <dl className="detail-people" id="detail-people">
          {[
            { label: TASK_PERSON_LABELS.owner, value: task.owner },
            { label: TASK_PERSON_LABELS.support, value: task.testSupports.join("、") },
            { label: TASK_PERSON_LABELS.related, value: task.developers.join("、") },
          ].map(person => <div key={person.label}><dt>{person.label}</dt><dd title={person.value || "未分配"}>{person.value || "未分配"}</dd></div>)}
        </dl>
        {targetScope && <>
        <div className="detail-fields">
          <Select id="task-progress" label="平台进度" options={progressOptions} value={draft.progress}
            onChange={selectStage} disabled={!canCorrectStage || busy || !activeTargetId} />
          <Select id="task-progress-status" label="平台状态" options={statusOptions} value={statusEnabled ? draft.progressStatus : ""}
            onChange={value => updateDraft({ progressStatus: value as WorkflowProgressStatus, progressPercent: value === "completed" ? 100 : Math.min(draft.progressPercent, 99) })}
            disabled={!canStatus || busy || !statusEnabled || activeProgress?.currentProgress === "release-flow"} placeholder="该阶段不适用" />
          <ProgressControl value={statusEnabled ? draft.progressPercent : undefined}
            disabled={!canStatus || busy || !statusEnabled || activeProgress?.currentProgress === "release-flow"}
            onChange={value => updateDraft({ progressPercent: value, progressStatus: value === 100 ? "completed" : draft.progressStatus === "completed" ? "in-progress" : draft.progressStatus })} />
        </div>
        <label className="detail-blockers" hidden={!showBlockers}>
          阻塞说明{statusEnabled && draft.progressStatus === "paused" ? "（必填）" : ""}
          <input id="task-blockers" readOnly={!canStatus} value={draft.blockers} aria-required={statusEnabled && draft.progressStatus === "paused"}
            placeholder="有阻塞时填写，多个原因用分号隔开" autoComplete="off" disabled={!canStatus || busy || !statusEnabled}
            onChange={event => updateDraft({ blockers: event.target.value })} />
        </label>
        </>}
        {!targetScope && <fieldset className="detail-platform-field">
          <legend>适配平台 <small id="detail-platform-count">{visibleSelectedTargetCount} 个已选</small></legend>
          <div className="detail-platforms" id="detail-apps">
            {targets.length ? targets.map(target => <label className={`detail-platform${target.id === focusedTarget ? " is-focused" : ""}`}
              key={target.id} title={`${target.name} · ${platformLabel(target.platform)}`}>
              <input type="checkbox" data-detail-target={target.id} value={target.id} checked={selectedTargetSet.has(target.id)} disabled={!canEdit || busy}
                onChange={event => updateDraft({ linkedTargets: event.target.checked ? [...draft.linkedTargets, target.id] : draft.linkedTargets.filter(id => id !== target.id) })} />
              <span><PlatformIcon platform={target.platform} /><span className="detail-platform-name">{platformLabel(target.platform)}</span></span>
            </label>) : <p className="detail-feedback">当前项目尚未配置适配平台</p>}
          </div>
        </fieldset>}
        {!targetScope && <TaskReportOverview task={task} targets={targetsForTask(board, task)} disabled={busy || reportUnsaved} onBusy={setBusy} onRefresh={() => store.refresh()} />}
      </DetailPage>
      <DetailPage view="requirement" active={view} footer={<DetailAttachmentPager kind="requirement"
        count={requirementAttachments.length} page={pages.requirement} onPage={page => updatePage("requirement", page)} />}>
        <RequirementFields value={requirement.summary ?? ""} disabled={!canEdit || busy}
          onChange={summary => setRequirement({ source: "text", summary, updatedAt: new Date().toISOString() })} />
        <DetailAttachments kind="requirement" selectedFiles={requirementFiles} items={requirementAttachments}
          page={pages.requirement} disabled={!canUpload || busy} onFiles={setRequirementFiles}
          onUpload={() => void upload("requirement")} />
      </DetailPage>
      <DetailPage view="files" active={view} footer={<DetailAttachmentPager kind="submission"
        count={submissionAttachments.length} page={pages.files} onPage={page => updatePage("files", page)} />}>
        <DetailPlatforms targets={taskTargets} activeId={activeTargetId} label="提测平台" onChange={switchTarget} />
        <SubmissionFields value={activeSubmission} disabled={!canEdit || busy || !activeTargetId} onChange={updateSubmission} />
        <DetailAttachments kind="submission" selectedFiles={selectedFiles} items={submissionAttachments}
          page={pages.files} disabled={!canUpload || busy} onFiles={setSelectedFiles}
          onUpload={() => void upload("submission")} />
      </DetailPage>
      <DetailPage view="plan" active={view} footer={<DetailAttachmentPager kind="plan"
        count={testingAttachments.length} page={pages.plan} onPage={page => updatePage("plan", page)} />}>
        <DetailPlatforms targets={taskTargets} activeId={activeTargetId} label="测试平台" onChange={switchTarget} />
        <TestingFields value={activeTesting} disabled={!canEdit || busy || !activeTargetId}
          systems={compatibilitySystems} target={activeTarget} onChange={updateTesting} onToggleVersion={toggleCompatibilityVersion} />
        <DetailAttachments kind="plan" selectedFiles={planFiles} items={testingAttachments}
          page={pages.plan} disabled={!canUpload || busy} onFiles={setPlanFiles}
          onUpload={() => void upload("plan")} />
      </DetailPage>
      <DetailPage view="records" active={view} footer={<DetailPager kind="records" count={records.length}
        page={pages.records} onPage={page => updatePage("records", page)} />}>
        <DetailList kind="records" listId="records" items={records} page={pages.records}
          emptyTitle="还没有阶段证据记录" />
      </DetailPage>
    </div>
    <footer className="detail-footer">
      <p className="detail-feedback" id="detail-feedback" data-kind={messageKind} role="status" aria-live="polite" title={message}>{targetScope && activeTarget ? `${platformLabel(activeTarget.platform)} · ${message}` : message}</p>
      <div className="detail-footer-actions">
        {permissions.includes("notification:manage") && <button className="detail-button" id="preview-task-notification" type="button" disabled={busy}
          onClick={() => { if (dirty) void save(true); else setNotificationOpen(true); }}>{dirty ? "保存并预览通知" : "预览通知"}</button>}
        {permissions.includes("task:delete") && <button className="detail-button" type="button" disabled={busy} onClick={() => void deleteTask()}>删除任务</button>}
        {targetScope && (releaseWaiting
          ? <TaskReportAction state={reportState} busy={busy} unsaved={reportUnsaved} canSign={permissions.includes("report:sign")} onGenerate={() => void generateReport()} />
          : <button className="detail-button" id="advance-stage" type="button" disabled={advanceDisabled} title={advanceTitle} onClick={() => void advance()}>
            {releaseReady ? "确认已上线" : releaseLaunched ? "已上线" : nextStage?.id === "release-flow" ? "推进至待签发" : `推进至${nextStage?.shortLabel ?? "下一阶段"}`}
          </button>)}
        <button className="detail-button primary" id="save-state" type="button" disabled={!canSave || busy || !dirty} onClick={() => void save()}>{view === "requirement" ? "保存共用需求" : targetScope ? "保存当前平台" : "保存任务"}</button>
      </div>
    </footer>
  </Dialog>
    {stageCorrection && <StageCorrectionDialog selection={stageCorrection} onSaved={stageCorrected} onClose={() => setStageCorrection(undefined)} />}
    {notificationOpen && <TaskNotificationDialog taskId={taskId} onClose={() => setNotificationOpen(false)} />}
  </>;
}
