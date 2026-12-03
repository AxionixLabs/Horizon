import type { Ref } from "react";
import type { DeliveryProject, PlatformProgress, ReleaseCandidate, TaskType, WorkflowBoard } from "../../../src/release-testing/types.js";
import { TASK_TYPE_OPTIONS } from "../../../src/release-testing/task-types.js";
import { Select } from "../../shared/Select.js";
import { ProjectLogo } from "../../shared/BrandIcon.js";
import { Icon } from "../../shared/Icon.js";
import { dateLabel } from "./task-detail-model.js";
import { TaskReportAction, type ReportEntryState } from "./TaskReportAction.js";
import { TaskTitleEditor, type TaskTitleEditorProps } from "./TaskTitleEditor.js";
import { TaskStatusNotice, type DetailFeedbackKind } from "./TaskDetailFeedback.js";

export function TaskDetailHeader({ task, project, titleEditor, typeEditor, notice, noticeLabel, noticeKind, onReload, reportEntry, reportWarning, showReports = true, busy, closeRef, onClose, onReports }: {
  task: ReleaseCandidate;
  titleEditor: TaskTitleEditorProps;
  typeEditor: { value: TaskType; canEdit: boolean; onChange: (value: TaskType) => void };
  notice?: string;
  noticeLabel: string;
  noticeKind?: DetailFeedbackKind;
  onReload?: () => void;
  project?: DeliveryProject;
  reportEntry: ReportEntryState;
  reportWarning?: string;
  showReports?: boolean;
  busy: boolean;
  closeRef: Ref<HTMLButtonElement>;
  onClose: () => void;
  onReports: () => void;
}) {
  const projectName = project?.name ?? task.projectId;
  const updatedLabel = `更新于 ${dateLabel(task.updatedAt)}`;
  return <header className="detail-header" data-reports={showReports} inert={busy}>
    <div className="detail-heading-copy">
      <div className="detail-context">
        {project ? <ProjectLogo project={project} /> : <Icon name="tasks" />}
        <span className="detail-project-name" title={projectName}>{projectName}</span><span aria-hidden="true">·</span>
        {typeEditor.canEdit ? <div className="detail-type-editor"><Select id="task-type" label="任务类型" value={typeEditor.value}
          options={TASK_TYPE_OPTIONS} menuMinWidth={300} disabled={busy} onChange={value => typeEditor.onChange(value as TaskType)} /></div>
          : <span className="detail-task-type" title={task.taskType}>{task.taskType}</span>}
      </div>
      <TaskTitleEditor {...titleEditor} />
      <div className="detail-dates">
        <span>创建于 {dateLabel(task.createdAt)}</span>
        <div className="detail-update" data-notice={Boolean(notice)}>
          <span className="detail-updated-time" aria-hidden={notice ? true : undefined}>{updatedLabel}</span>
          <TaskStatusNotice message={notice || ""} label={noticeLabel} context={updatedLabel} kind={noticeKind} onReload={onReload} />
        </div>
      </div>
    </div>
    {showReports && <TaskReportAction id="task-report-entry" label="测试报告" disabled={!reportEntry.available}
      actionable={reportEntry.actionable} warning={reportWarning} title={!reportEntry.available ? "暂无可查看或生成的报告" : "在新标签页打开报告工作页"} onClick={onReports} />}
    <button className="detail-close" id="close-evidence" ref={closeRef} type="button" aria-label="关闭任务详情" onClick={onClose}>
      <span aria-hidden="true">×</span>
    </button>
  </header>;
}

export function TaskDetailRoute({ stages, progress }: {
  stages: Readonly<WorkflowBoard["stages"]>;
  progress: Pick<ReleaseCandidate, "currentProgress" | "checkpoints" | "progressStatus" | "releaseState"> | PlatformProgress;
}) {
  const activeIndex = stages.findIndex(stage => stage.id === progress.currentProgress);
  const releaseLabel = progress.releaseState === "launched" ? "已上线" : progress.releaseState === "pending-release" ? "待发布" : progress.releaseState === "pending-signature" ? "待签发" : stages.at(-1)?.shortLabel ?? "待发布";
  return <ol className="detail-route" id="detail-route" aria-label="平台流程">
    {stages.map((stage, index) => {
      const passed = progress.checkpoints[stage.id]?.status === "passed";
      const active = stage.id === progress.currentProgress;
      const next = activeIndex >= 0 && index === activeIndex + 1;
      const blocked = active && progress.progressStatus === "blocked";
      const terminal = stage.id === "release-flow" && progress.releaseState === "launched";
      const connector = index === stages.length - 1 ? "" : index < activeIndex ? " is-connector-passed" : index === activeIndex ? blocked ? " is-connector-blocked" : " is-connector-current" : " is-connector-pending";
      const status = active ? "当前阶段" : passed ? "已完成" : progress.checkpoints[stage.id]?.status === "skipped" ? "超管调整时跳过，未标记完成" : next ? "下一阶段" : "未完成";
      return <li key={stage.id}
        className={`detail-stop${passed ? " is-passed" : ""}${active ? " is-current" : ""}${next ? " is-next" : ""}${blocked ? " is-blocked" : ""}${terminal ? " is-terminal" : ""}${connector}`}
        aria-current={active ? "step" : undefined} title={`${stage.id === "release-flow" ? releaseLabel : stage.label} · ${status}`}>
        <span className="detail-stop-line"><span className="detail-tick">{passed ? "✓" : index + 1}</span></span>
        {index < stages.length - 1 && <span className="detail-stop-connector" aria-hidden="true" />}
        <span className="detail-stop-label">{stage.id === "release-flow" ? releaseLabel : stage.shortLabel}</span>
      </li>;
    })}
  </ol>;
}
