import { useEffect, useMemo, useRef, useState } from "react";
import { platformStorageKey } from "../../../src/branding.js";
import type { TestPersonnel, WorkflowBoard } from "../../../src/release-testing/types.js";
import type { BoardStore } from "../testing/board-store.js";
import { requestJson } from "../../shared/api.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { SettingsSection } from "./SettingsSection.js";
import { SettingsAddButton } from "./SettingsActionButton.js";
import { AddPersonnelDialog } from "./AddPersonnelDialog.js";
import { ResetPasswordDialog } from "./ResetPasswordDialog.js";
import { CreateAccountDialog } from "./CreateAccountDialog.js";
import { useAuth } from "../../app/auth.js";
import type { PlatformAccount } from "../../app/account-types.js";
import { PersonnelDirectory } from "./PersonnelDirectory.js";
import { PersonnelDrawer } from "./PersonnelDrawer.js";
import { personnelEntries, personnelDepartment } from "./personnel-directory-model.js";
import { GroupSettings } from "./GroupSettings.js";
import { createPortal } from "react-dom";
import { Dialog } from "../../shared/Dialog.js";
import "./personnel-settings.css";
import "./personnel-directory.css";

type SyncProgress = { status: "running" | "completed" | "failed"; phase: "departments" | "members" | "profiles"; processed: number; total?: number; departmentCount?: number; message?: string; result?: { total: number; added: number; updated: number; disabled: number } };

export function PersonnelSettings({ board, store, active }: { board: WorkflowBoard; store: BoardStore; active: boolean }) {
  const { notify, confirm } = useFeedback();
  const { permissions, user } = useAuth();
  const canManageAccounts = permissions.includes("identity:manage"), canManageGroups = permissions.includes("group:manage");
  const [accounts, setAccounts] = useState<PlatformAccount[]>(), [accountError, setAccountError] = useState(false), [reload, setReload] = useState(0);
  const [tab, setTab] = useState<"people" | "groups">("people"), [selected, setSelected] = useState("");
  const [resetAccount, setResetAccount] = useState<{ account: PlatformAccount; department?: string }>();
  const [accountPerson, setAccountPerson] = useState<TestPersonnel>();
  const [adding, setAdding] = useState(false), [busy, setBusy] = useState(false), [refreshingId, setRefreshingId] = useState(""), [syncProgress, setSyncProgress] = useState<SyncProgress>();
  const [syncRoot, setSyncRoot] = useState(() => { try { return localStorage.getItem(platformStorageKey("personnel.sync-root")) || "智能信息化部"; } catch { return "智能信息化部"; } });
  const locked = useRef(false);
  const personnel = board.personnel ?? [];
  const entries = useMemo(() => personnelEntries(personnel, canManageAccounts ? accounts ?? [] : []), [personnel, accounts, canManageAccounts]);
  const entry = entries.find(item => item.key === selected);
  const onAccountUpdated = (account: PlatformAccount) => setAccounts(current => (current ?? []).some(item => item.id === account.id) ? current!.map(item => item.id === account.id ? account : item) : [...(current ?? []), account]);
  useEffect(() => {
    // Browser back/forward must not discard credentials or an in-flight request.
    if (!active) { setAdding(false); if (!accountPerson && !resetAccount) setSelected(""); }
  }, [active, accountPerson, resetAccount]);
  useEffect(() => {
    setAccounts(undefined); setAccountError(false);
    if (!canManageAccounts) { setResetAccount(undefined); setAccountPerson(undefined); setTab("people"); return; }
    const controller = new AbortController();
    void requestJson<PlatformAccount[]>("/api/v1/auth/users", { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setAccounts(value); })
      .catch(() => { if (!controller.signal.aborted) setAccountError(true); });
    return () => controller.abort();
  }, [canManageAccounts, user?.id, reload]);
  const refreshAfterSave = async (message: string) => {
    try { await store.refresh(); notify(message); }
    catch { notify(message + "，但列表刷新失败，请点击刷新确认最新数据。", true); }
  };
  const added = (person: TestPersonnel) => {
    store.updateBoard(current => ({ ...current, personnel: [...(current.personnel ?? []).filter(item => item.id !== person.id), person] }));
    setAdding(false);
    void refreshAfterSave("人员已新增");
  };
  const sync = async () => {
    if (locked.current) return;
    const rootDepartment = syncRoot.trim();
    if (!rootDepartment) { notify("请输入钉钉同步部门", true); return; }
    locked.current = true; setBusy(true); setSyncProgress({ status: "running", phase: "departments", processed: 0 });
    try { localStorage.setItem(platformStorageKey("personnel.sync-root"), rootDepartment); } catch { /* Private browsing may deny storage. */ }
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
      setSelected("");
      await refreshAfterSave("人员配置已删除");
    } finally { locked.current = false; setBusy(false); }
  };
  return <>
    <SettingsSection id="personnel" className="personnel-panel personnel-settings" title="人员与权限" description={`共 ${personnel.length} 位人员${canManageAccounts && accounts ? ` · ${accounts.length} 个账号` : ""}`} actions={() => <div className="personnel-actions"><input id="personnel-sync-root" className="personnel-sync-root" aria-label="同步根部门" value={syncRoot} onChange={event => setSyncRoot(event.target.value)} onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()} /><button id="personnel-sync" className="btn personnel-sync-button" type="button" disabled={busy || !active} onClick={event => { event.preventDefault(); event.stopPropagation(); void sync(); }}>同步组织架构</button><SettingsAddButton id="personnel-add" disabled={busy || !active} onClick={event => { event.preventDefault(); event.stopPropagation(); setAdding(true); }}>手动新增</SettingsAddButton></div>}>{() => <div className="personnel-workspace" aria-busy={busy || !!refreshingId}>
      {canManageGroups && <div className="personnel-tabs" role="tablist" aria-label="人员与权限导航">{(["people", "groups"] as const).map((value, index, tabs) => <button key={value} type="button" role="tab" id={`personnel-tab-${value}`} aria-controls={`personnel-pane-${value}`} aria-selected={tab === value} tabIndex={tab === value ? 0 : -1} onClick={() => setTab(value)} onKeyDown={event => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === "Home" ? tabs[0]! : event.key === "End" ? tabs.at(-1)! : tabs[(index + 1) % tabs.length]!;
        setTab(next); document.getElementById(`personnel-tab-${next}`)?.focus({ preventScroll: true });
      }}>{value === "people" ? "人员与账号" : "权限分组"}</button>)}</div>}
      <div id="personnel-pane-people" role={canManageGroups ? "tabpanel" : undefined} aria-labelledby={canManageGroups ? "personnel-tab-people" : undefined} hidden={canManageGroups && tab !== "people"}>
        {accountError && <div className="personnel-load-error" role="alert">账号读取失败，暂不能创建或调整账号。<button type="button" className="btn" onClick={() => setReload(value => value + 1)}>重新读取账号</button></div>}
        <PersonnelDirectory entries={entries} showAccounts={canManageAccounts} accountsReady={!!accounts} onManage={item => setSelected(item.key)} />
      </div>
      {canManageGroups && <div id="personnel-pane-groups" role="tabpanel" aria-labelledby="personnel-tab-groups" hidden={tab !== "groups"}><GroupSettings accounts={accounts} /></div>}
    </div>}</SettingsSection>
    {entry && <PersonnelDrawer key={entry.key} entry={entry} busy={busy || !!refreshingId} accountsReady={!!accounts} onClose={() => setSelected("")} onUpdated={onAccountUpdated} onCreate={() => setAccountPerson(entry.person)} onReset={() => entry.account && setResetAccount({ account: entry.account, department: entry.person ? personnelDepartment(entry.person) : undefined })} onRefresh={() => entry.person && void refreshPerson(entry.person)} onRemove={() => entry.person && void remove(entry.person)} />}
    {resetAccount && canManageAccounts && <ResetPasswordDialog account={resetAccount.account} department={resetAccount.department} onUpdated={onAccountUpdated} onClose={() => setResetAccount(undefined)} />}
    {accountPerson && accounts && canManageAccounts && <CreateAccountDialog person={accountPerson} accounts={accounts} onCreated={onAccountUpdated} onClose={() => setAccountPerson(undefined)} />}
    {adding && active && <AddPersonnelDialog personnel={personnel} onClose={() => setAdding(false)} onSaved={added} />}
    {syncProgress && active && createPortal(<Dialog id="personnel-sync-modal" titleId="personnel-sync-title" descriptionId="personnel-sync-description" backdropClassName="personnel-sync-backdrop" className="personnel-sync-dialog" onClose={() => { if (syncProgress.status !== "running") setSyncProgress(undefined); }}><div className={`personnel-sync-mark personnel-sync-mark-${syncProgress.status}`} aria-hidden="true"><span>{syncProgress.status === "running" ? "↻" : syncProgress.status === "completed" ? "✓" : "!"}</span></div><div className="personnel-sync-copy"><span className="personnel-sync-kicker">钉钉组织架构</span><h2 id="personnel-sync-title">{syncProgress.status === "running" ? "正在同步人员" : syncProgress.status === "completed" ? "同步完成" : "同步未完成"}</h2><p id="personnel-sync-description">{syncProgress.status === "failed" ? syncProgress.message : syncProgress.status === "completed" ? `已更新 ${syncProgress.result?.total ?? syncProgress.total ?? 0} 人，新增 ${syncProgress.result?.added ?? 0}，更新 ${syncProgress.result?.updated ?? 0}` : syncProgress.phase === "departments" ? "正在读取部门结构" : syncProgress.phase === "members" ? `正在读取成员 · ${syncProgress.total ?? 0} 人` : "正在读取成员资料"}</p></div>{syncProgress.status === "running" && <div className="personnel-sync-progress" aria-label={`同步进度 ${syncProgress.processed}${syncProgress.total ? `/${syncProgress.total}` : ""}`}><div className="personnel-sync-progress-bar" style={{ width: `${syncProgress.total ? Math.min(100, Math.round(syncProgress.processed / syncProgress.total * 100)) : 22}%` }} /><span>{syncProgress.total ? `${syncProgress.processed}/${syncProgress.total}` : "读取中"}</span></div>}{syncProgress.status !== "running" && <button className="btn primary personnel-sync-close" type="button" onClick={() => setSyncProgress(undefined)}>关闭</button>}</Dialog>, document.body)}
  </>;
}
