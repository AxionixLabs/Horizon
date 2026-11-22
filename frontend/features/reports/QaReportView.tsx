import type { ReactNode } from "react";
import type { QaHistory } from "../../../src/reporting/page.js";
import type { ZentaoBug } from "../../../src/reporting/zentao.js";
import { category } from "../../../src/reporting/bug-status.js";
import { reportTime, safeReportLink } from "./report-model.js";
import "../../public/report-document.css";

const labels = { active: "待修复", regression: "待回归", postponed: "延期", other: "其他处置未关闭", closed: "已关闭" };
export function ReportTable({ label, headings, children }: { label: string; headings: string[]; children: ReactNode }) {
  return <div className="table-wrap" role="region" aria-label={label} tabIndex={0}><table><thead><tr>{headings.map(text => <th key={text} scope="col">{text}</th>)}</tr></thead><tbody>{children}</tbody></table></div>;
}
function BugTable({ bugs, view }: { bugs: ZentaoBug[]; view: QaHistory }) {
  const names = new Map(view.snapshot?.data.map(group => [group.product.id, group.product.name]));
  return <ReportTable label="缺陷清单" headings={["系统", "BUG", "问题", "状态", "优先级", "负责人", "创建日期"]}>{bugs.length ? bugs.map(bug => <tr key={bug.id}><td>{names.get(bug.product)}</td><td><a href={safeReportLink(new URL(`bug-view-${bug.id}.html`, view.baseUrl).href)} target="_blank" rel="noreferrer">#{bug.id}</a></td><td className="title">{bug.title}</td><td>{labels[category(bug)]}</td><td>{bug.priority ? `P${bug.priority}` : "未设置"}</td><td>{bug.owner || "未指派"}</td><td>{reportTime(bug.openedAt).split(" ")[0]}</td></tr>) : <tr><td colSpan={7}>没有匹配的缺陷。</td></tr>}</ReportTable>;
}

export function QaReportView({ view, showAll, onShowAll, onDate }: { view: QaHistory; showAll: boolean; onShowAll: () => void; onDate: (date: string) => void }) {
  const { snapshot, baseline, comparison } = view;
  if (!snapshot) return <div className="report-document qa-report"><section className="empty"><h2>尚无正式日报快照</h2><p>每日 17:30 完整采集后保存快照。预览不会保存历史数据。</p></section></div>;
  const { digest } = snapshot, totals = digest.totals, backlog = digest.backlog;
  if (!totals || !backlog) return <div className="report-message" role="alert">日报数据不完整，无法展示统计，请重新读取。</div>;
  const bugs = snapshot.data.flatMap(group => group.bugs);
  const shown = bugs.filter(bug => showAll || bug.status !== "closed").sort((a, b) => (a.priority || 5) - (b.priority || 5) || a.openedAt - b.openedAt);
  const initialIds = new Set(baseline?.bugs.map(bug => bug.id)), presentIds = new Set(bugs.map(bug => bug.id));
  const remaining = bugs.filter(bug => initialIds.has(bug.id) && bug.status !== "closed");
  const missing = baseline?.bugs.filter(bug => !presentIds.has(bug.id)) ?? [];
  const summaries = digest.aiSummary?.status === "generated" ? digest.aiSummary.items : [];
  const bugSummary = (bug?: ZentaoBug) => bug ? `${labels[category(bug)]} · ${bug.owner || "未指派"} · P${bug.priority || "?"}` : "范围内无记录";
  return <div className="report-document qa-report">
    <p className="meta">采集于 {reportTime(snapshot.collectedAt)}（北京时间） · {comparison ? `对比 ${reportTime(comparison.collectedAt)}` : "暂无可比对比日"} · {snapshot.queuedAt ? "日报已入队，最终投递以通知中心为准" : "快照已保存"}</p>
    <div className="metrics">{(["active", "regression", "postponed", "other"] as const).map(key => { const delta = comparison?.delta[key]; return <article key={key}><span>{labels[key]}</span><strong>{totals[key]}</strong><small>{delta === undefined ? "暂无可比对比日" : delta === 0 ? "较对比日持平" : `较对比日 ${delta > 0 ? "+" : ""}${delta}`}</small></article>; })}</div>
    <section><div className="section-heading"><h2>系统分布</h2><span>数据来自完整采集</span></div><ReportTable label="系统分布" headings={["系统", "待修复", "待回归", "延期", "其他未关闭"]}>{digest.products.map(product => <tr key={product.id}><td>{product.name}</td><td>{product.active}</td><td>{product.regression}</td><td>{product.postponed ?? 0}</td><td>{product.other ?? 0}</td></tr>)}</ReportTable></section>
    {!!summaries.length && <section><h2>日报观察</h2>{summaries.map((item, index) => <p key={index}>{item.text}</p>)}</section>}
    <section><h2>与所选对比日的变化</h2><p className="hint">两次采集间的净状态变化，不代表期间所有流转次数。移出范围不能视为已关闭。</p>{comparison ? <ReportTable label="对比日变化" headings={["BUG", "问题", "变化", "此前", "当前"]}>{comparison.items.length ? comparison.items.map(item => <tr key={item.id}><td><a href={safeReportLink(item.url)} target="_blank" rel="noreferrer">#{item.id}</a></td><td className="title">{item.title}</td><td>{item.changes.join("、")}</td><td>{bugSummary(item.before)}</td><td>{bugSummary(item.after)}</td></tr>) : <tr><td colSpan={5}>没有状态、范围、指派人、优先级或标题变化。</td></tr>}</ReportTable> : <p>所选对比日没有完整快照，暂不计算增减。</p>}</section>
    <section><div className="section-heading"><h2>首日未闭环清单</h2><span>固定于 {backlog.date}</span></div><p><b>已闭环 {backlog.closed} / {backlog.total}</b> · 待修复 {backlog.active} · 待回归 {backlog.regression} · 延期 {backlog.postponed} · 其他 {backlog.other} · 待核实 {backlog.missing}</p><p className="hint">后续新建不加入这批清单。重新激活会重新计入未闭环；缺失记录需核实删除、迁移或权限变化。</p><details><summary>查看尚未闭环的初始问题（{remaining.length}）</summary><BugTable bugs={remaining} view={view} /></details>{!!missing.length && <p>待核实：{missing.map(bug => `#${bug.id} ${bug.title}`).join("；")}</p>}</section>
    <section><div className="section-heading"><h2>{showAll ? "全部 BUG" : "未关闭 BUG"} · {shown.length}</h2><button className="platform-button" onClick={onShowAll}>{showAll ? "只看未关闭" : "包含已关闭"}</button></div><BugTable bugs={shown} view={view} /></section>
    <section><h2>近期回顾</h2><p className="hint">最近 30 个采集日；日期选择器保留 90 天。首日清单长期保留。</p><ReportTable label="近期回顾" headings={["日期", "待修复", "待回归", "延期", "首日清单已闭环"]}>{view.history.slice(0, 30).map(item => <tr key={item.date}><td><button className="report-text-button" onClick={() => onDate(item.date)}>{item.date}</button></td><td>{item.totals.active}</td><td>{item.totals.regression}</td><td>{item.totals.postponed}</td><td>{item.backlog?.closed ?? 0} / {item.backlog?.total ?? 0}</td></tr>)}</ReportTable></section>
  </div>;
}
