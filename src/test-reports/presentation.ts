export function reportStatusLabel(value: string): string {
  return ({ pending: "待评估", "allowed-with-changes": "原则允许发布", blocked: "阻塞", ready: "已生成", active: "待修复", resolved: "已解决", closed: "已关闭" } as Record<string, string>)[value] ?? value;
}
