import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { readThemePackage } from "../../../src/deskflow-update/theme-package.js";
import { requestJson } from "../../shared/api.js";
import { Dialog } from "../../shared/Dialog.js";

type Theme = Awaited<ReturnType<typeof readThemePackage>> & { file?: File; sha256?: string };
interface Catalog { items: Theme[]; revision: string; writable: boolean; preview: boolean }
const endpoint = "/api/v1/iris/themes";

export function Themes() {
  const [catalog, setCatalog] = useState<Catalog>();
  const [draft, setDraft] = useState<Theme[]>();
  const [query, search] = useState("");
  const [editor, edit] = useState<Theme>();
  const [message, report] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, reload] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const items = draft ?? catalog?.items ?? [];
  const writable = catalog?.writable;
  useEffect(() => {
    const controller = new AbortController();
    report("正在读取主题…");
    setBusy(true);
    requestJson<Catalog>(endpoint, { signal: controller.signal }, 60000).then(result => {
      if (controller.signal.aborted) return;
      setCatalog(result);
      setDraft(undefined);
      report("");
    }, error => {
      if (!controller.signal.aborted) report(error.message);
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [refresh]);
  useEffect(() => {
    if (!draft) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draft]);

  function update(next: Theme[]) {
    setDraft(next);
    report("");
  }
  async function add(file: File) {
    setBusy(true);
    try {
      const theme = await readThemePackage(file);
      const existing = items.find(item => item.id === theme.id);
      if (existing && !confirm("替换「" + existing.name + "」的主题包？保存配置后生效。")) return;
      const next = { ...theme, file, enabled: existing?.enabled ?? true };
      update([next, ...items.filter(item => item.id !== theme.id)]);
      search("");
    } catch { report("无法读取主题包，请选择有效的 Iris v5 主题包，最大 64 MiB。"); }
    finally { setBusy(false); }
  }
  async function save() {
    if (!draft || !catalog) return;
    const form = new FormData();
    form.set("revision", catalog.revision);
    form.set("items", JSON.stringify(draft.map(({ id, name, description, enabled }) => ({ id, name, description, enabled }))));
    for (const item of catalog.items) if (!draft.some(theme => theme.id === item.id)) form.append("remove", item.id);
    for (const item of draft) if (item.file) form.append("file-" + item.id, item.file);
    if (draft.reduce((sum, item) => sum + (item.file?.size ?? 0), 0) > 200 * 1024 * 1024) {
      report("单次保存的主题包合计最多 200 MiB，请分批导入。");
      return;
    }
    setBusy(true);
    try {
      const saved = await requestJson<Pick<Catalog, "revision" | "items">>(endpoint, { method: "POST", body: form }, 180000);
      setCatalog({ ...catalog, ...saved });
      setDraft(undefined);
      report("主题配置已保存。");
    } catch (error) { report(error instanceof Error ? error.message : "保存失败，请刷新后重试。"); }
    finally { setBusy(false); }
  }
  const visible = items.filter(item => [item.name, item.id, item.version].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <div className="ir-row">
      <h2>主题管理</h2>
      <button className="platform-button" disabled={busy} onClick={() => {
        if (!draft || confirm("放弃未保存的主题修改并刷新？")) reload(refresh + 1);
      }}>刷新</button>
      {writable && <button className="platform-primary" disabled={busy} onClick={() => input.current?.click()}>导入主题包</button>}
      <input hidden ref={input} type="file" accept=".iristheme,.zip" onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void add(file);
      }} />
    </div>
    {catalog?.preview && <p>本地预览使用 83 主题目录副本，修改仅写入副本。</p>}
    <input type="search" placeholder="搜索主题名称、ID 或版本" aria-label="搜索主题" value={query} onChange={event => search(event.target.value)} />
    {!visible.length && catalog && <p>{query ? "没有匹配的主题" : "暂无主题"}</p>}
    {visible.map(item => <article className="ir-row" key={item.id}>
      <strong>{item.name}</strong><span>{item.id} · v{item.version} {item.file && "· 待上传"}</span>
      <label className="ir-check"><input type="checkbox" disabled={busy || !writable} checked={item.enabled}
        onChange={() => update(items.map(theme => theme === item ? { ...item, enabled: !item.enabled } : theme))} />启用</label>
      <button className="platform-button" disabled={busy} onClick={() => edit(item)}>{writable ? "编辑" : "查看"}</button>
      {writable && <button className="platform-button" disabled={busy} onClick={() => {
        if (confirm("保存配置后将删除「" + item.name + "」的主题包，确认删除？")) update(items.filter(theme => theme !== item));
      }}>删除</button>}
    </article>)}
    <footer className="ir-row">
      <span role="status">{message || (draft ? "有未保存的修改" : "共 " + items.length + " 个主题")}</span>
      {writable && <button className="platform-primary" disabled={busy || !draft} onClick={() => void save()}>保存配置</button>}
    </footer>
    {editor && createPortal(<Dialog id="iris-theme" titleId="iris-theme-heading" className="iris-config ir-card ir-editor"
      backdropClassName="ir-backdrop" onClose={() => edit(undefined)}>
      <h2 id="iris-theme-heading">主题详情</h2>
      <p>{editor.id} · v{editor.version} · {(editor.size / 1048576).toFixed(2)} MiB</p>
      <label>显示名称<input readOnly={!writable} maxLength={80} value={editor.name}
        onChange={event => edit({ ...editor, name: event.target.value })} /></label>
      <label>主题说明<textarea rows={4} readOnly={!writable} maxLength={500} value={editor.description}
        onChange={event => edit({ ...editor, description: event.target.value })} /></label>
      {editor.sha256 && <p>SHA-256　{editor.sha256}</p>}
      {writable && <p>名称和说明用于管理目录。更新版本或资源时，请导入相同 ID 的新主题包。</p>}
      <div className="ir-row ir-actions">
        <button className="platform-button" onClick={() => edit(undefined)}>关闭</button>
        {writable && <button className="platform-primary" disabled={!editor.name.trim()} onClick={() => {
          update(items.map(item => item.id === editor.id ? editor : item));
          edit(undefined);
        }}>应用修改</button>}
      </div>
    </Dialog>, document.body)}
  </>;
}
