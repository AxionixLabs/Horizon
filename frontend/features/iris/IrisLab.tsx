import { UsageOverview } from "./UsageOverview.js";
import { Icon } from "../../shared/Icon.js";
import { useEffect, useRef, useState } from "react";
import type { IrisConfig } from "../../../src/ai-settings/iris-config.js";
import type { DeliveryProject } from "../../../src/release-testing/types.js";
import type { HistoryPage } from "../../../src/zentao-bugs-events/iris-history.js";
import { requestJson } from "../../shared/api.js";


interface Analysis {
  title: string; steps: string[]; actual: string; expected: string; cause: string;
  warnings: string[]; priority: number; assigned: boolean; template?: boolean;
}
interface Preview {
  instructions: string; input: string; model: string; protocol: string;
  images: number; template: boolean; omitted: boolean; elapsed?: number; analysis?: Analysis; error?: string;
}
interface Result { original?: Analysis; results: Preview[] }
type Draft = IrisConfig & { apiKey?: string | null };
const endpoint = "/api/v1/iris/ai-lab";
const seconds = (ms: number | null) => ms === null ? "—" : (ms / 1000).toFixed(1) + " 秒";
const modeName = (mode: string) => mode === "ai_one_click" ? "一键提单" : "人工分析";
const failureLabels: Record<string, string> = {
  ai_timeout: "模型超时", ai_busy: "模型繁忙", ai_rate_limited: "模型限流", ai_quota_exceeded: "模型额度不足",
  ai_authentication_failed: "密钥验证失败", ai_billing_unavailable: "模型计费不可用", ai_disabled: "模型未启用",
  ai_invalid_input: "模型输入无效", ai_output_json_invalid: "模型返回格式错误", ai_output_schema_invalid: "分析字段不符合要求",
  ai_upstream_failed: "模型请求失败", ai_provider_response_invalid: "模型响应无效", ai_analysis_failed: "分析失败",
  ai_provider_response_incomplete: "模型响应不完整", ai_provider_refused: "模型拒绝分析", ai_access_denied: "模型无访问权限",
  zentao_bug_creation_failed: "禅道建单失败", invalid_submission_field: "提单字段无效",
  dingtalk_notification_failed: "钉钉通知失败", notification_identity_unavailable: "无法识别通知对象",
  QUEUE_TIMEOUT: "排队超时", EXECUTION_TIMEOUT: "执行超时", WORKER_LOST: "任务中断", CANCELLED: "已取消",
  CREATION_OUTCOME_UNKNOWN: "建单结果待核实", outcome_unknown: "执行结果待核实", unknown: "原因未记录",
};

export async function testConnection(revision: number, draft: Draft) {
  const data = await requestJson<{ model: string; elapsed: number }>(endpoint,
    { method: "POST", body: JSON.stringify({ action: "test", revision, draft }) }, 310000);
  return "连接成功 · " + data.model + " · " + seconds(data.elapsed);
}

function encode(file: File) {
  return new Promise<{ mediaType: string; contentBase64: string }>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ mediaType: file.type, contentBase64: String(reader.result).split(",")[1]! });
    reader.onerror = () => reject(Error("无法读取图片"));
    reader.readAsDataURL(file);
  });
}

function AnalysisCard({ data }: { data: Analysis }) {
  return <div className="ir-analysis">
    <strong>{data.title}</strong>
    <p>P{data.priority} · {data.assigned ? "有指派人" : "未指派"}</p>
    <dl>{[["操作步骤", data.steps.map((s, i) => (i + 1) + ". " + s).join("\n")], ["实际结果", data.actual],
      ["预期结果", data.expected], ["疑似原因", data.cause], ["注意事项", data.warnings.join("\n")]]
      .map(([name, text]) => text && <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>
  </div>;
}

export function IrisLab({ id, clear, projects, draft, revision, dirty }: {
  id: string; clear: () => void; projects?: readonly DeliveryProject[]; draft: Draft; revision: number; dirty: boolean;
}) {
  const [mode, setMode] = useState("ai_one_click");
  const [templateId, setTemplateId] = useState("");
  const [project, setProject] = useState("");
  const [prompt, setPrompt] = useState("");
  const [log, setLog] = useState<File>();
  const [images, setImages] = useState<File[]>([]);
  const [uploadVersion, resetUploads] = useState(0);
  const output = useRef<HTMLElement>(null);
  const [result, setResult] = useState<Result>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    setBusy("preview");
    requestJson<Result>(endpoint, { method: "POST", signal: controller.signal,
      body: JSON.stringify({ id, action: "preview", revision }) }, 30000)
      .then(data => { if (!controller.signal.aborted) setResult(data); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(""); });
    return () => controller.abort();
  }, [id, revision]);
  useEffect(() => {
    if (result && !id) output.current?.scrollIntoView({ block: "start" });
  }, [result, id]);
  async function run(action: string) {
    if (busy) return;
    setBusy(action); setError(""); setResult(undefined);
    try {
      if (log && log.size > 2_000_000) throw Error("日志不能超过 2 MB。");
      if (images.length > 4 || images.reduce((sum, file) => sum + file.size, 0) > 6 * 1024 * 1024)
        throw Error("最多 4 张截图，合计不超过 6 MiB。");
      const sample = id ? { id } : { mode, ...(templateId ? { templateId } : { project }), prompt, log: await log?.text(), images: await Promise.all(images.map(encode)) };
      setResult(await requestJson<Result>(endpoint, { method: "POST",
        body: JSON.stringify({ ...sample, action, revision, draft }) }, 620000));
    } catch (e) { setError(e instanceof Error ? e.message : "调试失败"); }
    finally { setBusy(""); }
  }
  return <>
    <div className="ir-row"><h2><Icon name="black-hole" />{id ? "历史提单重新分析" : "在线调试"}</h2><b>仅模拟</b></div>
    <p>预览不调用模型。模拟分析使用{dirty ? "当前草稿" : "已保存配置"}，会消耗模型用量。不会建单、通知或修改原记录。</p>
    <fieldset disabled={Boolean(busy)} onChange={() => { setResult(undefined); setError(""); }}>
      {id ? <div className="ir-row"><span>{id} · 使用原始材料与当前规则</span>
        <button className="platform-button" onClick={clear}>改用新材料</button></div> : <>
        <div className="ir-grid">
          <label>分析方式<select value={mode} onChange={e => setMode(e.target.value)}>
            <option value="ai_one_click">AI 一键提单</option><option value="manual_review">人工分析</option>
          </select></label>
          <label>独立模板<select value={templateId} onChange={e => setTemplateId(e.target.value)}>
            <option value="">不使用独立模板</option>
            {draft.ticketTemplates?.map(t => <option key={t.id} value={t.id}>{t.name} · {t.platform} · {t.productName}</option>)}
          </select></label>
          {!templateId && <label>项目<select value={project} onChange={e => setProject(e.target.value)}>
            <option value="">仅使用系统提示词</option>
            {projects?.filter(item => item.status === "active").map(item =>
              <option key={item.id} value={item.name}>{item.name}{draft.ai_project_prompt_templates[item.id]?.length ? " · 有模板" : ""}</option>)}
          </select></label>}
        </div>
        <label>缺陷描述<textarea value={prompt} rows={4} maxLength={16000} placeholder="说明复现操作、实际结果及截图用途…"
          onChange={e => setPrompt(e.target.value)} /></label>
        <div className="ir-grid ir-files" key={uploadVersion}>
          <label><Icon name="devices" /><strong>{images.length ? images.map(file => file.name).join("、") : "选择或拖入参考截图"}</strong>
            <span>PNG / JPEG · 最多 4 张，共 6 MiB</span>
            <input type="file" aria-label="参考截图" accept="image/png,image/jpeg" multiple
              onChange={e => setImages(Array.from(e.target.files ?? []))} /></label>
          <label><Icon name="report" /><strong>{log?.name ?? "选择或拖入日志"}</strong>
            <span>UTF-8 文本 · 最大 2 MB</span>
            <input type="file" aria-label="日志" accept=".txt,.log,text/plain" onChange={e => setLog(e.target.files?.[0])} /></label>
        </div>
      </>}
      {(log || images.length > 0) && <button className="ir-link" onClick={() => {
        resetUploads(version => version + 1);
        setImages([]); setLog(undefined); setResult(undefined); setError("");
      }}>清空附件</button>}
      <p>预览会隐藏常见敏感字段。分析时会发送原图，请先遮盖截图中的隐私信息。</p>
      <div className="ir-row ir-run">
        <button className="platform-button" onClick={() => void run("preview")}><Icon name="eye" />预览组合提示词</button>
        <button className="platform-button" disabled={!dirty} onClick={() => void run("compare")}>对比已保存与草稿 · 2 次调用</button>
        <button className="platform-primary" onClick={() => void run("run")}><Icon name="supernova" />{id ? "重新分析" : "模拟分析"}</button>
      </div>
      {!dirty && <p>修改服务配置或提示词后，可在保存前对比两次分析结果。</p>}
    </fieldset>
    <div role={error ? "alert" : "status"}>{busy ? "正在处理，请稍候…" : error}</div>
    {result && <article ref={output}>
      <h2>{result.results[0]?.elapsed === undefined ? "提示词预览" : "上次调试结果"}</h2>
      {result.original && <details open={result.results.length === 1}><summary>原提单分析</summary><AnalysisCard data={result.original} /></details>}
      <div className={result.results.length > 1 ? "ir-grid" : ""}>{result.results.map((item, index) =>
        <div className="ir-preview" key={index}>
          <div className="ir-row"><strong>{result.results.length === 2 ? index ? "修改后 · 草稿" : "修改前 · 已保存" : "本次请求"}</strong>
            <b>{item.template ? "已使用项目模板" : item.omitted ? "超长，已省略模板" : "仅系统提示词"}</b></div>
          <p>{item.model} · {item.protocol} · {item.images} 张截图 {item.elapsed !== undefined && " · " + seconds(item.elapsed)}</p>
          {item.error && <p role="alert">{item.error}</p>}
          {item.analysis && <AnalysisCard data={item.analysis} />}
          <details open={!item.analysis}><summary>组合提示词（已脱敏）</summary>
            <h3>系统指令</h3><pre>{item.instructions}</pre><h3>用户输入与日志</h3><pre>{item.input}</pre>
          </details>
        </div>)}</div>
    </article>}
  </>;
}

export function IrisHistory({ open, statistics, active }: { open: (id: string) => void; statistics: boolean; active: boolean }) {
  const initial = { q: "", mode: "", status: "", days: "30", page: "1",
    from: "", to: "", groupId: "", creationMode: "", submitter: "", project: "" };
  const [filter, change] = useState(initial);
  const [loading, setLoading] = useState(true);
  const [data, set] = useState<HistoryPage>();
  const [error, report] = useState("");
  const search = (patch: Partial<typeof filter>) => change(current => ({ ...current, page: "1", ...patch }));
  useEffect(() => {
    if (statistics && !active) {
      change(current => current.mode ? { ...current, mode: "", page: "1" } : current);
    }
  }, [active, statistics]);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const params = new URLSearchParams(filter);
    for (const key of ["from", "to"]) if (!params.get(key)) params.delete(key);
    if (filter.days === "custom") params.delete("days");
    setLoading(true);
    report("");
    const timer = setTimeout(() => {
      requestJson<HistoryPage>("/api/v1/iris/submissions?" + params, { signal: controller.signal }, 30000)
        .then(page => { if (!controller.signal.aborted) set(page); })
        .catch(e => { if (!controller.signal.aborted) { set(undefined); report(e.message); } })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, filter.q ? 240 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [active, filter]);
  if (!active) return null;
  const attempts = data ? data.created + data.creationFailed : 0;
  return <div className="ir-surface">
    <div className="ir-row"><h2><Icon name={statistics ? "user" : "tasks"} />{statistics ? "提单统计" : "提单记录"}</h2>
      {statistics && <button className="ir-link" onClick={() => change(initial)}>重置筛选</button>}
      <button className="platform-button" disabled={loading} onClick={() => search({ page: filter.page })}>{loading ? "读取中…" : error ? "重试" : "刷新"}</button></div>
    <div className="ir-filters">
      <input aria-label="搜索记录" type="search" placeholder="搜索姓名、账号、标题或编号" value={filter.q}
        onChange={e => search({ q: e.target.value })} />
      <select aria-label="统计时间" value={filter.days} onChange={e => search({ days: e.target.value, from: "", to: "" })}>
        {[1, 7, 30, 90, 0].map(n => <option key={n} value={n}>{n ? "最近 " + n + " 天" : "全部时间"}</option>)}
        {statistics && <option value="custom">自定义日期</option>}</select>
      <select aria-label="分析方式" value={filter.mode} onChange={e => search({ mode: e.target.value, project: "" })}>
        <option value="">全部方式</option><option value="ai_one_click">一键提单</option><option value="manual_review">人工分析</option></select>
      <select aria-label="提单状态" value={filter.status} onChange={e => search({ status: e.target.value, creationMode: "" })}>
        <option value="">全部状态</option>{["已建单","待确认","已分析","已过期","转通知","处理中","失败"].map(s => <option key={s}>{s}</option>)}</select>
    </div>
    {statistics && <div className="ir-usage-filters">
      <select aria-label="项目" value={filter.project} onChange={e => search({ project: e.target.value })}>
        <option value="">全部项目</option>
        {[...new Set([...(data?.projects ?? []), filter.project])].filter(Boolean).map(project => <option key={project}>{project}</option>)}
      </select>
      <select aria-label="建单方式" value={filter.creationMode} onChange={e => search({ creationMode: e.target.value, status: "" })}>
        <option value="">全部建单方式</option><option value="confirmed">确认建单</option><option value="automatic">自动建单</option>
      </select>
      {filter.days === "custom" && <>
        <label>起始日期（北京时间）<input type="date" value={filter.from} max={filter.to} onChange={e => search({ from: e.target.value })} /></label>
        <label>结束日期（含当天）<input type="date" value={filter.to} min={filter.from} onChange={e => search({ to: e.target.value })} /></label>
      </>}
    </div>}
    {filter.groupId && <button className="ir-link ir-selected" onClick={() => search({ groupId: "" })}>
      同组记录 · 清除分组筛选<Icon name="close" />
    </button>}
    {filter.submitter && <button className="ir-link ir-selected" onClick={() => search({ submitter: "" })}>
      {filter.submitter === "unknown" ? "未知用户" : filter.submitter.slice(filter.submitter.indexOf(":") + 1)} · 清除人员筛选<Icon name="close" />
    </button>}
    {error && <p role="alert">{error}</p>}
    {!data && loading && <div role="status" className="ir-loading">
      <p>正在读取提单数据…</p>
      <div className="ir-stats" aria-hidden="true"><div /><div /><div /><div /></div>
      <div aria-hidden="true" /><div aria-hidden="true" /><div aria-hidden="true" />
    </div>}
    {data && <div aria-busy={loading} className="ir-history-results">
      {statistics ? <UsageOverview data={data} selected={filter.submitter} select={submitter => search({ submitter })} /> : <>
      <div className="ir-stats">{[["提交总数", data.total], ["建单成功率", attempts ? (data.created * 100 / attempts).toFixed(1) + "%" : "—"],
        ["失败记录", data.failed], ["平均处理耗时", seconds(data.averageMs)]].map(([title, value]) =>
          <div key={title}><span>{title}</span><strong>{value}</strong></div>)}</div>
      <p>按筛选结果统计。建单成功 {data.created} 次，明确建单失败 {data.creationFailed} 次，其余状态不计入成功率。耗时按已完成任务最近一次执行计算。</p>
      {!!data.failures.length && <div className="ir-row ir-reasons"><strong>失败原因</strong>{data.failures.map(([reason, count]) =>
        <button className="platform-button" key={reason} title={reason} onClick={() => search({ q: reason })}>{failureLabels[reason] ?? reason} · {count}</button>)}</div>}
      </>}
      <div className="ir-list">{data.items.map(row => <div className="ir-entry" key={row.id}>
        <div><strong>{row.title || row.project}</strong>
          <p>{row.project} · {modeName(row.mode)} · {new Date(row.time).toLocaleString("zh-CN", { hour12: false, timeZone: "Asia/Shanghai" })}</p>
          <p>{row.submitterName || row.submitterAccount || "未知用户"}{row.submitterName && row.submitterAccount && " (" + row.submitterAccount + ")"} · 重新分析 {row.reanalysisCount} 次</p>
          {row.restartReason && <button className="ir-link" title="查看该组全部任务"
            onClick={() => change({ ...initial, days: "0", groupId: row.groupId })}>{row.restartReason === "failed" ? "失败后重发" : "过期后重发"} · 查看同组记录</button>}
          <div><small>{row.id}{row.bugId && <> · {row.bugUrl
            ? <a className="ir-link" href={row.bugUrl} target="_blank" rel="noopener noreferrer">BUG #{row.bugId} ↗</a>
            : "BUG #" + row.bugId}</>}</small></div>
          {row.diagnostics?.length && <details className="ir-diagnostics">
            <summary>模型请求诊断 · {row.diagnostics.length} 次失败</summary>
            {row.diagnostics.map(item => <div key={item.attempt}>
              <strong>第 {item.attempt} 次尝试 · {failureLabels[item.code] ?? item.code}</strong>
              <p>{[item.httpStatus && "HTTP " + item.httpStatus, item.providerCode,
                item.networkCode === "NO_RESPONSE" ? "未收到 HTTP 响应" : item.networkCode].filter(Boolean).join(" · ")}</p>
              {item.requestId && <small>上游请求 ID　{item.requestId}</small>}
            </div>)}
          </details>}
        </div>
        <div><b className={row.failure ? "ir-failure" : ""}>{row.creationMode === "confirmed" ? "确认建单" : row.creationMode === "automatic" ? "自动建单" : row.status}</b><p>{row.failure ? failureLabels[row.failure] ?? row.failure : seconds(row.duration)}</p></div>
        <button className="ir-link" onClick={() => open(row.id)}>查看与重分析<Icon name="chevron" /></button>
      </div>)}</div>
      {!data.total && <p>当前条件下没有提单记录。</p>}
      <div className="ir-row"><span>第 {data.page} / {Math.max(1, Math.ceil(data.total / 15))} 页</span>
        <button disabled={data.page === 1} className="platform-button" onClick={() => search({ page: String(data.page - 1) })}>上一页</button>
        <button disabled={data.page * 15 >= data.total} className="platform-button" onClick={() => search({ page: String(data.page + 1) })}>下一页</button>
      </div>
    </div>}
  </div>;
}
