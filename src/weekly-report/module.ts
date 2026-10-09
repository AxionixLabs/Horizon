import { exactPath } from "../core/http-routes.js";
import type { RelayModule } from "../core/module.js";
import type { Config } from "../config.js";
import { InMemoryWeeklyReportRepository, type WeeklyReportRepository } from "./repository.js";
import { WeeklyReportService } from "./service.js";
import { WEEKLY_REPORT_GROUPS, WEEKLY_REPORT_POSITIONS } from "./types.js";
import { McpQueryError } from "../task-sync/mcp.js";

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
<style>body{font-family:system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;color:#222}label{display:block;margin:14px 0 6px}input,select,button{font:inherit;padding:9px;width:100%;box-sizing:border-box}button{margin-top:20px;cursor:pointer}small{color:#666}pre{white-space:pre-wrap;background:#f6f6f6;padding:12px;border-radius:6px}</style>
<h1>智能信息化部周报</h1><p>配置会立即同步到 RelayHub。每次预览都会按周报最新一期的实际起止日期读取任务，并调用 AI 总结；写回时一条工作内容对应一条记录。</p>
<form method="post" action="/api/v1/weekly-reports/config"><label>姓名</label><input name="name" required maxlength="80"><label>MCP URL</label><input name="url" type="url" required placeholder="https://mcp-gw.dingtalk.com/server/...?...key=..."><label>组别</label><select name="group">${groups}</select><label>职位</label><select name="position">${positions}</select><button>保存配置</button></form>
<hr><label>connectionId</label><input id="connectionId" placeholder="保存配置后自动填充"><button id="preview" type="button">读取并生成预览</button><button id="apply" type="button">写回本期周报</button><pre id="output"></pre>
<p><small>保存配置后会自动填充 connectionId。预览按周报最新一期实际起止日期读取数据；写回时每条工作内容单独成行，第一条为根记录，其他条目挂在“父记录”下。MCP URL 只以加密形式保存在 RelayHub。</small></p>
<script>(()=>{const form=document.querySelector('form');const out=document.querySelector('#output');const id=document.querySelector('#connectionId');const post=async(path,body)=>{out.textContent='处理中…';const r=await fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const v=await r.json();if(v.id)id.value=v.id;if(v.runId)window.runId=v.runId;out.textContent=JSON.stringify(v,null,2);if(!r.ok)throw new Error(v.error||'请求失败');return v};form.addEventListener('submit',e=>{e.preventDefault();post('/api/v1/weekly-reports/config',Object.fromEntries(new FormData(form))).catch(()=>{});});document.querySelector('#preview').addEventListener('click',()=>post('/api/v1/weekly-reports/preview',{connectionId:id.value}).catch(()=>{}));document.querySelector('#apply').addEventListener('click',()=>post('/api/v1/weekly-reports/apply',{connectionId:id.value,runId:window.runId}).catch(()=>{}));})();</script></html>`;
}

export function createWeeklyReportModule(config: Config, repository: WeeklyReportRepository = new InMemoryWeeklyReportRepository()): RelayModule {
  if (!config.weeklyReport) return { name: "weekly-reports", register() { return undefined; } };
  let service: WeeklyReportService;
  return {
    name: "weekly-reports",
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
      ];
      return () => { cleanup.forEach(remove => remove()); };
    },
  };
}
