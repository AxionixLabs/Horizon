import { renderReleaseTestingPage } from "../src/release-testing/page.js";
import type { WorkflowBoard } from "../src/release-testing/types.js";

/** Build-time boundary only. Removed once the task/settings views are React components. */
export function legacyWorkbench() {
  const empty: WorkflowBoard = { stages: [], projects: [], candidates: [], targets: [], evidence: [], attachments: [], metrics: { activeCandidates: 0, blockedCandidates: 0, awaitingReview: 0, readyToLaunch: 0 } };
  const html = renderReleaseTestingPage(empty);
  const sectionStart = html.indexOf('<section class="hero-grid"');
  const mainEnd = html.indexOf("</main>", sectionStart);
  const detailStart = html.indexOf('<div class="evidence-modal"', mainEnd);
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]!);
  const styles = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(match => match[1]!).join("\n");
  if (sectionStart < 0 || mainEnd < 0 || detailStart < 0 || scripts.length !== 3 || !styles) {
    throw new Error("Legacy workbench structure changed; review the migration adapter before building");
  }
  const scriptStart = html.indexOf("<script", detailStart);
  const overlays = html.slice(detailStart, scriptStart).replace(/<div class="theme-panel"[\s\S]*$/, "");
  let taskScript = scripts[1]!;
  const remove = (start: string, end: string) => {
    const from = taskScript.indexOf(start), to = taskScript.indexOf(end, from);
    if (from < 0 || to < 0) throw new Error(`Legacy bridge marker missing: ${start}`);
    taskScript = taskScript.slice(0, from) + taskScript.slice(to);
  };
  remove("const beijingDateFormatter", "const uiConfig");
  remove("const appShell =", "const customSelectRoots");
  remove("const renderThemes =", "const currentCandidate");
  remove("renderThemes();", "const taskTypeOptions");
  // The server data remains runtime input, never baked into public static assets.
  const serialized = JSON.stringify(empty).replace(/</g, "\\u003c");
  taskScript = taskScript.replace("board = await request('/api/v1/management/board');", "board = await request('/api/v1/management/board'); window.dispatchEvent(new CustomEvent('relayhub:board-updated', { detail: board }));");
  const runtime = [taskScript, scripts[2]!].map(script => {
    if (!script.includes(serialized)) throw new Error("Missing runtime board injection point");
    return script.replace(serialized, "initialBoard");
  }).join("\n");
  return {
    styles,
    markup: html.slice(sectionStart, mainEnd),
    overlays,
    script: `export function mountWorkbench(initialBoard) { ${runtime} }`,
  };
}
