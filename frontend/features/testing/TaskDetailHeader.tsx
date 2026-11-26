import type { Ref } from "react";
import type { DeliveryProject, PlatformProgress, ReleaseCandidate, SoftwareTarget, WorkflowBoard } from "../../../src/release-testing/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { PlatformIcon, ProjectLogo } from "../../shared/BrandIcon.js";
import { Icon } from "../../shared/Icon.js";
import { dateLabel } from "./task-detail-model.js";
import { TaskReportAction, type ReportEntryState } from "./TaskReportAction.js";

export function TaskDetailHeader({ task, project, target, reportEntry, busy, closeRef, onClose, onOverview, onReports }: {
  task: ReleaseCandidate;
  project?: DeliveryProject;
  target?: SoftwareTarget;
  reportEntry: ReportEntryState;
  busy: boolean;
  closeRef: Ref<HTMLButtonElement>;
  onClose: () => void;
  onOverview: () => void;
  onReports: () => void;
}) {
  const projectName = project?.name ?? task.projectId;
  const scopeLabel = target ? `${platformLabel(target.platform)} · 平台详情` : "任务总览";
  return <header className="detail-header">
    <div className="detail-heading-copy">
      <div className={`detail-scope-identity${target ? " is-platform" : ""}`} data-detail-platform-context={target?.id}>
        <span className="detail-scope-icon" aria-hidden="true">{target ? <PlatformIcon platform={target.platform} /> : project ? <ProjectLogo project={project} /> : <Icon name="tasks" />}</span>
        {target ? <button className="detail-project-link" type="button" aria-label="返回任务总览" title={`${projectName} · 返回任务总览`} disabled={busy} onClick={onOverview}>{projectName}</button> : <span className="detail-project-name" title={projectName}>{projectName}</span>}
        <span className="detail-scope-separator" aria-hidden="true">/</span>
        <span className="detail-scope-label" title={scopeLabel}>{scopeLabel}</span>
      </div>
      <h2 id="evidence-title" title={task.title}>{task.title}</h2>
      <div className="detail-meta">
        <span className="detail-task-meta">{task.taskType} · {task.priority}{!target && ` · ${task.linkedTargets.length} 个平台`}</span>
        <div className="detail-dates"><span>创建于 {dateLabel(task.createdAt)}</span><span>更新于 {dateLabel(task.updatedAt)}</span></div>
      </div>
    </div>
    {!target && <TaskReportAction id="task-report-entry" label="测试报告" disabled={busy || !reportEntry.available}
      actionable={reportEntry.actionable} title={!reportEntry.available ? "暂无可查看或生成的报告" : "选择报告平台，生成或查看测试报告"} onClick={onReports} />}
    <button className="detail-close" id="close-evidence" ref={closeRef} type="button" aria-label="关闭任务详情" onClick={onClose}>
      <span aria-hidden="true">×</span>
    </button>
  </header>;
}

export function TaskDetailRoute({ stages, progress }: {
  stages: WorkflowBoard["stages"];
  progress: Pick<ReleaseCandidate, "currentProgress" | "checkpoints" | "progressStatus" | "releaseState"> | PlatformProgress;
}) {
  const activeIndex = stages.findIndex(stage => stage.id === progress.currentProgress);
  const releaseLabel = progress.releaseState === "launched" ? "已上线" : progress.releaseState === "pending-release" ? "待发布" : "待签发";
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
