import { useState } from "react";
import type { IrisTicketTemplate } from "../../../src/ai-settings/iris-config.js";
import { requestJson } from "../../shared/api.js";

interface Product { id: number; name: string }

export function TicketTemplates({ items, update }: {
  items: IrisTicketTemplate[];
  update: (items: IrisTicketTemplate[]) => void;
}) {
  const [selected, select] = useState("");
  const [token, setToken] = useState("");
  const [products, setProducts] = useState<Product[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, report] = useState("");
  const current = items.find(t => t.id === selected) ?? items[0];
  function edit(change: Partial<IrisTicketTemplate>) {
    update(items.map(t => t === current ? { ...t, ...change } : t));
  }
  function add(source?: IrisTicketTemplate) {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
    const item = source ? { ...source, id, name: source.name.slice(0, 75) + " 副本", enabled: false }
      : { id, name: "新模板", productID: 0, productName: "", platform: "通用", titlePrefix: "",
        assignedTo: "", pri: 3, enabled: true, prompt: "" };
    update([...items, item]);
    select(id);
  }
  async function load() {
    setBusy(true);
    setProducts([]);
    report("");
    try {
      const data = await requestJson<{ items: Product[] }>("/api/v1/iris/products", {
        headers: { "X-Zentao-Token": token.trim() }, redirect: "error",
      });
      setProducts(data.items);
      report("可选产品 " + data.items.length + " 个");
    } catch { report("读取失败，请检查禅道令牌和服务连接。"); }
    finally { setBusy(false); setToken(""); }
  }
  return <div className="ir-ticket ir-surface">
    <div className="ir-row"><h2>独立提单模板 · {items.length}</h2>
      <button type="button" className="platform-button" disabled={items.length >= 200} onClick={() => add()}>新增模板</button>
    </div>
    <p>Iris 按本地模板名称精确匹配，区分大小写、内部空格和标点。只有当前账号可见且启用的同名模板恰好一条时才会应用。保存后仅影响新提单。</p>
    {current ? <>
      <div className="ir-row">
        <label className="ir-ticket-picker">当前模板<select value={current.id} onChange={e => select(e.target.value)}>
          {items.map(t => <option key={t.id} value={t.id}>{t.enabled ? "" : "已停用 · "}{t.name} · {t.platform} · {t.productName || "未绑定"}</option>)}
        </select></label>
        <button type="button" className="ir-link" disabled={items.length >= 200} onClick={() => add(current)}>复制</button>
        <button type="button" className="ir-link ir-remove" onClick={() => {
          if (confirm("删除「" + current.name + "」？保存配置后客户端将无法再选用。")) update(items.filter(t => t !== current));
        }}>删除</button>
      </div>
      {current.enabled && items.some(t => t !== current && t.enabled && t.name.trim() === current.name.trim()) &&
        <p role="status">存在同名启用模板。若用户可见多个同名模板，将按产品匹配项目提示词。未匹配时仅使用全局指令和提交材料。</p>}
      <p>兼容旧客户端的模板 ID　<code>{current.id}</code></p>
      <div className="ir-grid">
        <label>模板名称<input value={current.name} maxLength={80} onChange={e => edit({ name: e.target.value })} /></label>
        <label className="ir-check"><input type="checkbox" checked={current.enabled} onChange={e => edit({ enabled: e.target.checked })} />允许客户端选用</label>
      </div>
      <article>
        <h2>禅道产品</h2>
        <p>可直接填写产品 ID 和名称，或临时使用禅道令牌读取产品列表。令牌仅用于本次查询。</p>
        <div className="ir-row">
          <input className="ir-ticket-picker" type="password" autoComplete="off" aria-label="临时禅道令牌" placeholder="临时禅道令牌"
            value={token} disabled={busy} onChange={e => setToken(e.target.value)} />
          <button type="button" className="platform-button" disabled={busy || !token.trim()} onClick={() => void load()}>{busy ? "读取中…" : "读取产品"}</button>
          <span role="status">{message}</span>
        </div>
        {!!products.length && <label>选择产品<select value={current.productID} onChange={e => {
          const item = products.find(p => p.id === Number(e.target.value));
          if (item) edit({ productID: item.id, productName: item.name });
        }}><option value="">请选择</option>{products.map(p => <option key={p.id} value={p.id}>{p.name} · #{p.id}</option>)}</select></label>}
        <div className="ir-grid">
          <label>产品 ID<input type="number" min="1" value={current.productID || ""} onChange={e => edit({ productID: Number(e.target.value) })} /></label>
          <label>产品名称<input maxLength={255} value={current.productName} onChange={e => edit({ productName: e.target.value })} /></label>
          <label>适用平台<input maxLength={32} placeholder="Android、iOS、PC 或通用" value={current.platform} onChange={e => edit({ platform: e.target.value })} /></label>
          <label>标题前缀<input maxLength={40} placeholder="例如【设备连接】" value={current.titlePrefix} onChange={e => edit({ titlePrefix: e.target.value })} /></label>
          <label>默认指派人<input maxLength={100} placeholder="禅道账号或唯一姓名" value={current.assignedTo} onChange={e => edit({ assignedTo: e.target.value })} /></label>
          <label>优先级<select value={current.pri} onChange={e => edit({ pri: Number(e.target.value) })}>
            {[1, 2, 3, 4].map(n => <option key={n} value={n}>P{n}</option>)}
          </select></label>
        </div>
        <label>补充提示词 · {current.prompt.length} / 12000<textarea rows={7} maxLength={12000} value={current.prompt}
          placeholder="可填写业务背景、设备行为与分析要求" onChange={e => edit({ prompt: e.target.value })} /></label>
      </article>
    </> : <div className="ir-empty">暂无独立模板，点击「新增模板」开始配置。</div>}
  </div>;
}
