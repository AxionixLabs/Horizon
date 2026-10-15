import { exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import type { Config } from "../config.js";
import { InMemoryWeeklyReportRepository, type WeeklyReportRepository } from "./repository.js";
import { WeeklyReportService } from "./service.js";
import { WEEKLY_REPORT_GROUPS, WEEKLY_REPORT_POSITIONS } from "./types.js";
import { McpQueryError } from "../integrations/dingtalk-table-mcp.js";
import { startWeeklyReportScheduler, WEEKLY_REPORT_SCHEDULE, type WeeklyReportScheduler } from "./scheduler.js";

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

function page(): string {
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
.preview{margin-top:22px}.preview-head{display:flex;justify-content:space-between;align-items:flex-start;gap:15px;margin-bottom:18px}.preview h2{font-size:20px;margin:0}.period{font-size:12px;color:var(--muted);text-align:right}.table-wrap{overflow:auto;border:1px solid var(--line);border-radius:11px}.report-table{width:100%;min-width:1050px;border-collapse:collapse;table-layout:fixed}.report-table th,.report-table td{padding:11px 12px;border:1px solid var(--line);text-align:left;vertical-align:top;overflow-wrap:anywhere}.report-table th{background:#f0f5f1;color:var(--muted);font-size:12px;font-weight:700}.report-table th:nth-child(1){width:105px}.report-table th:nth-child(2){width:80px}.report-table th:nth-child(3){width:105px}.report-table th:nth-child(4){width:25%}.report-table th:nth-child(5){width:80px}.report-table th:nth-child(6){width:22%}.report-table th:nth-child(7){width:120px}.report-table td{font-size:13px}.report-table td.long{color:#476653}.empty{padding:18px;color:var(--muted)}.note{margin:15px 0 0;padding:13px 15px;border-radius:10px;background:#f4f8f4;color:var(--muted);font-size:12px}.note strong{color:var(--ink)}
@media(max-width:760px){main{padding-top:22px}.top{margin-bottom:32px}.hero{grid-template-columns:1fr;gap:16px}.grid{grid-template-columns:1fr}.field.full{grid-column:auto}.card{padding:18px}.preview-head{display:block}.period{text-align:left;margin-top:6px}.actions .button{flex:1 1 150px}}
</style></head><body><main>
<header class="top"><div class="brand">NEEWER<span>智能信息化部周报</span></div><a class="back" href="/">返回内容中心 ↗</a></header>
<section class="hero"><div><p class="eyebrow">WEEKLY REPORT WORKSPACE</p><h1>把任务表整理成周报。</h1><p>每个人填写自己的姓名和钉钉 MCP URL，再选择组别与职位。系统会按周报最新一期的实际起止日期读取任务，调用 AI 总结后逐条写回周报表。</p></div><aside class="hint"><strong>自动写回</strong>后台每 15 分钟检查一次，在本期最后一个工作日 17:30 按法定节假日和调休自动写回，不调用机器人通知。长期事项按原文保留。</aside></section>
<section class="card"><form id="profile"><div class="grid"><div class="field"><label for="name">姓名</label><input id="name" name="name" required maxlength="80" autocomplete="name" placeholder="请输入姓名"></div><div class="field"><label for="group">组别</label><select id="group" name="group">${groups}</select></div><div class="field"><label for="position">职位</label><select id="position" name="position">${positions}</select></div><div class="field full"><label for="url">个人 MCP URL</label><input id="url" name="url" type="url" required placeholder="https://mcp-gw.dingtalk.com/server/...?...key=..."><small class="saved">URL 只会通过加密连接保存到 RelayHub，不会显示在周报内容中。</small></div></div><div class="actions"><button class="button primary" id="save" type="submit">保存个人配置</button><button class="button" id="preview" type="button" disabled>读取并生成预览</button><button class="button" id="apply" type="button" disabled>确认写回本期周报</button></div><p id="status" class="status" role="status" aria-live="polite"></p><p id="saved" class="saved" hidden>当前配置：<code id="connection"></code></p></form></section>
<section class="card preview" id="preview-box" hidden><div class="preview-head"><div><p class="eyebrow">PREVIEW</p><h2>本期周报内容</h2></div><div class="period" id="period"></div></div><div class="table-wrap"><table class="report-table"><thead><tr><th>姓名</th><th>组别</th><th>职位</th><th>本周工作内容</th><th>进度</th><th>下周工作计划</th><th>计划完成时间</th></tr></thead><tbody id="rows"></tbody></table></div><div class="note" id="note"></div></section>
</main><script>
(() => {
  const form = document.querySelector('#profile');
  const save = document.querySelector('#save');
  const preview = document.querySelector('#preview');
  const apply = document.querySelector('#apply');
  const status = document.querySelector('#status');
  const saved = document.querySelector('#saved');
  const connection = document.querySelector('#connection');
  const box = document.querySelector('#preview-box');
  const rows = document.querySelector('#rows');
  const period = document.querySelector('#period');
  const note = document.querySelector('#note');
  let connectionId = '', runId = '';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const setStatus = (text, error = false) => { status.textContent = text; status.className = 'status' + (error ? ' error' : ''); };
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
  form.addEventListener('submit', async event => { event.preventDefault(); save.disabled = true; setStatus('正在保存并加密个人配置…'); try { const value = await request('/api/v1/weekly-reports/config', Object.fromEntries(new FormData(form))); connectionId = value.id; connection.textContent = connectionId; saved.hidden = false; preview.disabled = false; setStatus('配置已保存，可以生成预览。'); } catch (error) { setStatus(error.message, true); } finally { save.disabled = false; } });
  preview.addEventListener('click', async () => { preview.disabled = true; apply.disabled = true; setStatus('正在读取周报最新一期、任务表并调用 AI…'); try { const value = await request('/api/v1/weekly-reports/preview', { connectionId }); runId = value.runId || ''; render(value); apply.disabled = !runId; setStatus('预览已生成，请核对逐条内容后再写回。'); } catch (error) { setStatus(error.message, true); } finally { preview.disabled = false; } });
  apply.addEventListener('click', async () => { if (!runId) return; apply.disabled = true; setStatus('正在逐条写回周报表，请不要关闭页面…'); try { const value = await request('/api/v1/weekly-reports/apply', { connectionId, runId }); if (value.preview) render(value.preview); const current = value.preview?.current || {}; const periodText = current.start && current.end ? '（' + current.start + ' 至 ' + current.end + '）' : ''; setStatus('周报已写回' + periodText + '。'); } catch (error) { setStatus(error.message, true); apply.disabled = false; } });
})();
</script></body></html>`;
}

export function createWeeklyReportModule(config: Config, repository: WeeklyReportRepository = new InMemoryWeeklyReportRepository()): RelayModule {
  if (!config.weeklyReport) return { name: "weekly-reports", register() { return undefined; } };
  let service: WeeklyReportService;
  let scheduler: WeeklyReportScheduler | undefined;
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
    initialize({ events }) {
      scheduler = startWeeklyReportScheduler(config.notificationQueue, async () => {
        const results: Array<{ connectionId: string; result: unknown }> = [];
        const failures: string[] = [];
        for (const connection of await repository.listConnections()) {
          try { results.push({ connectionId: connection.id, result: await service.autoApply(connection.id) }); }
          catch (error) {
            failures.push(connection.id);
            console.error(JSON.stringify({ event: "weekly-report.automation.error", connectionId: connection.id,
              error: error instanceof Error ? error.message : "weekly report automation failed" }));
          }
        }
        if (failures.length) throw new Error(`weekly report automation failed for ${failures.length} connection(s)`);
        return JSON.stringify({ checked: results.length, results });
      });
    },
    register({ capabilities, events, http }) {
      service = new WeeklyReportService(config.weeklyReport!, repository,
        (input, signal) => capabilities.invoke("ai.text.generate", input, { signal }),
        event => events.publish(event), config.ai?.maxOutputTokens ?? 768);
      const api = async (operation: () => Promise<unknown>, success = 200) => {
        try { return { status: success, body: await operation() }; }
        catch (error) {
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
          contentSecurityPolicy: "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'", body: page() }) }),
        http.register({ id: "weekly-reports.configure", method: "POST", match: exactPath("/api/v1/weekly-reports/config"), handle: request => {
          const denied = guard(request, "configure", 10); return denied ?? api(() => service.configure(request.body), 201);
        } }),
        http.register({ id: "weekly-reports.preview", method: "POST", match: exactPath("/api/v1/weekly-reports/preview"), handle: request => {
          const denied = guard(request, "preview", 5); return denied ?? api(() => service.preview(connectionId(object(request.body).connectionId)));
        } }),
        http.register({ id: "weekly-reports.apply", method: "POST", match: exactPath("/api/v1/weekly-reports/apply"), handle: request => {
          const denied = guard(request, "apply", 5); return denied ?? api(() => { const value = object(request.body); return service.apply(connectionId(value.connectionId), typeof value.runId === "string" ? value.runId : undefined); }, 202);
        } }),
        http.register({ id: "weekly-reports.status", method: "GET", match: exactPath("/api/v1/weekly-reports/status"),
          handle: async () => ({ status: 200, body: { schedule: WEEKLY_REPORT_SCHEDULE,
            scheduler: await scheduler?.status() ?? { state: "starting" }, connections: (await repository.listConnections()).length } }) }),
      ];
      return async () => { await scheduler?.close(); cleanup.forEach(remove => remove()); };
    },
  };
}
