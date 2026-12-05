import { strFromU8, unzipSync } from "fflate";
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
  const initial = reportId ? JSON.stringify(reportId).replaceAll("<", "\\u003c") : "null";
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>测试报告验真</title><style>
:root{color-scheme:light;--ink:#263129;--muted:#6c776f;--line:#d9e0da;--soft:#f4f7f4;--accent:#2f805b;--bad:#b4463c}*{box-sizing:border-box}body{margin:0;background:#eef2ef;color:var(--ink);font:15px/1.6 system-ui,-apple-system,"Microsoft YaHei",sans-serif}.wrap{max-width:760px;margin:8vh auto;padding:0 20px}.card{background:#fff;border:1px solid var(--line);border-radius:18px;box-shadow:0 14px 32px #20382a12;overflow:hidden}.hero{padding:28px 30px 22px;background:linear-gradient(135deg,#f6faf6,#fff)}h1{margin:0;font-size:25px;letter-spacing:.02em}.hero p{margin:8px 0 0;color:var(--muted)}.body{padding:24px 30px 30px}.drop{display:grid;gap:8px;padding:20px;border:1px dashed #9bb9a5;border-radius:12px;background:var(--soft)}.drop strong{font-size:16px}.drop small{color:var(--muted)}input[type=file]{width:100%;padding:10px;background:#fff;border:1px solid var(--line);border-radius:8px}.result{display:none;margin-top:20px;padding:18px;border-radius:12px;background:var(--soft);border:1px solid var(--line)}.result.show{display:block}.result.ok{border-color:#9bc9ad;background:#f0faf3}.result.bad{border-color:#e0aaa4;background:#fff6f5}.result h2{margin:0 0 6px;font-size:19px}.result.ok h2{color:var(--accent)}.result.bad h2{color:var(--bad)}dl{display:grid;grid-template-columns:120px 1fr;gap:5px 14px;margin:14px 0 0;font-size:14px}dt{color:var(--muted)}dd{margin:0;word-break:break-all}code{font:12px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace;color:#486052}@media(max-width:560px){.wrap{margin:3vh auto}.hero,.body{padding-left:20px;padding-right:20px}dl{grid-template-columns:1fr;gap:0}dd{margin-bottom:7px}}
</style></head><body><main class="wrap"><section class="card"><header class="hero"><h1>测试报告验真</h1><p>上传下载包，检查签发人、数字签名和报告文件是否保持一致。</p></header><div class="body"><label class="drop"><strong>选择验真下载包</strong><small>支持系统生成的 .zip 文件；文件只在本次请求中读取，不会保存。</small><input id="package" type="file" accept=".zip,application/zip"></label><section id="result" class="result" role="status" aria-live="polite"><h2 id="message"></h2><dl id="details"></dl></section></div></section></main><script>
const input=document.getElementById("package"),result=document.getElementById("result"),message=document.getElementById("message"),details=document.getElementById("details");
function show(value){result.className="result show "+(value.ok?"ok":"bad");message.textContent=value.message;details.innerHTML="";[["报告编号",value.reportId],["报告版本",value.reportVersion],["签发人",value.signerName],["签发时间",value.signedAt],["报告文件",value.artifactName],["内容指纹",value.fingerprint]].forEach(([label,text])=>{if(text===undefined||text===null||text==="")return;const dt=document.createElement("dt"),dd=document.createElement("dd");dt.textContent=label;dd.textContent=String(text);if(label==="内容指纹")dd.innerHTML="<code>"+String(text).replace(/[&<>\"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]))+"</code>";details.append(dt,dd)})}
input.addEventListener("change",async()=>{const file=input.files?.[0];if(!file)return;result.className="result show";message.textContent="正在验真…";details.innerHTML="";try{const response=await fetch("/api/v1/test-report-verification",{method:"POST",headers:{"content-type":"application/zip"},body:await file.arrayBuffer()});show(await response.json())}catch(error){show({ok:false,message:error instanceof Error?error.message:"验真请求失败"})}});
const reportId=${initial};if(reportId){fetch("/api/v1/test-report-verification?report="+encodeURIComponent(reportId)).then(response=>response.json()).then(show).catch(()=>{});}
</script></body></html>`;
}
