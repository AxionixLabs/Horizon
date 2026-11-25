import { useEffect, useRef, useState } from "react";
import type { TestPersonnel, WorkflowBoard } from "../../../src/release-testing/types.js";
import type { BoardStore } from "../testing/board-store.js";
import { requestJson } from "../../shared/api.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { SettingsSection } from "./SettingsSection.js";
import { SettingsAddButton, SettingsDeleteButton } from "./SettingsActionButton.js";
import { AddPersonnelDialog } from "./AddPersonnelDialog.js";
import { matchesPersonQuery } from "../../shared/person-search.js";
import { CreateAccountDialog } from "./CreateAccountDialog.js";
import { useAuth } from "../../app/auth.js";
import type { PlatformAccount } from "../../app/account-types.js";
import "./personnel-settings.css";

function groupLabel(person: TestPersonnel): string {
  return person.departmentPath?.length ? person.departmentPath.join(" / ")
    : person.department?.trim() || "未分配部门";
}

type SyncProgress = { status: "running" | "completed" | "failed"; phase: "departments" | "members" | "profiles"; processed: number; total?: number; departmentCount?: number; message?: string; result?: { total: number; added: number; updated: number; disabled: number } };

export function PersonnelSettings({ board, store, active, accounts, onAccountCreated }: { board: WorkflowBoard; store: BoardStore; active: boolean; accounts?: PlatformAccount[]; onAccountCreated: (account: PlatformAccount) => void }) {
  const { notify, confirm } = useFeedback();
  const { permissions } = useAuth();
  const canCreateAccount = permissions.includes("identity:manage");
  const [accountPerson, setAccountPerson] = useState<TestPersonnel>();
  const [adding, setAdding] = useState(false), [busy, setBusy] = useState(false), [refreshingId, setRefreshingId] = useState(""), [syncProgress, setSyncProgress] = useState<SyncProgress>(), [search, setSearch] = useState("");
  const [syncRoot, setSyncRoot] = useState(() => { try { return localStorage.getItem("relayhub.personnel.sync-root") || "智能信息化部"; } catch { return "智能信息化部"; } });
  const [expanded, setExpanded] = useState<string[]>([]), [highlight, setHighlight] = useState("");
  const locked = useRef(false), list = useRef<HTMLDivElement>(null);
  const personnel = board.personnel ?? [];
  useEffect(() => { if (!active) { setAdding(false); setAccountPerson(undefined); } }, [active]);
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
    setAdding(false); setSearch(""); setExpanded(current => [...new Set([...current, groupLabel(person)])]); setHighlight(person.id);
    void refreshAfterSave("人员已新增");
  };
  const sync = async () => {
    if (locked.current) return;
    const rootDepartment = syncRoot.trim();
    if (!rootDepartment) { notify("请输入钉钉同步部门", true); return; }
    locked.current = true; setBusy(true); setSyncProgress({ status: "running", phase: "departments", processed: 0 });
    try { localStorage.setItem("relayhub.personnel.sync-root", rootDepartment); } catch { /* Private browsing may deny storage. */ }
    try {
      const started = await requestJson<{ jobId: string }>("/api/v1/management/personnel/sync", { method: "POST", body: JSON.stringify({ rootDepartment }) });
      let result: { total: number; added: number; updated: number; disabled: number } | undefined;
      for (let attempt = 0; attempt < 180; attempt += 1) {
        const status = await requestJson<{ status: "running" | "completed" | "failed"; phase?: SyncProgress["phase"]; processed?: number; total?: number; departmentCount?: number; result?: typeof result; error?: string }>(`/api/v1/management/personnel/sync/${encodeURIComponent(started.jobId)}`);
        setSyncProgress(current => ({ status: status.status, phase: status.phase ?? current?.phase ?? "departments", processed: status.processed ?? current?.processed ?? 0, total: status.total ?? current?.total, departmentCount: status.departmentCount ?? current?.departmentCount, result: status.result ?? current?.result, message: status.error }));
        if (status.status === "completed") { result = status.result; break; }
        if (status.status === "failed") throw new Error(status.error || "组织架构同步失败，请重试");
        await new Promise(resolve => window.setTimeout(resolve, 500));
      }
      if (!result) throw new Error("同步耗时过长，请刷新页面查看结果");
      await refreshAfterSave(`已同步钉钉组织架构 ${result.total} 人（新增 ${result.added}，更新 ${result.updated}，停用 ${result.disabled}）`);
    } catch (error) { const message = error instanceof Error ? error.message : "组织架构同步失败，请重试"; setSyncProgress(current => ({ status: "failed", phase: current?.phase ?? "departments", processed: current?.processed ?? 0, total: current?.total, departmentCount: current?.departmentCount, message })); notify(message, true); }
    finally { locked.current = false; setBusy(false); }
  };
  const refreshPerson = async (person: TestPersonnel) => {
    if (locked.current) return;
    locked.current = true; setRefreshingId(person.id);
    try {
      const updated = await requestJson<TestPersonnel>(`/api/v1/management/personnel/${encodeURIComponent(person.id)}/refresh`, { method: "POST", body: JSON.stringify({ rootDepartment: syncRoot.trim() || "智能信息化部" }) }, 120_000);
      store.updateBoard(current => ({ ...current, personnel: (current.personnel ?? []).map(item => item.id === updated.id ? updated : item) }));
      await refreshAfterSave(`${updated.name} 的钉钉资料已刷新`);
    } catch (error) { notify(error instanceof Error ? error.message : "人员资料刷新失败，请重试", true); }
    finally { locked.current = false; setRefreshingId(""); }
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
  const query = search.trim();
  const grouped = new Map<string, TestPersonnel[]>();
  for (const person of personnel) {
    const key = groupLabel(person);
    const list = grouped.get(key) ?? [];
    if (!query || matchesPersonQuery(query, person.name, person.department, person.position, person.userId, person.jobNumber, person.departmentPath?.join(" "))) list.push(person);
    grouped.set(key, list);
  }
  const groups = [...grouped.entries()].map(([value, people]) => ({ value, label: value, people }));
  const renderPersonCard = (person: TestPersonnel) => {
    const account = accounts?.find(item => item.personnelUserId === person.userId);
    const canOpenAccount = canCreateAccount && !account && Boolean(accounts) && person.enabled && Boolean(person.userId);
    return <article className="personnel-row personnel-card" key={person.id} data-highlighted={highlight === person.id} data-account-created={Boolean(account)}>
    <div className="personnel-card-head">
      <div className="personnel-identity"><span className="personnel-avatar" aria-hidden="true">{[...person.name.trim()][0] || "人"}</span><div className="personnel-main">{canOpenAccount ? <button className="personnel-account-name" type="button" data-personnel-account={person.id} disabled={busy || !active} title={`为 ${person.name} 创建账号`} aria-label={`为 ${person.name} 创建账号`} onClick={() => setAccountPerson(person)}>{person.name}</button> : <strong title={person.name}>{person.name}</strong>}<small className={account ? "personnel-account-state" : undefined} title={account ? `账号：${account.username}` : undefined}>{account ? "已创建账号" : person.enabled ? "已启用" : "已停用"}</small></div></div>
      <div className="personnel-card-actions"><button className="personnel-refresh-button" type="button" data-personnel-refresh={person.id} disabled={busy || refreshingId === person.id} aria-label={`刷新人员 ${person.name}`} onClick={() => void refreshPerson(person)}><span aria-hidden="true">↻</span></button><SettingsDeleteButton data-personnel-delete={person.id} disabled={busy || refreshingId === person.id} aria-label={`删除人员 ${person.name}`} onClick={() => void remove(person)} /></div>
    </div>
    <dl className="personnel-card-details">
      <div><dt>userid</dt><dd title={person.userId}>{person.userId || "未匹配"}</dd></div>
      <div><dt>职位</dt><dd title={person.position}>{person.position || "未填写"}</dd></div>
      <div><dt>所属部门</dt><dd title={person.department}>{person.department || "未填写"}</dd></div>
      {person.jobNumber && <div><dt>工号</dt><dd title={person.jobNumber}>{person.jobNumber}</dd></div>}
    </dl>
  </article>;
  };

  return <>
    {accountPerson && active && accounts && <CreateAccountDialog person={accountPerson} accounts={accounts} onCreated={onAccountCreated} onClose={() => setAccountPerson(undefined)} />}
    <SettingsSection id="personnel" className="personnel-panel personnel-settings" title="人员配置" description={`共 ${personnel.length} 人`} actions={expand => <div className="personnel-actions"><input id="personnel-sync-root" className="personnel-sync-root" aria-label="同步根部门" value={syncRoot} onChange={event => setSyncRoot(event.target.value)} onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()} /><button id="personnel-sync" className="btn personnel-sync-button" type="button" disabled={busy || !active} onClick={event => { event.preventDefault(); event.stopPropagation(); expand(); void sync(); }}>同步组织架构</button><SettingsAddButton id="personnel-add" disabled={busy || !active} onClick={event => { event.preventDefault(); event.stopPropagation(); expand(); setAdding(true); }}>手动新增</SettingsAddButton></div>}>{() => <div className="personnel-list-column" aria-busy={busy}>
      {personnel.length > 0 && <div className="personnel-list-toolbar"><span>按钉钉部门查看和管理</span><input type="search" id="personnel-search" aria-label="搜索已配置人员" placeholder="搜索姓名、拼音、部门或职位" value={search} onChange={event => setSearch(event.target.value)} /></div>}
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
    {syncProgress && <div className="personnel-sync-backdrop" role="dialog" aria-modal="true" aria-labelledby="personnel-sync-title" aria-describedby="personnel-sync-description"><div className="personnel-sync-dialog"><div className={`personnel-sync-mark personnel-sync-mark-${syncProgress.status}`} aria-hidden="true"><span>{syncProgress.status === "running" ? "↻" : syncProgress.status === "completed" ? "✓" : "!"}</span></div><div className="personnel-sync-copy"><span className="personnel-sync-kicker">钉钉组织架构</span><h2 id="personnel-sync-title">{syncProgress.status === "running" ? "正在同步人员" : syncProgress.status === "completed" ? "同步完成" : "同步未完成"}</h2><p id="personnel-sync-description">{syncProgress.status === "failed" ? syncProgress.message : syncProgress.status === "completed" ? `已更新 ${syncProgress.result?.total ?? syncProgress.total ?? 0} 人，新增 ${syncProgress.result?.added ?? 0}，更新 ${syncProgress.result?.updated ?? 0}` : syncProgress.phase === "departments" ? "正在读取部门结构" : syncProgress.phase === "members" ? `正在读取成员 · ${syncProgress.total ?? 0} 人` : "正在读取成员资料"}</p></div>{syncProgress.status === "running" && <div className="personnel-sync-progress" aria-label={`同步进度 ${syncProgress.processed}${syncProgress.total ? `/${syncProgress.total}` : ""}`}><div className="personnel-sync-progress-bar" style={{ width: `${syncProgress.total ? Math.min(100, Math.round(syncProgress.processed / syncProgress.total * 100)) : 22}%` }} /><span>{syncProgress.total ? `${syncProgress.processed}/${syncProgress.total}` : "读取中"}</span></div>}{syncProgress.status !== "running" && <button className="btn primary personnel-sync-close" type="button" onClick={() => setSyncProgress(undefined)}>关闭</button>}</div></div>}
  </>;
}
