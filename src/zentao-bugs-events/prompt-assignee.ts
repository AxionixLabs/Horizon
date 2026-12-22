function platform(value = ""): string {
  const key = value.toLowerCase();
  if (key === "安卓") return "android";
  if (key === "苹果") return "ios";
  if (key === "windows") return "pc";
  return key;
}

// Only parse the client's configuration block. Descriptions, logs and project templates
// can mention unrelated developers and must not override the selected assignee.
export function promptAssignee(content: string, suggestion?: string): string | undefined {
  const config = content.normalize("NFKC").split(/^\s*补充说明\s*:/m, 1)[0]!;
  const device = platform(config.match(/^\s*平台\s*:\s*(\S+)/m)?.[1]);
  const entries: { platform: string; name: string; explicit: boolean }[] = [];
  for (const line of config.split(/[\r\n;。]+/)) {
    const match = /^\s*(?:\d+[、.]\s*)?(Android|安卓|iOS|苹果|Windows|PC)?\s*(?:端\s*)?(指派人|指派给|负责人|开发(?:人员|负责人|工程师)?)\s*(?:为|是|:|=)\s*(.*?)\s*$/i.exec(line);
    // Iris also emits compact numbered settings such as “2、android开发张三”.
    const compact = match ? undefined
      : /^\s*\d+[、.]\s*(?:(Android|安卓|iOS|苹果|Windows|PC)\s*开发|指派给)\s*(\p{Script=Han}{2,4})\s*$/iu.exec(line);
    if (!match && !compact) continue;
    const name = match?.[3] ?? compact![2]!;
    const valid = /^(?:\p{Script=Han}{2,6}|[a-z][a-z0-9._-]{1,63})$/iu.test(name)
      && !/^(?:x+|none|null|unknown|todo|待定|未指定|未指派|待确认|暂无|未知|未提供|未配置|不确定)$/i.test(name);
    const label = match?.[1] ?? compact?.[1];
    const missing = compact && /^(人员|负责人|工程师|同事|处理|跟进|测试|开发)$/.test(name);
    entries.push({ platform: platform(label), name: valid && !missing ? name : "",
      explicit: match ? match[2]!.startsWith("指派") : !label });
  }
  if (!entries.length) return suggestion;
  const explicit = entries.filter(item => item.explicit && !item.platform);
  const matching = entries.filter(item => !item.platform || item.platform === device);
  // Desktop is the screenshot capture host, not necessarily the app platform.
  const candidates = explicit.length ? explicit : ["android", "ios", "pc"].includes(device) ? matching : entries;
  const names = new Set(candidates.map(item => item.name));
  return names.size === 1 ? candidates[0]?.name || undefined : undefined;
}
