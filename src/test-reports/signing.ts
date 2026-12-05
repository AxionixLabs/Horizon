import { createHash, createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "node:crypto";
import type { ReportSigner, TestReport, TestReportModel, TestReportSignature, TestReportSignatureStatus } from "./types.js";

export const REPORT_SIGNATURE_ALGORITHM = "Ed25519" as const;
export const REPORT_SIGNATURE_SCHEMA = "horizon.test-report-signature.v1" as const;

export class TestReportSigningError extends Error {
  constructor(message: string) { super(message); this.name = "TestReportSigningError"; }
}

export interface TestReportSigningConfig {
  activeKeyId: string;
  privateKeyPem?: string;
  publicKeys: Record<string, string>;
  verificationBaseUrl?: string;
}

export interface ReportSignatureEnvelope {
  schema: typeof REPORT_SIGNATURE_SCHEMA;
  algorithm: typeof REPORT_SIGNATURE_ALGORITHM;
  reportId: string;
  reportVersion: number;
  fingerprint: string;
  signedAt: string;
  signerId: string;
  signerName: string;
  role: "admin" | "super_admin";
  reviewRevision: number;
  keyId: string;
}

export interface ReportArtifactManifest {
  schema: "horizon.test-report-artifact.v1";
  algorithm: typeof REPORT_SIGNATURE_ALGORITHM;
  reportId: string;
  reportVersion: number;
  reportFingerprint: string;
  artifactName: string;
  artifactFormat: "docx" | "md";
  artifactSha256: string;
  verificationUrl: string;
  signedAt?: string;
  signerId?: string;
  signerName?: string;
  keyId?: string;
  reportSignature: TestReportSignature;
  publicKeys: Record<string, string>;
}

/** Stable JSON is shared by report fingerprints and signatures. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(item => canonical(item)).join(",")}]`;
  return `{${Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
}

export function sha256(value: Uint8Array | string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function reportModelFingerprint(model: TestReportModel): string {
  return sha256(canonical(model));
}

function keyText(value: string): string {
  const trimmed = value.trim();
  if (trimmed.includes("BEGIN ")) return trimmed.replaceAll("\\n", "\n");
  return Buffer.from(trimmed, "base64").toString("utf8");
}

function publicKeyPem(value: string): string {
  return keyText(value);
}

function privateKey(config: TestReportSigningConfig): KeyObject {
  if (!config.privateKeyPem) throw new TestReportSigningError("测试报告签名私钥未配置");
  return createPrivateKey(keyText(config.privateKeyPem));
}

export function publicKeyFor(config: TestReportSigningConfig, keyId: string): string | undefined {
  const value = config.publicKeys[keyId];
  return value ? publicKeyPem(value) : undefined;
}

export function loadTestReportSigningConfig(env: NodeJS.ProcessEnv = process.env): TestReportSigningConfig | undefined {
  const keyId = env.TEST_REPORT_SIGNING_KEY_ID?.trim() || "report-v1";
  const privateValue = env.TEST_REPORT_SIGNING_PRIVATE_KEY_B64?.trim();
  const publicValue = env.TEST_REPORT_SIGNING_PUBLIC_KEY_B64?.trim();
  const publicKeysValue = env.TEST_REPORT_SIGNING_PUBLIC_KEYS_JSON?.trim();
  if (!privateValue && !publicValue && !publicKeysValue) return undefined;
  const publicKeys: Record<string, string> = {};
  if (publicKeysValue) {
    let parsed: unknown;
    try { parsed = JSON.parse(publicKeysValue); } catch { throw new Error("TEST_REPORT_SIGNING_PUBLIC_KEYS_JSON must be valid JSON"); }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("TEST_REPORT_SIGNING_PUBLIC_KEYS_JSON must be an object");
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!/^[A-Za-z0-9._-]{1,80}$/.test(id) || typeof value !== "string" || !value.trim()) throw new Error("TEST_REPORT_SIGNING_PUBLIC_KEYS_JSON contains an invalid key");
      publicKeys[id] = value.trim();
    }
  }
  if (publicValue) publicKeys[keyId] = publicValue;
  if (privateValue && !publicKeys[keyId]) {
    const derived = createPublicKey(createPrivateKey(keyText(privateValue))).export({ type: "spki", format: "pem" }).toString();
    publicKeys[keyId] = derived;
  }
  if (!publicKeys[keyId]) throw new Error(`TEST_REPORT_SIGNING_PUBLIC_KEYS_JSON must contain active key '${keyId}'`);
  const verificationBaseUrl = env.TEST_REPORT_VERIFICATION_PUBLIC_URL?.trim();
  if (verificationBaseUrl) {
    let parsed: URL;
    try { parsed = new URL(verificationBaseUrl); } catch { throw new Error("TEST_REPORT_VERIFICATION_PUBLIC_URL must be a valid URL"); }
    if (!/^https?:$/.test(parsed.protocol)) throw new Error("TEST_REPORT_VERIFICATION_PUBLIC_URL must use HTTP(S)");
  }
  return { activeKeyId: keyId, ...(privateValue ? { privateKeyPem: privateValue } : {}), publicKeys, ...(verificationBaseUrl ? { verificationBaseUrl: verificationBaseUrl.replace(/\/$/, "") } : {}) };
}

export function reportVerificationUrl(reportId: string, baseUrl?: string): string {
  const path = `/test-report-verification?report=${encodeURIComponent(reportId)}`;
  return baseUrl ? `${baseUrl.replace(/\/$/, "")}${path}` : path;
}

export function reportSignatureEnvelope(report: TestReport, signer: ReportSigner, signedAt: string, config: TestReportSigningConfig): ReportSignatureEnvelope {
  if (report.version === undefined) throw new TestReportSigningError("测试报告版本号未分配，无法签名");
  return {
    schema: REPORT_SIGNATURE_SCHEMA,
    algorithm: REPORT_SIGNATURE_ALGORITHM,
    reportId: report.id,
    reportVersion: report.version,
    fingerprint: report.fingerprint,
    signedAt,
    signerId: signer.id,
    signerName: signer.displayName?.trim() || signer.username?.trim() || signer.id,
    role: signer.roles.includes("super_admin") ? "super_admin" : "admin",
    reviewRevision: report.reviewRevision ?? 0,
    keyId: config.activeKeyId,
  };
}

export function createReportSignature(report: TestReport, signer: ReportSigner, signedAt: string, config: TestReportSigningConfig): TestReportSignature {
  const envelope = reportSignatureEnvelope(report, signer, signedAt, config);
  const payload = canonical(envelope);
  return {
    userId: envelope.signerId,
    displayName: envelope.signerName,
    role: envelope.role,
    signedAt: envelope.signedAt,
    reviewRevision: envelope.reviewRevision,
    algorithm: REPORT_SIGNATURE_ALGORITHM,
    keyId: envelope.keyId,
    payload,
    signature: sign(null, Buffer.from(payload, "utf8"), privateKey(config)).toString("base64url"),
  };
}

function parsePayload(signature: TestReportSignature): ReportSignatureEnvelope | undefined {
  if (!signature.payload || signature.algorithm !== REPORT_SIGNATURE_ALGORITHM || !signature.keyId || !signature.signature) return undefined;
  try {
    const value = JSON.parse(signature.payload) as Partial<ReportSignatureEnvelope>;
    if (value.schema !== REPORT_SIGNATURE_SCHEMA || value.algorithm !== REPORT_SIGNATURE_ALGORITHM
      || typeof value.reportId !== "string" || !Number.isSafeInteger(value.reportVersion)
      || typeof value.fingerprint !== "string" || typeof value.signedAt !== "string"
      || typeof value.signerId !== "string" || typeof value.signerName !== "string"
      || (value.role !== "admin" && value.role !== "super_admin") || !Number.isSafeInteger(value.reviewRevision)
      || typeof value.keyId !== "string" || value.keyId !== signature.keyId
      || value.signerId !== signature.userId || value.signedAt !== signature.signedAt) return undefined;
    return value as ReportSignatureEnvelope;
  } catch { return undefined; }
}

export function verifyReportSignature(signature: TestReportSignature, publicKeys: Record<string, string>, expected?: Pick<TestReport, "id" | "version" | "fingerprint">): { status: "valid" | "invalid" | "unsigned" | "key-unavailable"; envelope?: ReportSignatureEnvelope } {
  const envelope = parsePayload(signature);
  if (!envelope) return signature.signature || signature.payload ? { status: "invalid" } : { status: "unsigned" };
  const keyValue = publicKeys[envelope.keyId];
  if (!keyValue) return { status: "key-unavailable", envelope };
  if (expected && (envelope.reportId !== expected.id || envelope.reportVersion !== expected.version || envelope.fingerprint !== expected.fingerprint)) return { status: "invalid", envelope };
  let valid = false;
  try { valid = verify(null, Buffer.from(signature.payload!, "utf8"), createPublicKey(publicKeyPem(keyValue)), Buffer.from(signature.signature!, "base64url")); }
  catch { valid = false; }
  return { status: valid ? "valid" : "invalid", envelope };
}

export function reportSignatureStatus(report: TestReport, config?: TestReportSigningConfig): TestReportSignatureStatus {
  const signature = report.signatures?.at(-1);
  if (!signature) return report.approvalState === "signed" ? "invalid" : "unsigned";
  if (reportModelFingerprint(report.model) !== report.fingerprint) return "invalid";
  const status = verifyReportSignature(signature, config?.publicKeys ?? {}, { id: report.id, version: report.version, fingerprint: report.fingerprint }).status;
  return status === "unsigned" && report.approvalState === "signed" ? "invalid" : status;
}

export function createArtifactManifest(report: TestReport, artifact: Uint8Array, artifactName: string, artifactFormat: "docx" | "md", config: TestReportSigningConfig, verificationUrl = reportVerificationUrl(report.id, config.verificationBaseUrl)): { manifest: ReportArtifactManifest; signature: string } {
  if (reportModelFingerprint(report.model) !== report.fingerprint) throw new TestReportSigningError("报告内容校验失败，不能生成验真下载包");
  const reportSignature = report.signatures?.at(-1);
  const verified = reportSignature ? verifyReportSignature(reportSignature, config.publicKeys, { id: report.id, version: report.version, fingerprint: report.fingerprint }) : undefined;
  if (!reportSignature || verified?.status !== "valid" || !verified.envelope) throw new Error("报告没有可用于下载验真的数字签名");
  const manifest: ReportArtifactManifest = {
    schema: "horizon.test-report-artifact.v1",
    algorithm: REPORT_SIGNATURE_ALGORITHM,
    reportId: report.id,
    reportVersion: report.version ?? 0,
    reportFingerprint: report.fingerprint,
    artifactName,
    artifactFormat,
    artifactSha256: sha256(artifact),
    verificationUrl,
    signedAt: verified.envelope.signedAt,
    signerId: verified.envelope.signerId,
    signerName: verified.envelope.signerName,
    keyId: verified.envelope.keyId,
    reportSignature,
    publicKeys: config.publicKeys,
  };
  return { manifest, signature: sign(null, Buffer.from(canonical(manifest), "utf8"), privateKey(config)).toString("base64url") };
}

export function verifyArtifactManifest(manifest: ReportArtifactManifest, signature: string, artifact: Uint8Array, publicKeys: Record<string, string>): TestReportSignatureStatus {
  if (manifest.schema !== "horizon.test-report-artifact.v1" || manifest.algorithm !== REPORT_SIGNATURE_ALGORITHM
    || manifest.artifactSha256 !== sha256(artifact) || !manifest.keyId || !publicKeys[manifest.keyId]) {
    return manifest.keyId && !publicKeys[manifest.keyId] ? "key-unavailable" : "invalid";
  }
  const reportStatus = verifyReportSignature(manifest.reportSignature, publicKeys, {
    id: manifest.reportId, version: manifest.reportVersion, fingerprint: manifest.reportFingerprint,
  }).status;
  if (reportStatus !== "valid") return reportStatus;
  const key = publicKeys[manifest.keyId];
  if (!key) return "key-unavailable";
  try {
    return verify(null, Buffer.from(canonical(manifest), "utf8"), createPublicKey(publicKeyPem(key)), Buffer.from(signature, "base64url")) ? "valid" : "invalid";
  } catch { return "invalid"; }
}
