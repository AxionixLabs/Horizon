import type { Ref } from "react";
import type { DeliveryProject, PlatformProgress, ReleaseCandidate, SoftwareTarget, WorkflowBoard } from "../../../src/release-testing/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { PlatformIcon, ProjectLogo } from "../../shared/BrandIcon.js";
import { Icon } from "../../shared/Icon.js";
import { dateLabel } from "./task-detail-model.js";
import type { useTaskReport } from "./use-task-report.js";

export function TaskDetailHeader({ task, project, target, report, busy, closeRef, onClose, onGenerate, onOverview, onReports }: {
  task: ReleaseCandidate;
  project?: DeliveryProject;
  target?: SoftwareTarget;
  report: ReturnType<typeof useTaskReport>;
  busy: boolean;
  closeRef: Ref<HTMLButtonElement>;
  onClose: () => void;
  onGenerate: () => void;
  onOverview: () => void;
  onReports: () => void;
}) {
  const actionable = report.entryActionable && !busy && !report.loading && !report.loadFailed;
  return <header className="detail-header">
    <div className="detail-heading-copy">
      <div className="detail-context">
        {project && <ProjectLogo project={project} />}
        <span>{project?.name ?? task.projectId} · {task.taskType} · {task.priority}</span>
      </div>
      <div className={`detail-scope-identity${target ? " is-platform" : ""}`} data-detail-platform-context={target?.id}>
        {target ? <PlatformIcon platform={target.platform} /> : <Icon name="tasks" />}
        <strong>{target ? `${platformLabel(target.platform)} · 平台详情` : "任务总览"}</strong>
        {target ? <button type="button" disabled={busy} onClick={onOverview}>返回任务总览</button> : <span>{task.linkedTargets.length} 个平台</span>}
      </div>
      <h2 id="evidence-title" title={task.title}>{task.title}</h2>
      <div className="detail-dates"><span>创建于 {dateLabel(task.createdAt)}</span><span>更新于 {dateLabel(task.updatedAt)}</span></div>
    </div>
    {!target ? <button id="task-report-entry" className="task-report-entry" type="button" onClick={onReports}><Icon name="report" /><span>报告汇总</span></button> : report.report && report.canRead
      ? <a id="task-report-entry" className="task-report-entry" href={`/api/v1/test-reports/${encodeURIComponent(report.report.id)}/page`}
        target="_blank" rel="noopener noreferrer" aria-label="查看测试报告（新标签页）">
        <Icon name="report" /><span>查看测试报告</span><small>{report.approvalLabel}</small>
      </a>
      : <button id="task-report-entry" className={`task-report-entry${actionable ? " is-actionable" : ""}`} type="button"
        disabled={!report.canGenerate || !report.eligible || busy || report.loading} aria-busy={report.operation === "generate"}
        title={report.error || report.entryLabel} onClick={onGenerate}>
        <span className="task-report-print" aria-hidden="true"><Icon name="report" /></span>
        <span>{report.entryLabel}</span>
        <span className="task-report-entry-arrow" aria-hidden="true"><Icon name="arrow" /></span>
      </button>}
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
