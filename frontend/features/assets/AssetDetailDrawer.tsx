import { createPortal } from "react-dom";
import { Dialog } from "../../shared/Dialog.js";
import { Icon } from "../../shared/Icon.js";
import { CATEGORY_LABELS, MODE_LABELS, displayName, identifierOf, overdueDaysOf, statusOf } from "./assets-model.js";
import type { AssetView } from "./phone-loan-api.js";

/** D01 资产详情：右侧滑出，关闭后保留来源页筛选与页码。 */
export function AssetDetailDrawer({ device, canManage, onClose, onEdit, onBorrow, onReturn }: {
  device: AssetView;
  canManage: boolean;
  onClose: () => void;
  onEdit: () => void;
  onBorrow: () => void;
  onReturn: () => void;
}) {
  const status = statusOf(device);
  const overdue = overdueDaysOf(device);
  return createPortal(<Dialog id="asset-detail" titleId="asset-detail-title" className="asset-drawer"
    backdropClassName="asset-drawer-backdrop" onClose={onClose}>
    <header className="asset-drawer-head">
      <div className="asset-drawer-top">
        <div>
          <h2 className="asset-drawer-title" id="asset-detail-title">{displayName(device)}</h2>
          <div className="asset-drawer-meta">
            <span>{CATEGORY_LABELS[device.category]}</span><span aria-hidden="true">·</span>
            <span className="assets-mono">{identifierOf(device)}</span>
            <span className="asset-chip" data-tone={status.key}>{status.label}</span>
          </div>
        </div>
        <button type="button" className="asset-icon-btn" aria-label="关闭资产详情" onClick={onClose}><Icon name="close" /></button>
      </div>
    </header>
    <div className="asset-drawer-body">
      <section className="asset-section" aria-labelledby="asset-detail-profile">
        <h3 id="asset-detail-profile">设备资料</h3>
        <dl className="asset-kv">
          <dt>资产类别</dt><dd>{CATEGORY_LABELS[device.category]}</dd>
          <dt>品牌</dt><dd>{device.brand || <span className="assets-empty-text">未填写</span>}</dd>
          <dt>名称／型号</dt><dd>{(device.category === "accessory" ? device.name : device.model) || <span className="assets-empty-text">未填写</span>}</dd>
          <dt>IMEI</dt><dd>{device.imei ? <span className="assets-mono">{device.imei}</span> : <span className="assets-empty-text">未填写</span>}</dd>
          <dt>系统版本</dt><dd>{device.osVersion || <span className="assets-empty-text">未填写</span>}</dd>
          {device.category === "phone" && <><dt>内测用途</dt><dd>{device.internalUse || <span className="assets-empty-text">未填写</span>}</dd></>}
          <dt>系统资产 ID</dt><dd><span className="assets-mono">{device.systemAssetId}</span></dd>
        </dl>
      </section>
      <section className="asset-section" aria-labelledby="asset-detail-borrow">
        <h3 id="asset-detail-borrow">当前借用</h3>
        {device.status === "available"
          ? <p className="asset-borrow-empty">暂无当前借用</p>
          : <div className="asset-borrow-box">
            <dl className="asset-kv">
              <dt>借用方式</dt><dd>{device.borrowType ? MODE_LABELS[device.borrowType] : "—"}</dd>
              <dt>使用人</dt><dd>{device.userName || device.userId || <span className="assets-empty-text">未填写</span>}</dd>
              <dt>预计归还</dt>
              <dd>{device.borrowType === "external" && device.dueDate
                ? <>{device.dueDate}{overdue && overdue > 0 ? <> <span className="asset-chip" data-tone="overdue">已超期 {overdue} 天</span></> : null}</>
                : <span className="assets-empty-text">组内协调不设归还日期</span>}</dd>
              <dt>备注</dt><dd>{device.note || <span className="assets-empty-text">未填写</span>}</dd>
            </dl>
          </div>}
      </section>
      <section className="asset-section">
        <h3>说明</h3>
        <p className="asset-drawer-note">本版暂不提供操作记录；关闭抽屉后保留台账的筛选条件与页码。</p>
      </section>
    </div>
    <footer className="asset-drawer-foot">
      {canManage ? (device.status === "available"
        ? <><button type="button" className="btn" onClick={onEdit}>编辑资料</button><button type="button" className="btn primary" onClick={onBorrow}>登记借出</button></>
        : <><button type="button" className="btn" onClick={onEdit}>编辑资料</button><button type="button" className="btn primary" onClick={onReturn}>登记归还</button></>)
        : <button type="button" className="btn" onClick={onClose}>关闭</button>}
    </footer>
  </Dialog>, document.body);
}
