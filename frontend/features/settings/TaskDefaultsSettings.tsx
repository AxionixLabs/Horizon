import { useRef, useState } from "react";
import { PROJECT_BUSINESSES, type ProjectBusiness } from "../../../src/release-testing/project-business.js";
import { emptyTaskDefaults } from "../../../src/release-testing/task-defaults.js";
import type { WorkflowBoard } from "../../../src/release-testing/types.js";
import { useAuth } from "../../app/auth.js";
import { requestJson } from "../../shared/api.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { PersonSelect } from "../../shared/PersonSelect.js";
import type { BoardStore } from "../testing/board-store.js";
import { taskPersonnelOptions } from "../testing/task-personnel.js";
import { SettingsSection } from "./SettingsSection.js";
import "./task-defaults-settings.css";

interface Props { board: WorkflowBoard; store: BoardStore; active: boolean }

function BusinessDefaultsRow({ business, label, board, store, active }: Props & { business: ProjectBusiness; label: string }) {
  const { permissions } = useAuth();
  const { notify } = useFeedback();
  const [draft, setDraft] = useState<string[]>();
  const [saving, setSaving] = useState(false);
  const locked = useRef(false);
  const saved = board.taskDefaults?.[business].relatedIds ?? [];
  const selected = draft ?? saved;
  const changed = JSON.stringify(selected) !== JSON.stringify(saved);
  const disabled = !active || !permissions.includes("settings:write") || saving;
  const save = async () => {
    if (disabled || !changed || locked.current) return;
    locked.current = true; setSaving(true);
    try {
      const result = await requestJson<{ relatedIds: string[] }>(`/api/v1/management/task-defaults/${business}`, { method: "PATCH", body: JSON.stringify({ relatedIds: selected }) });
      store.updateBoard(current => ({ ...current, taskDefaults: { ...(current.taskDefaults ?? emptyTaskDefaults()), [business]: result } }));
      setDraft(undefined);
      notify(`${label} 默认相关人已保存`);
      try { await store.refresh({ background: true }); }
      catch { notify("配置已保存，刷新暂未完成", true); }
    } catch (error) { notify(error instanceof Error ? error.message : "保存失败，请重试", true); }
    finally { locked.current = false; setSaving(false); }
  };
  return <div className="task-defaults-row" data-business={business} data-changed={changed || undefined} aria-busy={saving}>
    <h3>{label}</h3>
    <div className="task-defaults-people"><PersonSelect id={`task-defaults-${business}`} label={`${label} 默认相关人`} multiple removableTags
      value={selected} options={taskPersonnelOptions(board.personnel ?? [], selected)} placeholder="未设置" emptyMessage="请先在人员与权限中添加人员"
      disabled={disabled} onChange={setDraft} /></div>
    <button type="button" className={`btn task-defaults-save${changed ? " primary" : ""}`} aria-label={`保存 ${label} 默认相关人`} disabled={disabled || !changed} onClick={() => void save()}>{saving ? "保存中" : changed ? "保存" : "已保存"}</button>
  </div>;
}

export function TaskDefaultsSettings({ board, store, active }: Props) {
  return <SettingsSection id="task-defaults" className="task-defaults-settings" title="默认相关人" description="新建任务时，按项目所属业务自动带入">
    {open => <div className="task-defaults-rows">{PROJECT_BUSINESSES.map(business => <BusinessDefaultsRow key={business.id} business={business.id} label={business.label} board={board} store={store} active={active && open} />)}</div>}
  </SettingsSection>;
}
