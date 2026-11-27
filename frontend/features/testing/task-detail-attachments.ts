import type { TaskAttachmentSummary } from "../../../src/release-testing/types.js";
import type { Library } from "./task-detail-model.js";

/** File controls and upload requests use the same category and labels. */
export const attachmentTypes = {
  requirement: {
    view: "requirement", category: "requirement",
    inputId: "requirement-attachment", summaryId: "requirement-file-name", buttonId: "upload-requirement", listId: "requirement-files",
    ariaLabel: "选择需求材料，可一次选择多个文件", pageLabel: "需求材料", emptyTitle: "还没有需求材料",
    accept: ".doc,.docx,.pdf,.xlsx,.xls,.zip,.png,.jpg,.jpeg,.webp,.mp4",
  },
  submission: {
    view: "files", category: "submission",
    inputId: "task-attachment", summaryId: "detail-file-name", buttonId: "upload-attachment", listId: "files",
    ariaLabel: "选择附件，可一次选择多个文件", pageLabel: "提测内容", emptyTitle: "还没有提测附件",
    accept: ".doc,.docx,.pdf,.xlsx,.xls,.zip,.png,.jpg,.jpeg",
  },
  plan: {
    view: "plan", category: "testing",
    inputId: "test-plan-attachment", summaryId: "detail-plan-file-name", buttonId: "upload-test-plan", listId: "plan",
    ariaLabel: "选择附件，可一次选择多个文件", pageLabel: "测试附件", emptyTitle: "还没有测试附件",
    accept: ".doc,.docx,.pdf,.xlsx,.xls,.csv,.xmind,.png,.jpg,.jpeg",
  },
} satisfies Record<string, {
  view: Library; category: TaskAttachmentSummary["category"];
  inputId: string; summaryId: string; buttonId: string; listId: string;
  ariaLabel: string; pageLabel: string; emptyTitle: string; accept: string;
}>;

export type AttachmentKind = keyof typeof attachmentTypes;
