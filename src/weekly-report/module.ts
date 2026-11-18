import { exactPath } from "../core/http-routes.js";
import { shanghaiDateTime } from "../integrations/work-calendar.js";
import type { RelayModule } from "../core/module.js";
import type { Config } from "../config.js";
import { InMemoryWeeklyReportRepository, type WeeklyReportRepository } from "./repository.js";
import { WeeklyReportService } from "./service.js";
import { WEEKLY_REPORT_GROUPS, WEEKLY_REPORT_POSITIONS } from "./types.js";
import { McpQueryError } from "../integrations/dingtalk-table-mcp.js";
import { startWeeklyReportScheduler, WEEKLY_REPORT_SCHEDULE, type WeeklyReportJob, type WeeklyReportScheduler } from "./scheduler.js";
import { DingTalkQrLoginService } from "../dingtalk-mcp/qr.js";
import { DingTalkMcpSessionError } from "../dingtalk-mcp/session.js";
import type { WeeklyReportConnection, WeeklyReportMcpFailureEventPayload, WeeklyReportMcpStage } from "./types.js";

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("request body must be an object");
  return value as Record<string, unknown>;
}

function header(request: { headers: Readonly<Record<string, string | string[] | undefined>> }, name: string): string | undefined {
  const value = request.headers[name] ?? request.headers[name.toLowerCase()];
  return typeof value === "string" ? value : undefined;
}

function sameOrigin(request: { url: URL; headers: Readonly<Record<string, string | string[] | undefined>> }): boolean {
  const origin = header(request, "origin");
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    const host = header(request, "host");
    return !host || parsed.host.toLowerCase() === host.toLowerCase();
  } catch { return false; }
}

function requestKey(request: { remoteAddress?: string }): string {
  return request.remoteAddress?.replace(/^::ffff:/i, "") || "unknown";
}

function connectionId(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f-]{36}$/i.test(value)) throw new Error("connection id is invalid");
  return value;
}

function isMcpConnectionFailure(error: unknown): boolean {
  return error instanceof McpQueryError && error.message.startsWith("DingTalk MCP ");
}

function page(repairEnabled = false): string {
  const groups = WEEKLY_REPORT_GROUPS.map(value => `<option value="${value}">${value}</option>`).join("");
  const positions = WEEKLY_REPORT_POSITIONS.map(value => `<option value="${value}">${value}</option>`).join("");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#f5f7f4"><title>智能信息化部周报 · NEEWER</title>
<style>
:root{color-scheme:light;--ink:#1c2923;--muted:#66736b;--line:#dbe3dc;--soft:#f5f7f4;--card:#fff;--accent:#296d4e;--accent-soft:#e7f2eb;--danger:#a43b35}
*{box-sizing:border-box}body{margin:0;background:var(--soft);color:var(--ink);font:15px/1.65 system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif}
main{width:min(1120px,calc(100% - 32px));margin:0 auto;padding:34px 0 64px}.top{display:flex;justify-content:space-between;align-items:center;gap:20px;margin-bottom:44px}.brand{font-weight:750;letter-spacing:2px}.brand span{display:block;color:var(--muted);font-size:11px;letter-spacing:0;margin-top:2px}.back{color:var(--accent);text-decoration:none;font-size:13px}
.hero{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:34px;align-items:end;margin-bottom:26px}.eyebrow{margin:0 0 10px;color:var(--accent);font-size:11px;letter-spacing:2px;font-weight:700}.hero h1{font-size:clamp(28px,5vw,48px);line-height:1.2;letter-spacing:-1px;margin:0 0 12px}.hero p{margin:0;color:var(--muted);max-width:650px}
.hint{border:1px solid var(--line);border-radius:14px;padding:17px 18px;background:var(--card);font-size:12px;color:var(--muted)}.hint strong{display:block;color:var(--ink);margin-bottom:5px}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:24px;box-shadow:0 12px 35px #1935240b}.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}.field{display:grid;gap:6px}.field.full{grid-column:1/-1}.field label{font-size:12px;font-weight:650;color:var(--muted)}input,select,button{font:inherit}input,select{width:100%;border:1px solid #cdd8cf;border-radius:9px;background:#fff;color:var(--ink);padding:11px 12px;min-height:44px}input:focus,select:focus{outline:2px solid #9bc6ab;outline-offset:1px}.actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:20px}.button{border:1px solid var(--line);border-radius:9px;padding:10px 16px;cursor:pointer;background:#fff;color:var(--ink);min-height:44px}.button.primary{background:var(--accent);border-color:var(--accent);color:#fff}.button:disabled{opacity:.55;cursor:not-allowed}.status{min-height:24px;margin:14px 0 0;color:var(--muted);font-size:13px}.status.error{color:var(--danger)}.saved{margin-top:12px;font-size:12px;color:var(--muted)}.saved code{font-family:Consolas,monospace;color:var(--accent);overflow-wrap:anywhere}
.preview{margin-top:22px}.preview-head{display:flex;justify-content:space-between;align-items:flex-start;gap:15px;margin-bottom:18px}.preview h2{font-size:20px;margin:0}.period{font-size:12px;color:var(--muted);text-align:right}.table-wrap{overflow:auto;border:1px solid var(--line);border-radius:11px}.report-table{width:100%;min-width:1050px;border-collapse:collapse;table-layout:fixed}.report-table th,.report-table td{padding:11px 12px;border:1px solid var(--line);text-align:left;vertical-align:top;overflow-wrap:anywhere}.report-table th{background:#f0f5f1;color:var(--muted);font-size:12px;font-weight:700}.report-table th:nth-child(1){width:105px}.report-table th:nth-child(2){width:80px}.report-table th:nth-child(3){width:105px}.report-table th:nth-child(4){width:25%}.report-table th:nth-child(5){width:80px}.report-table th:nth-child(6){width:22%}.report-table th:nth-child(7){width:120px}.report-table td{font-size:13px}.report-table td.long{color:#476653}.empty{padding:18px;color:var(--muted)}.note{margin:15px 0 0;padding:13px 15px;border-radius:10px;background:#f4f8f4;color:var(--muted);font-size:12px}.note strong{color:var(--ink)}.repair{display:flex;align-items:center;gap:18px;margin-top:18px;padding:14px;border:1px dashed var(--line);border-radius:11px;background:#fbfdfb}.repair img{width:180px;height:180px;border-radius:8px;background:#fff}.repair[hidden]{display:none}.repair-copy{display:grid;gap:5px;color:var(--muted);font-size:12px}.repair-copy strong{color:var(--ink);font-size:14px}
@media(max-width:760px){main{padding-top:22px}.top{margin-bottom:32px}.hero{grid-template-columns:1fr;gap:16px}.grid{grid-template-columns:1fr}.field.full{grid-column:auto}.card{padding:18px}.preview-head{display:block}.period{text-align:left;margin-top:6px}.actions .button{flex:1 1 150px}}
</style></head><body><main>
<header class="top"><div class="brand">NEEWER<span>智能信息化部周报</span></div><a class="back" href="/management">返回测试工作台 ↗</a></header>
<section class="hero"><div><p class="eyebrow">WEEKLY REPORT WORKSPACE</p><h1>把任务表整理成周报。</h1><p>每个人填写自己的姓名和钉钉 MCP URL，再选择组别与职位。系统会按周报最新一期的实际起止日期读取任务，调用 AI 总结后逐条写回周报表。</p></div><aside class="hint"><strong>自动写回</strong>本期最后一个工作日 14:00 检查 MCP，16:30 按法定节假日和调休自动写回；每个阶段都会使用数据库中该人员保存的 MCP 连接读取数据。长期事项按原文保留。</aside></section>
<section class="card"><form id="profile"><div class="grid"><div class="field"><label for="name">姓名</label><input id="name" name="name" required maxlength="80" autocomplete="name" placeholder="请输入姓名"></div><div class="field"><label for="group">组别</label><select id="group" name="group">${groups}</select></div><div class="field"><label for="position">职位</label><select id="position" name="position">${positions}</select></div><div class="field full"><label for="url">个人 MCP URL</label><input id="url" name="url" type="url" required placeholder="https://mcp-gw.dingtalk.com/server/...?...key=..."><small class="saved">扫码成功后，最新 MCP URL 会回填到这里；钉钉返回昵称时会填入姓名，组别和职位仍需选择；保存配置时会加密写入 RelayHub。</small></div></div><div class="actions"><button class="button primary" id="save" type="submit">保存个人配置</button><button class="button" id="preview" type="button" disabled>读取并生成预览</button><button class="button" id="apply" type="button" disabled>确认写回本期周报</button><button class="button" id="repair" type="button" disabled>扫码更新 MCP</button></div><div class="repair" id="repair-box" hidden><img id="repair-qr" alt="钉钉登录二维码"><div class="repair-copy"><strong>扫码获取或更新 MCP</strong><span id="repair-status">请使用钉钉扫码，二维码 5 分钟内有效。</span></div></div><p id="status" class="status" role="status" aria-live="polite"></p><p id="saved" class="saved" hidden>当前配置：<code id="connection"></code></p></form></section>
<section class="card preview" id="preview-box" hidden><div class="preview-head"><div><p class="eyebrow">PREVIEW</p><h2>本期周报内容</h2></div><div class="period" id="period"></div></div><div class="table-wrap"><table class="report-table"><thead><tr><th>姓名</th><th>组别</th><th>职位</th><th>本周工作内容</th><th>进度</th><th>下周工作计划</th><th>计划完成时间</th></tr></thead><tbody id="rows"></tbody></table></div><div class="note" id="note"></div></section>
</main><script>
(() => {
  const form = document.querySelector('#profile');
  const save = document.querySelector('#save');
  const preview = document.querySelector('#preview');
  const apply = document.querySelector('#apply');
  const repair = document.querySelector('#repair');
  const name = document.querySelector('#name');
  const url = document.querySelector('#url');
  const repairBox = document.querySelector('#repair-box');
  const repairQr = document.querySelector('#repair-qr');
  const repairStatus = document.querySelector('#repair-status');
  const group = document.querySelector('#group');
  const position = document.querySelector('#position');
  const status = document.querySelector('#status');
  const saved = document.querySelector('#saved');
  const connection = document.querySelector('#connection');
  const box = document.querySelector('#preview-box');
  const rows = document.querySelector('#rows');
  const period = document.querySelector('#period');
  const note = document.querySelector('#note');
  let connectionId = '', runId = '', repairId = '', repairTimer = 0;
  const repairAvailable = ${repairEnabled ? "true" : "false"};
  const connectionIdPattern = /^[0-9a-f-]{36}$/i;
  repair.disabled = !repairAvailable;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const setStatus = (text, error = false) => { status.textContent = text; status.className = 'status' + (error ? ' error' : ''); };
  const setRepairStatus = text => { repairStatus.textContent = text; };
  const repairError = error => ({
    login_required: '钉钉扫码尚未完成或登录已失效，请重新扫码。',
    upstream_unavailable: '钉钉登录服务暂时不可用，请稍后重新扫码。',
    invalid_response: '钉钉返回的数据无法识别，请重新扫码。',
    'weekly report source unavailable': 'MCP 地址无法连接，请重新扫码获取最新地址。',
    'weekly report request failed': 'MCP 更新服务暂时不可用，请稍后重新扫码。',
  }[error?.message] || 'MCP 更新失败，请重新扫码。');
  const request = async (path, body) => {
    const response = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    let value = {}; try { value = await response.json(); } catch { value = { error: '服务返回了无效内容' }; }
    if (!response.ok) throw new Error(value.error || '请求失败，请稍后重试');
    return value;
  };
  const render = value => {
    const items = Array.isArray(value.items) ? value.items : [];
    rows.innerHTML = items.map(item => '<tr><td>' + escape(value.name) + '</td><td>' + escape(value.group) + '</td><td>' + escape(value.position) + '</td><td class="' + (item.longTerm ? 'long' : '') + '">' + escape(item.content) + '</td><td>' + escape(item.progress || '进行中') + '</td><td>' + escape(item.nextWeek ?? '') + '</td><td>' + escape(item.planDueDate ?? '') + '</td></tr>').join('') || '<tr><td class="empty" colspan="7">本期没有匹配到任务内容。</td></tr>';
    const current = value.current || {};
    period.textContent = current.start && current.end ? '统计范围：' + current.start + ' 至 ' + current.end : '';
    note.innerHTML = '<strong>统计：</strong>本周摘要 ' + items.filter(item => !item.longTerm).length + ' 条；长期事项 ' + items.filter(item => item.longTerm).length + ' 条<br><strong>下周计划：</strong>' + escape(value.nextWeek || '暂无') + '<br><strong>目标表：</strong>' + escape(value.targetTable?.name || '智能信息化部周报汇总');
    box.hidden = false;
  };
  form.addEventListener('submit', async event => { event.preventDefault(); save.disabled = true; setStatus('正在保存并加密个人配置…'); try { const value = await request('/api/v1/weekly-reports/config', { ...Object.fromEntries(new FormData(form)), ...(connectionId ? { id: connectionId } : {}) }); connectionId = value.id; window.localStorage.setItem('relayhub.weekly.connectionId', connectionId); connection.textContent = connectionId; saved.hidden = false; preview.disabled = false; repair.disabled = !repairAvailable; setStatus('配置已保存，可以生成预览。'); } catch (error) { setStatus(error.message, true); } finally { save.disabled = false; } });
  preview.addEventListener('click', async () => { preview.disabled = true; apply.disabled = true; setStatus('正在读取周报最新一期、任务表并调用 AI…'); try { const value = await request('/api/v1/weekly-reports/preview', { connectionId }); runId = value.runId || ''; render(value); apply.disabled = !runId; setStatus('预览已生成，请核对逐条内容后再写回。'); } catch (error) { setStatus(error.message, true); } finally { preview.disabled = false; } });
  apply.addEventListener('click', async () => { if (!runId) return; apply.disabled = true; setStatus('正在逐条写回周报表，请不要关闭页面…'); try { const value = await request('/api/v1/weekly-reports/apply', { connectionId, runId }); if (value.preview) render(value.preview); const current = value.preview?.current || {}; const periodText = current.start && current.end ? '（' + current.start + ' 至 ' + current.end + '）' : ''; setStatus('周报已写回' + periodText + '。'); } catch (error) { setStatus(error.message, true); apply.disabled = false; } });
  const pollRepair = async () => {
    if (!repairId) return;
    try {
      const value = await request('/api/v1/weekly-reports/mcp-repair/poll', { connectionId: connectionId || undefined, repairId });
      if (value.status === 'waiting' || value.status === 'scanned') {
        setRepairStatus(value.status === 'scanned' ? '已检测到扫码，正在获取 MCP 地址…' : '等待钉钉确认登录…');
        repairTimer = window.setTimeout(pollRepair, 2000); return;
      }
      repairId = '';
      repair.disabled = false;
      if (value.status === 'authenticated') { if (value.profile?.name && !name.value) name.value = value.profile.name; if (typeof value.url === 'string' && value.url) url.value = value.url; repairBox.hidden = true; preview.disabled = !connectionId; setRepairStatus(''); setStatus(connectionId ? 'MCP URL 已更新并回填，请点击“保存个人配置”后再读取预览。' : 'MCP URL 已回填，请补充组别和职位后点击“保存个人配置”。'); }
      else { setRepairStatus('二维码已过期或登录失败，请重新扫码。'); setStatus('MCP 连接更新失败，请重新扫码。', true); }
    } catch (error) { repairId = ''; repair.disabled = false; setRepairStatus(''); setStatus(repairError(error), true); }
  };
  repair.addEventListener('click', async () => {
    if (!repairAvailable) return;
    repair.disabled = true; setStatus('正在生成钉钉登录二维码…');
    try { const value = await request('/api/v1/weekly-reports/mcp-repair/start', { connectionId: connectionId || undefined }); repairId = value.repairId; repairQr.src = value.qrDataUrl; repairBox.hidden = false; setRepairStatus('请使用钉钉扫码，二维码 5 分钟内有效。'); setStatus('二维码已生成，等待扫码。'); pollRepair(); }
    catch (error) { repair.disabled = false; setStatus(error.message, true); }
  });
  const loadProfile = async (id, fromQuery) => {
    try {
      const response = await fetch('/api/v1/weekly-reports/config?connectionId=' + encodeURIComponent(id), { headers: { accept: 'application/json' } });
      let value = {}; try { value = await response.json(); } catch { value = { error: '服务返回了无效内容' }; }
      if (!response.ok) throw new Error(value.error || '用户配置加载失败');
      name.value = value.name || ''; group.value = value.group || group.value; position.value = value.position || position.value;
      setStatus(fromQuery ? '已载入链接对应的用户配置，可以读取预览或扫码更新 MCP。' : '已载入最近保存的配置，可以读取预览或扫码更新 MCP。');
    } catch (error) { setStatus(error.message, true); }
  };
  try {
    const queryId = new URLSearchParams(window.location.search).get('connectionId');
    const rememberedId = queryId && connectionIdPattern.test(queryId) ? queryId : window.localStorage.getItem('relayhub.weekly.connectionId');
    if (rememberedId && connectionIdPattern.test(rememberedId)) { connectionId = rememberedId; connection.textContent = connectionId; saved.hidden = false; preview.disabled = false; repair.disabled = !repairAvailable; void loadProfile(rememberedId, Boolean(queryId)); }
  } catch { /* local storage may be disabled; saving the form still works. */ }
})();
</script></body></html>`;
}

export function createWeeklyReportModule(config: Config, repository: WeeklyReportRepository = new InMemoryWeeklyReportRepository()): RelayModule {
  if (!config.weeklyReport) return { name: "weekly-reports", register() { return undefined; } };
  let service: WeeklyReportService;
  let scheduler: WeeklyReportScheduler | undefined;
  let qrLogin: DingTalkQrLoginService | undefined;
  const failureNotificationEnabled = Boolean(config.weeklyReport.notificationWebhookUrl && config.weeklyReport.contactMcpUrl);
  let publishFailureEvent: ((event: { id: string; type: "weekly_report_mcp_failure"; source: "dingtalk_table";
    occurredAt: string; dedupKey: string; payload: WeeklyReportMcpFailureEventPayload }) => Promise<void>) | undefined;
  const repairConnections = new Map<string, string | undefined>();
  const requestWindows = new Map<string, { startedAt: number; count: number }>();
  const guard = (request: { url: URL; headers: Readonly<Record<string, string | string[] | undefined>>; remoteAddress?: string }, operation: string, limit: number) => {
    if (!sameOrigin(request)) return { status: 403, body: { error: "Cross-origin weekly report requests are not allowed" } } as const;
    const now = Date.now();
    for (const [key, value] of requestWindows) if (now - value.startedAt >= 60_000) requestWindows.delete(key);
    const key = `${requestKey(request)}:${operation}`;
    const current = requestWindows.get(key);
    if (!current || now - current.startedAt >= 60_000) {
      requestWindows.set(key, { startedAt: now, count: 1 });
      return undefined;
    }
    if (current.count >= limit) return { status: 429, body: { error: "Too many weekly report requests; retry later" } } as const;
    current.count += 1;
    return undefined;
  };
  return {
    name: "weekly-reports",
    initialize() {
      const notifyMcpFailure = async (connection: WeeklyReportConnection, stage: WeeklyReportMcpStage): Promise<void> => {
        if (!failureNotificationEnabled) return;
        try {
          const failure = await repository.beginMcpFailure(connection.id, "connection_unavailable", stage, new Date().toISOString());
          if (!failure.shouldNotify) return;
          const eventId = `weekly-report-mcp-${connection.id}-${stage}-${failure.startedAt.replace(/[^0-9A-Za-z]/g, "")}`;
          if (!publishFailureEvent) throw new Error("weekly report notification event bus is unavailable");
          await publishFailureEvent({ id: eventId, type: "weekly_report_mcp_failure", source: "dingtalk_table",
            occurredAt: new Date().toISOString(), dedupKey: eventId,
            payload: { connectionId: connection.id, name: connection.name, failureStartedAt: failure.startedAt, stage } });
          await repository.markMcpFailureNotified(connection.id, "connection_unavailable", stage, new Date().toISOString());
        } catch (notificationError) {
          console.error(JSON.stringify({ event: "weekly-report.mcp-failure-notification.error", connectionId: connection.id, stage,
            error: notificationError instanceof Error ? notificationError.message : "notification failed" }));
        }
      };
      const stageForJob = (job: WeeklyReportJob): WeeklyReportMcpStage => {
        if (job.stage) return job.stage;
        return shanghaiDateTime(new Date()).slice(11, 16) >= "16:30" ? "writeback_1630" : "check_14";
      };
      scheduler = startWeeklyReportScheduler(config.notificationQueue, async (job) => {
        const results: Array<{ connectionId: string; result: unknown }> = [];
        const failures: string[] = [];
        for (const connection of await repository.listConnections()) {
          try {
            const result = await service.autoApply(connection.id, job.stage);
            results.push({ connectionId: connection.id, result });
            if (result.status === "mcp_unavailable" || result.status === "manual_required") await notifyMcpFailure(connection, result.stage);
          }
          catch (error) {
            failures.push(connection.id);
            if (failureNotificationEnabled && isMcpConnectionFailure(error)) {
              await notifyMcpFailure(connection, stageForJob(job));
            }
            console.error(JSON.stringify({ event: "weekly-report.automation.error", connectionId: connection.id,
              error: error instanceof Error ? error.message : "weekly report automation failed" }));
          }
        }
        if (failures.length) throw new Error(`weekly report automation failed for ${failures.length} connection(s)`);
        return JSON.stringify({ checked: results.length, results });
      });
    },
    register({ capabilities, events, http }) {
      publishFailureEvent = event => events.publish(event);
      service = new WeeklyReportService(config.weeklyReport!, repository,
        (input, signal) => capabilities.invoke("ai.text.generate", input, { signal }),
        event => events.publish(event), config.ai?.maxOutputTokens ?? 768);
      qrLogin = config.dingTalkMcpSession ? new DingTalkQrLoginService(config.dingTalkMcpSession) : undefined;
      const api = async (operation: () => Promise<unknown>, success = 200) => {
        try { return { status: success, body: await operation() }; }
        catch (error) {
          if (error instanceof DingTalkMcpSessionError) {
            return { status: error.code === "login_required" ? 409 : 503, body: { error: error.code } };
          }
          if (error instanceof McpQueryError) return { status: 502, body: { error: "weekly report source unavailable" } };
          const message = error instanceof Error ? error.message : "weekly report request failed";
          if (/required|invalid|object|connection id|run does not/.test(message)) return { status: 400, body: { error: message } };
          if (/not found|disabled/.test(message)) return { status: 404, body: { error: message } };
          if (/AI/.test(message)) return { status: 503, body: { error: "weekly report AI summary unavailable" } };
          return { status: 503, body: { error: "weekly report request failed" } };
        }
      };
      const cleanup = [
        capabilities.register({ name: "weekly-reports.status", description: "Read the durable weekly report automation status.", access: "read",
          inputSchema: { type: "object", additionalProperties: false }, execute: async () => ({ schedule: WEEKLY_REPORT_SCHEDULE,
            scheduler: await scheduler?.status() ?? { state: "starting" }, connections: (await repository.listConnections()).length }) }),
        capabilities.register({ name: "weekly-reports.configure", description: "Store one user's encrypted DingTalk MCP connection and report selection.", access: "action",
          inputSchema: { type: "object", required: ["name", "url", "group", "position"], additionalProperties: false }, execute: input => service.configure(input) }),
        capabilities.register({ name: "weekly-reports.preview", description: "Read current and previous workweek data and generate a fresh AI weekly report preview.", access: "action",
          inputSchema: { type: "object", required: ["connectionId"], additionalProperties: false }, execute: input => service.preview(connectionId(object(input).connectionId)) }),
        capabilities.register({ name: "weekly-reports.apply", description: "Write a frozen AI weekly report preview back to the DingTalk table.", access: "action",
          inputSchema: { type: "object", required: ["connectionId"], additionalProperties: false }, execute: input => { const value = object(input); return service.apply(connectionId(value.connectionId), typeof value.runId === "string" ? value.runId : undefined); } }),
        http.register({ id: "weekly-reports.page", method: "GET", match: exactPath("/weekly-reports"), handle: () => ({ status: 200, contentType: "text/html" as const,
          contentSecurityPolicy: "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'", body: page(Boolean(config.dingTalkMcpSession)) }) }),
        http.register({ id: "weekly-reports.configure", method: "POST", match: exactPath("/api/v1/weekly-reports/config"), handle: request => {
          const denied = guard(request, "configure", 10); return denied ?? api(() => service.configure(request.body), 201);
        } }),
        http.register({ id: "weekly-reports.profile", method: "GET", match: exactPath("/api/v1/weekly-reports/config"), handle: request => {
          const denied = guard(request, "profile", 20); return denied ?? api(() => service.profile(connectionId(request.url.searchParams.get("connectionId"))));
        } }),
        http.register({ id: "weekly-reports.preview", method: "POST", match: exactPath("/api/v1/weekly-reports/preview"), handle: request => {
          const denied = guard(request, "preview", 5); return denied ?? api(() => service.preview(connectionId(object(request.body).connectionId)));
        } }),
        http.register({ id: "weekly-reports.apply", method: "POST", match: exactPath("/api/v1/weekly-reports/apply"), handle: request => {
          const denied = guard(request, "apply", 5); return denied ?? api(() => { const value = object(request.body); return service.apply(connectionId(value.connectionId), typeof value.runId === "string" ? value.runId : undefined); }, 202);
        } }),
        http.register({ id: "weekly-reports.mcp-repair-start", method: "POST", match: exactPath("/api/v1/weekly-reports/mcp-repair/start"), handle: request => {
          const denied = guard(request, "mcp-repair-start", 3); return denied ?? api(async () => {
            if (!qrLogin) throw new Error("MCP repair is not configured");
            const value = object(request.body);
            const id = value.connectionId === undefined ? undefined : connectionId(value.connectionId);
            if (id && !await repository.getConnection(id)) throw new Error("weekly report connection was not found");
            const qr = await qrLogin.start();
            repairConnections.set(qr.id, id);
            return { repairId: qr.id, qrDataUrl: qr.qrDataUrl, expiresAt: qr.expiresAt };
          });
        } }),
        http.register({ id: "weekly-reports.mcp-repair-poll", method: "POST", match: exactPath("/api/v1/weekly-reports/mcp-repair/poll"), handle: request => {
          const denied = guard(request, "mcp-repair-poll", 90); return denied ?? api(async () => {
            if (!qrLogin) throw new Error("MCP repair is not configured");
            const value = object(request.body);
            const id = value.connectionId === undefined ? undefined : connectionId(value.connectionId);
            if (typeof value.repairId !== "string" || !/^[0-9a-f-]{36}$/i.test(value.repairId)) throw new Error("repair id is invalid");
            if (!repairConnections.has(value.repairId) || repairConnections.get(value.repairId) !== id) throw new Error("repair session does not belong to connection");
            const snapshot = await qrLogin.poll(value.repairId);
            if (snapshot.status === "authenticated") {
              if (!snapshot.endpoint) throw new DingTalkMcpSessionError("invalid_response");
              repairConnections.delete(value.repairId);
              const profile = snapshot.profile;
              if (!id) {
                const url = await service.verifyMcpConnectionUrl(snapshot.endpoint.url);
                return { status: "authenticated", expiresAt: snapshot.expiresAt, url, ...(profile ? { profile } : {}) };
              }
              const connection = await service.replaceConnectionUrl(id, snapshot.endpoint.url);
              return { status: "authenticated", expiresAt: snapshot.expiresAt, connectionId: connection.id, url: snapshot.endpoint.url,
                ...(profile ? { profile } : {}) };
            }
            if (snapshot.status === "failed" || snapshot.status === "expired") repairConnections.delete(value.repairId);
            return { status: snapshot.status, expiresAt: snapshot.expiresAt, ...(snapshot.error ? { error: snapshot.error } : {}) };
          });
        } }),
        http.register({ id: "weekly-reports.status", method: "GET", match: exactPath("/api/v1/weekly-reports/status"),
          handle: async () => ({ status: 200, body: { schedule: WEEKLY_REPORT_SCHEDULE,
            scheduler: await scheduler?.status() ?? { state: "starting" }, connections: (await repository.listConnections()).length } }) }),
      ];
      return async () => { await scheduler?.close(); qrLogin?.close(); repairConnections.clear(); cleanup.forEach(remove => remove()); };
    },
  };
}
