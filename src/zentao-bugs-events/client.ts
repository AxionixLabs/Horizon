import { randomUUID } from "node:crypto";
import type { ZentaoBugAttachment, ZentaoBugAttachmentResult, ZentaoBugCreateInput, ZentaoBugCreateResult,
  ZentaoBugsClient, ZentaoBugsEventsConfig, ZentaoBugCreateWithAttachmentResult } from "./types.js";

type JsonObject = Record<string, unknown>;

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

function bugUrl(source: URL, id: number): URL {
  const url = new URL(source);
  url.pathname = url.pathname
    .replace(/\/v1\/products\/?$/, `/v1/bugs/${id}`)
    .replace(/\/v2\/bugs$/, `/v2/bugs/${id}`);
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

function credential(value: string): string {
  const token = value.trim();
  if (!token || token.length > 8_192 || /[\r\n]/.test(token)) throw new Error("ZenTao BUG token is invalid");
  return token;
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

function attachmentResults(value: unknown, attachments: ZentaoBugAttachment[]): ZentaoBugAttachmentResult[] | undefined {
  const results = attachments.map(attachment => {
    const fileId = uploadedFileId(value, attachment.fileName);
    return fileId ? { attached: true as const, fileName: attachment.fileName, fileId } : undefined;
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
  for (const field of ["type", "steps", "assignedTo"] as const) {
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

function screenshotSteps(current: string | undefined, attachments: ZentaoBugAttachment[],
  uploaded: ZentaoBugAttachmentResult[], source: URL): { steps: string; screenshotFileIds: number[] } | undefined {
  const uploadedByName = new Map(uploaded.map(file => [file.fileName, file.fileId]));
  const screenshots = attachments.flatMap(attachment => {
    const fileId = uploadedByName.get(attachment.fileName);
    const extension = imageExtension(attachment);
    return attachment.category === "screenshot" && fileId && extension ? [{ attachment, fileId, extension }] : [];
  });
  if (!screenshots.length) return undefined;
  const block = `<p><strong>[相关截图]</strong></p>${screenshots.map(({ attachment, fileId, extension }) =>
    `<p><img src="${legacyFileReadPath(source, fileId, extension)}" alt="${html(attachment.fileName)}" /></p>`).join("")}`;
  return { steps: `${current?.trim() ?? ""}${current?.trim() ? "\n" : ""}${block}`,
    screenshotFileIds: screenshots.map(image => image.fileId) };
}

function editForm(input: ZentaoBugCreateInput, steps: string): FormData {
  const form = new FormData();
  form.append("title", input.title);
  for (const build of input.openedBuild) form.append("openedBuild[]", build);
  for (const field of ["project", "execution", "severity", "pri", "story"] as const) {
    if (input[field] !== undefined) form.append(field, String(input[field]));
  }
  for (const field of ["type", "assignedTo"] as const) {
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
    const attachments = checkedAttachments(attachmentsValue);
    const requestToken = credential(token);
    const requestSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs);
    if (this.apiStyle === "v2") {
      const created = await this.createBug(input, requestToken, requestSignal);
      if (!created.bugId) throw new Error("ZenTao BUG identity unavailable");
      const uploaded = await this.attachFiles(created.bugId, attachments, requestToken, requestSignal);
      const richText = await this.embedScreenshots(created.bugId, input, attachments, uploaded, requestToken, requestSignal);
      return { ...created, bugId: created.bugId, attachments: uploaded, ...(richText ? { richText } : {}) };
    }
    const url = legacyBugCreateUrl(this.url, input.productID, "json");
    const referer = legacyBugCreateUrl(this.url, input.productID, "html");
    let result: JsonObject;
    try {
      const response = await this.request(url, { method: "POST", headers: { token: requestToken, Accept: "application/json",
        Referer: referer.toString(), "X-Requested-With": "XMLHttpRequest" },
        body: bugForm(input, attachments), signal: requestSignal, redirect: "error" });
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
    let uploaded = attachmentResults(result, attachments);
    if (!uploaded) {
      try {
        const response = await this.request(bugUrl(this.url, id), { method: "GET",
          headers: { token: requestToken, Accept: "application/json" }, signal: requestSignal, redirect: "error" });
        if (!response.ok) throw new Error();
        uploaded = attachmentResults(object(await response.json()), attachments);
      } catch { throw new Error("ZenTao BUG creation attachment could not be verified"); }
    }
    if (!uploaded) throw new Error("ZenTao BUG creation attachment could not be verified");
    const richText = await this.embedScreenshots(id, input, attachments, uploaded, requestToken, requestSignal);
    return { created: true, bugId: id, attachments: uploaded, ...(richText ? { richText } : {}) };
  }

  async attachFiles(bugIdValue: number, attachmentsValue: ZentaoBugAttachment[], token: string,
    signal?: AbortSignal): Promise<ZentaoBugAttachmentResult[]> {
    const id = bugId(bugIdValue);
    if (!id) throw new Error("ZenTao BUG identity is invalid");
    const attachments = checkedAttachments(attachmentsValue);
    const requestToken = credential(token);
    const requestSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs);
    if (this.apiStyle === "v1") {
      const temporary = new Map<string, number>();
      for (const attachment of attachments) {
        const uid = `relayhub-${randomUUID()}`;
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
      return [{ attached: true, fileName: attachments[0]!.fileName, fileId: responseFileId }];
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
