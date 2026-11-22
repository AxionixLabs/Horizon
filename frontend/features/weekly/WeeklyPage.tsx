import { useEffect, useRef, useState } from "react";
import { WEEKLY_REPORT_GROUPS, WEEKLY_REPORT_POSITIONS, type WeeklyReportPreview } from "../../../src/weekly-report/types.js";
import { requestJson } from "../../shared/api.js";
import { Select } from "../../shared/Select.js";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { connectionPattern, parsePreview, parseProfile, weeklyError } from "./weekly-model.js";
import "../reports/reports.css";

const base = "/api/v1/weekly-reports";
const post = <T,>(path: string, body: unknown, signal?: AbortSignal) => requestJson<T>(base + path, { method: "POST", body: JSON.stringify(body), signal }, 180_000);
function rememberedConnection() {
  const query = new URLSearchParams(location.search).get("connectionId");
  if (query && connectionPattern.test(query)) return query;
  try { const value = localStorage.getItem("relayhub.weekly.connectionId"); return value && connectionPattern.test(value) ? value : ""; } catch { return ""; }
}

export function WeeklyPage({ active }: { active: boolean }) {
  const { confirm, notify } = useFeedback();
  const [connectionId, setConnectionId] = useState(rememberedConnection);
  const [name, setName] = useState(""), [group, setGroup] = useState<string>(WEEKLY_REPORT_GROUPS[0]), [position, setPosition] = useState<string>(WEEKLY_REPORT_POSITIONS[0]);
  const [url, setUrl] = useState("");
  const [dirty, setDirty] = useState(false), [loaded, setLoaded] = useState(!connectionId);
  const [available, setAvailable] = useState<boolean | undefined>(), [repairAvailable, setRepairAvailable] = useState(false);
  const [busy, setBusy] = useState(""), lock = useRef(false);
  const [status, setStatus] = useState(""), [failed, setFailed] = useState(false);
  const [preview, setPreview] = useState<WeeklyReportPreview>(), [applied, setApplied] = useState(false);
  const [repair, setRepair] = useState<{ id: string; image: string; expiresAt: string }>();
  const [repairStatus, setRepairStatus] = useState("");
  const [reload, setReload] = useState(0);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    const controller = new AbortController();
    void requestJson<{ repairAvailable?: boolean }>(base + "/status", { signal: controller.signal }).then(value => { setAvailable(true); setRepairAvailable(value.repairAvailable === true); }).catch(() => { if (!controller.signal.aborted) setAvailable(false); });
    const id = rememberedConnection();
    if (id) {
      setLoaded(false);
      void requestJson(base + "/config?connectionId=" + encodeURIComponent(id), { signal: controller.signal }).then(parseProfile).then(value => {
        setConnectionId(value.id); setName(value.name); setGroup(value.group); setPosition(value.position); setLoaded(true); setFailed(false); setStatus("已载入个人配置，可以生成预览或更新 MCP。");
      }).catch(error => { if (!controller.signal.aborted) { setFailed(true); setStatus(weeklyError(error)); } });
    }
    return () => controller.abort();
  }, [reload]);
  const change = (update: () => void) => { update(); setDirty(true); setPreview(undefined); setApplied(false); };
  const run = async (label: string, operation: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(label); setFailed(false); setStatus(label + "…");
    try { await operation(); } catch (error) { if (alive.current) { setStatus(weeklyError(error)); setFailed(true); } }
    finally { lock.current = false; if (alive.current) setBusy(""); }
  };
  useEffect(() => {
    if (!repair || !active) return;
    let stopped = false, timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const poll = async () => {
      if (Date.parse(repair.expiresAt) <= Date.now()) { setRepair(undefined); setFailed(true); setStatus("二维码已过期，请重新扫码。"); return; }
      try {
        const result = await post<{ status: string; url?: string; profile?: { name?: string } }>("/mcp-repair/poll", { repairId: repair.id, connectionId: connectionId || undefined }, controller.signal);
        if (stopped) return;
        if (result.status === "waiting" || result.status === "scanned") {
          setRepairStatus(result.status === "scanned" ? "已扫码，请在钉钉确认登录。" : "等待钉钉确认登录…"); timer = setTimeout(() => void poll(), 2000); return;
        }
        setRepair(undefined);
        if (result.status === "authenticated" && typeof result.url === "string" && result.url.startsWith("https://")) {
          setUrl(result.url); if (result.profile?.name) setName(current => current || result.profile!.name!);
          setDirty(true); setStatus("MCP 地址已回填，请核对姓名、组别和职位后保存个人配置。");
        } else { setFailed(true); setStatus("二维码已失效或登录失败，请重新扫码。"); }
      } catch (error) { if (!stopped) { setRepair(undefined); setFailed(true); setStatus(weeklyError(error)); } }
    };
    void poll();
    return () => { stopped = true; controller.abort(); clearTimeout(timer); };
  }, [repair, active, connectionId]);
  const disabled = Boolean(busy) || Boolean(repair) || !loaded || available !== true;
  return <section className="report-workspace" aria-labelledby="weekly-title">
    <header className="report-page-heading"><div><p className="platform-eyebrow">个人工作记录</p><h1 id="weekly-title">智能周报</h1><p>从任务表生成本期周报，核对内容后写回钉钉。</p></div><span className="report-tag">预览不会写回</span></header>
    {available === false && <div className="report-message" role="alert">周报服务未配置或暂不可用。<button className="platform-button" onClick={() => setReload(value => value + 1)}>重新连接</button></div>}
    <section className="report-panel"><div className="report-section-heading"><h2>个人连接</h2>{connectionId && <span>已保存个人配置</span>}</div>
      <form onSubmit={event => { event.preventDefault(); if (disabled) return; void run("正在保存配置", async () => {
        const result = parseProfile(await post("/config", { id: connectionId || undefined, name: name.trim(), group, position, url: url.trim() }));
        if (!alive.current) return;
        setConnectionId(result.id); setDirty(false); setUrl(""); setPreview(undefined); setApplied(false); setStatus("个人配置已保存，可以生成预览。");
        try { localStorage.setItem("relayhub.weekly.connectionId", result.id); } catch { /* Storage is optional. Never persist the MCP URL. */ }
      }); }}>
        <div className="weekly-fields"><label className="report-field">姓名<input id="weekly-name" required maxLength={80} autoComplete="name" value={name} disabled={disabled} onChange={event => change(() => setName(event.target.value))} /></label>
          <Select id="weekly-group" label="组别" value={group} options={WEEKLY_REPORT_GROUPS.map(value => ({ value, label: value }))} disabled={disabled} onChange={value => change(() => setGroup(value))} />
          <Select id="weekly-position" label="职位" value={position} options={WEEKLY_REPORT_POSITIONS.map(value => ({ value, label: value }))} disabled={disabled} onChange={value => change(() => setPosition(value))} />
          <label className="report-field weekly-url">个人 MCP URL<input id="weekly-url" type="password" autoComplete="off" required value={url} disabled={disabled} placeholder={connectionId ? "已安全保存；修改配置时重新填写或扫码" : "粘贴个人 MCP 地址，或通过扫码获取"} onChange={event => change(() => setUrl(event.target.value))} /><small>地址加密保存在服务端；此浏览器只记住配置编号。</small></label>
        </div>
        <div className="report-actions"><button className="platform-primary" disabled={disabled || !url.trim()}>{busy === "正在保存配置" ? "保存中…" : "保存个人配置"}</button>
          <button className="platform-button" type="button" disabled={disabled || !repairAvailable} title={!repairAvailable ? "扫码连接尚未配置" : undefined} onClick={() => void run("正在生成二维码", async () => {
            setPreview(undefined); setApplied(false);
            const result = await post<{ repairId: string; qrDataUrl: string; expiresAt: string }>("/mcp-repair/start", { connectionId: connectionId || undefined });
            if (!connectionPattern.test(result.repairId) || !/^data:image\/png;base64,/.test(result.qrDataUrl) || !Number.isFinite(Date.parse(result.expiresAt))) throw new Error("二维码返回不完整，请重试。");
            setRepair({ id: result.repairId, image: result.qrDataUrl, expiresAt: result.expiresAt }); setRepairStatus("请使用钉钉扫码，二维码 5 分钟内有效。"); setStatus("二维码已生成。");
          })}>扫码更新 MCP</button>
          <button className="platform-button" type="button" disabled={disabled || !connectionId || dirty} onClick={() => void run("正在读取任务并生成预览", async () => {
            setPreview(undefined); setApplied(false);
            const result = parsePreview(await post("/preview", { connectionId }), connectionId); if (!alive.current) return;
            setPreview(result); setStatus("预览已生成，请核对内容后再写回。");
          })}>{busy === "正在读取任务并生成预览" ? "生成中…" : "读取并生成预览"}</button></div>
      </form>
      {repair && <div className="weekly-repair"><img src={repair.image} alt="钉钉登录二维码" /><div><h3>扫码连接钉钉</h3><p role="status">{repairStatus}</p><button className="platform-button" onClick={() => { setRepair(undefined); setStatus("已停止等待扫码。"); }}>取消扫码</button></div></div>}
      {!loaded && failed && <div className="report-actions"><button className="platform-button" onClick={() => setReload(value => value + 1)}>重新载入个人配置</button><button className="platform-button" onClick={() => {
        try { localStorage.removeItem("relayhub.weekly.connectionId"); } catch { /* Optional storage. */ }
        const address = new URL(location.href); address.searchParams.delete("connectionId"); history.replaceState(null, "", address);
        setConnectionId(""); setLoaded(true); setFailed(false); setStatus("请重新填写个人连接配置。");
      }}>重新填写个人连接</button></div>}
      <p className={`report-status${failed ? " is-error" : ""}`} role="status">{status || "填写个人配置后，开始生成周报。"}</p>
      {dirty && <p className="report-hint">配置有未保存的修改，保存后可重新生成预览。</p>}
    </section>
    {preview && <section className="report-panel"><div className="report-section-heading"><div><h2>本期周报预览</h2><p>{preview.current.start} 至 {preview.current.end} · {preview.targetTable.name}</p></div><span className="report-tag">{applied ? "已写回" : "待确认"}</span></div>
      <p className="report-hint">{preview.name} · {preview.group} · {preview.position} ／ 本周摘要 {preview.items.filter(item => !item.longTerm).length} 条，长期事项 {preview.items.filter(item => item.longTerm).length} 条</p>
      <div className="report-table-scroll" tabIndex={0} role="region" aria-label="周报预览表"><table><thead><tr><th>本周工作内容</th><th>进度</th><th>下周计划</th><th>计划完成时间</th></tr></thead><tbody>{preview.items.length ? preview.items.map((item, index) => <tr key={index}><td>{item.content}{item.longTerm && <small className="report-tag">长期事项</small>}</td><td>{item.progress || "进行中"}</td><td>{item.nextWeek || "—"}</td><td>{item.planDueDate || "—"}</td></tr>) : <tr><td colSpan={4}>本期没有匹配到任务内容。</td></tr>}</tbody></table></div>
      <div className="report-actions"><button className="platform-primary" disabled={disabled || dirty || applied} onClick={() => void run("正在核对写回", async () => {
        if (!await confirm("写回本期周报", `将 ${preview.name} 在 ${preview.current.start} 至 ${preview.current.end} 的 ${preview.items.length} 条内容写入“${preview.targetTable.name}”。`, "确认写回")) { setStatus("已取消写回，预览仍保留。"); return; }
        setStatus("正在写回本期周报，请稍候…");
        const result = await post<{ runId: string; status: string; preview: unknown }>("/apply", { connectionId, runId: preview.runId });
        if (result.status !== "applied" || result.runId !== preview.runId) throw new Error("未确认最终写回结果，请先到周报表核对，勿重复提交。");
        const updated = parsePreview(result.preview, connectionId);
        setPreview(updated); setApplied(true); setStatus("本期周报已写回。"); notify("本期周报已写回。");
      })}>{applied ? "本期已写回" : busy === "正在核对写回" ? "写回处理中…" : "确认写回本期周报"}</button><p className="report-hint">写回使用这份预览，不会重新调用 AI。</p></div>
    </section>}
    <aside className="report-footnote"><strong>自动写回安排</strong><p>本期最后一个工作日 14:00 检查 MCP，16:30 按法定节假日和调休执行自动写回。长期事项保留原文。</p></aside>
  </section>;
}
