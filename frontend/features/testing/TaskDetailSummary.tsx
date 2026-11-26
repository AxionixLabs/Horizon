import type { ReleaseCandidate, SoftwareTarget, TaskAssignees, TestPersonnel, WorkflowBoard } from "../../../src/release-testing/types.js";
import { supportsProgressStatus } from "../../../src/release-testing/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import { Select, type SelectOption } from "../../shared/Select.js";
import { PersonSelect } from "../../shared/PersonSelect.js";
import { ProgressControl } from "./ProgressControl.js";
import { taskProgressLabel } from "./board-model.js";
import { TASK_PERSON_LABELS } from "./task-labels.js";
import { DetailSection } from "./TaskDetailLayout.js";
import type { Draft } from "./task-detail-model.js";

export function DetailPeople({ task }: { task: ReleaseCandidate }) {
  return <dl className="detail-people" id="detail-people">
    {[
      { label: TASK_PERSON_LABELS.owner, value: task.owner },
      { label: TASK_PERSON_LABELS.support, value: task.testSupports.join("、") },
      { label: TASK_PERSON_LABELS.related, value: task.developers.join("、") },
    ].map(person => <div key={person.label}><dt>{person.label}</dt><dd title={person.value || "未分配"}>{person.value || "未分配"}</dd></div>)}
  </dl>;
}

export function DetailPeopleEditor({ personnel, value, disabled, onChange }: {
  personnel: TestPersonnel[];
  value?: TaskAssignees;
  disabled: boolean;
  onChange: (value: TaskAssignees) => void;
}) {
  const selected = value ?? { ownerId: "", supportIds: [], relatedIds: [] };
  const selectedIds = new Set([selected.ownerId, ...selected.supportIds, ...selected.relatedIds].filter(Boolean));
  const options: SelectOption[] = personnel.filter(person => person.enabled || selectedIds.has(person.id)).map(person => ({
    value: person.id, label: person.name, disabled: !person.enabled,
    description: [person.department, person.position, `userid：${person.userId}`, !person.enabled ? "已停用" : ""].filter(Boolean).join(" · "),
  }));
  for (const id of selectedIds) if (!options.some(option => option.value === id)) options.push({ value: id, label: "人员已移除", description: id, disabled: true });
  return <div className="detail-people detail-people-editor" id="detail-people">
    <PersonSelect id="detail-owner" label={TASK_PERSON_LABELS.owner} required value={selected.ownerId} options={options} disabled={disabled}
      onChange={ownerId => onChange({ ...selected, ownerId })} />
    <PersonSelect id="detail-supports" label={TASK_PERSON_LABELS.support} multiple value={selected.supportIds} options={options} disabled={disabled}
      onChange={supportIds => onChange({ ...selected, supportIds })} />
    <PersonSelect id="detail-related" label={TASK_PERSON_LABELS.related} multiple value={selected.relatedIds} options={options} disabled={disabled}
      onChange={relatedIds => onChange({ ...selected, relatedIds })} />
  </div>;
}

export function DetailPlatformEntries({ board, task, targets, selectedId, compact = false, disabled, onSelect }: {
  board: WorkflowBoard;
  task: ReleaseCandidate;
  targets: SoftwareTarget[];
  selectedId: string;
  compact?: boolean;
  disabled: boolean;
  onSelect: (id: string) => void;
}) {
  return <div className={`detail-platform-entries${compact ? " is-compact" : ""}`} role="group" aria-label="选择操作平台">{targets.map(target => <button type="button" className="detail-platform-entry" key={target.id}
    data-detail-platform={target.id} aria-pressed={selectedId === target.id} disabled={disabled} onClick={() => onSelect(target.id)}>
    <PlatformIcon platform={target.platform} /><strong>{platformLabel(target.platform)}</strong>
    <span className="detail-platform-stage">{task.targetProgress?.[target.id] ? taskProgressLabel(board, task.targetProgress[target.id]!) : "—"}</span>
    <span className="detail-platform-percent">{supportsProgressStatus(task.targetProgress?.[target.id]?.currentProgress ?? "to-submit") ? `${task.targetProgress?.[target.id]?.progressPercent ?? 0}%` : "—"}</span>
  </button>)}</div>;
}

export function DetailPlatformPrompt({ onReload }: { onReload?: () => void }) {
  return <div className="detail-platform-prompt">{onReload ? <div><p>平台已移除，未保存内容仍保留在本页</p><button className="detail-button" type="button" onClick={onReload}>重新载入任务</button></div> : "请选择上方平台"}</div>;
}

export function DetailPlatformSelection({ targets, selectedIds, disabled, onChange }: {
  targets: SoftwareTarget[];
  selectedIds: string[];
  disabled: boolean;
  onChange: (ids: string[]) => void;
}) {
  return <fieldset className="detail-platform-field">
    <legend>适配平台 <small id="detail-platform-count">{selectedIds.length} 个已选</small></legend>
    <div className="detail-platforms" id="detail-apps">
      {targets.length ? targets.map(target => <label className="detail-platform" key={target.id} title={`${target.name} · ${platformLabel(target.platform)}`}>
        <input type="checkbox" data-detail-target={target.id} value={target.id} checked={selectedIds.includes(target.id)} disabled={disabled}
          onChange={event => onChange(event.target.checked ? [...selectedIds, target.id] : selectedIds.filter(id => id !== target.id))} />
        <span><PlatformIcon platform={target.platform} /><span className="detail-platform-name">{platformLabel(target.platform)}</span></span>
      </label>) : <p className="detail-feedback">当前项目尚未配置适配平台</p>}
    </div>
  </fieldset>;
}

export function DetailProgressFields({ draft, progressOptions, statusEnabled, showBlockers, canCorrect, canStatus, onStage, onChange }: {
  draft: Draft;
  progressOptions: SelectOption[];
  statusEnabled: boolean;
  showBlockers: boolean;
  canCorrect: boolean;
  canStatus: boolean;
  onStage: (progress: string) => void;
  onChange: (change: Partial<Draft>) => void;
}) {
  const statusOptions: SelectOption[] = [
    { value: "in-progress", label: "测试中" }, { value: "blocked", label: "待修复" },
    { value: "paused", label: "已暂停" }, { value: "completed", label: "已完成" },
  ];
  return <DetailSection title="平台执行" className="detail-progress-section">
    <div className="detail-fields">
      <Select id="task-progress" label="平台进度" options={progressOptions} value={draft.progress} onChange={onStage} disabled={!canCorrect} />
      <Select id="task-progress-status" label="平台状态" options={statusOptions} value={statusEnabled ? draft.progressStatus : ""}
        onChange={value => onChange({ progressStatus: value as Draft["progressStatus"], progressPercent: value === "completed" ? 100 : Math.min(draft.progressPercent, 99) })}
        disabled={!canStatus || !statusEnabled} placeholder="该阶段不适用" />
      <ProgressControl value={statusEnabled ? draft.progressPercent : undefined} disabled={!canStatus || !statusEnabled}
        onChange={value => onChange({ progressPercent: value, progressStatus: value === 100 ? "completed" : draft.progressStatus === "completed" ? "in-progress" : draft.progressStatus })} />
    </div>
    <label className="detail-blockers" hidden={!showBlockers}>
      阻塞说明{statusEnabled && draft.progressStatus === "paused" ? "（必填）" : ""}
      <input id="task-blockers" readOnly={!canStatus} value={draft.blockers} aria-required={statusEnabled && draft.progressStatus === "paused"}
        placeholder="有阻塞时填写，多个原因用分号隔开" autoComplete="off" disabled={!canStatus || !statusEnabled}
        onChange={event => onChange({ blockers: event.target.value })} />
    </label>
  </DetailSection>;
}
