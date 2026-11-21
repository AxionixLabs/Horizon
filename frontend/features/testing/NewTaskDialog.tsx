import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { TASK_TYPES, type TaskType, type TestPriority, type WorkflowBoard } from "../../../src/release-testing/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import type { BoardStore } from "./board-store.js";
import { eligiblePeople, initialTaskDraft, projectTargets, reconcileTaskDraft, taskFormData, type NewTaskDraft } from "./new-task-model.js";
import { Dialog } from "../../shared/Dialog.js";
import { Select } from "../../shared/Select.js";
import { PlatformIcon, ProjectLogo } from "../../shared/BrandIcon.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { ApiError, requestJson } from "../../shared/api.js";
import "./new-task.css";

interface Props {
  board: WorkflowBoard;
  store: BoardStore;
  onCreated: (id: string) => void;
  onClose: () => void;
}
const priorities = [["P0", "最高"], ["P1", "高"], ["P2", "中"], ["P3", "低"]] as const;
const dateFields = [
  ["plannedSubmitDate", "candidate-planned-submit", "预计提测日期"],
  ["plannedCompletionDate", "candidate-planned-completion", "预计完成日期"],
  ["actualCompletionDate", "candidate-actual-completion", "实际完成日期"],
] as const;

export function NewTaskDialog({ board, store, onCreated, onClose }: Props) {
  const [draft, setDraft] = useState(() => initialTaskDraft(board));
  const [busy, setBusy] = useState(false), [invalid, setInvalid] = useState("");
  const draftRef = useRef(draft), saving = useRef(false), title = useRef<HTMLInputElement>(null);
  draftRef.current = draft;
  const { notify } = useFeedback();
  const update = <K extends keyof NewTaskDraft>(key: K, value: NewTaskDraft[K]) => { setDraft(current => ({ ...current, [key]: value })); setInvalid(""); };
  useEffect(() => {
    const result = reconcileTaskDraft(board, draftRef.current);
    if (result.draft === draftRef.current) return;
    setDraft(result.draft);
    notify(result.peopleChanged ? "人员设置已变化，请重新确认任务人员。" : "项目平台设置已变化，请重新确认适配范围。", true);
  }, [board, notify]);
  const close = () => { if (saving.current) notify("任务正在创建，请稍候。"); else onClose(); };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving.current) return;
    const current = store.getSnapshot().board ?? board, latest = reconcileTaskDraft(current, draft);
    if (latest.draft !== draft) { setDraft(latest.draft); notify("配置已变化，请重新确认任务信息后创建。", true); return; }
    const fail = (id: string, message: string) => { setInvalid(id); notify(message, true); document.querySelector<HTMLElement>(`#${id}-select .custom-select-trigger, #${id}:not([type=hidden])`)?.focus(); };
    if (!draft.projectId) { fail("project-id", current.projects.length ? "请选择项目。" : "需要新建项目。"); return; }
    if (!draft.title.trim()) { fail("candidate-title", "请填写任务标题。"); return; }
    if (!draft.ownerId) { fail("candidate-owner", "请选择任务主责。"); return; }
    const invalidDate = event.currentTarget.querySelector<HTMLInputElement>('input[type="date"]:invalid');
    if (invalidDate) { fail(invalidDate.id, "请填写有效日期。"); return; }
    saving.current = true; setBusy(true);
    try {
      const value = await requestJson<unknown>("/api/v1/management/tasks", { method: "POST", body: taskFormData(current, draft) });
      const id = value && typeof value === "object" && "id" in value && typeof value.id === "string" ? value.id : "";
      onClose();
      if (id) onCreated(id);
      try {
        await store.refresh();
        notify(id ? "任务已创建。" : "创建结果未完整返回，请核对任务列表。", !id);
      } catch { notify("任务已提交，列表暂未刷新，请刷新列表核对。", true); }
    } catch (error) {
      if (error instanceof ApiError && error.status !== undefined && error.status >= 200 && error.status < 300) {
        onClose();
        await store.refresh().catch(() => {});
        notify("创建响应未完整返回，请核对任务列表后再操作。", true);
      } else notify(error instanceof Error ? error.message : "创建失败，请重试。", true);
    }
    finally { saving.current = false; setBusy(false); }
  };
  const testers = eligiblePeople(board, "tester").map(person => ({ value: person.id, label: person.name }));
  const developers = eligiblePeople(board, "developer").map(person => ({ value: person.id, label: person.name }));
  const targets = projectTargets(board, draft.projectId);
  return createPortal(<div className="platform-new-task"><Dialog
    id="modal" className="modal modal-scroll" backdropClassName="modal-backdrop new-task-backdrop"
    titleId="modal-title" descriptionId="new-task-description" initialFocus={title} onClose={close}
  >
    <div className="modal-head">
      <div><h2 id="modal-title">新建任务</h2><p className="modal-subtitle" id="new-task-description">先补齐提测信息；创建后请在任务详情上传提测内容，再推进到待测试。</p></div>
      <button type="button" className="close" id="close-modal" aria-label="关闭" disabled={busy} onClick={close}>×</button>
    </div>
    <form id="candidate-form" noValidate onSubmit={event => void submit(event)} aria-busy={busy}>
      <div className="form-grid">
        <Select id="project-id" label="项目" value={draft.projectId}
          options={board.projects.map(project => ({ value: project.id, label: project.name, icon: <ProjectLogo project={project} /> }))}
          placeholder="选择项目" invalid={invalid === "project-id"} disabled={busy}
          onChange={id => { setDraft(current => ({ ...current, projectId: id, targetIds: projectTargets(board, id).map(target => target.id) })); setInvalid(""); }} />
        <Select id="candidate-task-type" label="任务类型" value={draft.taskType}
          options={TASK_TYPES.map(value => ({ value, label: value }))} disabled={busy} onChange={value => update("taskType", value as TaskType)} />
      </div>
      <label>任务标题<input ref={title} id="candidate-title" placeholder="例如：CT90C-2 多客户端适配" required value={draft.title} disabled={busy} aria-invalid={invalid === "candidate-title" || undefined} onChange={event => update("title", event.target.value)} /></label>
      <div className="form-grid">
        <Select id="candidate-owner" label="任务主责" value={draft.ownerId} options={testers} searchable required selectionUnit="人"
          emptyMessage="请先在设置中添加测试人员" disabled={busy} invalid={invalid === "candidate-owner"} onChange={value => update("ownerId", value)} />
        <Select id="candidate-supports" label="任务支撑" value={draft.supportIds} options={testers} multiple searchable selectionUnit="人"
          emptyMessage="请先在设置中添加测试人员" disabled={busy} onChange={value => update("supportIds", value)} />
      </div>
      <div className="form-grid">
        <Select id="candidate-developers" label="研发人员" value={draft.developerIds} options={developers} multiple searchable selectionUnit="人"
          emptyMessage="请先在设置中添加开发人员" disabled={busy} onChange={value => update("developerIds", value)} />
        <Select id="candidate-priority" label="优先级" value={draft.priority} options={priorities.map(([value, label]) => ({ value, label: `${value} · ${label}` }))}
          disabled={busy} onChange={value => update("priority", value as TestPriority)} />
      </div>
      <div className="form-grid date-grid">{dateFields.map(([field, id, label]) => <label key={field}>
        {label}<input id={id} type="date" value={draft[field]} disabled={busy} onChange={event => update(field, event.target.value)} />
      </label>)}</div>
      <fieldset disabled={busy}>
        <legend>适配端</legend><div className="app-picker" id="candidate-apps">{targets.map(target => <label className="app-choice" key={target.id}>
          <input type="checkbox" value={target.id} checked={draft.targetIds.includes(target.id)}
            onChange={event => update("targetIds", event.target.checked ? [...draft.targetIds, target.id] : draft.targetIds.filter(id => id !== target.id))} />
          <span><PlatformIcon platform={target.platform} />{target.name} · {platformLabel(target.platform)}</span>
        </label>)}{!targets.length && <p className="task-platform-empty">此项目暂无适配平台，可稍后在设置中配置。</p>}</div>
      </fieldset>
      <div className="form-foot">
        <button className="btn" type="button" id="cancel-modal" disabled={busy} onClick={close}>取消</button>
        <button className="btn primary" type="submit" disabled={busy}>{busy ? "创建中…" : "创建任务"}</button>
      </div>
    </form>
  </Dialog></div>, document.body);
}
