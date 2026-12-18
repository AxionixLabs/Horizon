import { productKeys } from "./client.js";

export interface SubmissionProject { id: string; name: string; status: string }
type Product = { id: number; name: string };
export type ProjectDirectory = (token: string, signal?: AbortSignal) => Promise<ReturnType<typeof matchProjects>>;

export function matchProjects(projects: readonly SubmissionProject[], products: readonly Product[]) {
  const active = projects.filter(project => project.status === "active")
    .map(project => ({ project, keys: productKeys(project.name) }));
  const matches = new Map<string, Product | undefined>();
  for (const product of products) {
    const names = [...productKeys(product.name)];
    const candidates = active.filter(({ keys }) => names.some(name => keys.has(name)));
    for (const { project } of candidates) {
      // Preserve ambiguity in either direction even if another product matches later.
      matches.set(project.id, candidates.length === 1 && !matches.has(project.id) ? product : undefined);
    }
  }
  return active.flatMap(({ project }) => {
    const product = matches.get(project.id);
    return product ? [{ name: project.name, product }] : [];
  });
}
