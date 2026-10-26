/** Extract text without requesting rich-text images or links. */
export function bugStepsText(html = ""): string {
  const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ",
    ensp: " ", emsp: " ", ndash: "–", mdash: "—", bull: "•", hellip: "…" };
  return html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/<(script|style|iframe|object)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, "")
    .replace(/<img\b[^>]*>/gi, "\n（图片请查看 BUG 详情）\n")
    .replace(/<li\b[^>]*>/gi, "\n• ")
    .replace(/<\/?(?:p|div|br|li|ul|ol|h[1-6]|pre|blockquote|tr)\b[^>]*>/gi, "\n")
    .replace(/<\/(?:td|th)\s*>/gi, " | ")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
      if (!entity.startsWith("#")) return entities[entity.toLowerCase()] ?? match;
      const code = /^#x/i.test(entity) ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "�";
    })
    .replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .split("\n").map(line => line.replace(/[\t \u00a0]+/g, " ").trim()).filter(Boolean).join("\n");
}

/** Render ZenTao's rich-text steps as bounded, inert Markdown text. */
export function formatBugSteps(html = ""): string {
  const text = bugStepsText(html);
  if (!text) return "暂无操作步骤，请查看 BUG 详情。";
  const lines = text.split("\n"), characters = Array.from(lines.slice(0, 40).join("\n"));
  const truncated = lines.length > 40 || characters.length > 1500;
  const excerpt = characters.slice(0, 1500).join("").trimEnd()
    .replace(/[\\`*_{}\[\]()#+.!<>|@-]/g, "\\$&").replace(/\n/g, "\n\n");
  return excerpt + (truncated ? "\n\n…内容较长，完整步骤请查看 BUG 详情。" : "");
}
