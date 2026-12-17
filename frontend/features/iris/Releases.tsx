import { useEffect, useRef, useState } from "react";
import { download, pointer, verifyRelease, type Release } from "./model.js";

interface Catalog { items: Release[]; active: string; revision: number }

// Keep file handles as structured-cloned blobs. A single transaction also commits the recommendation.
function catalog(account: string, next?: Catalog): Promise<Catalog> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("horizon-iris-v1", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("catalog");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("catalog", next ? "readwrite" : "readonly");
      const store = tx.objectStore("catalog");
      const request = store.get(account);
      let result: Catalog;
      tx.onabort = () => reject(tx.error ?? Error("更新包列表已变化，请刷新页面。"));
      tx.oncomplete = () => resolve(result);
      request.onsuccess = () => {
        result = request.result ?? { items: [], active: "", revision: 0 };
        if (!next) return;
        if (next.revision !== result.revision) return tx.abort();
        result = { ...next, revision: next.revision + 1 };
        store.put(result, account);
      };
      db.close();
    };
  });
}

export function Releases({ account }: { account: string }) {
  const [data, setData] = useState<Catalog>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    catalog(account).then(setData, () => setMessage("无法读取更新包，请确认浏览器允许本地存储。"));
  }, [account]);
  async function save(next: Catalog) {
    setBusy(true);
    try {
      setData(await catalog(account, next));
      setMessage("更新包列表已保存到本机。");
    } catch (e) {
      setMessage(e instanceof DOMException ? "写入失败，请检查浏览器存储空间和文件访问权限。" : String(e));
    } finally { setBusy(false); }
  }
  async function add(files: File[]) {
    if (!data) return;
    const manifest = files.find(f => f.name.toLowerCase() === "version.json");
    const zip = files.find(f => /\.zip$/i.test(f.name));
    if (!manifest || !zip || files.length !== 2) return setMessage("请同时选择 Version.json 和对应的 ZIP 文件。");
    setBusy(true);
    setMessage("正在核对文件名、大小和 SHA-256…");
    try {
      const item = await verifyRelease(manifest, zip);
      if (data.items.some(r => r.latestVersion === item.latestVersion)) throw Error("该版本已存在，不能覆盖。");
      await save({ ...data, items: [item, ...data.items] });
    } catch (e) {
      setMessage(e instanceof Error && e.message.includes("。") ? e.message : "校验失败，请检查清单格式和更新包。");
    } finally { setBusy(false); }
  }
  return <fieldset disabled={busy || !data}>
    <div className="ir-row"><h2>更新包管理</h2>
      <button className="platform-button" onClick={() => download("latest.json", pointer(data?.items.find(r => r.latestVersion === data.active)))}>导出 latest.json</button>
      <input type="file" ref={input} hidden multiple accept=".json,.zip" onChange={e => {
        void add(Array.from(e.target.files ?? [])); e.target.value = "";
      }} />
      <button className="platform-primary" onClick={() => input.current?.click()}>导入更新包</button>
    </div>
    <p>同时选择 Version.json 和全量 ZIP（最大 512 MiB）。校验通过后立即保存到本地。未推荐版本时，导出的清单将暂停更新。</p>
    <p role="status">{message}</p>
    {data && !data.items.length && <div className="ir-empty">暂无更新包</div>}
    {data?.items.map(r => {
      const selected = data.active === r.latestVersion;
      return <article key={r.latestVersion}>
        <div className="ir-row"><strong>v{r.latestVersion}</strong>{selected && <b>当前推荐</b>}
          <span>{r.mandatory ? "强制更新" : "可选更新"} · {(r.zip.size / 1048576).toFixed(2)} MB</span>
          <button className="platform-button" onClick={() => void save({ ...data, active: selected ? "" : r.latestVersion })}>{selected ? "暂停推荐" : "设为推荐"}</button>
          <button className="platform-button" disabled={selected} onClick={() => {
            if (confirm("从本机删除版本 " + r.latestVersion + " 及其文件？")) void save({ ...data, items: data.items.filter(i => i !== r) });
          }}>删除</button></div>
        <p>{r.releaseNotes?.join(" · ")}</p>
        <details><summary>文件与校验信息</summary><p>SHA-256　{r.sha256}</p>
          <button className="platform-button" onClick={() => download("Version.json", r.manifest)}>Version.json</button>{" "}
          <button className="platform-button" onClick={() => download(r.assetName, r.zip)}>{r.assetName}</button>
        </details>
      </article>;
    })}
  </fieldset>;
}
