import type { RefObject } from "react";
import type { ReleaseCandidate, SoftwareTarget, TaskAssignees, TestPersonnel } from "../../../src/release-testing/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import { DatePicker } from "../../shared/DatePicker.js";
import { Select, type SelectOption } from "../../shared/Select.js";
import { AssignmentNoticeField } from "./AssignmentNoticeField.js";
import { PersonSelect } from "../../shared/PersonSelect.js";
import { ProgressControl } from "./ProgressControl.js";
import { TASK_PERSON_LABELS } from "./task-labels.js";
import { taskPersonnelOptions } from "./task-personnel.js";
import type { Draft } from "./task-detail-model.js";
import { DetailInput } from "./TaskDetailLayout.js";
import { TaskFieldFeedback } from "./TaskDetailFeedback.js";
import { PAUSED_REASON_REQUIRED, progressBlockersLabel, workflowStatusLabels } from "../../../src/release-testing/workflow-labels.js";
import { taskOwnerIssue } from "../../../src/release-testing/task-permissions.js";

export function DetailCompletionFields({ draft, disabled, priorityDisabled, onChange }: {
  draft: Draft;
  disabled: boolean;
  priorityDisabled: boolean;
  onChange: (change: Partial<Draft>) => void;
}) {
  return <div className="detail-fields detail-schedule-fields" role="group" aria-label="任务优先级与完成时间">
    <Select id="task-priority" label="优先级" value={draft.priority} disabled={priorityDisabled}
      options={["P0", "P1", "P2", "P3"].map(value => ({ value, label: value }))} onChange={priority => onChange({ priority: priority as Draft["priority"] })} />
    <label className="detail-input-label" htmlFor="task-planned-completion">预计完成时间
      <DatePicker id="task-planned-completion" value={draft.plannedCompletionDate} disabled={disabled} ariaLabel="打开预计完成时间选择器" calendarLabel="选择预计完成时间"
        onChange={plannedCompletionDate => onChange({ plannedCompletionDate })} />
    </label>
    <label className="detail-input-label" htmlFor="task-actual-completion">实际完成时间
      <DatePicker id="task-actual-completion" value={draft.actualCompletionDate} disabled={disabled} ariaLabel="打开实际完成时间选择器" calendarLabel="选择实际完成时间"
        onChange={actualCompletionDate => onChange({ actualCompletionDate })} />
    </label>
  </div>;
}

export function DetailPeople({ task }: { task: ReleaseCandidate }) {
  return <dl className="detail-people" id="detail-people">
    {[
      { label: TASK_PERSON_LABELS.owner, value: task.owner || "待分配" },
      { label: TASK_PERSON_LABELS.support, value: task.testSupports.join("、") },
      { label: TASK_PERSON_LABELS.related, value: task.developers.join("、") },
    ].map(person => <div key={person.label}><dt>{person.label}</dt><dd title={person.value || "未分配"}>{person.value || "未分配"}</dd></div>)}
  </dl>;
}

export function DetailPeopleEditor({ personnel, value, disabled, onChange, assignment }: {
  personnel: TestPersonnel[];
  value?: TaskAssignees;
  assignment: { taskId: string; version: string; savedOwnerId: string };
  disabled: boolean;
  onChange: (value: TaskAssignees) => void;
}) {
  const selected = value ?? { ownerId: "", supportIds: [], relatedIds: [] };
  const options = taskPersonnelOptions(personnel, [selected.ownerId, ...selected.supportIds, ...selected.relatedIds]);
  const ownerIssue = taskOwnerIssue({ assignees: selected }, personnel);
  return <div className="detail-people detail-people-editor" id="detail-people">
    <div className="detail-owner-editor" data-owner-invalid={ownerIssue ? "true" : undefined}>
      <AssignmentNoticeField {...assignment} ownerId={selected.ownerId} changed={selected.ownerId !== assignment.savedOwnerId} disabled={disabled}>
      <PersonSelect id="detail-owner" label={TASK_PERSON_LABELS.owner} value={selected.ownerId} options={[{ value: "", label: "待分配" }, ...options]} placeholder="待分配" disabled={disabled}
        invalid={Boolean(ownerIssue)} onChange={ownerId => onChange({ ...selected, ownerId })} />
      </AssignmentNoticeField>
    </div>
    <PersonSelect id="detail-supports" label={TASK_PERSON_LABELS.support} multiple value={selected.supportIds} options={options} disabled={disabled}
      removableTags onChange={supportIds => onChange({ ...selected, supportIds })} />
    <PersonSelect id="detail-related" label={TASK_PERSON_LABELS.related} multiple value={selected.relatedIds} options={options} disabled={disabled}
      removableTags onChange={relatedIds => onChange({ ...selected, relatedIds })} />
  </div>;
}

export function DetailPlatformEntries({ targets, selectedId, disabled, onSelect }: {
  targets: SoftwareTarget[];
  selectedId: string;
  disabled: boolean;
  onSelect: (id: string) => void;
}) {
  return <div className="detail-platform-entries" role="group" aria-label="选择操作平台">{targets.map(target => <button type="button" className="detail-platform-entry" key={target.id}
    data-detail-platform={target.id} data-platform-kind={target.platform} aria-pressed={selectedId === target.id} disabled={disabled} onClick={() => onSelect(target.id)}>
    <PlatformIcon platform={target.platform} /><strong>{platformLabel(target.platform)}</strong>
  </button>)}</div>;
}

export function DetailPlatformPrompt() {
  return <div className="detail-platform-prompt">请选择上方平台</div>;
}

export function DetailProgressFields({ draft, progressOptions, statusEnabled, showBlockers, blockersInvalid, blockersRef, canCorrect, canStatus, onStage, onChange }: {
  draft: Draft;
  progressOptions: SelectOption[];
  statusEnabled: boolean;
  showBlockers: boolean;
  blockersInvalid: boolean;
  blockersRef: RefObject<HTMLInputElement | null>;
  canCorrect: boolean;
  canStatus: boolean;
  onStage: (progress: string) => void;
  onChange: (change: Partial<Draft>) => void;
}) {
  const statusOptions: SelectOption[] = Object.entries(workflowStatusLabels(draft.progress)).map(([value, label]) => ({ value, label }));
  const blockersLabel = progressBlockersLabel(draft.progressStatus);
  return <section className="detail-progress-section" aria-label="平台进度设置">
    <div className="detail-fields">
      <Select id="task-progress" label="平台进度" options={progressOptions} value={draft.progress} onChange={onStage} disabled={!canCorrect} />
      <Select id="task-progress-status" label="平台状态" options={statusOptions} value={statusEnabled ? draft.progressStatus : ""}
        onChange={value => onChange({ progressStatus: value as Draft["progressStatus"], progressPercent: value === "completed" ? 100 : Math.min(draft.progressPercent, 99) })}
        disabled={!canStatus || !statusEnabled} placeholder="该阶段不适用" />
      <ProgressControl value={statusEnabled ? draft.progressPercent : undefined} disabled={!canStatus || !statusEnabled}
        onChange={value => onChange({ progressPercent: value, progressStatus: value === 100 ? "completed" : draft.progressStatus === "completed" ? "in-progress" : draft.progressStatus })} />
    </div>
    <div className="detail-blockers" hidden={!showBlockers}>
      <label htmlFor="task-blockers">{blockersLabel}{statusEnabled && draft.progressStatus === "paused" ? "（必填）" : ""}</label>
      <input id="task-blockers" ref={blockersRef} readOnly={!canStatus} value={draft.blockers} aria-required={statusEnabled && draft.progressStatus === "paused"}
        aria-invalid={blockersInvalid || undefined} aria-describedby={blockersInvalid ? "task-blockers-error" : undefined}
        placeholder={draft.progressStatus === "paused" ? "填写暂停原因，多个原因用分号隔开" : "有阻塞时填写，多个原因用分号隔开"} autoComplete="off" disabled={!canStatus || !statusEnabled}
        onChange={event => onChange({ blockers: event.target.value })} />
      <TaskFieldFeedback id="task-blockers-error" message={blockersInvalid ? PAUSED_REASON_REQUIRED : ""} inputRef={blockersRef} />
    </div>
  </section>;
}
