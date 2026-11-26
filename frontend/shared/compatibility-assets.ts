const assets = import.meta.glob<string>("../assets/compatibility/*.png", { eager: true, query: "?url", import: "default" });

/** The configuration, task plan and frozen report share the same version artwork. */
export function compatibilityVersionIconUrl(systemId: string, version: string): string | undefined {
  const slug = version.trim().toLocaleLowerCase().replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "version";
  return assets[`../assets/compatibility/${systemId}-${slug}.png`];
}
