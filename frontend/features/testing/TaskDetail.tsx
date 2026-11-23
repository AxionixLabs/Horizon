import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CompatibilitySystem, CompatibilityVersion, EvidenceRecord, PlatformSubmission, PlatformTesting, ReleaseCandidate, RequirementContent, RequirementSourceKind, TaskAttachmentSummary, WorkflowBoard, WorkflowProgress, WorkflowProgressStatus } from "../../../src/release-testing/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { Dialog } from "../../shared/Dialog.js";
import { PlatformIcon, ProjectLogo } from "../../shared/BrandIcon.js";
import { requestJson } from "../../shared/api.js";
import { FilePicker } from "../../shared/FilePicker.js";
import { Select, type SelectOption } from "../../shared/Select.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import type { BoardStore } from "./board-store.js";
import { TaskReportPanel } from "./TaskReportPanel.js";
import "./task-detail.css";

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
  blockers: string;
  linkedTargets: string[];
}

type Library = "records" | "files" | "plan";
type View = "execute" | "requirement" | Library;
type DetailRecord = { kind: EvidenceRecord["kind"] | "stage" | "current-stage"; title: string; meta: string; date?: string };
const requirementSources: Array<[RequirementSourceKind, string, string]> = [["zentao", "禅道需求", "已关联外部需求单"], ["text", "文字描述", "补充一段需求说明"], ["attachment", "附件材料", "文档、设计稿或录屏"], ["chat", "聊天截图", "保留上下文和结论"], ["oral", "口述记录", "记录口头确认内容"], ["none", "暂无材料", "稍后再补充"]];
const compatibilityAssets = import.meta.glob<string>("../../assets/compatibility/*", { eager: true, query: "?url", import: "default" });

function contentFingerprint(value: { requirement: RequirementContent; submissions: Record<string, PlatformSubmission>; testing: Record<string, PlatformTesting> }) {
  return JSON.stringify(value);
}

function sourceLabel(source: RequirementSourceKind) { return requirementSources.find(([value]) => value === source)?.[1] ?? "暂无材料"; }

function compatibilityVersionAsset(system: CompatibilitySystem, version: CompatibilityVersion) {
  const slug = version.label.trim().toLocaleLowerCase().replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "version";
  return compatibilityAssets[`../../assets/compatibility/${system.id}-${slug}.png`];
}

const pageSizes: Record<Library, number> = { records: 7, files: 6, plan: 6 };

function dateLabel(value?: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return "";
  return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value));
}

function draftFor(task: ReleaseCandidate): Draft {
  return { progress: task.currentProgress, progressStatus: task.progressStatus, blockers: task.blockers.join("；"), linkedTargets: [...task.linkedTargets] };
}

function fingerprint(draft: Draft) {
  return JSON.stringify({ ...draft, linkedTargets: [...draft.linkedTargets].sort() });
}

function recordsFor(board: WorkflowBoard, task: ReleaseCandidate): DetailRecord[] {
  const stages: DetailRecord[] = board.stages.filter(stage => stage.selectable !== false && (task.checkpoints[stage.id]?.status === "passed" || stage.id === task.currentProgress)).reverse().map(stage => ({
    kind: stage.id === task.currentProgress ? "current-stage" as const : "stage" as const,
    title: stage.label,
    meta: stage.id === task.currentProgress ? "当前阶段" : "阶段已完成",
    date: task.checkpoints[stage.id]?.decidedAt,
  }));
  return stages.concat(board.evidence.filter(value => value.candidateId === task.id).map(value => ({ kind: value.kind, title: value.title, meta: `${board.stages.find(stage => stage.id === value.stage)?.label ?? value.stage} · 证据`, date: value.createdAt })));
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
          <div>{file ? <a href={`/api/v1/management/task-attachments/${encodeURIComponent(file.id)}`} title={file.fileName}>{file.fileName}</a> : <strong title={record?.title}>{record?.title}</strong>}<small>{file ? `${Math.ceil(file.size / 1024)} KB` : record?.meta}{(file?.createdAt || record?.date) ? ` · ${dateLabel(file?.createdAt || record?.date)}` : ""}</small></div>
        </div>;
      }) : <div className="detail-empty"><strong>{emptyTitle}</strong><span>{kind === "files" ? "选择原始文件后上传" : "阶段推进后会在这里保留记录"}</span></div>}
    </div>
    <div className="detail-pager"><button type="button" data-detail-list={listId} data-detail-page="-1" aria-label={ariaLabel ? `上一页${ariaLabel}` : kind === "files" ? "上一页提测内容" : "上一页记录"} disabled={page === 0} onClick={() => onPage(Math.max(0, page - 1))}>‹</button><span>{page + 1} / {total} 页 · 共 {items.length} 条</span><button type="button" data-detail-list={listId} data-detail-page="1" aria-label={ariaLabel ? `下一页${ariaLabel}` : kind === "files" ? "下一页提测内容" : "下一页记录"} disabled={page >= total - 1} onClick={() => onPage(Math.min(total - 1, page + 1))}>›</button></div>
  </>;
}

export function TaskDetail({ board, store, taskId, focusedTarget = "", onClose }: Props) {
  const feedback = useFeedback();
  const task = board.candidates.find(value => value.id === taskId);
  const closeRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const [draft, setDraft] = useState<Draft | undefined>(() => task ? draftFor(task) : undefined);
  const [baseline, setBaseline] = useState(() => task ? fingerprint(draftFor(task)) : "");
  const [requirement, setRequirement] = useState<RequirementContent>(() => task?.requirement ?? { source: "none" });
  const [submissions, setSubmissions] = useState<Record<string, PlatformSubmission>>(() => task?.submissions ?? {});
  const [testing, setTesting] = useState<Record<string, PlatformTesting>>(() => task?.testing ?? {});
  const [contentBaseline, setContentBaseline] = useState(() => contentFingerprint({ requirement: task?.requirement ?? { source: "none" }, submissions: task?.submissions ?? {}, testing: task?.testing ?? {} }));
  const [view, setView] = useState<View>(() => task?.currentProgress === "to-submit" ? "files" : task?.currentProgress === "test-ready" ? "plan" : "execute");
  const [pageTargetId, setPageTargetId] = useState(focusedTarget || task?.linkedTargets[0] || "");
  const viewExplicit = useRef(false);
  const [pages, setPages] = useState<Record<Library, number>>({ records: 0, files: 0, plan: 0 });
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [planFiles, setPlanFiles] = useState<File[]>([]);
  const [requirementFiles, setRequirementFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [message, setMessage] = useState("修改后保存任务状态");
  const [messageKind, setMessageKind] = useState<"" | "error">("");
  const dirty = Boolean(draft && (fingerprint(draft) !== baseline || contentFingerprint({ requirement, submissions, testing }) !== contentBaseline));

  useLayoutEffect(() => {
    document.body.classList.add("task-detail-open");
    return () => document.body.classList.remove("task-detail-open");
  }, []);

  useLayoutEffect(() => {
    if (!task || dirty || busy) return;
    const next = draftFor(task);
    setDraft(next);
    setBaseline(fingerprint(next));
    const nextRequirement = task.requirement ?? { source: "none" as const };
    const nextSubmissions = task.submissions ?? {};
    const nextTesting = task.testing ?? {};
    setRequirement(nextRequirement);
    setSubmissions(nextSubmissions);
    setTesting(nextTesting);
    setContentBaseline(contentFingerprint({ requirement: nextRequirement, submissions: nextSubmissions, testing: nextTesting }));
  }, [task, dirty, busy]);
  useEffect(() => {
    if (viewExplicit.current) return;
    setView(task?.currentProgress === "to-submit" ? "files" : task?.currentProgress === "test-ready" ? "plan" : "execute");
  }, [task?.currentProgress]);
  useEffect(() => {
    setPageTargetId(focusedTarget || task?.linkedTargets[0] || "");
  }, [focusedTarget, task?.id, task?.linkedTargets]);

  const project = task ? board.projects.find(value => value.id === task.projectId) : undefined;
  const selectedTargetSet = new Set(draft?.linkedTargets ?? []);
  const allowedTargetIds = new Set(project?.targets ?? []);
  const targetScope = focusedTarget && task?.linkedTargets.includes(focusedTarget) ? focusedTarget : "";
  const targets = board.targets.filter(target => ((target.enabled && allowedTargetIds.has(target.id)) || Boolean(task?.linkedTargets.includes(target.id))) && (!targetScope || target.id === targetScope));
  const visibleSelectedTargetCount = targetScope ? targets.filter(target => selectedTargetSet.has(target.id)).length : draft?.linkedTargets.length ?? 0;
  const records = task ? recordsFor(board, task) : [];
  const files = board.attachments.filter(value => value.candidateId === taskId);
  const requirementAttachments = files.filter(value => value.category === "requirement");
  const progressOptions: SelectOption[] = board.stages.map(stage => ({ value: stage.id, label: stage.label, disabled: stage.selectable === false || stage.id === "launched" || stage.id === "test-passed" }));
  const statusOptions: SelectOption[] = [
    { value: "in-progress", label: "进行中" },
    { value: "blocked", label: "待修复" },
    { value: "completed", label: "已完成" },
  ];
  const statusEnabled = draft ? ["test-running", "pre-release-running", "install-running"].includes(draft.progress) : false;

  const updateDraft = (change: Partial<Draft>) => setDraft(value => value ? { ...value, ...change } : value);
  const activeTarget = targets.find(target => target.id === pageTargetId) ?? targets.find(target => target.id === targetScope) ?? targets.find(target => selectedTargetSet.has(target.id)) ?? targets[0];
  const activeTargetId = activeTarget?.id ?? "";
  const targetAttachment = (value: TaskAttachmentSummary) => !value.targetId || value.targetId === activeTargetId;
  const submissionAttachments = files.filter(value => (value.category ?? "submission") === "submission" && targetAttachment(value));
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
  const refreshAfter = async (success: string) => {
    try { await store.refresh(); setFeedback(success); }
    catch { setFeedback(`${success}，列表刷新失败，请稍后刷新`, true); }
  };

  const save = async () => {
    if (!task || !draft || busy || busyRef.current || !dirty) return;
    busyRef.current = true; setBusy(true); setFeedback("保存中…");
    try {
      const updated = await requestJson<ReleaseCandidate>(`/api/v1/management/tasks/${encodeURIComponent(task.id)}`, { method: "PATCH", body: JSON.stringify({ ...draft, requirement, submissions, testing, blockers: draft.blockers.split(/[；;\n]/).map(value => value.trim()).filter(Boolean) }) });
      const next = draftFor(updated);
      setDraft(next); setBaseline(fingerprint(next));
      const nextRequirement = updated.requirement ?? { source: "none" as const };
      const nextSubmissions = updated.submissions ?? {};
      const nextTesting = updated.testing ?? {};
      setRequirement(nextRequirement); setSubmissions(nextSubmissions); setTesting(nextTesting);
      setContentBaseline(contentFingerprint({ requirement: nextRequirement, submissions: nextSubmissions, testing: nextTesting }));
      store.updateBoard(value => ({ ...value, candidates: value.candidates.map(candidate => candidate.id === updated.id ? updated : candidate) }));
      await refreshAfter("任务状态已保存");
    } catch (error) { setFeedback(error instanceof Error ? error.message : "保存失败，请重试", true); }
    finally { busyRef.current = false; setBusy(false); }
  };

  const advance = async () => {
    if (!task || busy || busyRef.current || dirty || task.currentProgress === "launched") return;
    busyRef.current = true; setBusy(true); setFeedback("推进中…");
    try {
      const updated = await requestJson<ReleaseCandidate>(`/api/v1/management/tasks/${encodeURIComponent(task.id)}/advance`, { method: "POST", body: JSON.stringify({}) });
      const next = draftFor(updated);
      setDraft(next); setBaseline(fingerprint(next));
      store.updateBoard(value => ({ ...value, candidates: value.candidates.map(candidate => candidate.id === updated.id ? updated : candidate) }));
      await refreshAfter(updated.currentProgress === "test-passed" ? "任务已测试通过，可以生成测试报告" : "任务已推进至下一阶段");
    } catch (error) { setFeedback(error instanceof Error ? error.message : "推进失败，请重试", true); }
    finally { busyRef.current = false; setBusy(false); }
  };

  const upload = async (kind: "submission" | "plan" | "requirement") => {
    const queue = kind === "plan" ? planFiles : kind === "requirement" ? requirementFiles : selectedFiles;
    if (!task || busy || busyRef.current) return;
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

  if (!task || !draft) return null;
  const guidedView: View = task.currentProgress === "to-submit" ? "files" : task.currentProgress === "test-ready" ? "plan" : "execute";
  const visibleView = viewExplicit.current ? view : guidedView;
  const activeLibrary = visibleView === "execute" || visibleView === "requirement" ? "records" : visibleView;
  const tab = (value: View, label: string, count?: number, className = "") => <button className={className} id={`detail-${value}-tab`} data-detail-tab={value} role="tab" aria-selected={visibleView === value} type="button" onClick={() => { viewExplicit.current = true; setView(value); }} onKeyDown={event => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const tabs = [...(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("[data-detail-tab]") ?? [])];
    const index = tabs.indexOf(event.currentTarget), next = tabs[(index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
    if (!next) return;
    viewExplicit.current = true;
    setView(next.dataset.detailTab as View);
    next.focus({ preventScroll: true });
  }}>{label} {count !== undefined && <small id={`detail-${value === "records" ? "record" : value === "files" ? "file" : "plan"}-count`}>{count}</small>}</button>;
  const updatePage = (kind: Library, page: number) => setPages(value => ({ ...value, [kind]: page }));
  return <Dialog id="evidence-modal" titleId="evidence-title" className="evidence-dialog" backdropClassName="evidence-modal" initialFocus={closeRef} returnFocus={returnFocus.current} onClose={() => void close()}>
    <header className="detail-header"><div><div className="detail-context">{project && <ProjectLogo project={project} />}<span>{project?.name ?? task.projectId} · {task.taskType} · {task.priority}</span></div><h2 id="evidence-title" title={task.title}>{task.title}</h2><div className="detail-dates"><span>创建于 {dateLabel(task.createdAt)}</span><span>更新于 {dateLabel(task.updatedAt)}</span></div></div><button className="detail-close" id="close-evidence" ref={closeRef} type="button" aria-label="关闭任务详情" onClick={() => void close()}><DetailIcon kind="file" /></button></header>
    <ol className="detail-route" id="detail-route" aria-label="任务验收路径">{board.stages.map((stage, index) => { const disabled = stage.selectable === false; const passed = !disabled && task.checkpoints[stage.id]?.status === "passed"; const active = !disabled && stage.id === task.currentProgress; const blocked = active && task.progressStatus === "blocked"; return <li key={stage.id} className={`detail-stop${disabled ? " is-disabled" : ""}${passed ? " is-passed" : ""}${active ? " is-current" : ""}${blocked ? " is-blocked" : ""}`} aria-current={active ? "step" : undefined} title={disabled ? undefined : `${stage.label} · ${active ? "当前阶段" : passed ? "已完成" : "未完成"}`}><span className="detail-stop-line"><span className="detail-tick">{disabled ? "" : passed ? "✓" : index + 1}</span></span><span className="detail-stop-label">{stage.shortLabel}</span></li>; })}</ol>
    <div className="detail-tabs" role="tablist" aria-label="任务工作页面"><span className="detail-tabs-caption">任务工作页面</span>{tab("execute", "任务摘要", undefined, "detail-execute-tab")}{tab("requirement", "需求内容")}{tab("records", "阶段证据", records.length)}{tab("files", "提测内容", submissionAttachments.length)}{tab("plan", "测试方案", testingAttachments.length)}</div>
    <div className="detail-content" id="stream-body" data-view={visibleView}>
      <section className={`detail-execution detail-page detail-summary-page${visibleView === "execute" ? "" : " is-page-hidden"}`} id="detail-execution" aria-label="任务摘要">
        <div className="detail-page-heading"><div><span className="detail-page-kicker">任务摘要</span><h3>任务摘要</h3><p>集中查看任务主责、支撑人员、当前进度和适配端。</p></div><span className="detail-page-state">{task.currentProgress === "launched" ? "已上线" : board.stages.find(stage => stage.id === task.currentProgress)?.label ?? "进行中"}</span></div>
        <dl className="detail-people" id="detail-people"><div><dt>任务主责</dt><dd title={task.owner || "未分配"}>{task.owner || "未分配"}</dd></div><div><dt>任务支撑</dt><dd title={task.testSupports.join("、") || "未分配"}>{task.testSupports.join("、") || "未分配"}</dd></div><div><dt>研发人员</dt><dd title={task.developers.join("、") || "未分配"}>{task.developers.join("、") || "未分配"}</dd></div></dl>
        <div className="detail-fields"><Select id="task-progress" label="任务进度" options={progressOptions} value={draft.progress} onChange={value => updateDraft({ progress: value as WorkflowProgress, progressStatus: ["test-running", "pre-release-running", "install-running"].includes(value) ? draft.progressStatus : "in-progress" })} disabled={busy || draft.progress === "to-submit"} /><Select id="task-progress-status" label="进度状态" options={statusOptions} value={statusEnabled ? draft.progressStatus : ""} onChange={value => updateDraft({ progressStatus: value as WorkflowProgressStatus })} disabled={busy || !statusEnabled} placeholder="该阶段不适用" /></div>
        <label className="detail-blockers">阻塞说明<input id="task-blockers" value={draft.blockers} placeholder="有阻塞时填写，多个原因用分号隔开" autoComplete="off" disabled={busy} onChange={event => updateDraft({ blockers: event.target.value })} /></label>
        <fieldset className="detail-platform-field"><legend>适配端 <small id="detail-platform-count">{visibleSelectedTargetCount} 个已选{targetScope ? " · 当前平台" : ""}</small></legend><div className="detail-platforms" id="detail-apps">{targets.length ? targets.map(target => <label className={`detail-platform${target.id === focusedTarget ? " is-focused" : ""}`} key={target.id} title={`${target.name} · ${platformLabel(target.platform)}`}><input type="checkbox" data-detail-target={target.id} value={target.id} checked={selectedTargetSet.has(target.id)} disabled={busy} onChange={event => updateDraft({ linkedTargets: event.target.checked ? [...draft.linkedTargets, target.id] : draft.linkedTargets.filter(id => id !== target.id) })} /><span><PlatformIcon platform={target.platform} /><span className="detail-platform-name">{platformLabel(target.platform)}</span></span></label>) : <p className="detail-feedback">当前项目尚未配置适配端</p>}</div></fieldset>
        {["test-passed", "launched"].includes(task.currentProgress) && <TaskReportPanel task={task} disabled={busy || dirty} onBusyChange={value => { busyRef.current = value; setBusy(value); }} onOpen={reportId => { onClose(); window.location.hash = `reports?id=${encodeURIComponent(reportId)}`; }} />}
      </section>
      <section className={`detail-execution detail-page detail-requirement-content-page${visibleView === "requirement" ? "" : " is-page-hidden"}`} id="detail-requirement" aria-label="需求内容">
        <div className="detail-page-heading"><div><span className="detail-page-kicker">需求页面</span><h3>需求内容</h3><p>支持禅道、文字、附件、聊天截图和口述记录，也允许暂时没有材料。</p></div><span className={`detail-page-state${requirement.source === "none" ? " is-muted" : ""}`}>{sourceLabel(requirement.source)}</span></div>
        <div className="requirement-source-grid" role="group" aria-label="需求依据类型">{requirementSources.map(([value, label, description]) => <button type="button" key={value} className={`requirement-source${requirement.source === value ? " is-selected" : ""}`} aria-pressed={requirement.source === value} disabled={busy} onClick={() => setRequirement(current => ({ ...current, source: value, updatedAt: new Date().toISOString() }))}><strong>{label}</strong><small>{description}</small></button>)}</div>
        <label className="detail-textarea-label" htmlFor="requirement-summary">需求说明<textarea id="requirement-summary" value={requirement.summary ?? ""} placeholder={requirement.source === "none" ? "当前没有需求材料，可以稍后补充" : "记录需求范围、验收口径或口头确认内容"} disabled={busy} onChange={event => setRequirement(current => ({ ...current, summary: event.target.value, updatedAt: new Date().toISOString() }))} /></label>
        {requirement.source === "zentao" && <label className="detail-blockers" htmlFor="requirement-source-url">禅道需求链接<input id="requirement-source-url" value={requirement.sourceUrl ?? ""} placeholder="粘贴禅道需求地址" disabled={busy} onChange={event => setRequirement(current => ({ ...current, sourceUrl: event.target.value, updatedAt: new Date().toISOString() }))} /></label>}
        <div className="detail-library-head detail-attachment-head requirement-material-head"><h3>附件上传</h3><small>支持文档、截图和录屏</small></div><div className="detail-upload"><FilePicker id="requirement-attachment" summaryId="requirement-file-name" ariaLabel="选择需求材料（可多选）" files={requirementFiles} accept=".doc,.docx,.pdf,.xlsx,.xls,.zip,.png,.jpg,.jpeg,.webp,.mp4" disabled={busy} onChange={setRequirementFiles} /><button className="detail-button" id="upload-requirement" type="button" disabled={busy || !requirementFiles.length} onClick={() => void upload("requirement")}>上传</button></div><FileList kind="files" listId="requirement" ariaLabel="需求材料" items={requirementAttachments} page={pages.files} onPage={page => updatePage("files", page)} emptyTitle="还没有需求材料" />
      </section>
      <aside className="detail-library" aria-label="任务记录与提测内容">
        <section id="detail-record-panel" role="tabpanel" aria-labelledby="detail-records-tab" hidden={activeLibrary !== "records"}><div className="detail-library-head"><h3>阶段证据</h3><small>历史记录 · 只读</small></div><FileList kind="records" listId="records" items={records} page={pages.records} onPage={page => updatePage("records", page)} emptyTitle="还没有阶段证据记录" /></section>
        <section className="detail-attachments detail-page detail-submission-page" id="detail-file-panel" role="tabpanel" aria-labelledby="detail-files-tab" hidden={activeLibrary !== "files"}><div className="detail-page-heading"><div><span className="detail-page-kicker">研发页面</span><h3>提测内容</h3><p>按平台填写本次构建信息，下载链接与附件会保留在任务内。</p></div><span className={`detail-page-state${activeTargetId && activeSubmission.downloadUrl ? " is-ready" : " is-muted"}`}>{activeTargetId && activeSubmission.downloadUrl ? "已具备下载入口" : "待补充"}</span></div>{targets.length > 1 && <div className="detail-target-switcher" role="tablist" aria-label="提测平台">{targets.map(target => <button type="button" key={target.id} className={activeTargetId === target.id ? "is-active" : ""} role="tab" aria-selected={activeTargetId === target.id} title={target.name} onClick={() => setPageTargetId(target.id)}><PlatformIcon platform={target.platform} /><span>{platformLabel(target.platform)}</span></button>)}</div>}<div className="detail-build-grid"><label>版本号<input id="submission-version" value={activeSubmission.version ?? ""} placeholder="例如 2.6.0" disabled={busy || !activeTargetId} onChange={event => updateSubmission({ version: event.target.value })} /></label><label>Build 号<input id="submission-build" value={activeSubmission.build ?? ""} placeholder="例如 260102" disabled={busy || !activeTargetId} onChange={event => updateSubmission({ build: event.target.value })} /></label></div><label className="detail-blockers" htmlFor="submission-download-url">蒲公英下载链接<input id="submission-download-url" type="url" value={activeSubmission.downloadUrl ?? ""} placeholder="https://www.pgyer.com/..." disabled={busy || !activeTargetId} onChange={event => updateSubmission({ downloadUrl: event.target.value })} /></label>{activeSubmission.downloadUrl && <div className="detail-link-card"><span className="detail-link-mark">P</span><div><strong>蒲公英下载入口</strong><small>{activeSubmission.version || "未填写版本"}{activeSubmission.build ? ` · Build ${activeSubmission.build}` : ""}</small></div><a href={activeSubmission.downloadUrl} target="_blank" rel="noreferrer">打开</a></div>}<div className="detail-copy-grid submission-focus-only"><label className="detail-textarea-label" htmlFor="submission-focus">测试重点<textarea id="submission-focus" value={activeSubmission.testFocus ?? ""} placeholder="希望重点验证什么" disabled={busy || !activeTargetId} onChange={event => updateSubmission({ testFocus: event.target.value })} /></label></div><div className="detail-library-head detail-attachment-head"><h3>附件上传</h3><small>可一次选择多个文件</small></div><div className="detail-upload"><FilePicker id="task-attachment" summaryId="detail-file-name" ariaLabel="选择附件（可多选）" files={selectedFiles} accept=".doc,.docx,.pdf,.xlsx,.xls,.zip,.png,.jpg,.jpeg" disabled={busy} onChange={setSelectedFiles} /><button className="detail-button" id="upload-attachment" type="button" disabled={busy || !selectedFiles.length} onClick={() => void upload("submission")}>上传</button></div><FileList kind="files" listId="files" items={submissionAttachments} page={pages.files} onPage={page => updatePage("files", page)} emptyTitle="还没有提测附件" /></section>
        <section className="detail-attachments detail-page detail-testing-page" id="detail-plan-panel" role="tabpanel" aria-labelledby="detail-plan-tab" hidden={activeLibrary !== "plan"}><div className="detail-page-heading"><div><span className="detail-page-kicker">测试方案</span><h3>测试内容</h3><p>测试人员在当前平台记录本轮测试内容。</p></div><span className={`detail-page-state${activeTargetId && (activeTesting.content || activeTesting.scope || activeTesting.result) ? " is-ready" : " is-muted"}`}>{activeTargetId && (activeTesting.content || activeTesting.scope || activeTesting.result) ? "已有测试内容" : "待开始"}</span></div>{targets.length > 1 && <div className="detail-target-switcher" role="tablist" aria-label="测试平台">{targets.map(target => <button type="button" key={target.id} className={activeTargetId === target.id ? "is-active" : ""} role="tab" aria-selected={activeTargetId === target.id} title={target.name} onClick={() => setPageTargetId(target.id)}><PlatformIcon platform={target.platform} /><span>{platformLabel(target.platform)}</span></button>)}</div>}<section className="detail-compatibility" aria-label="兼容矩阵" data-compatibility-target={activeTargetId}><div className="detail-compatibility-head"><div><h3>兼容矩阵</h3><small>为当前平台选择需要验证的系统版本，可多选</small></div><span>{selectedCompatibilityVersionIds.size} 项已选</span></div>{compatibilitySystems.length ? <div className="detail-compatibility-groups">{compatibilitySystems.map(system => <div className="detail-compatibility-group" key={system.id}><div className="detail-compatibility-system"><strong>{system.label}</strong><small>{system.versions.filter(version => version.enabled).length} 个可用版本</small></div><div className="detail-compatibility-options">{system.versions.map(version => { const selected = selectedCompatibilityVersionIds.has(version.id); const asset = compatibilityVersionAsset(system, version); return <label className={`detail-compatibility-option${selected ? " is-selected" : ""}${version.enabled ? "" : " is-disabled"}`} key={version.id} title={`${system.label} ${version.label}`}><input type="checkbox" data-version={version.id} checked={selected} disabled={busy || !activeTargetId || !version.enabled} onChange={() => toggleCompatibilityVersion(version.id)} /><span className="detail-compatibility-logo">{asset ? <img src={asset} alt="" aria-hidden="true" /> : <span aria-hidden="true">{version.label}</span>}</span><span>{version.label}</span></label>; })}</div></div>)}</div> : <p className="detail-compatibility-empty">当前平台没有可用的官方兼容版本</p>}</section><div className="detail-copy-grid"><label className="detail-textarea-label" htmlFor="testing-content">测试内容<textarea id="testing-content" value={activeTesting.content ?? activeTesting.scope ?? ""} placeholder="记录本轮覆盖的功能、环境、结论和问题" disabled={busy || !activeTargetId} onChange={event => updateTesting({ content: event.target.value })} /></label></div><div className="detail-library-head detail-attachment-head"><h3>附件上传</h3><small>计划、用例或 XMind 可统一上传</small></div><div className="detail-upload"><FilePicker id="test-plan-attachment" summaryId="detail-plan-file-name" ariaLabel="选择附件（可多选）" files={planFiles} accept=".doc,.docx,.pdf,.xlsx,.xls,.csv,.xmind,.png,.jpg,.jpeg" disabled={busy} onChange={setPlanFiles} /><button className="detail-button" id="upload-test-plan" type="button" disabled={busy || !planFiles.length} onClick={() => void upload("plan")}>上传</button></div><FileList kind="files" listId="plan" ariaLabel="测试附件" items={testingAttachments} page={pages.plan} onPage={page => updatePage("plan", page)} emptyTitle="还没有测试附件" /></section>
      </aside>
    </div>
    <footer className="detail-footer"><p className="detail-feedback" id="detail-feedback" data-kind={messageKind} role="status" aria-live="polite" title={message}>{message}</p><div className="detail-footer-actions"><button className="detail-button" id="advance-stage" type="button" disabled={busy || dirty || task.currentProgress === "launched" || task.progressStatus === "blocked"} onClick={() => void advance()}>{task.currentProgress === "install-running" ? "变更为测试通过" : task.currentProgress === "test-passed" ? "标记已上线" : "推进下一阶段"}</button><button className="detail-button primary" id="save-state" type="button" disabled={busy || !dirty} onClick={() => void save()}>{visibleView === "execute" ? "保存摘要" : visibleView === "requirement" ? "保存需求内容" : visibleView === "files" ? "保存提测" : visibleView === "plan" ? "保存测试" : "保存任务状态"}</button></div></footer>
  </Dialog>;
}
