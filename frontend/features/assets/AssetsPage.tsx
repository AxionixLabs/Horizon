import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { TestPersonnel } from "../../../src/release-testing/types.js";
import { ApiError } from "../../shared/api.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { PersonSelect } from "../../shared/PersonSelect.js";
import { Select } from "../../shared/Select.js";
import { AssetDetailDrawer } from "./AssetDetailDrawer.js";
import { AssetFormDialog } from "./AssetFormDialog.js";
import { BorrowDialog } from "./BorrowDialog.js";
import { NotificationTemplatesPage } from "./NotificationTemplatesPage.js";
import { ReturnDialog } from "./ReturnDialog.js";
import { CATEGORY_LABELS, MODE_LABELS, PAGE_SIZE, displayName, dueOf, identifierOf, statusOf } from "./assets-model.js";
import {
  ASSET_CATEGORY_OPTIONS, inventoryQuery, loadInventory,
  type AssetView, type InventoryQuery, type InventoryView,
} from "./phone-loan-api.js";
import "./assets-page.css";

const NOTIFICATIONS_HASH = "#assets/notifications";

function readRoute(): "ledger" | "notifications" {
  return location.hash.split("?")[0] === NOTIFICATIONS_HASH ? "notifications" : "ledger";
}

export function AssetsPage({ personnel }: { personnel?: TestPersonnel[] }) {
  const [route, setRoute] = useState(readRoute);
  useEffect(() => {
    const update = () => setRoute(readRoute());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  useEffect(() => {
    document.title = route === "notifications" ? "配置通知消息 · RelayHub" : "资产管理 · RelayHub";
  }, [route]);
  return <div className="assets-module">
    <div hidden={route !== "ledger"}><AssetLedger personnel={personnel} /></div>
    {route === "notifications" && <NotificationTemplatesPage />}
  </div>;
}

type LedgerAction = { type: "create" } | { type: "edit" | "borrow" | "return"; device: AssetView };

function AssetLedger({ personnel }: { personnel?: TestPersonnel[] }) {
  const { notify } = useFeedback();
  const [inventory, setInventory] = useState<InventoryView>();
  const [query, setQuery] = useState<InventoryQuery>(() => inventoryQuery());
  const [drafts, setDrafts] = useState<InventoryQuery>(() => inventoryQuery());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [action, setAction] = useState<LedgerAction>();
  const [detail, setDetail] = useState<AssetView>();
  const controller = useRef<AbortController | undefined>(undefined);
  const sequence = useRef(0);
  const loaded = useRef(false);

  const load = useCallback(async (next: InventoryQuery, mode: "initial" | "silent") => {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    const seq = ++sequence.current;
    if (mode === "initial") setLoading(true); else setRefreshing(true);
    setError("");
    try {
      const result = await loadInventory(next, abort.signal);
      if (!abort.signal.aborted && seq === sequence.current) setInventory(result);
    } catch (cause) {
      if (!abort.signal.aborted && seq === sequence.current) {
        setError(cause instanceof Error ? cause.message : "无法读取资产台账，请重试");
      }
    } finally {
      if (!abort.signal.aborted && seq === sequence.current) { setLoading(false); setRefreshing(false); }
    }
  }, []);

  useEffect(() => {
    void load(query, loaded.current ? "silent" : "initial");
    loaded.current = true;
    return () => controller.current?.abort();
  }, [load, query]);

  useEffect(() => {
    if (!inventory) return;
    const last = Math.max(1, Math.ceil(inventory.total / Math.max(1, inventory.pageSize)));
    const target = Math.min(Math.max(1, inventory.page), last);
    if (query.page !== target) setQuery(current => current.page === target ? current : { ...current, page: target });
  }, [inventory, query.page]);

  useEffect(() => {
    if (!detail || !inventory) return;
    const next = inventory.devices.find(device => device.id === detail.id);
    if (next && next !== detail) setDetail(next);
  }, [inventory, detail]);

  const devices = inventory?.devices ?? [];
  const total = inventory?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const canManage = inventory?.canManage ?? false;
  const hasFilters = Boolean(query.category || query.keyword.trim() || query.status || query.borrowType || query.userId);

  function sameFilters(left: InventoryQuery, right: InventoryQuery) {
    return left.category === right.category && left.keyword.trim() === right.keyword.trim()
      && left.status === right.status && left.borrowType === right.borrowType && left.userId === right.userId;
  }
  /** 条件变化即查询；条件未变化不发请求，分页回到第 1 页。 */
  function applyDrafts(next: InventoryQuery) {
    setDrafts(next);
    const target: InventoryQuery = { ...next, keyword: next.keyword.trim(), page: 1 };
    setQuery(current => sameFilters(current, target) ? current : target);
  }
  function resetFilters() {
    const empty = inventoryQuery();
    setDrafts(empty);
    setQuery(current => current.page === 1 && sameFilters(current, empty) ? current : empty);
  }
  function changeStatus(value: string) {
    const status = value as InventoryQuery["status"];
    const next: InventoryQuery = status === "available"
      ? { ...drafts, status, borrowType: "", userId: "" }
      : status === "overdue" ? { ...drafts, status, borrowType: "external" } : { ...drafts, status };
    applyDrafts(next);
  }
  function changePage(page: number) { setQuery(current => ({ ...current, page })); }
  function onSaved(message: string) {
    setAction(undefined);
    notify(message);
    void load(query, "silent");
  }
  function onRecheck(cause?: ApiError) {
    setAction(undefined);
    if (cause) notify(cause.message, true);
    void load(query, "silent");
  }

  const statusOptions = [
    { value: "", label: "全部状态" }, { value: "available", label: "空闲" },
    { value: "borrowed", label: "已借出" }, { value: "overdue", label: "已超期" },
  ];
  const userOptions = [{ value: "", label: "全部使用人" },
    ...(personnel ?? []).filter(person => person.enabled).map(person => ({ value: person.userId, label: person.name }))];
  const modeLocked = drafts.status === "available" || drafts.status === "overdue";
  const modeValue = drafts.status === "available" ? "" : drafts.status === "overdue" ? "external" : drafts.borrowType;

  return <section className="assets-ledger" aria-labelledby="assets-title">
    <div className="assets-card">
      <header className="assets-card-head">
        <div>
          <h1 className="assets-title" id="assets-title">资产管理</h1>
          <p className="assets-sub">{canManage ? "管理测试组设备资料与借还登记" : "查看设备资料与当前使用人，写操作需管理员权限"}</p>
        </div>
        {canManage && <div className="assets-head-actions">
          <button type="button" className="btn" onClick={() => { location.hash = NOTIFICATIONS_HASH; }}>配置通知消息</button>
          <button type="button" className="btn primary" disabled={loading || Boolean(error && !inventory)} onClick={() => setAction({ type: "create" })}>新增资产</button>
        </div>}
      </header>

      <div className="assets-filters" role="search" aria-label="资产筛选">
        <div className="assets-filter assets-filter-category">
          <Select id="asset-filter-category" label="资产类别" value={drafts.category}
            options={[{ value: "", label: "全部类别" }, ...ASSET_CATEGORY_OPTIONS]}
            placeholder="全部类别"
            onChange={value => applyDrafts({ ...drafts, category: value as InventoryQuery["category"] })} />
        </div>
        <div className="assets-filter assets-filter-keyword">
          <label htmlFor="asset-filter-keyword">关键词</label>
          <input id="asset-filter-keyword" type="search" placeholder="品牌、名称或型号、IMEI" maxLength={120}
            value={drafts.keyword} onChange={event => setDrafts(current => ({ ...current, keyword: event.target.value }))}
            onBlur={event => applyDrafts({ ...drafts, keyword: event.target.value })}
            onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); applyDrafts({ ...drafts, keyword: event.currentTarget.value }); } }} />
        </div>
        <div className="assets-filter assets-filter-status">
          <Select id="asset-filter-status" label="设备状态" value={drafts.status} placeholder="全部状态" options={statusOptions} onChange={changeStatus} />
        </div>
        <div className="assets-filter assets-filter-mode">
          <Select id="asset-filter-mode" label="借用方式" value={modeValue} disabled={modeLocked}
            placeholder="全部方式"
            options={[{ value: "", label: "全部方式" }, { value: "internal", label: MODE_LABELS.internal }, { value: "external", label: MODE_LABELS.external }]}
            onChange={value => applyDrafts({ ...drafts, borrowType: value as InventoryQuery["borrowType"] })} />
        </div>
        <div className="assets-filter assets-filter-user">
          <PersonSelect id="asset-filter-user" label="使用人" value={drafts.userId} disabled={drafts.status === "available"}
            placeholder="姓名或拼音" options={userOptions}
            onChange={value => applyDrafts({ ...drafts, userId: value })} />
        </div>
        <div className="assets-filter-buttons">
          <button type="button" className="btn" onClick={resetFilters}>重置</button>
        </div>
      </div>

      {error && inventory && <p className="assets-status" role="alert">{error} <button type="button" className="btn" onClick={() => void load(query, "silent")}>重试</button></p>}

      <div className="assets-table-zone" aria-busy={loading || refreshing}>
        {loading && !inventory
          ? <div className="assets-skeleton" role="status" aria-label="正在读取资产台账">
            {Array.from({ length: 6 }, (_, index) => <div className="assets-sk-row" key={index}>
              <div className="assets-sk-bar" style={{ width: 60, animationDelay: `${index * .05}s` }} />
              <div className="assets-sk-bar" style={{ width: 190, animationDelay: `${index * .05 + .04}s` }} />
              <div className="assets-sk-bar" style={{ width: 130, animationDelay: `${index * .05 + .08}s` }} />
              <div className="assets-sk-bar" style={{ width: 74, animationDelay: `${index * .05 + .12}s` }} />
              <div className="assets-sk-bar" style={{ width: 96, animationDelay: `${index * .05 + .16}s` }} />
              <div className="assets-sk-bar" style={{ width: 88, animationDelay: `${index * .05 + .2}s` }} />
            </div>)}
          </div>
          : !inventory
            ? <EmptyState kind="error" title="资产列表读取失败" description="当前筛选条件已保留，请检查网络后重试。"
              action={<button type="button" className="btn" onClick={() => void load(query, "initial")}>重试</button>} />
            : total === 0
              ? hasFilters
                ? <EmptyState kind="noresult" title="没有符合条件的资产" description="试试放宽筛选条件，或直接重置。"
                  action={<button type="button" className="btn" onClick={resetFilters}>重置筛选</button>} />
                : <EmptyState kind="empty" title="还没有任何资产"
                  description={canManage ? "先录入设备资料，借还登记在台账行内完成。" : "管理员还没有录入设备资料。"}
                  action={canManage ? <button type="button" className="btn primary" onClick={() => setAction({ type: "create" })}>新增资产</button> : undefined} />
              : <>
                <div className="assets-table-wrap" role="region" aria-label="资产列表" tabIndex={0}>
                  <table className="assets-table">
                    <thead><tr>
                      <th scope="col">资产类别</th>
                      <th scope="col">品牌与名称／型号</th>
                      <th scope="col">IMEI</th>
                      <th scope="col">设备状态</th>
                      <th scope="col">借用方式</th>
                      <th scope="col">使用人</th>
                      <th scope="col">预计归还</th>
                      {canManage && <th scope="col">操作</th>}
                    </tr></thead>
                    <tbody>{devices.map(device => {
                      const status = statusOf(device);
                      const due = dueOf(device);
                      return <tr key={device.id}>
                        <td>{CATEGORY_LABELS[device.category]}</td>
                        <td>
                          <button type="button" className="assets-cell-name" title={displayName(device)} onClick={() => setDetail(device)}><span className="assets-cell-title">{displayName(device)}</span></button>
                          {device.brand && <div className="assets-cell-sub">{device.brand}</div>}
                        </td>
                        <td>
                          <span className="assets-mono">{identifierOf(device)}</span>
                          {!device.imei && <div className="assets-cell-sub">系统标识</div>}
                        </td>
                        <td><span className="asset-chip" data-tone={status.key}>{status.label}</span></td>
                        <td>{device.borrowType ? MODE_LABELS[device.borrowType] : <span className="assets-empty-text">—</span>}</td>
                        <td>{device.status === "borrowed" ? (device.userName || device.userId || <span className="assets-empty-text">—</span>) : <span className="assets-empty-text">—</span>}</td>
                        <td>{due
                          ? <div className="assets-due">
                            <span className="assets-due-date">{due.date}</span>
                            {due.overdue && <span className="asset-chip" data-tone="overdue">已超期 {due.overdue} 天</span>}
                          </div>
                          : <span className="assets-empty-text">—</span>}</td>
                        {canManage && <td><div className="assets-row-ops">
                          <button type="button" className="assets-op strong"
                            onClick={() => setAction({ type: device.status === "available" ? "borrow" : "return", device })}>
                            {device.status === "available" ? "借出" : "归还"}
                          </button>
                          <button type="button" className="assets-op" onClick={() => setAction({ type: "edit", device })}>编辑资料</button>
                        </div></td>}
                      </tr>;
                    })}</tbody>
                  </table>
                </div>
                <div className="assets-table-foot">
                  <span>共 {total} 件资产</span>
                  {total > PAGE_SIZE && <span>每页 {PAGE_SIZE} 条</span>}
                  <div className="assets-pager">
                    <button type="button" disabled={query.page <= 1 || refreshing} onClick={() => changePage(query.page - 1)}>上一页</button>
                    <span className="assets-pager-current" aria-label={`第 ${query.page} 页，共 ${pages} 页`}>{query.page}</span>
                    <button type="button" disabled={query.page >= pages || refreshing} onClick={() => changePage(query.page + 1)}>下一页</button>
                  </div>
                </div>
              </>}
      </div>
    </div>

    {detail && <AssetDetailDrawer device={detail} canManage={canManage} onClose={() => setDetail(undefined)}
      onEdit={() => setAction({ type: "edit", device: detail })}
      onBorrow={() => setAction({ type: "borrow", device: detail })}
      onReturn={() => setAction({ type: "return", device: detail })} />}

    {action?.type === "create" && <AssetFormDialog mode="create" onClose={() => setAction(undefined)} onSaved={onSaved} onRecheck={onRecheck} />}
    {action?.type === "edit" && <AssetFormDialog mode="edit" device={action.device} onClose={() => setAction(undefined)} onSaved={onSaved} onRecheck={onRecheck} />}
    {action?.type === "borrow" && <BorrowDialog device={action.device} personnel={personnel} onClose={() => setAction(undefined)} onSaved={onSaved} onRecheck={onRecheck} />}
    {action?.type === "return" && <ReturnDialog device={action.device} onClose={() => setAction(undefined)} onSaved={onSaved} onRecheck={onRecheck} />}
  </section>;
}

function EmptyState({ kind, title, description, action }: {
  kind: "empty" | "noresult" | "error";
  title: string;
  description: string;
  action?: ReactNode;
}) {
  const path = kind === "empty"
    ? <><path d="M3 7l9-4 9 4v10l-9 4-9-4V7z" /><path d="M3 7l9 4 9-4M12 11v10" /></>
    : kind === "noresult"
      ? <><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></>
      : <><circle cx="12" cy="12" r="9" /><path d="M12 8v4M12 16h.01" /></>;
  return <div className="assets-empty">
    <div className="assets-empty-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{path}</svg>
    </div>
    <h4>{title}</h4>
    <p>{description}</p>
    {action}
  </div>;
}
