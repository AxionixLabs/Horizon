import type { TestReport, TestReportRepository } from "../../src/test-reports/types.js";
import { releaseReport } from "./report-ui-fixture.js";

export async function seedReportDirectory(repository: TestReportRepository) {
  const reports: TestReport[] = [];
  for (let index = 0; index < 10; index++) {
    const report = structuredClone(releaseReport);
    report.id = `directory-report-${String(index).padStart(2, "0")}`;
    report.candidateId = `directory-task-${index}`;
    report.projectId = index % 2 ? "studio" : "home";
    report.projectName = index % 2 ? "Neewer Studio" : "Neewer Home";
    report.generatedAt = new Date(Date.UTC(2026, 10, 26, 4, index)).toISOString();
    report.model.document.projectName = report.projectName;
    report.model.document.reportTitle = `${report.projectName} 测试报告`;
    report.model.document.taskTitle = ["设备连接与灯效回归", "蓝牙重连与参数同步", "弱网恢复与场景切换", "多设备联动与固件升级", "iOS 兼容矩阵回归"][index % 5]!;
    report.model.document.owner = index % 2 ? "测试主责乙" : "测试主责甲";
    report.approvalState = index % 3 ? "pending-signature" : "signed";
    if (report.approvalState === "signed") {
      report.signedAt = report.generatedAt;
      report.signatures = [{ userId: "admin", displayName: "签发管理员", role: "admin", signedAt: report.generatedAt }];
    }
    await repository.saveReport(report); reports.push(report);
  }
  const old = structuredClone(reports[9]!);
  old.id = "directory-historical"; old.generatedAt = "2026-11-25T04:00:00.000Z";
  old.model.document.taskTitle = "旧版 100%_ 回归 <script>";
  old.bugReviews = [{ bugId: 1001, decision: "not-fixing", reason: "下一版本处理", userId: "admin", displayName: "管理员", reviewedAt: old.generatedAt }];
  await repository.saveReport(old); reports.push(old);
  return reports;
}
