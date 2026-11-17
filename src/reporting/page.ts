import { shanghaiDateTime } from "../integrations/work-calendar.js";
import { category, type QaBaseline, type QaComparison, type QaProfile, type QaSnapshot, type QaSnapshotIndex } from "./snapshot.js";
import type { ZentaoBug } from "./zentao.js";

export interface QaHistory {
  profile: QaProfile;
  scope: string;
  history: QaSnapshotIndex[];
  snapshot?: QaSnapshot;
  baseline?: QaBaseline;
  comparison?: QaComparison;
  comparisonDate?: string;
  baseUrl: string;
}

function html(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
const labels = { active: "待修复", regression: "待回归", postponed: "延期", other: "其他处置未关闭", closed: "已关闭" };
const time = (value: string) => shanghaiDateTime(new Date(value)).replace("T", " ");

function bugRows(bugs: ZentaoBug[], snapshot: QaSnapshot, baseUrl: string): string {
  const names = new Map(snapshot.data.map(group => [group.product.id, group.product.name]));
  return bugs.map(bug => `<tr><td>${html(names.get(bug.product))}</td><td><a href="${html(new URL(`bug-view-${bug.id}.html`, baseUrl).href)}">#${bug.id}</a></td>
    <td class="title">${html(bug.title)}</td><td>${labels[category(bug)]}</td><td>${bug.priority ? `P${bug.priority}` : "未设置"}</td>
    <td>${html(bug.owner || "未指派")}</td><td>${time(new Date(bug.openedAt).toISOString()).slice(0, 10)}</td></tr>`).join("");
}

export function renderQaPage(view: QaHistory, showAll = false): string {
  const { snapshot, history, baseline, comparison } = view;
  const title = `${view.profile === "web" ? "Web" : "App"} QA 日报`;
  const option = (value: string, selected?: string) => `<option value="${value}"${value === selected ? " selected" : ""}>${value}</option>`;
  const path = (extra: Record<string, string>) => `/reports/qa?${new URLSearchParams({ profile: view.profile, scope: view.scope, ...extra })}`;
  const header = `<header><div class="eyebrow">ASTRAQA / QUALITY REVIEW</div><nav><a href="/reports/qa?profile=app">App 日报</a><a href="/reports/qa?profile=web">Web 日报</a></nav>
    <h1>${title}</h1><p>每天看变化，持续追踪未闭环问题。</p></header>`;
  const form = `<form action="/reports/qa" method="get"><input type="hidden" name="profile" value="${view.profile}"><input type="hidden" name="scope" value="${view.scope}">
    <label>报告日期<select name="date">${history.map(item => option(item.date, snapshot?.date)).join("")}</select></label>
    <label>对比日期<select name="compare"><option value="">前一自然日</option>${history.filter(item => snapshot && item.date < snapshot.date).map(item => option(item.date, view.comparisonDate)).join("")}</select></label>
    <button type="submit">查看回顾</button></form>`;
  let body = `<section class="empty"><h2>尚无正式日报快照</h2><p>每日 17:30 完整采集后保存快照。预览不会保存历史数据。</p></section>`;
  if (snapshot) {
    const digest = snapshot.digest, totals = digest.totals!;
    const metrics = (["active", "regression", "postponed", "other"] as const).map(key => {
      const delta = comparison?.delta[key];
      return `<article><span>${labels[key]}</span><strong>${totals[key]}</strong><small>${delta === undefined ? "暂无可比对比日" : delta === 0 ? "较对比日持平" : `较对比日 ${delta > 0 ? "+" : ""}${delta}`}</small></article>`;
    }).join("");
    const b = digest.backlog!;
    const bugs = snapshot.data.flatMap(group => group.bugs);
    const shown = bugs.filter(bug => showAll || bug.status !== "closed").sort((a, b) => (a.priority || 5) - (b.priority || 5) || a.openedAt - b.openedAt);
    const changes = comparison?.items.map(item => `<tr><td><a href="${html(item.url)}">#${item.id}</a></td><td class="title">${html(item.title)}</td>
      <td>${html(item.changes.join("、"))}</td><td>${item.before ? `${labels[category(item.before)]} · ${html(item.before.owner || "未指派")} · P${item.before.priority || "?"}` : "范围内无记录"}</td>
      <td>${item.after ? `${labels[category(item.after)]} · ${html(item.after.owner || "未指派")} · P${item.after.priority || "?"}` : "范围内无记录"}</td></tr>`).join("");
    const initialIds = new Set(baseline?.bugs.map(bug => bug.id));
    const remaining = bugs.filter(bug => initialIds.has(bug.id) && bug.status !== "closed");
    const presentIds = new Set(bugs.map(bug => bug.id));
    const missing = baseline?.bugs.filter(bug => !presentIds.has(bug.id)) ?? [];
    const summaries = digest.aiSummary?.status === "generated" ? digest.aiSummary.items : [];
    body = `<p class="meta">采集于 ${time(snapshot.collectedAt)}（北京时间）${comparison ? ` · 对比 ${time(comparison.collectedAt)}` : " · 暂无可比对比日"}
      · ${snapshot.queuedAt ? "日报已入队，最终投递以通知中心为准" : "快照已保存"}</p>
      <div class="metrics">${metrics}</div>
      <section><div class="section-heading"><h2>系统分布</h2><span>数据来自完整采集</span></div><div class="table-wrap"><table><thead><tr><th>系统</th><th>待修复</th><th>待回归</th><th>延期</th><th>其他未关闭</th></tr></thead>
      <tbody>${digest.products.map(product => `<tr><td>${html(product.name)}</td><td>${product.active}</td><td>${product.regression}</td><td>${product.postponed ?? 0}</td><td>${product.other ?? 0}</td></tr>`).join("")}</tbody></table></div></section>
      ${summaries.length ? `<section><h2>日报观察</h2>${summaries.map(item => `<p>${html(item.text)}</p>`).join("")}</section>` : ""}
      <section><h2>与所选对比日的变化</h2><p class="hint">两次采集间的净状态变化，不代表期间所有流转次数。移出范围不能视为已关闭。</p>
      ${comparison ? `<div class="table-wrap"><table><thead><tr><th>BUG</th><th>问题</th><th>变化</th><th>此前</th><th>当前</th></tr></thead><tbody>${changes || '<tr><td colspan="5">没有状态、范围、指派人、优先级或标题变化。</td></tr>'}</tbody></table></div>` : "<p>所选对比日没有完整快照，暂不计算增减。</p>"}</section>
      <section><div class="section-heading"><h2>首日未闭环清单</h2><span>固定于 ${b.date}</span></div>
      <p><b>已闭环 ${b.closed} / ${b.total}</b> · 待修复 ${b.active} · 待回归 ${b.regression} · 延期 ${b.postponed} · 其他 ${b.other} · 待核实 ${b.missing}</p>
      <p class="hint">后续新建不加入这批清单。重新激活会重新计入未闭环；缺失记录需核实删除、迁移或权限变化。</p>
      <details><summary>查看尚未闭环的初始问题（${remaining.length}）</summary><div class="table-wrap"><table><thead>${bugHeader()}</thead><tbody>${bugRows(remaining, snapshot, view.baseUrl)}</tbody></table></div></details>
      ${missing.length ? `<p>待核实：${missing.map(bug => `#${bug.id} ${html(bug.title)}`).join("；")}</p>` : ""}</section>
      <section><div class="section-heading"><h2>${showAll ? "全部 BUG" : "未关闭 BUG"} · ${shown.length}</h2><a href="${html(path({ date: snapshot.date, ...(showAll ? {} : { all: "1" }) }))}">${showAll ? "只看未关闭" : "包含已关闭"}</a></div>
      <div class="table-wrap"><table><thead>${bugHeader()}</thead><tbody>${bugRows(shown, snapshot, view.baseUrl)}</tbody></table></div></section>
      <section><h2>近期回顾</h2><p class="hint">最近 30 个采集日；日期选择器保留 90 天。首日清单长期保留。</p><div class="table-wrap"><table><thead><tr><th>日期</th><th>待修复</th><th>待回归</th><th>延期</th><th>首日清单已闭环</th></tr></thead><tbody>
      ${history.slice(0, 30).map(item => `<tr><td><a href="${html(path({ date: item.date }))}">${item.date}</a></td><td>${item.totals.active}</td><td>${item.totals.regression}</td><td>${item.totals.postponed}</td><td>${item.backlog?.closed ?? 0} / ${item.backlog?.total ?? 0}</td></tr>`).join("")}</tbody></table></div></section>`;
  }
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · AstraQA</title><style>
    :root{color-scheme:light;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#202a38;background:#f5f6f8}*{box-sizing:border-box}body{margin:0}main{width:100%;padding:40px 24px 64px}.eyebrow{font-size:11px;letter-spacing:2px;font-weight:700;color:#68758b}header{position:relative;margin-bottom:24px}h1{font-size:32px;letter-spacing:-1px;margin:12px 0 6px}header p,.hint,.meta{color:#697587;font-size:13px;line-height:1.7}nav{display:flex;gap:20px;float:right}a{color:#365db3;text-decoration:none}a:hover{text-decoration:underline}form{display:flex;gap:16px;align-items:end;margin:24px 0}label{display:flex;flex-direction:column;gap:6px;font-size:12px;color:#697587}select,button{font:inherit;border:1px solid #dfe4ec;border-radius:8px;padding:10px 12px;background:white;color:#202a38}button{background:#283d60;color:white;cursor:pointer}.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:22px 0}article,section{border:1px solid #e3e7ed;background:white;border-radius:12px;padding:22px}article span,article small{display:block;color:#697587;font-size:12px}article strong{display:block;font-size:34px;font-weight:650;margin:8px 0}article:first-child{border-top:3px solid #c67a43}article:nth-child(2){border-top:3px solid #5278b6}section{margin-top:18px}h2{font-size:16px;margin:0 0 14px}.section-heading{display:flex;justify-content:space-between;align-items:baseline;gap:12px}.section-heading span,.section-heading a{font-size:12px}table{border-collapse:collapse;width:100%;font-size:13px}th{text-align:left;background:#f8f9fb;color:#697587;font-weight:500}th,td{padding:12px 10px;border-bottom:1px solid #edf0f4;vertical-align:top;line-height:1.6}td:not(.title){white-space:nowrap}.title{min-width:220px}tr:last-child td{border-bottom:0}.table-wrap{overflow-x:auto}details{margin-top:16px}summary{cursor:pointer;color:#365db3;font-size:13px;padding:6px 0}.empty{text-align:center;padding:70px 20px}footer{font-size:12px;color:#8791a0;margin-top:24px}@media(max-width:600px){main{padding:24px 14px}h1{font-size:27px}.metrics{grid-template-columns:repeat(2,1fr)}article,section{padding:16px}form{gap:8px;flex-wrap:wrap}nav{gap:12px;font-size:13px}}
    </style></head><body><main>${header}${history.length ? form : ""}${body}<footer>AstraQA · 只读回顾 · 所有日期按北京时间</footer></main></body></html>`;
}

function bugHeader(): string {
  return "<tr><th>系统</th><th>BUG</th><th>问题</th><th>状态</th><th>优先级</th><th>当前指派人</th><th>创建日期</th></tr>";
}
