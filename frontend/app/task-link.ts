import { resolvePage } from "./modules.js";

/** A notification link opens a task once; reloads and history restore the page. */
export function initialTaskLink(address: Pick<Location, "hash" | "search">, navigationType = "navigate"): string {
  if (navigationType !== "navigate" || resolvePage(address) !== "tasks") return "";
  const tasks = new URLSearchParams(address.search).getAll("task");
  return tasks.length === 1 ? tasks[0] ?? "" : "";
}

export function consumeTaskLink(): void {
  const address = new URL(location.href);
  if (!address.searchParams.has("task")) return;
  address.searchParams.delete("task");
  history.replaceState(history.state, "", address);
}
