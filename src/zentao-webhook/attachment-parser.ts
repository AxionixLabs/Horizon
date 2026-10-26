import { execFile } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { bugStepsText } from "./steps.js";

const execute = promisify(execFile);
const archiveTool = process.platform === "win32" ? "tar" : "bsdtar";
export type DocumentTool = (command: string, args: string[], signal: AbortSignal) => Promise<Buffer>;
export const runDocumentTool: DocumentTool = async (command, args, signal) => {
  const result = await execute(command, args, { encoding: "buffer", timeout: 20_000, maxBuffer: 4 * 1024 * 1024,
    signal, windowsHide: true, env: { ...process.env, OMP_THREAD_LIMIT: "1" } });
  return result.stdout;
};
export interface ParsedAttachment { text: string; images: number; imagesRead: number; truncated: boolean; partial: boolean; reason?: string }

export function htmlDocumentText(html: string): string {
  return bugStepsText(html.replace(/<(nav|header|footer)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<\/?(?:section|article|main|label|option|button)\b[^>]*>/gi, "\n"));
}
function wordText(xml: string): string {
  return bugStepsText(xml.replace(/<w:(?:tab|br)\b[^>]*\/?\s*>/g, "\n").replace(/<\/w:p>/g, "\n")
    .replace(/<\/w:tc>/g, " | ").replace(/<[^>]*>/g, ""));
}
function safeImage(bytes: Buffer): boolean {
  if (bytes.length > 24 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
    return width > 0 && height > 0 && width * height <= 25_000_000;
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    for (let i = 2; i + 8 < bytes.length;) {
      if (bytes[i] !== 0xff) return false;
      const marker = bytes[i + 1]!;
      if (marker === 0xff) { i++; continue; }
      if ([0xc0, 0xc1, 0xc2].includes(marker)) {
        const height = bytes.readUInt16BE(i + 5), width = bytes.readUInt16BE(i + 7);
        return width > 0 && height > 0 && width * height <= 25_000_000;
      }
      const size = bytes.readUInt16BE(i + 2);
      if (size < 2) return false;
      i += size + 2;
    }
  }
  return false;
}

/** Read bounded archive members to stdout; never extract archive paths to the filesystem or execute HTML. */
export async function parseAttachment(bytes: Buffer, extension: string, ocr: boolean, signal: AbortSignal,
  run: DocumentTool = runDocumentTool): Promise<ParsedAttachment> {
  const folder = await mkdtemp(join(tmpdir(), "relayhub-task-"));
  const result: ParsedAttachment = { text: "", images: 0, imagesRead: 0, truncated: false, partial: false };
  let sequence = 0;
  const image = async (data: Buffer) => {
    result.images++;
    if (!ocr || result.images > 8 || !safeImage(data)) { result.partial = true; result.reason = "images_not_read"; return; }
    try {
      const path = join(folder, `image-${sequence++}.bin`);
      await writeFile(path, data, { mode: 0o600 });
      const text = (await run("tesseract", [path, "stdout", "-l", "chi_sim+eng", "--psm", "11"], signal)).toString("utf8").trim();
      result.imagesRead++;
      if (text) result.text += `\n[图片 OCR，可能有识别误差]\n${text}`;
      else { result.partial = true; result.reason = "ocr_no_text"; }
    } catch { result.partial = true; result.reason = "ocr_unavailable"; }
  };
  const parse = async (data: Buffer, ext: string, nested = false): Promise<void> => {
    signal.throwIfAborted();
    if (["png", "jpg", "jpeg"].includes(ext)) return image(data);
    if (["txt", "md", "csv", "json", "html", "htm"].includes(ext)) {
      const content = data.toString("utf8");
      result.text += "\n" + (["html", "htm"].includes(ext) ? htmlDocumentText(content) : content);
      return;
    }
    if (!["docx", "zip", "rar"].includes(ext) || nested && ext !== "docx") {
      result.partial = true; result.reason = "unsupported_format"; return;
    }
    const path = join(folder, `archive-${sequence++}.${ext}`);
    await writeFile(path, data, { mode: 0o600 });
    const names = (await run(archiveTool, ["-tf", path], signal)).toString("utf8").split(/\r?\n/).filter(Boolean);
    if (names.length > 256 || names.some(name => /(?:^|[\\/])\.\.(?:[\\/]|$)|^[\\/]|^[a-z]:|[\u0000-\u001f]/i.test(name))) {
      throw new Error("Unsafe or excessive archive entries");
    }
    const entry = (name: string) => run(archiveTool, ["-xOf", path, "--", name], signal);
    if (ext === "docx") {
      if (!names.includes("word/document.xml")) throw new Error("Invalid Word document");
      result.text += "\n" + wordText((await entry("word/document.xml")).toString("utf8"));
      const images = names.filter(name => /^word\/media\/[^/]+$/i.test(name));
      for (const name of images.slice(0, 8)) await image(await entry(name));
      if (images.length > 8) { result.images += images.length - 8; result.partial = true; result.reason = "image_limit"; }
    } else {
      const files = names.filter(name => !name.endsWith("/"));
      if (files.length > 12) { result.partial = true; result.reason = "entry_limit"; }
      for (const name of files.slice(0, 12)) {
        const memberExt = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
        if (!["docx", "html", "htm", "txt", "md", "csv", "json", "png", "jpg", "jpeg"].includes(memberExt)) {
          result.partial = true; result.reason = "unsupported_member"; continue;
        }
        result.text += `\n[压缩包文件：${name}]\n`;
        // A single-member RAR may use a legacy filename encoding; stdout avoids re-encoding its name.
        await parse(files.length === 1 ? await run(archiveTool, ["-xOf", path], signal) : await entry(name), memberExt, true);
      }
    }
  };
  try {
    await parse(bytes, extension.toLowerCase());
    const chars = Array.from(result.text.trim());
    result.truncated = chars.length > 12_000;
    result.text = chars.slice(0, 12_000).join("");
    result.partial ||= result.truncated;
    return result;
  } finally {
    const target = resolve(folder), root = resolve(tmpdir()) + sep;
    if (target.startsWith(root) && target.slice(root.length).startsWith("relayhub-task-")) await rm(target, { recursive: true, force: true });
  }
}
