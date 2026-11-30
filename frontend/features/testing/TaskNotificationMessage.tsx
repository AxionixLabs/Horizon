import { useId, useLayoutEffect, useRef } from "react";
import robotAvatar from "../../assets/task-robot.png";
import { TASK_NOTIFICATION_TEXT_LIMITS, taskNotificationActions, taskNotificationText, taskNotificationTextIssue, type TaskNotificationContent, type TaskNotificationDraft } from "../../../src/release-testing/notification-model.js";

function MessageText({ value, label, title, readOnly, onChange, showCounts = true }: { value: string; label: string; title?: boolean; readOnly: boolean; onChange: (value: string) => void; showCounts?: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const descriptionId = useId();
  const field = title ? "title" : "body", limit = TASK_NOTIFICATION_TEXT_LIMITS[field];
  const issue = taskNotificationTextIssue(field, value), nearLimit = value.length >= limit * .9;
  const resize = () => { if (ref.current) { ref.current.style.height = "0px"; ref.current.style.height = `${ref.current.scrollHeight}px`; } };
  useLayoutEffect(resize, [value]);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    let width = element.getBoundingClientRect().width;
    const observer = new ResizeObserver(() => {
      const nextWidth = element.getBoundingClientRect().width;
      if (nextWidth !== width) { width = nextWidth; resize(); }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  if (!showCounts) return <div className="task-notification-text-field"><p className={`task-notification-static${title ? " task-notification-static-title" : ""}`} aria-label={label}>{value}</p></div>;
  return <div className="task-notification-text-field" data-state={issue ? "invalid" : nearLimit ? "near-limit" : "normal"}>
    <textarea ref={ref} className={`task-notification-inline${title ? " task-notification-inline-title" : ""}`} aria-label={label} aria-describedby={showCounts ? descriptionId : undefined} aria-invalid={!!issue} value={value} rows={1} readOnly={readOnly} spellCheck={false} onChange={event => onChange(event.target.value)} />
    <div className="task-notification-text-meta" id={descriptionId} hidden={!showCounts}>
      <span className="task-notification-text-feedback" aria-live="polite">{issue ?? (nearLimit ? "接近上限" : "")}</span>
      <span className="task-notification-text-count" aria-label={`${label}字数`} title="按字符长度计数，部分表情占两个字符">{value.length} / {limit}</span>
    </div>
  </div>;
}

export function TaskNotificationMessage({ content, sender, time, readOnly, onChange }: { content: TaskNotificationContent; sender: string; time: Date; readOnly: boolean; onChange: (value: TaskNotificationDraft) => void }) {
  const { title, body } = taskNotificationText(content);
  return <NotificationMessageCard title={title} body={body} sender={sender} time={time} readOnly={readOnly}
    mentions={content.atAll ? [{ id: "all", name: "所有人" }] : content.recipients.map(person => ({ id: person.userId, name: person.name }))} actions={taskNotificationActions(content)}
    onChange={value => onChange({ ...content.draft, ...value })} />;
}

export function NotificationMessageCard({ title, body, sender, time, readOnly = true, mentions, actions, onChange, showCounts = true }: {
  title: string; body: string; sender: string; time: Date; readOnly?: boolean; mentions: Array<{ id: string; name: string }>;
  actions: Array<{ title: string; url: string }>; onChange?: (value: TaskNotificationDraft) => void; showCounts?: boolean;
}) {
  return <div className="task-notification-message">
    <img className="task-notification-avatar" src={robotAvatar} alt="通知机器人头像" width="36" height="36" />
    <div className="task-notification-message-content">
      <div className="task-notification-sender">
        <span>{sender}</span>
        <span className="task-notification-robot-badge">机器人</span>
        <time dateTime={time.toISOString()} aria-label="预览时间">{time.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false })}</time>
      </div>
      <article className="task-notification-bubble">
        <MessageText value={title} label="通知标题" title showCounts={showCounts} readOnly={readOnly} onChange={value => onChange?.({ title: value })} />
        <hr className="task-notification-divider" />
        <MessageText value={body} label="通知正文" showCounts={showCounts} readOnly={readOnly} onChange={value => onChange?.({ body: value })} />
        {!!mentions.length && <><hr className="task-notification-divider" /><div className="task-notification-mentions">{mentions.map(person => <span key={person.id}>@{person.name}</span>)}</div></>}
        <div className="task-notification-links">{actions.map(action => <a key={action.url} className="task-notification-link" href={action.url} target="_blank" rel="noopener noreferrer">{action.title}</a>)}</div>
      </article>
    </div>
  </div>;
}
