import { TaskNotificationDialog } from "./TaskNotificationDialog.js";
import { useAuth } from "../../app/auth.js";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CompatibilitySystem, CompatibilityVersion, EvidenceRecord, PlatformProgress, PlatformSubmission, PlatformTesting, ReleaseCandidate, RequirementContent, TaskAttachmentSummary, WorkflowBoard, WorkflowProgress, WorkflowProgressStatus } from "../../../src/release-testing/types.js";
import { isCorrectableProgress, supportsProgressStatus, WORKFLOW_PROGRESS_LABELS } from "../../../src/release-testing/types.js";
import { workflowAdvanceState } from "../../../src/release-testing/workflow.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { Dialog } from "../../shared/Dialog.js";
import { PlatformIcon, ProjectLogo } from "../../shared/BrandIcon.js";
import { requestJson } from "../../shared/api.js";
import { FilePicker } from "../../shared/FilePicker.js";
import { Select, type SelectOption } from "../../shared/Select.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import type { BoardStore } from "./board-store.js";
import { taskProgressLabel, targetsForTask } from "./board-model.js";
import { ProgressControl } from "./ProgressControl.js";
import { useTaskReport } from "./use-task-report.js";
import { TaskReportAction } from "./TaskReportAction.js";
import { Icon } from "../../shared/Icon.js";
import { TASK_PERSON_LABELS } from "./task-labels.js";
import { StageCorrectionDialog, type StageCorrectionSelection } from "./StageCorrectionDialog.js";
import "./task-detail.css";
import "./task-report.css";

interface Props {
  board: WorkflowBoard;
  store: BoardStore;
  taskId: string;
  focusedTarget?: string;
  onClose: () => void;
}

interface Draft {
  progress: WorkflowProgress;
  progressStatus: WorkflowProgressStatus;
  progressPercent: number;
  blockers: string;
  linkedTargets: string[];
}

type Library = "records" | "files" | "plan";
type View = "execute" | "requirement" | Library;
type DetailRecord = { kind: EvidenceRecord["kind"] | "stage" | "current-stage" | "correction"; title: string; meta: string; date?: string };
const compatibilityAssets = import.meta.glob<string>("../../assets/compatibility/*", { eager: true, query: "?url", import: "default" });

function contentFingerprint(value: { requirement: RequirementContent; submissions: Record<string, PlatformSubmission>; testing: Record<string, PlatformTesting> }) {
  return JSON.stringify(value);
}

function compatibilityVersionAsset(system: CompatibilitySystem, version: CompatibilityVersion) {
  const slug = version.label.trim().toLocaleLowerCase().replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "version";
  return compatibilityAssets[`../../assets/compatibility/${system.id}-${slug}.png`];
}

const pageSizes: Record<Library, number> = { records: 7, files: 6, plan: 6 };

function dateLabel(value?: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return "";
  return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value));
}

function requirementForEditor(value?: RequirementContent): RequirementContent {
  const summary = value?.summary?.trim() ?? "";
  const sourceUrl = value?.sourceUrl?.trim() ?? "";
  const content = summary && sourceUrl && !summary.includes(sourceUrl) ? `${summary}\n${sourceUrl}` : summary || sourceUrl;
  return { source: "text", ...(content ? { summary: content } : {}), ...(value?.updatedAt ? { updatedAt: value.updatedAt } : {}) };
}

function draftFor(task: ReleaseCandidate, targetId = ""): Draft {
  const progress = targetId ? task.targetProgress?.[targetId] ?? task : task;
  return { progress: progress.currentProgress, progressStatus: progress.progressStatus, progressPercent: progress.progressPercent ?? (progress.progressStatus === "completed" ? 100 : 0), blockers: progress.blockers.join("；"), linkedTargets: [...task.linkedTargets] };
}

function fingerprint(draft: Draft) {
  return JSON.stringify({ ...draft, linkedTargets: [...draft.linkedTargets].sort() });
}

function recordsFor(board: WorkflowBoard, task: ReleaseCandidate, platformProgress: Pick<ReleaseCandidate, "currentProgress" | "checkpoints"> | PlatformProgress = task, targetId = ""): DetailRecord[] {
  const stages: DetailRecord[] = board.stages.filter(stage => stage.selectable !== false && (platformProgress.checkpoints[stage.id]?.status === "passed" || stage.id === platformProgress.currentProgress)).reverse().map(stage => ({
    kind: stage.id === platformProgress.currentProgress ? "current-stage" as const : "stage" as const,
    title: stage.label,
    meta: stage.id === platformProgress.currentProgress ? "当前阶段" : "阶段已完成",
    date: platformProgress.checkpoints[stage.id]?.decidedAt,
  }));
  const corrections: DetailRecord[] = (task.stageCorrections ?? []).filter(value => value.targetId === targetId).reverse().map(value => ({
    kind: "correction", title: `阶段调整：${taskProgressLabel(board, value.before)} → ${WORKFLOW_PROGRESS_LABELS[value.progress]}`,
    meta: `${value.actor.displayName} · ${value.reason}`, date: value.createdAt,
  }));
  return corrections.concat(stages, board.evidence.filter(value => value.candidateId === task.id).map(value => ({ kind: value.kind, title: value.title, meta: `${board.stages.find(stage => stage.id === value.stage)?.label ?? value.stage} · 证据`, date: value.createdAt })));
}

function DetailIcon({ kind = "file" }: { kind?: "file" | "stage" | "current-stage" }) {
  return <svg className="detail-icon" viewBox="0 0 24 24" aria-hidden="true"><path d={kind === "stage" ? "m5 12 4 4L19 6" : kind === "current-stage" ? "M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm0 5v2l1.5 1.5" : "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5"} /></svg>;
}

function FileList({ kind, listId = kind, items, page, onPage, emptyTitle, ariaLabel }: { kind: "files" | "records"; listId?: string; items: Array<TaskAttachmentSummary | DetailRecord>; page: number; onPage: (page: number) => void; emptyTitle: string; ariaLabel?: string }) {
  const size = pageSizes[kind];
  const total = Math.max(1, Math.ceil(items.length / size));
  const rows = items.slice(page * size, page * size + size);
  return <>
    <div className="detail-records" id={`detail-${listId}`}>
      {rows.length ? rows.map((value, index) => {
        const file = kind === "files" ? value as TaskAttachmentSummary : undefined;
        const record = kind === "records" ? value as DetailRecord : undefined;
        return <div className="detail-record" key={file?.id ?? `${record?.title}-${record?.date}-${index}`}>
          <DetailIcon kind={record?.kind === "stage" ? "stage" : record?.kind === "current-stage" ? "current-stage" : "file"} />
          <div>{file ? <a href={`/api/v1/management/task-attachments/${encodeURIComponent(file.id)}`} title={file.fileName}>{file.fileName}</a> : <strong title={record?.title}>{record?.title}</strong>}<small title={record?.meta}>{file ? `${Math.ceil(file.size / 1024)} KB` : record?.meta}{(file?.createdAt || record?.date) ? ` · ${dateLabel(file?.createdAt || record?.date)}` : ""}</small></div>
        </div>;
      }) : <div className="detail-empty"><strong>{emptyTitle}</strong><span>{kind === "files" ? "附件可选，阶段推进不受影响" : "阶段推进后会在这里保留记录"}</span></div>}
    </div>
    <div className="detail-pager"><button type="button" data-detail-list={listId} data-detail-page="-1" aria-label={ariaLabel ? `上一页${ariaLabel}` : kind === "files" ? "上一页提测内容" : "上一页记录"} disabled={page === 0} onClick={() => onPage(Math.max(0, page - 1))}>‹</button><span>{page + 1} / {total} 页 · 共 {items.length} 条</span><button type="button" data-detail-list={listId} data-detail-page="1" aria-label={ariaLabel ? `下一页${ariaLabel}` : kind === "files" ? "下一页提测内容" : "下一页记录"} disabled={page >= total - 1} onClick={() => onPage(Math.min(total - 1, page + 1))}>›</button></div>
  </>;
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
  const [pages, setPages] = useState<Record<Library, number>>({ records: 0, files: 0, plan: 0 });
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [planFiles, setPlanFiles] = useState<File[]>([]);
  const [requirementFiles, setRequirementFiles] = useState<File[]>([]);
  const [notificationOpen, setNotificationOpen] = useState(false);
  const reportState = useTaskReport(task, true);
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
    if (!report || report.signingBlockedReason || task?.currentProgress !== "release-flow") return;
    const changed = report.approvalState === "signed" ? task.releaseState === "pending-signature" : task.releaseState === "pending-release";
    const key = `${report.id}:${report.reviewRevision ?? 0}:${report.approvalState}`;
    if (!changed || refreshedSignedReport.current === key) return;
    refreshedSignedReport.current = key;
    void store.refresh().catch(() => { setMessage("报告已更新，任务状态刷新失败，请稍后刷新"); setMessageKind("error"); });
  }, [reportState.report, task?.releaseState, task?.currentProgress, store]);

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
  const targetScope = focusedTarget && task?.linkedTargets.includes(focusedTarget) ? focusedTarget : "";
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
  const compatibilitySystems = activeTarget
    ? (board.compatibilityMatrix ?? []).filter(system => system.enabled && system.targetPlatforms.includes(activeTarget.platform)).sort((left, right) => left.sortOrder - right.sortOrder)
    : [];
  const selectedCompatibilityVersionIds = new Set(activeTesting.compatibilityVersionIds ?? []);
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
    if (statusEnabled && draft.progressStatus === "paused" && !draft.blockers.trim()) { setFeedback("暂停状态必须填写阻塞说明", true); return; }
    busyRef.current = true; setBusy(true); setFeedback("保存中…");
    try {
      const targetIdForSave = activeTargetId && draft.linkedTargets.includes(activeTargetId) ? activeTargetId : undefined;
      const canSaveStatus = canStatus && statusEnabled && Boolean(targetIdForSave);
      const updated = await requestJson<ReleaseCandidate>(`/api/v1/management/tasks/${encodeURIComponent(task.id)}`, { method: "PATCH", body: JSON.stringify({ targetId: targetIdForSave,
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
    if (!canProgress || !task || busy || busyRef.current || dirty || (task.currentProgress === "release-flow" && task.releaseState !== "pending-release") || (task.currentProgress === "release-flow" && task.releaseState === "launched")) return;
    busyRef.current = true; setBusy(true); setFeedback("推进中…");
    try {
      const updated = await requestJson<ReleaseCandidate>(`/api/v1/management/tasks/${encodeURIComponent(task.id)}/advance`, { method: "POST", body: JSON.stringify({ expectedUpdatedAt: task.updatedAt }) });
      const next = draftFor(updated, activeTargetId);
      setDraft(next); setBaseline(fingerprint(next));
      store.updateBoard(value => ({ ...value, candidates: value.candidates.map(candidate => candidate.id === updated.id ? updated : candidate) }));
      if (updated.currentProgress === "release-flow" && updated.releaseState === "pending-signature") {
        const pendingFiles = selectedFiles.length || planFiles.length || requirementFiles.length;
        const generated = pendingFiles ? undefined : await reportState.generate();
        await refreshAfter(generated ? "测试报告已生成，请从报告入口查看并签发" : pendingFiles ? "已进入待签发，请先上传或移除待上传附件，再生成报告" : reportState.canGenerate ? "已进入待签发，报告未生成，请从报告入口重试" : "已进入待签发，请有权限的人员生成报告");
      } else if (updated.currentProgress === "release-flow" && updated.releaseState === "launched") {
        await refreshAfter("任务已确认上线");
      } else {
        await refreshAfter("任务已整体推进至下一阶段");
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
  const visibleView = view;
  const activeLibrary = visibleView === "execute" || visibleView === "requirement" ? "records" : visibleView;
  const tab = (value: View, label: string, count?: number, className = "") => <button className={className} id={`detail-${value}-tab`} data-detail-tab={value} role="tab" aria-selected={visibleView === value} type="button" onClick={() => setView(value)} onKeyDown={event => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const tabs = [...(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("[data-detail-tab]") ?? [])];
    const index = tabs.indexOf(event.currentTarget), next = tabs[(index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
    if (!next) return;
    setView(next.dataset.detailTab as View);
    next.focus({ preventScroll: true });
  }}>{label} {count !== undefined && <small id={`detail-${value === "records" ? "record" : value === "files" ? "file" : value === "requirement" ? "requirement" : "plan"}-count`}>{count}</small>}</button>;
  const updatePage = (kind: Library, page: number) => setPages(value => ({ ...value, [kind]: page }));
  const progressView = activeProgress ?? task;
  const overallProgressLabel = taskProgressLabel(board, task);
  const activeIndex = board.stages.findIndex(item => item.id === progressView.currentProgress);
  const route = board.stages.map((stage, index) => {
    const checkpointPassed = progressView.checkpoints[stage.id]?.status === "passed";
    const passed = checkpointPassed;
    const active = stage.id === progressView.currentProgress;
    const next = activeIndex >= 0 && index === activeIndex + 1;
    const blocked = active && progressView.progressStatus === "blocked";
    const connector = index === board.stages.length - 1 ? "" : index < activeIndex ? " is-connector-passed" : index === activeIndex ? blocked ? " is-connector-blocked" : " is-connector-current" : " is-connector-pending";
    return { stage, index, passed, active, next, blocked, connector };
  });
  const releaseStateLabel = progressView.releaseState === "launched" ? "已上线" : progressView.releaseState === "pending-release" ? "待发布" : "待签发";
  const releaseFlowLabel = overallProgressLabel;
  const allPlatformTask = task.linkedTargets.length > 0;
  const releaseWaiting = task.currentProgress === "release-flow" && task.releaseState === "pending-signature";
  const releaseReady = task.currentProgress === "release-flow" && task.releaseState === "pending-release";
  const releaseLaunched = task.currentProgress === "release-flow" && task.releaseState === "launched";
  const advancement = workflowAdvanceState(task);
  const advancingTargetIds = new Set(advancement.current.map(entry => entry.targetId));
  const advancingPlatforms = targetsForTask(board, task).filter(target => advancingTargetIds.has(target.id)).map(target => platformLabel(target.platform));
  const mixedStages = allPlatformTask && advancement.current.length < task.linkedTargets.length;
  const advanceHint = mixedStages ? `本次推进：${advancingPlatforms.join("、")}；其他平台保持不动` : allPlatformTask ? "当前阶段所有平台完成后统一推进" : "按当前任务阶段推进";
  const advanceDisabled = !canProgress || busy || dirty || Boolean(advancement.reason);
  const advanceTitle = !canProgress ? "当前账号没有推进权限" : dirty ? "请先保存当前修改" : advancement.reason ?? advanceHint;
  const overallHint = releaseWaiting ? reportState.report ? reportState.approvalLabel : reportState.operation === "generate" ? "正在生成测试报告" : "先生成测试报告，再由管理员或超管签发" : advancement.reason ?? advanceHint;
  return <><Dialog id="evidence-modal" titleId="evidence-title" className="evidence-dialog" backdropClassName="evidence-modal" initialFocus={closeRef} returnFocus={returnFocus.current} onClose={() => void close()}>
    <header className="detail-header"><div className="detail-heading-copy"><div className="detail-context">{project && <ProjectLogo project={project} />}<span>{project?.name ?? task.projectId} · {task.taskType} · {task.priority}</span></div>{targetScope && activeTarget && <div className="detail-platform-context" data-detail-platform-context={activeTarget.id}><PlatformIcon platform={activeTarget.platform} /><span>{platformLabel(activeTarget.platform)}</span></div>}<h2 id="evidence-title" title={task.title}>{task.title}</h2><div className="detail-dates"><span>创建于 {dateLabel(task.createdAt)}</span><span>更新于 {dateLabel(task.updatedAt)}</span></div></div>{reportState.report && reportState.canRead ? <a id="task-report-entry" className="task-report-entry" href={`/api/v1/test-reports/${encodeURIComponent(reportState.report.id)}/page`} target="_blank" rel="noopener noreferrer" aria-label="查看测试报告（新标签页）"><Icon name="report" /><span>查看测试报告</span><small>{reportState.approvalLabel}</small></a> : <button id="task-report-entry" className={`task-report-entry${reportState.entryActionable && !busy && !reportState.loading && !reportState.loadFailed ? " is-actionable" : ""}`} type="button" disabled={!reportState.canGenerate || !reportState.eligible || busy || reportState.loading} aria-busy={reportState.operation === "generate"} title={reportState.error || reportState.entryLabel} onClick={() => void generateReport()}><span className="task-report-print" aria-hidden="true"><Icon name="report" /></span><span>{reportState.entryLabel}</span><span className="task-report-entry-arrow" aria-hidden="true"><Icon name="arrow" /></span></button>}<button className="detail-close" id="close-evidence" ref={closeRef} type="button" aria-label="关闭任务详情" onClick={() => void close()}><span aria-hidden="true">×</span></button></header>
    <ol className="detail-route" id="detail-route" aria-label="任务验收路径">{route.map(({ stage, index, passed, active, next, blocked, connector }) => <li key={stage.id} className={`detail-stop${passed ? " is-passed" : ""}${active ? " is-current" : ""}${next ? " is-next" : ""}${blocked ? " is-blocked" : ""}${stage.id === "release-flow" && progressView.releaseState === "launched" ? " is-terminal" : ""}${connector}`} aria-current={active ? "step" : undefined} title={`${stage.id === "release-flow" ? releaseStateLabel : stage.label} · ${active ? "当前阶段" : passed ? "已完成" : progressView.checkpoints[stage.id]?.status === "skipped" ? "超管调整时跳过，未标记完成" : next ? "下一阶段" : "未完成"}`}><span className="detail-stop-line"><span className="detail-tick">{passed ? "✓" : index + 1}</span></span>{index < board.stages.length - 1 && <span className="detail-stop-connector" aria-hidden="true" />}<span className="detail-stop-label">{stage.id === "release-flow" ? releaseStateLabel : stage.shortLabel}</span></li>)}</ol>
    <div className="detail-tabs" role="tablist" aria-label="任务详情导航">{tab("execute", "任务摘要", undefined, "detail-execute-tab")}{tab("requirement", "需求内容", requirementAttachments.length)}{tab("records", "阶段证据", records.length)}{tab("files", "提测内容", submissionAttachments.length)}{tab("plan", "测试方案", testingAttachments.length)}</div>
    <div className="detail-content" id="stream-body" data-view={visibleView}>
      <section className={`detail-execution detail-page detail-summary-page${visibleView === "execute" ? "" : " is-page-hidden"}`} id="detail-execution" aria-label="任务摘要">
        <div className="detail-page-heading"><h3>任务摘要</h3></div>
        {taskTargets.length > 0 && <div className="detail-target-switcher detail-summary-target-switcher" role="tablist" aria-label="任务平台进度">{taskTargets.map(target => <button type="button" key={target.id} className={activeTargetId === target.id ? "is-active" : ""} role="tab" aria-selected={activeTargetId === target.id} title={target.name} onClick={() => switchTarget(target.id)}><PlatformIcon platform={target.platform} /><span>{platformLabel(target.platform)}</span><small>{taskProgressLabel(board, task.targetProgress?.[target.id] ?? task)}</small></button>)}</div>}
        <dl className="detail-people" id="detail-people"><div><dt>{TASK_PERSON_LABELS.owner}</dt><dd title={task.owner || "未分配"}>{task.owner || "未分配"}</dd></div><div><dt>{TASK_PERSON_LABELS.support}</dt><dd title={task.testSupports.join("、") || "未分配"}>{task.testSupports.join("、") || "未分配"}</dd></div><div><dt>{TASK_PERSON_LABELS.related}</dt><dd title={task.developers.join("、") || "未分配"}>{task.developers.join("、") || "未分配"}</dd></div></dl>
        <div className="detail-overall-progress" id="detail-overall-progress" aria-label={`总进度：${releaseFlowLabel}`}><span>总进度</span><strong>{releaseFlowLabel}</strong><small title={`${overallHint} · ${advanceHint}`}>{overallHint}</small></div>
        <div className="detail-fields"><Select id="task-progress" label="平台进度" options={progressOptions} value={draft.progress} onChange={selectStage} disabled={!canCorrectStage || busy || !activeTargetId} /><Select id="task-progress-status" label="平台状态" options={statusOptions} value={statusEnabled ? draft.progressStatus : ""} onChange={value => updateDraft({ progressStatus: value as WorkflowProgressStatus, progressPercent: value === "completed" ? 100 : Math.min(draft.progressPercent, 99) })} disabled={!canStatus || busy || !statusEnabled || task.currentProgress === "release-flow"} placeholder="该阶段不适用" /><ProgressControl value={statusEnabled ? draft.progressPercent : undefined} disabled={!canStatus || busy || !statusEnabled || task.currentProgress === "release-flow"} onChange={value => updateDraft({ progressPercent: value, progressStatus: value === 100 ? "completed" : draft.progressStatus === "completed" ? "in-progress" : draft.progressStatus })} /></div>
        <label className="detail-blockers" hidden={!showBlockers}>阻塞说明{statusEnabled && draft.progressStatus === "paused" ? "（必填）" : ""}<input id="task-blockers" readOnly={!canStatus} value={draft.blockers} aria-required={statusEnabled && draft.progressStatus === "paused"} placeholder="有阻塞时填写，多个原因用分号隔开" autoComplete="off" disabled={!canStatus || busy || !statusEnabled} onChange={event => updateDraft({ blockers: event.target.value })} /></label>
        {!targetScope && <fieldset className="detail-platform-field"><legend>适配平台 <small id="detail-platform-count">{visibleSelectedTargetCount} 个已选</small></legend><div className="detail-platforms" id="detail-apps">{targets.length ? targets.map(target => <label className={`detail-platform${target.id === focusedTarget ? " is-focused" : ""}`} key={target.id} title={`${target.name} · ${platformLabel(target.platform)}`}><input type="checkbox" data-detail-target={target.id} value={target.id} checked={selectedTargetSet.has(target.id)} disabled={!canEdit || busy} onChange={event => updateDraft({ linkedTargets: event.target.checked ? [...draft.linkedTargets, target.id] : draft.linkedTargets.filter(id => id !== target.id) })} /><span><PlatformIcon platform={target.platform} /><span className="detail-platform-name">{platformLabel(target.platform)}</span></span></label>) : <p className="detail-feedback">当前项目尚未配置适配平台</p>}</div></fieldset>}
      </section>
      <section className={`detail-execution detail-page detail-requirement-content-page${visibleView === "requirement" ? "" : " is-page-hidden"}`} id="detail-requirement" aria-label="需求说明">
        <div className="detail-page-heading"><h3>需求说明</h3></div>
        <label className="detail-textarea-label" htmlFor="requirement-summary">需求说明<textarea id="requirement-summary" value={requirement.summary ?? ""} placeholder="可粘贴需求链接，也可填写文字说明" disabled={!canEdit || busy} onChange={event => setRequirement(current => ({ source: "text", summary: event.target.value, updatedAt: new Date().toISOString() }))} /></label>
        <div className="detail-library-head detail-attachment-head requirement-material-head"><h3>附件上传</h3><small>可选，可一次选择多个文件</small></div><div className="detail-upload"><FilePicker id="requirement-attachment" summaryId="requirement-file-name" ariaLabel="选择需求材料，可一次选择多个文件" multiple files={requirementFiles} accept=".doc,.docx,.pdf,.xlsx,.xls,.zip,.png,.jpg,.jpeg,.webp,.mp4" disabled={!canUpload || busy} onChange={setRequirementFiles} /><button className="detail-button" id="upload-requirement" type="button" disabled={!canUpload || busy || !requirementFiles.length} onClick={() => void upload("requirement")}>上传</button></div><FileList kind="files" listId="requirement-files" ariaLabel="需求材料" items={requirementAttachments} page={pages.files} onPage={page => updatePage("files", page)} emptyTitle="还没有需求材料" />
      </section>
      <aside className="detail-library" aria-label="任务记录与提测内容">
        <section id="detail-record-panel" role="tabpanel" aria-labelledby="detail-records-tab" hidden={activeLibrary !== "records"}><div className="detail-page-heading"><h3>阶段证据</h3></div><FileList kind="records" listId="records" items={records} page={pages.records} onPage={page => updatePage("records", page)} emptyTitle="还没有阶段证据记录" /></section>
        <section className="detail-attachments detail-page detail-submission-page" id="detail-file-panel" role="tabpanel" aria-labelledby="detail-files-tab" hidden={activeLibrary !== "files"}><div className="detail-page-heading"><h3>提测内容</h3></div>{taskTargets.length > 0 && <div className="detail-target-switcher" role="tablist" aria-label="提测平台">{taskTargets.map(target => <button type="button" key={target.id} className={activeTargetId === target.id ? "is-active" : ""} role="tab" aria-selected={activeTargetId === target.id} title={target.name} onClick={() => switchTarget(target.id)}><PlatformIcon platform={target.platform} /><span>{platformLabel(target.platform)}</span></button>)}</div>}<div className="detail-build-grid"><label>版本号<input id="submission-version" value={activeSubmission.version ?? ""} placeholder="例如 2.6.0" disabled={!canEdit || busy || !activeTargetId} onChange={event => updateSubmission({ version: event.target.value })} /></label><label>Build 号<input id="submission-build" value={activeSubmission.build ?? ""} placeholder="例如 260102" disabled={!canEdit || busy || !activeTargetId} onChange={event => updateSubmission({ build: event.target.value })} /></label></div><label className="detail-blockers" htmlFor="submission-download-url">蒲公英下载链接<input id="submission-download-url" type="url" value={activeSubmission.downloadUrl ?? ""} placeholder="https://www.pgyer.com/..." disabled={!canEdit || busy || !activeTargetId} onChange={event => updateSubmission({ downloadUrl: event.target.value })} /></label>{activeSubmission.downloadUrl && <div className="detail-link-card"><span className="detail-link-mark">P</span><div><strong>蒲公英下载入口</strong><small>{activeSubmission.version || "未填写版本"}{activeSubmission.build ? ` · Build ${activeSubmission.build}` : ""}</small></div><a href={activeSubmission.downloadUrl} target="_blank" rel="noreferrer">打开</a></div>}<div className="detail-copy-grid submission-focus-only"><label className="detail-textarea-label" htmlFor="submission-focus">测试重点<textarea id="submission-focus" value={activeSubmission.testFocus ?? ""} placeholder="希望重点验证什么" disabled={!canEdit || busy || !activeTargetId} onChange={event => updateSubmission({ testFocus: event.target.value })} /></label></div><div className="detail-library-head detail-attachment-head"><h3>附件上传</h3><small>可选，可一次选择多个文件</small></div><div className="detail-upload"><FilePicker id="task-attachment" summaryId="detail-file-name" ariaLabel="选择附件，可一次选择多个文件" multiple files={selectedFiles} accept=".doc,.docx,.pdf,.xlsx,.xls,.zip,.png,.jpg,.jpeg" disabled={!canUpload || busy} onChange={setSelectedFiles} /><button className="detail-button" id="upload-attachment" type="button" disabled={!canUpload || busy || !selectedFiles.length} onClick={() => void upload("submission")}>上传</button></div><FileList kind="files" listId="files" items={submissionAttachments} page={pages.files} onPage={page => updatePage("files", page)} emptyTitle="还没有提测附件" /></section>
        <section className="detail-attachments detail-page detail-testing-page" id="detail-plan-panel" role="tabpanel" aria-labelledby="detail-plan-tab" hidden={activeLibrary !== "plan"}><div className="detail-page-heading"><h3>测试方案</h3></div>{taskTargets.length > 0 && <div className="detail-target-switcher" role="tablist" aria-label="测试平台">{taskTargets.map(target => <button type="button" key={target.id} className={activeTargetId === target.id ? "is-active" : ""} role="tab" aria-selected={activeTargetId === target.id} title={target.name} onClick={() => switchTarget(target.id)}><PlatformIcon platform={target.platform} /><span>{platformLabel(target.platform)}</span></button>)}</div>}<div className="detail-build-grid detail-testing-dates">
          <label htmlFor="testing-planned-completion">预计完成时间<input id="testing-planned-completion" type="date" max="9999-12-31" value={activeTesting.plannedCompletionDate ?? ""} disabled={!canEdit || busy || !activeTargetId} onChange={event => updateTesting({ plannedCompletionDate: event.target.value })} /></label>
          <label htmlFor="testing-actual-completion">实际完成时间<input id="testing-actual-completion" type="date" max="9999-12-31" value={activeTesting.actualCompletionDate ?? ""} disabled={!canEdit || busy || !activeTargetId} onChange={event => updateTesting({ actualCompletionDate: event.target.value })} /></label>
        </div><section className="detail-compatibility" aria-label="兼容矩阵" data-compatibility-target={activeTargetId}><div className="detail-compatibility-head"><div><h3>兼容矩阵</h3><small>选择当前平台需要验证的系统版本，可多选</small></div><span>{selectedCompatibilityVersionIds.size} 项已选</span></div><div className="detail-compatibility-platform" data-compatibility-platform={activeTargetId}><span>当前平台</span><strong>{activeTarget ? platformLabel(activeTarget.platform) : "未选择平台"}</strong><small>下方配置兼容系统版本</small></div>{compatibilitySystems.length ? <div className="detail-compatibility-groups">{compatibilitySystems.map(system => <div className="detail-compatibility-group" key={system.id}><div className="detail-compatibility-system"><strong>{system.label}</strong><small>{system.versions.filter(version => version.enabled).length} 个可用版本</small></div><div className="detail-compatibility-options">{system.versions.map(version => { const selected = selectedCompatibilityVersionIds.has(version.id); const asset = compatibilityVersionAsset(system, version); return <label className={`detail-compatibility-option${selected ? " is-selected" : ""}${version.enabled ? "" : " is-disabled"}`} key={version.id} title={`${system.label} ${version.label}`}><input type="checkbox" data-version={version.id} checked={selected} disabled={!canEdit || busy || !activeTargetId || !version.enabled} onChange={() => toggleCompatibilityVersion(version.id)} /><span className="detail-compatibility-logo">{asset ? <img src={asset} alt="" aria-hidden="true" /> : <span aria-hidden="true">{version.label}</span>}</span><span>{version.label}</span></label>; })}</div></div>)}</div> : <p className="detail-compatibility-empty">当前平台没有可用的官方兼容版本</p>}</section><div className="detail-copy-grid"><label className="detail-textarea-label" htmlFor="testing-content">测试内容<textarea id="testing-content" value={activeTesting.content ?? ""} placeholder="记录本轮覆盖的功能、环境、结论和问题" disabled={!canEdit || busy || !activeTargetId} onChange={event => updateTesting({ content: event.target.value })} /></label></div><div className="detail-library-head detail-attachment-head"><h3>附件上传</h3><small>可选，可一次选择多个文件</small></div><div className="detail-upload"><FilePicker id="test-plan-attachment" summaryId="detail-plan-file-name" ariaLabel="选择附件，可一次选择多个文件" multiple files={planFiles} accept=".doc,.docx,.pdf,.xlsx,.xls,.csv,.xmind,.png,.jpg,.jpeg" disabled={!canUpload || busy} onChange={setPlanFiles} /><button className="detail-button" id="upload-test-plan" type="button" disabled={!canUpload || busy || !planFiles.length} onClick={() => void upload("plan")}>上传</button></div><FileList kind="files" listId="plan" ariaLabel="测试附件" items={testingAttachments} page={pages.plan} onPage={page => updatePage("plan", page)} emptyTitle="还没有测试附件" /></section>
      </aside>
    </div>
    <footer className="detail-footer"><p className="detail-feedback" id="detail-feedback" data-kind={messageKind} role="status" aria-live="polite" title={message}>{message}</p><div className="detail-footer-actions">{permissions.includes("notification:manage") && <button className="detail-button" id="preview-task-notification" type="button" disabled={busy} onClick={() => { if (dirty) void save(true); else setNotificationOpen(true); }}>{dirty ? "保存并预览通知" : "预览通知"}</button>}{permissions.includes("task:delete") && <button className="detail-button" type="button" disabled={busy} onClick={() => void deleteTask()}>删除任务</button>}{releaseWaiting
      ? <TaskReportAction state={reportState} busy={busy} unsaved={reportUnsaved} canSign={permissions.includes("report:sign")} onGenerate={() => void generateReport()} />
      : <button className="detail-button" id="advance-stage" type="button" disabled={advanceDisabled} title={advanceTitle} onClick={() => void advance()}>{releaseReady ? "确认已上线" : releaseLaunched ? "已上线" : advancement.progress === "install-running" ? "推进至待签发" : "推进下一阶段"}</button>}<button className="detail-button primary" id="save-state" type="button" disabled={!canSave || busy || !dirty} onClick={() => void save()}>保存</button></div></footer>
  </Dialog>{stageCorrection && <StageCorrectionDialog selection={stageCorrection} onSaved={stageCorrected} onClose={() => setStageCorrection(undefined)} />}{notificationOpen && <TaskNotificationDialog taskId={taskId} onClose={() => setNotificationOpen(false)} />}</>;
}
