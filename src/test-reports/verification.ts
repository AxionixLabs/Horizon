import { strFromU8, unzipSync } from "fflate";
import { renderTestReportDocx } from "./docx.js";
import { renderTestReportMarkdown } from "./page.js";
import type { TestReport } from "./types.js";
import { reportSignatureStatus, verifyArtifactManifest, type ReportArtifactManifest, type TestReportSigningConfig } from "./signing.js";

export interface ReportVerificationResult {
  ok: boolean;
  status: "valid" | "invalid" | "unsigned" | "key-unavailable";
  reportId?: string;
  reportVersion?: number;
  artifactName?: string;
  artifactFormat?: "docx" | "md";
  signerName?: string;
  signedAt?: string;
  fingerprint?: string;
  message: string;
}

function textEntry(entries: Record<string, Uint8Array>, name: string): string {
  const value = entries[name];
  if (!value) throw new Error(`验真包缺少 ${name}`);
  return strFromU8(value);
}

function isZip(buffer: Uint8Array): boolean { return buffer[0] === 0x50 && buffer[1] === 0x4b; }

function xmlText(value: string): string {
  return value.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&apos;", "'").replaceAll("&amp;", "&");
}

function reportIdFromMarkdown(value: string): string | undefined {
  const match = /\|\s*报告编号\s*\|\s*([A-Za-z0-9_-]{8,128})\s*\|/.exec(value);
  return match?.[1];
}

function reportIdFromDocx(buffer: Uint8Array): string | undefined {
  try {
    const document = strFromU8(unzipSync(buffer)["word/document.xml"] ?? new Uint8Array());
    const texts = [...document.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map(match => xmlText(match[1] ?? ""));
    const index = texts.findIndex(value => value.trim() === "报告编号");
    const value = index >= 0 ? texts[index + 1]?.trim() : undefined;
    return value && /^[A-Za-z0-9_-]{8,128}$/.test(value) ? value : undefined;
  } catch { return undefined; }
}

export function reportIdFromVerificationFile(buffer: Uint8Array): { id: string; format: "docx" | "md" | "bundle" } | undefined {
  if (isZip(buffer)) {
    try {
      const entries = unzipSync(buffer);
      if (entries["manifest.json"]) {
        const manifest = JSON.parse(textEntry(entries, "manifest.json")) as Partial<ReportArtifactManifest>;
        return typeof manifest.reportId === "string" ? { id: manifest.reportId, format: "bundle" } : undefined;
      }
      const id = reportIdFromDocx(buffer);
      return id ? { id, format: "docx" } : undefined;
    } catch { return undefined; }
  }
  const text = strFromU8(buffer);
  const markdownId = reportIdFromMarkdown(text);
  if (markdownId) return { id: markdownId, format: "md" };
  const docxId = reportIdFromDocx(buffer);
  return docxId ? { id: docxId, format: "docx" } : undefined;
}

function normalizeDocxEntry(name: string, value: string): string {
  if (name === "docProps/core.xml") return value.replace(/>\d{4}-\d{2}-\d{2}T[^<]+<\//g, ">normalized<\/");
  if (name === "word/document.xml") return value.replace(/r:id="[^"]+"/g, 'r:id="relationship"');
  if (name === "word/_rels/document.xml.rels") return value.replace(/Id="[^"]+"/g, 'Id="relationship"');
  return value;
}

function sameDocxContent(left: Uint8Array, right: Uint8Array): boolean {
  try {
    const actual = unzipSync(left);
    const expected = unzipSync(right);
    const names = [...new Set([...Object.keys(actual), ...Object.keys(expected)])].sort();
    return names.every(name => {
      const leftEntry = actual[name];
      const rightEntry = expected[name];
      if (!leftEntry || !rightEntry) return false;
      if (!name.endsWith(".xml") && !name.endsWith(".rels")) return Buffer.from(leftEntry).equals(Buffer.from(rightEntry));
      return normalizeDocxEntry(name, strFromU8(leftEntry)) === normalizeDocxEntry(name, strFromU8(rightEntry));
    });
  } catch { return false; }
}

export async function verifyReportFile(buffer: Uint8Array, report: TestReport, config?: TestReportSigningConfig): Promise<ReportVerificationResult> {
  const file = reportIdFromVerificationFile(buffer);
  const stored = verifyStoredReport(report, config);
  if (!file || file.format === "bundle") return { ...stored, artifactFormat: file?.format === "bundle" ? undefined : file?.format };
  const expected = file.format === "md"
    ? Buffer.from(renderTestReportMarkdown(report), "utf8")
    : await renderTestReportDocx(report, config?.verificationBaseUrl);
  const same = file.format === "md" ? Buffer.from(buffer).equals(expected) : sameDocxContent(buffer, expected);
  if (!stored.ok) return { ...stored, artifactFormat: file.format, artifactName: file.format === "md" ? "Markdown 原文件" : "DOCX 原文件" };
  return { ...stored, ok: same, status: same ? "valid" : "invalid", artifactFormat: file.format, artifactName: file.format === "md" ? "Markdown 原文件" : "DOCX 原文件",
    message: same ? "验真通过：平台签发记录和上传文件均未发现篡改" : "验真失败：上传文件内容与签发时的报告不一致" };
}

export function verifyReportDownloadPackage(buffer: Uint8Array, config?: TestReportSigningConfig): ReportVerificationResult {
  try {
    const entries = unzipSync(buffer);
    const manifest = JSON.parse(textEntry(entries, "manifest.json")) as ReportArtifactManifest;
    if (!manifest || typeof manifest !== "object" || !manifest.artifactName || !manifest.reportId) throw new Error("验真清单格式无效");
    const artifact = entries[manifest.artifactName];
    if (!artifact) throw new Error("验真包缺少报告文件");
    const signature = textEntry(entries, "manifest.sig").trim();
    if (!config?.publicKeys) return { ok: false, status: "key-unavailable", reportId: manifest.reportId, reportVersion: manifest.reportVersion,
      artifactName: manifest.artifactName, artifactFormat: manifest.artifactFormat, signerName: manifest.signerName,
      signedAt: manifest.reportSignature?.signedAt, fingerprint: manifest.reportFingerprint, message: "验真失败：系统未配置签名公钥" };
    const publicKeys = config.publicKeys;
    const status = verifyArtifactManifest(manifest, signature, artifact, publicKeys);
    const reportSignature = manifest.reportSignature;
    const message = status === "valid" ? "验真通过：签发记录和下载文件均未发现篡改" : status === "key-unavailable" ? "验真失败：签名公钥不可用" : status === "unsigned" ? "当前报告没有数字签名" : "验真失败：签名或报告文件已变化";
    return { ok: status === "valid", status, reportId: manifest.reportId, reportVersion: manifest.reportVersion, artifactName: manifest.artifactName,
      artifactFormat: manifest.artifactFormat, signerName: manifest.signerName, signedAt: reportSignature?.signedAt, fingerprint: manifest.reportFingerprint, message };
  } catch (error) {
    return { ok: false, status: "invalid", message: error instanceof Error ? error.message : "验真包无法读取" };
  }
}

export function verifyStoredReport(report: TestReport, config?: TestReportSigningConfig): ReportVerificationResult {
  const status = reportSignatureStatus(report, config);
  const signature = report.signatures?.at(-1);
  const message = status === "valid" ? "验真通过：报告签发记录有效" : status === "key-unavailable" ? "验真失败：签名公钥不可用" : status === "unsigned" ? "当前报告只有平台签发记录，没有数字签名" : "验真失败：报告内容或签发记录已变化";
  return { ok: status === "valid", status, reportId: report.id, reportVersion: report.version, signerName: signature?.displayName, signedAt: signature?.signedAt,
    fingerprint: report.fingerprint, message };
}

export const REPORT_VERIFICATION_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

export function renderReportVerificationPage(reportId?: string): string {
  const initial = reportId ? JSON.stringify(reportId).replaceAll("<", "\u003c") : "null";
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>报告验真 · Horizon</title><style>
:root{color-scheme:light;--ink:#1f2922;--muted:#69766d;--quiet:#91a097;--line:#d7ded8;--paper:#fff;--wash:#f5f7f4;--accent:#236c49;--accent-strong:#174f35;--accent-soft:#e8f2eb;--gold:#b4863e;--bad:#a6463d;--bad-soft:#fff2ef}*{box-sizing:border-box}body{margin:0;min-width:320px;background:#edf1ee;color:var(--ink);font:15px/1.6 system-ui,-apple-system,"Microsoft YaHei",sans-serif}.wrap{max-width:920px;margin:6vh auto;padding:0 24px}.card{background:var(--paper);border:1px solid var(--line);border-radius:20px;box-shadow:0 18px 44px #20382a12;overflow:hidden}.hero{display:flex;justify-content:space-between;gap:32px;padding:36px 40px 30px;border-bottom:1px solid var(--line);background:#fbfcfa}.eyebrow{display:flex;align-items:center;gap:10px;margin:0 0 13px;color:var(--accent);font:600 11px/1 ui-monospace,SFMono-Regular,Consolas,monospace;letter-spacing:.12em;text-transform:uppercase}.eyebrow i{display:block;width:7px;height:7px;border-radius:50%;background:var(--gold);box-shadow:0 0 0 3px #b4863e22}.hero h1{margin:0;font-size:30px;line-height:1.2;letter-spacing:-.02em}.hero p{max-width:540px;margin:12px 0 0;color:var(--muted)}.seal{display:grid;place-items:center;flex:none;width:92px;height:92px;border:1px solid #b9c8bc;border-radius:50%;color:var(--accent);font:600 11px/1.4 ui-monospace,SFMono-Regular,Consolas,monospace;text-align:center;letter-spacing:.08em;transform:rotate(9deg)}.seal:before{content:"";position:absolute;width:72px;height:72px;border:1px dashed #9db4a3;border-radius:50%}.seal span{position:relative}.body{padding:30px 40px 38px}.steps{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:26px}.step{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;color:var(--muted);font-size:13px;background:#fcfdfc}.step b{display:grid;place-items:center;width:24px;height:24px;border:1px solid #bac8bc;border-radius:50%;font:600 11px ui-monospace,SFMono-Regular,Consolas,monospace}.step.active{border-color:#9dbba7;color:var(--accent-strong);background:var(--accent-soft)}.step.active b{border-color:var(--accent);color:var(--paper);background:var(--accent)}.step.done{color:var(--accent)}.step.done b{border-color:var(--accent);color:var(--accent);background:#fff}.picker{position:relative;display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:16px;padding:18px 20px;border:1px dashed #a5bca9;border-radius:14px;background:var(--wash);cursor:pointer;transition:background .18s,border-color .18s}.picker:hover,.picker:focus-within,.picker.selected{border-color:var(--accent);background:#f0f7f1}.picker-icon{display:grid;place-items:center;width:42px;height:42px;border:1px solid #b7c9bc;border-radius:10px;color:var(--accent);background:#fff;font-size:19px}.picker strong{display:block;font-size:15px}.picker small{display:block;margin-top:2px;color:var(--muted);font-size:12px}.picker .choose{padding:7px 12px;border:1px solid #b8c9bc;border-radius:8px;color:var(--accent-strong);background:#fff;font-size:13px}.picker input{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}.file-meta{display:none;align-items:center;justify-content:space-between;gap:12px;margin-top:10px;padding:10px 12px;border:1px solid var(--line);border-radius:9px;background:#fff;font-size:13px}.file-meta.show{display:flex}.file-meta strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.file-meta small{color:var(--muted);white-space:nowrap}.actions{display:flex;align-items:center;gap:12px;margin-top:20px}.verify{min-width:142px;padding:11px 18px;border:0;border-radius:9px;color:#fff;background:var(--accent-strong);font:600 14px system-ui,-apple-system,"Microsoft YaHei",sans-serif;cursor:pointer;transition:background .18s,transform .12s,opacity .18s}.verify:hover:not(:disabled){background:#123e2a}.verify:active:not(:disabled){transform:translateY(1px)}.verify:disabled{cursor:not-allowed;opacity:.4}.privacy{color:var(--muted);font-size:12px}.progress{display:none;margin-top:26px;padding:22px 20px;border:1px solid #b7cbbd;border-radius:14px;background:var(--accent-soft)}.progress.show{display:flex;align-items:center;gap:18px}.progress-ring{position:relative;display:grid;place-items:center;width:54px;height:54px;border:2px solid #a5c5af;border-radius:50%;color:var(--accent);font:600 11px ui-monospace,SFMono-Regular,Consolas,monospace}.progress-ring:before{content:"";position:absolute;inset:6px;border:1px dashed #79a98a;border-radius:50%;animation:turn 2.2s linear infinite}.progress-ring:after{content:"";position:absolute;left:11px;right:11px;height:1px;background:var(--gold);animation:scan 1.2s ease-in-out infinite}@keyframes turn{to{transform:rotate(360deg)}}@keyframes scan{0%,100%{top:15px;opacity:.25}50%{top:37px;opacity:1}}.result{display:none;margin-top:26px;padding:22px;border:1px solid var(--line);border-radius:14px;background:#fcfdfc}.result.show{display:block;animation:rise .28s ease-out both}.result.ok{border-color:#a9cbb4;background:#f3faf5}.result.bad{border-color:#dfb2ac;background:var(--bad-soft)}.result-head{display:flex;align-items:center;gap:15px}.result-mark{display:grid;place-items:center;flex:none;width:44px;height:44px;border:1px solid currentColor;border-radius:50%;font-size:23px}.result.ok .result-mark{color:var(--accent);background:#e3f2e7}.result.bad .result-mark{color:var(--bad);background:#ffe4df}.result h2{margin:0;font-size:20px;line-height:1.25}.result p{margin:3px 0 0;color:var(--muted);font-size:13px}.result.ok h2{color:var(--accent-strong)}.result.bad h2{color:var(--bad)}dl{display:grid;grid-template-columns:112px 1fr;gap:7px 16px;margin:20px 0 0;padding-top:17px;border-top:1px solid #d7e2d9;font-size:13px}dt{color:var(--muted)}dd{margin:0;min-width:0;word-break:break-word}code{color:#385a47;font:12px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace}.reset{margin-top:18px;padding:0;border:0;color:var(--accent);background:none;font-size:13px;cursor:pointer}.reset:hover{text-decoration:underline}.footnote{margin:26px 0 0;color:var(--quiet);font-size:12px;text-align:center}@keyframes rise{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}@media(max-width:640px){.wrap{margin:3vh auto;padding:0 14px}.hero{padding:26px 22px 24px}.hero h1{font-size:25px}.seal{width:72px;height:72px;font-size:9px}.seal:before{width:56px;height:56px}.body{padding:22px}.steps{gap:6px}.step{display:block;padding:9px 8px;font-size:11px}.step b{margin-bottom:5px}.picker{grid-template-columns:auto 1fr;padding:15px}.picker .choose{grid-column:2;justify-self:start}.actions{align-items:flex-start;flex-direction:column}.privacy{line-height:1.5}.progress.show{align-items:flex-start}.result{padding:18px}dl{grid-template-columns:1fr;gap:2px}dd{margin-bottom:7px}}</style></head><body><main class="wrap"><section class="card"><header class="hero"><div><p class="eyebrow"><i></i>HORIZON / DOCUMENT INTEGRITY</p><h1>验证一份已签发报告</h1><p>上传原始报告文件，在线核对签发记录、数字签名与文件内容是否保持一致。</p></div><div class="seal" aria-hidden="true"><span>SEALED<br>REPORT</span></div></header><div class="body"><div class="steps" aria-label="验真流程"><div id="step1" class="step active"><b>01</b><span>选择文件</span></div><div id="step2" class="step"><b>02</b><span>校验签章</span></div><div id="step3" class="step"><b>03</b><span>查看结论</span></div></div><label class="picker" id="picker"><span class="picker-icon" aria-hidden="true">⌁</span><span><strong>选择报告文件</strong><small>支持 DOCX、Markdown，或合规归档 ZIP；文件只在本次请求中读取</small></span><span class="choose">浏览文件</span><input id="package" type="file" accept=".docx,.md,.zip,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/markdown,application/zip"></label><div id="fileMeta" class="file-meta"><strong id="fileName">未选择文件</strong><small id="fileSize"></small></div><div class="actions"><button id="verify" class="verify" type="button" disabled>开始验真</button><span class="privacy">在线验真不会保存上传文件</span></div><section id="progress" class="progress" role="status" aria-live="polite"><div class="progress-ring" aria-hidden="true">SCAN</div><div class="progress-copy"><strong id="progressTitle">正在准备验真</strong><small id="progressNote">请稍候，系统将读取报告内容</small></div></section><section id="result" class="result" role="status" aria-live="polite"><div class="result-head"><div id="resultMark" class="result-mark" aria-hidden="true">✓</div><div><h2 id="message"></h2><p id="resultNote"></p></div></div><dl id="details"></dl><button id="reset" class="reset" type="button">重新选择文件</button></section><p class="footnote">在线验真基于报告内容指纹与 Ed25519 数字签名；合规归档包可保留完整验真材料</p></div></section></main><script>
const input=document.getElementById("package"),picker=document.getElementById("picker"),fileMeta=document.getElementById("fileMeta"),fileName=document.getElementById("fileName"),fileSize=document.getElementById("fileSize"),verifyButton=document.getElementById("verify"),progress=document.getElementById("progress"),progressTitle=document.getElementById("progressTitle"),progressNote=document.getElementById("progressNote"),result=document.getElementById("result"),resultMark=document.getElementById("resultMark"),message=document.getElementById("message"),resultNote=document.getElementById("resultNote"),details=document.getElementById("details"),reset=document.getElementById("reset"),steps=[document.getElementById("step1"),document.getElementById("step2"),document.getElementById("step3")];
let selectedFile=null,busy=false;
function setStep(index){steps.forEach((step,i)=>{step.classList.toggle("active",i===index);step.classList.toggle("done",i<index)})}
function hideResult(){result.className="result";progress.className="progress";details.replaceChildren();message.textContent="";resultNote.textContent=""}
function formatSize(bytes){if(bytes<1024)return bytes+" B";if(bytes<1024*1024)return (bytes/1024).toFixed(1)+" KB";return (bytes/1024/1024).toFixed(1)+" MB"}
function show(value,source){busy=false;verifyButton.disabled=!selectedFile;progress.className="progress";setStep(2);result.className="result show "+(value.ok?"ok":"bad");resultMark.textContent=value.ok?"✓":"!";message.textContent=value.ok?"验真通过":"验真未通过";resultNote.textContent=value.message||source||"请根据结果处理此报告";details.replaceChildren();[["报告编号",value.reportId],["报告版本",value.reportVersion],["签发人",value.signerName],["签发时间",value.signedAt],["报告文件",value.artifactName],["内容指纹",value.fingerprint]].forEach(([label,text])=>{if(text===undefined||text===null||text==="")return;const dt=document.createElement("dt"),dd=document.createElement("dd");dt.textContent=label;if(label==="内容指纹"){const code=document.createElement("code");code.textContent=String(text);dd.append(code)}else{dd.textContent=String(text)}details.append(dt,dd)})}
function setBusy(value){busy=value;verifyButton.disabled=value||!selectedFile;progress.className=value?"progress show":"progress";if(value){setStep(1);result.className="result"}}
function wait(ms){return new Promise(resolve=>setTimeout(resolve,ms))}
async function runVerification(){if(!selectedFile||busy)return;setBusy(true);progressTitle.textContent="正在读取报告内容";progressNote.textContent="识别报告编号和文件格式";const request=selectedFile.arrayBuffer().then(body=>fetch("/api/v1/test-report-verification",{method:"POST",headers:{"content-type":"application/octet-stream"},body}));await wait(360);progressTitle.textContent="正在校验平台签章";progressNote.textContent="读取签发记录并使用系统公钥核对 Ed25519 签名";await wait(480);try{const response=await request;const value=await response.json();progressTitle.textContent="正在核对文件内容";progressNote.textContent="比对上传文件与签发时的报告内容";await wait(360);show(value)}catch(error){show({ok:false,message:error instanceof Error?error.message:"验真请求失败"})}}
input.addEventListener("change",()=>{const file=input.files?.[0];if(!file)return;selectedFile=file;fileName.textContent=file.name;fileSize.textContent=formatSize(file.size);fileMeta.className="file-meta show";picker.classList.add("selected");verifyButton.disabled=false;hideResult();setStep(0)});
verifyButton.addEventListener("click",runVerification);reset.addEventListener("click",()=>{selectedFile=null;input.value="";fileMeta.className="file-meta";picker.classList.remove("selected");verifyButton.disabled=true;hideResult();setStep(0);input.focus()});
const reportId=${initial};if(reportId){setBusy(true);progressTitle.textContent="正在读取平台签发记录";progressNote.textContent="此链接对应一份已签发报告";fetch("/api/v1/test-report-verification?report="+encodeURIComponent(reportId)).then(response=>response.json()).then(value=>show(value,"平台签发记录")).catch(()=>{progress.className="progress"})}
</script></body></html>`;
}
