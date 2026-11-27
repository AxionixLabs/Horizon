import { lazy } from "react";
import type { WorkflowBoard } from "../../../src/release-testing/types.js";
import { useModuleNavigation } from "../../app/ModuleNavigation.js";
import { HeaderHost } from "../task-header/HeaderHost.js";
import type { HeaderModel } from "../task-header/contracts.js";
import type { WorkspaceScope } from "../../shared/workspace-scope.js";
import { TaskAttention } from "./TaskAttention.js";

// The composition point for the header renderer. Scene code and CSS load separately.
const ConstellationScene = lazy(() => import("./ProjectConstellation.js").then(module => ({ default: module.ProjectConstellation })));

export function TaskHero({ board, active, model, scope, selectScope, openTask }: {
  board: WorkflowBoard;
  active: boolean;
  model: HeaderModel;
  scope: WorkspaceScope;
  selectScope: (scope: WorkspaceScope) => void;
  openTask: (id: string) => void;
}) {
  const navigation = useModuleNavigation();
  return <HeaderHost id="evidence" active={active} model={model} scope={scope} selectScope={selectScope} navigation={navigation}
    scene={ConstellationScene} leadingContent={<TaskAttention board={board} openTask={openTask} />} />;
}
