import type { DeliveryProject } from "../../src/release-testing/types.js";
import { PROJECT_LOGO_CONFIG } from "../../src/release-testing/project-logos.js";
import { platformIconUrl } from "./platform-assets.js";
import { ERP_PLATFORM_IDS } from "../../src/release-testing/catalog.js";
import "./brand-icon.css";

export function PlatformIcon({ platform }: { platform: string }) {
  return <img className={`platform-icon${platform === "browser" || ERP_PLATFORM_IDS.some(id => id === platform) ? " is-color" : ""}`} src={platformIconUrl(platform)} alt="" aria-hidden="true" width={18} height={18} draggable={false} />;
}
export function ProjectLogo({ project }: { project: Pick<DeliveryProject, "logoDataUrl"> }) {
  const custom = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(project.logoDataUrl) ? project.logoDataUrl : "";
  return <img className={`project-logo${custom ? "" : " is-generic"}`} src={custom || PROJECT_LOGO_CONFIG.generic} alt="" aria-hidden="true" width={28} height={28} draggable={false} />;
}
