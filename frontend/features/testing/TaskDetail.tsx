import { taskWorkflow, workflowProfile, profileAllowsStage } from "../../../src/release-testing/workflow-profiles.js";
import { TaskNotificationDialog } from "./TaskNotificationDialog.js";
import { useAuth } from "../../app/auth.js";
import { canAdvanceTaskStage, canOperateTask, isTaskAdministrator, taskOwnerIssue, taskReadOnlyReason } from "../../../src/release-testing/task-permissions.js";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReleaseCandidate, TaskAttachmentSummary, WorkflowBoard } from "../../../src/release-testing/types.js";
import { isCorrectableProgress, supportsProgressStatus } from "../../../src/release-testing/types.js";
import { platformAdvanceState } from "../../../src/release-testing/workflow.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { Dialog } from "../../shared/Dialog.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import { requestJson } from "../../shared/api.js";
import type { SelectOption } from "../../shared/Select.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import type { BoardStore } from "./board-store.js";
import { taskProgressLabel, targetsForTask } from "./board-model.js";
import { useTaskReportEntry } from "./use-task-report-entry.js";
import { reportWorkspaceUrl } from "../../../src/test-reports/workspace-view.js";
import { StageCorrectionDialog, type StageCorrectionSelection } from "./StageCorrectionDialog.js";
import { recordsFor, type Library, type View } from "./task-detail-model.js";
import { useTaskDetailDraft } from "./use-task-detail-draft.js";
import { attachmentTypes, type AttachmentKind } from "./task-detail-attachments.js";
import { DetailAttachmentPage, DetailNavigation, DetailPage } from "./TaskDetailLayout.js";
import { DetailCompletionFields, DetailPeople, DetailPeopleEditor, DetailPlatformEntries, DetailPlatformPrompt, DetailProgressFields } from "./TaskDetailSummary.js";
import { TaskDetailFooter } from "./TaskDetailFooter.js";
import type { DetailFeedbackKind } from "./TaskDetailFeedback.js";
import { TaskDetailHeader, TaskDetailRoute } from "./TaskDetailHeader.js";
import { DetailList, DetailPager } from "./TaskDetailList.js";
import { RequirementFields, SubmissionFields, TestingFields, SelfTestingFields } from "./TaskDetailContent.js";
import "./task-detail.css";
import "./task-report.css";

interface Props {
  board: WorkflowBoard;
  store: BoardStore;
  taskId: string;
  focusedTarget?: string;
  onClose: () => void;
  readError?: string;
}

export function TaskDetail({ board, store, taskId, focusedTarget = "", onClose, readError }: Props) {
  const feedback = useFeedback();
  const { permissions, user } = useAuth();
  const remoteTask = board.candidates.find(value => value.id === taskId);
  const lastTask = useRef(remoteTask);
  if (remoteTask) lastTask.current = remoteTask;
  const task = remoteTask ?? lastTask.current;
  const deleted = !remoteTask;
  const profile = task ? taskWorkflow(task, board.projects) : workflowProfile();
  const taskTargets = task ? targetsForTask(board, task) : [];
  const canEdit = !deleted && !readError && canOperateTask(user, task, board.personnel ?? []);
  const canConfigure = !deleted && !readError && !task?.archivedAt && isTaskAdministrator(user);
  const canCorrectStage = Boolean(canConfigure && user?.roles.includes("super_admin") && permissions.includes("task:stage:correct"));
  const [stageCorrection, setStageCorrection] = useState<StageCorrectionSelection>();
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleInputRef = useRef<HTMLTextAreaElement>(null);
  const blockersInputRef = useRef<HTMLInputElement>(null);
  const [validateFields, setValidateFields] = useState(false);
  const [focusBlockers, setFocusBlockers] = useState(false);
  const returnFocus = useRef<HTMLElement | null>(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const initialTargetId = task?.linkedTargets.includes(focusedTarget) ? focusedTarget : taskTargets[0]?.id ?? "";
  const [selectedTargetId, setSelectedTargetId] = useState(initialTargetId);
  const [view, setView] = useState<View>("execute");
  useEffect(() => { if ((!profile.testing && (view === "files" || view === "plan")) || (!profile.selfTesting && view === "self-test")) setView("execute"); }, [profile.testing, profile.selfTesting, view]);
  const [platformRemoved, setPlatformRemoved] = useState(false);
  const activeTargetId = task?.linkedTargets.includes(selectedTargetId) ? selectedTargetId : "";
  const [pages, setPages] = useState<Record<Library, number>>({ records: 0, files: 0, plan: 0, requirement: 0 });
  const [fileQueues, setFileQueues] = useState<Record<AttachmentKind, File[]>>({ submission: [], plan: [], requirement: [] });
  const setFiles = (kind: AttachmentKind, files: File[]) => setFileQueues(value => ({ ...value, [kind]: files }));
  const [notificationOpen, setNotificationOpen] = useState(false);
  const reportEntry = useTaskReportEntry(taskId, task?.updatedAt, profile.reports);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const controlsBusy = busy && !saving;
  const busyRef = useRef(false);
  const { draft, requirement, submissions, testing, selfTesting, revision, dirty, loadTask, syncTaskRevision, updateDraft, updateRequirement, updateSubmission, updateTesting, updateSelfTesting } = useTaskDetailDraft(task, activeTargetId, busy, board.targets, board.compatibilityMatrix);
  const [message, setMessage] = useState("");
  const [messageKind, setMessageKind] = useState<DetailFeedbackKind>("info");
  const [feedbackSequence, setFeedbackSequence] = useState(0);
  const hasUnsavedChanges = dirty || Object.values(fileQueues).some(files => files.length > 0);
  const remoteChanged = !deleted && dirty && task?.updatedAt !== revision;
  useLayoutEffect(() => busy ? store.holdUpdates() : undefined, [busy, store]);
  useLayoutEffect(() => {
    if (focusBlockers && view === "execute") {
      blockersInputRef.current?.focus();
      setFocusBlockers(false);
    }
  }, [focusBlockers, view]);
  useEffect(() => { setValidateFields(false); }, [revision, activeTargetId]);
  useEffect(() => { if (dirty) setMessage(""); }, [dirty]);

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasUnsavedChanges]);
  useLayoutEffect(() => {
    document.body.classList.add("task-detail-open");
    return () => document.body.classList.remove("task-detail-open");
  }, []);

  // 平台被移除后清空选择；重新加入也必须由用户再次选择。
  useEffect(() => {
    if (selectedTargetId && !activeTargetId) {
      setSelectedTargetId("");
      setPlatformRemoved(true);
    }
  }, [selectedTargetId, activeTargetId]);

  const project = task ? board.projects.find(value => value.id === task.projectId) : undefined;
  const files = board.attachments.filter(value => value.candidateId === taskId);
  const requirementAttachments = files.filter(value => value.category === "requirement");
  const progressOptions: SelectOption[] = profile.stages.map(stage => ({ value: stage.id, label: taskProgressLabel(board, { currentProgress: stage.id, releaseState: task?.targetProgress?.[activeTargetId]?.releaseState }, profile), disabled: !isCorrectableProgress(stage.id) }));
  const statusEnabled = Boolean(task?.targetProgress?.[activeTargetId] && draft && profileAllowsStage(profile, draft.progress) && supportsProgressStatus(draft.progress));
  const showBlockers = Boolean(draft?.blockers.trim()) || (statusEnabled && (draft?.progressStatus === "paused" || draft?.progressStatus === "blocked"));

  const activeTarget = taskTargets.find(target => target.id === activeTargetId);
  const activeProgress = task?.targetProgress?.[activeTargetId];
  const progressOwnerIssue = task ? taskOwnerIssue({ assignees: draft?.assignees ?? task.assignees }, board.personnel ?? []) : "任务不存在";
  const canProgress = canEdit && !progressOwnerIssue && canAdvanceTaskStage(user, activeProgress?.currentProgress);
  const records = task ? recordsFor(board, task, activeTargetId) : [];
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
  const toggleCompatibilityVersion = (versionId: string) => {
    const next = new Set(activeTesting.compatibilityVersionIds ?? []);
    if (next.has(versionId)) next.delete(versionId); else next.add(versionId);
    updateTesting({ compatibilityVersionIds: [...next] });
  };
  const setFeedback = (value: string, kind: DetailFeedbackKind = "success") => {
    if (kind === "success") { setMessage(""); setMessageKind("info"); setFeedbackSequence(value => value + 1); return; }
    setMessage(value); setMessageKind(kind); setFeedbackSequence(value => value + 1);
  };
  const selectPlatform = (targetId: string) => {
    if (!task || busy || busyRef.current || targetId === activeTargetId || !task.linkedTargets.includes(targetId)) return;
    if (hasUnsavedChanges) { setFeedback("请先保存修改，并上传或移除待上传附件，再切换平台", "warning"); return; }
    loadTask(task, targetId);
    setSelectedTargetId(targetId);
    setPlatformRemoved(false);
    setPages(value => ({ ...value, records: 0, files: 0, plan: 0 }));
    setFeedback("");
  };
  const refreshAfter = async (success: string) => {
    try { await store.refresh({ background: true }); setFeedback(success); }
    catch { setFeedback(`${success}，列表刷新失败，请稍后刷新`, "warning"); }
  };

  const selectStage = (progress: string) => {
    if (!canCorrectStage || !task || !activeTarget || !activeProgress || busy || !isCorrectableProgress(progress) || !profileAllowsStage(profile, progress) || activeProgress.currentProgress === progress) return;
    if (hasUnsavedChanges) { setFeedback("请先保存当前修改，并上传或移除待上传附件，再调整阶段", "warning"); return; }
    setStageCorrection({ taskId: task.id, targetId: activeTargetId, platformLabel: platformLabel(activeTarget.platform), fromLabel: taskProgressLabel(board, activeProgress, profile), toLabel: profile.stages.find(stage => stage.id === progress)!.label, progress, expectedUpdatedAt: task.updatedAt });
  };
  const stageCorrected = (updated: ReleaseCandidate) => {
    loadTask(updated, activeTargetId);
    setStageCorrection(undefined);
    store.updateTask(updated);
    void refreshAfter("平台阶段已调整，调整原因已记录");
  };

  const save = async (previewNotification = false) => {
    if (!canEdit || !task || !draft || busy || busyRef.current || !dirty) return;
    setValidateFields(true);
    if (canConfigure && !draft.title.trim()) {
      setFeedback(""); titleInputRef.current?.focus(); return;
    }
    const peopleChanged = canConfigure && JSON.stringify(draft.assignees) !== JSON.stringify(task.assignees);
    if (activeTargetId && statusEnabled && draft.progressStatus === "paused" && !draft.blockers.trim()) {
      setFeedback(""); setView("execute"); setFocusBlockers(true); return;
    }
    busyRef.current = true; setBusy(true); setSaving(true);
    try {
      const targetIdForSave = activeTargetId || undefined;
      const canSaveStatus = statusEnabled && Boolean(targetIdForSave) && activeProgress && (
        draft.progressStatus !== activeProgress.progressStatus
        || draft.progressPercent !== (activeProgress.progressPercent ?? (activeProgress.progressStatus === "completed" ? 100 : 0))
        || draft.blockers !== activeProgress.blockers.join("；")
      );
      const updated = await requestJson<ReleaseCandidate>(`/api/v1/management/tasks/${encodeURIComponent(task.id)}`, { method: "PATCH", body: JSON.stringify({ targetId: targetIdForSave,
        expectedUpdatedAt: revision,
        ...(canConfigure && draft.title.trim() !== task.title ? { title: draft.title.trim() } : {}),
        ...(canConfigure && draft.priority !== task.priority ? { priority: draft.priority } : {}),
        ...(canConfigure && draft.taskType !== task.taskType ? { taskType: draft.taskType } : {}),
        ...(canSaveStatus ? { progressStatus: draft.progressStatus, progressPercent: draft.progressPercent, blockers: draft.blockers.split(/[；;\n]/).map(value => value.trim()).filter(Boolean) } : {}),
        ...(peopleChanged ? { assignees: draft.assignees } : {}),
        ...(draft.plannedCompletionDate !== (task.plannedCompletionDate ?? "") ? { plannedCompletionDate: draft.plannedCompletionDate } : {}),
        ...(draft.actualCompletionDate !== (task.actualCompletionDate ?? "") ? { actualCompletionDate: draft.actualCompletionDate } : {}),
        requirement, ...(profile.testing ? { submissions, testing } : {}),
        ...(profile.selfTesting ? { selfTesting } : {}),
      }) });
      loadTask(updated, activeTargetId);
      store.updateTask(updated);
      await refreshAfter(canConfigure && (draft.title.trim() !== task.title || draft.priority !== task.priority || draft.taskType !== task.taskType) ? "任务信息已保存" : "任务状态已保存");
      if (previewNotification) setNotificationOpen(true);
    } catch (error) { setFeedback(error instanceof Error ? error.message : "保存失败，请重试", "error"); }
    finally { busyRef.current = false; setBusy(false); setSaving(false); }
  };

  const advance = async () => {
    if (!canProgress || !task || !activeTargetId || busy || busyRef.current || hasUnsavedChanges || platformAdvanceState(task, activeTargetId, profile).reason) return;
    busyRef.current = true; setBusy(true); setFeedback("推进中…", "busy");
    try {
      const updated = await requestJson<ReleaseCandidate>(`/api/v1/management/tasks/${encodeURIComponent(task.id)}/advance`, { method: "POST", body: JSON.stringify({ expectedUpdatedAt: task.updatedAt, targetId: activeTargetId }) });
      loadTask(updated, activeTargetId);
      store.updateTask(updated);
      if (updated.targetProgress?.[activeTargetId]?.currentProgress === "release-flow" && updated.targetProgress[activeTargetId]!.releaseState === "report-preparation") {
        await refreshAfter("当前平台已完成内测，主责可生成报告并申请签发");
      } else if (updated.targetProgress?.[activeTargetId]?.releaseState === "launched") {
        await refreshAfter("当前平台已确认上线");
      } else {
        await refreshAfter("当前平台已推进至下一阶段");
      }
    } catch (error) { setFeedback(error instanceof Error ? error.message : "推进失败，请重试", "error"); }
    finally { busyRef.current = false; setBusy(false); }
  };

  const upload = async (kind: AttachmentKind) => {
    const queue = fileQueues[kind];
    const config = attachmentTypes[kind];
    if (!canEdit || !task || busy || busyRef.current || (kind !== "requirement" && !activeTargetId)) return;
    if (!queue.length) return;
    busyRef.current = true; setBusy(true); setFeedback("上传中…", "busy");
    let completed = 0;
    try {
      for (const file of queue) {
        const data = new FormData(); data.append("attachment", file);
        data.append("category", config.category);
        if (kind !== "requirement" && activeTargetId) data.append("targetId", activeTargetId);
        const updated = await requestJson<ReleaseCandidate>(`/api/v1/management/tasks/${encodeURIComponent(task.id)}/attachment`, { method: "POST", body: data });
        // Uploading an attachment also advances the task revision. Keep the
        // editor on the version returned by the server so the next save does
        // not submit the revision captured before the upload.
        syncTaskRevision(updated);
        store.updateTask(updated);
        completed++;
        setFileQueues(value => ({ ...value, [kind]: value[kind].filter(item => item !== file) }));
      }
      await refreshAfter(`${config.pageLabel}已上传${completed > 1 ? `（${completed} 个）` : ""}`);
    } catch (error) { setFeedback(completed ? `已上传 ${completed}/${queue.length} 个，${error instanceof Error ? error.message : "后续上传失败"}` : (error instanceof Error ? error.message : "上传失败，请稍后重试"), "error"); }
    finally { busyRef.current = false; setBusy(false); }
  };

  const close = async () => {
    if (busy) return;
    if (hasUnsavedChanges && !(await feedback.confirm("关闭任务详情？", "未保存的修改和未上传的文件将被丢弃", "放弃并关闭"))) return;
    onClose();
  };

  const discardRemovedPlatformDraft = async () => {
    if (!task || busy || !await feedback.confirm("重新载入任务？", "所选平台已被移除。放弃本地未保存的修改和未上传附件，载入当前任务内容。", "放弃并重新载入")) return;
    loadTask(task, "");
    setFileQueues({ submission: [], plan: [], requirement: [] });
    setPlatformRemoved(false); setFeedback("已载入当前任务，请重新选择平台");
  };

  const reloadRemote = async () => {
    if (!task || busy || !await feedback.confirm("载入最新任务？", "此任务已有新的修改。载入后会放弃当前未保存内容和待上传附件。", "放弃并载入")) return;
    loadTask(task, activeTargetId);
    setFileQueues({ submission: [], plan: [], requirement: [] });
    setFeedback("已载入最新任务");
  };
  if (!task || !draft) return null;
  const updatePage = (kind: Library, page: number) => setPages(value => ({ ...value, [kind]: page }));
  const reportPreparing = activeProgress?.currentProgress === "release-flow" && activeProgress.releaseState === "report-preparation";
  const releaseWaiting = activeProgress?.currentProgress === "release-flow" && activeProgress.releaseState === "pending-signature";
  const releaseReady = activeProgress?.currentProgress === "release-flow" && activeProgress.releaseState === "pending-release";
  const releaseLaunched = activeProgress?.currentProgress === "release-flow" && activeProgress.releaseState === "launched";
  const advancement = platformAdvanceState(task, activeTargetId, profile);
  const advanceDisabled = !activeTarget || !activeProgress || !canProgress || controlsBusy || hasUnsavedChanges || Boolean(advancement.reason);
  const readOnlyReason = taskReadOnlyReason(user, task, board.personnel ?? []);
  const advanceTitle = !activeTarget ? "请在任务摘要中选择平台" : progressOwnerIssue ? progressOwnerIssue : !canProgress ? canEdit ? "提测确认和上线由管理员操作；任务主责可推进业务执行阶段" : readOnlyReason : hasUnsavedChanges ? "请先保存修改并处理待上传附件" : advancement.reason ?? `仅推进 ${platformLabel(activeTarget.platform)}`;
  const nextStage = profile.stages[profile.stages.findIndex(stage => stage.id === activeProgress?.currentProgress) + 1];
  const platformSelector = <DetailPlatformEntries targets={taskTargets} selectedId={activeTargetId} disabled={controlsBusy} onSelect={selectPlatform} />;
  const platformPrompt = <DetailPlatformPrompt />;
  const metadataFields = [draft.title.trim() !== task.title ? "名称" : "", draft.priority !== task.priority ? "优先级" : "", draft.taskType !== task.taskType ? "任务类型" : ""].filter(Boolean);
  const metadataChanged = metadataFields.length > 0;
  const affectedReports = profile.reports && metadataChanged ? taskTargets.filter(target => {
    const progress = task.targetProgress?.[target.id];
    return progress?.currentProgress === "release-flow" && (progress.releaseState === "pending-signature" || progress.releaseState === "pending-release");
  }).map(target => platformLabel(target.platform)) : [];
  const reportWarning = canConfigure && affectedReports.length
    ? `保存${metadataFields.join("、")}修改后，${affectedReports.join("、")}将退回报告准备，需重新生成报告并申请签发。请先保存任务。` : "";
  const taskNotice = deleted ? "任务已被删除，当前内容仅供查看"
    : readError ? "详情刷新失败，重新载入后可继续编辑"
    : task.archivedAt ? "任务已归档，仅供查看"
    : platformRemoved ? hasUnsavedChanges ? "所选平台已移除，当前草稿已保留" : "所选平台已移除，请重新选择"
    : remoteChanged ? "此任务已有新修改，当前草稿已保留"
    : "";
  const noticeKind: DetailFeedbackKind = deleted || readError ? "error" : task.archivedAt ? "info" : remoteChanged || platformRemoved ? "warning" : "info";
  const noticeLabel = deleted ? "已删除" : readError ? "读取失败" : task.archivedAt ? "已归档" : platformRemoved ? "平台已移除"
    : remoteChanged ? "有新修改" : "";
  const reloadNotice = readError ? () => void store.refreshDetail()
    : platformRemoved && hasUnsavedChanges ? () => void discardRemovedPlatformDraft()
    : remoteChanged ? () => void reloadRemote() : undefined;
  const advanceLabel = !activeTarget ? "请先选择平台" : reportPreparing ? "报告准备" : releaseWaiting ? "待签发" : releaseReady ? "确认已上线" : releaseLaunched ? "已上线" : nextStage?.id === "release-flow" ? profile.reports ? "完成内测" : profile.testing ? "完成测试，待发布" : "完成自测，待发布" : `推进至${nextStage?.shortLabel ?? "下一阶段"}`;
  return <><Dialog id="evidence-modal" titleId="evidence-title" className={`evidence-dialog${activeProgress ? " has-platform-progress" : ""}`} backdropClassName="evidence-modal" initialFocus={closeRef} returnFocus={returnFocus.current} onClose={() => void close()}>
    <TaskDetailHeader task={task} project={project}
      typeEditor={{ value: draft.taskType, canEdit: canConfigure, onChange: taskType => updateDraft({ taskType }) }}
      titleEditor={{ value: draft.title, canEdit: canConfigure, disabled: busy, invalid: canConfigure && !draft.title.trim(), inputRef: titleInputRef,
        onChange: title => updateDraft({ title }) }}
      notice={taskNotice} noticeLabel={noticeLabel} noticeKind={noticeKind} onReload={reloadNotice}
      reportEntry={reportEntry} reportWarning={reportWarning} showReports={profile.reports} busy={busy} closeRef={closeRef}
      onClose={() => void close()} onReports={() => window.open(reportWorkspaceUrl(task.id, undefined, hasUnsavedChanges), "_blank", "noopener,noreferrer")} />
    {activeProgress && <TaskDetailRoute stages={profile.stages} progress={activeProgress} />}
    <DetailNavigation selfTesting={profile.selfTesting} testing={profile.testing} active={view} busy={busy} counts={{ requirement: requirementAttachments.length, files: activeTargetId ? submissionAttachments.length : 0, plan: activeTargetId ? testingAttachments.length : 0, records: records.length }} onChange={setView} />
    <div className="detail-content" id="stream-body" data-view={view} inert={busy}>
      <DetailPage view="execute" active={view} platformSelector={platformSelector}>
        <div className="detail-summary-fields">
          <div className="detail-summary-group detail-execution-slot detail-platform-surface" data-detail-platform-context={activeTargetId || undefined} data-platform-kind={activeTarget?.platform}>
            {activeTarget && activeProgress ? <DetailProgressFields draft={draft} progressOptions={progressOptions} statusEnabled={statusEnabled} showBlockers={showBlockers}
              blockersInvalid={validateFields && statusEnabled && draft.progressStatus === "paused" && !draft.blockers.trim()} blockersRef={blockersInputRef}
              canCorrect={canCorrectStage && !controlsBusy} canStatus={canEdit && !progressOwnerIssue && !controlsBusy && activeProgress.currentProgress !== "release-flow"}
              onStage={selectStage} onChange={updateDraft} /> : platformPrompt}
          </div>
          <section className="detail-summary-group detail-task-fields" aria-label="任务全局信息">
            {canConfigure ? <DetailPeopleEditor personnel={board.personnel ?? []} value={draft.assignees} disabled={controlsBusy}
              assignment={{ taskId, version: task.updatedAt, savedOwnerId: task.assignees?.ownerId ?? "" }}
              onChange={assignees => updateDraft({ assignees })} /> : <DetailPeople task={task} />}
            <DetailCompletionFields draft={draft} disabled={!canEdit || controlsBusy} priorityDisabled={!canConfigure || controlsBusy} onChange={updateDraft} />
          </section>
        </div>
      </DetailPage>
      <DetailAttachmentPage kind="requirement" active={view} items={requirementAttachments} page={pages.requirement} onPage={page => updatePage("requirement", page)}
        selectedFiles={fileQueues.requirement} disabled={!canEdit || controlsBusy} onFiles={files => setFiles("requirement", files)} onUpload={() => void upload("requirement")}>
        <RequirementFields value={requirement.summary ?? ""} disabled={!canEdit || controlsBusy} onChange={updateRequirement} />
      </DetailAttachmentPage>
      {activeTarget ? <>{profile.testing && <><DetailAttachmentPage kind="submission" active={view} platformSelector={platformSelector} platform={activeTarget.platform} items={submissionAttachments} page={pages.files} onPage={page => updatePage("files", page)}
        selectedFiles={fileQueues.submission} disabled={!canEdit || controlsBusy} onFiles={files => setFiles("submission", files)} onUpload={() => void upload("submission")}>
        <SubmissionFields value={activeSubmission} disabled={!canEdit || controlsBusy} onChange={updateSubmission} />
      </DetailAttachmentPage>
      <DetailAttachmentPage kind="plan" active={view} platformSelector={platformSelector} platform={activeTarget.platform} items={testingAttachments} page={pages.plan} onPage={page => updatePage("plan", page)}
        selectedFiles={fileQueues.plan} disabled={!canEdit || controlsBusy} onFiles={files => setFiles("plan", files)} onUpload={() => void upload("plan")}>
        <TestingFields value={activeTesting} disabled={!canEdit || controlsBusy}
          systems={compatibilitySystems} target={activeTarget} onChange={updateTesting} onToggleVersion={toggleCompatibilityVersion} />
      </DetailAttachmentPage>
      </>}
      {profile.selfTesting && <DetailPage view="self-test" active={view} platformSelector={platformSelector} platform={activeTarget.platform}>
        <SelfTestingFields value={selfTesting[activeTargetId]?.content ?? ""} disabled={!canEdit || controlsBusy} onChange={updateSelfTesting} />
      </DetailPage>}
      </> : (["files", "plan", "self-test"] as const).filter(page => page === "self-test" ? profile.selfTesting : profile.testing).map(pageView => <DetailPage key={pageView} view={pageView} active={view} platformSelector={platformSelector}>{platformPrompt}</DetailPage>)}
      <DetailPage label={profile.selfTesting ? "阶段记录" : undefined} view="records" active={view} platformSelector={platformSelector} platform={activeTarget?.platform} footer={<DetailPager kind="records" count={records.length}
        page={pages.records} onPage={page => updatePage("records", page)} />}>
        <DetailList kind="records" listId="records" items={records} page={pages.records}
          emptyTitle={profile.selfTesting ? "还没有阶段记录" : "还没有阶段证据记录"} />
      </DetailPage>
    </div>
    <TaskDetailFooter message={message} kind={messageKind} sequence={feedbackSequence} progressHint={advanceDisabled || releaseWaiting ? releaseWaiting ? "通过上方测试报告入口查看和签发报告" : advanceTitle : undefined}
      busy={busy} saving={saving} dirty={dirty} canSave={canEdit} canNotify={!deleted && view === "execute" && permissions.includes("management:read")}
      onSave={() => void save()} onNotify={() => { if (dirty) void save(true); else setNotificationOpen(true); }}
      progressAction={<button className="detail-button primary" id="advance-stage" type="button" aria-label={activeTarget ? `${platformLabel(activeTarget.platform)} · ${advanceLabel}` : advanceLabel} disabled={advanceDisabled || releaseWaiting} onClick={() => void advance()}>
          {activeTarget && <PlatformIcon platform={activeTarget.platform} />}<span>{advanceLabel}</span>
        </button>} />
  </Dialog>
    {stageCorrection && <StageCorrectionDialog selection={stageCorrection} onSaved={stageCorrected} onClose={() => setStageCorrection(undefined)} />}
    {notificationOpen && <TaskNotificationDialog taskId={taskId} onClose={() => setNotificationOpen(false)} />}
  </>;
}
