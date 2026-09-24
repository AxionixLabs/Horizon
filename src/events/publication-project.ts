export type PublicationGroup = "web" | "app" | "ai";

export const publicationProjects = {
  web: { name: "Web 操作手册", unit: "手册", action: "打开 Web 手册" },
  app: { name: "App 测试报告", unit: "报告", action: "打开 App 报告" },
  ai: { name: "AI 测试报告", unit: "报告", action: "打开 AI 报告" },
} as const;

/** Explicit identity and the project URL must agree; legacy root URLs remain supported. */
export function publicationGroup(value: unknown, pathname: string, suffix: string): PublicationGroup | undefined {
  const match = pathname.match(new RegExp(`^/(web|app|ai)${suffix}$`));
  const fromPath = match?.[1] as PublicationGroup | undefined;
  if (value !== undefined && value !== "web" && value !== "app" && value !== "ai") throw new Error("Invalid publication group");
  if (value !== undefined && value !== fromPath) throw new Error("Publication group and URL differ");
  return value ?? fromPath;
}

export function publicationJob(name: string): { group: PublicationGroup; stage: "check" | "release" | "notify" } | undefined {
  const match = /^(web|app|ai)_(check|release|notify)$/.exec(name);
  return match ? { group: match[1] as PublicationGroup, stage: match[2] as "check" | "release" | "notify" } : undefined;
}
