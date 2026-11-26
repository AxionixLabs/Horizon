import { Icon } from "../../shared/Icon.js";
import type { useTaskReport } from "./use-task-report.js";

/** The signature stage replaces advancement with the next report action. */
export function TaskReportAction({ state, busy, unsaved, canSign, onGenerate }: {
  state: ReturnType<typeof useTaskReport>;
  busy: boolean;
  unsaved: boolean;
  canSign: boolean;
  onGenerate: () => void;
}) {
  const generating = state.operation === "generate";
  const readable = Boolean(state.report && !state.report.signingBlockedReason && state.canRead);
  const signing = readable && canSign && state.report?.approvalState !== "signed";
  const label = generating ? "正在生成报告" : state.loading ? "读取报告中" : state.loadFailed ? "重新读取报告"
    : readable ? signing ? "前往签发" : "查看报告" : state.report ? "重新生成报告" : "生成报告";
  const enabled = !busy && !state.loading && !generating
    && (state.loadFailed ? state.canRead : readable || (state.canGenerate && state.eligible && !unsaved));
  const actionable = enabled && (!readable || state.loadFailed || signing);
  const className = `detail-button task-report-reminder${actionable ? " is-actionable" : ""}`;
  const content = <><Icon name={signing ? "arrow" : "report"} /><span>{label}</span></>;
  if (readable && enabled && !state.loadFailed) return <a id="advance-stage" className={className}
    href={`/api/v1/test-reports/${encodeURIComponent(state.report!.id)}/page`} target="_blank" rel="noopener noreferrer"
    title={signing ? "打开测试报告，核对后签发" : "在新标签页查看测试报告"}>{content}</a>;
  const title = state.loadFailed ? state.error : !readable && unsaved ? "请先保存修改并上传或移除待上传附件"
    : !state.canGenerate ? "由管理员或超管生成并签发报告" : state.report?.signingBlockedReason || "生成测试报告后，由管理员或超管核对签发";
  return <button id="advance-stage" className={className} type="button" disabled={!enabled}
    aria-busy={generating || state.loading} title={title}
    onClick={() => { if (state.loadFailed) void state.reload(); else onGenerate(); }}>{content}</button>;
}
