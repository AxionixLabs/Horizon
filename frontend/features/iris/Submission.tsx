import { useState, type MouseEvent } from "react";
import { AI_API_STYLES } from "../../../src/ai/types.js";
import type { DeliveryProject } from "../../../src/release-testing/types.js";
import { copyText } from "../../shared/clipboard.js";
import { aiEnvironment, aiServiceLabels, type PromptTemplate } from "./ai-settings.js";
import type { Config } from "./model.js";

const apiStyles = { responses: "响应接口", "chat-completions": "聊天补全接口" };
const reasoningEfforts = {
  none: "关闭", minimal: "极低", low: "低", medium: "中", high: "高", xhigh: "极高", max: "最高",
};

interface Props {
  config: Config;
  projects?: readonly DeliveryProject[];
  patch: (change: Partial<Config>) => void;
}

export function Submission({ config, projects, patch }: Props) {
  const service = config.ai_service;
  const [key, setKey] = useState("");
  const [message, setMessage] = useState("");
  const [selection, selectProject] = useState("");
  const project = projects?.find(item => item.id === selection) ?? projects?.[0];
  function updateService<K extends keyof typeof service>(field: K, value: (typeof service)[K]) {
    patch({ ai_service: { ...service, [field]: value } });
    setMessage("");
  }
  async function copy(event: MouseEvent<HTMLButtonElement>) {
    try {
      const text = aiEnvironment(service, key);
      await copyText(text, event.currentTarget);
      setKey("");
      setMessage("已复制 AI 服务配置，可粘贴到 .env。");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "复制失败，请重试。");
    }
  }
  return <>
    <div className="ir-row"><h2>AI 服务与协议</h2>
      <button type="button" className="platform-button" onClick={event => void copy(event)}>复制 .env 配置</button>
    </div>
    <div className="ir-grid">
      <label className="ir-check"><input type="checkbox" checked={service.AI_ENABLED}
        onChange={event => updateService("AI_ENABLED", event.target.checked)} />{aiServiceLabels.AI_ENABLED}</label>
      <label>{aiServiceLabels.AI_PROVIDER}<select value={service.AI_PROVIDER}
        onChange={event => updateService("AI_PROVIDER", event.target.value)}>
        <option value="openai-compatible">OpenAI 兼容服务</option>
      </select></label>
      <label>{aiServiceLabels.AI_API_STYLE}<select value={service.AI_API_STYLE}
        onChange={event => updateService("AI_API_STYLE", event.target.value)}>
        {AI_API_STYLES.map(style => <option key={style} value={style}>{apiStyles[style]}</option>)}
      </select></label>
      <label>{aiServiceLabels.AI_BASE_URL}<input type="url" value={service.AI_BASE_URL}
        onChange={event => updateService("AI_BASE_URL", event.target.value)} /></label>
      <label>{aiServiceLabels.AI_MODEL}<input value={service.AI_MODEL} maxLength={128}
        onChange={event => updateService("AI_MODEL", event.target.value)} /></label>
      <label>{aiServiceLabels.AI_REASONING_EFFORT}<select value={service.AI_REASONING_EFFORT}
        onChange={event => updateService("AI_REASONING_EFFORT", event.target.value)}>
        <option value="">使用模型默认值</option>
        {Object.entries(reasoningEfforts).map(([effort, label]) => <option key={effort} value={effort}>{label}</option>)}
      </select></label>
      <label>接口密钥<input type="password" value={key} autoComplete="off" spellCheck={false}
        onChange={event => { setKey(event.target.value); setMessage(""); }} /></label>
    </div>
    <p>接口密钥仅用于本次复制。留空时，保留目标 .env 中已有的密钥。</p>
    {message && <p role="status">{message}</p>}
    <article>
      <h2>项目提示词模板</h2>
      {!projects ? <p>正在读取 Horizon 项目列表…</p> : !project ? <p>请先在 Horizon 新建项目，再配置提示词模板。</p> : <>
        <div className="ir-grid"><label>项目<select value={project.id} onChange={event => selectProject(event.target.value)}>
          {projects.map(item => <option key={item.id} value={item.id}>{item.name}{item.status === "archived" ? "（已归档）" : ""}</option>)}
        </select></label></div>
        <ProjectTemplateEditor key={project.id}
          templates={Object.hasOwn(config.ai_project_prompt_templates, project.id) ? config.ai_project_prompt_templates[project.id]! : []}
          update={templates => patch({ ai_project_prompt_templates: { ...config.ai_project_prompt_templates, [project.id]: templates } })} />
      </>}
    </article>
  </>;
}

function ProjectTemplateEditor({ templates, update }: {
  templates: PromptTemplate[];
  update: (templates: PromptTemplate[]) => void;
}) {
  const [selected, select] = useState("");
  const current = templates.find(item => item.id === selected) ?? templates[0];
  function edit(change: Partial<PromptTemplate>) {
    update(templates.map(item => item === current ? { ...item, ...change } : item));
  }
  return <>
    <div className="ir-row">
      <span>{templates.length} / 20</span>
      <button type="button" className="platform-button" disabled={templates.length >= 20} onClick={() => {
        const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
        update([...templates, { id, name: "新模板", prompt: "" }]);
        select(id);
      }}>新增模板</button>
    </div>
    {!current ? <p>当前项目暂无模板。</p> : <>
      <div className="ir-grid">
        <label>模板<select value={current.id} onChange={event => select(event.target.value)}>
          {templates.map(item => <option key={item.id} value={item.id}>{item.name || "未命名"}</option>)}
        </select></label>
        <label>模板名称<input maxLength={80} value={current.name} onChange={event => edit({ name: event.target.value })} /></label>
      </div>
      <label>提示词<textarea rows={6} maxLength={12000} value={current.prompt} onChange={event => edit({ prompt: event.target.value })} /></label>
      <button type="button" className="platform-button" onClick={() => {
        if (confirm("删除当前项目的此提示词模板？")) update(templates.filter(item => item !== current));
      }}>删除模板</button>
    </>}
  </>;
}
