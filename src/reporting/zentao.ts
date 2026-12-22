import type { QaReportConfig } from "./config.js";

type Json = Record<string, unknown>;
export interface ZentaoProduct { id: number; name: string }
export interface ZentaoUser { account: string; realname: string }
export interface ZentaoBugEnvironment { os: string; browser: string; hardware: string; openedBuild: string }
export interface ZentaoBug {
  id: number;
  product: number;
  title: string;
  priority: number;
  status: "active" | "resolved" | "closed";
  resolution: string;
  owner: string;
  ownerAccount?: string;
  severity?: number;
  openedAt: number;
  resolvedAt?: number;
  closedAt?: number;
  activatedAt?: number;
  editedAt?: number;
}

function object(value: unknown): Json {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid ZenTao response object");
  return value as Json;
}

function id(value: unknown): number {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw new Error("Invalid ZenTao ID");
  return number;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function zentaoTime(value: unknown): number | undefined {
  const raw = text(value);
  if (!raw || raw.startsWith("0000-00-00")) return undefined;
  const local = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(raw);
  if (!local && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(raw)) {
    throw new Error("Invalid ZenTao timestamp");
  }
  const timestamp = Date.parse(local ? raw.replace(" ", "T") + "+08:00" : raw);
  const calendarDate = Date.parse(raw.slice(0, 10));
  if (!Number.isFinite(timestamp) || !Number.isFinite(calendarDate)
    || new Date(calendarDate).toISOString().slice(0, 10) !== raw.slice(0, 10)) throw new Error("Invalid ZenTao timestamp");
  return timestamp;
}

function bug(value: unknown, productId: number, allowEmptyTitle = false): ZentaoBug {
  const item = object(value);
  const product = id(item.product);
  const title = text(item.title);
  const openedAt = zentaoTime(item.openedDate);
  if (product !== productId || typeof item.title !== "string" || (!allowEmptyTitle && !title) || openedAt === undefined
    || !["active", "resolved", "closed"].includes(String(item.status))) {
    throw new Error("Incomplete or out-of-scope ZenTao bug");
  }
  const assigned = item.assignedTo && typeof item.assignedTo === "object" ? object(item.assignedTo) : undefined;
  const owner = assigned ? text(assigned.realname) || text(assigned.name) || text(assigned.account) : text(item.assignedTo);
  const ownerAccount = assigned ? text(assigned.account) : text(item.assignedTo);
  const priority = Number(item.pri);
  return { id: id(item.id), product, title, openedAt,
    priority: Number.isInteger(priority) && priority >= 1 && priority <= 4 ? priority : 0,
    status: item.status as ZentaoBug["status"], resolution: text(item.resolution), owner, ownerAccount,
    severity: Number.isInteger(Number(item.severity)) ? Number(item.severity) : 0,
    resolvedAt: zentaoTime(item.resolvedDate), closedAt: zentaoTime(item.closedDate),
    activatedAt: zentaoTime(item.activatedDate), editedAt: zentaoTime(item.lastEditedDate) };
}

/** Ports Craft's paginated API queries; keeps status and dates needed by the digest. */
export class ZentaoClient {
  protected token: string;

  constructor(protected readonly config: Pick<QaReportConfig, "baseUrl" | "token" | "account" | "password">,
    protected readonly request: typeof fetch = fetch,
    private readonly options: { strictPagination?: boolean } = {}) { this.token = config.token; }

  async authenticate(): Promise<void> {
    if (!this.config.account || !this.config.password) return;
    // API v2 login returns a session token. Renew for every collection, including retries.
    let response: Response;
    try {
      response = await this.request(new URL("api.php/v2/users/login", this.config.baseUrl), {
        method: "POST", headers: { "content-type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ account: this.config.account, password: this.config.password }),
        signal: AbortSignal.timeout(20_000), redirect: "error",
      });
    } catch { throw new Error("ZenTao login failed or timed out"); }
    if (!response.ok) throw new Error(`ZenTao login HTTP ${response.status}`);
    let result: Json;
    try { result = object(await response.json()); }
    catch { throw new Error("Invalid ZenTao login response"); }
    if (result.status !== "success" || !text(result.token)) throw new Error("ZenTao login rejected");
    this.token = text(result.token);
  }

  private async pages(path: string, key: string): Promise<Json[]> {
    const items = new Map<number, Json>();
    const pageSize = 1000;
    let expectedPages: number | undefined;
    for (let page = 1; page <= 100; page++) {
      const url = new URL(`api.php/v2/${path}`, this.config.baseUrl);
      url.search = new URLSearchParams({ browseType: "all", orderBy: "id_asc", recPerPage: String(pageSize), pageID: String(page) }).toString();
      let response: Response;
      try {
        response = await this.request(url, { headers: { token: this.token, Accept: "application/json" },
          signal: AbortSignal.timeout(20_000), redirect: "error" });
      } catch { throw new Error("ZenTao request failed or timed out"); }
      if (!response.ok) throw new Error(`ZenTao HTTP ${response.status}`);
      let data: Json;
      try { data = object(await response.json()); }
      catch { throw new Error("Invalid ZenTao JSON response"); }
      if (data.status !== "success" || !Array.isArray(data[key])) throw new Error(`ZenTao ${key} query failed`);
      const pageItems = data[key] as unknown[];
      let added = 0;
      for (const raw of pageItems) {
        const item = object(raw);
        const itemId = id(item.id);
        if (this.options.strictPagination && items.has(itemId)) throw new Error("Duplicate ZenTao pagination ID");
        if (!items.has(itemId)) added++;
        items.set(itemId, item);
      }
      const pager = data.pager === undefined ? undefined : object(data.pager);
      const total = pager?.pageTotal === undefined ? 0 : Number(pager.pageTotal);
      if (!Number.isInteger(total) || total < 0 || total > 100) throw new Error("Invalid or excessive ZenTao page count");
      if (this.options.strictPagination && expectedPages !== undefined && total !== expectedPages) throw new Error("ZenTao page count changed during collection");
      expectedPages = total;
      if (total > 0 && page <= total && pageItems.length === 0 && total > 1) throw new Error("Incomplete ZenTao page");
      if ((total > 0 && page >= total) || (!total && pageItems.length < pageSize)) {
        return [...items.values()].filter((item) => item.deleted !== true && String(item.deleted) !== "1");
      }
      if (!added) throw new Error("ZenTao pagination made no progress");
    }
    throw new Error("ZenTao pagination limit exceeded");
  }

  async products(selectors: string[]): Promise<ZentaoProduct[]> {
    const products = (await this.pages("products", "products")).map((item) => ({ id: id(item.id), name: text(item.name) }));
    const normalize = (value: string) => value.toLowerCase().replace(/\s+/g, "");
    const selected = selectors.map((selector) => {
      const matches = products.filter((product) => /^\d+$/.test(selector)
        ? product.id === Number(selector) : normalize(product.name) === normalize(selector));
      if (matches.length !== 1 || !matches[0]!.name) throw new Error(`Cannot uniquely resolve ZenTao product: ${selector}`);
      return matches[0]!;
    });
    return [...new Map(selected.map((product) => [product.id, product])).values()];
  }

  async bugs(productId: number): Promise<ZentaoBug[]> {
    return (await this.pages(`products/${productId}/bugs`, "bugs")).map((item) => bug(item, productId));
  }

  /** 用于资产管理接口白名单选择：返回未删除禅道用户的 account 和中文名。 */
  async users(): Promise<ZentaoUser[]> {
    const users = new Map<string, ZentaoUser>();
    for (const person of await this.pages("users", "users")) {
      const account = text(person.account).toLocaleLowerCase("en-US");
      const realname = text(person.realname);
      if (!account || !realname || [...account].length > 100 || [...realname].length > 100) continue;
      if (/[\r\n\u0000]/.test(account) || /[\r\n\u0000]/.test(realname)) continue;
      if (!users.has(account)) users.set(account, { account, realname });
    }
    return [...users.values()].sort((left, right) => left.account.localeCompare(right.account));
  }

  async bugDetail(bugId: number): Promise<{ bug: ZentaoBug; openedBy: string; openedByAccount: string; steps: string;
    projectId?: number; projectName?: string; environment: ZentaoBugEnvironment }> {
    let response: Response;
    try {
      response = await this.request(new URL(`api.php/v2/bugs/${id(bugId)}`, this.config.baseUrl), {
        headers: { token: this.token, Accept: "application/json" }, signal: AbortSignal.timeout(20_000), redirect: "error",
      });
    } catch { throw new Error("ZenTao BUG request failed or timed out"); }
    if (!response.ok) throw new Error(`ZenTao BUG HTTP ${response.status}`);
    let data: Json;
    try { data = object(await response.json()); }
    catch { throw new Error("Invalid ZenTao BUG JSON response"); }
    if (data.status !== "success") throw new Error("ZenTao BUG query failed");
    const item = object(data.bug);
    if (id(item.id) !== bugId || item.deleted === true || String(item.deleted) === "1") throw new Error("ZenTao BUG unavailable");
    const creator = item.openedBy && typeof item.openedBy === "object" ? object(item.openedBy) : undefined;
    const project = item.project && typeof item.project === "object" ? object(item.project) : undefined;
    const projectId = Number(project ? project.id : item.project);
    return { bug: bug(item, id(item.product), true), openedBy: creator ? text(creator.realname) || text(creator.account) : text(item.openedBy),
      openedByAccount: creator ? text(creator.account) : text(item.openedBy),
      projectId: Number.isSafeInteger(projectId) && projectId > 0 ? projectId : undefined,
      projectName: Number.isSafeInteger(projectId) && projectId > 0 && project ? text(project.name) : undefined,
      steps: text(item.steps), environment: { os: text(item.os), browser: text(item.browser), hardware: text(item.hardware), openedBuild: text(item.openedBuild) } };
  }

  async userNames(accounts: string[]): Promise<Map<string, string>> {
    const requested = new Set(accounts.filter(Boolean));
    if (!requested.size) return new Map();
    const people = await this.pages("users", "users");
    const names = new Map<string, string>();
    for (const person of people) {
      const account = text(person.account), name = text(person.realname);
      if (requested.has(account) && name && name !== account) names.set(account, name);
    }
    return names;
  }

  async resolveOwners(bugs: ZentaoBug[]): Promise<void> {
    const unresolved = bugs.filter(item => item.status !== "closed" && item.ownerAccount && item.owner === item.ownerAccount);
    if (!unresolved.length) return;
    const people = new Map((await this.pages("users", "users")).map(person => [text(person.account), text(person.realname)]));
    for (const item of unresolved) item.owner = people.get(item.ownerAccount!) || item.ownerAccount!;
  }
}
