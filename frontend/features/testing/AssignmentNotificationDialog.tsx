import { useEffect, useRef, useState } from "react";
import { assignmentText, type AssignmentPreview, type AssignmentReceipt, type AssignmentStatus } from "../../../src/release-testing/assignment-model.js";
import { taskNotificationTextIssue, type TaskNotificationDraft } from "../../../src/release-testing/notification-model.js";
import { ApiError, requestJson } from "../../shared/api.js";
import { createClientUuid } from "../../shared/client-id.js";
import { NotificationPreviewDialog } from "./NotificationPreviewDialog.js";
import { NotificationMessageCard } from "./TaskNotificationMessage.js";
import { NotificationHistory, notificationStatusLabels } from "./TaskNotificationHistory.js";

export function AssignmentNotificationDialog({ taskId, initialPage = "preview", onClose }: {
  taskId: string; initialPage?: "preview" | "history"; onClose: () => void;
}) {
  const endpoint = `/api/v1/management/tasks/${encodeURIComponent(taskId)}/assignment-notifications`;
  const [preview, setPreview] = useState<AssignmentPreview>(), [status, setStatus] = useState<AssignmentStatus>();
  const [page, setPage] = useState(initialPage), [receipt, setReceipt] = useState<AssignmentReceipt>();
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [stale, setStale] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [draft, setDraft] = useState<TaskNotificationDraft>();
  const locked = useRef(false), mounted = useRef(true), requestId = useRef(createClientUuid()), time = useRef(new Date());
  const readVersion = useRef(0);
  const updateStatus = (value: AssignmentStatus) => {
    setStatus(value);
    if ([value.current, ...value.history].some(record => record?.intentId === `assignment:${taskId}:${requestId.current}`)) setError("");
    setReceipt(current => [value.current, ...value.history].find(record => record && record.intentId === (current?.intentId ?? `assignment:${taskId}:${requestId.current}`)) ?? current);
  };
  const refresh = async (facts: boolean) => {
    if (locked.current || (facts && submitted)) return;
    locked.current = true; ++readVersion.current; setBusy(true); setError("");
    try {
      const value = await requestJson<AssignmentStatus>(endpoint);
      if (mounted.current) updateStatus(value);
      if (facts) {
        const next = await requestJson<AssignmentPreview>(endpoint + "/preview");
        if (mounted.current) { setPreview(next); setReceipt(undefined); setStale(false); requestId.current = createClientUuid(); time.current = new Date(); }
      }
    } catch (cause) { if (mounted.current) { setError(cause instanceof Error ? cause.message : "读取通知失败"); if (facts) setStale(true); } }
    finally { locked.current = false; if (mounted.current) setBusy(false); }
  };
  useEffect(() => { mounted.current = true; void refresh(initialPage === "preview"); return () => { mounted.current = false; }; }, [taskId]);
  const pending = !!status?.current && ["pending", "queued", "processing", "retrying"].includes(status.current.status);
  useEffect(() => {
    if (!pending && !(submitted && !receipt)) return;
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      if (locked.current) return;
      const revision = readVersion.current;
      void requestJson<AssignmentStatus>(endpoint, { signal: controller.signal }).then(value => { if (!controller.signal.aborted && revision === readVersion.current) updateStatus(value); })
        .catch(() => { if (!controller.signal.aborted) setError("暂未读取到投递结果，请重新读取记录"); });
    }, 1500);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [endpoint, pending, submitted, receipt?.intentId]);
  const send = async () => {
    if (locked.current || !preview?.enabled || receipt || stale || pending || !text || textIssue) return;
    locked.current = true; ++readVersion.current; setBusy(true); setSubmitted(true); setError("");
    try {
      const result = await requestJson<AssignmentReceipt>(endpoint + "/send", { method: "POST", body: JSON.stringify({ requestId: requestId.current, revision: preview.revision, draft }) });
      if (mounted.current) { setReceipt(result); setStatus(current => ({ current: result, history: [result, ...(current?.history ?? []).filter(record => record.intentId !== result.intentId)] })); }
    } catch (cause) {
      if (mounted.current) {
        setError(cause instanceof Error ? cause.message : "通知结果暂不可用，请重试确认");
        if (cause instanceof ApiError && cause.status !== undefined && cause.status < 500) setSubmitted(false);
        if (cause instanceof ApiError && cause.status === 409) setStale(true);
      }
    } finally { locked.current = false; if (mounted.current) setBusy(false); }
  };
  const retry = async (id: string) => {
    if (locked.current) return;
    locked.current = true; ++readVersion.current; setBusy(true); setError("");
    try {
      const value = await requestJson<AssignmentStatus>(endpoint + "/retry", { method: "POST", body: JSON.stringify({ id }) });
      if (mounted.current) updateStatus(value);
    } catch (cause) { if (mounted.current) setError(cause instanceof Error ? cause.message : "重试失败"); }
    finally { locked.current = false; if (mounted.current) setBusy(false); }
  };
  const content = receipt?.content ?? (preview ? { ...preview.content, draft } : undefined), text = content ? assignmentText(content) : undefined;
  const textIssue = text ? [taskNotificationTextIssue("title", text.title), taskNotificationTextIssue("body", text.body)].filter(Boolean).join("；") : "";
  const frozen = busy || submitted || !!receipt || stale || pending;
  return <NotificationPreviewDialog compact title="通知主责" destination={receipt?.destination ?? preview?.destination} page={page} onPage={next => { setPage(next); if (next === "preview" && !preview) void refresh(true); }}
    busy={busy} onClose={onClose} canSend received={!!receipt} sendDisabled={busy || !!receipt || !preview?.enabled || stale || pending || !text || !!textIssue}
    sendLabel={receipt ? notificationStatusLabels[receipt.status]! : submitted && !busy ? "确认发送结果" : "确认发送"} sending={busy && submitted} onSend={() => void send()} error={error || (page === "preview" ? textIssue : "")}
    status={receipt ? notificationStatusLabels[receipt.status] : pending ? "当前通知正在发送" : "确认后发送到群，仅提醒当前主责"}
    history={<NotificationHistory records={(status?.history ?? []).map(record => ({ ...record, ...assignmentText(record.content),
      audience: record.owner, actions: [{ title: "查看任务", url: record.content.taskUrl }] }))} busy={busy} onReload={() => void refresh(false)} onRetry={id => void retry(id)} />}>
    <section className="task-notification-editor" aria-label="通知设置">
      {content && <dl className="assignment-notification-facts"><div><dt>主责</dt><dd>{content.ownerName}</dd></div><div><dt>接收群</dt><dd>{receipt?.destination ?? preview?.destination}</dd></div></dl>}
      <div className="task-notification-note-actions"><button className="btn" type="button" disabled={busy || submitted || !!receipt || pending} onClick={() => void refresh(true)}>重新读取任务</button><button className="btn" type="button" disabled={frozen || !preview} onClick={() => setDraft(undefined)}>恢复模板</button></div>
      {preview && !preview.enabled && <p className="task-notification-warning">派发通知未启用</p>}
      {!!receipt && <button type="button" className="btn" onClick={() => setPage("history")}>查看发送记录</button>}
    </section>
    <section className="task-notification-preview" aria-label="消息预览"><div className="task-notification-preview-heading"><h3>消息预览</h3><span>{submitted || receipt ? "已确认内容" : "标题、正文可直接编辑"}</span></div>{content && text && <NotificationMessageCard {...text} readOnly={frozen} onChange={value => setDraft(current => ({ ...current, ...value }))} sender={receipt?.destination ?? preview!.destination} time={time.current} mentions={[{ id: content.userId, name: content.ownerName }]} actions={[{ title: "查看任务", url: content.taskUrl }]} />}</section>
  </NotificationPreviewDialog>;
}
