import { OvertimeIcon as Icon } from "./OvertimeIcon.js";
import { useOvertimeDraft } from "./useOvertimeDraft.js";
import type { DraftForm } from "./useOvertimeDraft.js";

export function DraftAssistant(props: DraftForm) {
  const draft = useOvertimeDraft(props);
  return <section className="draft-assistant" aria-label="AI 加班起草" data-phase={draft.phase}>
    <div className="draft-toolbar">
      <div className="draft-feedback" role={draft.phase === "error" ? "alert" : "status"} aria-live="polite" title={draft.message}>
        <span className="draft-status-mark" data-working={draft.busy} aria-hidden="true">{draft.busy ? <><i /><i /><i /></> : draft.phase === "success" ? <svg viewBox="0 0 20 20"><path d="m4 10 4 4 8-8" /></svg> : <span />}</span>
        <span className="draft-status-text" key={draft.message}>{draft.message}</span>
      </div>
      <button type="button" className="text-button draft-source-toggle" data-visible={draft.sources.length > 0}
        disabled={!draft.sources.length || draft.busy || draft.checking || props.disabled} aria-busy={draft.checking}
        aria-expanded={draft.sourcesOpen} aria-controls="overtime-draft-sources" onClick={() => void draft.toggleSources()}>
        {draft.checking ? <span className="ot-spinner" aria-hidden="true" /> : "参考记录"}
      </button>
      <button type="button" className="button secondary draft-generate" disabled={props.disabled || (!draft.busy && !draft.canStart)}
        data-attention={draft.attention || undefined} aria-busy={draft.busy} onClick={() => draft.busy ? draft.cancel() : void draft.start()}>
        <span className="draft-attention-sheen" aria-hidden="true" /><Icon name={draft.busy ? "close" : "sheet"} />{draft.busy ? "取消起草" : "AI 起草"}
      </button>
    </div>
    <div id="overtime-draft-sources" className="draft-source-shell" data-open={draft.sourcesOpen} aria-hidden={!draft.sourcesOpen} inert={!draft.sourcesOpen}>
      <div className="draft-source-clip"><div className="draft-source-panel"><p>依据本人当天操作记录整理，请核对是否属于本次加班。</p>
        <ul>{draft.sources.map(source => <li key={source.id}>{source.project && `${source.project} · `}{source.task} · {source.platform}<time>{new Date(source.at).toLocaleTimeString("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit" })}</time></li>)}</ul>
      </div></div>
    </div>
  </section>;
}
