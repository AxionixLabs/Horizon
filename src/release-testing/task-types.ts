import type { ProjectBusiness } from "./project-business.js";

/** Values are persisted in tasks and report snapshots; grouping never rewrites them. */
export const TASK_TYPE_GROUPS = [
  { id: "delivery", label: "交付验证", types: [
    { value: "需求测试", description: "验证新增或变更需求的交付结果" },
    { value: "系统兼容", description: "以系统、设备或浏览器适配为主要目标" },
    { value: "插件集成", description: "以插件接入与协同验证为主要目标" },
    { value: "版本回归", description: "面向版本检查已有功能是否受影响" },
  ] },
  { id: "issue", label: "问题验证", types: [
    { value: "缺陷验证", description: "验证已知缺陷的修复结果" },
    { value: "线上问题", description: "跟进线上反馈、复现与修复验证" },
  ] },
  { id: "engineering", label: "测试工程", types: [
    { value: "自动化测试", description: "编写或维护自动化脚本与执行流程" },
    { value: "AI 测试建设", description: "建设或评估 AI 辅助测试能力" },
    { value: "测试工具建设", description: "开发或维护测试工具与效能平台" },
    { value: "测试环境建设", description: "搭建或维护测试服务与运行环境" },
    { value: "测试资源管理", description: "管理设备、账号与可用资源" },
    { value: "测试规范建设", description: "制定或更新测试流程与质量标准" },
    { value: "测试资产建设", description: "沉淀可复用的用例、数据与知识库" },
    { value: "技术预研", description: "验证技术方案的可行性" },
  ] },
  { id: "other", label: "其他", types: [
    { value: "其他", description: "以上类型均不适用时选择，在需求内容中说明" },
  ] },
] as const;

export type TaskType = typeof TASK_TYPE_GROUPS[number]["types"][number]["value"];
export type TaskTypeCounts = Record<TaskType, number>;
export const TASK_TYPES: readonly TaskType[] = TASK_TYPE_GROUPS.flatMap(group => group.types.map(type => type.value));

export function emptyTaskTypeCounts(): TaskTypeCounts {
  return Object.fromEntries(TASK_TYPES.map(type => [type, 0])) as TaskTypeCounts;
}
export const TASK_TYPE_OPTIONS = TASK_TYPE_GROUPS.flatMap(group => group.types.map(type => ({
  value: type.value, label: type.value, description: type.description, group: group.label,
})));

export function defaultTaskType(business: ProjectBusiness = "app"): TaskType {
  return business === "productivity" ? "测试工具建设" : "需求测试";
}
