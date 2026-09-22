export const reviewPayload = {
  status: "pending", repository: "neewer/shared-tech/Neewer.Project.Docs",
  requestId: "a".repeat(32), snapshotId: "source-" + "b".repeat(20),
  url: "http://manuals.example/admin/?review=" + "a".repeat(32),
  counts: { modified: 3, removed: 1, added: 2 }, examples: ["采购订单", "供应商管理"],
  occurredAt: "2026-09-22T01:00:00Z",
};
