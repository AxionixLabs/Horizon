import { useCallback, useEffect, useMemo, useState } from "react";
import type { WorkflowBoard } from "../../../src/release-testing/types.js";
import { ALL_WORKSPACE, type WorkspaceScope } from "../../shared/workspace-scope.js";
import { resolveWorkspaceScope, selectWorkspace } from "./workspace-model.js";
import { createHeaderModel } from "./header-model.js";

/** Owns selection independently of any header renderer or task-list presentation. */
export function useTaskWorkspace(board: WorkflowBoard) {
  const [scope, setScope] = useState<WorkspaceScope>(ALL_WORKSPACE);
  const [platform, setPlatform] = useState("");
  const workspace = useMemo(() => selectWorkspace(board, scope, platform), [board, scope, platform]);
  useEffect(() => { if (workspace.scope !== scope) setScope(workspace.scope); }, [workspace.scope, scope]);
  useEffect(() => { if (workspace.platform !== platform) setPlatform(workspace.platform); }, [workspace.platform, platform]);
  const selectScope = useCallback((next: WorkspaceScope) => { setScope(resolveWorkspaceScope(board, next)); setPlatform(""); }, [board.projects]);
  const headerModel = useMemo(() => createHeaderModel(board), [board.projects, board.candidates]);
  return { ...workspace, headerModel, selectScope, selectPlatform: setPlatform };
}
