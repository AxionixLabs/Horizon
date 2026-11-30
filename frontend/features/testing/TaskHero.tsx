import { useModuleNavigation } from "../../app/ModuleNavigation.js";
import { HeaderHost } from "../task-header/HeaderHost.js";
import type { HeaderModel } from "../task-header/contracts.js";
import type { WorkspaceScope } from "../../shared/workspace-scope.js";
import "../task-header/galaxy-host.css";

// The composition point for the header renderer. Scene code and CSS load separately.
const loadGalaxy = () => import("../task-header/galaxy/index.js").then(module => ({ default: module.GalaxyScene }));

export function TaskHero({ active, model, scope, selectScope, openProjectAttention, openAttention, attentionOpen, interactionPaused }: {
  active: boolean;
  model: HeaderModel;
  scope: WorkspaceScope;
  selectScope: (scope: WorkspaceScope) => void;
  openProjectAttention: (projectId: string, anchor: HTMLElement) => void;
  openAttention: (anchor: HTMLElement, preview: boolean) => void;
  attentionOpen: boolean;
  interactionPaused: boolean;
}) {
  const navigation = useModuleNavigation();
  return <div className="galaxy-header"><HeaderHost id="evidence" active={active} model={model} scope={scope} selectScope={selectScope} navigation={navigation}
    openProjectAttention={openProjectAttention} openAttention={openAttention} attentionOpen={attentionOpen} interactionPaused={interactionPaused} loadScene={loadGalaxy} /></div>;
}
