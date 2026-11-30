import { modules } from "../app/modules.js";
import { Icon } from "./Icon.js";
import "./module-placeholder.css";

/** Route scaffold only. Feature owners replace their page without changing navigation. */
export function ModulePlaceholder({ moduleId }: { moduleId: "plants" | "assets" }) {
  const module = modules.find(entry => entry.id === moduleId)!;
  return <section className="module-placeholder" data-module-placeholder={moduleId} aria-labelledby={`${moduleId}-title`}>
    <Icon name={module.icon} />
    <h1 id={`${moduleId}-title`}>{module.title}</h1>
    <p>功能待开发</p>
    <a className="platform-button" href="#tasks">返回任务管理<Icon name="arrow" /></a>
  </section>;
}
