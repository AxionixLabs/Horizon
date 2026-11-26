import { TaskNotificationDialog } from "./TaskNotificationDialog.js";
import { useAuth } from "../../app/auth.js";
import { canAdvanceTaskStage, canOperateTask, isTaskAdministrator } from "../../../src/release-testing/task-permissions.js";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PlatformSubmission, PlatformTesting, ReleaseCandidate, RequirementContent, TaskAttachmentSummary, WorkflowBoard } from "../../../src/release-testing/types.js";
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
import { contentFingerprint, draftFor, fingerprint, recordsFor, requirementForEditor, type Draft, type Library, type View } from "./task-detail-model.js";
import { DetailAttachmentPage, DetailNavigation, DetailPage } from "./TaskDetailLayout.js";
import { DetailPeople, DetailPeopleEditor, DetailPlatformEntries, DetailPlatformPrompt, DetailPlatformSelection, DetailProgressFields } from "./TaskDetailSummary.js";
import { TaskDetailFooter } from "./TaskDetailFooter.js";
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
  const task = board.candidates.find(value => value.id === taskId);
  const taskTargets = task ? targetsForTask(board, task) : [];
  const canEdit = canOperateTask(user, task, board.personnel ?? []);
  const canConfigurePlatforms = isTaskAdministrator(user);
  const canConfigurePeople = isTaskAdministrator(user);
  const canDelete = Boolean(user?.roles.includes("super_admin") && permissions.includes("task:delete"));
  const canCorrectStage = Boolean(user?.roles.includes("super_admin") && permissions.includes("task:stage:correct"));
  const [stageCorrection, setStageCorrection] = useState<StageCorrectionSelection>();
  const canStatus = canEdit;
  const canSave = canEdit;
  const canUpload = canEdit;
  const closeRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const initialTargetId = task?.linkedTargets.includes(focusedTarget) ? focusedTarget : taskTargets[0]?.id ?? "";
  const [selectedTargetId, setSelectedTargetId] = useState(initialTargetId);
  const [draft, setDraft] = useState<Draft | undefined>(() => task ? draftFor(task, selectedTargetId) : undefined);
  const [baseline, setBaseline] = useState(() => task ? fingerprint(draftFor(task, selectedTargetId)) : "");
  const draftRevision = useRef(task?.updatedAt);
  const [requirement, setRequirement] = useState<RequirementContent>(() => requirementForEditor(task?.requirement));
  const [submissions, setSubmissions] = useState<Record<string, PlatformSubmission>>(() => task?.submissions ?? {});
  const [testing, setTesting] = useState<Record<string, PlatformTesting>>(() => task?.testing ?? {});
  const [contentBaseline, setContentBaseline] = useState(() => contentFingerprint({ requirement: requirementForEditor(task?.requirement), submissions: task?.submissions ?? {}, testing: task?.testing ?? {} }));
  const [view, setView] = useState<View>("execute");
  const [platformRemoved, setPlatformRemoved] = useState(false);
  const activeTargetId = task?.linkedTargets.includes(selectedTargetId) ? selectedTargetId : "";
  const [pages, setPages] = useState<Record<Library, number>>({ records: 0, files: 0, plan: 0, requirement: 0 });
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [planFiles, setPlanFiles] = useState<File[]>([]);
  const [requirementFiles, setRequirementFiles] = useState<File[]>([]);
  const [notificationOpen, setNotificationOpen] = useState(false);
  const reportEntry = useTaskReportEntry(taskId, task?.updatedAt, () => store.refresh());
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [message, setMessage] = useState(selectedTargetId ? "修改后点击保存，仅更新当前平台进度" : "请选择平台后操作进度");
  const [messageKind, setMessageKind] = useState<"" | "error">("");
  const dirty = Boolean(draft && (fingerprint(draft) !== baseline || contentFingerprint({ requirement, submissions, testing }) !== contentBaseline));
  const reportUnsaved = dirty || Boolean(selectedFiles.length || planFiles.length || requirementFiles.length);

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
    const next = draftFor(task, activeTargetId);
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
  }, [task, dirty, busy, activeTargetId]);
  // 平台被移除后清空选择；重新加入也必须由用户再次选择。
  useEffect(() => {
    if (selectedTargetId && !activeTargetId) {
      setSelectedTargetId("");
      setPlatformRemoved(true);
      setMessage("所选平台已移除，请重新选择");
    }
  }, [selectedTargetId, activeTargetId]);

  const project = task ? board.projects.find(value => value.id === task.projectId) : undefined;
  const allowedTargetIds = new Set(project?.targets ?? []);
  // The summary can edit the full project platform list; execution pages only use platforms selected on this task.
  const targets = board.targets.filter(target => (target.enabled && allowedTargetIds.has(target.id)) || Boolean(task?.linkedTargets.includes(target.id)));
  const files = board.attachments.filter(value => value.candidateId === taskId);
  const requirementAttachments = files.filter(value => value.category === "requirement");
  const progressOptions: SelectOption[] = board.stages.map(stage => ({ value: stage.id, label: taskProgressLabel(board, { currentProgress: stage.id, releaseState: task?.targetProgress?.[activeTargetId]?.releaseState }), disabled: !isCorrectableProgress(stage.id) }));
  const statusEnabled = Boolean(task?.targetProgress?.[activeTargetId] && draft && supportsProgressStatus(draft.progress));
  const showBlockers = Boolean(draft?.blockers.trim()) || (statusEnabled && (draft?.progressStatus === "paused" || draft?.progressStatus === "blocked"));

  const updateDraft = (change: Partial<Draft>) => setDraft(value => value ? { ...value, ...change } : value);
  const activeTarget = taskTargets.find(target => target.id === activeTargetId);
  const activeProgress = task?.targetProgress?.[activeTargetId];
  const canProgress = canEdit && canAdvanceTaskStage(user, activeProgress?.currentProgress);
  const records = task && activeProgress ? recordsFor(board, task, activeProgress, activeTargetId) : [];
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
  const selectPlatform = (targetId: string) => {
    if (!task || busy || busyRef.current || targetId === activeTargetId || !task.linkedTargets.includes(targetId)) return;
    if (reportUnsaved) { setFeedback("请先保存修改，并上传或移除待上传附件，再切换平台", true); return; }
    const next = draftFor(task, targetId);
    draftRevision.current = task.updatedAt;
    setDraft(next); setBaseline(fingerprint(next));
    setSelectedTargetId(targetId);
    setPlatformRemoved(false);
    setPages(value => ({ ...value, records: 0, files: 0, plan: 0 }));
    setFeedback("修改后点击保存，仅更新当前平台进度");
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
  };

  const save = async (previewNotification = false) => {
    if (!canSave || !task || !draft || busy || busyRef.current || !dirty) return;
    const peopleChanged = canConfigurePeople && JSON.stringify(draft.assignees) !== JSON.stringify(task.assignees);
    if (peopleChanged && !draft.assignees?.ownerId) { setFeedback("请选择任务主责", true); document.querySelector<HTMLButtonElement>("#detail-owner-select .custom-select-trigger")?.focus(); return; }
    if (activeTargetId && statusEnabled && draft.progressStatus === "paused" && !draft.blockers.trim()) { setFeedback("暂停状态必须填写阻塞说明", true); return; }
    busyRef.current = true; setBusy(true); setFeedback("保存中…");
    try {
      const targetIdForSave = activeTargetId && draft.linkedTargets.includes(activeTargetId) ? activeTargetId : undefined;
      const canSaveStatus = canStatus && statusEnabled && Boolean(targetIdForSave);
      const updated = await requestJson<ReleaseCandidate>(`/api/v1/management/tasks/${encodeURIComponent(task.id)}`, { method: "PATCH", body: JSON.stringify({ targetId: targetIdForSave,
        expectedUpdatedAt: draftRevision.current,
        ...(canSaveStatus ? { progressStatus: draft.progressStatus, progressPercent: draft.progressPercent, blockers: draft.blockers.split(/[；;\n]/).map(value => value.trim()).filter(Boolean) } : {}),
        ...(canConfigurePlatforms ? { linkedTargets: draft.linkedTargets } : {}),
        ...(peopleChanged ? { assignees: draft.assignees } : {}),
        ...(canEdit ? { requirement, submissions, testing } : {}),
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
    if (!task || busy || busyRef.current || !canDelete) return;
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
    if (!canProgress || !task || !activeTargetId || busy || busyRef.current || reportUnsaved || platformAdvanceState(task, activeTargetId).reason) return;
    busyRef.current = true; setBusy(true); setFeedback("推进中…");
    try {
      const updated = await requestJson<ReleaseCandidate>(`/api/v1/management/tasks/${encodeURIComponent(task.id)}/advance`, { method: "POST", body: JSON.stringify({ expectedUpdatedAt: task.updatedAt, targetId: activeTargetId }) });
      const next = draftFor(updated, activeTargetId);
      setDraft(next); setBaseline(fingerprint(next));
      store.updateBoard(value => ({ ...value, candidates: value.candidates.map(candidate => candidate.id === updated.id ? updated : candidate) }));
      if (updated.targetProgress?.[activeTargetId]?.currentProgress === "release-flow" && updated.targetProgress[activeTargetId]!.releaseState === "pending-signature") {
        await refreshAfter("当前平台已进入待签发，可通过上方测试报告入口生成报告");
      } else if (updated.targetProgress?.[activeTargetId]?.releaseState === "launched") {
        await refreshAfter("当前平台已确认上线");
      } else {
        await refreshAfter("当前平台已推进至下一阶段");
      }
    } catch (error) { setFeedback(error instanceof Error ? error.message : "推进失败，请重试", true); }
    finally { busyRef.current = false; setBusy(false); }
  };

  const upload = async (kind: "submission" | "plan" | "requirement") => {
    const queue = kind === "plan" ? planFiles : kind === "requirement" ? requirementFiles : selectedFiles;
    if (!canUpload || !task || busy || busyRef.current || (kind !== "requirement" && !activeTargetId)) return;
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

  const discardRemovedPlatformDraft = async () => {
    if (!task || busy || !await feedback.confirm("重新载入任务？", "所选平台已被移除。放弃本地未保存的修改和未上传附件，载入当前任务内容。", "放弃并重新载入")) return;
    const next = draftFor(task);
    const nextRequirement = requirementForEditor(task.requirement);
    const nextSubmissions = task.submissions ?? {};
    const nextTesting = task.testing ?? {};
    draftRevision.current = task.updatedAt;
    setDraft(next); setBaseline(fingerprint(next));
    setRequirement(nextRequirement); setSubmissions(nextSubmissions); setTesting(nextTesting);
    setContentBaseline(contentFingerprint({ requirement: nextRequirement, submissions: nextSubmissions, testing: nextTesting }));
    setSelectedFiles([]); setPlanFiles([]); setRequirementFiles([]);
    setPlatformRemoved(false); setFeedback("已载入当前任务，请重新选择平台");
  };

  if (!task || !draft) return null;
  const updatePage = (kind: Library, page: number) => setPages(value => ({ ...value, [kind]: page }));
  const releaseWaiting = activeProgress?.currentProgress === "release-flow" && activeProgress.releaseState === "pending-signature";
  const releaseReady = activeProgress?.currentProgress === "release-flow" && activeProgress.releaseState === "pending-release";
  const releaseLaunched = activeProgress?.currentProgress === "release-flow" && activeProgress.releaseState === "launched";
  const advancement = platformAdvanceState(task, activeTargetId);
  const advanceDisabled = !canProgress || busy || reportUnsaved || Boolean(advancement.reason);
  const advanceTitle = !canProgress ? canEdit ? "提测确认和上线由管理员操作；任务主责可推进至待签发并生成报告" : "只有管理员和当前任务主责可以推进" : reportUnsaved ? "请先保存修改并处理待上传附件" : advancement.reason ?? `仅推进 ${activeTarget ? platformLabel(activeTarget.platform) : "当前平台"}`;
  const nextStage = board.stages[board.stages.findIndex(stage => stage.id === activeProgress?.currentProgress) + 1];
  const platformSelector = <DetailPlatformEntries targets={taskTargets} selectedId={activeTargetId} disabled={busy} onSelect={selectPlatform} />;
  const platformPrompt = <DetailPlatformPrompt onReload={platformRemoved && reportUnsaved ? () => void discardRemovedPlatformDraft() : undefined} />;
  const advanceLabel = releaseWaiting ? "待签发" : releaseReady ? "确认已上线" : releaseLaunched ? "已上线" : nextStage?.id === "release-flow" ? "推进至待签发" : `推进至${nextStage?.shortLabel ?? "下一阶段"}`;
  return <><Dialog id="evidence-modal" titleId="evidence-title" className={`evidence-dialog${activeProgress ? " has-platform-progress" : ""}`} backdropClassName="evidence-modal" initialFocus={closeRef} returnFocus={returnFocus.current} onClose={() => void close()}>
    <TaskDetailHeader task={task} project={project}
      reportEntry={reportEntry} busy={busy} closeRef={closeRef}
      onClose={() => void close()} onReports={() => window.open(reportWorkspaceUrl(task.id, undefined, reportUnsaved), "_blank", "noopener,noreferrer")} />
    {activeProgress && <TaskDetailRoute stages={board.stages} progress={activeProgress} />}
    <DetailNavigation active={view} showSettings={canConfigurePlatforms} counts={{ requirement: requirementAttachments.length, files: activeTargetId ? submissionAttachments.length : 0, plan: activeTargetId ? testingAttachments.length : 0, records: records.length }} onChange={setView} />
    <div className="detail-content" id="stream-body" data-view={view}>
      <DetailPage view="execute" active={view} platformSelector={platformSelector}>
        <div className="detail-summary-fields">
          <div className="detail-execution-slot" data-detail-platform-context={activeTargetId || undefined}>
            {activeTarget && activeProgress ? <DetailProgressFields draft={draft} progressOptions={progressOptions} statusEnabled={statusEnabled} showBlockers={showBlockers}
              canCorrect={canCorrectStage && !busy} canStatus={canStatus && !busy && activeProgress.currentProgress !== "release-flow"}
              onStage={selectStage} onChange={updateDraft} /> : platformPrompt}
          </div>
          {canConfigurePeople ? <DetailPeopleEditor personnel={board.personnel ?? []} value={draft.assignees} disabled={busy}
            onChange={assignees => updateDraft({ assignees })} /> : <DetailPeople task={task} />}
        </div>
      </DetailPage>
      <DetailAttachmentPage kind="requirement" active={view} items={requirementAttachments} page={pages.requirement} onPage={page => updatePage("requirement", page)}
        selectedFiles={requirementFiles} disabled={!canUpload || busy} onFiles={setRequirementFiles} onUpload={() => void upload("requirement")}>
        <RequirementFields value={requirement.summary ?? ""} disabled={!canEdit || busy}
          onChange={summary => setRequirement({ source: "text", summary, updatedAt: new Date().toISOString() })} />
      </DetailAttachmentPage>
      {activeTarget ? <><DetailAttachmentPage kind="submission" active={view} platformSelector={platformSelector} items={submissionAttachments} page={pages.files} onPage={page => updatePage("files", page)}
        selectedFiles={selectedFiles} disabled={!canUpload || busy} onFiles={setSelectedFiles} onUpload={() => void upload("submission")}>
        <SubmissionFields value={activeSubmission} disabled={!canEdit || busy || !activeTargetId} onChange={updateSubmission} />
      </DetailAttachmentPage>
      <DetailAttachmentPage kind="plan" active={view} platformSelector={platformSelector} items={testingAttachments} page={pages.plan} onPage={page => updatePage("plan", page)}
        selectedFiles={planFiles} disabled={!canUpload || busy} onFiles={setPlanFiles} onUpload={() => void upload("plan")}>
        <TestingFields value={activeTesting} disabled={!canEdit || busy || !activeTargetId}
          systems={compatibilitySystems} target={activeTarget} onChange={updateTesting} onToggleVersion={toggleCompatibilityVersion} />
      </DetailAttachmentPage>
      <DetailPage view="records" active={view} platformSelector={platformSelector} footer={<DetailPager kind="records" count={records.length}
        page={pages.records} onPage={page => updatePage("records", page)} />}>
        <DetailList kind="records" listId="records" items={records} page={pages.records}
          emptyTitle="还没有阶段证据记录" />
      </DetailPage>
      </> : (["files", "plan", "records"] as const).map(pageView => <DetailPage key={pageView} view={pageView} active={view} platformSelector={platformSelector}>{platformPrompt}</DetailPage>)}
      {canConfigurePlatforms && <DetailPage view="settings" active={view}>
        <DetailPlatformSelection targets={targets} selectedIds={draft.linkedTargets} disabled={busy} onChange={linkedTargets => updateDraft({ linkedTargets })} />
      </DetailPage>}
    </div>
    <TaskDetailFooter message={activeTarget ? `${platformLabel(activeTarget.platform)} · ${message}` : message} error={messageKind === "error"}
      busy={busy} dirty={dirty} canSave={canSave} canNotify={view === "execute" && permissions.includes("management:read")} canDelete={canDelete}
      onSave={() => void save()} onNotify={() => { if (dirty) void save(true); else setNotificationOpen(true); }} onDelete={() => void deleteTask()}
      progressAction={activeTarget && view === "execute" ? <button className="detail-button" id="advance-stage" type="button" aria-label={`${platformLabel(activeTarget.platform)} · ${advanceLabel}`} disabled={advanceDisabled || releaseWaiting} title={releaseWaiting ? "通过上方测试报告入口生成、查看和签发报告" : advanceTitle} onClick={() => void advance()}>
          <PlatformIcon platform={activeTarget.platform} /><span>{advanceLabel}</span>
        </button> : undefined} />
  </Dialog>
    {stageCorrection && <StageCorrectionDialog selection={stageCorrection} onSaved={stageCorrected} onClose={() => setStageCorrection(undefined)} />}
    {notificationOpen && <TaskNotificationDialog taskId={taskId} onClose={() => setNotificationOpen(false)} />}
  </>;
}
