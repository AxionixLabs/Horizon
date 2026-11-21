import type { WorkflowBoard } from "../../../src/release-testing/types.js";
import type { requestJson } from "../../shared/api.js";
import type { FeedbackActions } from "../../shared/FeedbackProvider.js";

/** Temporary, deliberately small interface to the not-yet-migrated dialogs. */
export interface WorkbenchServices extends FeedbackActions {
  request: typeof requestJson;
  loadBoard: () => Promise<WorkflowBoard>;
  selectTask: (id: string) => void;
}
export interface WorkbenchHandle {
  openTask: (id: string, targetId?: string) => void;
  updateBoard: (board: WorkflowBoard) => void;
}
