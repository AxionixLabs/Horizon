import { Icon } from "../../shared/Icon.js";
import { useEffect, useState } from "react";
import type { DeliveryProject } from "../../../src/release-testing/types.js";
import { restoreSettings } from "./model.js";
import type { IrisConfig, IrisSnapshot, IrisView } from "../../../src/ai-settings/iris-config.js";
import { requestJson } from "../../shared/api.js";
import { TicketTemplates } from "./TicketTemplates.js";
import { Themes } from "./Themes.js";
import { Releases } from "./Releases.js";
import { Submission, PromptTemplates } from "./Submission.js";
import { IrisLab, IrisHistory, testConnection } from "./IrisLab.js";
import "./iris.css";
import "./lab.css";

const tabs = ["AI 一键提单", "主题管理", "更新包管理", "程序配置"];

const categories = ["supernova", "theme", "devices", "settings"] as const;
const tools = ["settings", "report", "supernova", "black-hole", "tasks", "user"] as const;

const endpoint = "/api/v1/iris/ai-settings";

export default function IrisPage({ account, projects }: { account: string; projects?: readonly DeliveryProject[] }) {
  const key = "horizon:iris:v1:" + account;
  const [tab, setTab] = useState(0);
  const [themesVisited, visitThemes] = useState(false);
  const [saved, setSaved] = useState<IrisView>();
  const [draft, setDraft] = useState<IrisConfig>();
  const [section, show] = useState("配置");
  const [apiKey, changeKey] = useState<string | null>("");
  const [historyId, selectRecord] = useState("");
  const [connection, setConnection] = useState("");
  const [message, report] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty = Boolean(draft) || apiKey !== "";
  const current = draft ?? saved;
  const payload = current && { ai_service: current.ai_service, ai_system_prompts: current.ai_system_prompts,
    ticketTemplates: current.ticketTemplates ?? [], ai_project_prompt_templates: current.ai_project_prompt_templates, ...(apiKey !== "" ? { apiKey } : {}) };
  useEffect(() => {
    const controller = new AbortController();
    requestJson<IrisView>(endpoint, { signal: controller.signal }).then(view => {
      if (controller.signal.aborted) return;
      setSaved(view);
      if (!view.writable || view.revision) return;
      try {
        const raw = localStorage.getItem(key);
        if (!raw) return;
        const local = restoreSettings(JSON.parse(raw));
        setDraft({ ai_service: local.ai_service, ai_system_prompts: view.ai_system_prompts,
          ai_project_prompt_templates: local.ai_project_prompt_templates });
        report("已载入此浏览器的旧草稿，请核对后保存到共享配置。");
      } catch { report("旧草稿无法读取，已加载服务器配置。"); }
    }, cause => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [key]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function patch(change: Partial<IrisConfig>) {
    if (!saved?.writable || busy) return;
    setDraft(previous => ({ ...(previous ?? saved), ...change }));
    setConnection("");
    report("");
  }
  async function commit() {
    if (!saved?.writable || !payload || !dirty || busy) return;
    setBusy(true);
    try {
      const result = await requestJson<IrisSnapshot>(endpoint, { method: "PUT",
        body: JSON.stringify({ revision: saved.revision, ...payload }) });
      setSaved({ ...result, writable: true });
      setDraft(undefined);
      changeKey("");
      report("配置已保存，下次提单分析时生效。");
    } catch (cause) { report(cause instanceof Error ? cause.message : "保存失败，请重试。"); }
    finally { setBusy(false); }
  }
  return <section className="iris-config">
    <div className="ir-heading">
      <h1>Iris 配置</h1>
      <nav aria-label="Iris 配置分类">{tabs.map((title, i) => <button key={title} aria-pressed={tab === i} onClick={() => { if (i === 1) visitThemes(true); setTab(i); report(""); }}>
        <Icon name={categories[i]!} />{title}
      </button>)}</nav>
    </div>
    <div className={tab === 0 ? "ir-ai" : "ir-card"}>
      <div hidden={tab !== 0}>
        {saved && current && payload ? <>
          <div className="ir-row ir-tools">
            <div className="ir-switch">{["配置", "提示词模板", ...(saved.writable ? ["独立模板", "在线调试", "提单记录", "提单统计"] : [])].map((name, i) =>
              <button key={name} aria-pressed={section === name} onClick={() => show(name)}><Icon name={tools[i]!} />{name}</button>)}</div>
            <span className="ir-sync" data-dirty={dirty}>{!saved.writable ? "只读" : dirty ? "草稿未保存" : "已保存"} · 版本 {saved.revision}</span>
          </div>
          <fieldset className="ir-surface" hidden={section !== "配置"} disabled={busy}>
            <Submission config={current} patch={patch} writable={saved.writable}
              credentials={saved.writable && <>
                <h2 className="ir-access"><Icon name="shield" />访问与连接</h2>
                <div className="ir-row ir-key">
                  <label>API 密钥<input type="password" autoComplete="new-password" maxLength={4096}
                    placeholder={saved.keySource === "custom" ? "已设置专用密钥，留空保留" : saved.keySource === "deployment" ? "正在使用部署密钥，留空保留" : "尚未配置密钥"}
                    value={apiKey ?? ""} disabled={apiKey === null}
                    onChange={e => { changeKey(e.target.value); setConnection(""); report(""); }} /></label>
                  {saved.keySource === "custom" && <label className="ir-check"><input type="checkbox" checked={apiKey === null}
                    onChange={e => { changeKey(e.target.checked ? null : ""); setConnection(""); }} />恢复部署密钥</label>}
                  <button className="platform-button" onClick={async () => {
                    setBusy(true); setConnection("正在测试…");
                    try { setConnection(await testConnection(saved.revision, payload)); }
                    catch (e) { setConnection(e instanceof Error ? e.message : "测试失败"); }
                    finally { setBusy(false); }
                  }}><Icon name="black-hole" />测试连通性</button>
                </div>
                <p role="status">{connection || "只用于 Iris 提单。密钥保存后不回显。测试将向当前模型发送一次简短请求。"}</p>
              </>} />
          </fieldset>
          <fieldset hidden={section !== "提示词模板"} disabled={busy}>
            <PromptTemplates config={current} projects={projects} patch={patch} writable={saved.writable} />
          </fieldset>
          {saved.writable && <>
            <fieldset hidden={section !== "独立模板"} disabled={busy}>
              <TicketTemplates items={current.ticketTemplates ?? []} update={ticketTemplates => patch({ ticketTemplates })} />
            </fieldset>
            <div className="ir-surface" hidden={section !== "在线调试"}><IrisLab key={historyId} id={historyId} clear={() => selectRecord("")}
              projects={projects} draft={payload} revision={saved.revision} dirty={dirty} /></div>
            {(section === "提单记录" || section === "提单统计") && tab === 0 && <div className="ir-surface">
              <IrisHistory key={section} statistics={section === "提单统计"} open={id => { selectRecord(id); show("在线调试"); }} /></div>}
          </>}
        </> : <p role="status">{error || "正在读取提单配置…"}</p>}
      </div>
      {themesVisited && <div hidden={tab !== 1}><Themes /></div>}
      {tab === 2 && <Releases />}
      {tab === 3 && <div className="ir-empty">开发中</div>}
    </div>
    {tab === 0 && (section === "配置" || section === "提示词模板" || section === "独立模板") && saved && <footer className="ir-row">
      <span role="status">{message || (dirty ? "保存后，服务配置和提示词的修改将一起生效。" : "Iris 按本地模板名称匹配独立模板，旧客户端仍可使用项目模板。")}</span>
      {saved.writable && <button className="platform-primary" disabled={!dirty || busy} onClick={() => void commit()}>{busy ? "保存中…" : "保存配置"}</button>}
    </footer>}
  </section>;
}
