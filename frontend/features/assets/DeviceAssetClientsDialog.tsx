import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "../../shared/Dialog.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { Icon } from "../../shared/Icon.js";
import { formatSavedAt } from "./assets-model.js";
import {
  loadDeviceAssetClients, saveDeviceAssetClients, type DeviceAssetClientSettings,
} from "./phone-loan-api.js";

function parseAccounts(value: string): string[] {
  return value.split(/\r?\n/).map(account => account.trim()).filter(Boolean);
}

/** 资产管理自己维护设备资产接口的客户端账号白名单；保存后下一次请求立即生效。 */
export function DeviceAssetClientsDialog({ onClose }: { onClose: () => void }) {
  const { notify } = useFeedback();
  const [settings, setSettings] = useState<DeviceAssetClientSettings>();
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const abort = new AbortController();
    let active = true;
    setLoading(true);
    setError("");
    loadDeviceAssetClients(abort.signal).then(result => {
      if (!active) return;
      setSettings(result);
      setDraft(result.accounts.join("\n"));
    }).catch(cause => {
      if (!active || abort.signal.aborted) return;
      setError(cause instanceof Error ? cause.message : "无法读取接口白名单");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; abort.abort(); };
  }, [reloadKey]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings || saving) return;
    setSaving(true);
    setError("");
    try {
      const next = await saveDeviceAssetClients(parseAccounts(draft), settings.revision);
      setSettings(next);
      setDraft(next.accounts.join("\n"));
      notify("接口白名单已保存，立即生效");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存接口白名单失败，请重试");
    } finally {
      setSaving(false);
    }
  }

  const savedAt = formatSavedAt(settings?.updatedAt);

  return createPortal(<Dialog id="device-asset-clients" titleId="device-asset-clients-title"
    descriptionId="device-asset-clients-description" className="asset-modal asset-clients-dialog"
    backdropClassName="asset-backdrop" initialFocus={inputRef} onClose={() => { if (!saving) onClose(); }}>
    <form className="asset-form" onSubmit={event => void submit(event)}>
      <header className="asset-modal-head">
        <div>
          <h2 id="device-asset-clients-title">接口白名单</h2>
          <p id="device-asset-clients-description">只有名单内的客户端可以调用设备资产接口。填写调用方请求头 X-Client-Account 的值，不是 Horizon 登录账号。</p>
        </div>
        <button type="button" className="asset-icon-btn" aria-label="关闭" disabled={saving} onClick={onClose}><Icon name="close" /></button>
      </header>
      <div className="asset-modal-body">
        {loading
          ? <p className="asset-hint" role="status">正在读取接口白名单…</p>
          : !settings
            ? <div className="asset-clients-error" role="alert">
              <p className="assets-status">{error || "接口白名单读取失败"}</p>
              <button type="button" className="btn" onClick={() => setReloadKey(key => key + 1)}>重试</button>
            </div>
            : <>
              <div className="asset-field">
                <label htmlFor="device-asset-clients-accounts">X-Client-Account 值（每行一个）</label>
                <textarea id="device-asset-clients-accounts" ref={inputRef} rows={10} maxLength={7000}
                  value={draft} disabled={saving} placeholder={"例如：\nzhangsan"}
                  onChange={event => setDraft(event.target.value)} aria-describedby="device-asset-clients-hint" />
                <p id="device-asset-clients-hint" className="asset-hint">必须与调用方实际发送的 X-Client-Account 完全一致，不区分大小写；每行一个，空行和重复账号会被忽略。保存后立即生效，无需重启；清空名单会拒绝所有客户端。</p>
              </div>
              <div className="asset-clients-meta">
                <span>当前共 {parseAccounts(draft).length} 个账号</span>
                <span>{savedAt ? `上次保存 ${savedAt}${settings.updatedBy ? ` · ${settings.updatedBy}` : ""}` : "尚未保存过白名单"}</span>
              </div>
              {settings.revision === 0 && <p className="asset-hint">当前名单还没有保存过；填写后点击「保存白名单」即可。</p>}
              {error && <div className="asset-clients-error" role="alert">
                <p className="assets-status">{error}</p>
                <button type="button" className="btn" onClick={() => setReloadKey(key => key + 1)}>重新加载</button>
              </div>}
            </>}
      </div>
      <footer className="asset-modal-foot">
        <button type="button" className="btn" disabled={saving} onClick={onClose}>关闭</button>
        <button type="submit" className="btn primary" disabled={saving || loading || !settings}
          aria-busy={saving || undefined}>{saving ? "保存中…" : "保存白名单"}</button>
      </footer>
    </form>
  </Dialog>, document.body);
}
