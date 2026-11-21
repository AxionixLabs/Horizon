import { renderReleaseTestingPage } from "../src/release-testing/page.js";
import type { WorkflowBoard } from "../src/release-testing/types.js";

/** Build-time boundary only. Removed once the task/settings views are React components. */
export function legacyWorkbench() {
  const empty: WorkflowBoard = { stages: [], projects: [], candidates: [], targets: [], evidence: [], attachments: [], metrics: { activeCandidates: 0, blockedCandidates: 0, awaitingReview: 0, readyToLaunch: 0 } };
  const html = renderReleaseTestingPage(empty);
  const sectionStart = html.indexOf('<section class="hero-grid"');
  const mainEnd = html.indexOf("</main>", sectionStart);
  const settingsStart = html.indexOf('<section class="settings-workspace"', sectionStart);
  const detailStart = html.indexOf('<div class="evidence-modal"', mainEnd);
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]!);
  const styles = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(match => match[1]!).join("\n");
  if (sectionStart < 0 || settingsStart < 0 || mainEnd < 0 || detailStart < 0 || scripts.length !== 3 || !styles) {
    throw new Error("Legacy workbench structure changed; review the migration adapter before building");
  }
  const scriptStart = html.indexOf("<script", detailStart);
  const overlays = html.slice(detailStart, scriptStart).replace(/<div class="theme-panel"[\s\S]*$/, "")
    .replace(/^\s*<div class="(?:notice|confirm-backdrop)"[^\n]*(?:\n|$)/gm, "");
  let taskScript = scripts[1]!;
  const remove = (start: string, end: string) => {
    const from = taskScript.indexOf(start), to = taskScript.indexOf(end, from);
    if (from < 0 || to < 0) throw new Error(`Legacy bridge marker missing: ${start}`);
    taskScript = taskScript.slice(0, from) + taskScript.slice(to);
  };
  remove("const beijingDateFormatter", "const uiConfig");
  remove("const appShell =", "const customSelectRoots");
  remove("const renderThemes =", "const currentCandidate");
  remove("const currentCandidate =", "const createTaskDetail =");
  remove("renderThemes();", "const taskTypeOptions");
  const replace = (before: string, after: string) => {
    if (!taskScript.includes(before)) throw new Error(`Legacy bridge marker missing: ${before.slice(0, 60)}`);
    taskScript = taskScript.replace(before, after);
  };
  replace("const render = () => { renderHero(); renderQueue(); renderProjectFilters(); renderThreads(); taskDetail.render(); };", "const render = () => { taskDetail.render(); };");
  replace("const refresh = async () => { board = await request('/api/v1/management/board'); render(); fillProjects(); candidatePeople.refresh(); };", `
    const updateBoard = value => { if (board === value) return; board = value; render(); if (document.querySelector('#modal').hidden) fillProjects(); candidatePeople.refresh(); };
    const refresh = async () => { updateBoard(await services.loadBoard()); };
    handle = { updateBoard, openTask: (id, targetId) => { if (!board.candidates.some(item => item.id === id)) return; selectedId = id; taskDetail.open(id, targetId); } };
  `);
  replace("selectedId = value.id;", "selectedId = value.id; services.selectTask(value.id);");
  replace("render(); refresh().catch(error => showNotice(error.message, true));", "render();");
  // The server data remains runtime input, never baked into public static assets.
  const serialized = JSON.stringify(empty).replace(/</g, "\\u003c");
  const settingsScript = scripts[2]!;
  const settingsEnd = settingsScript.lastIndexOf("})();");
  if (settingsEnd < 0) throw new Error("Missing settings bridge boundary");
  const syncedSettingsScript = settingsScript.slice(0, settingsEnd) + `
    const updateTaskBoard = handle.updateBoard;
    handle.updateBoard = value => {
      updateTaskBoard(value);
      const scopeChanged = JSON.stringify([targets, projects]) !== JSON.stringify([value.targets, value.projects]);
      const peopleChanged = JSON.stringify(personnel) !== JSON.stringify(value.personnel || []);
      targets = value.targets; projects = value.projects; personnel = value.personnel || [];
      if (scopeChanged && !document.querySelector('[data-project-rename-input]')) render();
      if (peopleChanged) renderPersonnel();
    };
  ` + settingsScript.slice(settingsEnd);
  const runtime = [taskScript, syncedSettingsScript].map(script => {
    if (!script.includes(serialized)) throw new Error("Missing runtime board injection point");
    const feedbackStart = script.indexOf("const showNotice ="), feedbackEnd = script.indexOf("const setButtonBusy =", feedbackStart);
    if (feedbackStart < 0 || feedbackEnd < 0) throw new Error("Missing legacy feedback adapter");
    script = (script.slice(0, feedbackStart) + "const showNotice = services.notify; const askConfirm = services.confirm;\n" + script.slice(feedbackEnd))
      .replace("document.querySelector('.notice-close')?.addEventListener('click', closeNotice);", "");
    const requestStart = script.indexOf("const request = async (path");
    const requestEnd = script.indexOf("const applyTheme =", requestStart);
    if (requestStart < 0 || requestEnd < 0) throw new Error("Missing legacy request adapter");
    return (script.slice(0, requestStart) + "const request = services.request;\n" + script.slice(requestEnd)).replace(serialized, "initialBoard");
  }).join("\n");
  return {
    styles: styles
      .replace(/    \/\* Task cards use[\s\S]*?(?=    \/\* Readability and theme identity refinements)/, "")
      .replace(/    \.task-card-grid \{ gap:18px;[\s\S]*?(?=    \.btn \{ min-height:40px;)/, "")
      .replace(".task-card-grid { padding:16px 14px 24px; }", "")
      .replace(/    \.notice \{ position: fixed;[\s\S]*?(?=    \.btn\.danger)/, "")
      .replace(/    @keyframes confirm-in[^\n]*\n/, "")
      .replace(/    \.notice \{ border-radius:16px;[^\n]*\n/, ""),
    markup: html.slice(settingsStart, mainEnd),
    overlays,
    script: `export function mountWorkbench(initialBoard, services) { let handle; ${runtime} return handle; }`,
  };
}
