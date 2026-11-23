import type { DeliveryProject } from "../../src/release-testing/types.js";
import { PROJECT_LOGO_CONFIG } from "../../src/release-testing/project-logos.js";
import "./brand-icon.css";

const platformAssets = import.meta.glob<string>("../assets/platforms/*.svg", { eager: true, query: "?url", import: "default" });

export function PlatformIcon({ platform }: { platform: string }) {
  return <img className="platform-icon" src={platformAssets[`../assets/platforms/${platform}.svg`] ?? platformAssets["../assets/platforms/custom.svg"]} alt="" aria-hidden="true" width={18} height={18} draggable={false} />;
}
export function ProjectLogo({ project }: { project: Pick<DeliveryProject, "logoDataUrl"> }) {
  const custom = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(project.logoDataUrl) ? project.logoDataUrl : "";
  return <img className={`project-logo${custom ? "" : " is-generic"}`} src={custom || PROJECT_LOGO_CONFIG.generic} alt="" aria-hidden="true" width={28} height={28} draggable={false} />;
}
