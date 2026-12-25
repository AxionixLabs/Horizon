import type { HistoryPage } from "../../../src/zentao-bugs-events/iris-history.js";

function percent(rate: number | null) {
  return rate === null ? "—" : (rate * 100).toFixed(1) + "%";
}

export function UsageOverview({ data, selected, select }: {
  data: HistoryPage;
  selected: string;
  select: (key: string) => void;
}) {
  const metrics = [
    ["使用人数", data.userCount], ["独立提单", data.independent], ["发起分析", data.total],
    ["成功建单组数", data.converted], ["建单转化率", percent(data.conversionRate)],
    ["重新分析", data.reanalysisCount], ["失败后重发", data.restartedAfterFailure], ["过期后重发", data.restartedAfterExpiry],
    ["确认建单", data.confirmed], ["自动建单", data.automatic],
  ] as const;
  return <>
    <div className="ir-stats ir-usage-metrics">{metrics.map(([label, value]) =>
      <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
    <p>按筛选范围统计。失败或过期后 24 小时内重发的同一问题由服务端自动识别，保留每次发起记录。建单转化率按成功建单组数除以独立提单数计算。重新分析不含失败重试，人数不含未知用户。</p>
    {data.users.length > 0 && <>
      <div className="ir-row"><h2>人员统计</h2><span>点击姓名筛选提单明细</span></div>
      <div className="ir-usage-table">
        <table aria-label="人员统计">
          <thead><tr>{["发起人", "独立提单", "发起分析", "重新分析", "失败后重发", "过期后重发", "确认建单", "自动建单", "待确认", "已过期", "失败", "转化率"].map(label =>
            <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{data.users.map(user => <tr key={user.key}>
            <th scope="row">
              <button className="ir-link" aria-pressed={selected === user.key}
                onClick={() => select(selected === user.key ? "" : user.key)}>{user.name}</button>
              {user.account && user.account !== user.name && <small>{user.account}</small>}
            </th>
            <td>{user.independent}</td><td>{user.total}</td><td>{user.reanalysisCount}</td>
            <td>{user.restartedAfterFailure}</td><td>{user.restartedAfterExpiry}</td>
            <td>{user.confirmed}</td><td>{user.automatic}</td>
            <td>{user.pending}</td><td>{user.expired}</td><td>{user.failed}</td>
            <td><div className="ir-rate"><meter min="0" max="1" value={user.conversionRate ?? 0} aria-label="建单转化率" />
              {percent(user.conversionRate)}</div></td>
          </tr>)}</tbody>
        </table>
      </div>
    </>}
    <div className="ir-row"><h2>提单明细</h2><span>共 {data.total} 条 · 北京时间</span></div>
  </>;
}
