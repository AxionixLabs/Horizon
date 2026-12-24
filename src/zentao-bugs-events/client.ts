import { randomUUID } from "node:crypto";
import type { ZentaoBugAttachment, ZentaoBugAttachmentResult, ZentaoBugCreateInput, ZentaoBugCreateResult,
  ZentaoBugsClient, ZentaoBugsEventsConfig, ZentaoBugCreateWithAttachmentResult } from "./types.js";
import { PLATFORM_SUBMISSION_LABEL, PLATFORM_SUBMISSION_PREFIX } from "../branding.js";

type JsonObject = Record<string, unknown>;

const SCREENSHOT_UPLOAD_WARNING = "BUG 已创建，但截图上传失败，请在禅道中手动补充截图。";
const SCREENSHOT_EMBED_WARNING = "BUG 已创建，截图已上传，但富文本正文回写失败，请在禅道中手动补充截图。";

function object(value: unknown): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid ZenTao BUG creation response");
  return value as JsonObject;
}

function bugId(value: unknown): number | undefined {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function attachmentId(value: unknown): number | undefined {
  return bugId(value);
}

function uploadedFileId(value: unknown, fileName: string): number | undefined {
  if (!value || typeof value !== "object") return undefined;
  const response = value as JsonObject;
  const nested = uploadedFileId(response.bug, fileName) ?? uploadedFileId(response.data, fileName);
  if (nested) return nested;
  const files = response.files;
  if (!files || typeof files !== "object") return undefined;
  const entries = Array.isArray(files) ? files : Object.values(files);
  for (const entry of entries) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const file = entry as JsonObject;
    const name = file.title ?? file.name ?? file.fileName;
    if (name === fileName) return attachmentId(file.id);
  }
  return undefined;
}

function attachmentUrl(source: URL): URL {
  const url = new URL(source);
  url.pathname = url.pathname
    .replace(/\/v1\/products\/?$/, "/v2/files")
    .replace(/\/v2\/bugs$/, "/v2/files");
  return url;
}

function temporaryFileUrl(source: URL): URL {
  const url = new URL(source);
  url.pathname = url.pathname.replace(/\/v1\/products\/?$/, "/v1/files");
  return url;
}

function editorImageUploadUrl(source: URL, bugId: number, uid: string): URL {
  const url = new URL(source);
  const route = `file-ajaxUpload-${uid}-bug-${bugId}-editor-imgFile-true.json`;
  url.pathname = url.pathname
    .replace(/api\.php\/v1\/products\/?$/, route)
    .replace(/api\.php\/v2\/bugs\/?$/, route);
  url.search = "";
  url.hash = "";
  return url;
}

function bugUrl(source: URL, id: number): URL {
  const url = new URL(source);
  url.pathname = url.pathname
    .replace(/\/v1\/products\/?$/, `/v1/bugs/${id}`)
    .replace(/\/v2\/bugs$/, `/v2/bugs/${id}`);
  return url;
}

function browserBugUrl(source: URL, id: number): URL {
  const url = new URL(source);
  url.pathname = url.pathname
    .replace(/api\.php\/v1\/products\/?$/, `bug-view-${id}.html`)
    .replace(/api\.php\/v2\/bugs\/?$/, `bug-view-${id}.html`);
  url.search = "";
  url.hash = "";
  return url;
}

function productsUrl(source: URL): URL {
  const url = new URL(source);
  url.pathname = url.pathname
    .replace(/\/v2\/bugs\/?$/, "/v2/products")
    .replace(/\/v1\/products\/?$/, "/v2/products");
  return url;
}

function usersUrl(source: URL): URL {
  const url = new URL(source);
  url.pathname = url.pathname
    .replace(/\/v2\/bugs\/?$/, "/v2/users")
    .replace(/\/v1\/products\/?$/, "/v2/users");
  return url;
}

function currentUserUrl(source: URL): URL {
  const url = new URL(source);
  url.pathname = url.pathname
    .replace(/\/v2\/bugs\/?$/, "/v1/user")
    .replace(/\/v1\/products\/?$/, "/v1/user");
  return url;
}

function legacyBugCreateUrl(source: URL, productId: number, viewType: "html" | "json"): URL {
  const url = new URL(source);
  url.pathname = url.pathname.replace(/api\.php\/v1\/products\/?$/, `bug-create-${productId}--.${viewType}`);
  return url;
}

function legacyBugEditUrl(source: URL, id: number, viewType: "html" | "json"): URL {
  const url = new URL(source);
  url.pathname = url.pathname.replace(/api\.php\/v1\/products\/?$/, `bug-edit-${id}.${viewType}`);
  return url;
}

function legacyFileReadPath(source: URL, id: number, extension: string): string {
  const url = new URL(source);
  url.pathname = url.pathname.replace(/api\.php\/v1\/products\/?$/, `file-read-${id}.${extension}`);
  url.search = "";
  url.hash = "";
  return url.pathname;
}

function settings(config: ZentaoBugsEventsConfig) {
  let url: URL;
  try { url = new URL(config.url); }
  catch { throw new Error("ZenTao BUG URL must be valid"); }
  const privateHttp = url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1"
    || url.hostname === "::1" || /^10\./.test(url.hostname) || /^192\.168\./.test(url.hostname)
    || /^172\.(?:1[6-9]|2\d|3[01])\./.test(url.hostname));
  if ((url.protocol !== "https:" && !privateHttp) || url.username || url.password || url.search || url.hash) {
    throw new Error("ZenTao BUG URL must use HTTPS or private-network HTTP");
  }
  const apiStyle: "v1" | "v2" | undefined = url.pathname.endsWith("/api.php/v2/bugs") ? "v2"
    : /\/api\.php\/v1\/products\/?$/.test(url.pathname) ? "v1" : undefined;
  if (!apiStyle) throw new Error("ZenTao BUG URL must be a v2 BUG endpoint or v1 products endpoint");
  if (apiStyle === "v1" && !url.pathname.endsWith("/")) url.pathname += "/";
  const timeoutMs = config.timeoutMs ?? 20_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) {
    throw new Error("ZenTao BUG timeout must be between 1 and 120000 milliseconds");
  }
  return { url, apiStyle, timeoutMs };
}

export function validateZentaoBugsEventsConfig(config: ZentaoBugsEventsConfig): void {
  settings(config);
}

function credential(value: string): string {
  const token = value.trim();
  if (!token || token.length > 8_192 || /[\r\n]/.test(token)) throw new Error("ZenTao BUG token is invalid");
  return token;
}

export function productKeys(value: string): Set<string> {
  const normalized = value.normalize("NFKC").toLocaleLowerCase("en-US").replace(/[\p{P}\p{S}\s]+/gu, "");
  const keys = new Set<string>();
  if (normalized) keys.add(normalized);
  if (normalized.startsWith("neewer") && normalized.length > 6) keys.add(normalized.slice(6));
  return keys;
}

function searchableProductText(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase("en-US").replace(/[\p{P}\p{S}\s]+/gu, "");
}

function productIdentity(value: unknown): { id: number; name: string } {
  const item = object(value);
  const id = bugId(item.id);
  const name = typeof item.name === "string" ? item.name.trim() : "";
  if (!id || !name || Array.from(name).length > 100) throw new Error("Invalid ZenTao product");
  return { id, name };
}

function assigneeIdentity(value: unknown): { account: string; name: string } {
  const item = object(value);
  const account = typeof item.account === "string" ? item.account.trim() : "";
  const name = typeof item.realname === "string" ? item.realname.trim() : "";
  if (!account || !name || Array.from(account).length > 100 || Array.from(name).length > 100
    || /[\r\n\u0000]/.test(account) || /[\r\n\u0000]/.test(name)) throw new Error("Invalid ZenTao user");
  return { account, name };
}

export class ZentaoProductResolutionError extends Error {
  constructor(readonly code: "unmatched" | "unauthorized" | "unavailable") {
    super(`ZenTao product resolution ${code}`);
  }
}

export class ZentaoAssigneeResolutionError extends Error {
  constructor(readonly code: "unauthorized" | "unavailable") {
    super(`ZenTao assignee resolution ${code}`);
  }
}

export class ZentaoCurrentUserResolutionError extends Error {
  constructor(readonly code: "unauthorized" | "unavailable") {
    super(`ZenTao current user resolution ${code}`);
  }
}

function attachmentBytes(attachment: ZentaoBugAttachment): ArrayBuffer {
  if (!attachment.fileName || attachment.fileName.length > 255 || /[\\/\r\n\u0000]/.test(attachment.fileName)
    || !attachment.mediaType || /[\r\n\u0000]/.test(attachment.mediaType) || !attachment.contentBase64) {
    throw new Error("ZenTao BUG attachment is invalid");
  }
  const content = Buffer.from(attachment.contentBase64, "base64");
  if (!content.length || content.toString("base64") !== attachment.contentBase64) {
    throw new Error("ZenTao BUG attachment is invalid");
  }
  const bytes = new Uint8Array(content.length);
  bytes.set(content);
  return bytes.buffer;
}

async function responseFailure(response: Response): Promise<string> {
  try {
    const value = object(await response.json());
    const message = typeof value.error === "string" ? value.error
      : typeof value.message === "string" ? value.message : "";
    const normalized = message.replace(/[\r\n\u0000-\u001f]+/g, " ").trim();
    return normalized ? `: ${Array.from(normalized).slice(0, 200).join("")}` : "";
  } catch { return ""; }
}

function checkedAttachments(attachments: ZentaoBugAttachment[]): ZentaoBugAttachment[] {
  if (!attachments.length || attachments.length > 10) throw new Error("ZenTao BUG attachments are invalid");
  const names = new Set<string>();
  for (const attachment of attachments) {
    attachmentBytes(attachment);
    const name = attachment.fileName.toLocaleLowerCase("en-US");
    if (names.has(name)) throw new Error("ZenTao BUG attachments are invalid");
    names.add(name);
  }
  return attachments;
}

function zentaoAttachments(attachments: ZentaoBugAttachment[]): ZentaoBugAttachment[] {
  return checkedAttachments(attachments).filter(attachment => attachment.role !== "reference_image");
}

function attachmentResults(value: unknown, attachments: ZentaoBugAttachment[]): ZentaoBugAttachmentResult[] | undefined {
  const results = attachments.map(attachment => {
    const fileId = uploadedFileId(value, attachment.fileName);
    return fileId ? { attached: true as const, fileName: attachment.fileName, fileId,
      ...(attachment.role ? { role: attachment.role } : {}) } : undefined;
  });
  return results.every(result => result !== undefined) ? results as ZentaoBugAttachmentResult[] : undefined;
}

function bugForm(input: ZentaoBugCreateInput, attachments: ZentaoBugAttachment[]): FormData {
  const form = new FormData();
  form.append("product", String(input.productID));
  form.append("title", input.title);
  for (const build of input.openedBuild) form.append("openedBuild[]", build);
  for (const field of ["project", "execution", "severity", "pri", "story"] as const) {
    if (input[field] !== undefined) form.append(field, String(input[field]));
  }
  for (const field of ["type", "os", "steps", "assignedTo"] as const) {
    if (input[field] !== undefined) form.append(field, input[field]);
  }
  for (const attachment of attachments) {
    form.append("files[]", new Blob([attachmentBytes(attachment)], { type: attachment.mediaType }), attachment.fileName);
  }
  return form;
}

function html(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function imageExtension(attachment: ZentaoBugAttachment): string | undefined {
  const extension = /\.([A-Za-z0-9]+)$/.exec(attachment.fileName)?.[1]?.toLowerCase();
  if (extension && ["gif", "jpeg", "jpg", "png"].includes(extension)) return extension;
  return ({ "image/gif": "gif", "image/jpeg": "jpg", "image/png": "png" } as Record<string, string>)[attachment.mediaType];
}

function richTextOnlyScreenshot(attachment: ZentaoBugAttachment): boolean {
  return attachment.category === "screenshot"
    && (attachment.role === "defect_screenshot" || attachment.role === "expected_screenshot");
}

function screenshotSteps(current: string | undefined, attachments: ZentaoBugAttachment[],
  uploaded: ZentaoBugAttachmentResult[], source: URL): { steps: string; screenshotFileIds: number[] } | undefined {
  const uploadedByName = new Map(uploaded.map(file => [file.fileName, file.fileId]));
  const screenshots = attachments.flatMap(attachment => {
    const fileId = uploadedByName.get(attachment.fileName);
    const extension = imageExtension(attachment);
    return attachment.category === "screenshot" && fileId && extension
      && (attachment.role === "defect_screenshot" || attachment.role === "expected_screenshot")
      ? [{ attachment, fileId, extension }] : [];
  });
  if (!screenshots.length) return undefined;
  const imageBlock = (role: "defect_screenshot" | "expected_screenshot") => screenshots
    .filter(({ attachment }) => attachment.role === role)
    .map(({ attachment, fileId, extension }) =>
      `<p><img src="${legacyFileReadPath(source, fileId, extension)}" alt="${html(attachment.fileName)}" /></p>`)
    .join("");
  const defectImages = imageBlock("defect_screenshot");
  const expectedImages = imageBlock("expected_screenshot");
  const expectedBoundary = "<p><br /></p><p><strong>[期望结果]</strong></p>";
  let steps = current?.trim() ?? "";
  const expectedIndex = steps.indexOf(expectedBoundary);
  if (defectImages) {
    steps = expectedIndex >= 0
      ? `${steps.slice(0, expectedIndex)}${defectImages}${steps.slice(expectedIndex)}`
      : `${steps}${defectImages}`;
  }
  if (expectedImages) steps += expectedImages;
  return { steps,
    screenshotFileIds: screenshots.map(image => image.fileId) };
}

function editForm(input: ZentaoBugCreateInput, steps: string): FormData {
  const form = new FormData();
  form.append("title", input.title);
  for (const build of input.openedBuild) form.append("openedBuild[]", build);
  for (const field of ["project", "execution", "severity", "pri", "story"] as const) {
    if (input[field] !== undefined) form.append(field, String(input[field]));
  }
  for (const field of ["type", "os", "assignedTo"] as const) {
    if (input[field] !== undefined) form.append(field, input[field]);
  }
  form.append("steps", steps);
  return form;
}

function responseSteps(value: unknown): string | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const objectValue = value as JsonObject;
  if (typeof objectValue.steps === "string") return objectValue.steps;
  return responseSteps(objectValue.bug) ?? responseSteps(objectValue.data);
}

function containsScreenshots(steps: string | undefined, fileIds: number[]): boolean {
  return Boolean(steps) && fileIds.every(fileId => steps!.includes(`{${fileId}.`)
    || steps!.includes(`file-read-${fileId}.`) || steps!.includes(`fileID=${fileId}`));
}

export class HttpZentaoBugsClient implements ZentaoBugsClient {
  private readonly url: URL;
  private readonly apiStyle: "v1" | "v2";
  private readonly timeoutMs: number;

  constructor(config: ZentaoBugsEventsConfig, private readonly request: typeof fetch = fetch) {
    const normalized = settings(config);
    this.url = normalized.url;
    this.apiStyle = normalized.apiStyle;
    this.timeoutMs = normalized.timeoutMs;
  }

  bugViewUrl(bugIdValue: number): string {
    const id = bugId(bugIdValue);
    if (!id) throw new Error("Invalid ZenTao BUG identity");
    return browserBugUrl(this.url, id).toString();
  }

  async resolveCurrentUser(token: string, signal?: AbortSignal): Promise<{ account: string; name: string }> {
    const requestToken = credential(token);
    const requestSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs);
    try {
      const response = await this.request(currentUserUrl(this.url), {
        headers: { token: requestToken, Accept: "application/json" }, signal: requestSignal, redirect: "error",
      });
      if (response.status === 401 || response.status === 403) throw new ZentaoCurrentUserResolutionError("unauthorized");
      if (!response.ok) throw new Error();
      const data = object(await response.json());
      if (data.status !== undefined && data.status !== "success") throw new Error();
      const user = assigneeIdentity(data.profile);
      const profile = object(data.profile);
      if (profile.deleted === true || String(profile.deleted) === "1") throw new Error();
      return user;
    } catch (error) {
      if (error instanceof ZentaoCurrentUserResolutionError) throw error;
      throw new ZentaoCurrentUserResolutionError("unavailable");
    }
  }

  async listProducts(token: string, signal?: AbortSignal) {
    const requestToken = credential(token);
    const requestSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs);
    const products = new Map<number, { id: number; name: string }>();
    const pageSize = 1_000;
    try {
      for (let page = 1; page <= 100; page++) {
        const url = productsUrl(this.url);
        url.search = new URLSearchParams({ browseType: "all", orderBy: "id_asc", recPerPage: String(pageSize),
          pageID: String(page) }).toString();
        const response = await this.request(url, { headers: { token: requestToken, Accept: "application/json" },
          signal: requestSignal, redirect: "error" });
        if (response.status === 401 || response.status === 403) {
          throw new ZentaoProductResolutionError("unauthorized");
        }
        if (!response.ok) throw new Error();
        const data = object(await response.json());
        if (data.status !== undefined && data.status !== "success") throw new Error();
        if (!Array.isArray(data.products)) throw new Error();
        let added = 0;
        for (const raw of data.products) {
          if (raw && typeof raw === "object" && !Array.isArray(raw)
            && ((raw as JsonObject).deleted === true || String((raw as JsonObject).deleted) === "1")) continue;
          const product = productIdentity(raw);
          if (!products.has(product.id)) added++;
          products.set(product.id, product);
        }
        const pager = data.pager === undefined ? undefined : object(data.pager);
        const pageTotal = pager?.pageTotal === undefined ? 0 : Number(pager.pageTotal);
        if (!Number.isSafeInteger(pageTotal) || pageTotal < 0 || pageTotal > 100) throw new Error();
        if ((pageTotal > 0 && page >= pageTotal) || (!pageTotal && data.products.length < pageSize)) break;
        if (!added) throw new Error();
        if (page === 100) throw new Error();
      }
    } catch (error) {
      if (error instanceof ZentaoProductResolutionError) throw error;
      throw new ZentaoProductResolutionError("unavailable");
    }
    return [...products.values()];
  }

  async resolveProduct(promptValue: string, token: string,
    signal?: AbortSignal): Promise<{ id: number; name: string }> {
    const prompt = promptValue.trim();
    if (!prompt || Array.from(prompt).length > 16_000 || prompt.includes("\u0000")) {
      throw new ZentaoProductResolutionError("unmatched");
    }
    const products = await this.listProducts(token, signal);
    const searchable = searchableProductText(prompt);
    const matches = products.map(product => ({ product,
      score: Math.max(0, ...[...productKeys(product.name)].filter(key => searchable.includes(key)).map(key => key.length)) }))
      .filter(match => match.score > 0);
    const bestScore = Math.max(0, ...matches.map(match => match.score));
    const best = matches.filter(match => match.score === bestScore);
    if (best.length !== 1) throw new ZentaoProductResolutionError("unmatched");
    return best[0]!.product;
  }

  async resolveAssignee(nameValue: string, token: string,
    signal?: AbortSignal): Promise<{ account: string; name: string } | undefined> {
    const name = nameValue.trim();
    if (!name || Array.from(name).length > 100 || /[\r\n\u0000]/.test(name)) return undefined;
    const requestToken = credential(token);
    const requestSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs);
    const users = new Map<string, { account: string; name: string }>();
    const pageSize = 1_000;
    try {
      for (let page = 1; page <= 100; page++) {
        const url = usersUrl(this.url);
        url.search = new URLSearchParams({ recPerPage: String(pageSize), pageID: String(page) }).toString();
        const response = await this.request(url, { headers: { token: requestToken, Accept: "application/json" },
          signal: requestSignal, redirect: "error" });
        if (response.status === 401 || response.status === 403) throw new ZentaoAssigneeResolutionError("unauthorized");
        if (!response.ok) throw new Error();
        const data = object(await response.json());
        if (data.status !== undefined && data.status !== "success") throw new Error();
        if (!Array.isArray(data.users)) throw new Error();
        let added = 0;
        for (const raw of data.users) {
          if (raw && typeof raw === "object" && !Array.isArray(raw)
            && ((raw as JsonObject).deleted === true || String((raw as JsonObject).deleted) === "1")) continue;
          const user = assigneeIdentity(raw);
          if (!users.has(user.account)) added++;
          users.set(user.account, user);
        }
        const pager = data.pager === undefined ? undefined : object(data.pager);
        const pageTotal = pager?.pageTotal === undefined ? 0 : Number(pager.pageTotal);
        if (!Number.isSafeInteger(pageTotal) || pageTotal < 0 || pageTotal > 100) throw new Error();
        if ((pageTotal > 0 && page >= pageTotal) || (!pageTotal && data.users.length < pageSize)) break;
        if (!added || page === 100) throw new Error();
      }
    } catch (error) {
      if (error instanceof ZentaoAssigneeResolutionError) throw error;
      throw new ZentaoAssigneeResolutionError("unavailable");
    }
    const normalized = name.normalize("NFKC").toLocaleLowerCase("en-US");
    const matches = [...users.values()].filter(user => user.name.normalize("NFKC").toLocaleLowerCase("en-US") === normalized
      || user.account.normalize("NFKC").toLocaleLowerCase("en-US") === normalized);
    return matches.length === 1 ? matches[0] : undefined;
  }

  private async embedScreenshots(id: number, input: ZentaoBugCreateInput, attachments: ZentaoBugAttachment[],
    uploaded: ZentaoBugAttachmentResult[], token: string, signal: AbortSignal) {
    const prepared = screenshotSteps(input.steps, attachments, uploaded, this.url);
    if (!prepared) return undefined;
    const { productID: _productID, ...editable } = input;
    try {
      const response = this.apiStyle === "v1"
        ? await this.request(legacyBugEditUrl(this.url, id, "json"), { method: "POST",
          headers: { token, Accept: "application/json", Referer: legacyBugEditUrl(this.url, id, "html").toString(),
            "X-Requested-With": "XMLHttpRequest" }, body: editForm(input, prepared.steps), signal, redirect: "error" })
        : await this.request(bugUrl(this.url, id), { method: "PUT",
          headers: { token, Accept: "application/json", "content-type": "application/json" },
          body: JSON.stringify({ ...editable, steps: prepared.steps }), signal, redirect: "error" });
      if (!response.ok) throw new Error();
      const result = object(await response.json());
      if (result.status !== undefined && result.status !== "success") throw new Error();
      if (result.result !== undefined && result.result !== "success") throw new Error();
      let steps = responseSteps(result);
      if (!containsScreenshots(steps, prepared.screenshotFileIds)) {
        const detail = await this.request(bugUrl(this.url, id), { method: "GET",
          headers: { token, Accept: "application/json" }, signal, redirect: "error" });
        if (!detail.ok) throw new Error();
        steps = responseSteps(object(await detail.json()));
      }
      return { embedded: containsScreenshots(steps, prepared.screenshotFileIds),
        screenshotFileIds: prepared.screenshotFileIds };
    } catch {
      return { embedded: false, screenshotFileIds: prepared.screenshotFileIds };
    }
  }

  private async uploadEditorScreenshots(id: number, attachments: ZentaoBugAttachment[], token: string,
    signal: AbortSignal): Promise<ZentaoBugAttachmentResult[]> {
    const uploaded: ZentaoBugAttachmentResult[] = [];
    for (const attachment of attachments) {
      if (!imageExtension(attachment)) throw new Error("ZenTao BUG rich-text screenshot is invalid");
      const uid = randomUUID().replace(/-/g, "");
      const form = new FormData();
      form.append("imgFile", new Blob([attachmentBytes(attachment)], { type: attachment.mediaType }), attachment.fileName);
      let result: JsonObject;
      try {
        const response = await this.request(editorImageUploadUrl(this.url, id, uid), {
          method: "POST", headers: { token, Accept: "application/json",
            Referer: legacyBugEditUrl(this.url, id, "html").toString(), "X-Requested-With": "XMLHttpRequest" },
          body: form, signal, redirect: "error",
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        result = object(await response.json());
      } catch (error) {
        const reason = error instanceof Error && /^HTTP \d+$/.test(error.message) ? ` ${error.message}` : "";
        throw new Error(`ZenTao BUG rich-text screenshot upload failed${reason}`);
      }
      if ((result.status !== undefined && result.status !== "success")
        || (result.result !== undefined && result.result !== "success")) {
        throw new Error("ZenTao BUG rich-text screenshot upload rejected");
      }
      const fileId = attachmentId(result.id) ?? attachmentId((result.data as JsonObject | undefined)?.id);
      if (!fileId) throw new Error("ZenTao BUG rich-text screenshot identity unavailable");
      uploaded.push({ attached: true, fileName: attachment.fileName, fileId,
        ...(attachment.role ? { role: attachment.role } : {}) });
    }
    return uploaded;
  }

  private async embedEditorScreenshots(id: number, input: ZentaoBugCreateInput,
    attachments: ZentaoBugAttachment[], uploaded: ZentaoBugAttachmentResult[],
    editorScreenshots: ZentaoBugAttachment[], token: string, signal: AbortSignal) {
    let editorUploaded: ZentaoBugAttachmentResult[];
    try {
      editorUploaded = await this.uploadEditorScreenshots(id, editorScreenshots, token, signal);
    } catch {
      return { embedded: false, screenshotFileIds: [], warning: SCREENSHOT_UPLOAD_WARNING };
    }
    const richText = await this.embedScreenshots(id, input, attachments,
      [...uploaded, ...editorUploaded], token, signal);
    return richText && !richText.embedded ? { ...richText, warning: SCREENSHOT_EMBED_WARNING } : richText;
  }

  async findCreatedBug(productId: number, creationKey: string, token: string,
    signal?: AbortSignal): Promise<ZentaoBugCreateWithAttachmentResult | undefined> {
    if (!Number.isSafeInteger(productId) || productId < 1 || !new RegExp(`^(?:${PLATFORM_SUBMISSION_PREFIX}|horizon-)[a-f0-9]{64}$`).test(creationKey)) throw new Error("Invalid creation lookup");
    const requestToken = credential(token);
    const requestSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs);
    const seen = new Set<number>();
    const matches: number[] = [];
    try {
      for (let page = 1; page <= 100; page++) {
        const url = productsUrl(this.url);
        url.pathname += `/${productId}/bugs`;
        url.search = new URLSearchParams({ browseType: "all", orderBy: "id_desc", recPerPage: "100", pageID: String(page) }).toString();
        const response = await this.request(url, { headers: { token: requestToken, Accept: "application/json" },
          signal: requestSignal, redirect: "error" });
        if (!response.ok) throw new Error();
        const data = object(await response.json());
        if ((data.status !== undefined && data.status !== "success") || !Array.isArray(data.bugs)) throw new Error();
        for (const raw of data.bugs) {
          const entry = object(raw), id = bugId(entry.id);
          if (!id || seen.has(id)) throw new Error();
          seen.add(id);
          const detailResponse = await this.request(bugUrl(this.url, id), { headers: { token: requestToken, Accept: "application/json" },
            signal: requestSignal, redirect: "error" });
          if (!detailResponse.ok) throw new Error();
          const detail = object(await detailResponse.json());
          if (detail.status !== undefined && detail.status !== "success") throw new Error();
          const bug = object(detail.bug ?? detail.data ?? detail);
          if (bugId(bug.id) !== id || bugId(bug.product) !== productId) throw new Error();
          if (typeof bug.steps === "string" && new RegExp(`(?:<!--\\s*)?${PLATFORM_SUBMISSION_LABEL}:\\s*${creationKey}(?:\\s*-->)?(?![a-f0-9])`).test(bug.steps)) matches.push(id);
        }
        const pager = data.pager === undefined ? undefined : object(data.pager);
        const total = pager?.pageTotal === undefined ? undefined : Number(pager.pageTotal);
        if (total === 0 && data.bugs.length === 0 && page === 1) return undefined;
        if (total !== undefined && (!Number.isSafeInteger(total) || total < page || total > 100)) throw new Error();
        if (page === total || (total === undefined && data.bugs.length < 100)) {
          if (matches.length > 1) throw new Error();
          return matches[0] ? { created: true, bugId: matches[0], attachments: [],
            richText: { embedded: false, screenshotFileIds: [], warning: "已核实原 BUG；附件和截图状态请在禅道中检查。" } } : undefined;
        }
      }
      throw new Error();
    } catch { throw new Error("ZenTao creation outcome could not be verified"); }
  }

  async createBug(input: ZentaoBugCreateInput, token: string, signal?: AbortSignal): Promise<ZentaoBugCreateResult> {
    const requestToken = credential(token);
    let response: Response;
    try {
      const requestSignal = signal
        ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs);
      const url = this.apiStyle === "v1" ? new URL(`${input.productID}/bugs`, this.url) : this.url;
      const body = this.apiStyle === "v1" ? (({ productID: _productID, ...bug }) => bug)(input) : input;
      response = await this.request(url, {
        method: "POST",
        headers: { token: requestToken, Accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: requestSignal,
        redirect: "error",
      });
    } catch { throw new Error("ZenTao BUG creation failed or timed out"); }
    if (!response.ok) throw new Error(`ZenTao BUG creation HTTP ${response.status}`);
    let result: JsonObject;
    try { result = object(await response.json()); }
    catch { throw new Error("Invalid ZenTao BUG creation response"); }
    if (result.status !== undefined && result.status !== "success") throw new Error("ZenTao BUG creation rejected");
    const bug = result.bug && typeof result.bug === "object" && !Array.isArray(result.bug) ? result.bug as JsonObject : undefined;
    const data = result.data && typeof result.data === "object" && !Array.isArray(result.data) ? result.data as JsonObject : undefined;
    const id = bugId(bug?.id) ?? bugId(result.id) ?? bugId(data?.id);
    return { created: true, ...(id ? { bugId: id } : {}) };
  }

  async createBugWithFiles(input: ZentaoBugCreateInput, attachmentsValue: ZentaoBugAttachment[], token: string,
    signal?: AbortSignal): Promise<ZentaoBugCreateWithAttachmentResult> {
    const attachments = zentaoAttachments(attachmentsValue);
    const editorScreenshots = attachments.filter(richTextOnlyScreenshot);
    const fileAttachments = attachments.filter(attachment => !richTextOnlyScreenshot(attachment));
    const requestToken = credential(token);
    const requestSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs);
    if (this.apiStyle === "v2") {
      const created = await this.createBug(input, requestToken, requestSignal);
      if (!created.bugId) throw new Error("ZenTao BUG identity unavailable");
      const uploaded = fileAttachments.length
        ? await this.attachFiles(created.bugId, fileAttachments, requestToken, requestSignal) : [];
      const richText = await this.embedEditorScreenshots(created.bugId, input, attachments,
        uploaded, editorScreenshots, requestToken, requestSignal);
      return { ...created, bugId: created.bugId, attachments: uploaded, ...(richText ? { richText } : {}) };
    }
    const url = legacyBugCreateUrl(this.url, input.productID, "json");
    const referer = legacyBugCreateUrl(this.url, input.productID, "html");
    let result: JsonObject;
    try {
      const response = await this.request(url, { method: "POST", headers: { token: requestToken, Accept: "application/json",
        Referer: referer.toString(), "X-Requested-With": "XMLHttpRequest" },
        body: bugForm(input, fileAttachments), signal: requestSignal, redirect: "error" });
      if (!response.ok) throw new Error(`HTTP ${response.status}${await responseFailure(response)}`);
      result = object(await response.json());
    } catch (error) {
      const reason = error instanceof Error && /^HTTP \d+/.test(error.message) ? ` ${error.message}` : "";
      throw new Error(`ZenTao BUG creation with attachment failed${reason}`);
    }
    if (result.status !== undefined && result.status !== "success") {
      throw new Error("ZenTao BUG creation with attachment rejected");
    }
    if (result.result !== undefined && result.result !== "success") {
      throw new Error("ZenTao BUG creation with attachment rejected");
    }
    const bug = result.bug && typeof result.bug === "object" && !Array.isArray(result.bug) ? result.bug as JsonObject : undefined;
    const data = result.data && typeof result.data === "object" && !Array.isArray(result.data) ? result.data as JsonObject : undefined;
    const id = bugId(bug?.id) ?? bugId(result.id) ?? bugId(data?.id);
    if (!id) throw new Error("ZenTao BUG identity unavailable");
    let uploaded = attachmentResults(result, fileAttachments);
    if (!uploaded) {
      try {
        const response = await this.request(bugUrl(this.url, id), { method: "GET",
          headers: { token: requestToken, Accept: "application/json" }, signal: requestSignal, redirect: "error" });
        if (!response.ok) throw new Error();
        uploaded = attachmentResults(object(await response.json()), fileAttachments);
      } catch { throw new Error("ZenTao BUG creation attachment could not be verified"); }
    }
    if (!uploaded) throw new Error("ZenTao BUG creation attachment could not be verified");
    const richText = await this.embedEditorScreenshots(id, input, attachments,
      uploaded, editorScreenshots, requestToken, requestSignal);
    return { created: true, bugId: id, attachments: uploaded, ...(richText ? { richText } : {}) };
  }

  async attachFiles(bugIdValue: number, attachmentsValue: ZentaoBugAttachment[], token: string,
    signal?: AbortSignal): Promise<ZentaoBugAttachmentResult[]> {
    const id = bugId(bugIdValue);
    if (!id) throw new Error("ZenTao BUG identity is invalid");
    const attachments = zentaoAttachments(attachmentsValue);
    if (!attachments.length) return [];
    const requestToken = credential(token);
    const requestSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs);
    if (this.apiStyle === "v1") {
      const temporary = new Map<string, number>();
      for (const attachment of attachments) {
        const uid = `${PLATFORM_SUBMISSION_PREFIX}${randomUUID()}`;
        const upload = new FormData();
        upload.append("uid", uid);
        upload.append("imgFile", new Blob([attachmentBytes(attachment)], { type: attachment.mediaType }), attachment.fileName);
        let uploadResult: JsonObject;
        try {
          const response = await this.request(temporaryFileUrl(this.url), { method: "POST",
            headers: { token: requestToken, Accept: "application/json" }, body: upload,
            signal: requestSignal, redirect: "error" });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          uploadResult = object(await response.json());
        } catch (error) {
          const reason = error instanceof Error && /^HTTP \d+$/.test(error.message) ? ` ${error.message}` : "";
          throw new Error(`ZenTao BUG temporary attachment upload failed${reason}`);
        }
        if (uploadResult.status !== undefined && uploadResult.status !== "success") {
          throw new Error("ZenTao BUG temporary attachment upload rejected");
        }
        const temporaryId = attachmentId(uploadResult.id)
          ?? attachmentId((uploadResult.data as JsonObject | undefined)?.id);
        if (!temporaryId) throw new Error("ZenTao BUG temporary attachment identity unavailable");
        temporary.set(attachment.fileName, temporaryId);
        try {
          const response = await this.request(bugUrl(this.url, id), { method: "PUT",
            headers: { token: requestToken, Accept: "application/json", "content-type": "application/json" },
            body: JSON.stringify({ uid }), signal: requestSignal, redirect: "error" });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const result = object(await response.json());
          if (result.status !== undefined && result.status !== "success") throw new Error("rejected");
        } catch (error) {
          const reason = error instanceof Error && /^HTTP \d+$/.test(error.message) ? ` ${error.message}` : "";
          throw new Error(`ZenTao BUG attachment association failed${reason}`);
        }
      }
      try {
        const response = await this.request(bugUrl(this.url, id), { method: "GET",
          headers: { token: requestToken, Accept: "application/json" }, signal: requestSignal, redirect: "error" });
        if (!response.ok) throw new Error();
        const uploaded = attachmentResults(object(await response.json()), attachments);
        if (!uploaded || uploaded.some(file => file.fileId !== temporary.get(file.fileName))) throw new Error();
        return uploaded;
      } catch { throw new Error("ZenTao BUG attachment could not be verified"); }
    }
    const form = new FormData();
    const url = attachmentUrl(this.url);
    for (const attachment of attachments) {
      form.append("files[]", new Blob([attachmentBytes(attachment)], { type: attachment.mediaType }), attachment.fileName);
    }
    form.append("objectType", "bug");
    form.append("objectID", String(id));
    let response: Response;
    try {
      response = await this.request(url, { method: "POST", headers: { token: requestToken, Accept: "application/json" },
        body: form, signal: requestSignal, redirect: "error" });
    } catch { throw new Error("ZenTao BUG attachment failed or timed out"); }
    if (!response.ok) throw new Error(`ZenTao BUG attachment HTTP ${response.status}`);
    let result: JsonObject;
    try { result = object(await response.json()); }
    catch { throw new Error("Invalid ZenTao BUG attachment response"); }
    if (result.status !== undefined && result.status !== "success") throw new Error("ZenTao BUG attachment rejected");
    const direct = attachmentResults(result, attachments);
    if (direct) return direct;
    const responseFileId = attachmentId(result.id) ?? attachmentId((result.data as JsonObject | undefined)?.id);
    if (responseFileId && attachments.length === 1) {
      return [{ attached: true, fileName: attachments[0]!.fileName, fileId: responseFileId,
        ...(attachments[0]!.role ? { role: attachments[0]!.role } : {}) }];
    }
    try {
      const detail = await this.request(bugUrl(this.url, id), { method: "GET",
        headers: { token: requestToken, Accept: "application/json" }, signal: requestSignal, redirect: "error" });
      if (!detail.ok) throw new Error();
      const uploaded = attachmentResults(object(await detail.json()), attachments);
      if (!uploaded) throw new Error();
      return uploaded;
    } catch { throw new Error("ZenTao BUG attachment could not be verified"); }
  }
}
