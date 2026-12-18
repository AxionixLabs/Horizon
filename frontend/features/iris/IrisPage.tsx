import { useEffect, useState } from "react";
import type { DeliveryProject } from "../../../src/release-testing/types.js";
import { restoreSettings } from "./model.js";
import type { IrisConfig, IrisSnapshot, IrisView } from "../../../src/ai-settings/iris-config.js";
import { requestJson } from "../../shared/api.js";
import { Themes } from "./Themes.js";
import { Releases } from "./Releases.js";
import { Submission } from "./Submission.js";
import "./iris.css";

const tabs = ["AI 一键提单", "主题管理", "更新包管理", "程序配置"];

const endpoint = "/api/v1/iris/ai-settings";

export default function IrisPage({ account, projects }: { account: string; projects?: readonly DeliveryProject[] }) {
  const key = "horizon:iris:v1:" + account;
  const [tab, setTab] = useState(0);
  const [themesVisited, visitThemes] = useState(false);
  const [saved, setSaved] = useState<IrisView>();
  const [draft, setDraft] = useState<IrisConfig>();
  const [message, report] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty = Boolean(draft);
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
    report("");
  }
  async function commit() {
    if (!saved?.writable || !draft || busy) return;
    setBusy(true);
    try {
      const { ai_service, ai_system_prompts, ai_project_prompt_templates } = draft;
      const result = await requestJson<IrisSnapshot>(endpoint, { method: "PUT",
        body: JSON.stringify({ revision: saved.revision, ai_service, ai_system_prompts, ai_project_prompt_templates }) });
      setSaved({ ...result, writable: true });
      setDraft(undefined);
      report("配置已保存，下次提单分析时生效。");
    } catch (cause) { report(cause instanceof Error ? cause.message : "保存失败，请重试。"); }
    finally { setBusy(false); }
  }
  return <section className="iris-config">
    <div className="ir-row"><h1>Iris 配置</h1></div>
    <nav aria-label="Iris 配置分类">{tabs.map((title, i) => <button key={title} aria-pressed={tab === i} onClick={() => { if (i === 1) visitThemes(true); setTab(i); report(""); }}>{title}</button>)}</nav>
    <div className="ir-card">
      {tab === 0 && (saved ? <fieldset disabled={busy}><Submission config={draft ?? saved} projects={projects} patch={patch} writable={saved.writable} /></fieldset> : <p role="status">{error || "正在读取提单配置…"}</p>)}
      {themesVisited && <div hidden={tab !== 1}><Themes /></div>}
      {tab === 2 && <Releases />}
      {tab === 3 && <div className="ir-empty">开发中</div>}
    </div>
    {tab === 0 && saved && <footer className="ir-row">
      <span role="status">{message || (dirty ? "有未保存的修改" : "配置由所有项目共享，提示词按项目生效")}</span>
      {saved.writable && <button className="platform-primary" disabled={!dirty || busy} onClick={() => void commit()}>{busy ? "保存中…" : "保存配置"}</button>}
    </footer>}
  </section>;
}
