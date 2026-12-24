import { PLATFORM_BRAND } from "../../../src/branding.js";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { TestPersonnel } from "../../../src/release-testing/types.js";
import { ApiError } from "../../shared/api.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { PersonSelect } from "../../shared/PersonSelect.js";
import { Select } from "../../shared/Select.js";
import { AssetDetailDrawer } from "./AssetDetailDrawer.js";
import { AssetExportDialog } from "./AssetExportDialog.js";
import { AssetFormDialog } from "./AssetFormDialog.js";
import { DeleteConfirmDialog } from "./DeleteConfirmDialog.js";
import { DeviceAssetClientsDialog } from "./DeviceAssetClientsDialog.js";
import { BorrowDialog } from "./BorrowDialog.js";
import { ExtendDialog } from "./ExtendDialog.js";
import { NotificationTemplatesPage } from "./NotificationTemplatesPage.js";
import { useAuth } from "../../app/auth.js";
import { ReturnDialog } from "./ReturnDialog.js";
import { MODE_LABELS } from "./assets-model.js";
import { AssetCategories } from "./AssetCategories.js";
import { AssetIcon } from "./AssetIcon.js";
import { AssetTable, type LedgerAction } from "./AssetTable.js";
import {
  inventoryQuery, loadInventory,
  deleteAssets, downloadInventoryXlsx, loadAllInventory,
  type AssetExportField, type AssetView, type InventoryQuery, type InventoryView,
} from "./phone-loan-api.js";
import "./assets-page.css";
import "./asset-ledger.css";

const NOTIFICATIONS_HASH = "#assets/notifications";

function readRoute(): "ledger" | "notifications" {
  return location.hash.split("?")[0] === NOTIFICATIONS_HASH ? "notifications" : "ledger";
}

export function AssetsPage({ personnel }: { personnel?: TestPersonnel[] }) {
  const auth = useAuth();
  const canManage = auth.permissions.includes("assets:manage");
  const [requestedRoute, setRequestedRoute] = useState(readRoute);
  const route = canManage ? requestedRoute : "ledger";
  useEffect(() => {
    const update = () => {
      if (!canManage && readRoute() === "notifications") history.replaceState(history.state, "", "#assets");
      setRequestedRoute(readRoute());
    };
    update();
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, [canManage]);
  useEffect(() => {
    document.title = `${route === "notifications" ? "通知设置" : "资产管理"} · ${PLATFORM_BRAND.name}`;
  }, [route]);
  return <div className="assets-module">
    <div hidden={route !== "ledger"}><AssetLedger key={JSON.stringify([canManage, auth.permissions.includes("assets:return")])} personnel={personnel} /></div>
    {route === "notifications" && <NotificationTemplatesPage />}
  </div>;
}

/** 首次进入资产台账：默认只看手机，每页 100 条。 */
const initialAssetQuery = (): InventoryQuery => inventoryQuery({ categories: ["phone"], pageSize: 100 });

function AssetLedger({ personnel }: { personnel?: TestPersonnel[] }) {
  const { notify } = useFeedback();
  const { permissions } = useAuth();
  const [inventory, setInventory] = useState<InventoryView>();
  const [query, setQuery] = useState<InventoryQuery>(initialAssetQuery);
  const [drafts, setDrafts] = useState<InventoryQuery>(initialAssetQuery);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [action, setAction] = useState<LedgerAction>();
  const [detail, setDetail] = useState<AssetView>();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [exportOpen, setExportOpen] = useState(false);
  const [clientsOpen, setClientsOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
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
    // 只对“当前查询已经返回的结果”纠正页码；切页请求还在路上时不能用上一页的数据把用户弹回第 1 页。
    if (inventory.page !== query.page || inventory.pageSize !== query.pageSize) return;
    const last = Math.max(1, Math.ceil(inventory.total / Math.max(1, inventory.pageSize)));
    const target = Math.min(Math.max(1, inventory.page), last);
    if (query.page !== target) setQuery(current => current.page === target ? current : { ...current, page: target });
  }, [inventory, query.page, query.pageSize]);

  useEffect(() => {
    if (!detail || !inventory) return;
    const next = inventory.devices.find(device => device.id === detail.id);
    if (next && next.version >= detail.version && next !== detail) setDetail(next);
  }, [inventory, detail]);

  const devices = inventory?.devices ?? [];
  const total = inventory?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / Math.max(1, inventory?.pageSize ?? query.pageSize)));
  const canManage = permissions.includes("assets:manage") && inventory?.canManage === true;
  const canBorrow = permissions.includes("assets:borrow") && inventory?.canBorrow === true;
  const canReturn = permissions.includes("assets:return") && inventory?.canReturn === true;
  const canExport = permissions.includes("assets:export") && inventory?.canExport === true;
  const availablePersonnel = inventory?.personnel ?? personnel;
  const hasFilters = Boolean(query.keyword.trim() || query.categories.length || query.statuses.length
    || query.borrowTypes.length || query.userIds.length);

  function sameSet(left: readonly string[], right: readonly string[]) {
    return left.length === right.length && JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
  }
  function sameFilters(left: InventoryQuery, right: InventoryQuery) {
    return left.keyword.trim() === right.keyword.trim() && sameSet(left.categories, right.categories)
      && sameSet(left.statuses, right.statuses) && sameSet(left.borrowTypes, right.borrowTypes)
      && sameSet(left.userIds, right.userIds);
  }
  /** 条件变化即查询；条件未变化不发请求，分页回到第 1 页。 */
  function applyDrafts(next: InventoryQuery) {
    setSelectedIds(new Set());
    setDrafts(next);
    const target: InventoryQuery = { ...next, keyword: next.keyword.trim(), page: 1 };
    setQuery(current => sameFilters(current, target) ? current : target);
  }
  function resetFilters() {
    const empty: InventoryQuery = { ...inventoryQuery(), pageSize: query.pageSize };
    setSelectedIds(new Set());
    setDrafts(empty);
    setQuery(current => current.page === 1 && sameFilters(current, empty) ? current : empty);
  }
  function changePage(page: number) { setSelectedIds(new Set()); setQuery(current => ({ ...current, page })); }
  function changePageSize(value: string) {
    const pageSize = Number(value);
    if (pageSize !== 20 && pageSize !== 50 && pageSize !== 100) return;
    setSelectedIds(new Set());
    setDrafts(current => ({ ...current, pageSize }));
    setQuery(current => current.pageSize === pageSize && current.page === 1 ? current : { ...current, pageSize, page: 1 });
  }
  function onSaved(message: string, saved?: AssetView) {
    if (saved && detail?.id === saved.id) setDetail(saved);
    setAction(undefined);
    setSelectedIds(new Set());
    notify(message);
    void load(query, "silent");
  }
  function toggleSelected(id: string) {
    setSelectedIds(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  function togglePageSelected(checked: boolean) {
    setSelectedIds(current => {
      const next = new Set(current);
      devices.forEach(device => checked ? next.add(device.id) : next.delete(device.id));
      return next;
    });
  }
  async function confirmDeleteSelected() {
    if (!selectedIds.size || deleteBusy) return;
    setDeleteBusy(true);
    try {
      const deleted = await deleteAssets([...selectedIds]);
      setSelectedIds(new Set());
      setDeleteOpen(false);
      notify(`已删除 ${deleted.length} 条资产`);
      void load(query, "silent");
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "删除失败，请重试", true);
    } finally {
      setDeleteBusy(false);
    }
  }
  async function exportSelected(fields: readonly AssetExportField[]) {
    try {
      const assets = await loadAllInventory(query);
      downloadInventoryXlsx(assets, fields);
      setExportOpen(false);
      notify(`已导出 ${assets.length} 条资产`);
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "导出失败，请重试", true);
      throw cause;
    }
  }
  function onRecheck(cause?: ApiError) {
    setAction(undefined);
    if (cause) notify(cause.message, true);
    void load(query, "silent");
  }

  const statusOptions = [
    { value: "available", label: "空闲" }, { value: "borrowed", label: "已借出" }, { value: "overdue", label: "已超期" },
  ];
  const userOptions = (availablePersonnel ?? []).filter(person => person.enabled)
    .map(person => ({ value: person.userId, label: person.name }));

  return <section className="assets-ledger" aria-labelledby="assets-title">
    <header className="assets-card-head">
      <h1 className="assets-title" id="assets-title">资产台账
        {inventory && <span aria-live="polite">{total} 件</span>}
      </h1>
      <div className="assets-head-actions">
        {canManage && <button type="button" className="btn" onClick={() => setClientsOpen(true)}>
          <AssetIcon name="shield" />接口白名单</button>}
        {canManage && <button type="button" className="btn" onClick={() => { location.hash = NOTIFICATIONS_HASH; }}>
          <AssetIcon name="bell" />通知设置</button>}
        {canExport && <button type="button" className="btn" disabled={!inventory || !total || refreshing} onClick={() => setExportOpen(true)}>
          <AssetIcon name="download" />导出</button>}
        {canManage && <button type="button" className="btn primary" onClick={() => setAction({ type: "create" })}>
          <AssetIcon name="plus" />新增资产</button>}
      </div>
    </header>

    <AssetCategories selected={drafts.categories} onChange={categories => applyDrafts({ ...drafts, categories })} />
    <div className="assets-card">
      <div className="assets-filters" role="search" aria-label="资产筛选">
        <div className="assets-filter assets-filter-keyword">
          <AssetIcon name="search" />
          <input id="asset-filter-keyword" type="search" aria-label="搜索资产" placeholder="搜索型号、品牌、IMEI 或使用人" maxLength={120}
            value={drafts.keyword} onChange={event => setDrafts(current => ({ ...current, keyword: event.target.value }))}
            onBlur={event => applyDrafts({ ...drafts, keyword: event.target.value })}
            onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); applyDrafts({ ...drafts, keyword: event.currentTarget.value }); } }} />
        </div>
        <div className="assets-filter assets-filter-status">
          <Select id="asset-filter-status" label="设备状态" multiple value={drafts.statuses}
            placeholder="全部状态" options={statusOptions}
            onChange={value => applyDrafts({ ...drafts, statuses: value as InventoryQuery["statuses"] })} />
        </div>
        <div className="assets-filter assets-filter-mode">
          <Select id="asset-filter-mode" label="借用方式" multiple value={drafts.borrowTypes}
            placeholder="借用方式"
            options={[{ value: "internal", label: MODE_LABELS.internal }, { value: "external", label: MODE_LABELS.external }]}
            onChange={value => applyDrafts({ ...drafts, borrowTypes: value as InventoryQuery["borrowTypes"] })} />
        </div>
        <div className="assets-filter assets-filter-user">
          <PersonSelect id="asset-filter-user" label="使用人" multiple value={drafts.userIds}
            placeholder="使用人" options={userOptions}
            onChange={value => applyDrafts({ ...drafts, userIds: value })} />
        </div>
        <div className="assets-filter-buttons">
          <button type="button" className="btn" onClick={resetFilters}><AssetIcon name="reset" />重置</button>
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
                {canManage && selectedIds.size > 0 && <div className="assets-selection-bar">
                  <span>已选 {selectedIds.size} 件</span>
                  <button type="button" className="btn danger" onClick={() => setDeleteOpen(true)}>删除所选</button>
                  <button type="button" className="btn" onClick={() => setSelectedIds(new Set())}>取消选择</button>
                </div>}
                <AssetTable devices={devices} canManage={canManage} canBorrow={canBorrow} canReturn={canReturn} selectedIds={selectedIds}
                  toggleSelected={toggleSelected} togglePage={togglePageSelected} openDetail={setDetail} onAction={setAction} />
                <div className="assets-table-foot">
                  <span className="assets-range" aria-live="polite">
                    {(inventory.page - 1) * inventory.pageSize + 1}–{(inventory.page - 1) * inventory.pageSize + devices.length} / {total} 件
                  </span>
                  <label className="assets-page-size">
                    <span>每页</span>
                    <select aria-label="每页条数" value={query.pageSize} disabled={refreshing} onChange={event => changePageSize(event.target.value)}>
                      {[20, 50, 100].map(size => <option key={size} value={size}>{size} 条</option>)}
                    </select>
                  </label>
                  <div className="assets-pager">
                    <button type="button" disabled={query.page <= 1 || refreshing} onClick={() => changePage(query.page - 1)} aria-label="上一页"><AssetIcon name="chevron-left" /></button>
                    <span className="assets-pager-current" aria-label={`第 ${query.page} 页，共 ${pages} 页`}>{query.page} / {pages}</span>
                    <button type="button" disabled={query.page >= pages || refreshing} onClick={() => changePage(query.page + 1)} aria-label="下一页"><AssetIcon name="chevron-right" /></button>
                  </div>
                </div>
              </>}
      </div>
    </div>

    {detail && <AssetDetailDrawer device={detail} canManage={canManage} canBorrow={canBorrow} canReturn={canReturn} onClose={() => setDetail(undefined)}
      onEdit={() => setAction({ type: "edit", device: detail })}
      onBorrow={() => setAction({ type: "borrow", device: detail })}
      onReturn={() => setAction({ type: "return", device: detail })}
      onExtend={() => setAction({ type: "extend", device: detail })} />}

    {canManage && action?.type === "create" && <AssetFormDialog mode="create" onClose={() => setAction(undefined)} onSaved={onSaved} onRecheck={onRecheck} />}
    {canManage && action?.type === "edit" && <AssetFormDialog mode="edit" device={action.device} onClose={() => setAction(undefined)} onSaved={onSaved} onRecheck={onRecheck} />}
    {canBorrow && action?.type === "borrow" && <BorrowDialog device={action.device} personnel={availablePersonnel} onClose={() => setAction(undefined)} onSaved={onSaved} onRecheck={onRecheck} />}
    {canReturn && action?.type === "return" && <ReturnDialog device={action.device} onClose={() => setAction(undefined)} onSaved={onSaved} onRecheck={onRecheck} />}
    {canReturn && action?.type === "extend" && <ExtendDialog device={action.device} onClose={() => setAction(undefined)} onSaved={onSaved} onRecheck={onRecheck} />}
    {canExport && exportOpen && <AssetExportDialog onClose={() => setExportOpen(false)} onExport={exportSelected} />}
    {canManage && clientsOpen && <DeviceAssetClientsDialog onClose={() => setClientsOpen(false)} />}
    {canManage && deleteOpen && <DeleteConfirmDialog count={selectedIds.size} busy={deleteBusy}
      onClose={() => setDeleteOpen(false)} onConfirm={() => void confirmDeleteSelected()} />}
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
