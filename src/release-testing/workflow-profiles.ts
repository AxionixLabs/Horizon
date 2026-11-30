import type { ProjectBusiness } from "./project-business.js";
import { WORKFLOW_STAGE_CATALOG, WORKFLOW_STAGES, type DeliveryProject, type ReleaseCandidate, type WorkflowProgress, type WorkflowStage } from "./types.js";

export interface WorkflowProfile {
  readonly id: ProjectBusiness;
  readonly stages: readonly WorkflowStage[];
  readonly testing: boolean;
  readonly selfTesting: boolean;
  readonly reports: boolean;
}

const stage = (id: WorkflowProgress, label?: string): WorkflowStage => {
  const value = WORKFLOW_STAGE_CATALOG.find(stage => stage.id === id)!;
  return label ? { ...value, label, shortLabel: label } : value;
};
const PROFILES: Record<ProjectBusiness, WorkflowProfile> = {
  app: { id: "app", stages: WORKFLOW_STAGES, testing: true, selfTesting: false, reports: true },
  web: { id: "web", stages: [stage("to-submit"), stage("test-ready"), stage("test-running"), stage("release-flow", "待发布")], testing: true, selfTesting: false, reports: false },
  productivity: { id: "productivity", stages: [stage("development-ready"), stage("development-running"), stage("self-testing"), stage("release-flow", "待发布")], testing: false, selfTesting: true, reports: false },
};

export function workflowProfile(business: ProjectBusiness = "app"): WorkflowProfile { return PROFILES[business]; }
export function taskWorkflow(task: Pick<ReleaseCandidate, "projectId">, projects: readonly Pick<DeliveryProject, "id" | "business">[]): WorkflowProfile {
  return workflowProfile(projects.find(project => project.id === task.projectId)?.business);
}
export function profileAllowsStage(profile: WorkflowProfile, stage: WorkflowProgress): boolean { return profile.stages.some(value => value.id === stage); }
export function nextWorkflowStage(profile: WorkflowProfile, current: WorkflowProgress): WorkflowStage | undefined {
  const index = profile.stages.findIndex(stage => stage.id === current);
  return index < 0 ? undefined : profile.stages[index + 1];
}
