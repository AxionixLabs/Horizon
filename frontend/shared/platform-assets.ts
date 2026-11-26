const assets = import.meta.glob<string>("../assets/platforms/*.svg", { eager: true, query: "?url", import: "default" });

export function platformIconUrl(platform: string): string {
  return assets[`../assets/platforms/${platform}.svg`] ?? assets["../assets/platforms/custom.svg"]!;
}
