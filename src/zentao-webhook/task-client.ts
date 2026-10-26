import { ZentaoClient, zentaoTime } from "../reporting/zentao.js";
import type { TaskAttachment, ZentaoTask } from "./task-payload.js";
import { bugStepsText } from "./steps.js";

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid ZenTao task response");
  return value as Record<string, unknown>;
}
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
function number(value: unknown, allowZero = false): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < (allowZero ? 0 : 1)) throw new Error("Invalid ZenTao task identity");
  return result;
}
const account = (value: unknown) => value && typeof value === "object" ? text(object(value).account) : text(value);

export async function responseBytes(response: Response, maxBytes: number, signal: AbortSignal): Promise<Buffer> {
  if (!response.ok || Number(response.headers.get("content-length")) > maxBytes || !response.body) throw new Error("Attachment download unavailable");
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const next = await reader.read();
      if (next.done) break;
      size += next.value.length;
      if (size > maxBytes) throw new Error("Attachment exceeds size limit");
      chunks.push(next.value);
    }
    return Buffer.concat(chunks);
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

export class ZentaoTaskClient extends ZentaoClient {
  private async read(path: string): Promise<Record<string, unknown>> {
    try {
      const response = await this.request(new URL(`api.php/v2/${path}`, this.config.baseUrl), {
        headers: { token: this.token, Accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error();
      const data = object(await response.json());
      if (data.status !== "success") throw new Error();
      return data;
    } catch { throw new Error("ZenTao task data unavailable"); }
  }

  async taskDetail(taskId: number): Promise<ZentaoTask> {
    const item = object((await this.read(`tasks/${number(taskId)}`)).task);
    const openedAt = zentaoTime(item.openedDate);
    if (number(item.id) !== taskId || String(item.deleted) === "1" || item.deleted === true || openedAt === undefined
      || typeof item.name !== "string" || !text(item.type) || !["wait", "doing", "done", "pause", "cancel", "closed"].includes(text(item.status))) {
      throw new Error("Invalid or deleted ZenTao task");
    }
    const attachments: TaskAttachment[] = [];
    const urlFor = (value: unknown) => {
      const url = new URL(text(value), this.config.baseUrl);
      if (!text(value) || !["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Invalid attachment URL");
      return url.href;
    };
    const files = item.files === undefined ? [] : Array.isArray(item.files) ? item.files : Object.values(object(item.files));
    for (const value of files) {
      const file = object(value), fileId = number(file.id);
      if (String(file.deleted) === "1") continue;
      const url = urlFor(file.webPath || file.url);
      attachments.push({ fileId, name: text(file.title || file.name) || `附件 ${fileId}`, extension: text(file.extension).toLowerCase(),
        size: Number(file.size) || 0, url, source: "upload" });
    }
    const description = text(item.desc);
    for (const match of description.matchAll(/<(a|img)\b[^>]*?\b(?:href|src)\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
      try {
        const url = urlFor(match[2]!.replaceAll("&amp;", "&"));
        if (attachments.some(file => file.url === url)) continue;
        const image = match[1]!.toLowerCase() === "img";
        attachments.push({ url, name: image ? `正文图片 ${attachments.filter(file => file.source === "image").length + 1}` : new URL(url).hostname,
          source: image ? "image" : "link", extension: image ? /\.([a-z0-9]+)$/i.exec(new URL(url).pathname)?.[1]?.toLowerCase() ?? "png" : "html" });
      } catch { /* Non-HTTP links are not evidence sources. */ }
    }
    const priority = Number(item.pri);
    return { id: taskId, title: item.name, type: text(item.type), status: text(item.status),
      priority: Number.isInteger(priority) && priority >= 1 && priority <= 4 ? priority : 0,
      projectId: number(item.project), executionId: number(item.execution, true), storyId: number(item.story ?? 0, true),
      creatorAccount: account(item.openedBy), assigneeAccount: account(item.assignedTo),
      openedAt: new Date(openedAt).toISOString(), deadline: text(item.deadline), description, attachments };
  }

  async projectName(projectId: number): Promise<string> {
    const project = object((await this.read(`projects/${number(projectId)}`)).project);
    if (number(project.id) !== projectId || !text(project.name)) throw new Error("Invalid ZenTao project");
    return bugStepsText(text(project.name));
  }

  async attachment(file: TaskAttachment, signal: AbortSignal, maxBytes: number): Promise<Buffer> {
    const url = new URL(file.url), base = new URL(this.config.baseUrl);
    const path = url.pathname.slice(base.pathname.replace(/\/?$/, "/").length);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname.replace(/\/?$/, "/")) || url.username || url.password
      || url.search || !/^(?:data\/upload\/|file-(?:read|download)-\d+(?:[.-]|$))/.test(path)) throw new Error("Untrusted attachment address");
    const response = await this.request(url, { headers: { token: this.token }, redirect: "error", credentials: "omit", signal });
    return responseBytes(response, maxBytes, signal);
  }
}
