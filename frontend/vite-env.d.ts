declare module "virtual:workbench" {
  import type { WorkflowBoard } from "../src/release-testing/types.js";
  export const markup: string;
  export const overlays: string;
  export function mountWorkbench(board: WorkflowBoard): void;
}
