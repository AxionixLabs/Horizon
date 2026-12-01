import { PlatformIcon } from "../../shared/BrandIcon.js";
import { dateLabel, type DetailRecord } from "./task-detail-model.js";
import "./task-evidence-timeline.css";

export function TaskEvidenceTimeline({ items, id, emptyTitle }: { items: DetailRecord[]; id: string; emptyTitle: string }) {
  if (!items.length) return <div id={id} className="detail-empty"><strong>{emptyTitle}</strong><span>名称、优先级、进度、人员和阶段变更会自动留痕</span></div>;
  return <ol id={id} className="task-evidence-timeline" aria-label="阶段操作时间线">
    {items.map(item => <li key={item.id} className="detail-record" data-record-kind={item.kind}>
      <details className="task-evidence-entry">
        <summary>
          <span className="task-evidence-marker" aria-hidden="true">{item.platform ? <PlatformIcon platform={item.platform} /> : <svg viewBox="0 0 20 20"><path d={item.scope === "整个任务" ? "M10 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM4 17v-2a6 6 0 0 1 12 0v2" : "M5 3h7l3 3v11H5ZM11 3v4h4M8 10h4M8 13h4"} /></svg>}</span>
          <span className="task-evidence-copy"><span className="task-evidence-heading"><strong>{item.title}</strong>{item.date && <time dateTime={item.date} title={new Date(item.date).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false })}>{dateLabel(item.date)}</time>}</span>
            <span className="task-evidence-summary" title={item.meta}>{item.meta}</span>
            <span className="task-evidence-context">{[item.actor, item.scope].filter(Boolean).join(" · ") || "执行证据"}</span>
          </span>
          <svg className="task-evidence-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg>
        </summary>
        <div className="task-evidence-expanded">
          {item.changes?.length ? <div className="task-evidence-changes">{item.changes.map(change => <div key={change.label} className="task-evidence-change">
            <h4>{change.label}</h4><div><small>修改前</small><p>{change.before}</p></div><div><small>保存后</small><p>{change.after}</p></div>
          </div>)}</div> : <p>{item.meta}</p>}
          {item.note && <p className="task-evidence-note">{item.note}</p>}
        </div>
      </details>
    </li>)}
  </ol>;
}
