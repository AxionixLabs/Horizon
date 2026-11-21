/// <reference types="vite/client" />

declare module "virtual:workbench" {
  export const markup: string;
  export const overlays: string;
  export function mountWorkbench(board: import("../src/release-testing/types.js").WorkflowBoard, services: import("./features/testing/bridge.js").WorkbenchServices): import("./features/testing/bridge.js").WorkbenchHandle;
}
