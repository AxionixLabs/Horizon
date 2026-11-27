import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "../../shared/Dialog.js";
import { Icon } from "../../shared/Icon.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import { PersonSelect } from "../../shared/PersonSelect.js";
import { ApiError, requestJson } from "../../shared/api.js";
import { createClientUuid } from "../../shared/client-id.js";
import { useAuth } from "../../app/auth.js";
import { taskNotificationText, taskNotificationTextIssue, type TaskNotificationContent, type TaskNotificationDraft, type TaskNotificationPreview, type TaskNotificationReceipt } from "../../../src/release-testing/notification-model.js";
import { TaskNotificationMessage } from "./TaskNotificationMessage.js";
import { TaskNotificationHistory, notificationStatusLabels as statusLabels } from "./TaskNotificationHistory.js";
import "./task-notification.css";

const ALL_PEOPLE = "task-notification:all";
const pages = [{ id: "preview", label: "通知预览" }, { id: "history", label: "最近通知" }] as const;
export function TaskNotificationDialog({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const { user } = useAuth();
  const [preview, setPreview] = useState<TaskNotificationPreview>();
  const [people, setPeople] = useState<string[]>([]), [platforms, setPlatforms] = useState<string[]>([]);
  const [atAll, setAtAll] = useState(false);
  const [draft, setDraft] = useState<TaskNotificationDraft>();
  const [page, setPage] = useState<"preview" | "history">("preview");
  const [history, setHistory] = useState<TaskNotificationReceipt[]>([]);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), [submitted, setSubmitted] = useState(false);
  const [receipt, setReceipt] = useState<TaskNotificationReceipt>();
  const locked = useRef(false), requestId = useRef(""), mounted = useRef(true);
  const previewTime = useRef(new Date());
  const endpoint = `/api/v1/management/tasks/${encodeURIComponent(taskId)}/notifications`;
  const refresh = async (mode: "initial" | "facts" | "history") => {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError("");
    try {
      if (mode === "history") {
        const records = await requestJson<TaskNotificationReceipt[]>(endpoint + "/history");
        if (mounted.current) { setHistory(records); setReceipt(current => records.find(record => record.id === current?.id) ?? current); }
        return;
      }
      const [value, records] = await Promise.all([requestJson<TaskNotificationPreview>(endpoint + "/preview"), requestJson<TaskNotificationReceipt[]>(endpoint + "/history")]);
      if (!mounted.current) return;
      setHistory(records);
      setPreview(value);
      setPeople(current => mode === "initial" ? value.selectedPersonIds : current.filter(id => value.people.some(person => person.id === id)));
      setPlatforms(current => mode === "initial"
        ? value.selectedPlatformIds
        : current.filter(id => value.platforms.some(platform => platform.id === id)));
      if (mode === "initial") { setDraft(undefined); setAtAll(false); }
      setSubmitted(false); setReceipt(undefined); requestId.current = createClientUuid();
    } catch (cause) { if (mounted.current) setError(cause instanceof Error ? cause.message : "读取通知预览失败"); }
    finally { locked.current = false; if (mounted.current) setBusy(false); }
  };
  useEffect(() => { mounted.current = true; void refresh("initial"); return () => { mounted.current = false; }; }, [taskId]);
  const hasPending = history.some(record => ["pending", "queued", "processing", "retrying"].includes(record.status));
  useEffect(() => {
    if (!hasPending) return;
    const timer = window.setInterval(() => {
      void requestJson<TaskNotificationReceipt[]>(endpoint + "/history").then(records => {
        if (!mounted.current) return;
        setHistory(records); setReceipt(current => records.find(record => record.id === current?.id) ?? current);
      }).catch(() => { if (mounted.current) setError("暂未读取到最终投递结果，可重新读取发送记录"); });
    }, 2500);
    return () => window.clearInterval(timer);
  }, [endpoint, hasPending]);
  const content: TaskNotificationContent | undefined = preview ? {
    project: preview.project, title: preview.title, priority: preview.priority, taskUrl: preview.taskUrl,
    platforms: preview.platforms.filter(platform => platforms.includes(platform.id)),
    recipients: atAll ? [] : [...new Map(preview.people.filter(person => people.includes(person.id)).map(person => [person.userId, person])).values()], atAll,
    note: preview.defaultNote, sender: user?.displayName ?? user?.username ?? "管理员", draft,
  } : undefined;
  const message = content ? taskNotificationText(content) : undefined;
  const textIssue = message ? [taskNotificationTextIssue("title", message.title), taskNotificationTextIssue("body", message.body)].filter(Boolean).join("；") : "";
  const validMessage = !!message && !textIssue;
  const canSend = preview?.canSend === true;
  const send = async () => {
    if (!canSend || locked.current || !preview || !content || !platforms.length || !validMessage || receipt) return;
    locked.current = true; setBusy(true); setSubmitted(true); setError("");
    try {
      const result = await requestJson<TaskNotificationReceipt>(endpoint + "/send", { method: "POST", body: JSON.stringify({ requestId: requestId.current, revision: preview.revision, platformIds: content.platforms.map(platform => platform.id), personIds: atAll ? [] : people, atAll, note: content.note, draft }) });
      setReceipt(result); setHistory(current => [result, ...current.filter(record => record.id !== result.id)]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "通知结果暂不可用，请重试确认");
      if (cause instanceof ApiError && cause.status !== undefined && cause.status < 500) setSubmitted(false);
    } finally { locked.current = false; setBusy(false); }
  };
  const retry = async (record: TaskNotificationReceipt) => {
    if (!canSend || locked.current) return;
    locked.current = true; setBusy(true); setError("");
    try {
      const result = await requestJson<TaskNotificationReceipt>(endpoint + "/retry", { method: "POST", body: JSON.stringify({ id: record.id }) });
      setReceipt(current => current?.id === result.id ? result : current); setHistory(current => current.map(item => item.id === result.id ? result : item));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "重试失败，请重新读取记录"); }
    finally { locked.current = false; setBusy(false); }
  };
  const frozen = busy || submitted || !canSend;
  const selectPeople = (values: string[]) => {
    if (!atAll && values.includes(ALL_PEOPLE)) { setAtAll(true); setPeople([]); }
    else { setAtAll(false); setPeople(values.filter(id => id !== ALL_PEOPLE)); }
  };
  const sendLabel = atAll ? "发送通知 · @所有人" : content?.recipients.length ? `发送通知 · ${content.recipients.length} 人` : "发送通知";
  return createPortal(<Dialog id="task-notification-dialog" titleId="task-notification-title" className="task-notification-dialog" backdropClassName="task-notification-backdrop" onClose={() => { if (!locked.current) onClose(); }}>
    <header className="task-notification-header"><div><h2 id="task-notification-title">任务通知</h2><span>{preview?.destination ?? "钉钉通知"}</span></div><button type="button" className="task-notification-close" aria-label="关闭通知预览" disabled={busy} onClick={onClose}><Icon name="close" /></button></header>
    <div className="task-notification-nav" role="tablist" aria-label="任务通知导航">{pages.map((item, index) => <button type="button" key={item.id} id={`task-notification-tab-${item.id}`} role="tab" aria-selected={page === item.id} aria-controls={`task-notification-page-${item.id}`} tabIndex={page === item.id ? 0 : -1} onClick={() => setPage(item.id)} onKeyDown={event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? pages.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + pages.length) % pages.length;
      setPage(pages[next]!.id);
      document.getElementById(`task-notification-tab-${pages[next]!.id}`)?.focus({ preventScroll: true });
    }}>{item.label}</button>)}</div>
    <div id="task-notification-page-preview" className="task-notification-body" role="tabpanel" aria-labelledby="task-notification-tab-preview" hidden={page !== "preview"} aria-busy={busy}>
      <section className="task-notification-editor" aria-label="通知设置">
        {preview && content ? <><fieldset disabled={frozen}><legend>通知平台</legend><div className="task-notification-platforms">{preview.platforms.map(platform => <button type="button" key={platform.id} aria-pressed={platforms.includes(platform.id)} onClick={() => setPlatforms(current => current.includes(platform.id) ? current.filter(id => id !== platform.id) : [...current, platform.id])}><PlatformIcon platform={platform.platform ?? "custom"} /><span>{platform.label}</span></button>)}</div></fieldset>
          <PersonSelect id="task-notification-people" label="通知人员" multiple removableTags value={atAll ? [ALL_PEOPLE] : people} onChange={selectPeople} disabled={frozen} selectionSummary={atAll ? "已选 @所有人" : undefined} placeholder="不 @ 任何人，点击添加" options={[{ value: ALL_PEOPLE, label: "@所有人", description: "清空个人名单，提醒群内所有人" }, ...preview.people.map(person => ({ value: person.id, label: person.name, description: [person.roles.join("、"), person.description].filter(Boolean).join(" · ") }))]} />
          {!!preview.unresolvedPeople.length && <p className="task-notification-warning">人员待确认：{preview.unresolvedPeople.join("、")}</p>}
          <div className="task-notification-note-actions"><button className="btn" type="button" disabled={busy || submitted} onClick={() => void refresh("facts")}>重新读取任务</button>{canSend && <button className="btn" type="button" disabled={frozen} onClick={() => setDraft(undefined)}>恢复模板</button>}</div>
          <p className="task-notification-hint task-notification-template-hint">{draft?.body !== undefined ? "正文已手动编辑，切换平台后请核对或恢复模板。" : "按平台阶段自动生成；仅已完成且无阻塞时提示可推进。"}</p>
          {!preview.enabled && <p className="task-notification-warning">机器人尚未启用，可预览，暂不能发送。</p>}
        </> : <div><p className="task-notification-hint">{busy ? "正在读取任务与通知人员…" : "暂未读取到通知内容"}</p>{!busy && <button className="btn" type="button" onClick={() => void refresh("initial")}>重新读取通知</button>}</div>}
      </section>
      <section className="task-notification-preview" aria-label="消息预览"><div className="task-notification-preview-heading"><h3>消息预览</h3><span>{canSend ? "标题、正文可直接编辑" : "仅预览"}</span></div>{content && <TaskNotificationMessage content={content} sender={preview!.destination} time={previewTime.current} readOnly={frozen} onChange={setDraft} />}</section>
    </div>
    <section id="task-notification-page-history" className="task-notification-history-page" role="tabpanel" aria-labelledby="task-notification-tab-history" hidden={page !== "history"} aria-busy={busy}>
      <TaskNotificationHistory records={history} busy={busy} onReload={() => void refresh("history")} onRetry={canSend ? record => void retry(record) : undefined} />
    </section>
    <footer className="task-notification-footer"><p role="status" data-error={!!error || (page === "preview" && !!textIssue)}>{error || (page === "history" ? "展开记录可查看当次发送内容和提醒范围" : receipt ? statusLabels[receipt.status] : preview && !canSend ? "仅管理员和任务主责可以发送通知" : textIssue || "确认名单和内容后发送")}</p><div><button type="button" className="btn" disabled={busy} onClick={onClose}>{!canSend || page === "history" || receipt ? "关闭" : "暂不发送"}</button>{page === "history" ? <button type="button" className="btn primary" onClick={() => setPage("preview")}>返回预览</button> : <button type="button" className="btn primary" disabled={!canSend || busy || !!receipt || !preview?.enabled || !content || !platforms.length || !validMessage} title={!canSend ? "仅管理员和任务主责可以发送通知" : undefined} aria-busy={busy && submitted} onClick={() => void send()}>{receipt ? statusLabels[receipt.status] : sendLabel}</button>}</div></footer>
  </Dialog>, document.body);
}
