import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "../../shared/Dialog.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { AssetIcon } from "./AssetIcon.js";
import "./asset-clients.css";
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

function AccountLabel({ account, realname }: { account: string; realname?: string }) {
  const name = realname || account;
  return <>
    <span className="asset-clients-avatar" aria-hidden="true">{Array.from(name)[0]?.toUpperCase()}</span>
    <span className="asset-clients-option-text">
      <strong title={name}>{name}</strong>
      <span title={account}>{realname ? account : "禅道账号"}</span>
    </span>
  </>;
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
    if (!settings || saving || loading || directoryLoading) return;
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
  const locked = loading || saving;
  const modified = settings && (selected.size !== settings.accounts.length
    || settings.accounts.some(account => !selected.has(normalizeAccount(account))));

  return createPortal(<Dialog id="device-asset-clients" titleId="device-asset-clients-title"
    descriptionId="device-asset-clients-description" className="asset-modal asset-clients-dialog"
    backdropClassName="asset-backdrop" initialFocus={searchRef} onClose={() => { if (!saving) onClose(); }}>
    <form className="asset-form" onSubmit={event => void submit(event)}>
      <header className="asset-modal-head asset-clients-head">
        <span className="asset-clients-emblem"><AssetIcon name="shield" /></span>
        <div>
          <h2 id="device-asset-clients-title">接口白名单</h2>
          <p id="device-asset-clients-description">仅授权的禅道账号可以调用设备资产接口，保存后立即生效。</p>
        </div>
        <button type="button" className="asset-icon-btn" aria-label="关闭" disabled={saving} onClick={onClose}>
          <AssetIcon name="close" />
        </button>
      </header>
      <div className="asset-modal-body asset-clients-body" aria-busy={loading}>
        {!settings && !loading
          ? <div className="asset-clients-state" role="alert">
            <p>{error || "接口白名单读取失败"}</p>
            <button type="button" className="btn" onClick={reload}>重试</button>
          </div>
          : <>
            {(error || directoryError) && <div className="asset-clients-error" role="alert">
              <span>{error || directoryError}</span>
              <button type="button" className="btn" onClick={reload} disabled={locked}>重新加载</button>
            </div>}
            <div className="asset-clients-layout">
              <section className="asset-clients-pick" aria-labelledby="asset-clients-pick-title">
                <div className="asset-clients-section-head">
                  <h3 id="asset-clients-pick-title">禅道用户</h3>
                  {!directoryLoading && !directoryError && <span className="asset-clients-count" role="status">
                    {search.trim() ? `找到 ${filtered.length} 人` : `${directory.length} 人`}
                  </span>}
                </div>
                <label className="asset-clients-search">
                  <AssetIcon name="search" />
                  <input ref={searchRef} type="search" value={search} disabled={Boolean(directoryError)}
                    placeholder="搜索中文名或禅道账号" aria-label="搜索中文名或禅道账号" maxLength={100}
                    onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }}
                    onChange={event => setSearch(event.target.value)} />
                </label>
                {directoryLoading || loading
                  ? <div className="asset-clients-list" role="status" aria-label="正在读取禅道用户"><SkeletonRows /></div>
                  : directoryError
                    ? <p className="asset-clients-empty">暂时无法读取用户。已有账号仍可保留或移除。</p>
                    : filtered.length > 0
                      ? <div className="asset-clients-list" role="group" aria-label="禅道用户列表">
                        {filtered.map(user => {
                          const checked = selected.has(user.account);
                          return <label className={`asset-clients-option${checked ? " is-selected" : ""}`} key={user.account}>
                            <AccountLabel account={user.account} realname={user.realname} />
                            <input type="checkbox" disabled={locked} checked={checked} onChange={() => toggle(user.account)} />
                          </label>;
                        })}
                      </div>
                      : <div className="asset-clients-empty">
                        <AssetIcon name="search" />
                        <span>{search.trim() ? "没有匹配的禅道用户" : "禅道用户列表为空"}</span>
                        {search.trim() && <button type="button" onClick={() => { setSearch(""); searchRef.current?.focus(); }}>清空搜索</button>}
                      </div>}
              </section>
              <section className="asset-clients-chosen" aria-labelledby="asset-clients-chosen-title">
                <div className="asset-clients-section-head">
                  <h3 id="asset-clients-chosen-title">已选白名单</h3>
                  <span className="asset-clients-count" role="status">{loading ? "读取中…" : `${selectedAccounts.length} 个账号`}</span>
                </div>
                {loading
                  ? <div className="asset-clients-selected" role="status" aria-label="正在读取接口白名单"><SkeletonRows count={2} /></div>
                  : selectedAccounts.length === 0
                    ? <div className="asset-clients-empty">
                      <span className="asset-clients-empty-icon"><AssetIcon name="shield" /></span>
                      <strong>尚未选择账号</strong>
                      <span>保存空名单后，所有客户端请求都会被拒绝。</span>
                    </div>
                    : <ul className="asset-clients-selected">
                      {selectedAccounts.map(account => <li key={account} className="asset-clients-selected-item">
                        <AccountLabel account={account} realname={names.get(account)} />
                        <button type="button" className="asset-clients-remove" aria-label={`移除 ${names.get(account) ?? account}`}
                          title={`移除 ${account}`} disabled={locked} onClick={() => toggle(account)}><AssetIcon name="close" /></button>
                      </li>)}
                    </ul>}
              </section>
            </div>
          </>}
      </div>
      <footer className="asset-modal-foot asset-clients-foot">
        <span className="asset-clients-foot-note" role="status">
          {modified ? <span>有未保存的修改</span> : savedAt
            ? `上次保存 ${savedAt}${settings?.updatedBy ? ` · ${settings.updatedBy}` : ""}`
            : "账号不区分大小写"}
        </span>
        <button type="button" className="btn" disabled={saving} onClick={onClose}>关闭</button>
        <button type="submit" className="btn primary" disabled={locked || directoryLoading || !settings}
          aria-busy={saving || undefined}>{saving ? "保存中…" : "保存白名单"}</button>
      </footer>
    </form>
  </Dialog>, document.body);
}
