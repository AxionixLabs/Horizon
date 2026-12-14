import { useEffect, useMemo, useState } from "react";
import { accountRoleOptions } from "../../app/account-types.js";
import { Icon } from "../../shared/Icon.js";
import { Select } from "../../shared/Select.js";
import { matchesPersonQuery } from "../../shared/person-search.js";
import { accountRole, type PersonnelEntry } from "./personnel-directory-model.js";

const PAGE_SIZE = 10;

export function PersonnelDirectory({ entries, showAccounts, accountsReady, onManage }: {
  entries: PersonnelEntry[]; showAccounts: boolean; accountsReady: boolean; onManage: (entry: PersonnelEntry) => void;
}) {
  const [search, setSearch] = useState(""), [department, setDepartment] = useState(""), [role, setRole] = useState(""), [accountState, setAccountState] = useState("");
  const [personnelState, setPersonnelState] = useState("current");
  const [page, setPage] = useState(1);
  const stateOf = (entry: PersonnelEntry) => entry.person?.archivedAt ? "archived" : entry.person?.departedAt ? "departed" : entry.person && !entry.person.enabled ? "disabled" : entry.person ? "active" : "account";
  const departments = useMemo(() => [...new Set(entries.map(entry => entry.department))].sort((a, b) => a.localeCompare(b, "zh-CN")), [entries]);
  const filtered = useMemo(() => entries.filter(entry => (personnelState === "all" || (personnelState === "current" ? stateOf(entry) !== "archived" : stateOf(entry) === personnelState)) && (!department || entry.department === department)
    && (!showAccounts || !role || (entry.account && accountRole(entry.account).value === role))
    && (!showAccounts || !accountState || Boolean(entry.account) === (accountState === "created"))
    && matchesPersonQuery(search, entry.name, entry.department, entry.person?.position, entry.person?.userId, entry.person?.jobNumber, entry.account?.username)), [entries, search, department, role, accountState, showAccounts, personnelState]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)), currentPage = Math.min(page, pages);
  useEffect(() => setPage(current => Math.min(current, pages)), [pages]);
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const filter = (set: (value: string) => void) => (value: string) => { set(value); setPage(1); };
  const slots = Math.min(PAGE_SIZE, Math.max(4, entries.length));
  return <div className="personnel-directory" id="personnel-list">
    <div className="personnel-state-filters" role="group" aria-label="人员状态筛选">{[{value:"current",label:"当前名册"},{value:"active",label:"在册"},{value:"departed",label:"已离册"},{value:"disabled",label:"已停用"},{value:"archived",label:"已归档"},{value:"all",label:"全部"}].map(({value,label}) => <button type="button" className="btn" key={value} aria-pressed={personnelState === value} onClick={() => filter(setPersonnelState)(value)}>{label}{["departed","archived"].includes(value) ? ` · ${entries.filter(entry => stateOf(entry) === value).length}` : ""}</button>)}</div>
    <div className="personnel-filters" data-accounts={showAccounts}>
      <label className="personnel-search-label" htmlFor="personnel-search">查找人员<input type="search" id="personnel-search" aria-label="搜索已配置人员" placeholder="姓名、拼音、部门或账号" value={search} onChange={event => filter(setSearch)(event.target.value)} /></label>
      <Select id="personnel-department-filter" label="部门" placeholder="全部部门" value={department} searchable options={[{ value: "", label: "全部部门" }, ...departments.map(value => ({ value, label: value }))]} onChange={filter(setDepartment)} />
      {showAccounts && <><Select id="personnel-role-filter" label="角色" placeholder="全部角色" value={role} disabled={!accountsReady} options={[{ value: "", label: "全部角色" }, ...accountRoleOptions]} onChange={filter(setRole)} />
        <Select id="personnel-account-filter" label="账号状态" placeholder="全部账号" value={accountState} disabled={!accountsReady} options={[{ value: "", label: "全部账号" }, { value: "created", label: "已创建" }, { value: "missing", label: "未创建" }]} onChange={filter(setAccountState)} /></>}
    </div>
    <div className="personnel-table-frame" style={{ minHeight: `${46 + slots * 64}px` }}>
      <table className="personnel-table" data-accounts={showAccounts}>
        <caption className="sr-only">人员与账号名册</caption>
        <thead><tr><th scope="col">姓名</th><th scope="col" className="personnel-department-cell">部门 / 职位</th>{showAccounts && <><th scope="col" className="personnel-account-cell">登录账号</th><th scope="col" className="personnel-role-cell">角色</th></>}<th scope="col" className="personnel-operation">操作</th></tr></thead>
        <tbody>{visible.map(entry => {
          const role = entry.account ? accountRole(entry.account) : undefined;
          return <tr key={entry.key} data-personnel-entry={entry.key} data-account-created={Boolean(entry.account)}>
            <td><div className="personnel-table-name"><span className="personnel-directory-avatar" data-role={role?.value} aria-hidden="true">{role ? <Icon name={role.iconName} /> : [...entry.name.trim()][0]}</span><div><strong title={entry.name}>{entry.name}</strong><small>{entry.person ? entry.person.archivedAt ? "已归档" : entry.person.departedAt ? "已离册" : entry.person.enabled ? "" : "人员已停用" : entry.department}</small><span className="personnel-mobile-department" title={entry.department}>{entry.person?.department || entry.department}</span></div></div></td>
            <td className="personnel-department-cell"><span title={entry.department}>{entry.department}</span><small title={entry.person?.position}>{entry.person?.position || "—"}</small></td>
            {showAccounts && <><td className="personnel-account-cell"><span title={entry.account?.username}>{!accountsReady ? "读取中" : entry.account?.username || "未创建"}</span>{entry.account && !entry.account.active && <small>账号已停用</small>}</td><td className="personnel-role-cell"><span>{role?.label || "—"}</span></td></>}
            <td className="personnel-operation"><button type="button" className="btn personnel-manage" aria-label={`管理 ${entry.name}`} onClick={() => onManage(entry)}>管理</button></td>
          </tr>;
        })}</tbody>
      </table>
      {!visible.length && <div className="personnel-directory-empty"><Icon name="user" /><strong>{entries.length ? "没有匹配的人员" : "尚未添加人员"}</strong><span>{entries.length ? "调整搜索词或筛选条件" : "同步组织架构，或手动新增钉钉联系人"}</span></div>}
    </div>
    <footer className="personnel-pagination"><span aria-live="polite">共 {filtered.length} 项{filtered.length !== entries.length ? ` / 全部 ${entries.length} 项` : ""}</span><nav aria-label="人员分页"><button type="button" className="btn" aria-label="人员上一页" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>上一页</button><span>{currentPage} / {pages}</span><button type="button" className="btn" aria-label="人员下一页" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}>下一页</button></nav></footer>
  </div>;
}
