// 名称：未关闭 BUG 统计
// 对齐现有 QA 日报：App/Web 下按产品统计，未关闭 = 待修复 + 待回归 + 延期 + 其他未关闭。
// Webhook 的 products 是逐产品数据，groups 是分组小计；按 products[].recordKey 更新同日记录。
// 仅预览不会调用 Webhook；完整接口地址和禅道 Token 在运行时填写。
const STATS_GROUPS = [
  { name: "App", productIds: [19, 21, 18, 23, 20, 38] },
  { name: "Web", productIds: [12, 14, 15, 17, 32] }
];
const STATS_METRICS = [
  { key: "unclosed", name: "未关闭 BUG" },
  { key: "active", name: "待修复（激活）" },
  { key: "regression", name: "待回归" },
  { key: "postponed", name: "延期" },
  { key: "other", name: "其他未关闭" }
];
const STATS_COLUMNS = [
  { key: "date", name: "统计日期" },
  { key: "group", name: "所属分组" },
  { key: "displayName", name: "项目/产品（禅道原名）" },
  ...STATS_METRICS
];
class StatsError extends Error {
}
function statsObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new StatsError("禅道返回的数据结构无效，本次不提交统计。");
  return value;
}
function statsText(value) {
  return typeof value === "string" ? value.trim() : "";
}
function statsId(value) {
  if (typeof value !== "string" && typeof value !== "number" || !/^\d+$/.test(String(value))) {
    throw new StatsError("禅道返回的产品或 BUG ID 无效。");
  }
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new StatsError("禅道返回的产品或 BUG ID 无效。");
  return id;
}
function statsDate(now) {
  return new Date(now + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
function statsTime(now) {
  return new Date(now + 8 * 60 * 60 * 1000).toISOString().slice(0, 19).replace("T", " ") + " +08:00";
}
function statsBaseUrl(value) {
  try {
    const url = new URL(statsText(value));
    if (![
      "http:",
      "https:"
    ].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
    url.pathname = url.pathname.replace(/\/+$/, "") + "/";
    return url.href;
  } catch  {
    throw new StatsError("请填写禅道安装地址（HTTP/HTTPS），不要包含账号密码、查询参数或 api.php/v2 路径。");
  }
}
async function statsRequest(url, token) {
  const controller = new AbortController();
  const timeout = setTimeout(()=>controller.abort(), 20_000);
  try {
    const response = await fetch(url.href, {
      method: "GET",
      headers: {
        token,
        Accept: "application/json"
      },
      signal: controller.signal,
      redirect: "error",
      credentials: "omit",
      cache: "no-store"
    });
    if (!response.ok) throw new StatsError(`禅道请求失败（HTTP ${response.status}），请检查地址、Token 和产品权限。`);
    const data = statsObject(await response.json());
    if (data.status !== "success") throw new StatsError("禅道未返回成功结果，请检查 Token、API 版本和产品权限。");
    return data;
  } catch (error) {
    if (error instanceof StatsError) throw error;
    throw new StatsError("无法读取禅道：请检查网络、HTTPS、CORS、Token 或响应格式；本次未提交统计。");
  } finally{
    clearTimeout(timeout);
  }
}
async function statsPages(baseUrl, token, path, key) {
  const items = new Map();
  let expectedPages;
  for(let page = 1; page <= 100; page++){
    const url = new URL(`api.php/v2/${path}`, baseUrl);
    url.search = new URLSearchParams({
      browseType: "all",
      orderBy: "id_asc",
      recPerPage: "1000",
      pageID: String(page)
    }).toString();
    const data = await statsRequest(url, token);
    if (!Array.isArray(data[key])) throw new StatsError("禅道缺少产品或 BUG 列表，本次不提交统计。");
    const records = data[key];
    const pager = data.pager === undefined ? undefined : statsObject(data.pager);
    const total = pager?.pageTotal === undefined ? 0 : Number(pager.pageTotal);
    if (!Number.isInteger(total) || total < 0 || total > 100) throw new StatsError("禅道分页数量无效或超过 100 页，请缩小产品范围。");
    if (expectedPages !== undefined && expectedPages !== total) throw new StatsError("采集期间禅道页数变化，请重新运行以取得完整结果。");
    expectedPages = total;
    if (total > 1 && records.length === 0) throw new StatsError("禅道分页不完整，本次不提交统计。");
    for (const raw of records){
      const item = statsObject(raw);
      const id = statsId(item.id);
      if (items.has(id)) throw new StatsError("禅道分页出现重复 ID，请重新运行；本次不提交统计。");
      items.set(id, item);
    }
    if (total > 0 && page >= total || !total && records.length < 1000) {
      return [
        ...items.values()
      ].filter((item)=>item.deleted !== true && String(item.deleted) !== "1");
    }
  }
  throw new StatsError("禅道分页超过安全上限，本次不提交统计。");
}
function statsProducts(products, range, custom) {
  const presets = Object.fromEntries(STATS_GROUPS.map(group => [group.name, group.productIds.join(",")]));
  presets["App + Web"] = STATS_GROUPS.flatMap(group => group.productIds).join(",");
  const configured = range === "自定义" ? statsText(custom) : presets[statsText(range)];
  const selectors = [
    ...new Set((configured ?? "").split(/[,，\n]/).map((value)=>value.trim()).filter(Boolean))
  ];
  if (!selectors.length || selectors.length > 100) throw new StatsError("请选择统计范围；自定义范围需填写 1～100 个产品 ID 或完整名称。");
  const normalize = (value)=>value.toLowerCase().replace(/\s+/g, "");
  const available = products.map((item)=>({
      id: statsId(item.id),
      name: statsText(item.name),
      group: STATS_GROUPS.find(group => group.productIds.includes(statsId(item.id)))?.name ?? "其他"
    }));
  const selected = selectors.map((selector)=>{
    const matches = available.filter((item)=>/^\d+$/.test(selector) ? item.id === Number(selector) : normalize(item.name) === normalize(selector));
    if (matches.length !== 1 || !matches[0].name) throw new StatsError("部分产品无法唯一匹配，请检查产品 ID、完整名称和账号可见范围。");
    return matches[0];
  });
  return [
    ...new Map(selected.map((item)=>[
        item.id,
        item
      ])).values()
  ];
}
function statsCount(bugs, productId) {
  const counts = { unclosed: 0, active: 0, regression: 0, postponed: 0, other: 0 };
  for (const bug of bugs){
    if (statsId(bug.product) !== productId || !statsText(bug.title) || ![
      "active",
      "resolved",
      "closed"
    ].includes(String(bug.status))) {
      throw new StatsError("BUG 字段缺失、状态未知或超出产品范围，本次不提交统计。");
    }
    if (bug.status === "closed") continue;
    const resolution = statsText(bug.resolution);
    const status = bug.status === "active" ? "active" : resolution === "fixed" ? "regression" : resolution === "postponed" ? "postponed" : "other";
    counts.unclosed++;
    counts[status]++;
  }
  return counts;
}
function statsWebhookUrl(value) {
  try {
    const url = new URL(statsText(value));
    if (url.protocol !== "https:" || url.hostname !== "connector.dingtalk.com" || url.port
      || url.username || url.password || url.search || url.hash
      || !/^\/webhook\/flow\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname)) throw new Error();
    return url.href;
  } catch {
    throw new StatsError("请填写完整的钉钉连接器 HTTPS Webhook 地址。");
  }
}
function statsPayload(rows) {
  const metrics = STATS_METRICS;
  const totals = Object.fromEntries(metrics.map(column => [column.key, 0]));
  const groups = new Map();
  const products = rows.map(row => {
    if (!groups.has(row.group)) groups.set(row.group, { group: row.group, productCount: 0,
      ...Object.fromEntries(metrics.map(column => [column.key, 0])) });
    const group = groups.get(row.group);
    group.productCount++;
    const counts = Object.fromEntries(metrics.map(column => {
      totals[column.key] += row[column.key];
      group[column.key] += row[column.key];
      return [column.key, row[column.key]];
    }));
    return { recordKey: `zentao-bug-stats:${row.date}:${row.productId}`, date: row.date,
      group: row.group, productId: row.productId, productName: row.productName, displayName: row.displayName, ...counts };
  });
  return { schemaVersion: 2, event: "zentao.bug.statistics", scope: "unclosed", date: rows[0].date,
    timezone: "Asia/Shanghai", startedAt: rows[0].startedAt, finishedAt: rows[0].finishedAt,
    productCount: products.length, totals, groups: [...groups.values()], products };
}
async function statsPost(webhookUrl, payload) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(webhookUrl, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload), signal: controller.signal, redirect: "error", credentials: "omit"
    });
    if (!response.ok) throw new StatsError(`统计已完成，Webhook 返回 HTTP ${response.status}，未确认接收。`);
    const body = await response.text();
    let result;
    if (body.trim()) {
      try { result = JSON.parse(body); }
      catch { throw new StatsError(`统计已完成，Webhook 返回 HTTP ${response.status}，但回执不是 JSON；请先核对流程记录，避免重复提交。`); }
      if (!result || typeof result !== "object" || Array.isArray(result)) {
        throw new StatsError("统计已完成，Webhook 回执格式无法确认；请核对连接器流程记录。");
      }
      const failed = result.success === false || ["error", "fail", "failed", "failure"].includes(String(result.status).toLowerCase())
        || (result.errcode !== undefined && String(result.errcode) !== "0")
        || (result.code !== undefined && !["0", "200", "success", "ok"].includes(String(result.code).toLowerCase()));
      if (failed) throw new StatsError("统计已完成，但 Webhook 返回业务失败；请检查连接器流程是否启用、鉴权和字段配置。");
    }
    Output.info(`统计已提交到连接器（HTTP ${response.status}）：${payload.productCount} 个产品，${payload.totals.unclosed} 条未关闭 BUG。表格是否写入成功，请查看连接器流程执行记录。`);
  } catch (error) {
    if (error instanceof StatsError) throw error;
    throw new StatsError("统计已完成，但 Webhook 调用结果未确认：请检查网络、跨域或超时，并核对流程记录后再决定是否重跑。");
  } finally {
    clearTimeout(timeout);
  }
}
async function main() {
  try {
    const form = await Input.formAsync("未关闭 BUG 统计", [
      { type: "text", key: "baseUrl", required: true, option: {
        label: "禅道安装地址", description: "填写包含安装路径的地址；浏览器运行时接口需要支持 HTTPS 和跨域。"
      } },
      { type: "text", key: "token", required: true, option: {
        label: "禅道 API Token", description: "仅用于读取禅道，不会发送到连接器；这是普通文本输入框。"
      } },
      { type: "select", key: "range", required: true, option: {
        label: "项目/产品范围", options: ["App", "Web", "App + Web", "自定义"]
      } },
      { type: "text", key: "products", required: false, option: {
        label: "自定义产品 ID 或完整名称", description: "多个产品用逗号分隔；不按项目 ID 排除老 BUG。"
      } },
      { type: "text", key: "webhookUrl", required: false, option: {
        label: "钉钉连接器 Webhook 地址", description: "粘贴连接器流程地址；发送时必填，仅预览可留空。"
      } },
      { type: "select", key: "mode", required: true, option: {
        label: "运行方式", options: ["仅预览", "发送到连接器"]
      } }
    ]);
    const baseUrl = statsBaseUrl(form.baseUrl);
    const token = statsText(form.token);
    if (!token || token.length > 4096 || /[^\x21-\x7e]/.test(token)) throw new StatsError("请填写有效的单行 API Token。");
    if (form.mode !== "仅预览" && form.mode !== "发送到连接器") throw new StatsError("请选择运行方式。");
    const webhookUrl = form.mode === "发送到连接器" ? statsWebhookUrl(form.webhookUrl) : undefined;
    const started = Date.now();
    Output.info("正在读取禅道产品和全部 BUG 分页，全部采集成功后才会提交统计。");
    const products = statsProducts(await statsPages(baseUrl, token, "products", "products"), form.range, form.products);
    const collected = [];
    for (const product of products) {
      collected.push({ product, bugs: await statsPages(baseUrl, token, `products/${product.id}/bugs`, "bugs") });
    }
    const finished = Date.now();
    const date = statsDate(finished);
    if (statsDate(started) !== date) throw new StatsError("采集跨越北京时间零点，请重新运行以保持统计日期一致。");
    const rows = collected.map(({ product, bugs }) => ({ ...statsCount(bugs, product.id),
      date, startedAt: statsTime(started), finishedAt: statsTime(finished),
      group: product.group, productId: product.id, productName: product.name,
      displayName: product.name }));
    const payload = statsPayload(rows);
    Output.info("统计口径：未关闭 = 待修复 + 待回归 + 延期 + 其他未关闭；已关闭和已删除 BUG 不计入。");
    Output.table(payload.groups.map(group => ({ "所属分组": group.group, "产品数": group.productCount,
      ...Object.fromEntries(STATS_METRICS.map(column => [column.name, group[column.key]])) })));
    Output.table(rows.map(row => Object.fromEntries(STATS_COLUMNS
      .map(column => [column.name, row[column.key]]))));
    if (form.mode === "仅预览") {
      Output.info("预览完成，未调用 Webhook。以下 JSON 可用于配置连接器触发器字段：");
      Output.info(JSON.stringify(payload, null, 2));
      return;
    }
    await statsPost(webhookUrl, payload);
  } catch (error) {
    Output.error(error instanceof StatsError ? error.message : "执行失败，请检查输入；未确认完成的请求请核对连接器流程记录后再决定是否重跑。");
  }
}
await main();
