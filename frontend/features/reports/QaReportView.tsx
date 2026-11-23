import { useState } from "react";
import type { QaProjectReview, QaRecentReport } from "../../../src/reporting/recent.js";
import type { ZentaoBug } from "../../../src/reporting/zentao.js";
import { category } from "../../../src/reporting/bug-status.js";
import { Icon } from "../../shared/Icon.js";
import { reportTime } from "./report-model.js";
import { qaBugUrl, qaDate, qaOpenStates, qaProjectBugs, qaProjectDisplayName, qaProjectRank, qaStatusLabels, qaUnresolved } from "./qa-model.js";

function ProjectReview({ project, bugs, baseUrl, comparisonDate, open, onToggle }: {
  project: QaProjectReview; bugs: ZentaoBug[]; baseUrl: string; comparisonDate?: string; open: boolean; onToggle: (open: boolean) => void;
}) {
  const [limit, setLimit] = useState(20);
  return <details className="qa-project" data-project-id={project.id} open={open}>
    <summary onClick={event => { event.preventDefault(); onToggle(!open); }}><span className="qa-project-chevron"><Icon name="chevron" /></span><span className="qa-project-name">{project.name}</span>
      <span className="qa-project-counts">{qaOpenStates.filter(state => project.totals[state] > 0).map(state => <span key={state} data-state={state}>{qaStatusLabels[state]} <b>{project.totals[state]}</b></span>)}</span>
      <span className="qa-project-total"><strong>{qaUnresolved(project.totals)}</strong><span>未关闭</span></span>
    </summary>
    {open && <div className="qa-project-body">
      <div className="qa-bug-heading"><h3>BUG 清单 <span>{bugs.length}</span></h3><span>按优先级排列</span></div>
      <div className="qa-bug-columns" aria-hidden="true"><span>BUG / 问题</span><span>状态</span><span>优先级</span><span>负责人</span><span>创建日期</span></div>
      {bugs.length ? <ul className="qa-bugs">{bugs.slice(0, limit).map(bug => <li className="qa-bug" key={bug.id}>
        <a className="qa-bug-title" href={qaBugUrl(baseUrl, bug.id)} target="_blank" rel="noreferrer"><span>#{bug.id}</span><strong>{bug.title}</strong></a>
        <span className="qa-bug-state" data-state={category(bug)}>{qaStatusLabels[category(bug)]}</span>
        <span className="qa-bug-priority" data-priority={bug.priority}>{bug.priority ? `P${bug.priority}` : "未分级"}</span>
        <span className="qa-bug-owner" title={bug.owner || "未指派"}>{bug.owner || "未指派"}</span>
        <time className="qa-bug-date">{reportTime(bug.openedAt).split(" ")[0]}</time>
      </li>)}</ul> : <p className="qa-project-empty">当前筛选下没有 BUG</p>}
      {bugs.length > limit && <div className="qa-more"><span>已显示 {limit} / {bugs.length} 条</span><button type="button" onClick={() => setLimit(value => value + 20)}>再显示 20 条</button></div>}
      {comparisonDate && <details className="qa-changes"><summary>较 {qaDate(comparisonDate)} 的变化 <span>{project.changes.length}</span></summary>
        <p>两次采集间的净变化；移出范围的 BUG 需要核实，不计为关闭</p>
        {project.changes.length ? <ul>{project.changes.map(change => <li key={change.id}>
          <a href={qaBugUrl(baseUrl, change.id)} target="_blank" rel="noreferrer">#{change.id} {change.title}</a><span>{change.changes.join(" · ")}</span>
        </li>)}</ul> : <p>没有状态、指派人、优先级或标题变化</p>}
      </details>}
    </div>}
  </details>;
}

export function QaReportView({ view, showAll, onShowAll, search, onSearch, expanded, onExpand }: {
  view: QaRecentReport; showAll: boolean; onShowAll: (all: boolean) => void; search: string; onSearch: (value: string) => void;
  expanded: ReadonlySet<number>; onExpand: (ids: number[], open: boolean) => void;
}) {
  const { snapshot } = view;
  if (!snapshot) return <div className="qa-empty" role="status"><Icon name="report" /><h2>{view.selectedDate ? `${qaDate(view.selectedDate)} 尚无日报` : "最近一周暂无日报"}</h2><p>每日 17:30 完成采集后显示，未采集不代表没有 BUG</p></div>;
  const projects = snapshot.projects.map((source, index) => {
    const project = { ...source, name: qaProjectDisplayName(view.profile, source.name) };
    return { project, sourceName: source.name, bugs: qaProjectBugs(project, showAll, search), index };
  }).filter(({ project, sourceName, bugs }) => !search.trim() || bugs.length
    || project.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
    || sourceName.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
    .sort((a, b) => qaProjectRank(view.profile, a.sourceName) - qaProjectRank(view.profile, b.sourceName) || a.index - b.index);
  const allExpanded = projects.length > 0 && projects.every(({ project }) => expanded.has(project.id));
  return <div className="qa-report">
    <section className="qa-overview" aria-label="日报概览"><div className="qa-overview-title"><div><span>{qaDate(snapshot.date)} · {snapshot.projects.length} 个项目</span><h2>项目质量概览</h2></div><p>采集于 {reportTime(snapshot.collectedAt)}（北京时间）<br />{snapshot.queuedAt ? "日报已入队，最终投递以通知中心为准" : "快照已保存"}</p></div>
      <div className="qa-metrics"><div className="qa-metric-total"><strong>{qaUnresolved(snapshot.totals)}</strong><span>未关闭 BUG</span></div>
        {qaOpenStates.map(state => <div className="qa-metric" key={state} data-state={state}><span>{qaStatusLabels[state]}</span><strong>{snapshot.totals[state]}</strong><small>{snapshot.comparison ? `较前日 ${snapshot.comparison.delta[state] > 0 ? "+" : ""}${snapshot.comparison.delta[state]}` : "暂无前日对比"}</small></div>)}
      </div>
    </section>
    {snapshot.observations.length > 0 && <details className="qa-observations"><summary>日报观察 <span>{snapshot.observations.length}</span></summary>{snapshot.observations.map((text, index) => <p key={index}>{text}</p>)}</details>}
    <section className="qa-project-section" aria-labelledby="qa-projects-title"><div className="qa-project-toolbar"><div><h2 id="qa-projects-title">按项目查看</h2><span>{projects.length} 个项目 · 点击项目展开清单</span></div>
      <button type="button" className="qa-text-action" disabled={!projects.length} onClick={() => onExpand(projects.map(({ project }) => project.id), !allExpanded)}>{allExpanded ? "收起全部" : "展开全部"}</button></div>
      <div className="qa-filters"><input type="search" aria-label="搜索项目或 BUG" placeholder="搜索项目、BUG 编号、标题或负责人" value={search} onChange={event => onSearch(event.target.value)} />
        <div className="qa-segment" aria-label="BUG 范围"><button type="button" aria-pressed={!showAll} onClick={() => onShowAll(false)}>未关闭</button><button type="button" aria-pressed={showAll} onClick={() => onShowAll(true)}>全部 BUG</button></div>
      </div>
      <div className="qa-project-list">{projects.map(({ project, bugs }) => <ProjectReview key={`${snapshot.date}:${project.id}`} project={project} bugs={bugs} baseUrl={view.baseUrl} comparisonDate={snapshot.comparison?.date} open={expanded.has(project.id)} onToggle={open => onExpand([project.id], open)} />)}
        {!projects.length && <p className="qa-empty">{search.trim() ? "没有匹配的项目或 BUG，试试其他关键词" : "本次快照没有项目数据"}</p>}
      </div>
    </section>
  </div>;
}
