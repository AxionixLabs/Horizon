import { useEffect, useRef, useState } from "react";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { useBeforeUnload } from "../../shared/useBeforeUnload.js";
import { AssetIcon } from "./AssetIcon.js";
import { formatSavedAt } from "./assets-model.js";
import {
  BODY_MAX_LENGTH, DEFAULT_NOTIFICATION_SETTINGS, FREQUENCY_OPTIONS, TITLE_MAX_LENGTH, TEMPLATE_VARIABLES,
  loadNotificationSettings, missingVariables, saveNotificationTemplate, titleListVariables,
  type NotificationSettings, type ReminderFrequencyMode, type TemplateContent, type TemplateKey,
} from "./phone-loan-api.js";
import { UnsavedDialog } from "./UnsavedDialog.js";
import "./notification-templates.css";

const TEMPLATE_META = {
  loan: { name: "借出通知", icon: "bell" },
  overdue: { name: "超期提醒", icon: "calendar" },
} as const;

const SAMPLE = { brand: "小米", model: "14 Pro", date: "2026-12-01", due: "2026-12-05", reminder: "2026-12-01" };

const SAMPLE_GROUP = [
  { who: "成员甲", name: "小米 14 Pro", due: "2026-11-29", late: 2 },
  { who: "成员甲", name: "测试手机 A", due: "2026-11-30", late: 1 },
  { who: "成员丙", name: "MacBook Pro", due: "2026-11-26", late: 5 },
  { who: "成员乙", name: "iPad Air", due: "2026-11-30", late: 1 },
  { who: "成员丁", name: "转接器 A", due: "2026-11-27", late: 4 },
];

type Drafts = Record<TemplateKey, TemplateContent>;
type FieldErrors = { title?: string; body?: string; frequency?: string };

function cloneSettings(settings: NotificationSettings): Drafts {
  return {
    loan: { ...settings.templates.loan },
    overdue: { ...settings.templates.overdue },
  };
}

function countChars(value: string): number {
  return Array.from(value).length;
}

function substitute(text: string, values: Record<string, string>): string {
  return text.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, name: string) => values[name] ?? `{{${name}}}`);
}

/** P02 配置通知消息：借出与超期两个模板，超期频率全局四档。 */
export function NotificationTemplatesPage() {
  const { notify } = useFeedback();
  const [settings, setSettings] = useState<NotificationSettings>();
  const [drafts, setDrafts] = useState<Drafts>();
  const [frequency, setFrequency] = useState<{ mode: ReminderFrequencyMode; n: number }>();
  const [selected, setSelected] = useState<TemplateKey>("loan");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [pending, setPending] = useState<{ run: () => void }>();
  const [reloadKey, setReloadKey] = useState(0);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const cursor = useRef<number | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setError("");
    loadNotificationSettings(abort.signal).then(result => {
      if (abort.signal.aborted) return;
      setSettings(result.settings);
      setDrafts(cloneSettings(result.settings));
      setFrequency({ ...result.settings.frequency });
    }).catch(cause => {
      if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : "通知模板读取失败，请重试");
    }).finally(() => {
      if (!abort.signal.aborted) setLoading(false);
    });
    return () => abort.abort();
  }, [reloadKey]);

  const content = drafts?.[selected];
  const savedContent = settings?.templates[selected];
  const isOverdue = selected === "overdue";
  const overFrequency = isOverdue && frequency;
  const dirty = Boolean(content && savedContent && frequency && settings && (
    content.title !== savedContent.title || content.body !== savedContent.body
    || (isOverdue && (frequency.mode !== settings.frequency.mode || frequency.n !== settings.frequency.n))
  ));

  useBeforeUnload(dirty);

  useEffect(() => {
    if (!dirty) return;
    const intercept = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a[href^='#']");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      const href = anchor.getAttribute("href") ?? "";
      if (href === "#assets/notifications" || href === location.hash) return;
      event.preventDefault();
      event.stopPropagation();
      setPending({ run: () => { location.hash = href; } });
    };
    document.addEventListener("click", intercept, true);
    return () => document.removeEventListener("click", intercept, true);
  }, [dirty]);

  useEffect(() => {
    const element = bodyRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight + 2}px`;
  }, [content?.body, selected]);

  useEffect(() => {
    if (cursor.current === null) return;
    const element = bodyRef.current;
    if (!element) return;
    const position = cursor.current;
    cursor.current = null;
    element.focus();
    element.setSelectionRange(position, position);
  }, [content?.body, selected]);

  function guard(run: () => void) {
    if (dirty) setPending({ run });
    else run();
  }

  function discardPending() {
    if (settings) {
      setDrafts(current => current ? { ...current, [selected]: { ...settings.templates[selected] } } : current);
      if (isOverdue) setFrequency({ ...settings.frequency });
    }
    setErrors({});
    const run = pending?.run;
    setPending(undefined);
    run?.();
  }

  function switchTemplate(key: TemplateKey) {
    if (key === selected) return;
    guard(() => { setSelected(key); setErrors({}); });
  }

  function goBack() {
    guard(() => { location.hash = "#assets"; });
  }

  function updateContent(patch: Partial<TemplateContent>) {
    setDrafts(current => current ? { ...current, [selected]: { ...current[selected], ...patch } } : current);
    if (errors.title || errors.body) setErrors(current => ({ ...current, title: undefined, body: undefined }));
  }

  function insertVariable(variable: string) {
    const element = bodyRef.current;
    if (!element || !content) return;
    const start = element.selectionStart ?? content.body.length;
    const end = element.selectionEnd ?? start;
    const body = content.body.slice(0, start) + variable + content.body.slice(end);
    if (countChars(body) > BODY_MAX_LENGTH) {
      setErrors(current => ({ ...current, body: `插入后将超过 ${BODY_MAX_LENGTH} 字，请删减正文` }));
      return;
    }
    updateContent({ body });
    cursor.current = start + variable.length;
  }

  function validate(): FieldErrors {
    if (!content) return {};
    const next: FieldErrors = {};
    if (!content.title.trim()) next.title = "标题不能为空";
    else if (titleListVariables(content.title).length) next.title = "标题只能使用单值变量，设备清单类变量只能用于正文";
    const missing = missingVariables(selected, content.body);
    if (!content.body.trim()) next.body = "正文不能为空";
    else if (missing.length) next.body = `缺少必含变量：${missing.join("、")}`;
    if (overFrequency && (overFrequency.n < 1 || overFrequency.n > 30)) next.frequency = "提醒天数需为 1–30 的整数";
    return next;
  }

  async function save() {
    if (!content || !frequency || saving || !settings?.canManage) return;
    const next = validate();
    setErrors(next);
    if (next.title || next.body || next.frequency) return;
    setSaving(true);
    setError("");
    try {
      const updated = await saveNotificationTemplate(selected, { title: content.title, body: content.body },
        isOverdue ? frequency : undefined);
      setSettings(updated);
      setDrafts(cloneSettings(updated));
      setFrequency({ ...updated.frequency });
      setErrors({});
      notify("通知模板已保存");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "模板保存失败，请重试";
      setError(message);
      notify(message, true);
    } finally {
      setSaving(false);
    }
  }

  function restoreDefault() {
    if (!content || !settings?.canManage) return;
    const fallback = DEFAULT_NOTIFICATION_SETTINGS.templates[selected];
    setDrafts(current => current ? { ...current, [selected]: { ...fallback } } : current);
    setErrors({});
    notify("已载入系统默认模板，保存后生效");
  }

  if (loading) return <section className="tpl-page" aria-busy="true" aria-label="正在读取通知模板">
    <div className="tpl-wrap">
      <div className="tpl-sk-block tpl-sk-header" />
      <div className="tpl-grid"><div className="tpl-sk-block" /><div className="tpl-sk-block" /></div>
    </div>
  </section>;
  if (!settings || !drafts || !frequency || !content) {
    return <section className="tpl-page">
      <div className="tpl-status tpl-status-error" role="alert">
        <p>{error || "通知模板读取失败"}</p>
        <button type="button" className="btn" onClick={goBack}>返回资产管理</button>
        <button type="button" className="btn" onClick={() => setReloadKey(key => key + 1)}>重试</button>
      </div>
    </section>;
  }

  const savedAt = formatSavedAt(savedContent?.updatedAt);
  const groupReady = settings.channel.groupReady;
  const locked = saving || !settings.canManage;
  const defaults = DEFAULT_NOTIFICATION_SETTINGS.templates[selected];
  const isDefault = content.title === defaults.title && content.body === defaults.body;

  return <section className="tpl-page" aria-labelledby="tpl-title">
    <div className="tpl-wrap">
      <header className="tpl-bar">
        <button type="button" className="tpl-back" disabled={saving} onClick={goBack} aria-label="返回资产管理" title="返回资产管理">
          <AssetIcon name="back" />
        </button>
        <h1 id="tpl-title">通知设置</h1>
        <span className="tpl-save-meta" role="status">
          {dirty ? <span className="tpl-dirty">有未保存的修改</span> : savedAt ? `上次保存于 ${savedAt}` : "使用默认模板"}
        </span>
        <button type="button" className="btn primary tpl-save" disabled={locked} aria-busy={saving} onClick={() => void save()}>
          <AssetIcon name="check" />{saving ? "保存中…" : "保存模板"}
        </button>
      </header>

      {!groupReady && <div className="tpl-banner" role="status">
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true"><path d="M12 8v5M12 16.5h.01" /><circle cx="12" cy="12" r="9" /></svg>
        <span>钉钉群机器人尚未启用。可先保存模板，启用后再发送群通知。</span>
      </div>}
      {error && <p className="tpl-status tpl-status-error" role="alert">{error}</p>}

      <div className="tpl-grid">
        <section className="tpl-mid" aria-label="模板编辑">
          <div className="tpl-editor-head">
            <div className="tpl-switch" role="group" aria-label="通知模板">
              {(["loan", "overdue"] as const).map(key => <button type="button" key={key} className="tpl-card"
                disabled={saving} aria-pressed={key === selected} onClick={() => switchTemplate(key)}>
                <AssetIcon name={TEMPLATE_META[key].icon} />{TEMPLATE_META[key].name}
              </button>)}
            </div>
            <button type="button" className="tpl-restore" onClick={restoreDefault} disabled={locked || isDefault}
              title="恢复默认文案，保存后生效" aria-label="恢复默认">
              <AssetIcon name="reset" /><span>恢复默认</span>
            </button>
          </div>

          <div className="tpl-editor-content">
            <p className="tpl-rules">{isOverdue
              ? "每个工作日 17:00 检查组外借用，按以下频率在群内汇总超期设备并 @ 使用人。"
              : "组内协调和组外借用登记成功后，在资产管理群 @ 使用人。归还时不发通知。"}</p>
            {isOverdue && <fieldset className="tpl-frequency" disabled={locked}>
              <legend>提醒频率</legend>
              <div className="tpl-freqs">
                {FREQUENCY_OPTIONS.map(option => <div key={option.value} className={`tpl-freq${frequency.mode === option.value ? " on" : ""}`}>
                  <label>
                    <input type="radio" name="reminder-frequency" value={option.value} checked={frequency.mode === option.value}
                      onChange={() => setFrequency(current => current ? { ...current, mode: option.value } : current)} />
                    {option.label}
                  </label>
                  {option.value === "every_n" && <input className="tpl-freq-days" type="number" min={1} max={30} step={1} aria-label="每 N 天的天数"
                    value={frequency.n} disabled={frequency.mode !== "every_n"}
                    onChange={event => {
                      const value = Number.parseInt(event.target.value, 10);
                      setFrequency(current => current ? { ...current, n: Number.isFinite(value) ? value : 1 } : current);
                    }}
                    onBlur={() => setFrequency(current => current ? { ...current, n: Math.min(30, Math.max(1, current.n || 1)) } : current)} />}
                </div>)}
              </div>
              {errors.frequency && <p className="tpl-field-error" role="alert">{errors.frequency}</p>}
            </fieldset>}

            <div className="tpl-field">
              <div className="tpl-field-head">
                <label htmlFor="tpl-title-input">标题</label>
                <span className="tpl-counter">{countChars(content.title)} / {TITLE_MAX_LENGTH}</span>
              </div>
              <input id="tpl-title-input" className="tpl-input" maxLength={TITLE_MAX_LENGTH}
                value={content.title} disabled={locked} aria-invalid={errors.title ? true : undefined}
                aria-describedby={errors.title ? "tpl-title-error" : undefined}
                onChange={event => updateContent({ title: event.target.value })} />
              {errors.title && <p id="tpl-title-error" className="tpl-field-error" role="alert">{errors.title}</p>}
            </div>

            <div className="tpl-field">
              <div className="tpl-field-head">
                <label htmlFor="tpl-body-input">正文</label>
                <span className="tpl-md-tip">支持 Markdown</span>
                <span className="tpl-counter">{countChars(content.body)} / {BODY_MAX_LENGTH}</span>
              </div>
              <textarea ref={bodyRef} id="tpl-body-input" className="tpl-textarea"
                maxLength={BODY_MAX_LENGTH} value={content.body} disabled={locked}
                aria-invalid={errors.body ? true : undefined} aria-describedby={errors.body ? "tpl-body-error" : undefined}
                onChange={event => updateContent({ body: event.target.value })} />
              {errors.body && <p id="tpl-body-error" className="tpl-field-error" role="alert">{errors.body}</p>}
            </div>

            <div className="tpl-vars" role="group" aria-label="可用变量">
              <span>插入正文</span>
              {TEMPLATE_VARIABLES[selected].map(variable => <button type="button" className="tpl-var" key={variable}
                disabled={locked} onClick={() => insertVariable(variable)}>{variable}</button>)}
            </div>
          </div>
        </section>

        <aside className="tpl-right" aria-label="消息预览">
          <div className="tpl-preview-head">
            <h2>群消息预览</h2><span>示例数据</span>
          </div>
          <PreviewPanel template={selected} title={content.title} body={content.body} />
        </aside>
      </div>
    </div>

    {pending && <UnsavedDialog message="当前模板有未保存的改动，离开后这些内容会丢失。"
      onResume={() => setPending(undefined)} onDiscard={discardPending} />}
  </section>;
}

function PreviewPanel({ template, title, body }: {
  template: TemplateKey;
  title: string;
  body: string;
}) {
  const values: Record<string, string> = {
    品牌: SAMPLE.brand, 型号: SAMPLE.model, 使用人: "成员甲", 登记日期: SAMPLE.date,
    预计归还日期: SAMPLE.due, 提醒日期: SAMPLE.reminder,
  };
  const renderedTitle = substitute(title, values);
  const listVariable = "{{超期设备清单}}";
  const includeList = template === "overdue" && body.includes(listVariable);
  const parts = includeList ? body.split(listVariable) : [body];
  const before = parts[0] ?? "";
  const after = parts[1] ?? "";
  const atUsers = [...new Set(SAMPLE_GROUP.map(device => device.who))];
  return <>
    <div className="tpl-dt">
      <div className="tpl-dt-head">
        <span className="tpl-dt-avatar" aria-hidden="true">
          <svg viewBox="0 0 32 32" width="28" height="28" fill="none">
            <path d="M16 9V5M4 15v6m24-6v6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            <circle cx="16" cy="5" r="2.25" fill="currentColor" />
            <rect x="6" y="9" width="20" height="17" rx="6" fill="currentColor" />
            <path d="M12 16v2m8-2v2m-6 3a4 4 0 0 0 4 0" stroke="var(--asset-accent)" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </span>
        <span className="tpl-dt-who"><b>资产管理群</b><span>钉钉群机器人</span></span>
        <span className="tpl-dt-time">{template === "overdue" ? "17:00" : "18:24"}</span>
      </div>
      <div className="tpl-bubble">
        <div className="tpl-bubble-at">{template === "overdue" ? atUsers.map(user => `@${user}`).join(" ") : "@成员甲"}</div>
        <div className="tpl-bubble-title">{renderedTitle || "（标题为空）"}</div>
        <div className="tpl-bubble-text">{substitute(before, values).trim()}</div>
        {includeList && <div className="tpl-device-list">
          {SAMPLE_GROUP.map(device => <div className="tpl-device" key={`${device.who}-${device.name}`}>
            <span className="tpl-device-who">{device.who}</span>
            <span className="tpl-device-name">{device.name}</span>
            <span className="tpl-device-due">{device.due}</span>
            <span className="tpl-device-late">超期 {device.late} 天</span>
          </div>)}
        </div>}
        {substitute(after, values).trim() && <div className="tpl-bubble-text">{substitute(after, values).trim()}</div>}
        <div className="tpl-card-button">查看资产台账<AssetIcon name="arrow" /></div>
      </div>
    </div>
    <p className="tpl-privacy"><AssetIcon name="shield" />借用信息对群内所有人可见</p>
  </>;
}
