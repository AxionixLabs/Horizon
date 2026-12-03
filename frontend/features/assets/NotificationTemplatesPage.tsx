import { PLATFORM_BRAND } from "../../../src/branding.js";
import { useEffect, useRef, useState } from "react";
import { useFeedback } from "../../shared/FeedbackProvider.js";
import { useBeforeUnload } from "../../shared/useBeforeUnload.js";
import { formatSavedAt } from "./assets-model.js";
import {
  BODY_MAX_LENGTH, DEFAULT_NOTIFICATION_SETTINGS, FREQUENCY_OPTIONS, TITLE_MAX_LENGTH, TEMPLATE_VARIABLES,
  loadNotificationSettings, missingVariables, saveNotificationTemplate, titleListVariables,
  type NotificationSettings, type ReminderFrequencyMode, type TemplateContent, type TemplateKey,
} from "./phone-loan-api.js";
import { UnsavedDialog } from "./UnsavedDialog.js";
import "./notification-templates.css";

const TEMPLATE_META: Record<TemplateKey, { name: string; tags: string[] }> = {
  loan: { name: "借出", tags: ["单聊"] },
  overdue: { name: "超期", tags: ["单聊", "群聊"] },
};

const SAMPLE = { brand: "小米", model: "小米 14 Pro", date: "2026-12-01", due: "2026-12-05", reminder: "2026-12-01" };

const SAMPLE_PERSONAL = [
  { who: "成员甲", name: "小米 14 Pro", due: "2026-11-29", late: 2 },
  { who: "成员甲", name: "测试手机 A", due: "2026-11-30", late: 1 },
];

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
  const [preview, setPreview] = useState<"single" | "group">("single");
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
    element.style.height = `${Math.max(260, element.scrollHeight)}px`;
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
    guard(() => { setSelected(key); setPreview("single"); setErrors({}); });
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
    updateContent({ body: content.body.slice(0, start) + variable + content.body.slice(end) });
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

  if (loading) return <section className="tpl-page" aria-busy="true"><div className="tpl-wrap" role="status" aria-label="正在读取通知模板">
    <div className="tpl-topbar"><div className="tpl-bar">
      <span className="tpl-sk-bar" style={{ width: 112 }} /><span className="tpl-sk-bar" style={{ width: 122 }} /><span className="tpl-sk-bar" style={{ width: 210, marginLeft: "auto" }} />
    </div></div>
    <div className="tpl-grid">
      <div className="tpl-sk-block" style={{ height: 108 }} /><div className="tpl-sk-block" style={{ height: 420 }} /><div className="tpl-sk-block" style={{ height: 360 }} />
    </div>
  </div></section>;
  if (!settings || !drafts || !frequency || !content) {
    return <section className="tpl-page">
      <div className="tpl-status tpl-status-error" role="alert">
        <p>{error || "通知模板读取失败"}</p>
        <button type="button" className="btn" onClick={() => setReloadKey(key => key + 1)}>重试</button>
      </div>
    </section>;
  }

  const savedAt = formatSavedAt(savedContent?.updatedAt);
  const groupReady = settings.channel.groupReady;

  return <section className="tpl-page" aria-labelledby="tpl-title">
    <div className="tpl-wrap">
      <div className="tpl-topbar">
        <div className="tpl-bar">
          <button type="button" className="tpl-back" onClick={goBack}>
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
            返回资产管理
          </button>
          <h1 id="tpl-title">配置通知消息</h1>
          <div className="tpl-bar-right">
            <span className="tpl-save-meta">{savedAt ? <>最近保存 {savedAt} <span className="tpl-tag ok">已生效</span></> : "尚未保存"}</span>
            <button type="button" className="btn primary" disabled={saving || !settings.canManage} aria-busy={saving} onClick={() => void save()}>{saving ? "保存中…" : "保存模板"}</button>
          </div>
        </div>
      </div>

      {isOverdue && !groupReady && <div className="tpl-banner" role="status">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 9v4M12 17h.01" /><circle cx="12" cy="12" r="9" /></svg>
        <div><b>群消息渠道待接入。</b>单聊提醒照常发送；群超期汇总在群通道接入后自动启用，当前配置会保留并继续生效。</div>
      </div>}

      {error && <p className="tpl-status tpl-status-error" role="alert">{error}</p>}

      <div className="tpl-grid">
        <aside className="tpl-left" aria-label="通知模板">
          {(["loan", "overdue"] as const).map(key => {
            const meta = TEMPLATE_META[key];
            const isDefault = drafts && DEFAULT_NOTIFICATION_SETTINGS.templates[key].title === drafts[key].title
              && DEFAULT_NOTIFICATION_SETTINGS.templates[key].body === drafts[key].body;
            return <button type="button" key={key} className={`tpl-card${key === selected ? " on" : ""}`}
              aria-pressed={key === selected} onClick={() => switchTemplate(key)}>
              <span className="tpl-card-name">{meta.name}</span>
              <span className="tpl-card-tags">{meta.tags.map(tag => <span className="tpl-tag" key={tag}>{tag}</span>)}<span className="tpl-tag">{isDefault ? "默认" : "自定义"}</span></span>
            </button>;
          })}
          <p className="tpl-left-note">归还流程不发送通知；超期提醒同时发送单聊与群消息。</p>
        </aside>

        <section className="tpl-mid" aria-label="模板编辑">
          <div className="tpl-rules">
            <div className="tpl-rule"><span className="tpl-rule-key">触发时机</span><span className="tpl-rule-value">{isOverdue
              ? "工作日 17:00 定时检查，命中提醒频率时发送"
              : "登记借出成功（组内协调与组外借用均触发）"}</span></div>
            <div className="tpl-rule"><span className="tpl-rule-key">渠道</span><span className="tpl-rule-value">{isOverdue
              ? "单聊：企业应用机器人 · 群聊：群消息通道"
              : "企业应用机器人 → 钉钉单聊"}</span></div>
            <div className="tpl-rule"><span className="tpl-rule-key">收件人</span><span className="tpl-rule-value">{isOverdue ? "使用人 / 资产管理群" : "使用人"}</span></div>
            {isOverdue
              ? <div className="tpl-rule"><span className="tpl-rule-key">提醒频率</span>
                <div className="tpl-rule-value">
                  <div className="tpl-freqs" role="radiogroup" aria-label="提醒频率">
                    {FREQUENCY_OPTIONS.map(option => <label key={option.value} className={`tpl-freq${frequency.mode === option.value ? " on" : ""}`}>
                      <input type="radio" name="reminder-frequency" value={option.value} checked={frequency.mode === option.value}
                        disabled={saving || !settings.canManage} onChange={() => setFrequency(current => current ? { ...current, mode: option.value } : current)} />
                      <span className="tpl-freq-label">{option.label}</span>
                      {option.value === "every_n" && <input className="tpl-freq-days" type="number" min={1} max={30} step={1} aria-label="每 N 天的天数"
                        value={frequency.n} disabled={frequency.mode !== "every_n" || saving || !settings.canManage}
                        onClick={() => { if (frequency.mode !== "every_n") setFrequency(current => current ? { ...current, mode: "every_n" } : current); }}
                        onChange={event => {
                          const value = Number.parseInt(event.target.value, 10);
                          setFrequency(current => current ? { ...current, n: Number.isFinite(value) ? value : 1 } : current);
                        }}
                        onBlur={() => setFrequency(current => current ? { ...current, n: Math.min(30, Math.max(1, current.n || 1)) } : current)} />}
                    </label>)}
                  </div>
                  {errors.frequency && <p className="tpl-field-error" role="alert">{errors.frequency}</p>}
                </div></div>
              : <div className="tpl-rule lock"><span className="tpl-rule-key">提醒频率</span><span className="tpl-rule-value">{frequency.mode === "off" ? "关闭" : frequency.mode === "every_n" ? `每 ${frequency.n} 天` : FREQUENCY_OPTIONS.find(option => option.value === frequency.mode)?.label}</span></div>}
          </div>
          {!isOverdue && <p className="tpl-rule-hint">仅超期模板可改，修改后全局生效</p>}

          <div className="tpl-field">
            <div className="tpl-field-head">
              <label htmlFor="tpl-title-input">标题</label>
              {dirty && <span className="tpl-unsaved-dot" title="未保存" aria-label="未保存" />}
              <span className="tpl-counter">{countChars(content.title)} / {TITLE_MAX_LENGTH}</span>
            </div>
            <input id="tpl-title-input" className={`tpl-input${errors.title ? " invalid" : ""}`} maxLength={TITLE_MAX_LENGTH}
              value={content.title} disabled={saving || !settings.canManage} aria-invalid={errors.title ? true : undefined}
              onChange={event => updateContent({ title: event.target.value })} />
            {errors.title && <p className="tpl-field-error" role="alert">{errors.title}</p>}
          </div>

          <div className="tpl-field">
            <div className="tpl-field-head">
              <label htmlFor="tpl-body-input">正文</label>
              <span className="tpl-md-tip">Markdown</span>
              <span className="tpl-counter">{countChars(content.body)} / {BODY_MAX_LENGTH}</span>
            </div>
            <div className="tpl-textarea-wrap">
              <textarea ref={bodyRef} id="tpl-body-input" className={`tpl-textarea${errors.body ? " invalid" : ""}`}
                maxLength={BODY_MAX_LENGTH} value={content.body} disabled={saving || !settings.canManage}
                aria-invalid={errors.body ? true : undefined} onChange={event => updateContent({ body: event.target.value })} />
              <span className="tpl-md-badge">Markdown</span>
            </div>
            {errors.body && <p className="tpl-field-error" role="alert">{errors.body}</p>}
          </div>

          <div className="tpl-vars" aria-label="可用变量">
            {TEMPLATE_VARIABLES[selected].map(variable => <button type="button" className="tpl-var" key={variable}
              disabled={saving || !settings.canManage} onClick={() => insertVariable(variable)}>{variable}</button>)}
          </div>

          <div className="tpl-foot">
            <button type="button" className="btn" disabled={saving || !settings.canManage} onClick={restoreDefault}>恢复默认</button>
          </div>
        </section>

        <aside className="tpl-right" aria-label="消息预览">
          <p className="tpl-sample"><b>示例数据</b>{isOverdue
            ? (preview === "single" ? "成员甲 · 2 台超期设备 · 2026-12-01" : "3 位使用人 · 5 台超期设备 · 2026-12-01")
            : "小米 14 Pro · 成员甲 · 2026-12-01"}</p>
          {isOverdue && <div className="tpl-preview-tabs" role="tablist" aria-label="预览渠道">
            <button type="button" role="tab" aria-selected={preview === "single"} onClick={() => setPreview("single")}>单聊</button>
            <button type="button" role="tab" aria-selected={preview === "group"} onClick={() => setPreview("group")}>群聊</button>
          </div>}
          <PreviewPanel template={selected} title={content.title} body={content.body} channel={preview} groupReady={groupReady} />
        </aside>
      </div>
    </div>

    {pending && <UnsavedDialog message="当前模板有未保存的改动，离开后这些内容会丢失。"
      onResume={() => setPending(undefined)} onDiscard={discardPending} />}
  </section>;
}

function PreviewPanel({ template, title, body, channel, groupReady }: {
  template: TemplateKey;
  title: string;
  body: string;
  channel: "single" | "group";
  groupReady: boolean;
}) {
  const single = channel === "single";
  const values: Record<string, string> = {
    品牌: SAMPLE.brand, 型号: SAMPLE.model, 登记日期: SAMPLE.date, 预计归还日期: SAMPLE.due, 提醒日期: SAMPLE.reminder,
  };
  const renderedTitle = substitute(title, values);
  const listVariable = "{{超期设备清单}}";
  const includeList = template === "overdue" && body.includes(listVariable);
  const parts = includeList ? body.split(listVariable) : [body];
  const before = parts[0] ?? "";
  const after = parts[1] ?? "";
  const devices = single ? SAMPLE_PERSONAL : SAMPLE_GROUP;
  return <>
    <div className="tpl-dt">
      <div className="tpl-dt-head">
        <span className="tpl-dt-avatar">{single ? "资" : "群"}</span>
        <span className="tpl-dt-who"><b>{single ? `${PLATFORM_BRAND.name} 资产助手` : "资产管理群"}</b><span>{single ? "企业应用机器人" : "群消息通道"}</span></span>
        <span className="tpl-dt-time">{template === "overdue" ? "17:00" : "18:24"}</span>
      </div>
      <div className="tpl-bubble">
        <div className="tpl-bubble-title">{renderedTitle || "（标题为空）"}</div>
        <div className="tpl-bubble-text">{substitute(before, values).trim()}</div>
        {includeList && <div className="tpl-device-list">
          {devices.map(device => <div className="tpl-device" key={`${device.who}-${device.name}`}>
            {!single && <span className="tpl-device-who">{device.who}</span>}
            <span className="tpl-device-name">{device.name}</span>
            <span className="tpl-device-due">{device.due}</span>
            <span className="tpl-device-late">超期 {device.late} 天</span>
          </div>)}
        </div>}
        {substitute(after, values).trim() && <div className="tpl-bubble-text">{substitute(after, values).trim()}</div>}
        {single
          ? <div className="tpl-link-row"><span>查看资产台账</span>
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6" /></svg></div>
          : <div className="tpl-card-button">查看资产台账</div>}
      </div>
    </div>
    <p className={`tpl-preview-note${template === "overdue" && !single && !groupReady ? " warn" : ""}`}>{template === "overdue"
      ? (single ? "只展示该使用人名下的超期设备，每人一份。" : groupReady ? "群内展示当次全部超期设备。" : "群消息渠道待接入，接入后按当前模板自动发送；群内展示当次全部超期设备。")
      : "预览使用虚构的设备与人员，仅渲染画面，不代表实际送达结果。"}</p>
  </>;
}
