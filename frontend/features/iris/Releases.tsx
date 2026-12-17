import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ReleaseRow } from "../../../src/deskflow-update/catalog.js";
import { requestJson } from "../../shared/api.js";
import { Dialog } from "../../shared/Dialog.js";

const endpoint = "/api/v1/iris/releases";
interface Catalog { items: ReleaseRow[]; writable: boolean; preview?: boolean }

export function Releases() {
  const [data, setData] = useState<Catalog>();
  const [selected, select] = useState<ReleaseRow>();
  const [message, report] = useState("");
  const [refresh, reload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setData(undefined);
    report("");
    requestJson<Catalog>(endpoint, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setData(result);
    }, error => {
      if (!controller.signal.aborted) report(error.message);
    });
    return () => controller.abort();
  }, [refresh]);
  return <>
    <div className="ir-row">
      <h2>更新包管理</h2>
      <button className="platform-button" onClick={() => reload(refresh + 1)}>刷新</button>
    </div>
    {data?.preview && <p>本地调试使用 83 共享目录的副本，修改仅写入副本。</p>}
    <p role="status">{message || (!data ? "正在读取版本…" : "")}</p>
    {data && !data.items.length && <div className="ir-empty">暂无版本，请确认已挂载 83 更新目录。</div>}
    {data?.items.map(item => <button key={item.version} className="ir-version" onClick={() => select(item)}>
      <strong>v{item.version}</strong>
      {item.recommended && <b>当前推荐</b>}
      <span>{item.mandatory ? "强制更新" : "可选更新"}</span>
      <span>{item.files.length} 个文件</span>
      <span>{item.releaseNotes[0]}</span>
      <strong>{data.writable ? "编辑" : "查看"} ›</strong>
    </button>)}
    {selected && data && <Editor item={selected} writable={data.writable} close={() => select(undefined)} saved={next => {
      setData({ ...data, items: data.items.map(item => item.version === next.version ? next : item) });
      report("已保存 v" + next.version + " 的更新信息。");
      select(undefined);
    }} />}
  </>;
}

function Editor({ item, writable, close, saved }: {
  item: ReleaseRow; writable: boolean; close: () => void; saved: (row: ReleaseRow) => void;
}) {
  const [notes, setNotes] = useState(item.releaseNotes.join("\n"));
  const [mandatory, setMandatory] = useState(item.mandatory);
  const [removed, setRemoved] = useState<string[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const dirty = Boolean(removed.length || files.length || mandatory !== item.mandatory || notes !== item.releaseNotes.join("\n"));
  function cancel() {
    if (!busy && (!dirty || confirm("放弃本次更新包修改？"))) close();
  }
  async function save() {
    if (removed.length && !confirm("保存后将删除 " + removed.join("、") + "，确认继续？")) return;
    const form = new FormData();
    form.set("version", item.version);
    form.set("revision", item.revision);
    form.set("notes", notes);
    form.set("mandatory", String(mandatory));
    for (const name of removed) form.append("remove", name);
    for (const file of files) form.append("file", file);
    setBusy(true);
    setError("");
    try {
      saved(await requestJson<ReleaseRow>(endpoint, { method: "POST", body: form }, 300000));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存失败，请刷新后重试。");
      setBusy(false);
    }
  }
  return createPortal(<Dialog id="iris-release" titleId="iris-release-title" className="iris-config ir-card ir-editor"
    backdropClassName="ir-backdrop" onClose={cancel}>
    <h2 id="iris-release-title">更新包 v{item.version}</h2>
    <fieldset disabled={busy || !writable}>
      <label>更新说明（每行一条）<textarea rows={5} value={notes} onChange={event => setNotes(event.target.value)} /></label>
      <label className="ir-check"><input type="checkbox" checked={mandatory} onChange={event => setMandatory(event.target.checked)} />强制更新</label>
      <article>
        <div className="ir-row"><h2>附件</h2>
          <input type="file" hidden multiple ref={input} accept=".zip,.7z,.exe,.msi,.txt,.png,.jpg,.jpeg,.webp" onChange={event => {
            const next = [...files, ...Array.from(event.target.files ?? [])];
            event.target.value = "";
            if (next.reduce((sum, file) => sum + file.size, 0) > 200 * 1024 * 1024) return setError("每次上传合计最多 200 MiB。");
            setError("");
            setFiles(next);
          }} />
          {writable && <button className="platform-button" onClick={() => input.current?.click()}>上传附件</button>}
        </div>
        {item.files.map(file => <div key={file.name} className="ir-row ir-file">
          <span>{file.name} · {(file.size / 1048576).toFixed(2)} MiB</span>
          {item.packageName === file.name ? <b>主更新包</b> : writable && <button className="platform-button"
            onClick={() => setRemoved(removed.includes(file.name) ? removed.filter(name => name !== file.name) : [...removed, file.name])}>
            {removed.includes(file.name) ? "撤销删除" : "删除"}</button>}
        </div>)}
        {files.map((file, index) => <div key={index} className="ir-row ir-file">
          <span>{file.name} · 待上传</span>
          <button className="platform-button" onClick={() => setFiles(files.filter((_, i) => i !== index))}>移除</button>
        </div>)}
      </article>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <div className="ir-row ir-actions">
      <button className="platform-button" disabled={busy} onClick={cancel}>{writable ? "取消" : "关闭"}</button>
      {writable && <button className="platform-primary" disabled={busy || !dirty || !notes.trim()} onClick={() => void save()}>
        {busy ? "正在保存…" : "保存修改"}</button>}
    </div>
  </Dialog>, document.body);
}
