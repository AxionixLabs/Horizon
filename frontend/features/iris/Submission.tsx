import { Icon } from "../../shared/Icon.js";
import { useRef, useState } from "react";
import { AI_API_STYLES } from "../../../src/ai/types.js";
import type { DeliveryProject } from "../../../src/release-testing/types.js";
import { aiServiceLabels, type PromptTemplate } from "../../../src/ai-settings/iris-config.js";
import type { IrisConfig as Config } from "../../../src/ai-settings/iris-config.js";
import { defaultIrisPrompts, maxPromptLength, type IrisPrompts } from "../../../src/ai-settings/iris-prompts.js";

const reasoningEfforts = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

interface Props {
  credentials?: React.ReactNode;
  writable: boolean;
  config: Config;
  projects?: readonly DeliveryProject[];
  patch: (change: Partial<Config>) => void;
}

export function Submission({ config, patch, writable, credentials }: Props) {
  const service = config.ai_service;
  function updateService<K extends keyof typeof service>(field: K, value: (typeof service)[K]) {
    patch({ ai_service: { ...service, [field]: value } });
  }
  return <>
    <h2><Icon name="settings" />AI 服务与协议</h2>
    <p>配置一键提单使用的模型。人工分析沿用部署模型与协议。</p>
    <fieldset disabled={!writable}><div className="ir-grid">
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
    </div></fieldset>
    <p>服务地址需与部署密钥使用同一域名、协议和端口。</p>
    {credentials}
  </>;
}

function PromptField({ title, value, limit, readOnly, change }: {
  title: string;
  value: string;
  limit: number;
  readOnly: boolean;
  change: (text: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const editor = <textarea aria-label={title} maxLength={limit} readOnly={readOnly}
    value={value} onChange={event => change(event.target.value)} />;
  const count = <span>{value.length} / {limit}</span>;
  return <div className="ir-writing">
    <div className="ir-row">
      <strong>{title}</strong>{count}
      <button className="ir-link" onClick={() => dialog.current?.showModal()} aria-label={"放大编辑" + title}>
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
          <path d="M2 6V2h4m4 0h4v4m0 4v4h-4m-4 0H2v-4" />
        </svg>放大
      </button>
    </div>
    {editor}
    <dialog ref={dialog} aria-label={title + "编辑器"}>
      <div className="ir-row"><h2>{title}</h2>{count}
        <button className="platform-button" onClick={() => dialog.current?.close()}>完成</button>
      </div>
      {editor}
      <p>修改会保留在草稿中，点击「保存配置」后生效。</p>
    </dialog>
  </div>;
}

export function PromptTemplates({ config, projects, patch, writable }: Props) {
  const [mode, setMode] = useState<keyof IrisPrompts>("ai_one_click");
  const instructions = config.ai_system_prompts[mode];
  function changePrompt(text: string) {
    patch({ ai_system_prompts: { ...config.ai_system_prompts, [mode]: text } });
  }
  const [selection, selectProject] = useState("");
  const project = projects?.find(item => item.id === selection) ?? projects?.[0];
  return <div className="ir-template-columns">
    <section>
      <div className="ir-row">
        <h2><Icon name="supernova" />服务端默认提示词</h2>
        {writable && <button type="button" className="ir-link" aria-label="恢复内置提示词" disabled={instructions === defaultIrisPrompts[mode]}
          onClick={() => {
            if (confirm("将当前分析方式恢复为内置提示词？保存配置后生效。")) changePrompt(defaultIrisPrompts[mode]);
          }}>恢复默认</button>}
      </div>
      <label>分析方式<select value={mode} onChange={event => setMode(event.target.value as keyof IrisPrompts)}>
        <option value="ai_one_click">AI 一键提单</option>
        <option value="manual_review">人工分析（截图、手机日志、PC 日志）</option>
      </select></label>
      <PromptField title="系统提示词" value={instructions} limit={maxPromptLength} readOnly={!writable} change={changePrompt} />
      <p className="ir-prompt-note">所有项目共用。请保留 JSON 输出格式和证据要求，项目模板会在此基础上补充业务规则。</p>
    </section>
    {!projects || !project ? <section><h2>项目提示词模板</h2>
      <p>{projects ? "请先在 Horizon 新建项目，再配置提示词模板。" : "正在读取 Horizon 项目列表…"}</p>
    </section> : <ProjectTemplateEditor writable={writable} key={project.id}
      selector={<label>项目<select aria-label="项目" value={project.id} onChange={event => selectProject(event.target.value)}>
        {projects.map(item => <option key={item.id} value={item.id}>
          {item.name} · {config.ai_project_prompt_templates[item.id]?.length ?? 0} 个模板{item.status === "archived" ? "（已归档）" : ""}
        </option>)}
      </select></label>}
      templates={Object.hasOwn(config.ai_project_prompt_templates, project.id) ? config.ai_project_prompt_templates[project.id]! : []}
      update={templates => patch({ ai_project_prompt_templates: { ...config.ai_project_prompt_templates, [project.id]: templates } })} />}
  </div>;
}

function ProjectTemplateEditor({ templates, update, writable, selector }: {
  selector: React.ReactNode;
  writable: boolean;
  templates: PromptTemplate[];
  update: (templates: PromptTemplate[]) => void;
}) {
  const [selected, select] = useState("");
  const current = templates.find(item => item.id === selected) ?? templates[0];
  function edit(change: Partial<PromptTemplate>) {
    update(templates.map(item => item === current ? { ...item, ...change } : item));
  }
  return <section className="ir-project">
    <div className="ir-row">
      <h2><Icon name="report" />项目提示词模板</h2>
      <button type="button" className="ir-link" disabled={!writable || templates.length >= 20} onClick={() => {
        const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
        update([...templates, { id, name: "新模板", prompt: "" }]);
        select(id);
      }}><i aria-hidden="true">＋</i>新增模板</button>
    </div>
    <div className="ir-grid">
      {selector}
      {current && <label>模板<select value={current.id} onChange={event => select(event.target.value)}>
        {templates.map(item => <option key={item.id} value={item.id}>{item.name || "未命名"}{item === templates[0] ? "（生效）" : ""}</option>)}
      </select></label>}
    </div>
    {!current ? <div className="ir-empty">当前项目暂无模板<p>分析时仅使用服务端默认提示词。</p></div> : <>
      <PromptField title="项目提示词" value={current.prompt} limit={12000} readOnly={!writable}
        change={prompt => edit({ prompt })} />
      <div className="ir-row ir-template-actions">
      <label>模板名称<input readOnly={!writable} maxLength={80} value={current.name} onChange={event => edit({ name: event.target.value })} /></label>
      <button type="button" className="ir-link" disabled={!writable || current === templates[0]}
        onClick={() => update([current, ...templates.filter(item => item !== current)])}>{current === templates[0] ? "已选为生效模板" : "设为生效模板"}</button>
      <button type="button" disabled={!writable} className="ir-link ir-remove" onClick={() => {
        if (confirm("删除当前项目的此提示词模板？")) update(templates.filter(item => item !== current));
      }}>删除模板</button>
      </div>
    </>}
  </section>;
}
