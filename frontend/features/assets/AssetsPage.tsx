import { useCallback, useEffect, useRef, useState } from "react";
import type { TestPersonnel } from "../../../src/release-testing/types.js";
import { ApiError, requestJson } from "../../shared/api.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { PhoneLoanDialog, type PhoneLoanAction } from "./PhoneLoanDialog.js";
import { PHONE_LOANS_PATH, type PhoneDeviceView, type PhoneInventory } from "./phone-loan-api.js";
import "./assets-page.css";

const statusLabels = { available: "空闲", borrowed: "已借出" } as const;
const savedMessages = { create: "已新增手机", edit: "手机资料已更新", borrow: "已登记借出", return: "已登记归还" };
type AssetFilter = "all" | keyof typeof statusLabels | "overdue";

function overdue(device: PhoneDeviceView) {
  return device.status === "borrowed" && Boolean(device.borrowerId && (device.overdueDays ?? 0) > 0);
}

export function AssetsPage({ personnel }: { personnel?: TestPersonnel[] }) {
  const { notify } = useFeedback();
  const [inventory, setInventory] = useState<PhoneInventory>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<AssetFilter>("all");
  const [action, setAction] = useState<PhoneLoanAction>();
  const loadRequest = useRef<AbortController | undefined>(undefined);

  const refresh = useCallback(async () => {
    loadRequest.current?.abort();
    const controller = new AbortController();
    loadRequest.current = controller;
    setLoading(true);
    setError("");
    try {
      const result = await requestJson<PhoneInventory>(PHONE_LOANS_PATH, { signal: controller.signal });
      if (!controller.signal.aborted) setInventory(result);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "无法读取手机台账，请重试");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => loadRequest.current?.abort();
  }, [refresh]);

  const devices = inventory?.devices ?? [];
  const availableCount = devices.filter(device => device.status === "available").length;
  const filters: { id: AssetFilter; text: string; count: number }[] = [
    { id: "all", text: "全部", count: devices.length },
    { id: "available", text: "空闲", count: availableCount },
    { id: "borrowed", text: "已借出", count: devices.length - availableCount },
    { id: "overdue", text: "已超期", count: devices.filter(overdue).length },
  ];
  const visibleDevices = filter === "all" ? devices : devices.filter(device => filter === "overdue" ? overdue(device) : device.status === filter);
  const canManage = inventory?.canManage ?? false;

  function onSaved(device: PhoneDeviceView) {
    setInventory(current => {
      if (!current) return current;
      const exists = current.devices.some(item => item.id === device.id);
      const next = exists ? current.devices.map(item => item.id === device.id ? device : item) : [...current.devices, device];
      return { ...current, devices: next };
    });
    setAction(undefined);
    if (action) notify(savedMessages[action.type]);
  }

  function recheck(cause?: ApiError) {
    setAction(undefined);
    if (cause) notify(cause.message, true);
    void refresh();
  }

  return <section className="assets-page" aria-labelledby="assets-title">
    <header className="assets-header">
      <h1 id="assets-title">测试手机台账</h1>
      <div className="assets-actions">
        <button className="btn" type="button" onClick={() => void refresh()} disabled={loading} aria-busy={loading}>{loading ? "读取中…" : "刷新台账"}</button>
        {canManage && <button className="btn primary" type="button" disabled={loading || Boolean(error)} onClick={() => setAction({ type: "create" })}>新增手机</button>}
      </div>
    </header>
    {loading && !inventory && <p className="assets-message" role="status">正在读取手机台账…</p>}
    {error && <p className="assets-message assets-error" role="alert">{error}</p>}
    {inventory && <div className="assets-panel">
      <div role="group" aria-label="按设备状态筛选" className="assets-filters">
        {filters.map(item => <button key={item.id} className="assets-filter" type="button" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>{item.text} <span>{item.count}</span></button>)}
      </div>
      {visibleDevices.length ? <div className="assets-table-scroll" role="region" aria-label="手机设备列表" tabIndex={0}>
        <table className="assets-table">
          <thead><tr>
            <th scope="col">品牌与型号</th>
            <th scope="col">IMEI</th>
            <th scope="col">内测用途与系统</th>
            <th scope="col">借用情况</th>
            <th scope="col">预计归还</th>
            <th scope="col">超期通知频率</th>
            <th scope="col">借用备注</th>
            {canManage && <th scope="col">操作</th>}
          </tr></thead>
          <tbody>{visibleDevices.map(device => <tr key={device.id}>
            <th scope="row"><strong>{device.model}</strong><span>{device.brand}</span></th>
            <td className="assets-imei">{device.imei || "—"}</td>
            <td>{device.purpose || "—"}{device.osVersion && <span className="assets-cell-secondary">系统 {device.osVersion}</span>}</td>
            <td>
              <span className="asset-status" data-status={device.status}>{statusLabels[device.status]}</span>
              {device.borrowerId && <span className="assets-cell-secondary">借用人 {device.borrowerName || device.borrowerId}</span>}
              {device.userId && <span className="assets-cell-secondary">使用人 {device.userName || device.userId}</span>}
            </td>
            <td>{device.dueDate || "—"}{device.borrowerId && device.dueDate && <span className="assets-cell-secondary" data-overdue={overdue(device) || undefined}>{overdue(device) ? `已超期 ${device.overdueDays} 天` : "正常"}</span>}</td>
            <td>{device.reminderFrequency ? `每 ${device.reminderFrequency} 天` : "关闭"}</td>
            <td className="assets-note">{device.note || "—"}</td>
            {canManage && <td><div className="asset-row-actions">
              <button className="btn asset-row-action" type="button" disabled={loading || Boolean(error)}
                aria-label={`${device.status === "available" ? "借出" : "归还"} ${device.model}`}
                onClick={() => setAction({ type: device.status === "available" ? "borrow" : "return", device })}>{device.status === "available" ? "借出" : "归还"}</button>
              <button className="btn asset-row-action" type="button" disabled={loading || Boolean(error)}
                aria-label={`编辑 ${device.model} 资料`} onClick={() => setAction({ type: "edit", device })}>编辑资料</button>
            </div></td>}
          </tr>)}</tbody>
        </table>
      </div> : <p className="assets-message">{devices.length ? "此状态下没有手机" : "台账暂无手机"}</p>}
    </div>}
    {action && canManage && <PhoneLoanDialog action={action} personnel={personnel} onClose={() => setAction(undefined)} onSaved={onSaved} onRecheck={recheck} />}
  </section>;
}
