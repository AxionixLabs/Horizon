import type { Ref } from "react";
import type { DeliveryProject, PlatformProgress, ReleaseCandidate, WorkflowBoard } from "../../../src/release-testing/types.js";
import { ProjectLogo } from "../../shared/BrandIcon.js";
import { Icon } from "../../shared/Icon.js";
import { dateLabel } from "./task-detail-model.js";
import { TaskReportAction, type ReportEntryState } from "./TaskReportAction.js";
import { TaskTitleEditor, type TaskTitleEditorProps } from "./TaskTitleEditor.js";
import { TaskStatusNotice, type DetailFeedbackKind } from "./TaskDetailFeedback.js";

export function TaskDetailHeader({ task, project, titleEditor, notice, noticeLabel, noticeKind, onReload, reportEntry, showReports = true, busy, closeRef, onClose, onReports }: {
  task: ReleaseCandidate;
  titleEditor: TaskTitleEditorProps;
  notice?: string;
  noticeLabel: string;
  noticeKind?: DetailFeedbackKind;
  onReload?: () => void;
  project?: DeliveryProject;
  reportEntry: ReportEntryState;
  showReports?: boolean;
  busy: boolean;
  closeRef: Ref<HTMLButtonElement>;
  onClose: () => void;
  onReports: () => void;
}) {
  const projectName = project?.name ?? task.projectId;
  return <header className="detail-header" data-reports={showReports} inert={busy}>
    <div className="detail-heading-copy">
      <div className="detail-context">
        {project ? <ProjectLogo project={project} /> : <Icon name="tasks" />}
        <span title={`${projectName} · ${task.taskType}`}>{projectName} · {task.taskType}</span>
      </div>
      <TaskTitleEditor {...titleEditor} />
      <div className="detail-dates"><span>创建于 {dateLabel(task.createdAt)}</span><span>更新于 {dateLabel(task.updatedAt)}</span></div>
    </div>
    <TaskStatusNotice message={notice || ""} label={noticeLabel} kind={noticeKind} onReload={onReload} />
    {showReports && <TaskReportAction id="task-report-entry" label="测试报告" disabled={!reportEntry.available}
      actionable={reportEntry.actionable} title={!reportEntry.available ? "暂无可查看或生成的报告" : "在新标签页打开报告工作页"} onClick={onReports} />}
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
