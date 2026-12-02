import type { HeaderModel, HeaderNavigation } from "../../frontend/features/task-header/contracts.js";
import { createProjectPlanet } from "../../src/release-testing/project-planet.js";

function configureProjects(projects: HeaderModel["projects"]): HeaderModel["projects"] {
  const configured: Array<HeaderModel["projects"][number]> = [];
  for (const project of projects) configured.push({ ...project, planet: createProjectPlanet(project.id, project.business, configured) });
  return configured;
}

export const appProjects = [
  { id: "home", name: "Neewer Home" },
  { id: "studio", name: "Neewer Studio" },
  { id: "flash", name: "Neewer Flash" },
  { id: "teleprompter", name: "Neewer Teleprompter" },
  { id: "mic", name: "Neewer Mic" },
  { id: "control", name: "Neewer Control Center" },
  { id: "tablet", name: "Neewer Studio Tablet" },
] as const;


export interface DemoTask { id: string; project: string; system: string; title: string; stage: string; percent: number; priority: string; owner: string; platforms: string[]; status: string; releaseState?: "pending-signature" | "pending-release" | "launched" }
// Six project planets plus the registered plants/assets entries make eight.
const productivityProjects = Array.from({ length: 6 }, (_, index) => ({ id: `eff-${String(index + 1).padStart(2, "0")}`, name: `项目 ${String(index + 1).padStart(2, "0")}` }));
const sourceSystems: readonly { id: HeaderModel["businesses"][number]["id"]; name: string; projects: readonly { id: string; name: string; logoDataUrl?: string }[] }[] = [
  { id: "app", name: "App", projects: appProjects },
  { id: "web", name: "Web", projects: [{ id: "q7", name: "ERP Q7" }, { id: "q8", name: "ERP Q8" }, { id: "q9", name: "ERP Q9" }, { id: "service", name: "智能客服" }] },
  { id: "productivity", name: "效能平台", projects: productivityProjects },
];
export const tasks: DemoTask[] = [
    {id:"t1",project:"home",system:"app",title:"NW06 卧室风扇灯接入",stage:"预发环境",percent:100,priority:"P1",owner:"陈晨",platforms:["Android","iOS"],status:"completed"},
    {id:"t2",project:"service",system:"web",title:"多轮咨询与转人工链路回归",stage:"内测",percent:92,priority:"P0",owner:"林泽",platforms:["AI","Server"],status:"blocked"},
    {id:"t3",project:"q7",system:"web",title:"采购订单审批流程优化",stage:"预发环境",percent:100,priority:"P1",owner:"丁伟柳",platforms:["Web"],status:"completed"},
    {id:"t4",project:"studio",system:"app",title:"多设备联动与场景记忆",stage:"待测试",percent:20,priority:"P1",owner:"陈晨",platforms:["Android","iOS"],status:"active"},
    {id:"t5",project:"q8",system:"web",title:"仓库调拨与库存一致性校验",stage:"测试环境",percent:56,priority:"P1",owner:"林泽",platforms:["Web"],status:"active"},
    {id:"t6",project:"q9",system:"web",title:"工单完工与成本归集",stage:"待提测",percent:8,priority:"P2",owner:"丁伟柳",platforms:["Web"],status:"blocked"},
    ...productivityProjects.map((project, i) => ({id:`eff-task-${i+1}`,project:project.id,system:"productivity",title:`${project.name} · 测试任务示例`,stage:["测试环境","预发环境","待测试"][i%3]!,percent:[62,84,20][i%3]!,priority:"P1",owner:"任务主责",platforms:["Web"],status:"active"}))
  ];
export const model: HeaderModel = {
  taskCount: tasks.length,
  projects: configureProjects(sourceSystems.flatMap(system => system.projects.map(project => {
    const members = tasks.filter(task => task.project === project.id);
    return { id: project.id, name: project.name, business: system.id, logoDataUrl: project.logoDataUrl ?? "", taskCount: members.length, readyCount: members.filter(task => task.status === "completed").length, attentionCount: members.filter(task => ["blocked", "paused", "completed"].includes(task.status)).length, blockedCount: members.filter(task => task.status === "blocked").length, pausedCount: 0, signals: members.map(task => ({ id: task.id, status: task.status === "blocked" ? "blocked" as const : "normal" as const })) };
  }))),
  businesses: sourceSystems.map(system => ({ id: system.id, label: system.name, projectIds: system.projects.map(project => project.id), taskCount: tasks.filter(task => task.system === system.id).length })),
};
export const moduleEntries: HeaderNavigation["entries"] = [{ id: "overtime", title: "加班清单", available: true }, { id: "plants", title: "植间来信", available: true }, { id: "assets", title: "资产管理", available: true }];


export type Scenario = "default" | "empty" | "single" | "many";
export function scenarioModel(scenario: Scenario): HeaderModel {
  const copy = structuredClone(model);
  let projects = copy.projects;
  if (scenario === "empty") projects = [];
  if (scenario === "single") projects = copy.projects.slice(0, 1);
  if (scenario === "many") projects = [...configureProjects(Array.from({ length: 100 }, (_, index) => ({ ...copy.projects[index % copy.projects.length]!, id: `many-${index}`, name: `项目 ${index + 1}`, taskCount: index % 6 })))];
  const businesses = copy.businesses;
  return { projects, taskCount: projects.reduce((sum, project) => sum + project.taskCount, 0), businesses: businesses.map(business => ({ ...business, projectIds: projects.filter(project => project.business === business.id).map(project => project.id), taskCount: projects.filter(project => project.business === business.id).reduce((sum, project) => sum + project.taskCount, 0) })) };
}
