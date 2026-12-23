import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "../../shared/Dialog.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { Icon } from "../../shared/Icon.js";
import { formatSavedAt } from "./assets-model.js";
import {
  loadDeviceAssetClients, loadZentaoUserChoices, saveDeviceAssetClients,
  type DeviceAssetClientSettings, type ZentaoUserChoice,
} from "./phone-loan-api.js";

function normalizeAccount(account: string): string {
  return account.trim().toLowerCase();
}

function normalizeDirectory(users: readonly ZentaoUserChoice[]): ZentaoUserChoice[] {
  const result = new Map<string, ZentaoUserChoice>();
  for (const user of users) {
    const account = normalizeAccount(user.account);
    const realname = user.realname.trim();
    if (account && !result.has(account)) result.set(account, { account, realname });
  }
  return [...result.values()].sort((left, right) => left.account.localeCompare(right.account));
}

function SkeletonRows({ count = 5 }: { count?: number }) {
  return <>{Array.from({ length: count }, (_, index) => <div className="asset-clients-skeleton-row" aria-hidden="true" key={index}>
    <span className="asset-clients-skeleton-box" />
    <span className="asset-clients-skeleton-copy">
      <span className="asset-clients-skeleton-line" /><span className="asset-clients-skeleton-line short" />
    </span>
  </div>)}</>;
}

function ClientsSkeleton() {
  return <div className="asset-clients-skeleton" role="status" aria-label="正在读取接口白名单">
    <div className="asset-clients-summary">
      <div className="asset-clients-count"><strong>—</strong><span>个账号已选</span></div>
      <div className="asset-clients-meta"><span>正在读取接口白名单…</span><span>请稍候</span></div>
    </div>
    <div className="asset-clients-layout">
      <section className="asset-clients-pick" aria-hidden="true">
        <div className="asset-clients-section-head"><div><h3>禅道用户</h3><p>勾选后按禅道账号授权</p></div></div>
        <div className="asset-clients-search asset-clients-search-placeholder" />
        <div className="asset-clients-list"><SkeletonRows /></div>
      </section>
      <section className="asset-clients-chosen" aria-hidden="true">
        <div className="asset-clients-section-head"><div><h3>已选白名单</h3><p>正在读取…</p></div></div>
        <div className="asset-clients-selected"><SkeletonRows count={2} /></div>
      </section>
    </div>
  </div>;
}

/** 资产管理页面里的接口白名单：从禅道用户列表勾选，按账号授权、中文名展示。 */
export function DeviceAssetClientsDialog({ onClose }: { onClose: () => void }) {
  const { notify } = useFeedback();
  const [settings, setSettings] = useState<DeviceAssetClientSettings>();
  const [directory, setDirectory] = useState<ZentaoUserChoice[]>([]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [directoryLoading, setDirectoryLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [directoryError, setDirectoryError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const abort = new AbortController();
    let active = true;
    setLoading(true);
    setError("");
    loadDeviceAssetClients(abort.signal).then(result => {
      if (!active) return;
      setSettings(result);
      setSelected(new Set(result.accounts.map(normalizeAccount)));
    }).catch(cause => {
      if (!active || abort.signal.aborted) return;
      setError(cause instanceof Error ? cause.message : "无法读取接口白名单");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; abort.abort(); };
  }, [reloadKey]);

  useEffect(() => {
    const abort = new AbortController();
    let active = true;
    setDirectoryLoading(true);
    setDirectoryError("");
    loadZentaoUserChoices(abort.signal).then(users => {
      if (!active) return;
      setDirectory(normalizeDirectory(users));
    }).catch(cause => {
      if (!active || abort.signal.aborted) return;
      setDirectoryError(cause instanceof Error ? cause.message : "无法读取禅道用户列表");
    }).finally(() => { if (active) setDirectoryLoading(false); });
    return () => { active = false; abort.abort(); };
  }, [reloadKey]);

  const names = useMemo(() => {
    const result = new Map<string, string>();
    for (const [account, name] of Object.entries(settings?.realnames ?? {})) {
      if (name.trim()) result.set(normalizeAccount(account), name.trim());
    }
    for (const user of directory) if (user.realname) result.set(user.account, user.realname);
    return result;
  }, [directory, settings?.realnames]);

  const selectedAccounts = useMemo(() => [...selected].sort((left, right) => {
    const leftName = names.get(left) ?? left;
    const rightName = names.get(right) ?? right;
    return leftName.localeCompare(rightName, "zh-CN") || left.localeCompare(right);
  }), [names, selected]);

  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("zh-CN");
    if (!query) return directory;
    return directory.filter(user => user.realname.toLocaleLowerCase("zh-CN").includes(query)
      || user.account.includes(query));
  }, [directory, search]);

  function toggle(account: string) {
    setSelected(current => {
      const next = new Set(current);
      if (next.has(account)) next.delete(account); else next.add(account);
      return next;
    });
  }

  function reload() {
    setSearch("");
    setReloadKey(key => key + 1);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings || saving) return;
    setSaving(true);
    setError("");
    const accounts = selectedAccounts;
    const realnames: Record<string, string> = {};
    for (const account of accounts) {
      const realname = names.get(account);
      if (realname) realnames[account] = realname;
    }
    try {
      const next = await saveDeviceAssetClients(accounts, realnames, settings.revision);
      setSettings(next);
      setSelected(new Set(next.accounts));
      notify("接口白名单已保存，立即生效");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存接口白名单失败，请重试");
    } finally {
      setSaving(false);
    }
  }

  const savedAt = formatSavedAt(settings?.updatedAt);
  const empty = selectedAccounts.length === 0;

  return createPortal(<Dialog id="device-asset-clients" titleId="device-asset-clients-title"
    descriptionId="device-asset-clients-description" className="asset-modal asset-clients-dialog"
    backdropClassName="asset-backdrop" initialFocus={searchRef} onClose={() => { if (!saving) onClose(); }}>
    <form className="asset-form" onSubmit={event => void submit(event)}>
      <header className="asset-modal-head asset-clients-head">
        <div>
          <h2 id="device-asset-clients-title">接口白名单</h2>
          <p id="device-asset-clients-description">只有名单内的账号可以调用设备资产接口。授权按禅道账号匹配，中文名仅用于展示。</p>
        </div>
        <button type="button" className="asset-icon-btn" aria-label="关闭" disabled={saving} onClick={onClose}><Icon name="close" /></button>
      </header>
      <div className="asset-modal-body asset-clients-body">
        {loading && !settings
          ? <ClientsSkeleton />
          : !settings
            ? <div className="asset-clients-state" role="alert">
              <p className="assets-status">{error || "接口白名单读取失败"}</p>
              <button type="button" className="btn" onClick={reload}>重试</button>
            </div>
            : <>
              <div className="asset-clients-summary">
                <div className="asset-clients-count"><strong>{selected.size}</strong><span>个账号已选</span></div>
                <div className="asset-clients-meta">
                  <span>{savedAt ? `上次保存 ${savedAt}${settings.updatedBy ? ` · ${settings.updatedBy}` : ""}` : "尚未保存过白名单"}</span>
                  <span>保存后立即生效，无需重启</span>
                </div>
              </div>
              {(error || directoryError) && <div className="asset-clients-error" role="alert">
                <p className="assets-status">{error || directoryError}</p>
                <button type="button" className="btn" onClick={reload}>重新加载</button>
              </div>}
              <div className="asset-clients-layout">
                <section className="asset-clients-pick" aria-labelledby="asset-clients-pick-title">
                  <div className="asset-clients-section-head">
                    <div>
                      <h3 id="asset-clients-pick-title">禅道用户</h3>
                      <p>勾选后按禅道账号授权</p>
                    </div>
                  </div>
                  <label className="asset-clients-search">
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
                    <input ref={searchRef} type="search" value={search} disabled={directoryLoading || Boolean(directoryError)}
                      placeholder="搜索中文名或禅道账号" aria-label="搜索中文名或禅道账号" maxLength={100}
                      onChange={event => setSearch(event.target.value)} />
                  </label>
                  {directoryLoading
                    ? <div className="asset-clients-list" role="status">
                      <p className="asset-clients-loading">正在读取禅道用户…</p>
                      <SkeletonRows />
                    </div>
                    : directoryError
                      ? <p className="asset-clients-empty">禅道用户列表暂时不可用，已有名单仍可移除或保留。</p>
                      : filtered.length > 0
                        ? <div className="asset-clients-list" role="group" aria-label="禅道用户列表">
                          {filtered.map(user => {
                            const checked = selected.has(user.account);
                            return <label className={`asset-clients-option${checked ? " is-selected" : ""}`} key={user.account}>
                              <input type="checkbox" checked={checked} onChange={() => toggle(user.account)} />
                              <span className="asset-clients-option-text">
                                <strong>{user.realname || user.account}</strong>
                                <span>{user.realname ? user.account : "禅道账号"}</span>
                              </span>
                            </label>;
                          })}
                        </div>
                        : <p className="asset-clients-empty">{search.trim() ? "没有匹配的禅道用户" : "禅道用户列表为空"}</p>}
                </section>
                <section className="asset-clients-chosen" aria-labelledby="asset-clients-chosen-title">
                  <div className="asset-clients-section-head">
                    <div>
                      <h3 id="asset-clients-chosen-title">已选白名单</h3>
                      <p>{selected.size} 个账号</p>
                    </div>
                  </div>
                  {empty
                    ? <p className="asset-clients-empty asset-clients-empty-warning">尚未选择账号。保存空名单后，所有客户端请求都会被拒绝。</p>
                    : <ul className="asset-clients-selected">
                      {selectedAccounts.map(account => <li key={account} className="asset-clients-selected-item">
                        <span className="asset-clients-option-text">
                          <strong>{names.get(account) ?? account}</strong>
                          <span>{names.get(account) ? account : "未匹配禅道用户"}</span>
                        </span>
                        <button type="button" className="asset-clients-remove" aria-label={`移除 ${names.get(account) ?? account}`}
                          onClick={() => toggle(account)}>移除</button>
                      </li>)}
                    </ul>}
                </section>
              </div>
            </>}
      </div>
      <footer className="asset-modal-foot asset-clients-foot">
        <span className="asset-clients-foot-note">按禅道账号匹配 X-Client-Account，不区分大小写</span>
        <button type="button" className="btn" disabled={saving} onClick={onClose}>关闭</button>
        <button type="submit" className="btn primary" disabled={saving || loading || directoryLoading || !settings}
          aria-busy={saving || undefined}>{saving ? "保存中…" : "保存白名单"}</button>
      </footer>
    </form>
  </Dialog>, document.body);
}
