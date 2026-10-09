import { exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import type { Config } from "../config.js";
import { InMemoryWeeklyReportRepository, type WeeklyReportRepository } from "./repository.js";
import { WeeklyReportService } from "./service.js";
import { WEEKLY_REPORT_GROUPS, WEEKLY_REPORT_POSITIONS } from "./types.js";
import { McpQueryError } from "../task-sync/mcp.js";
import { startWeeklyReportScheduler, WEEKLY_REPORT_SCHEDULE, type WeeklyReportScheduler } from "./scheduler.js";

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("request body must be an object");
  return value as Record<string, unknown>;
}

function connectionId(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f-]{36}$/i.test(value)) throw new Error("connection id is invalid");
  return value;
}

function page(): string {
  const groups = WEEKLY_REPORT_GROUPS.map(value => `<option value="${value}">${value}</option>`).join("");
  const positions = WEEKLY_REPORT_POSITIONS.map(value => `<option value="${value}">${value}</option>`).join("");
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>智能信息化部周报</title>
<style>body{font-family:system-ui,sans-serif;max-width:1100px;margin:40px auto;padding:0 20px;color:#222}label{display:block;margin:8px 0 4px}input,select,button{font:inherit;padding:9px;width:100%;box-sizing:border-box}button{margin-top:14px;cursor:pointer}.identity{display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px}.actions{display:flex;gap:10px}.actions button{flex:1}button:disabled{cursor:wait;opacity:.65}small{color:#666}.preview{overflow:auto;margin-top:18px}table{width:100%;border-collapse:collapse;min-width:850px}th,td{border:1px solid #d9d9d9;padding:8px;text-align:left;vertical-align:top}th{background:#f5f7fa}td:nth-child(4){min-width:280px}td:nth-child(6){min-width:220px}.meta{margin-top:12px;color:#555}</style>
<h1>智能信息化部周报</h1><p>保存后配置立即同步到 RelayHub。后台每 15 分钟检查一次，在本期周报最后一个工作日 17:30（按 2026 法定节假日和调休）自动生成并写回；每条工作内容单独成行。</p>
<form method="post" action="/api/v1/weekly-reports/config"><div class="identity"><div><label>姓名</label><input name="name" required maxlength="80" placeholder="请输入姓名"></div><div><label>组别</label><select name="group">${groups}</select></div><div><label>职位</label><select name="position">${positions}</select></div></div><label>MCP URL</label><input name="url" type="url" required placeholder="https://mcp-gw.dingtalk.com/server/...?...key=..."><button>保存配置</button></form>
<hr><label>connectionId</label><input id="connectionId" placeholder="保存配置后自动填充"><div class="actions"><button id="preview" type="button">读取并生成预览</button><button id="apply" type="button">立即写回本期周报</button></div><div id="output"></div>
<p><small>预览和自动写回都按周报最新一期实际起止日期读取任务。姓名、组别、职位来自本人的配置；MCP URL 只以加密形式保存在 RelayHub。</small></p>
<script>(()=>{const form=document.querySelector('form');const out=document.querySelector('#output');const id=document.querySelector('#connectionId');const buttons=[...document.querySelectorAll('button')];const escape=v=>String(v??'').replace(/[&<>\"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]??c));const render=v=>{if(!v.items){out.textContent=JSON.stringify(v,null,2);return}const rows=v.items.map(item=>'<tr><td>'+escape(v.name)+'</td><td>'+escape(v.group)+'</td><td>'+escape(v.position)+'</td><td>'+escape(item.content)+'</td><td>'+escape(item.progress)+'</td><td>'+escape(item.nextWeek)+'</td></tr>').join('');out.innerHTML='<div class="meta">本期：'+escape(v.current.start)+' 至 '+escape(v.current.end)+'；上期：'+escape(v.previous.start)+' 至 '+escape(v.previous.end)+'</div><div class="preview"><table><thead><tr><th>姓名</th><th>组别</th><th>职位</th><th>本周工作内容</th><th>进度</th><th>下周工作计划</th></tr></thead><tbody>'+rows+'</tbody></table></div>'};const post=async(path,body)=>{buttons.forEach(button=>button.disabled=true);out.textContent='处理中…';try{const r=await fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const v=await r.json();if(v.id)id.value=v.id;if(v.runId)window.runId=v.runId;render(v);if(!r.ok)throw new Error(v.error||'请求失败');return v}finally{buttons.forEach(button=>button.disabled=false)}};form.addEventListener('submit',e=>{e.preventDefault();post('/api/v1/weekly-reports/config',Object.fromEntries(new FormData(form))).catch(error=>{out.textContent=error.message})});document.querySelector('#preview').addEventListener('click',()=>post('/api/v1/weekly-reports/preview',{connectionId:id.value}).catch(error=>{out.textContent=error.message}));document.querySelector('#apply').addEventListener('click',()=>post('/api/v1/weekly-reports/apply',{connectionId:id.value,runId:window.runId}).catch(error=>{out.textContent=error.message}))})();</script></html>`;
}

export function createWeeklyReportModule(config: Config, repository: WeeklyReportRepository = new InMemoryWeeklyReportRepository()): RelayModule {
  if (!config.weeklyReport) return { name: "weekly-reports", register() { return undefined; } };
  let service: WeeklyReportService;
  let scheduler: WeeklyReportScheduler | undefined;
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
        http.register({ id: "weekly-reports.configure", method: "POST", match: exactPath("/api/v1/weekly-reports/config"), handle: request => api(() => service.configure(request.body), 201) }),
        http.register({ id: "weekly-reports.preview", method: "POST", match: exactPath("/api/v1/weekly-reports/preview"), handle: request => api(() => service.preview(connectionId(object(request.body).connectionId))) }),
        http.register({ id: "weekly-reports.apply", method: "POST", match: exactPath("/api/v1/weekly-reports/apply"), handle: request => api(() => { const value = object(request.body); return service.apply(connectionId(value.connectionId), typeof value.runId === "string" ? value.runId : undefined); }, 202) }),
        http.register({ id: "weekly-reports.status", method: "GET", match: exactPath("/api/v1/weekly-reports/status"),
          handle: async () => ({ status: 200, body: { schedule: WEEKLY_REPORT_SCHEDULE,
            scheduler: await scheduler?.status() ?? { state: "starting" }, connections: (await repository.listConnections()).length } }) }),
      ];
      return async () => { await scheduler?.close(); cleanup.forEach(remove => remove()); };
    },
  };
}
