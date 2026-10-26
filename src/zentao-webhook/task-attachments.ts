import type { AttachmentEvidence, TaskAttachment } from "./task-payload.js";
import { htmlDocumentText, parseAttachment } from "./attachment-parser.js";
import { responseBytes } from "./task-client.js";

function externalAllowed(url: URL): boolean {
  return url.protocol === "https:" && !url.username && !url.password && !url.port
    && ["feishu.cn", "modao.cc"].some(host => url.hostname === host || url.hostname.endsWith(`.${host}`));
}

/** External document reads never receive ZenTao cookies, tokens or arbitrary-host redirects. */
export async function externalDocument(url: string, signal: AbortSignal, request: typeof fetch = fetch): Promise<string> {
  let target = new URL(url);
  for (let redirects = 0; redirects <= 3; redirects++) {
    if (!externalAllowed(target)) throw new Error("external_host_not_allowed");
    const response = await request(target, { redirect: "manual", credentials: "omit", signal, headers: { Accept: "text/html" } });
    if (response.status >= 300 && response.status < 400 && response.headers.get("location")) {
      target = new URL(response.headers.get("location")!, target); continue;
    }
    if (!response.ok) throw new Error("external_access_unavailable");
    const html = (await responseBytes(response, 2 * 1024 * 1024, signal)).toString("utf8");
    const content = htmlDocumentText(html);
    if (/\/(?:login|signin|passport|accounts)(?:\/|$)/i.test(target.pathname)
      || /登录后查看|登录以查看|无权访问|没有访问权限|需要登录|request access|sign in to view/i.test(content)) throw new Error("external_access_required");
    if (!/<(?:article|main)\b/i.test(html) || content.length < 200) throw new Error("external_dynamic_or_empty");
    return content;
  }
  throw new Error("external_redirect_limit");
}

export async function collectTaskAttachments(files: TaskAttachment[], download: (file: TaskAttachment, signal: AbortSignal, max: number) => Promise<Buffer>,
  ocr: boolean, caller: AbortSignal, parse = parseAttachment, external = externalDocument): Promise<AttachmentEvidence[]> {
  const signal = AbortSignal.any([caller, AbortSignal.timeout(120_000)]), results: AttachmentEvidence[] = [];
  let totalBytes = 0;
  for (const [index, file] of files.entries()) {
    const result: AttachmentEvidence = { ...file, status: "unavailable", text: "", images: 0, imagesRead: 0, truncated: false };
    results.push(result);
    if (index >= 12 || totalBytes >= 24 * 1024 * 1024 || signal.aborted) { result.reason = "collection_limit"; continue; }
    try {
      if (file.source === "link") {
        const content = Array.from(await external(file.url, signal));
        result.truncated = content.length > 12_000;
        result.text = content.slice(0, 12_000).join(""); result.status = result.truncated ? "partial" : "parsed";
      } else {
        if (!/^(docx|zip|rar|txt|md|csv|json|html?|png|jpe?g)$/.test(file.extension)) {
          result.status = "unsupported"; result.reason = "unsupported_format"; continue;
        }
        const maxBytes = Math.min(8 * 1024 * 1024, 24 * 1024 * 1024 - totalBytes);
        if ((file.size ?? 0) > maxBytes) { result.reason = "file_size_limit"; continue; }
        const bytes = await download(file, signal, maxBytes); totalBytes += bytes.length;
        const parsed = await parse(bytes, file.extension, ocr, signal);
        Object.assign(result, parsed, { status: parsed.partial ? "partial" : "parsed" });
        if (!result.text) { result.status = "unavailable"; result.reason ??= "no_readable_content"; }
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : "";
      result.reason = /^external_[a-z_]+$/.test(reason) ? reason : signal.aborted ? "collection_timeout" : "read_or_parse_failed";
    }
  }
  return results;
}
