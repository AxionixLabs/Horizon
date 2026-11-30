import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { TASK_TYPES, type TaskType, type TestPriority, type WorkflowBoard } from "../../../src/release-testing/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import type { BoardStore } from "./board-store.js";
import { initialTaskDraft, projectTargets, reconcileTaskDraft, taskFormData, type NewTaskDraft } from "./new-task-model.js";
import { taskPersonnelOptions } from "./task-personnel.js";
import { Dialog } from "../../shared/Dialog.js";
import { Select } from "../../shared/Select.js";
import { AssignmentNoticeField } from "./AssignmentNoticeField.js";
import { PersonSelect } from "../../shared/PersonSelect.js";
import { PlatformIcon, ProjectLogo } from "../../shared/BrandIcon.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { ApiError, requestJson } from "../../shared/api.js";
import { TASK_PERSON_LABELS } from "./task-labels.js";
import "./new-task.css";

interface Props {
  board: WorkflowBoard;
  store: BoardStore;
  onCreated: (id: string) => void;
  onClose: () => void;
}
const priorities = [["P0", "最高"], ["P1", "高"], ["P2", "中"], ["P3", "低"]] as const;
export function NewTaskDialog({ board, store, onCreated, onClose }: Props) {
  const [draft, setDraft] = useState(() => initialTaskDraft(board));
  const [notifyOwner, setNotifyOwner] = useState(true);
  useEffect(() => setNotifyOwner(true), [draft.ownerId]);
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
    saving.current = true; setBusy(true);
    try {
      const value = await requestJson<unknown>("/api/v1/management/tasks", { method: "POST", body: taskFormData(current, draft, notifyOwner) });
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
  const people = taskPersonnelOptions(board.personnel ?? []);
  const targets = projectTargets(board, draft.projectId);
  return createPortal(<div className="platform-new-task"><Dialog
    id="modal" className="modal modal-scroll" backdropClassName="modal-backdrop new-task-backdrop"
    titleId="modal-title" descriptionId="new-task-description" initialFocus={title} onClose={close}
  >
    <div className="modal-head">
      <div><h2 id="modal-title">新建任务</h2><p className="modal-subtitle" id="new-task-description">先建立任务，需求内容与各平台进度可在详情中补充。</p></div>
      <button type="button" className="close" id="close-modal" aria-label="关闭" disabled={busy} onClick={close}>×</button>
    </div>
    <form id="candidate-form" noValidate onSubmit={event => void submit(event)} aria-busy={busy}>
      <div className="new-task-form-body">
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
          <AssignmentNoticeField business={board.projects.find(project => project.id === draft.projectId)?.business ?? "app"} ownerId={draft.ownerId} changed notify={notifyOwner} onNotify={setNotifyOwner} disabled={busy}>
          <PersonSelect id="candidate-owner" label={TASK_PERSON_LABELS.owner} value={draft.ownerId} options={[{ value: "", label: "待分配" }, ...people]} placeholder="待分配"
            emptyMessage="请先在设置中添加人员" disabled={busy} invalid={invalid === "candidate-owner"} onChange={value => update("ownerId", value)} />
          </AssignmentNoticeField>
          <PersonSelect id="candidate-supports" label={TASK_PERSON_LABELS.support} value={draft.supportIds} options={people} multiple
            emptyMessage="请先在设置中添加人员" disabled={busy} onChange={value => update("supportIds", value)} />
        </div>
        <div className="form-grid">
          <PersonSelect id="candidate-developers" label={TASK_PERSON_LABELS.related} value={draft.relatedIds} options={people} multiple
            emptyMessage="请先在设置中添加人员" disabled={busy} onChange={value => update("relatedIds", value)} />
          <Select id="candidate-priority" label="优先级" value={draft.priority} options={priorities.map(([value, label]) => ({ value, label: `${value} · ${label}` }))}
            disabled={busy} onChange={value => update("priority", value as TestPriority)} />
        </div>
        <fieldset disabled={busy}>
          <legend>适配平台</legend><div className="app-picker" id="candidate-apps">{targets.map(target => <label className="app-choice" key={target.id}>
            <input type="checkbox" value={target.id} checked={draft.targetIds.includes(target.id)}
              onChange={event => update("targetIds", event.target.checked ? [...draft.targetIds, target.id] : draft.targetIds.filter(id => id !== target.id))} />
            <span><PlatformIcon platform={target.platform} />{target.name} · {platformLabel(target.platform)}</span>
          </label>)}{!targets.length && <p className="task-platform-empty">此项目暂无适配平台，可稍后在设置中配置。</p>}</div>
        </fieldset>
      </div>
      <div className="form-foot">
        <button className="btn" type="button" id="cancel-modal" disabled={busy} onClick={close}>取消</button>
        <button className="btn primary" type="submit" disabled={busy}>{busy ? "创建中…" : "创建任务"}</button>
      </div>
    </form>
  </Dialog></div>, document.body);
}
