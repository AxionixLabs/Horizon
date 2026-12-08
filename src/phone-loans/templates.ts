import { PhoneLoanError } from "./errors.js";

export const NOTIFICATION_TEMPLATE_KEYS = ["loan", "overdue"] as const;
export type NotificationTemplateKey = typeof NOTIFICATION_TEMPLATE_KEYS[number];

export const OVERDUE_FREQUENCY_MODES = ["off", "every_n", "once", "biweekly"] as const;
export type OverdueFrequencyMode = typeof OVERDUE_FREQUENCY_MODES[number];

export interface OverdueFrequency {
  mode: OverdueFrequencyMode;
  /** 每 N 天的 N；始终返回，默认 3。 */
  n: number;
}

export interface NotificationTemplate {
  key: NotificationTemplateKey;
  title: string;
  body: string;
  updatedAt?: string;
  updatedBy?: string;
}

export const DEFAULT_OVERDUE_FREQUENCY: OverdueFrequency = { mode: "off", n: 3 };

const BORROW_SINGLE_VARIABLES = ["品牌", "型号", "使用人", "登记日期", "预计归还日期"] as const;
const BORROW_REQUIRED_VARIABLES = ["品牌", "型号", "登记日期", "预计归还日期"] as const;
const OVERDUE_SINGLE_VARIABLES = ["提醒日期"] as const;
const LIST_VARIABLE = "超期设备清单";
const MAX_TITLE_CHARS = 60;
const MAX_BODY_CHARS = 2_000;
const VARIABLE_PATTERN = /\{\{\s*([^{}]+?)\s*\}\}/g;

const DEFAULT_LOAN: Pick<NotificationTemplate, "title" | "body"> = {
  title: "设备借出 · {{品牌}} {{型号}}",
  body: "已于 {{登记日期}} 登记借出 {{品牌}} {{型号}}，使用人：{{使用人}}，预计归还日期：{{预计归还日期}}。",
};

const DEFAULT_OVERDUE: Pick<NotificationTemplate, "title" | "body"> = {
  title: "超期提醒 · {{提醒日期}}",
  body: "截至 {{提醒日期}}，以下设备已超期，请尽快归还：\n{{超期设备清单}}",
};

export function isNotificationTemplateKey(value: string): value is NotificationTemplateKey {
  return (NOTIFICATION_TEMPLATE_KEYS as readonly string[]).includes(value);
}

export function isOverdueFrequencyMode(value: string): value is OverdueFrequencyMode {
  return (OVERDUE_FREQUENCY_MODES as readonly string[]).includes(value);
}

export function defaultNotificationTemplate(key: NotificationTemplateKey): NotificationTemplate {
  const draft = key === "loan" ? DEFAULT_LOAN : DEFAULT_OVERDUE;
  return { key, ...draft };
}

function invalid(message: string): PhoneLoanError {
  return new PhoneLoanError("invalid", message);
}

function charCount(value: string): number {
  return [...value].length;
}

function variablesIn(value: string): string[] {
  return [...value.matchAll(VARIABLE_PATTERN)].map(match => match[1]!.trim());
}

function singleVariables(key: NotificationTemplateKey): readonly string[] {
  return key === "loan" ? BORROW_SINGLE_VARIABLES : OVERDUE_SINGLE_VARIABLES;
}

function requiredBodyVariables(key: NotificationTemplateKey): readonly string[] {
  return key === "loan" ? BORROW_REQUIRED_VARIABLES : [LIST_VARIABLE, ...OVERDUE_SINGLE_VARIABLES];
}

function requiredText(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw invalid(`${label}不能为空`);
  return value.trim();
}

/** 校验并标准化 P02 提交的模板内容；缺变量、超长、标题写清单变量都拒绝。 */
export function normalizeNotificationTemplate(key: NotificationTemplateKey,
  input: Record<string, unknown>): Pick<NotificationTemplate, "title" | "body"> {
  const title = requiredText(input.title, "通知标题");
  const body = requiredText(input.body, "通知正文");
  if (charCount(title) > MAX_TITLE_CHARS) throw invalid(`通知标题不能超过 ${MAX_TITLE_CHARS} 个字符`);
  if (charCount(body) > MAX_BODY_CHARS) throw invalid(`通知正文不能超过 ${MAX_BODY_CHARS} 个字符`);

  const singles = singleVariables(key);
  for (const variable of variablesIn(title)) {
    if (variable === LIST_VARIABLE) throw invalid("设备清单变量只能用在正文");
    if (!singles.includes(variable)) throw invalid(`标题不支持变量 ${variable}`);
  }
  const allowed = new Set([...singles, ...(key === "overdue" ? [LIST_VARIABLE] : [])]);
  for (const variable of variablesIn(body)) {
    if (!allowed.has(variable)) throw invalid(`正文不支持变量 ${variable}`);
  }
  const present = new Set(variablesIn(body));
  for (const variable of requiredBodyVariables(key)) {
    if (!present.has(variable)) throw invalid(`正文缺少变量 ${variable}`);
  }
  return { title, body };
}

/** 只校验超期模板附带的全局频率；非法值拒绝，缺省为关闭 + 3 天。 */
export function normalizeOverdueFrequency(value: unknown): OverdueFrequency {
  if (value === undefined || value === null) return { ...DEFAULT_OVERDUE_FREQUENCY };
  if (typeof value !== "object" || Array.isArray(value)) throw invalid("超期提醒频率无效");
  const input = value as { mode?: unknown; n?: unknown };
  const mode = input.mode;
  if (mode !== undefined && (typeof mode !== "string" || !isOverdueFrequencyMode(mode))) {
    throw invalid("超期提醒频率无效");
  }
  const resolved = (mode ?? "off") as OverdueFrequencyMode;
  const raw = input.n === undefined || input.n === null ? 3 : input.n;
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 1 || raw > 30) {
    throw invalid("每 N 天的 N 必须是 1 到 30 的整数");
  }
  return { mode: resolved, n: raw };
}

export function escapeMarkdown(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .replace(/[&<>]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]!)
    .replace(/[\\`*_\[\]()!~{}]/g, "\\$&");
}

/** 只替换单个值变量；清单变量由通知渲染器单独处理。 */
export function renderNotificationText(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(VARIABLE_PATTERN, (_match, name: string) => values[name.trim()] ?? "—");
}
