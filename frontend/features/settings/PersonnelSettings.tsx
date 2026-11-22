import { useEffect, useRef, useState } from "react";
import type { TestPersonnel, WorkflowBoard } from "../../../src/release-testing/types.js";
import type { BoardStore } from "../testing/board-store.js";
import { requestJson } from "../../shared/api.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { SettingsSection } from "./SettingsSection.js";
import { SettingsAddButton, SettingsDeleteButton } from "./SettingsActionButton.js";
import { AddPersonnelDialog } from "./AddPersonnelDialog.js";
import "./personnel-settings.css";

const roles = [{ value: "tester", label: "测试人员" }, { value: "developer", label: "开发人员" }];

export function PersonnelSettings({ board, store, active }: { board: WorkflowBoard; store: BoardStore; active: boolean }) {
  const { notify, confirm } = useFeedback();
  const [adding, setAdding] = useState(false), [busy, setBusy] = useState(false), [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<string[]>([]), [highlight, setHighlight] = useState("");
  const locked = useRef(false), list = useRef<HTMLDivElement>(null);
  const personnel = board.personnel ?? [];
  useEffect(() => { if (!active) setAdding(false); }, [active]);
  useEffect(() => {
    if (!highlight) return;
    list.current?.querySelector<HTMLElement>(".personnel-card[data-highlighted=true]")?.scrollIntoView({ block: "nearest" });
    const timer = setTimeout(() => setHighlight(""), 2500);
    return () => clearTimeout(timer);
  }, [highlight]);

  const refreshAfterSave = async (message: string) => {
    try { await store.refresh(); notify(message); }
    catch { notify(message + "，但列表刷新失败，请点击刷新确认最新数据。", true); }
  };
  const added = (person: TestPersonnel) => {
    store.updateBoard(current => ({ ...current, personnel: [...(current.personnel ?? []).filter(item => item.id !== person.id), person] }));
    setAdding(false); setSearch(""); setExpanded(current => [...new Set([...current, person.role])]); setHighlight(person.id);
    void refreshAfterSave("人员已新增");
  };
  const remove = async (person: TestPersonnel) => {
    if (locked.current) return;
    locked.current = true; setBusy(true);
    try {
      if (!await confirm("删除人员？", "确定删除“" + person.name + "”的人员配置？", "确认删除")) return;
      try { await requestJson("/api/v1/management/personnel/" + encodeURIComponent(person.id), { method: "DELETE" }); }
      catch (error) { notify(error instanceof Error ? error.message : "删除失败，请重试", true); return; }
      store.updateBoard(current => ({ ...current, personnel: (current.personnel ?? []).filter(item => item.id !== person.id) }));
      await refreshAfterSave("人员配置已删除");
    } finally { locked.current = false; setBusy(false); }
  };
  const query = search.trim().toLocaleLowerCase();
  const groups = roles.map(role => ({ ...role, people: personnel.filter(person => person.role === role.value && (!query || person.name.toLocaleLowerCase().includes(query))) }));
  const renderPersonCard = (person: TestPersonnel) => <article className="personnel-row personnel-card" key={person.id} data-highlighted={highlight === person.id}>
    <div className="personnel-card-head">
      <div className="personnel-identity"><span className="personnel-avatar" aria-hidden="true">{[...person.name.trim()][0] || "人"}</span><div className="personnel-main"><strong title={person.name}>{person.name}</strong><small>{person.enabled ? "已启用" : "已停用"}</small></div></div>
      <SettingsDeleteButton data-personnel-delete={person.id} disabled={busy} aria-label={`删除人员 ${person.name}`} onClick={() => void remove(person)} />
    </div>
    <dl className="personnel-card-details">
      <div><dt>userid</dt><dd title={person.userId}>{person.userId || "未匹配"}</dd></div>
      <div><dt>职位</dt><dd title={person.position}>{person.position || "未填写"}</dd></div>
      <div><dt>所属部门</dt><dd title={person.department}>{person.department || "未填写"}</dd></div>
      {person.jobNumber && <div><dt>工号</dt><dd title={person.jobNumber}>{person.jobNumber}</dd></div>}
    </dl>
  </article>;

  return <>
    <SettingsSection id="personnel" className="personnel-panel personnel-settings" title="人员配置" description={`测试人员与开发人员 · 共 ${personnel.length} 人`} actions={expand => <SettingsAddButton id="personnel-add" disabled={busy || !active} onClick={event => { event.preventDefault(); expand(); setAdding(true); }}>新增人员</SettingsAddButton>}>{() => <div className="personnel-list-column" aria-busy={busy}>
      {personnel.length > 0 && <div className="personnel-list-toolbar"><span>按人员类型查看和管理</span><input type="search" id="personnel-search" aria-label="搜索已配置人员" placeholder="搜索姓名" value={search} onChange={event => setSearch(event.target.value)} /></div>}
      <div className="personnel-list" id="personnel-list" ref={list}>
        {groups.filter(group => group.people.length > 0).map(group => <details className="personnel-group" key={group.value} open={Boolean(query) || expanded.includes(group.value)} onToggle={event => {
          const open = event.currentTarget.open;
          if (!query) setExpanded(current => open ? [...new Set([...current, group.value])] : current.filter(value => value !== group.value));
        }}>
          <summary className="personnel-group-summary"><strong>{group.label}</strong><span className="personnel-group-meta">{group.people.length} 人<span className="personnel-group-chevron" aria-hidden="true" /></span></summary>
          <div className="personnel-group-content">{group.people.map(renderPersonCard)}</div>
        </details>)}
        {!personnel.length && <div className="personnel-empty"><strong>尚未配置人员</strong><span>点击右上角「新增人员」，查询并添加钉钉联系人</span></div>}
        {personnel.length > 0 && groups.every(group => !group.people.length) && <div className="personnel-empty">没有找到匹配的人员</div>}
      </div>
    </div>}</SettingsSection>
    {adding && active && <AddPersonnelDialog personnel={personnel} onClose={() => setAdding(false)} onSaved={added} />}
  </>;
}
