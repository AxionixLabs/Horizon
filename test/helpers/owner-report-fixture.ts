import { TestReportService } from "../../src/test-reports/service.js";
import type { TestReportRepository } from "../../src/test-reports/types.js";
import type { ReleaseTestingRepository } from "../../src/release-testing/types.js";
import type { TestReportZentaoSource } from "../../src/test-reports/service.js";

export const fixtureReportOwner = { id: "fixture-owner", roles: ["member"], personnelUserId: "fixture-owner-user" };

/** Direct model tests use a real owner binding; application transitions remain explicit. */
export class OwnerReportFixture extends TestReportService {
  constructor(reports: TestReportRepository, private readonly fixtureTasks: ReleaseTestingRepository, source?: TestReportZentaoSource) { super(reports, fixtureTasks, source); }
  override async generate(...args: Parameters<TestReportService["generate"]>) {
    if (!args[3]) {
      const task = await this.fixtureTasks.findCandidate(args[0]);
      if (task && !task.assignees) {
        const at = new Date().toISOString();
        const personnel = await this.fixtureTasks.listPersonnel();
        if (!personnel.some(person => person.id === "fixture-owner-person")) await this.fixtureTasks.savePersonnel([...personnel, { id: "fixture-owner-person", name: "主责", userId: fixtureReportOwner.personnelUserId, enabled: true, createdAt: at, updatedAt: at }]);
        task.assignees = { ownerId: "fixture-owner-person", supportIds: [], relatedIds: [] };
        await this.fixtureTasks.saveCandidate(task);
      }
      args[3] = fixtureReportOwner;
    }
    return super.generate(...args);
  }
  async submit(id: string) {
    const report = await this.getReport(id);
    return this.changeApplication(id, "submit", report.reviewRevision ?? 0, fixtureReportOwner);
  }
  override async sign(id: string, actor: Parameters<TestReportService["sign"]>[1], revision?: number) {
    return super.sign(id, actor, revision ?? (await this.getReport(id)).reviewRevision ?? 0);
  }
}
