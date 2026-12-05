import type { ReportSigner, ReportTaskWorkspace } from "../types.js";

export interface ReportDocumentOptions {
  workspace?: ReportTaskWorkspace;
  workspaceUnsaved?: boolean;
  standalone?: boolean;
  downloadHref?: string;
  downloadHrefs?: Partial<Record<"docx" | "md" | "bundle", string>>;
  preview?: boolean;
  canSign?: boolean;
  canGenerate?: boolean;
  projectLogoDataUrl?: string;
  signer?: ReportSigner;
  verificationBaseUrl?: string;
}
