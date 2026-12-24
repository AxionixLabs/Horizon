import { useEffect, useRef } from "react";
import { AssetIcon } from "./AssetIcon.js";
import { CATEGORY_LABELS, MODE_LABELS, displayName, dueOf, statusOf } from "./assets-model.js";
import type { AssetView } from "./phone-loan-api.js";

export type LedgerAction = { type: "create" } | { type: "edit" | "borrow" | "return" | "extend"; device: AssetView };

interface TableProps {
  devices: AssetView[];
  canManage: boolean;
  canBorrow: boolean;
  canReturn: boolean;
  selectedIds: ReadonlySet<string>;
  toggleSelected: (id: string) => void;
  togglePage: (checked: boolean) => void;
  openDetail: (device: AssetView) => void;
  onAction: (action: LedgerAction) => void;
}

function Imei({ value }: { value: string }) {
  const lines = value.split(/[\s,，;；/、]+/).filter(Boolean);
  return <span className="assets-mono" title={value}>
    {lines.length > 1 && lines.every(line => /^\d{14,16}$/.test(line))
      ? lines.map((line, i) => <span key={i}>{line}</span>) : value}
  </span>;
}

export function AssetTable({ devices, canManage, canBorrow, canReturn, selectedIds, toggleSelected, togglePage, openDetail, onAction }: TableProps) {
  const allSelected = devices.length > 0 && devices.every(device => selectedIds.has(device.id));
  const selectAll = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (selectAll.current) selectAll.current.indeterminate = selectedIds.size > 0 && !allSelected;
  }, [allSelected, selectedIds, canManage]);

  return <div className="assets-table-wrap" role="region" aria-label="资产列表" tabIndex={0}>
    <table className="assets-table" data-can-manage={canManage ? "true" : "false"}>
      <thead><tr>
        {canManage && <th scope="col" className="assets-check-cell"><input type="checkbox" ref={selectAll}
          aria-label="选择当前页全部资产" checked={allSelected} onChange={event => togglePage(event.target.checked)} /></th>}
        <th scope="col" className="assets-device">设备信息</th>
        <th scope="col" className="assets-number">IMEI<span className="assets-os-inline"> / 系统</span></th>
        <th scope="col" className="assets-os">系统版本</th>
        <th scope="col" className="assets-state">设备状态</th>
        <th scope="col" className="assets-person">使用人</th>
        <th scope="col" className="assets-date">预计归还</th>
        {(canBorrow || canReturn) && <th scope="col" className="assets-actions">操作</th>}
      </tr></thead>
      <tbody>{devices.map(device => {
        const status = statusOf(device);
        const due = dueOf(device);
        const name = displayName(device);
        const selected = selectedIds.has(device.id);
        const user = device.userName || device.userId;
        return <tr key={device.id} data-selected={selected || undefined}>
          {canManage && <td className="assets-check-cell"><input type="checkbox" aria-label={`选择${name}`}
            checked={selected} onChange={() => toggleSelected(device.id)} /></td>}
          <td className="assets-device">
            <div className="assets-device-info">
              <span className="assets-type-icon" data-category={device.category}><AssetIcon name={device.category} /></span>
              <div>
                <button type="button" className="assets-cell-name" title={name} onClick={() => openDetail(device)}>{name}</button>
                <div className="assets-cell-sub">{[device.brand, CATEGORY_LABELS[device.category]].filter(Boolean).join(" · ")}</div>
              </div>
            </div>
          </td>
          <td className="assets-number" data-label="IMEI">{device.imei
            ? <Imei value={device.imei} /> : <span className="assets-empty-text">—</span>}
            {device.osVersion && <span className="assets-os-inline assets-cell-sub">{device.osVersion}</span>}</td>
          <td className="assets-os" data-label="系统版本">{device.osVersion || <span className="assets-empty-text">—</span>}</td>
          <td className="assets-state"><span className="asset-chip" data-tone={status.key}>{status.label}</span></td>
          <td className="assets-person" data-label="使用人">{user
            ? <div><span className="assets-user-name" title={user}>{user}</span>
              {device.borrowType && <div className="assets-cell-sub">{MODE_LABELS[device.borrowType]}</div>}</div>
            : <span className="assets-empty-text">—</span>}</td>
          <td className="assets-date" data-label="预计归还">{due
            ? <div className="assets-due"><span>{due.date}</span>
              {due.overdue !== undefined && <span className="assets-overdue-days">超期 {due.overdue} 天</span>}</div>
            : <span className="assets-empty-text">—</span>}</td>
          {(canBorrow || canReturn) && <td className="assets-actions"><div className="assets-row-ops" data-has-edit={canManage ? "true" : "false"}>
            <span className="assets-action-slot assets-action-extend">
              {canReturn && device.borrowType === "external" && device.dueDate && <button type="button" className="assets-op assets-op-secondary" data-action="extend"
                onClick={() => onAction({ type: "extend", device })}>延期</button>}
            </span>
            <span className="assets-action-slot assets-action-primary">
              {((device.status === "available" && canBorrow) || (device.status !== "available" && canReturn)) && <button type="button" className="assets-op" data-action={device.status === "available" ? "borrow" : "return"}
                onClick={() => onAction({ type: device.status === "available" ? "borrow" : "return", device })}>
                {device.status === "available" ? "借出" : "归还"}
              </button>}
            </span>
            <span className="assets-action-slot assets-action-edit">
              {canManage && <button type="button" className="assets-edit" aria-label={`编辑资料：${name}`} title="编辑资料"
                onClick={() => onAction({ type: "edit", device })}><AssetIcon name="edit" /><span>编辑</span></button>}
            </span>
          </div></td>}
        </tr>;
      })}</tbody>
    </table>
  </div>;
}
