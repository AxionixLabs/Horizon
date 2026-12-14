import { DingTalkMcp, McpQueryError, object } from "./dingtalk-table-mcp.js";

export function validateDingTalkContactMcpUrl(value: string): string {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.hostname !== "mcp-gw.dingtalk.com" || url.port
      || url.username || url.password || url.hash || !url.searchParams.get("key")) throw new Error();
    return url.href;
  } catch { throw new Error("DINGTALK_CONTACT_MCP_URL must use the DingTalk HTTPS gateway with a key"); }
}

export interface DingTalkContactClient {
  initialize(): Promise<void>;
  searchUsersByName?(name: string): Promise<DingTalkContactCandidate[]>;
  searchUserIdsByName(name: string): Promise<string[]>;
  syncDepartment?(rootDepartmentName: string, onProgress?: (progress: DingTalkDirectorySyncProgress) => void): Promise<DingTalkDirectorySnapshot>;
  close(): Promise<void>;
}

export interface DingTalkContactCandidate {
  userId: string;
  name?: string;
  department?: string;
  position?: string;
  jobNumber?: string;
}

export interface DingTalkDirectoryMember extends DingTalkContactCandidate {
  name: string;
  departmentPath: string[];
  departmentId?: string;
}

export interface DingTalkDirectorySnapshot {
  rootDepartment: string;
  members: DingTalkDirectoryMember[];
}

export interface DingTalkDirectorySyncProgress {
  phase: "departments" | "members" | "profiles";
  departmentCount?: number;
  total?: number;
  processed?: number;
}

/** Read-only DingTalk directory MCP client; it never calls table tools. */
export class DingTalkContactMcp extends DingTalkMcp {
  private async toolData(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const result = await this.rpc("tools/call", { name, arguments: args });
    if (result.isError) throw new McpQueryError(`DingTalk contact tool ${name} failed`);
    const content = Array.isArray(result.content) ? result.content.map(object).find(item => item.type === "text") : undefined;
    try { return object(result.structuredContent ?? JSON.parse(String(content?.text))); }
    catch { throw new McpQueryError(`Invalid DingTalk contact tool ${name} response`); }
  }

  private static clean(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined;
    const normalized = value.trim();
    return normalized && normalized.length <= 160 && !/[\r\n\u0000]/.test(normalized) ? normalized : undefined;
  }

  private static departmentText(value: unknown): string | undefined {
    const text = DingTalkContactMcp.clean(value)?.replace(/<\/?red>/g, "");
    return text ? text.replace(/\s+/g, "").trim() : undefined;
  }

  async searchUsersByName(name: string): Promise<DingTalkContactCandidate[]> {
    const keyword = name.trim();
    if (!keyword || keyword.length > 100) throw new McpQueryError("Invalid DingTalk contact name");
    const result = await this.rpc("tools/call", { name: "search_user_by_key_word", arguments: { keyWord: keyword } });
    if (result.isError) throw new McpQueryError("DingTalk contact search failed");
    const content = Array.isArray(result.content) ? result.content.map(object).find(item => item.type === "text") : undefined;
    const data = object(result.structuredContent ?? JSON.parse(String(content?.text)));
    const clean = (value: unknown): string | undefined => {
      if (typeof value !== "string") return undefined;
      const normalized = value.trim();
      return normalized && normalized.length <= 160 && !/[\r\n\u0000]/.test(normalized) ? normalized : undefined;
    };
    const field = (value: Record<string, unknown>, keys: string[]): string | undefined => {
      for (const key of keys) {
        const candidate = clean(value[key]);
        if (candidate) return candidate;
      }
      return undefined;
    };
    const candidates: DingTalkContactCandidate[] = [];
    const add = (value: unknown): void => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return;
      const item = value as Record<string, unknown>;
      const employeeValue = item.orgEmployeeModel ?? item.employee;
      const employee = employeeValue && typeof employeeValue === "object" && !Array.isArray(employeeValue)
        ? employeeValue as Record<string, unknown> : item;
      const userId = field(employee, ["userId", "userid", "user_id", "orgUserId", "id"])
        ?? field(item, ["userId", "userid", "user_id", "orgUserId", "id"]);
      if (!userId) return;
      const candidate: DingTalkContactCandidate = {
        userId,
        ...(field(employee, ["name", "userName", "username", "realname", "displayName", "orgUserName"]) ? { name: field(employee, ["name", "userName", "username", "realname", "displayName", "orgUserName"]) } : {}),
        ...(field(employee, ["department", "departmentName", "deptName", "orgName", "deptPathName"]) ? { department: field(employee, ["department", "departmentName", "deptName", "orgName", "deptPathName"]) } : {}),
        ...(field(employee, ["position", "positionName", "title", "jobTitle", "orgTitle", "workStation"]) ? { position: field(employee, ["position", "positionName", "title", "jobTitle", "orgTitle", "workStation"]) } : {}),
        ...(field(employee, ["jobNumber", "jobNo", "employeeId", "employeeNo"]) ? { jobNumber: field(employee, ["jobNumber", "jobNo", "employeeId", "employeeNo"]) } : {}),
      };
      if (!candidates.some(existing => existing.userId === candidate.userId)) candidates.push(candidate);
    };
    for (const key of ["candidates", "users", "contacts", "list"]) {
      const values = data[key];
      if (Array.isArray(values)) values.forEach(add);
    }
    const ids = data.userId;
    if (Array.isArray(ids)) ids.forEach(value => add({ userId: value }));
    if (!candidates.length) throw new McpQueryError("DingTalk contact search returned no user ID list");
    if (candidates.some(candidate => !candidate.department || !candidate.position)) {
      const details = await this.getUsersByIds(candidates.map(candidate => candidate.userId));
      for (const candidate of candidates) {
        const detail = details.get(candidate.userId);
        if (!detail) continue;
        if (detail.name) candidate.name = detail.name;
        if (detail.department) candidate.department = detail.department;
        if (detail.position) candidate.position = detail.position;
        if (detail.jobNumber) candidate.jobNumber = detail.jobNumber;
      }
    }
    return candidates;
  }

  private async getUsersByIds(userIds: string[]): Promise<Map<string, DingTalkContactCandidate>> {
    const result = await this.rpc("tools/call", {
      name: "get_user_info_by_user_ids",
      arguments: { user_id_list: userIds },
    });
    if (result.isError) throw new McpQueryError("DingTalk contact details failed");
    const content = Array.isArray(result.content) ? result.content.map(object).find(item => item.type === "text") : undefined;
    const data = object(result.structuredContent ?? JSON.parse(String(content?.text)));
    const values = [data.result, data.data, data.users, data.contacts, data.list]
      .find(value => Array.isArray(value));
    if (!Array.isArray(values)) return new Map();
    const clean = (value: unknown): string | undefined => {
      if (typeof value !== "string") return undefined;
      const normalized = value.trim();
      return normalized && normalized.length <= 160 && !/[\r\n\u0000]/.test(normalized) ? normalized : undefined;
    };
    const field = (value: Record<string, unknown>, keys: string[]): string | undefined => {
      for (const key of keys) {
        const candidate = clean(value[key]);
        if (candidate) return candidate;
      }
      return undefined;
    };
    const details = new Map<string, DingTalkContactCandidate>();
    for (const value of values) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const item = value as Record<string, unknown>;
      const employee = item.orgEmployeeModel && typeof item.orgEmployeeModel === "object"
        ? item.orgEmployeeModel as Record<string, unknown> : item;
      const userId = field(employee, ["userId", "userid", "user_id", "orgUserId", "id"]);
      if (!userId) continue;
      const departments = Array.isArray(employee.depts) ? employee.depts : [];
      const department = departments.map(department => {
        if (!department || typeof department !== "object" || Array.isArray(department)) return undefined;
        const value = department as Record<string, unknown>;
        return field(value, ["deptPathName", "departmentName", "deptName", "name"]);
      }).find(Boolean);
      const positions = Array.isArray(employee.positions) ? employee.positions : [];
      const position = field(employee, ["orgTitle", "position", "positionName", "title", "jobTitle"])
        ?? positions.map(position => {
          if (!position || typeof position !== "object" || Array.isArray(position)) return undefined;
          return field(position as Record<string, unknown>, ["title", "positionName", "workStation"]);
        }).find(Boolean);
      details.set(userId, {
        userId,
        ...(field(employee, ["orgUserName", "name", "userName", "username", "realname", "displayName"]) ? { name: field(employee, ["orgUserName", "name", "userName", "username", "realname", "displayName"]) } : {}),
        ...(department ? { department } : {}),
        ...(position ? { position } : {}),
        ...(field(employee, ["jobNumber", "jobNo", "employeeId", "employeeNo"]) ? { jobNumber: field(employee, ["jobNumber", "jobNo", "employeeId", "employeeNo"]) } : {}),
      });
    }
    return details;
  }

  async searchUserIdsByName(name: string): Promise<string[]> {
    return (await this.searchUsersByName(name)).map(candidate => candidate.userId);
  }

  /** Read the complete department subtree and its members from DingTalk. */
  async syncDepartment(rootDepartmentName: string, onProgress?: (progress: DingTalkDirectorySyncProgress) => void): Promise<DingTalkDirectorySnapshot> {
    const rootName = rootDepartmentName.trim();
    if (!rootName || rootName.length > 160) throw new McpQueryError("Invalid DingTalk root department");
    const search = await this.toolData("search_dept_by_keyword", { query: rootName });
    const departments = Array.isArray(search.deptList) ? search.deptList : [];
    const root = departments.map(value => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
      const item = value as Record<string, unknown>;
      const name = DingTalkContactMcp.departmentText(item.deptName);
      const id = typeof item.deptId === "number" && Number.isSafeInteger(item.deptId) ? String(item.deptId) : DingTalkContactMcp.clean(item.deptId);
      return name && id ? { name, id } : undefined;
    }).find(value => value && value.name.replace(/\s+/g, "") === rootName.replace(/\s+/g, ""));
    if (!root) throw new McpQueryError("DingTalk root department not found");

    const nodes: Array<{ id: string; path: string[] }> = [{ id: root.id, path: [root.name] }];
    const seenDepartments = new Set<string>();
    for (let index = 0; index < nodes.length; index += 1) {
      const node = nodes[index]!;
      if (seenDepartments.has(node.id)) continue;
      seenDepartments.add(node.id);
      if (seenDepartments.size > 500) throw new McpQueryError("DingTalk department tree is too large");
      const result = await this.toolData("get_sub_depts_by_dept_id", { deptId: Number(node.id) });
      if (!Array.isArray(result.result)) throw new McpQueryError("Incomplete DingTalk department response");
      const children = result.result;
      for (const value of children) {
        if (!value || typeof value !== "object" || Array.isArray(value)) continue;
        const item = value as Record<string, unknown>;
        const name = DingTalkContactMcp.clean(item.deptName), id = typeof item.deptId === "number" && Number.isSafeInteger(item.deptId) ? String(item.deptId) : DingTalkContactMcp.clean(item.deptId);
        if (name && id && !seenDepartments.has(id)) nodes.push({ id, path: [...node.path, name] });
      }
    }
    onProgress?.({ phase: "departments", departmentCount: nodes.length });

    const byUser = new Map<string, { name: string; path: string[]; departmentId: string }>();
    for (const node of nodes) {
      const result = await this.toolData("get_dept_members_by_deptId", { deptIds: [Number(node.id)] });
      if (!Array.isArray(result.deptUserList)) throw new McpQueryError("Incomplete DingTalk member response");
      const values = result.deptUserList;
      for (const value of values) {
        if (!value || typeof value !== "object" || Array.isArray(value)) continue;
        const item = value as Record<string, unknown>;
        const info = item.userInfo && typeof item.userInfo === "object" && !Array.isArray(item.userInfo) ? item.userInfo as Record<string, unknown> : item;
        const userId = DingTalkContactMcp.clean(info.userId ?? info.userid);
        const name = DingTalkContactMcp.clean(info.name ?? info.userName) ?? "未命名人员";
        if (!userId) continue;
        const previous = byUser.get(userId);
        if (!previous || node.path.length > previous.path.length) byUser.set(userId, { name, path: node.path, departmentId: node.id });
      }
    }

    const userIds = [...byUser.keys()];
    onProgress?.({ phase: "members", total: userIds.length, processed: 0, departmentCount: nodes.length });
    const details = new Map<string, DingTalkContactCandidate>();
    for (let index = 0; index < userIds.length; index += 50) {
      const chunk = userIds.slice(index, index + 50);
      const result = await this.toolData("get_user_info_by_user_ids", { user_id_list: chunk });
      const values = Array.isArray(result.result) ? result.result : [];
      for (const value of values) {
        if (!value || typeof value !== "object" || Array.isArray(value)) continue;
        const item = value as Record<string, unknown>;
        const employee = item.orgEmployeeModel && typeof item.orgEmployeeModel === "object" && !Array.isArray(item.orgEmployeeModel)
          ? item.orgEmployeeModel as Record<string, unknown> : item;
        const userId = DingTalkContactMcp.clean(employee.orgUserId ?? employee.userId ?? employee.userid);
        if (!userId) continue;
        const depts = Array.isArray(employee.depts) ? employee.depts : [];
        const department = depts.map(value => {
          if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
          const dept = value as Record<string, unknown>;
          return DingTalkContactMcp.departmentText(dept.deptPathName ?? dept.departmentName ?? dept.deptName);
        }).find(Boolean);
        const position = DingTalkContactMcp.clean(employee.orgTitle ?? employee.position ?? employee.title)
          ?? (Array.isArray(employee.positions) ? employee.positions.map(value => value && typeof value === "object" && !Array.isArray(value) ? DingTalkContactMcp.clean((value as Record<string, unknown>).title) : undefined).find(Boolean) : undefined);
        details.set(userId, {
          userId,
          ...(DingTalkContactMcp.clean(employee.orgUserName ?? employee.name) ? { name: DingTalkContactMcp.clean(employee.orgUserName ?? employee.name) } : {}),
          ...(department ? { department } : {}),
          ...(position ? { position } : {}),
          ...(DingTalkContactMcp.clean(employee.jobNumber ?? employee.jobNo) ? { jobNumber: DingTalkContactMcp.clean(employee.jobNumber ?? employee.jobNo) } : {}),
        });
      }
      onProgress?.({ phase: "profiles", total: userIds.length, processed: Math.min(index + chunk.length, userIds.length), departmentCount: nodes.length });
    }
    const members = [...byUser.entries()].map(([userId, base]) => {
      const detail = details.get(userId);
      const department = base.path.join("-");
      return { userId, name: detail?.name ?? base.name, department, departmentPath: [...base.path], departmentId: base.departmentId, ...(detail?.position ? { position: detail.position } : {}), ...(detail?.jobNumber ? { jobNumber: detail.jobNumber } : {}) };
    }).sort((left, right) => left.department.localeCompare(right.department) || left.name.localeCompare(right.name) || left.userId.localeCompare(right.userId));
    if (!members.length) throw new McpQueryError("DingTalk root department has no visible members");
    return { rootDepartment: root.name, members };
  }
}

export function createDingTalkContactResolver(url: string,
  createClient: (value: string, signal: AbortSignal) => DingTalkContactClient
    = (value, signal) => new DingTalkContactMcp(value, signal)): (name: string) => Promise<string[]> {
  const validatedUrl = validateDingTalkContactMcpUrl(url);
  return async name => {
    const client = createClient(validatedUrl, AbortSignal.timeout(30_000));
    try {
      await client.initialize();
      return await client.searchUserIdsByName(name);
    } finally {
      await client.close();
    }
  };
}

export function createDingTalkContactCandidateResolver(url: string,
  createClient: (value: string, signal: AbortSignal) => DingTalkContactClient
    = (value, signal) => new DingTalkContactMcp(value, signal)): (name: string) => Promise<DingTalkContactCandidate[]> {
  const validatedUrl = validateDingTalkContactMcpUrl(url);
  return async name => {
    const client = createClient(validatedUrl, AbortSignal.timeout(30_000));
    try {
      await client.initialize();
      if (client.searchUsersByName) return await client.searchUsersByName(name);
      return (await client.searchUserIdsByName(name)).map(userId => ({ userId }));
    } finally {
      await client.close();
    }
  };
}

export function createDingTalkDirectoryResolver(url: string,
  createClient: (value: string, signal: AbortSignal) => DingTalkContactClient
    = (value, signal) => new DingTalkContactMcp(value, signal)): (rootDepartmentName: string, onProgress?: (progress: DingTalkDirectorySyncProgress) => void) => Promise<DingTalkDirectorySnapshot> {
  const validatedUrl = validateDingTalkContactMcpUrl(url);
    return async (rootDepartmentName, onProgress) => {
    const client = createClient(validatedUrl, AbortSignal.timeout(120_000));
    try {
      if (!client.syncDepartment) throw new McpQueryError("DingTalk directory sync is unavailable");
      await client.initialize();
      return await client.syncDepartment(rootDepartmentName, onProgress);
    } finally { await client.close(); }
  };
}

export function contactLookupStatus(ids: string[]): "matched" | "not_found" | "ambiguous" {
  return ids.length === 1 ? "matched" : ids.length === 0 ? "not_found" : "ambiguous";
}
