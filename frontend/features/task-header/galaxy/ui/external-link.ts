/** Only web destinations are navigable, including when a stale client supplies a model. */
export function updateExternalLink(link: HTMLAnchorElement, value: string | undefined) {
  let href = "";
  try {
    const url = new URL(value ?? "");
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) href = url.href;
  } catch { /* A missing destination remains a non-navigable object. */ }
  if (href) link.href = href; else link.removeAttribute("href");
  link.target = "_blank"; link.rel = "noopener noreferrer";
  link.tabIndex = href ? 0 : -1;
  link.setAttribute("aria-disabled", String(!href));
}
