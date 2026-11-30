import { taskNotificationActions, taskNotificationAudience, taskNotificationText, type TaskNotificationReceipt } from "../../../src/release-testing/notification-model.js";

export const notificationStatusLabels: Record<string, string> = { pending: "等待入队", queued: "已入队，等待发送", processing: "发送中", retrying: "正在重试", sent: "已发送", skipped: "已跳过", failed: "发送失败", enqueue_failed: "入队失败", cancelled: "已取消" };

export function TaskNotificationHistory({ records, busy, onReload, onRetry }: { records: TaskNotificationReceipt[]; busy: boolean; onReload: () => void; onRetry?: (record: TaskNotificationReceipt) => void }) {
  return <NotificationHistory records={records.map(record => ({ ...record, ...taskNotificationText(record.content),
    audience: taskNotificationAudience(record.content), actions: taskNotificationActions(record.content),
    canRetry: !!onRetry && ["failed", "enqueue_failed"].includes(record.status) }))} busy={busy} onReload={onReload}
    onRetry={id => { const record = records.find(record => record.id === id); if (record) onRetry?.(record); }} />;
}

export interface NotificationHistoryEntry {
  id: string; createdAt: string; destination: string; status: string; title: string; body: string; audience: string;
  actions: Array<{ title: string; url: string }>; canRetry: boolean;
}
export function NotificationHistory({ records, busy, onReload, onRetry }: {
  records: NotificationHistoryEntry[]; busy: boolean; onReload: () => void; onRetry: (id: string) => void;
}) {
  return <>
    <div className="task-notification-history-toolbar">
      <div><h3>发送记录</h3><p>最多展示当前任务最近 20 条通知，可展开查看完整内容。</p></div>
      <button type="button" className="btn" disabled={busy} onClick={onReload}>重新读取</button>
    </div>
    {records.length ? <div className="task-notification-history-list">{records.map(record => {
      return <details className="task-notification-record" key={record.id}>
        <summary>
          <span className="task-notification-record-heading">
            <time dateTime={record.createdAt}>{new Date(record.createdAt).toLocaleString("zh-CN", { hour12: false })}</time>
            <strong>{record.title}</strong>
            <span>{record.destination} · 提醒范围：{record.audience}</span>
          </span>
          <span className="task-notification-record-status" data-status={record.status}>{notificationStatusLabels[record.status]}</span>
          <svg className="task-notification-record-arrow" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg>
        </summary>
        <div className="task-notification-record-content">
          <p>{record.body}</p>
          <div className="task-notification-links">{record.actions.map(action => <a key={action.url} className="task-notification-link" href={action.url} target="_blank" rel="noopener noreferrer">{action.title}</a>)}</div>
          {record.canRetry && <button type="button" className="btn" disabled={busy} onClick={() => onRetry(record.id)}>重试原消息</button>}
        </div>
      </details>;
    })}</div> : <div className="task-notification-history-empty"><h3>暂无通知记录</h3><p>确认预览并发送后，可在这里查看消息内容和投递结果。</p></div>}
  </>;
}
