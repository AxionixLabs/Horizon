import { useState } from "react";
import { AI_API_STYLES } from "../../../src/ai/types.js";
import type { DeliveryProject } from "../../../src/release-testing/types.js";
import { aiServiceLabels, type PromptTemplate } from "./ai-settings.js";
import type { Config } from "./model.js";

const reasoningEfforts = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

interface Props {
  config: Config;
  projects?: readonly DeliveryProject[];
  patch: (change: Partial<Config>) => void;
}

export function Submission({ config, projects, patch }: Props) {
  const service = config.ai_service;
  const [selection, selectProject] = useState("");
  const project = projects?.find(item => item.id === selection) ?? projects?.[0];
  function updateService<K extends keyof typeof service>(field: K, value: (typeof service)[K]) {
    patch({ ai_service: { ...service, [field]: value } });
  }
  return <>
    <h2>AI 服务与协议</h2>
    <div className="ir-grid">
      <label>{aiServiceLabels.AI_API_STYLE}<select value={service.AI_API_STYLE}
        onChange={event => updateService("AI_API_STYLE", event.target.value)}>
        {AI_API_STYLES.map(style => <option key={style} value={style}>{style}</option>)}
      </select></label>
      <label>{aiServiceLabels.AI_BASE_URL}<input type="url" value={service.AI_BASE_URL}
        onChange={event => updateService("AI_BASE_URL", event.target.value)} /></label>
      <label>{aiServiceLabels.AI_MODEL}<input value={service.AI_MODEL} maxLength={128}
        onChange={event => updateService("AI_MODEL", event.target.value)} /></label>
      <label>{aiServiceLabels.AI_REASONING_EFFORT}<select value={service.AI_REASONING_EFFORT}
        onChange={event => updateService("AI_REASONING_EFFORT", event.target.value)}>
        <option value="">使用模型默认值</option>
        {reasoningEfforts.map(effort => <option key={effort} value={effort}>{effort}</option>)}
      </select></label>
    </div>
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
