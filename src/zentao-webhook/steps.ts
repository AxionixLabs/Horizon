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

/** Keep the fallback brief; full steps remain available through the BUG detail link. */
export function formatBugSteps(html = ""): string {
  const text = bugStepsText(html).replace(/\s+/g, " ").trim();
  if (!text) return "暂无操作步骤，请查看 BUG 详情。";
  const characters = Array.from(text), truncated = characters.length > 120;
  const excerpt = (truncated ? characters.slice(0, 119).join("").trimEnd() + "…" : text)
    .replace(/[\\`*_{}\[\]()#+.!<>|@-]/g, "\\$&");
  return excerpt + (truncated ? "\n\n完整步骤请查看 BUG 详情。" : "");
}
