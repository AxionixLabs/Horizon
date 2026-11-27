import { useEffect, useRef, useState } from "react";
import type { ReleaseCandidate, WorkflowBoard } from "../../../src/release-testing/types.js";
import { platformLabel } from "../../../src/release-testing/catalog.js";
import { isTaskAdministrator } from "../../../src/release-testing/task-permissions.js";
import { useAuth } from "../../app/auth.js";
import { Dialog } from "../../shared/Dialog.js";
import { Icon } from "../../shared/Icon.js";
import { PlatformIcon } from "../../shared/BrandIcon.js";
import { requestJson } from "../../shared/api.js";
import type { BoardStore } from "./board-store.js";
import "./task-settings.css";
import "./task-save-attention.css";

const platformKey = (ids: readonly string[]) => JSON.stringify([...ids].sort());

/** Opened from the board, independently of the task detail and its drafts. */
export function TaskSettingsDialog({ task, board, store, onClose }: {
  task: ReleaseCandidate; board: WorkflowBoard; store: BoardStore; onClose: () => void;
}) {
  const { user } = useAuth();
  const canConfigure = isTaskAdministrator(user);
  const [selected, setSelected] = useState(task.linkedTargets);
  const [baseline, setBaseline] = useState({ key: platformKey(task.linkedTargets), revision: task.updatedAt });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);
  const locked = useRef(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dirty = platformKey(selected) !== baseline.key;
  const projectTargets = new Set(board.projects.find(project => project.id === task.projectId)?.targets ?? []);
  const targets = board.targets.filter(target => (target.enabled && projectTargets.has(target.id)) || task.linkedTargets.includes(target.id));
  useEffect(() => {
    if (busy || dirty) return;
    setSelected(task.linkedTargets);
    setBaseline({ key: platformKey(task.linkedTargets), revision: task.updatedAt });
  }, [task.linkedTargets, task.updatedAt, busy, dirty]);
  const close = () => { if (!locked.current) onClose(); };
  const save = async () => {
    if (!canConfigure || locked.current || !dirty) return;
    locked.current = true; setBusy(true); setMessage(""); setError(false);
    try {
      const updated = await requestJson<ReleaseCandidate>(`/api/v1/management/tasks/${encodeURIComponent(task.id)}`, {
        method: "PATCH", body: JSON.stringify({ linkedTargets: selected, expectedUpdatedAt: baseline.revision }),
      });
      setSelected(updated.linkedTargets);
      setBaseline({ key: platformKey(updated.linkedTargets), revision: updated.updatedAt });
      store.updateBoard(value => ({ ...value, candidates: value.candidates.map(candidate => candidate.id === updated.id ? updated : candidate) }));
      setMessage("已保存");
      try { await store.refresh({ background: true }); }
      catch { setMessage("已保存，列表刷新失败，请稍后刷新"); setError(true); }
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "保存失败，请重试"); setError(true); }
    finally { locked.current = false; setBusy(false); }
  };
  return <Dialog id="task-settings-modal" titleId="task-settings-title" className="task-settings-dialog" backdropClassName="task-settings-backdrop" initialFocus={closeRef} onClose={close}>
    <header className="task-settings-header"><h2 id="task-settings-title">通用设置</h2><span title={task.title}>{task.title}</span><button type="button" ref={closeRef} aria-label="关闭通用设置" disabled={busy} onClick={close}><Icon name="close" /></button></header>
    <div className="task-settings-content" inert={busy}>
      <fieldset><legend>适配平台<small>{selected.length} 个已选</small></legend>
        <div className="task-settings-platforms">{targets.map(target => <label key={target.id} className="task-settings-platform" title={`${target.name} · ${platformLabel(target.platform)}`}>
          <input type="checkbox" data-task-target={target.id} checked={selected.includes(target.id)} disabled={!canConfigure}
            onChange={event => { setSelected(value => event.target.checked ? [...value, target.id] : value.filter(id => id !== target.id)); setMessage(""); setError(false); }} />
          <span><PlatformIcon platform={target.platform} /><strong>{platformLabel(target.platform)}</strong></span>
        </label>)}</div>
        {!targets.length && <p className="task-settings-empty">当前项目尚未配置适配平台</p>}
      </fieldset>
    </div>
    <footer className="task-settings-footer"><p role="status" data-kind={error ? "error" : ""} title={message}>{message}</p><button className="btn" type="button" disabled={busy} onClick={close}>取消</button><button id="task-settings-save" className={`btn${dirty && canConfigure ? " save-needs-attention" : ""}`} type="button" disabled={!canConfigure || busy || !dirty} aria-busy={busy} title={dirty ? "有未保存的修改" : "保存"} onClick={() => void save()}>{busy && <span className="task-settings-save-spinner" aria-hidden="true" />}<span>保存</span></button></footer>
  </Dialog>;
}
