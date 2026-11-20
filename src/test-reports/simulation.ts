import type { ReleaseTestingRepository, StageCheckpoint, WorkflowProgress } from "../release-testing/types.js";
import { WORKFLOW_STAGES } from "../release-testing/types.js";

const SIMULATION_PROJECT_ID = "project-neewer-home";
const SIMULATION_CANDIDATE_ID = "demo-neewer-home-full-flow";
const SIMULATION_ATTACHMENT_ID = "demo-neewer-home-submission";

function checkpointMap(): Record<WorkflowProgress, StageCheckpoint> {
  return Object.fromEntries(WORKFLOW_STAGES.map(stage => [stage.id, {
    status: "passed",
    owner: "徐烈",
    note: `${stage.label}模拟验证完成`,
    decidedAt: "2026-11-20T09:00:00.000Z",
    evidenceCount: 1,
  }])) as Record<WorkflowProgress, StageCheckpoint>;
}

/** Seed one deterministic end-to-end task so every workflow and report input can be exercised after a fresh deploy. */
export async function seedTestReportSimulation(repository: ReleaseTestingRepository): Promise<void> {
  const targets = (await repository.listTargets()).filter(target => target.enabled && target.name === "Neewer Home");
  const targetIds = targets.map(target => target.id);
  const projects = await repository.listProjects();
  let project = projects.find(item => item.name === "Neewer Home");
  if (!project) {
    const timestamp = "2026-11-20T09:00:00.000Z";
    project = {
      id: SIMULATION_PROJECT_ID,
      name: "Neewer Home",
      owner: "徐烈",
      apps: ["Neewer Home"],
      targets: targetIds,
      status: "active",
      sortOrder: projects.length,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await repository.saveProject(project);
  }

  const candidates = await repository.listCandidates();
  let candidate = candidates.find(item => item.id === SIMULATION_CANDIDATE_ID);
  if (!candidate) {
    const timestamp = "2026-11-20T09:00:00.000Z";
    const checkpoints = checkpointMap();
    candidate = {
      id: SIMULATION_CANDIDATE_ID,
      projectId: project.id,
      title: "NEEWER Home V2.1.8 / V2.2.4 全流程模拟验证",
      owner: "徐烈",
      testSupports: ["杨阳", "蒋芊"],
      developers: ["朱先芳", "熊伟光"],
      priority: "P1",
      taskType: "需求测试",
      plannedSubmitDate: "2026-11-20",
      plannedCompletionDate: "2026-11-22",
      actualCompletionDate: "2026-11-20",
      submissionAttachmentId: SIMULATION_ATTACHMENT_ID,
      linkedApps: ["Neewer Home"],
      linkedTargets: targetIds,
      sortOrder: candidates.filter(item => item.projectId === project.id).length,
      currentProgress: "release-ready",
      progressStatus: "completed",
      checkpoints,
      blockers: [],
      evidenceCount: WORKFLOW_STAGES.length,
      coverage: { done: targetIds.length * WORKFLOW_STAGES.length, total: targetIds.length * WORKFLOW_STAGES.length },
      targetProgress: Object.fromEntries(targetIds.map((targetId, index) => [targetId, {
        currentProgress: index === targetIds.length - 1 && targetIds.length > 1 ? "launched" : "release-ready",
        progressStatus: "completed",
        checkpoints: structuredClone(checkpoints),
        blockers: [],
        evidenceCount: WORKFLOW_STAGES.length,
        updatedAt: timestamp,
      }])),
      updatedAt: timestamp,
      createdAt: timestamp,
    };
    await repository.saveCandidate(candidate);
  }

  const attachments = await repository.listAttachments(candidate.id);
  if (!attachments.some(item => item.id === SIMULATION_ATTACHMENT_ID)) {
    await repository.saveAttachment({
      id: SIMULATION_ATTACHMENT_ID,
      candidateId: candidate.id,
      fileName: "NEEWER-Home-全流程模拟提测单.docx",
      mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      size: 36,
      data: Buffer.from("RelayHub test report simulation submission", "utf8"),
      createdAt: "2026-11-20T09:00:00.000Z",
    });
  }

  const evidence = await repository.listEvidence(candidate.id);
  for (const [index, stage] of WORKFLOW_STAGES.entries()) {
    const id = `demo-neewer-home-evidence-${stage.id}`;
    if (evidence.some(item => item.id === id)) continue;
    await repository.saveEvidence({
      id,
      candidateId: candidate.id,
      kind: index === 0 ? "document" : "test-run",
      title: `${stage.label}模拟证据`,
      source: "RelayHub 全流程模拟数据",
      stage: stage.id,
      createdAt: new Date(Date.parse("2026-11-20T09:00:00.000Z") + index * 1000).toISOString(),
    });
  }
}

export function simulationIds(): { projectId: string; candidateId: string } {
  return { projectId: SIMULATION_PROJECT_ID, candidateId: SIMULATION_CANDIDATE_ID };
}
