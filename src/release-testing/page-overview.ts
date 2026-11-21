import { TASK_TYPES, type WorkflowBoard } from "./types.js";
import { NEEWER_LOGO_DATA, SECURITY_ICON_DATA } from "./assets.js";
import { MANAGEMENT_UI_CONFIG } from "./catalog.js";
import { renderManagementSharedScript } from "./management-shared.js";
import { renderReleaseTestingSettingsWorkbench, TARGET_ADD_CONTROL_STYLES } from "./page-settings.js";
import { PLATFORM_ICON_STYLES } from "./platform-icons.js";
import { PROJECT_LOGO_STYLES } from "./project-logos.js";
import { TASK_DETAIL_MARKUP, TASK_DETAIL_SCRIPT } from "./task-detail.js";
import { TASK_DETAIL_STYLES } from "./task-detail-styles.js";
import { renderTaskPersonnelField, TASK_PERSONNEL_SCRIPT, TASK_PERSONNEL_STYLES } from "./task-personnel-picker.js";
import { SETTINGS_SECTION_STYLES } from "./settings-sections.js";

const BEIJING_DATE_OPTIONS = { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" } as const;

const SETTINGS_WORKBENCH_STYLES = `
    .app-shell.settings-open main > .hero-grid, .app-shell.settings-open main > .board-grid { display:none; }
    .settings-workspace[hidden] { display:none; }
    .settings-workspace { min-width:0; }
    .settings-workspace .layout { display:grid; grid-template-columns:repeat(12,minmax(0,1fr)); gap:16px; align-items:start; }
    .settings-workspace .panel { min-width:0; overflow:hidden; border:1px solid var(--line); border-radius:16px; background:var(--panel); box-shadow:0 8px 24px rgba(30,48,52,.05); }
    .settings-workspace .targets-panel { grid-column:1 / -1; }
    .settings-workspace .platform-panel { display:none; }
    .settings-workspace .personnel-panel { grid-column:1 / -1; overflow:visible; }
    .settings-workspace .panel-head { grid-column:1 / -1; border-bottom:1px solid var(--line-soft); border-radius:0; background:var(--panel); padding:20px 24px 16px; }
    .settings-workspace .panel-head h2 { margin:0 0 5px; font-size:17px; line-height:1.25; letter-spacing:-.02em; }
    .settings-workspace .panel-head p { max-width:760px; margin:0; color:var(--muted); font-size:12px; line-height:1.6; }
    .settings-workspace .targets-panel .panel-head { display:flex; align-items:flex-start; justify-content:space-between; gap:16px; }
    .settings-workspace .targets-panel .panel-head > div { min-width:0; }
    .settings-workspace .target-reset { flex:0 0 auto; border:0; background:transparent; color:var(--muted); padding:2px 0; font-size:11px; cursor:pointer; }
    .settings-workspace .target-reset:hover, .settings-workspace .target-reset:focus-visible { color:var(--red); outline:0; }
    .settings-workspace .targets { display:grid; gap:12px; min-width:0; min-height:230px; padding:16px 20px 20px; }
    .settings-workspace .targets-empty { display:grid; place-items:center; min-height:180px; border:1px dashed var(--line); border-radius:10px; color:var(--muted); font-size:12px; background:color-mix(in srgb,var(--mist) 34%,var(--panel)); }
    .settings-workspace .target-group { overflow:hidden; border:1px solid var(--line); border-radius:12px; background:color-mix(in srgb,var(--mist) 34%,var(--panel)); }
    .settings-workspace .target-group-head { display:flex; align-items:center; justify-content:space-between; gap:12px; min-height:48px; border-bottom:1px solid var(--line-soft); padding:10px 12px 8px; }
    .settings-workspace .target-group-title, .settings-workspace .target-group-actions { display:flex; align-items:center; min-width:0; }
    .settings-workspace .target-group-title { gap:8px; }
    .settings-workspace .target-group-actions { gap:8px; }
    .settings-workspace .target-group-head strong, .settings-workspace .target-group-project-name { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:13px; }
    .settings-workspace .target-group-project-name { border:0; background:transparent; color:var(--ink); padding:2px 0; font:600 13px/1.25 inherit; text-align:left; cursor:text; }
    .settings-workspace .target-group-project-name:hover, .settings-workspace .target-group-project-name:focus-visible { color:var(--theme-secondary); outline:0; }
    .settings-workspace .target-group-project-input { min-width:0; width:min(220px,100%); border:1px solid var(--theme-primary); border-radius:7px; background:var(--panel); color:var(--ink); padding:5px 8px; font:600 13px/1.25 inherit; box-shadow:0 0 0 3px color-mix(in srgb,var(--theme-primary) 12%,transparent); }
    .settings-workspace .target-group-head small { color:var(--muted); font-size:10px; white-space:nowrap; }
    .settings-workspace .target-group-project-actions { display:flex; align-items:center; gap:6px; margin-left:auto; }
    .settings-workspace .target-group-project-action { border:1px solid var(--line); border-radius:7px; background:var(--panel); color:var(--muted); padding:4px 7px; font-size:10px; cursor:pointer; }
    .settings-workspace .target-group-project-action:hover, .settings-workspace .target-group-project-action:focus-visible { border-color:var(--theme-primary,var(--blue)); color:var(--theme-primary,var(--blue)); outline:0; }
    .settings-workspace .target-group-project-action.danger:hover, .settings-workspace .target-group-project-action.danger:focus-visible { border-color:var(--red); color:var(--red); }
    .settings-workspace .target-chips { display:flex; flex-wrap:wrap; gap:7px; min-width:0; padding:10px 12px 12px; }
    .settings-workspace .target-chip { display:inline-flex; align-items:center; gap:6px; min-width:0; border:1px solid var(--line); border-radius:8px; background:var(--panel); color:var(--ink); padding:6px 8px 6px 10px; font-size:11px; }
    .settings-workspace .target-chip-label { min-width:0; max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .settings-workspace .target-chip-remove { border:0; background:transparent; color:var(--muted); font-size:16px; cursor:pointer; }
    .settings-workspace .target-group-add { display:inline-flex; align-items:center; justify-content:center; width:24px; height:24px; border:1px solid var(--line); border-radius:7px; background:var(--panel); color:var(--theme-primary,var(--blue)); font:700 16px/1 Arial,sans-serif; cursor:pointer; }
    .settings-workspace .target-add-placeholder { display:flex; align-items:center; gap:12px; width:100%; min-height:72px; border:1px dashed var(--line); border-radius:12px; background:transparent; color:var(--muted); padding:12px 14px; text-align:left; cursor:pointer; transition:border-color .16s ease,background .16s ease,color .16s ease; }
    .settings-workspace .target-add-placeholder:hover, .settings-workspace .target-add-placeholder:focus-visible { border-color:var(--theme-primary,var(--blue)); background:color-mix(in srgb,var(--theme-primary,var(--blue)) 5%,var(--panel)); color:var(--ink); outline:0; }
    .settings-workspace .target-add-placeholder-icon { display:grid; place-items:center; width:32px; height:32px; flex:0 0 32px; border:1px solid currentColor; border-radius:9px; color:var(--theme-primary,var(--blue)); font-size:22px; font-weight:400; line-height:1; }
    .settings-workspace .target-add-placeholder span:last-child { display:grid; gap:2px; min-width:0; }
    .settings-workspace .target-add-placeholder strong { color:var(--ink); font-size:13px; font-weight:600; }
    .settings-workspace .target-add-placeholder small { color:var(--muted); font-size:11px; }
    .settings-workspace .form { display:grid; gap:16px; padding:22px 24px 24px; }
    .settings-workspace .platform-panel .form { grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px; }
    .settings-workspace .platform-panel .form-foot { grid-column:1 / -1; }
    .settings-workspace .form label, .target-add-form label { display:grid; gap:7px; color:var(--muted); font-size:12px; }
    .settings-workspace .form input, .target-add-form input { width:100%; min-height:44px; border:1px solid var(--line); border-radius:10px; background:var(--panel); color:var(--ink); padding:0 11px; }
    .settings-workspace .form-foot, .target-add-form .form-foot { display:flex; justify-content:flex-end; gap:9px; padding-top:4px; }
    .settings-workspace .info { display:grid; gap:3px; margin:0 24px 22px; border-left:3px solid var(--accent); border-radius:0 8px 8px 0; background:color-mix(in srgb,var(--mist) 46%,var(--panel)); color:var(--muted); padding:10px 12px; font-size:11px; }
    .settings-workspace .info strong { color:var(--ink); font-size:12px; }
    .settings-workspace .personnel-list-column { min-width:0; display:grid; align-content:start; gap:12px; padding:22px 24px 24px; }
    .settings-workspace .personnel-list-heading { display:flex; align-items:baseline; justify-content:space-between; gap:12px; }
    .settings-workspace .personnel-list-heading strong { font-size:13px; }
    .settings-workspace .personnel-list-heading span { color:var(--muted); font-size:11px; }
    .settings-workspace .personnel-list { display:grid; gap:8px; min-width:0; }
    .settings-workspace .personnel-row { display:flex; align-items:center; justify-content:space-between; gap:12px; min-height:52px; border:1px solid var(--line); border-radius:10px; background:color-mix(in srgb,var(--mist) 30%,var(--panel)); padding:10px 12px; }
    .settings-workspace .personnel-main { min-width:0; display:grid; gap:2px; }
    .settings-workspace .personnel-main strong { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:13px; }
    .settings-workspace .personnel-main small { color:var(--muted); font-size:10px; }
    .settings-workspace .personnel-empty { min-height:112px; display:grid; place-items:center; border:1px dashed var(--line); border-radius:10px; color:var(--muted); padding:16px; font-size:11px; }
    .settings-workspace .personnel-match-picker { display:grid; gap:11px; border:1px solid color-mix(in srgb,var(--blue) 32%,var(--line)); border-radius:12px; background:color-mix(in srgb,var(--blue) 5%,var(--panel)); padding:13px; }
    .settings-workspace .personnel-match-heading { display:flex; align-items:baseline; justify-content:space-between; gap:12px; }
    .settings-workspace .personnel-match-heading strong { color:var(--ink); font-size:12px; }
    .settings-workspace .personnel-match-heading span { color:var(--muted); font-size:10px; }
    .settings-workspace .personnel-match-select { position:relative; }
    .settings-workspace .personnel-match-select .custom-select-trigger { min-height:40px; background:var(--panel); }
    .settings-workspace .personnel-match-select .custom-select-menu { max-height:220px; overflow:auto; }
    .settings-workspace .personnel-match-option { display:grid; gap:2px; border:0; border-radius:7px; background:transparent; color:var(--ink); padding:8px 9px; text-align:left; cursor:pointer; }
    .settings-workspace .personnel-match-option strong { font-size:12px; font-weight:600; }
    .settings-workspace .personnel-match-option small { color:var(--muted); font-size:10px; }
    .settings-workspace .personnel-match-option:hover, .settings-workspace .personnel-match-option.selected { background:var(--mist); color:var(--blue); }
    .settings-workspace .personnel-match-preview { display:flex; flex-wrap:wrap; gap:6px; min-height:18px; color:var(--muted); font-size:10px; }
    .settings-workspace .personnel-match-tag { display:inline-flex; align-items:center; border:1px solid var(--line); border-radius:999px; background:var(--panel); padding:3px 7px; }
    .settings-workspace .personnel-match-actions { display:flex; justify-content:flex-end; gap:8px; }
    .target-add-backdrop { position:fixed; inset:0; z-index:90; display:grid; place-items:center; padding:20px; background:rgba(16,29,34,.45); }
    .target-add-backdrop[hidden] { display:none; }
    .target-add-dialog { width:min(480px,100%); border:1px solid var(--line-soft); border-radius:16px; background:var(--panel); box-shadow:0 24px 70px rgba(16,29,34,.22); }
    .target-add-head { display:flex; align-items:flex-start; justify-content:space-between; gap:18px; border-bottom:1px solid var(--line-soft); padding:20px 24px 16px; }
    .target-add-head h2 { margin:4px 0 5px; font-size:20px; }
    .target-add-head p { margin:0; color:var(--muted); font-size:12px; }
    .target-add-form { display:grid; gap:16px; padding:22px 24px 24px; }
    .target-add-kicker { color:var(--theme-primary,var(--blue)); font-size:10px; font-weight:800; letter-spacing:.12em; text-transform:uppercase; }
    .target-add-logo-input { position:absolute; width:1px; height:1px; opacity:0; pointer-events:none; }
    .target-group-logo-button { display:inline-grid; place-items:center; flex:0 0 30px; width:30px; height:30px; padding:0; border:0; border-radius:8px; background:transparent; cursor:pointer; }
    .target-group-logo-button:hover { background:var(--mist); }
    .target-group-logo-button:focus-visible { outline:2px solid var(--blue); outline-offset:3px; }
    .target-group-title .target-group-logo-button { margin-left:-2px; }
    .target-group-title .target-group-logo-button .project-logo { width:28px; height:28px; flex-basis:28px; border-radius:7px; }
    .target-add-logo-editor { display:grid; gap:7px; }
    .target-add-logo-editor[hidden] { display:none; }
    .target-add-logo-canvas { position:relative; width:min(100%,220px); aspect-ratio:1; overflow:hidden; border:1px solid var(--line); border-radius:12px; background:repeating-conic-gradient(#f0f2ef 0 25%,#e7ebea 0 50%) 50% / 16px 16px; }
    .target-add-logo-canvas > img { display:block; width:100%; height:100%; object-fit:contain; user-select:none; pointer-events:none; }
    .target-add-logo-crop { position:absolute; border:1px solid #fff; box-shadow:0 0 0 999px rgba(15,27,31,.42),0 0 0 1px rgba(15,27,31,.55); cursor:move; touch-action:none; }
    .target-add-logo-crop::before, .target-add-logo-crop::after { content:""; position:absolute; pointer-events:none; }
    .target-add-logo-crop::before { inset:0 33.33%; border-left:1px solid rgba(255,255,255,.55); border-right:1px solid rgba(255,255,255,.55); }
    .target-add-logo-crop::after { inset:33.33% 0; border-top:1px solid rgba(255,255,255,.55); border-bottom:1px solid rgba(255,255,255,.55); }
    .target-add-logo-handle { position:absolute; width:13px; height:13px; border:2px solid #fff; border-radius:4px; background:var(--accent); box-shadow:0 1px 4px rgba(15,27,31,.35); touch-action:none; }
    .target-add-logo-handle[data-corner="nw"] { left:-7px; top:-7px; cursor:nwse-resize; }
    .target-add-logo-handle[data-corner="ne"] { right:-7px; top:-7px; cursor:nesw-resize; }
    .target-add-logo-handle[data-corner="sw"] { left:-7px; bottom:-7px; cursor:nesw-resize; }
    .target-add-logo-handle[data-corner="se"] { right:-7px; bottom:-7px; cursor:nwse-resize; }
    .target-add-logo-actions { display:flex; justify-content:center; gap:8px; }
    .target-add-logo-tool { display:grid; place-items:center; width:34px; height:34px; padding:0; border:1px solid var(--line); border-radius:50%; background:var(--panel); color:var(--ink); font-size:18px; line-height:1; cursor:pointer; }
    .target-add-logo-tool:hover { border-color:var(--blue); color:var(--blue); background:var(--mist); }
    .target-add-logo-tool.danger { color:var(--red); }
    .target-add-logo-tool.restore { color:var(--blue); }
    .target-add-logo-tool:disabled { border-color:var(--line-soft); background:var(--mist); color:var(--muted); cursor:not-allowed; opacity:.58; }
    .target-logo-editor-backdrop { z-index:110; }
    .target-logo-editor-dialog { display:flex; flex-direction:column; width:min(360px,calc(100vw - 24px)); aspect-ratio:1; overflow:hidden; border:1px solid var(--line-soft); border-radius:18px; background:var(--panel); box-shadow:0 24px 70px rgba(16,29,34,.22); }
    .target-logo-editor-head { display:flex; align-items:flex-start; justify-content:space-between; gap:18px; border-bottom:1px solid var(--line-soft); padding:20px 22px 16px; }
    .target-logo-editor-head h2 { margin:4px 0 0; font-size:18px; line-height:1.2; }
    .target-logo-editor-body { display:grid; flex:1; align-content:center; gap:10px; justify-items:center; padding:12px 22px 14px; }
    .target-logo-editor-body .target-add-logo-editor { justify-items:center; width:100%; }
    .target-logo-editor-dialog .target-add-logo-input { width:1px; height:1px; min-width:0; min-height:0; max-width:1px; max-height:1px; padding:0; border:0; appearance:none; }
    .target-logo-editor-actions { display:flex; align-items:center; justify-content:flex-end; gap:8px; width:100%; }
    .target-logo-editor-actions .target-add-logo-actions { margin-right:auto; }
    .target-logo-editor-actions .btn { min-width:64px; }
    .target-logo-editor-dialog .target-add-logo-canvas { width:min(100%,168px); }
    ${TARGET_ADD_CONTROL_STYLES}
    @media (max-width:1120px) and (min-width:721px) { .settings-workspace .targets-panel, .settings-workspace .platform-panel { grid-column:1 / -1; } }
    @media (max-width:720px) { .settings-workspace .layout { grid-template-columns:minmax(0,1fr); gap:16px; } .settings-workspace .targets-panel, .settings-workspace .platform-panel, .settings-workspace .personnel-panel { grid-column:1; } .settings-workspace .targets-panel .panel-head { gap:10px; } .settings-workspace .targets { padding-left:16px; padding-right:16px; } .settings-workspace .form, .settings-workspace .platform-panel .form { grid-template-columns:minmax(0,1fr); padding:20px 16px; } .settings-workspace .platform-panel .form-foot { grid-column:auto; } .settings-workspace .info { margin-left:16px; margin-right:16px; } .settings-workspace .personnel-list-column { padding:20px 16px 22px; } .target-add-backdrop { padding:12px; } .target-add-head { padding:20px 18px 16px; } .target-add-form { padding:20px 18px 22px; } }
    ${SETTINGS_SECTION_STYLES}
`;

export function renderReleaseTestingPage(initial?: WorkflowBoard, nonce?: string): string {
  const today = new Intl.DateTimeFormat("sv-SE", BEIJING_DATE_OPTIONS).format(new Date());
  const initialJson = JSON.stringify(initial ?? null).replace(/</g, "\\u003c");
  const sharedScript = renderManagementSharedScript(MANAGEMENT_UI_CONFIG);
  const taskTypesJson = JSON.stringify(TASK_TYPES);
  const emptyBoard: WorkflowBoard = { stages: [], projects: [], candidates: [], evidence: [], attachments: [], targets: [], metrics: { activeCandidates: 0, blockedCandidates: 0, awaitingReview: 0, readyToLaunch: 0 } };
  const settingsWorkbench = renderReleaseTestingSettingsWorkbench(initial ?? emptyBoard, nonce);
  const nonceAttribute = nonce ? ` nonce="${nonce}"` : "";
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="icon" href="${SECURITY_ICON_DATA}">
  <title>测试管理平台 · RelayHub</title>
  <style>
    :root { color-scheme: light; --ink: #17242b; --muted: #6d7a82; --line: #dbe2e3; --paper: #fbfbf8; --panel: #fff; --mist: #f0f2ef; --nav: #1c2a30; --nav-muted: #8fa1a6; --accent: #bd781d; --accent-pale: #f3e4cb; --blue: #2a6576; --blue-pale: #e2eff1; --green: #397a59; --green-pale: #e4f1e8; --red: #a34b44; --red-pale: #f6e7e4; --theme-primary: #bd781d; --theme-secondary: #1c2a30; --theme-accent-ink: #bd781d; --radius: 14px; }
    * { box-sizing: border-box; }
    html { scrollbar-gutter: stable; }
    body { margin: 0; background: var(--paper); color: var(--ink); font: 15px/1.5 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; overflow-x: hidden; }
    button, input, select { font: inherit; }
    button { cursor: pointer; }
    .app-shell { min-height: 100vh; display: grid; grid-template-columns: 72px minmax(0, 1fr); transition: none; }
    .app-shell:not(.sidebar-collapsed) { grid-template-columns: 252px minmax(0, 1fr); }
    .sidebar { background: var(--nav); color: #e9f0f0; padding: 24px 16px 18px; display: flex; flex-direction: column; }
    .brand { display: flex; align-items: center; gap: 11px; padding: 0 9px 27px; }
    .brand-icon { width: 27px; height: 27px; border-radius: 8px; object-fit: cover; }
    .company-logo { display: block; width: 112px; height: 21px; object-fit: contain; object-position: left center; margin: 7px 0 0 0; filter: invert(1); mix-blend-mode: screen; opacity: .88; }
    .brand-mark { width: 27px; height: 27px; border: 1.5px solid #d5b57d; border-radius: 8px; position: relative; }
    .brand-mark::before, .brand-mark::after { content: ""; position: absolute; background: #d5b57d; }
    .brand-mark::before { width: 12px; height: 1.5px; left: 6px; top: 12px; }
    .brand-mark::after { width: 1.5px; height: 12px; left: 12px; top: 6px; }
    .brand strong { display: block; letter-spacing: .04em; font-size: 14px; }
    .brand small { display: block; color: var(--nav-muted); font-size: 9px; letter-spacing: .13em; margin-top: 2px; }
    .workspace-switch { border: 1px solid #385057; border-radius: 10px; padding: 12px; margin: 0 4px 24px; background: #22343a; }
    .workspace-switch .kicker { color: #8fa1a6; font-size: 10px; letter-spacing: .1em; text-transform: uppercase; }
    .workspace-switch strong { display: block; margin-top: 5px; font-size: 13px; }
    .workspace-switch span:last-child { color: #a6b5b8; font-size: 11px; }
    .nav-label { color: #6f858c; font-size: 10px; letter-spacing: .12em; text-transform: uppercase; padding: 0 12px 8px; }
    nav { display: grid; gap: 3px; }
    nav a { color: #aebdc0; text-decoration: none; display: flex; align-items: center; gap: 10px; border-radius: 8px; padding: 10px 12px; }
    nav a:hover, nav a.active { color: #fff; background: #2d454d; }
    .nav-icon { width: 7px; height: 7px; border: 1px solid currentColor; border-radius: 2px; }
    .nav-icon.round { border-radius: 50%; }
    .sidebar-foot { display:flex; align-items:center; gap:12px; min-width:0; margin-top:auto; border-top:1px solid #385057; padding:12px 9px 0; color:var(--nav-muted); font-size:11px; }
    .sidebar-settings { display:grid; place-items:center; width:30px; height:30px; flex:0 0 30px; margin:0; border-radius:8px; color:var(--nav-muted); text-decoration:none; transition:background .16s ease,color .16s ease,transform .16s ease; }
    .sidebar-settings:hover, .sidebar-settings.active { background:#2d454d; color:#fff; }
    .sidebar-settings:hover { transform:translateY(-1px); }
    .sidebar-settings-gear { font-size:18px; line-height:1; }
    .live-line { display:flex; align-items:center; gap:8px; min-width:0; color:#b9c8c9; margin:0; white-space:nowrap; }
    .live-dot { width:7px; height:7px; flex:0 0 7px; border-radius:50%; background:#74ae87; box-shadow:0 0 0 3px rgba(116,174,135,.08); }
    .sidebar-toggle { position: absolute; top: 78px; right: -11px; z-index: 2; display: grid; place-items: center; width: 24px; height: 24px; padding: 0; border: 1px solid #4b656b; border-radius: 50%; background: var(--nav); color: #d5e0df; font-size: 0; line-height: 1; box-shadow: 0 4px 12px rgba(18,34,40,.16); }
    .sidebar-toggle::before { content: ""; width: 7px; height: 7px; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(-45deg); transition: transform .16s ease; }
    .app-shell:not(.sidebar-collapsed) .sidebar-toggle::before { transform: rotate(135deg); }
    .sidebar-toggle:hover { background: #2d454d; }
    .sidebar { position: relative; z-index: 3; min-width: 0; overflow: visible; transition: none; }
    .app-shell.sidebar-collapsed .sidebar { padding-left: 12px; padding-right: 12px; }
    .app-shell.sidebar-collapsed .brand { justify-content: center; padding-left: 0; padding-right: 0; }
    .app-shell.sidebar-collapsed .brand > div, .app-shell.sidebar-collapsed .workspace-switch, .app-shell.sidebar-collapsed .nav-label, .app-shell.sidebar-collapsed nav a { overflow: hidden; }
    .app-shell.sidebar-collapsed .brand > div, .app-shell.sidebar-collapsed .workspace-switch, .app-shell.sidebar-collapsed .nav-label, .app-shell.sidebar-collapsed nav a { white-space: nowrap; }
    .app-shell.sidebar-collapsed .brand > div, .app-shell.sidebar-collapsed .workspace-switch, .app-shell.sidebar-collapsed .nav-label, .app-shell.sidebar-collapsed nav a { opacity: 0; pointer-events: none; }
    .app-shell.sidebar-collapsed nav a { opacity: 1; pointer-events: auto; font-size: 0; }
    .app-shell.sidebar-collapsed nav a { justify-content: center; padding-left: 0; padding-right: 0; }
    .app-shell.sidebar-collapsed .sidebar-foot { gap:10px; padding-left:0; padding-right:0; }
    .app-shell.sidebar-collapsed .sidebar-settings { margin:0; }
    .app-shell.sidebar-collapsed .live-line { justify-content: center; font-size: 0; }
    .app-shell.sidebar-collapsed .live-line .live-dot { margin: 0; }
    .ambient-field { display: none; }
    main { min-width: 0; padding: 26px 38px 48px; background: transparent; position: relative; z-index: 1; }
    .topbar { display: flex; justify-content: space-between; align-items: center; gap: 18px; margin-bottom: 30px; }
    .crumb { color: var(--muted); font-size: 12px; }
    .crumb strong { color: var(--ink); font-weight: 600; }
    .top-actions { display: flex; align-items: center; gap: 12px; }
    .today { color: var(--muted); font: 11px ui-monospace, SFMono-Regular, Consolas, monospace; white-space:nowrap; }
    .btn { border: 1px solid var(--line); color: var(--ink); background: var(--panel); border-radius: 8px; padding: 8px 12px; font-weight: 650; transition: background .16s, border-color .16s, transform .16s, box-shadow .16s; }
    .btn:hover { background: #f6f8f7; border-color: #aebdc0; transform: translateY(-1px); }
    .btn:active { transform: translateY(1px) scale(.98); box-shadow: inset 0 2px 4px rgba(18,34,40,.12); }
    .btn.is-loading { color: transparent; position: relative; pointer-events: none; }
    .btn.is-loading::after { content: ""; position: absolute; width: 13px; height: 13px; border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%; left: 50%; top: 50%; margin: -7px 0 0 -7px; animation: spin .7s linear infinite; color: var(--blue); }
    @keyframes spin { to { transform: rotate(360deg); } }
    .btn.primary { color: #fff; border-color: var(--theme-secondary); background: var(--theme-secondary); }
    .btn.primary:hover { background: color-mix(in srgb, var(--theme-secondary) 86%, #fff); }
    .btn:disabled { opacity: .55; cursor: wait; }
    .btn.compact { padding: 6px 9px; font-size: 12px; }
    .hero-grid { display: grid; grid-template-columns: minmax(0, 1.45fr) minmax(280px, .55fr); gap: 16px; margin-bottom: 22px; }
    .hero { border: 1px solid var(--nav); border-radius: var(--radius); background: var(--nav); color: #f3f6f3; min-height: 286px; display: grid; grid-template-columns: minmax(0, 1fr) 42%; overflow: hidden; }
    .hero-copy { padding: 26px 28px; display: flex; flex-direction: column; justify-content: space-between; }
    .eyebrow { color: #cdb47f; font-size: 10px; letter-spacing: .15em; text-transform: uppercase; font-weight: 700; }
    h1 { font-size: clamp(30px, 4vw, 48px); letter-spacing: -.06em; line-height: 1.02; margin: 34px 0 16px; }
    h1 em { color: var(--theme-accent-ink, var(--accent)); font-style: normal; }
    .hero-copy p { margin: 0; color: #b0c0c1; max-width: 390px; }
    .hero-footer { display: flex; gap: 18px; align-items: center; color: #b0c0c1; font-size: 11px; }
    .hero-footer strong { color: #f1f4f1; font: 18px ui-monospace, SFMono-Regular, Consolas, monospace; margin-right: 4px; }
    .signal-map { border-left: 1px solid color-mix(in srgb, var(--nav) 70%, white); padding: 25px 22px 22px; display: flex; flex-direction: column; justify-content: space-between; background: var(--nav); }
    .signal-heading { display: flex; justify-content: space-between; align-items: baseline; color: #a6b6b8; font-size: 11px; }
    .signal-heading strong { color: #f0f3ef; font: 30px ui-monospace, SFMono-Regular, Consolas, monospace; letter-spacing: -.08em; }
    .signal-track { display: grid; gap: 12px; }
    .track-line { height: 2px; background: #4d5e61; position: relative; }
    .track-line::before { content: ""; position: absolute; left: 0; top: -2px; height: 6px; width: var(--coverage, 0%); background: var(--theme-accent-ink, var(--accent)); }
    .track-labels { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 5px; }
    .track-labels span { min-width:0; overflow:hidden; color: #84999d; font-size: 10px; text-align:center; text-overflow:ellipsis; white-space:nowrap; }
    .stage-ladder { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 5px; }
    .stage-ladder i { height: 6px; border-radius: 4px; background: #46595d; }
    .stage-ladder i.passed { background: #7eb18f; }
    .stage-ladder i.active { background: var(--theme-accent-ink, var(--accent)); }
    .stage-ladder i.blocked { background: #b95d54; }
    .track-labels span.is-disabled { color: #687b7f; opacity: .48; }
    .stage-ladder i.disabled { background: #33484c; opacity: .42; }
    .queue { border: 1px solid var(--line); border-radius: var(--radius); background: var(--panel); padding: 18px; min-height: 286px; }
    .section-head { display: flex; align-items: baseline; justify-content: space-between; gap: 14px; }
    .section-head h2 { margin: 0; font-size: 16px; letter-spacing: -.02em; }
    .section-head p { margin: 4px 0 0; color: var(--muted); font-size: 11px; }
    .section-head a { color: var(--blue); font-size: 11px; text-decoration: none; white-space: nowrap; }
    .queue-list { display: grid; gap: 9px; margin-top: 19px; }
    .queue-item { width: 100%; text-align: left; border: 0; border-left: 3px solid #b6c4c5; background: #f5f7f5; padding: 9px 10px; color: var(--ink); }
    .queue-item.blocked { border-left-color: var(--red); background: var(--red-pale); }
    .queue-item.awaiting-review { border-left-color: var(--accent); background: var(--accent-pale); }
    .queue-item strong { display: block; font-size: 12px; }
    .queue-item span { color: var(--muted); display: block; font-size: 11px; margin-top: 2px; }
    .queue-empty { color: var(--muted); font-size: 12px; padding: 17px 0; }
    .board-grid { display: grid; grid-template-columns: minmax(0, 1fr) 310px; gap: 16px; align-items: start; }
    .threads, .stream { border: 1px solid var(--line); border-radius: var(--radius); background: var(--panel); overflow: hidden; }
    .threads-head { padding: 17px 18px; border-bottom: 1px solid var(--line); }
    .filter-tabs { display: flex; gap: 5px; margin-top: 15px; }
    .filter-tabs button { color: var(--muted); background: transparent; border: 0; border-bottom: 2px solid transparent; padding: 0 0 6px; margin-right: 12px; font-size: 12px; }
    .filter-tabs button.active { color: var(--blue); border-color: var(--accent); font-weight: 700; }
    .thread-grid { padding: 14px; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    .thread { text-align: left; border: 1px solid var(--line); border-radius: 10px; background: #fff; padding: 15px; color: var(--ink); min-height: 184px; transition: border-color .16s, transform .16s; }
    .thread:hover, .thread.selected { border-color: #8eabb2; transform: translateY(-2px); }
    .thread-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 9px; }
    .thread-kind { color: var(--blue); font-size: 10px; letter-spacing: .08em; text-transform: uppercase; font-weight: 700; }
    .thread-status { color: var(--green); background: var(--green-pale); border-radius: 12px; padding: 3px 7px; font-size: 10px; white-space: nowrap; }
    .thread-status.blocked { color: var(--red); background: var(--red-pale); }
    .thread-status.awaiting-review { color: var(--accent); background: var(--accent-pale); }
    .thread h3 { margin: 15px 0 4px; font-size: 14px; letter-spacing: -.02em; }
    .thread .meta { color: var(--muted); font-size: 11px; }
    .thread-stage { display: flex; align-items: center; gap: 8px; margin-top: 19px; color: var(--blue); font-size: 11px; }
    .thread-stage::before { content: ""; width: 7px; height: 7px; background: currentColor; border-radius: 50%; }
    .thread-progress { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 3px; margin-top: 10px; }
    .thread-progress i { height: 4px; background: #e3e8e8; border-radius: 3px; }
    .thread-progress i.passed { background: #83b493; }
    .thread-progress i.active { background: #d4a154; }
    .thread-progress i.blocked { background: #b75b51; }
    .app-picker { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px; margin-top: 6px; }
    .app-choice { position: relative; }
    .app-choice input { position: absolute; opacity: 0; pointer-events: none; }
    .app-choice span { display: flex; align-items: center; width: 100%; gap: 7px; border: 1px solid var(--line); border-radius: 7px; padding: 7px 8px; color: var(--muted); font-size: 11px; background: var(--panel); cursor: pointer; }
    .app-choice input:checked + span { color: var(--blue); border-color: #8eabb2; background: var(--blue-pale); font-weight: 650; }
    .app-choice input:focus-visible + span { outline: 2px solid var(--blue); outline-offset: 2px; }
    fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
    fieldset legend { color: var(--muted); font-size: 12px; padding: 0; margin-bottom: 4px; }
    .modal-scroll { display: flex; flex-direction: column; max-height: calc(100vh - 48px); overflow: hidden; }
    .empty { padding: 34px 20px; color: var(--muted); text-align: center; grid-column: 1 / -1; }
    .empty strong { display: block; color: var(--ink); margin-bottom: 4px; }
    .modal-backdrop { position: fixed; inset: 0; z-index: 5; display: grid; place-items: center; overflow: hidden; background: rgba(16, 29, 34, .45); padding: 24px; }
    .modal-backdrop[hidden] { display: none; }
    .modal { width: min(530px, 100%); background: #fff; border: 1px solid var(--line); border-radius: 14px; box-shadow: 0 24px 70px rgba(18, 34, 40, .24); }
    #modal .modal { width: min(900px, calc(100vw - 48px)); height: min(760px, calc(100vh - 48px)); max-height: calc(100vh - 48px); }
    #project-modal .modal { width: min(660px, 100%); }
    .modal-head { flex: 0 0 auto; padding: 20px 26px; border-bottom: 1px solid var(--line); display: flex; justify-content: space-between; align-items: center; background: var(--panel); }
    .modal-head h2 { margin: 0; font-size: 17px; }
    .modal-subtitle { margin: 3px 0 0; color: var(--muted); font-size: 11px; }
    .close { border: 0; background: transparent; color: var(--muted); font-size: 22px; line-height: 1; }
    form { padding: 20px; display: grid; gap: 13px; }
    label { display: grid; gap: 6px; color: var(--muted); font-size: 12px; }
    input, select { border: 1px solid var(--line); border-radius: 7px; background: #fff; color: var(--ink); padding: 9px 10px; }
    input:focus, select:focus, button:focus-visible { outline: 3px solid #cfe2e5; outline-offset: 1px; }
    .form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .date-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .file-field input[type=file] { padding: 8px; background: var(--mist); border-style: dashed; }
    .file-field small { color: var(--muted); font-size: 11px; margin-top: -2px; }
    .form-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 5px; }
    #modal .modal > form, #project-modal .modal > form { min-height: 0; flex: 1 1 auto; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable; padding: 26px 30px 32px; align-content: start; }
    #modal .modal > form::-webkit-scrollbar, #project-modal .modal > form::-webkit-scrollbar { width: 10px; }
    #modal .modal > form::-webkit-scrollbar-track, #project-modal .modal > form::-webkit-scrollbar-track { background: transparent; }
    #modal .modal > form::-webkit-scrollbar-thumb, #project-modal .modal > form::-webkit-scrollbar-thumb { border: 3px solid transparent; border-radius: 10px; background: color-mix(in srgb, var(--muted) 32%, transparent); background-clip: padding-box; }
    #modal .modal > form::-webkit-scrollbar-thumb:hover, #project-modal .modal > form::-webkit-scrollbar-thumb:hover { background: color-mix(in srgb, var(--muted) 52%, transparent); background-clip: padding-box; }
    #targets-modal .modal > .target-list { min-height: 0; flex: 1 1 auto; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable; }
    #targets-modal .modal > .target-add { flex: 0 0 auto; max-height: 45%; overflow-x: hidden; overflow-y: auto; scrollbar-gutter: stable; }
    .notice { position: fixed; top: 50%; left: 50%; z-index: 8; width: min(430px, calc(100vw - 32px)); display: grid; grid-template-columns: 30px minmax(0, 1fr) 24px; gap: 11px; align-items: start; transform: translate(-50%, -50%); border: 1px solid #bad1d2; background: rgba(238,247,246,.96); color: #245b64; border-radius: 14px; padding: 13px 13px 13px 12px; box-shadow: 0 18px 45px rgba(18, 34, 40, .18); backdrop-filter: blur(14px); font-size: 12px; }
    .notice[data-kind="error"] { border-color: #e2b5af; background: rgba(250,233,229,.97); color: #8e3f39; }
    .notice-icon { width: 30px; height: 30px; display: grid; place-items: center; border-radius: 10px; background: #d8eeea; color: #287168; font-size: 15px; font-weight: 800; }
    .notice[data-kind="error"] .notice-icon { background: #f1d1cb; color: #a34b44; }
    .notice[data-kind="error"] .notice-icon::before { content: "!"; }
    .notice[data-kind="success"] .notice-icon::before { content: "✓"; }
    .notice-copy { min-width: 0; display: grid; gap: 2px; padding-top: 1px; }
    .notice-title { color: inherit; font-size: 12px; }
    .notice-message { color: color-mix(in srgb, currentColor 76%, transparent); overflow-wrap: anywhere; }
    .notice-close { width: 24px; height: 24px; border: 0; border-radius: 7px; background: transparent; color: currentColor; font-size: 18px; line-height: 1; opacity: .65; }
    .notice-close:hover { background: rgba(36,91,100,.1); opacity: 1; }
    .notice[hidden] { display: none; }
    .notice.show { animation: notice-in .22s ease-out; }
    @keyframes notice-in { from { opacity: 0; transform: translate(-50%, -50%); } to { opacity: 1; transform: translate(-50%, -50%); } }
    .confirm-backdrop { position: fixed; inset: 0; z-index: 12; display: grid; place-items: center; padding: 20px; background: rgba(16, 29, 34, .52); backdrop-filter: blur(4px); }
    .confirm-backdrop[hidden] { display: none; }
    .confirm-dialog { width: min(420px, 100%); display: grid; grid-template-columns: 42px 1fr; gap: 14px; border: 1px solid #d8e1e1; border-radius: 18px; background: rgba(255,255,255,.98); padding: 22px; box-shadow: 0 28px 90px rgba(18,34,40,.28); animation: confirm-in .18s ease-out; }
    .confirm-icon { width: 42px; height: 42px; display: grid; place-items: center; border-radius: 13px; background: var(--red-pale); color: var(--red); font-size: 20px; font-weight: 800; }
    .confirm-copy { min-width: 0; }
    .confirm-kicker { color: var(--red); font-size: 10px; font-weight: 750; letter-spacing: .12em; text-transform: uppercase; }
    .confirm-dialog h2 { margin: 4px 0 5px; font-size: 17px; letter-spacing: -.02em; }
    .confirm-dialog p { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.6; }
    .confirm-actions { grid-column: 1 / -1; display: flex; justify-content: flex-end; gap: 8px; margin-top: 5px; }
    .btn.danger { color: #fff; border-color: var(--red); background: var(--red); }
    .btn.danger:hover { background: #8e3f39; border-color: #8e3f39; }
    @keyframes confirm-in { from { opacity: 0; transform: translateY(8px) scale(.98); } to { opacity: 1; transform: translateY(0) scale(1); } }
    .theme-trigger { min-width: 118px; height: 36px; display: inline-flex; align-items: center; justify-content: center; gap: 7px; padding: 0 10px; font-size: 12px; }
    .theme-trigger-mark { width: 14px; height: 14px; display: inline-block; border-radius: 50%; background: linear-gradient(135deg, var(--nav) 0 48%, var(--accent) 48% 100%); box-shadow: inset 0 0 0 2px rgba(255,255,255,.6); }
    .theme-panel { position: fixed; top: 70px; right: 28px; z-index: 7; width: min(390px, calc(100vw - 32px)); padding: 18px; border: 1px solid var(--line); border-top: 4px solid var(--accent); border-radius: 16px; background: var(--panel); box-shadow: 0 22px 70px rgba(18,34,40,.24); }
    .theme-panel[hidden] { display: none; }
    .theme-panel-head { display: flex; align-items: center; gap: 11px; margin-bottom: 8px; }
    .theme-mark { width: 36px; height: 36px; position: relative; display: grid; place-items: center; border-radius: 11px; background: linear-gradient(135deg, var(--theme-secondary, var(--nav)) 0 55%, var(--theme-primary, var(--accent)) 55% 100%); box-shadow: 0 5px 14px color-mix(in srgb, var(--theme-primary, var(--accent)) 35%, transparent); }
    .theme-mark::before { content: ""; width: 18px; height: 20px; border: 2px solid rgba(255,255,255,.9); border-radius: 5px; }
    .theme-mark::after { content: ""; position: absolute; width: 10px; height: 2px; border-radius: 2px; background: #fff; box-shadow: 0 5px 0 rgba(255,255,255,.72); }
    .theme-kicker { display: block; color: var(--muted); font-size: 10px; letter-spacing: .08em; }
    .theme-panel h2 { margin: 1px 0 0; font-size: 19px; letter-spacing: -.03em; }
    .theme-panel p { margin: 6px 0 15px 47px; color: var(--muted); font-size: 12px; }
    .theme-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 7px; }
    .theme-option { border: 1px solid var(--line); border-radius: 10px; background: var(--panel); text-align: left; padding: 9px; color: var(--ink); transition: border-color .16s, box-shadow .16s, transform .16s; }
    .theme-option:hover, .theme-option.selected { border-color: var(--accent); background: var(--blue-pale); box-shadow: 0 6px 18px rgba(18,34,40,.1); transform: translateY(-1px); }
    .theme-swatch { position: relative; display: flex; align-items: center; height: 42px; border-radius: 8px; margin-bottom: 8px; padding: 6px; background: var(--swatch); overflow: hidden; }
    .theme-option-icon { position: relative; width: 30px; height: 30px; flex: 0 0 30px; border: 1px solid rgba(255,255,255,.7); border-radius: 8px; background: var(--icon-bg); box-shadow: 0 3px 8px rgba(18,34,40,.16); }
    .theme-option-icon::before { content: ""; position: absolute; inset: 6px 7px; border: 2px solid var(--icon-accent); border-radius: 3px; }
    .theme-option-icon::after { content: ""; position: absolute; left: 11px; top: 12px; width: 10px; height: 2px; border-radius: 2px; background: var(--icon-accent); box-shadow: 0 5px 0 color-mix(in srgb, var(--icon-accent) 70%, transparent); }
    .theme-option strong { display: block; font-size: 12px; }
    .theme-option small { display: block; color: var(--muted); font-size: 11px; margin-top: 3px; }
    .theme-option.selected { position: relative; }
    .theme-option.selected::after { content: "✓"; position: absolute; top: 8px; right: 8px; display: grid; place-items: center; width: 19px; height: 19px; border-radius: 50%; color: var(--theme-secondary); background: var(--theme-primary); font-size: 12px; font-weight: 800; }
    .target-list { display: grid; gap: 7px; margin: 14px 20px 0; }
    .target-row { display: grid; grid-template-columns: 1fr auto auto; align-items: center; gap: 8px; border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; font-size: 12px; }
    .target-row small { color: var(--muted); }
    .target-row button { border: 0; background: transparent; color: var(--muted); cursor: pointer; }
    .target-add { border-top: 1px solid var(--line); margin-top: 16px; padding-top: 16px; }
    .evidence-modal { position: fixed; inset: 0; z-index: 6; display: grid; place-items: center; padding: 18px; background: rgba(16, 29, 34, .46); }
    .evidence-modal[hidden] { display: none; }
    @media (max-width: 1120px) { main { padding: 24px; } .hero { grid-template-columns: 1fr; } .signal-map { border-left: 0; border-top: 1px solid #3a4d52; min-height: 170px; } }
    @media (max-width: 680px) { .modal-backdrop { padding: 12px; } #modal .modal { width: 100%; height: calc(100vh - 24px); max-height: none; border-radius: 14px; } #modal .modal > form, #project-modal .modal > form { padding: 22px 18px 26px; } }
    @media (max-width: 900px) { .app-shell:not(.sidebar-collapsed) { grid-template-columns: 208px minmax(0, 1fr); } .board-grid { grid-template-columns: 1fr; } }
    @media (max-width: 680px) { .app-shell { display: block; } .sidebar { padding: 16px; } .sidebar-toggle, .workspace-switch, .nav-label, .sidebar-foot { display: none; } nav { display: flex; overflow-x: auto; } nav a { white-space: nowrap; } main { padding: 18px 14px 34px; } .topbar { align-items: flex-start; flex-direction: column; margin-bottom: 22px; } .top-actions { width: 100%; justify-content: space-between; } .hero-copy { padding: 22px; } h1 { font-size: 36px; margin-top: 28px; } .thread-grid { grid-template-columns: 1fr; } .form-grid { grid-template-columns: 1fr; } .app-picker { grid-template-columns: 1fr 1fr; } }
    /* Homepage layout: one reading path, one dominant workspace. */
    main { max-width: none; width: 100%; margin: 0; padding: 24px 24px 44px; }
    .topbar { margin-bottom: 20px; }
    .hero-grid { display: block; margin-bottom: 16px; }
    .hero { min-height: 206px; grid-template-columns: minmax(0, 1.25fr) minmax(300px, .75fr); }
    .hero-copy { padding: 24px 28px; }
    h1 { font-size: clamp(28px, 3.6vw, 42px); margin: 22px 0 11px; }
    .hero-copy p { max-width: 560px; }
    .queue { min-height: 0; margin-top: 14px; padding: 15px 18px; }
    .queue-list { grid-template-columns: repeat(3, minmax(0, 1fr)); margin-top: 13px; }
    .board-grid { display: block; }
    .threads-head { padding: 16px 18px 10px; }
    .thread-grid { display: block; padding: 0; }
    .thread { width: 100%; display: grid; grid-template-columns: minmax(240px, 2fr) minmax(120px, .9fr) minmax(150px, 1.1fr) minmax(110px, .8fr) 92px 120px; align-items: center; gap: 15px; min-height: 72px; border: 0; border-bottom: 1px solid var(--line); border-radius: 0; padding: 11px 18px; transform: none; }
    .thread:hover, .thread.selected { transform: none; background: #f7f9f8; border-color: var(--line); }
    .thread-main { min-width: 0; }
    .thread-kind { display: inline-block; margin-bottom: 5px; }
    .thread h3 { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .thread .meta { margin-top: 3px; }
    .thread-top { display: block; }
    .thread-project, .thread-apps { color: var(--muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .thread-stage { margin: 0; }
    .thread-progress { width: 100%; margin: 0; }
    .thread-status { justify-self: end; }
    .queue-item { min-width: 0; }
    @media (max-width: 1100px) { .thread { grid-template-columns: minmax(210px, 1.7fr) minmax(110px, .8fr) minmax(130px, 1fr) 100px 82px 105px; gap: 10px; } }
    @media (max-width: 900px) { main { padding: 20px; } .queue-list { grid-template-columns: 1fr 1fr; } .thread { grid-template-columns: minmax(220px, 1.5fr) minmax(110px, .8fr) minmax(130px, 1fr) 100px 82px; } .thread-progress { grid-column: 1 / -1; max-width: 320px; } }
    @media (max-width: 680px) { main { padding: 16px 12px 30px; } .hero { grid-template-columns: 1fr; } .signal-map { border-left: 0; border-top: 1px solid #3a4d52; } .queue-list { grid-template-columns: 1fr; } .thread { grid-template-columns: 1fr auto; gap: 5px 10px; min-height: 88px; } .thread-main, .thread-project, .thread-apps, .thread-stage { grid-column: 1; } .thread-status { grid-column: 2; grid-row: 1; } .thread-progress { grid-column: 1 / -1; max-width: none; } }
    /* Reading-first board: group work by project and reserve color for state. */
    :root { --quiet: #9aa6a2; --surface-alt: #f4f7f4; --line-soft: #edf1ef; }
    body { background: var(--surface-alt); }
    .sidebar { padding: 21px 14px 18px; }
    .nav-label { color: #91a2a3; letter-spacing: .04em; text-transform: none; }
    .workspace-switch { margin-bottom: 21px; }
    main { padding-top: 22px; }
    .topbar { margin-bottom: 16px; }
    .top-actions { gap: 8px; }
    .theme-trigger { width: auto; min-width: 52px; padding: 7px 10px; font-size: 12px; }
    .hero-grid { margin-bottom: 14px; }
    .hero { min-height: 186px; border-radius: 12px; }
    .hero-copy { padding: 21px 25px; }
    .eyebrow { color: #d4b882; letter-spacing: .05em; text-transform: none; }
    h1 { font-size: clamp(27px, 3.2vw, 38px); margin: 17px 0 10px; }
    .hero-copy p { color: #bbc8c7; max-width: 620px; }
    .hero-footer { gap: 24px; }
    .hero-footer strong { font-size: 16px; }
    .signal-map { padding: 20px 21px 18px; }
    .signal-heading strong { font-size: 26px; }
    .queue { margin-top: 11px; padding: 13px 16px; border-radius: 10px; }
    .queue-list { gap: 7px; margin-top: 12px; }
    .queue-item { border: 1px solid var(--line); border-left: 4px solid #b6c4c5; border-radius: 6px; background: var(--panel); padding: 9px 11px; }
    .queue-item.blocked { border-left-color: var(--red); background: var(--panel); }
    .queue-item.awaiting-review { border-left-color: var(--accent); background: var(--panel); }
    .threads { border-radius: 12px; box-shadow: 0 8px 24px rgba(28, 42, 48, .04); }
    .threads-head { padding: 18px 22px 12px; background: var(--panel); }
    .section-kicker { color: var(--blue); font-size: 10px; letter-spacing: .04em; margin-bottom: 3px; }
    .board-toolbar { display: flex; align-items: end; justify-content: space-between; gap: 12px; margin-top: 14px; }
    .filter-tabs { margin-top: 0; gap: 17px; flex-wrap: wrap; }
    .filter-tabs button { display: inline-flex; align-items: center; gap: 6px; margin-right: 0; padding-bottom: 8px; }
    .filter-tabs button .tab-count { color: var(--muted); font: 10px ui-monospace, SFMono-Regular, Consolas, monospace; }
    .task-count { color: var(--muted); background: var(--surface-alt); border: 1px solid var(--line); border-radius: 5px; padding: 4px 8px; font-size: 11px; white-space: nowrap; }
    .board-summary { display: flex; align-items: center; justify-content: flex-end; gap: 10px; min-width: 0; }
    .status-key { display: inline-flex; align-items: center; gap: 4px; color: var(--muted); font-size: 10px; white-space: nowrap; }
    .status-dot { width: 6px; height: 6px; display: inline-block; border-radius: 50%; background: var(--blue); }
    .status-dot.blocked { background: var(--red); }
    .threads-head::after { display: none; }
    .thread-grid { padding: 0; display: grid; gap: 0; background: var(--panel); }
    .thread-group { border-bottom: 1px solid var(--line); }
    .thread-group:last-child { border-bottom: 0; }
    .thread-group-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding: 15px 22px 9px; background: var(--panel); border-left: 3px solid var(--accent); }
    .thread-group-head strong { font-size: 12px; }
    .thread-group-head span { color: var(--muted); font-size: 10px; }
    .thread-group-list { display: grid; }
    .platform-empty { padding: 8px 22px 10px; color: var(--quiet); font-size: 10px; }
    .thread { grid-template-columns: minmax(240px, 2fr) minmax(140px, 1fr) minmax(120px, .85fr) minmax(100px, .75fr) minmax(80px, .65fr) 120px; gap: 18px; min-height: 70px; border: 0; border-top: 1px solid var(--line-soft); border-radius: 0; padding: 11px 22px; background: var(--panel); transition: background .16s; }
    .thread:hover, .thread.selected { transform: none; border-color: var(--line-soft); background: #f7faf8; }
    .thread-main { min-width: 0; }
    .thread-kind { color: var(--blue); letter-spacing: .02em; text-transform: none; font-size: 10px; }
    .thread h3 { margin: 2px 0 2px; font-size: 13px; letter-spacing: -.01em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .thread .meta { color: var(--muted); font: 10px ui-monospace, SFMono-Regular, Consolas, monospace; }
    .thread-apps, .thread-owner { min-width: 0; color: var(--muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .thread-stage { margin: 0; color: var(--blue); font-size: 11px; white-space: nowrap; }
    .thread-stage::before { width: 6px; height: 6px; }
    .thread-stage { display: grid; gap: 2px; align-content: center; }
    .thread-stage strong { font-size: 11px; font-weight: 700; }
    .thread-stage small { color: var(--muted); font-size: 9px; }
    .thread-status { justify-self: start; display: inline-flex; align-items: center; gap: 5px; border-radius: 5px; padding: 4px 7px; background: transparent; font-size: 10px; }
    .thread-status::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
    .thread-status.blocked, .thread-status.awaiting-review { background: transparent; }
    .thread-status.disabled { color: var(--quiet); background: transparent; border-color: color-mix(in srgb, var(--quiet) 18%, transparent); }
    .thread-status.disabled::before { background: var(--line); }
    .thread-progress { margin: 0; align-self: center; }
    .thread-progress i { height: 4px; border-radius: 1px; }
    .empty { padding: 44px 22px; }
    .btn:hover { transform: none; }
    .btn:active { transform: none; }
    @media (max-width: 1100px) {
      .thread { grid-template-columns: minmax(220px, 1.8fr) minmax(125px, 1fr) minmax(115px, .9fr) minmax(92px, .7fr) 86px 105px; gap: 12px; }
    }
    @media (max-width: 900px) {
      .thread-group-head { padding-left: 18px; padding-right: 18px; }
      .thread { grid-template-columns: minmax(220px, 1.5fr) minmax(120px, 1fr) minmax(110px, .9fr) 88px 104px; padding-left: 18px; padding-right: 18px; gap: 10px; }
      .thread-owner { display: none; }
      .thread-progress { grid-column: 1 / -1; max-width: 320px; }
    }
    @media (max-width: 680px) {
      .board-toolbar { align-items: flex-start; flex-direction: column; gap: 8px; }
      .project-filter { width: 100%; overflow-x: auto; padding-bottom: 2px; }
      .board-summary { justify-content: flex-start; }
      .thread-group-head { padding: 13px 14px 8px; }
      .thread { grid-template-columns: minmax(0, 1fr) auto; min-height: 84px; padding: 11px 14px; gap: 5px 10px; }
      .thread-main, .thread-apps, .thread-stage { grid-column: 1; }
      .thread-stage { margin-top: 2px; }
      .thread-status { grid-column: 2; grid-row: 1; }
      .thread-progress { grid-column: 1 / -1; max-width: none; }
      .queue-list { grid-template-columns: 1fr; }
    }
    /* Project directory: keep the overview calm and make hierarchy explicit. */
    .threads { overflow: visible; }
    .threads-head { border-radius: 12px 12px 0 0; }
    .project-board { display: grid; grid-template-columns: 252px minmax(0, 1fr); min-height: 540px; }
    .project-directory { border-right: 1px solid var(--line); background: #f7f9f7; }
    .directory-head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; padding: 16px 16px 12px; border-bottom: 1px solid var(--line); color: var(--ink); font-size: 12px; font-weight: 700; }
    .directory-head small { color: var(--muted); font-size: 10px; font-weight: 500; }
    .project-directory-list { display: grid; gap: 4px; padding: 9px; }
    .project-filter-item { width: 100%; display: grid; grid-template-columns: 28px minmax(0, 1fr) auto; gap: 2px 9px; align-items: center; text-align: left; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--ink); padding: 10px 10px 9px; }
    .project-filter-item > .project-logo { grid-column: 1; grid-row: 1 / span 2; }
    .project-filter-item[draggable="true"] { cursor: grab; }
    .project-filter-item[draggable="true"]:active { cursor: grabbing; }
    .project-filter-item:hover { background: #eef3f0; }
    .project-filter-item.active { border-color: #b9cfd0; background: var(--panel); box-shadow: 0 3px 10px rgba(28,42,48,.05); }
    .project-filter-item strong { grid-column: 2; min-width: 0; overflow-wrap: anywhere; white-space: normal; font-size: 12px; line-height: 1.4; }
    .project-filter-item small { color: var(--muted); font-size: 10px; grid-column: 2; }
    .project-filter-item .tab-count { color: var(--blue); font: 11px ui-monospace, SFMono-Regular, Consolas, monospace; grid-row: 1 / span 2; grid-column: 3; }
    .project-filter-item .directory-bar { height: 3px; grid-column: 2 / -1; margin-top: 5px; border-radius: 3px; background: #e1e8e5; overflow: hidden; }
    .project-filter-item .directory-bar i { display: block; height: 100%; background: var(--green); border-radius: inherit; }
    .project-filter-item .directory-bar i.warn { background: var(--accent); }
    .project-workspace { min-width: 0; background: var(--panel); }
    .workspace-head { display: grid; grid-template-columns: minmax(210px, 1fr) auto auto; align-items: center; gap: 18px; padding: 14px 22px; border-bottom: 1px solid var(--line); }
    .workspace-head h2 { margin: 0; font-size: 18px; letter-spacing: -.03em; }
    #project-workspace-title { display: flex; align-items: center; gap: 10px; min-width: 0; }
    #project-workspace-title > span { min-width: 0; overflow-wrap: anywhere; }
    #project-workspace-title > .project-logo { width: 36px; height: 36px; flex-basis: 36px; border-radius: 9px; }
    .workspace-head p { margin: 4px 0 0; color: var(--muted); font-size: 11px; }
    .workspace-back { border: 0; border-bottom: 1px solid var(--blue); background: transparent; color: var(--blue); padding: 3px 0; font-size: 11px; white-space: nowrap; }
    .workspace-back:hover { color: var(--accent); }
    .workspace-summary { display: flex; align-items: stretch; gap: 7px; padding: 0; }
    .workspace-summary[hidden] { display: none; }
    .workspace-stat { min-width: 66px; min-height: 48px; display: flex; flex-direction: column; justify-content: center; border: 1px solid var(--line); border-radius: 8px; padding: 6px 9px; background: var(--surface-alt); box-shadow: inset 0 -2px 0 color-mix(in srgb, var(--line) 65%, transparent); }
    .workspace-stat strong { display: block; font: 15px ui-monospace, SFMono-Regular, Consolas, monospace; letter-spacing: -.04em; }
    .workspace-stat span { color: var(--muted); font-size: 9px; white-space: nowrap; }
    .thread-grid { grid-template-columns: minmax(0, 1fr); }
    .thread-group { border-bottom: 0; }
    .thread-group-head { display: none; }
    .thread-group { padding: 0 14px 16px; }
    .thread { grid-template-columns: minmax(240px, 2fr) minmax(130px, 1fr) minmax(120px, .85fr) minmax(100px, .75fr) minmax(80px, .65fr) 120px; }
    .thread-group-list { padding-left: 17px; border-left: 1px solid var(--line-soft); margin-left: 24px; }
    .thread .thread-kind { color: var(--quiet); }
    @media (max-width: 960px) {
      .project-board { grid-template-columns: 214px minmax(0,1fr); }
      .workspace-head { grid-template-columns: 1fr; align-items: start; gap: 10px; }
      .workspace-summary { width: 100%; }
      .workspace-stat { flex: 1; }
      .thread { grid-template-columns: minmax(200px,1.7fr) minmax(110px,1fr) minmax(110px,.9fr) 86px 105px; }
      .thread .thread-owner { display: none; }
    }
    @media (max-width: 680px) {
      .project-board { display: block; }
      .project-directory { border-right: 0; border-bottom: 1px solid var(--line); }
      .directory-head { padding: 12px 14px 9px; }
      .project-directory-list { display: flex; overflow-x: auto; padding: 8px 12px 10px; }
      .project-filter-item { min-width: 156px; }
      .workspace-head { padding: 15px 14px 13px; }
      .workspace-head { padding: 13px 14px; }
      .workspace-summary { gap: 6px; }
      .workspace-stat { min-width: 0; min-height: 44px; padding: 5px 8px; }
      .thread-group { padding: 0 10px 14px; }
      .thread-group-list { padding-left: 0; margin-left: 14px; }
      .thread { grid-template-columns: minmax(0,1fr) auto; min-height: 84px; padding: 11px 14px 11px 10px; }
      .thread-main, .thread-apps, .thread-stage { grid-column: 1; }
      .thread-owner { display: none; }
      .thread-status { grid-column: 2; grid-row: 1; }
      .thread-progress { grid-column: 1 / -1; max-width: none; }
    }
    @media (max-width: 680px) {
    }
    @keyframes board-reveal { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: translateY(0); } }
    @keyframes task-reveal { from { opacity: 0; transform: translateX(-5px); } to { opacity: 1; transform: translateX(0); } }
    .workspace-summary, .thread-group { animation: board-reveal .22s ease-out both; }
    /* Task cards use a quiet shell and reserve colour for the state and platform progress. */
    .task-card-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(344px, 1fr)); align-items: start; gap: 20px; padding: 20px 18px 28px; background: var(--surface-alt); }
    .task-card { --card-accent: var(--theme-primary); position: relative; display: flex; min-width: 0; flex-direction: column; overflow: hidden; border: 1px solid var(--line); border-radius: 14px; background: var(--panel); box-shadow: 0 7px 18px rgba(28, 42, 48, .06); cursor: grab; transition: transform .16s ease, border-color .16s ease, box-shadow .16s ease, opacity .16s ease; }
    .task-card::before { content: ""; position: absolute; inset: 0 auto 0 0; width: 3px; background: var(--card-accent); }
    .task-card.completed { --card-accent: var(--green); }
    .task-card.blocked { --card-accent: var(--red); }
    .task-card.awaiting-review { --card-accent: var(--accent); }
    .task-card:hover { transform: translateY(-2px); border-color: color-mix(in srgb, var(--card-accent) 45%, var(--line)); box-shadow: 0 12px 24px rgba(28, 42, 48, .1); }
    .task-card.dragging { opacity: .48; transform: scale(.985); }
    .task-card.drop-target { border-color: var(--theme-primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--theme-primary) 18%, transparent), 0 12px 24px rgba(28, 42, 48, .1); }
    .task-card.selected { border-color: var(--theme-primary); }
    .task-card-glow { display: none; }
    .task-card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 16px 18px 0 20px; }
    .task-card-kind { display: flex; align-items: center; justify-content: flex-start; gap: 9px; min-width: 0; text-align: left; }
    .drag-grip { display: block; width: 20px; height: 20px; flex: 0 0 20px; border: 1px solid var(--line); border-radius: 6px; opacity: .78; cursor: grab; background: radial-gradient(circle, var(--muted) 1.2px, transparent 1.4px); background-position: 4px 4px; background-size: 5px 5px; }
    .task-card .thread-kind { display: inline-flex; align-items: center; min-height: 20px; margin: 0; color: var(--blue); font-size: 11px; font-weight: 650; line-height: 1; letter-spacing: .04em; }
    .task-card .thread-status { flex: 0 0 auto; border: 1px solid color-mix(in srgb, currentColor 18%, transparent); border-radius: 6px; padding: 4px 8px; font-size: 10px; line-height: 1.2; }
    .task-card-open { position: relative; display: block; width: 100%; border: 0; background: transparent; color: var(--ink); padding: 13px 18px 14px 20px; text-align: left; }
    .task-card-open:hover { color: var(--theme-secondary); }
    .task-card-open h3 { display: -webkit-box; min-height: 46px; margin: 0; overflow: hidden; font-size: 18px; line-height: 1.28; letter-spacing: -.025em; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
    .task-card-version { display: inline-flex; align-items: center; width: max-content; min-width: 40px; min-height: 24px; box-sizing: border-box; margin-top: 9px; overflow: hidden; border: 1px solid color-mix(in srgb, var(--muted) 45%, #fff); border-radius: 6px; background: color-mix(in srgb, var(--muted) 10%, var(--panel)); color: var(--muted); padding: 4px 8px; box-shadow: 0 3px 8px color-mix(in srgb, var(--muted) 14%, transparent); font: 800 11px/1 ui-monospace, SFMono-Regular, Consolas, monospace; letter-spacing: .08em; white-space: nowrap; }
    .task-card-version::before { content: ""; width: 5px; height: 5px; margin-right: 5px; flex: 0 0 5px; border-radius: 50%; background: currentColor; box-shadow: 0 0 0 2px color-mix(in srgb, currentColor 24%, transparent); }
    .task-card-version.priority-P0 { border-color: color-mix(in srgb, var(--red) 72%, #fff); background: var(--red); color: #fff; box-shadow: 0 3px 8px color-mix(in srgb, var(--red) 24%, transparent); }
    .task-card-facts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin: 0 18px 0 20px; padding: 12px 0 13px; border-top: 1px solid var(--line-soft); border-bottom: 1px solid var(--line-soft); }
    .task-card-facts span { display: grid; min-width: 0; gap: 3px; }
    .task-card-facts small { color: var(--muted); font-size: 10px; line-height: 1.2; }
    .task-card-facts strong { overflow: hidden; color: var(--ink); font-size: 12px; line-height: 1.25; text-overflow: ellipsis; white-space: nowrap; }
    .task-platforms { padding: 14px 18px 12px 20px; }
    .task-platforms.empty { padding-bottom: 16px; }
    .task-platforms-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; color: var(--ink); font-size: 11px; font-weight: 650; }
    .task-platforms-head small { color: var(--quiet); font-size: 10px; font-weight: 400; }
    .task-platform-chips { display: grid; grid-template-columns: repeat(auto-fit, minmax(142px, 1fr)); gap: 8px; }
    .task-platform-chip { position: relative; display: grid; grid-template-columns: 26px minmax(0, 1fr); grid-template-rows: 26px 11px; min-width: 0; column-gap: 8px; border: 1px solid var(--line); border-radius: 10px; background: var(--panel); color: var(--ink); padding: 9px 10px; text-align: left; transition: border-color .16s ease, background-color .16s ease, opacity .16s ease; }
    .task-platform-chip:hover { border-color: color-mix(in srgb, var(--theme-primary) 55%, var(--line)); background: color-mix(in srgb, var(--theme-primary) 5%, var(--panel)); }
    .task-platform-chip:focus-visible { position: relative; z-index: 1; }
    .task-platform-chip.is-loading { opacity: .6; pointer-events: none; }
    .platform-chip-mark { display: grid; grid-row: 1; place-items: center; width: 26px; height: 26px; border-radius: 7px; background: var(--panel); }
    .platform-chip-mark .platform-icon { width: 22px; height: 22px; }
    .platform-chip-copy { display: flex; align-items: center; align-self: center; width: 100%; height: 23px; min-width: 0; gap: 6px; }
    .platform-chip-copy strong { min-width: 0; flex: 1 1 auto; overflow: hidden; font-size: 11px; line-height: 1.2; text-overflow: ellipsis; white-space: nowrap; }
    .platform-chip-copy small { min-width: 0; flex: 0 1 auto; overflow: hidden; color: var(--muted); font-size: 10px; line-height: 1.2; text-overflow: ellipsis; white-space: nowrap; }
    .platform-chip-bar { grid-column: 1 / -1; grid-row: 2; height: 3px; margin-top: 8px; overflow: hidden; border-radius: 3px; background: var(--line-soft); }
    .platform-chip-bar i { display: block; width: var(--platform-progress, 0%); height: 100%; background: var(--card-accent); }
    .task-platform-empty { display: flex; align-items: center; min-height: 34px; gap: 8px; color: var(--quiet); font-size: 11px; }
    .task-platform-empty::before { content: ""; width: 7px; height: 7px; flex: 0 0 7px; border: 1px solid var(--line); border-radius: 50%; }
    .task-card-foot { display: flex; align-items: center; gap: 11px; margin-top: 2px; padding: 12px 18px 15px 20px; border-top: 1px solid var(--line-soft); color: var(--muted); font-size: 10px; }
    .task-card-foot > span { max-width: 92px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .task-card-progress { display: flex; flex: 1 1 auto; flex-wrap: nowrap; min-width: 0; gap: 4px; }
    .task-card-progress i { flex: 1 1 0; min-width: 0; height: 4px; border-radius: 4px; background: var(--line); }
    .task-card-progress i.passed { background: var(--green); }
    .task-card-progress i.active { background: var(--card-accent); }
    .task-card-progress i.blocked { background: var(--red); }
    .task-card-progress i.disabled { background: var(--line); opacity: .55; }
    @media (max-width: 680px) {
      .task-card-grid { grid-template-columns: 1fr; gap: 14px; padding: 14px 12px 22px; }
      .task-card-head { padding-left: 16px; padding-right: 16px; }
      .task-card-open, .task-platforms, .task-card-foot { padding-left: 16px; padding-right: 16px; }
      .task-card-facts { margin-left: 16px; margin-right: 16px; }
    }
    /* Readability and theme identity refinements. */
    body { font-size: 15px; }
    .nav-label, .section-kicker, .directory-head small, .project-filter-item small { font-size: 11px; }
    .nav-label { letter-spacing: .08em; }
    nav a { font-size: 14px; }
    .section-head h2, .workspace-head h2 { font-size: 18px; }
    .queue-item strong { font-size: 13px; }
    .queue-item span, .workspace-head p { font-size: 12px; }
    .thread h3 { font-size: 15px; }
    .thread .meta, .thread-apps, .thread-owner { font-size: 12px; }
    .thread-stage strong { font-size: 12px; }
    .thread-stage small { font-size: 11px; }
    .theme-panel .theme-grid { gap: 9px; }
    .theme-trigger { min-width: 132px; border-color: color-mix(in srgb, var(--theme-primary) 48%, var(--line)); background: color-mix(in srgb, var(--theme-primary) 10%, var(--panel)); color: var(--theme-secondary); }
    .theme-trigger:hover { border-color: var(--theme-primary); background: color-mix(in srgb, var(--theme-primary) 17%, var(--panel)); }
    /* Give the platform board a clear reading rhythm: header, platform, then tasks. */
    .thread-group { padding-top: 14px; }
    @media (max-width: 680px) {
      .thread-group { padding-top: 10px; }
    }
    /* Match the persisted sidebar state before the first paint so navigation does not flash collapsed. */
    html.sidebar-restore-expanded .app-shell { grid-template-columns: 252px minmax(0, 1fr); }
    html.sidebar-restore-expanded .app-shell.sidebar-collapsed .sidebar { padding-left: 14px; padding-right: 14px; }
    html.sidebar-restore-expanded .app-shell.sidebar-collapsed .brand { justify-content: flex-start; padding-left: 9px; padding-right: 9px; }
    html.sidebar-restore-expanded .app-shell.sidebar-collapsed .brand > div,
    html.sidebar-restore-expanded .app-shell.sidebar-collapsed .workspace-switch,
    html.sidebar-restore-expanded .app-shell.sidebar-collapsed .nav-label,
    html.sidebar-restore-expanded .app-shell.sidebar-collapsed nav a { opacity: 1; pointer-events: auto; }
    html.sidebar-restore-expanded .app-shell.sidebar-collapsed nav a { justify-content: flex-start; padding-left: 12px; padding-right: 12px; font-size: 14px; }
    html.sidebar-restore-expanded .app-shell.sidebar-collapsed .sidebar-foot { padding-left: 9px; padding-right: 9px; }
    html.sidebar-restore-expanded .app-shell.sidebar-collapsed .live-line { justify-content: flex-start; font-size: 11px; }
    @media (max-width: 900px) and (min-width: 681px) {
      html.sidebar-restore-expanded .app-shell { grid-template-columns: 208px minmax(0, 1fr); }
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; scroll-behavior: auto !important; transition-duration: .01ms !important; }
    }
    /* Unslop visual system: graphite workbench, paper surfaces, restrained state colour. */
    :root { --paper:#eef2f0; --surface-alt:#f3f6f3; --panel:#fffefa; --line:#d7e1df; --line-soft:#e9efed; --ink:#17272b; --muted:#617176; --quiet:#879491; --radius:16px; }
    body { background:var(--paper); color:var(--ink); font-size:15px; }
    .app-shell { background:var(--paper); }
    .sidebar { background:linear-gradient(180deg, #15272c 0%, #1c3035 100%); box-shadow:8px 0 28px rgba(21,39,44,.08); }
    .brand { padding-bottom:25px; }
    .workspace-switch { border-color:#3d565c; background:rgba(255,255,255,.045); }
    nav a { min-height:42px; border-radius:10px; }
    nav a:hover, nav a.active { background:color-mix(in srgb, var(--theme-primary) 22%, #253d43); }
    main { padding:30px clamp(22px,3.6vw,52px) 56px; }
    .topbar { margin-bottom:22px; }
    .hero { border-radius:18px; box-shadow:0 16px 35px rgba(30,48,52,.12); }
    .queue, .threads, .stream { border-color:var(--line); border-radius:16px; box-shadow:0 10px 26px rgba(30,48,52,.055); }
    .queue { background:var(--panel); }
    .threads-head { background:color-mix(in srgb, var(--panel) 92%, var(--mist)); }
    .project-board { min-height:560px; }
    .project-directory { background:color-mix(in srgb, var(--surface-alt) 84%, var(--panel)); }
    .project-filter-item { border-radius:10px; padding:12px 11px 11px; }
    .project-filter-item:hover { background:color-mix(in srgb, var(--theme-primary) 7%, var(--panel)); }
    .project-filter-item.active { border-color:color-mix(in srgb, var(--theme-primary) 45%, var(--line)); box-shadow:inset 3px 0 0 var(--theme-primary), 0 5px 14px rgba(30,48,52,.06); }
    .workspace-head { padding:17px 24px; }
    .workspace-summary { gap:8px; }
    .workspace-stat { min-width:74px; border-radius:10px; background:var(--panel); box-shadow:none; }
    .task-card-grid { gap:18px; padding:22px 20px 32px; background:var(--surface-alt); }
    .task-card { border-radius:16px; box-shadow:0 8px 22px rgba(30,48,52,.07); }
    .task-card:hover { box-shadow:0 14px 28px rgba(30,48,52,.11); }
    .task-card::before { width:4px; }
    .task-card-head { padding:18px 20px 0 22px; }
    .task-card-open { padding:14px 20px 16px 22px; }
    .task-card-open h3 { font-size:19px; letter-spacing:-.03em; }
    .task-card-facts { margin-left:22px; margin-right:20px; padding:14px 0 15px; }
    .task-platforms { padding:16px 20px 14px 22px; }
    .task-platform-chip { border-radius:11px; background:color-mix(in srgb, var(--surface-alt) 52%, var(--panel)); }
    .task-card-foot { padding:14px 20px 17px 22px; }
    .drag-grip { border-color:var(--line); background-color:var(--surface-alt); }
    .btn { min-height:40px; border-radius:10px; border-color:var(--line); background:var(--panel); box-shadow:0 1px 0 rgba(255,255,255,.7) inset; }
    .btn.primary { background:var(--theme-secondary); border-color:var(--theme-secondary); box-shadow:0 5px 12px color-mix(in srgb, var(--theme-secondary) 18%, transparent); }
    .btn:hover { border-color:color-mix(in srgb, var(--theme-primary) 55%, var(--line)); background:color-mix(in srgb, var(--theme-primary) 7%, var(--panel)); }
    .btn.primary:hover { background:color-mix(in srgb, var(--theme-secondary) 86%, #fff); }
    .modal-backdrop, .evidence-modal { background:rgba(16,29,34,.54); backdrop-filter:blur(5px); }
    .modal { border-color:var(--line); border-radius:20px; box-shadow:0 28px 90px rgba(16,29,34,.26); }
    .modal-head { padding:22px 28px; background:color-mix(in srgb, var(--panel) 92%, var(--mist)); }
    #modal .modal > form, #project-modal .modal > form { padding:28px 32px 34px; gap:18px; }
    label { color:var(--muted); font-size:12px; font-weight:560; }
    input { min-height:44px; border-radius:10px; border-color:var(--line); background:var(--panel); padding:0 12px; }
    input:hover { border-color:#b8c9c7; }
    input:focus { border-color:var(--theme-primary); box-shadow:0 0 0 4px color-mix(in srgb, var(--theme-primary) 13%, transparent); }
    .custom-select { position:relative; min-width:0; z-index:1; }
    .custom-select.open { z-index:30; }
    .custom-select-trigger { position:relative; display:flex; align-items:center; justify-content:space-between; gap:12px; width:100%; min-height:44px; border:1px solid var(--line); border-radius:10px; background:var(--panel); color:var(--ink); padding:0 38px 0 12px; text-align:left; cursor:pointer; transition:border-color .16s ease, box-shadow .16s ease, background .16s ease; }
    .custom-select-trigger::after { content:""; position:absolute; right:15px; top:50%; width:7px; height:7px; border-right:1.5px solid currentColor; border-bottom:1.5px solid currentColor; transform:translateY(-65%) rotate(45deg); transition:transform .16s ease, color .16s ease; color:var(--muted); }
    .custom-select.open .custom-select-trigger, .custom-select-trigger:focus-visible { border-color:var(--theme-primary); box-shadow:0 0 0 4px color-mix(in srgb, var(--theme-primary) 12%, transparent); }
    .custom-select.open .custom-select-trigger::after { transform:translateY(-25%) rotate(225deg); color:var(--theme-primary); }
    .custom-select-trigger.is-disabled, .custom-select-trigger:disabled { color:var(--quiet); background:color-mix(in srgb, var(--quiet) 9%, var(--panel)); border-color:color-mix(in srgb, var(--quiet) 30%, var(--line)); cursor:not-allowed; opacity:.72; }
    .custom-select-menu { position:absolute; top:calc(100% + 7px); left:0; right:0; z-index:50; display:grid; max-height:236px; overflow-x:hidden; overflow-y:auto; overscroll-behavior:contain; scrollbar-gutter:stable; visibility:hidden; opacity:0; transform:translateY(-5px); pointer-events:none; border:1px solid var(--line); border-radius:12px; background:var(--panel); box-shadow:0 18px 38px rgba(19,39,43,.18); padding:6px; transition:opacity .14s ease, transform .14s ease, visibility .14s ease; }
    .custom-select.open .custom-select-menu { visibility:visible; opacity:1; transform:none; pointer-events:auto; }
    .custom-select-menu::-webkit-scrollbar { width:9px; }
    .custom-select-menu::-webkit-scrollbar-thumb { border:3px solid transparent; border-radius:9px; background:color-mix(in srgb, var(--muted) 38%, transparent); background-clip:padding-box; }
    .custom-select-option { display:flex; align-items:center; justify-content:space-between; width:100%; min-height:38px; border:0; border-radius:8px; background:transparent; color:var(--ink); padding:8px 10px; text-align:left; cursor:pointer; }
    .custom-select-option::after { content:""; width:15px; height:15px; border-radius:50%; opacity:0; background:var(--theme-primary); box-shadow:inset 0 0 0 4px var(--panel); }
    .custom-select-option:hover, .custom-select-option:focus-visible { outline:0; background:color-mix(in srgb, var(--theme-primary) 9%, var(--panel)); color:var(--theme-secondary); }
    .custom-select-option.selected { background:color-mix(in srgb, var(--theme-primary) 12%, var(--panel)); color:var(--theme-secondary); font-weight:700; }
    .custom-select-option.selected::after { opacity:1; }
    .custom-select-option.is-disabled, .custom-select-option:disabled { color:var(--quiet); cursor:default; opacity:.52; }
    .custom-select-option.is-disabled:hover, .custom-select-option.is-disabled:focus-visible, .custom-select-option:disabled:hover, .custom-select-option:disabled:focus-visible { background:transparent; color:var(--quiet); }
    .form-foot { padding-top:8px; }
    .file-field input[type=file] { min-height:48px; border-radius:11px; }
    .notice { border-radius:16px; box-shadow:0 22px 60px rgba(16,29,34,.22); }
    .theme-panel { border-radius:18px; box-shadow:0 24px 70px rgba(16,29,34,.22); }
    .theme-option { border-radius:12px; }
    .theme-option:hover, .theme-option.selected { transform:none; box-shadow:0 8px 20px rgba(20,42,45,.1); }
    @media (max-width:680px) { main { padding:18px 14px 34px; } #modal .modal > form, #project-modal .modal > form { padding:22px 18px 28px; } .task-card-grid { padding:16px 14px 24px; } }
    @media (max-width:680px) { .top-actions { flex-wrap:wrap; } .top-actions .today { flex:0 0 100%; } .top-actions > .btn { white-space:nowrap; } }
${SETTINGS_WORKBENCH_STYLES}
  ${PLATFORM_ICON_STYLES}
  ${PROJECT_LOGO_STYLES}
  ${TASK_DETAIL_STYLES}
  ${TASK_PERSONNEL_STYLES}
</style>
  <script${nonceAttribute}>
    (() => {
      try {
        const navigationType = performance.getEntriesByType('navigation')[0]?.type;
        if (navigationType !== 'reload' && sessionStorage.getItem('relayhub.sidebar.restore') === 'expanded') {
          document.documentElement.classList.add('sidebar-restore-expanded');
        }
      } catch {}
    })();
  </script>
</head>
<body>
  <div class="ambient-field" aria-hidden="true"></div>
  <div class="app-shell sidebar-collapsed" id="app-shell">
    <aside class="sidebar">
      <button class="sidebar-toggle" id="sidebar-toggle" type="button" aria-label="展开侧边栏" title="展开侧边栏"></button>
      <div class="brand"><img class="brand-icon" src="${SECURITY_ICON_DATA}" alt="安全图标"><div><strong>RELAYHUB</strong><small>TEST MANAGEMENT</small><img class="company-logo" src="${NEEWER_LOGO_DATA}" alt="NEEWER"></div></div>
      <div class="workspace-switch"><span class="kicker">Workspace</span><strong>Quality lab</strong><span>Neewer 项目测试组</span></div>
      <div class="nav-label">工作区</div>
      <nav aria-label="主导航">
        <a class="active" data-anchor="overview" href="/management"><span class="nav-icon"></span>任务总览</a>
        <a data-anchor="execution" href="/management#execution"><span class="nav-icon round"></span>测试执行</a>
        <a data-anchor="evidence" href="/management#evidence"><span class="nav-icon"></span>证据日志</a>
        <a href="/weekly-reports"><span class="nav-icon round"></span>智能周报</a>
      </nav>
      <div class="sidebar-foot"><a class="sidebar-settings" data-anchor="settings" href="/management#settings" aria-label="设置" title="设置"><span class="sidebar-settings-gear" aria-hidden="true">⚙</span></a><div class="live-line"><span class="live-dot"></span>测试数据流在线</div></div>
    </aside>
    <main>
      <header class="topbar"><div class="crumb">Quality lab <span>/</span> <strong id="topbar-view-title">任务总览</strong></div><div class="top-actions"><span class="today" title="北京时间（UTC+8）">BEIJING · <time id="today" datetime="${today}">${today}</time></span><button class="btn theme-trigger" id="theme-trigger" aria-label="切换主题" title="切换主题"><span class="theme-trigger-mark" aria-hidden="true"></span><span id="theme-current-label">主题</span></button><button class="btn" id="refresh">刷新</button><button class="btn primary" id="new-candidate">新建任务</button></div></header>
      <section class="hero-grid" id="evidence">
        <article class="hero">
          <div class="hero-copy"><div><div class="eyebrow">测试工作台 / 证据总览</div><h1>每个版本<br><em>都要有证据</em></h1><p>按项目归组查看任务，进入详情后再处理阶段、适配端和执行记录。</p></div><div class="hero-footer"><div><strong id="hero-active">0</strong>进行中</div><div><strong id="hero-evidence">0</strong>份证据</div><div><strong id="hero-blocked">0</strong>项阻塞</div></div></div>
          <div class="signal-map"><div class="signal-heading"><span>整体测试覆盖</span><strong id="coverage-value">—</strong></div><div class="signal-track"><div class="track-line" id="coverage-line"></div><div class="track-labels" id="track-labels"></div></div><div class="stage-ladder" id="stage-ladder"></div></div>
        </article>
        <aside class="queue"><div class="section-head"><div><h2>注意队列</h2><p>需要负责人处理的任务</p></div><a href="/management#execution">查看全部</a></div><div class="queue-list" id="queue-list"><div class="queue-empty">暂无待处理任务</div></div></aside>
      </section>
      <section class="board-grid" id="execution">
        <div class="threads">
          <div class="threads-head">
            <div class="section-head"><div><div class="section-kicker">执行工作区</div><h2>按项目集查看</h2><p>先选项目集，再从任务卡片进入详情；平台进度直接在任务内推进。</p></div><a href="/management#evidence">证据索引</a></div>
            <div class="board-summary"><span class="task-count" id="task-count">0 项任务</span><span class="status-key"><i class="status-dot active"></i>进行中</span><span class="status-key"><i class="status-dot blocked"></i>待处理</span></div>
          </div>
          <div class="project-board">
            <aside class="project-directory" id="projects" aria-label="项目集目录"><div class="directory-head"><span>项目集目录</span><small>按业务线归档</small></div><div class="project-directory-list" id="project-filter"></div></aside>
            <section class="project-workspace"><div class="workspace-head"><div><div class="section-kicker">当前项目集</div><h2 id="project-workspace-title">选择项目集</h2><p id="project-workspace-meta">从左侧项目集目录开始查看任务。</p></div><div class="workspace-summary" id="workspace-summary" hidden aria-label="项目集统计"></div></div><div class="thread-grid" id="thread-grid"><div class="empty"><strong>还没有任务</strong>先创建项目集，再建立测试任务。</div></div></section>
          </div>
        </div>
      </section>
      ${settingsWorkbench.markup}
    </main>
  </div>
  ${TASK_DETAIL_MARKUP}
  <div class="modal-backdrop" id="modal" hidden><div class="modal modal-scroll" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><div><h2 id="modal-title">新建任务</h2><p class="modal-subtitle">先补齐提测信息；创建后请在任务详情上传提测内容，再推进到待测试。</p></div><button class="close" id="close-modal" aria-label="关闭">×</button></div><form id="candidate-form"><div class="form-grid"><label>项目<div class="custom-select" id="project-id-select"><input type="hidden" id="project-id" value=""><button type="button" class="custom-select-trigger" aria-haspopup="listbox" aria-expanded="false">选择项目</button><div class="custom-select-menu" role="listbox"></div></div></label><label>任务类型<div class="custom-select" id="candidate-task-type-select"><input type="hidden" id="candidate-task-type" value="需求测试"><button type="button" class="custom-select-trigger" aria-haspopup="listbox" aria-expanded="false">需求测试</button><div class="custom-select-menu" role="listbox"></div></div></label></div><label>任务标题<input id="candidate-title" placeholder="例如：CT90C-2 多客户端适配" required></label><div class="form-grid">${renderTaskPersonnelField("candidate-owner")}${renderTaskPersonnelField("candidate-supports")}</div><div class="form-grid">${renderTaskPersonnelField("candidate-developers")}<label>优先级<div class="custom-select" id="candidate-priority-select"><input type="hidden" id="candidate-priority" value="P1"><button type="button" class="custom-select-trigger" aria-haspopup="listbox" aria-expanded="false">P1 · 高</button><div class="custom-select-menu" role="listbox"></div></div></label></div><div class="form-grid date-grid"><label>预计提测日期<input id="candidate-planned-submit" type="date"></label><label>预计完成日期<input id="candidate-planned-completion" type="date"></label><label>实际完成日期<input id="candidate-actual-completion" type="date"></label></div><fieldset><legend>适配端</legend><div class="app-picker" id="candidate-apps"></div></fieldset><div class="form-foot"><button class="btn" type="button" id="cancel-modal">取消</button><button class="btn primary" type="submit">创建任务</button></div></form></div></div>
  <div class="notice" id="notice" role="status" aria-live="polite" hidden><span class="notice-icon" aria-hidden="true"></span><div class="notice-copy"><strong class="notice-title">操作完成</strong><span class="notice-message"></span></div><button class="notice-close" type="button" aria-label="关闭提示">×</button></div>
  <div class="confirm-backdrop" id="confirm" hidden><div class="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-message"><div class="confirm-icon" aria-hidden="true">!</div><div class="confirm-copy"><span class="confirm-kicker">请确认操作</span><h2 id="confirm-title">确认继续？</h2><p id="confirm-message"></p></div><div class="confirm-actions"><button class="btn" type="button" id="confirm-cancel">取消</button><button class="btn danger" type="button" id="confirm-accept">确认</button></div></div></div>
  <div class="theme-panel" id="theme-panel" hidden><div class="theme-panel-head"><span class="theme-mark" id="theme-mark" aria-hidden="true"></span><div><span class="theme-kicker">当前工作台主题</span><h2 id="theme-current-name">深海测站</h2></div></div><p>主题会同步改变导航、强调色、标题和面板层次。</p><div class="theme-grid" id="theme-grid"></div></div>
  <script${nonceAttribute}>
    (() => {
      const beijingDateFormatter = new Intl.DateTimeFormat('sv-SE', ${JSON.stringify(BEIJING_DATE_OPTIONS)});
      const updateToday = () => {
        const date = beijingDateFormatter.format(new Date());
        const node = document.querySelector('#today');
        node.textContent = date;
        node.dateTime = date;
      };
      updateToday();
      window.setInterval(updateToday, 60000);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) updateToday(); });
      ${sharedScript}
      const initial = ${initialJson}; let board = initial; let selectedId = ''; let projectFilter = '';
      const platformOrder = uiConfig.platformOrder;
      const projectDisplayName = name => projectGroup(name);
      const stageFor = value => (board?.stages || []).find(stage => stage.id === value);
      const progressLabel = value => { const stage = stageFor(value); return stage ? stage.label : value || '未设置'; };
      const progressStatusLabel = value => ({'in-progress':'进行中',blocked:'待修复',completed:'已完成'}[value] || '进行中');
      const progressSelectable = value => stageFor(value)?.selectable !== false;
      const progressClass = (value, status) => !progressSelectable(value) ? 'disabled' : status === 'blocked' ? 'blocked' : value === 'launched' || status === 'completed' ? 'completed' : 'on-track';
      const taskLabel = () => '项目任务';
      const appShell = document.querySelector('#app-shell'); const sidebarToggle = document.querySelector('#sidebar-toggle'); const sidebarRestoreKey = 'relayhub.sidebar.restore'; let restoreExpanded = false; try { const navigationType = performance.getEntriesByType('navigation')[0]?.type; if (navigationType === 'reload') sessionStorage.removeItem(sidebarRestoreKey); restoreExpanded = navigationType !== 'reload' && sessionStorage.getItem(sidebarRestoreKey) === 'expanded'; sessionStorage.removeItem(sidebarRestoreKey); } catch {}
      const setSidebarCollapsed = collapsed => { appShell.classList.toggle('sidebar-collapsed', collapsed); sidebarToggle.setAttribute('aria-label', collapsed ? '展开侧边栏' : '折叠侧边栏'); sidebarToggle.title = collapsed ? '展开侧边栏' : '折叠侧边栏'; };
      sidebarToggle.addEventListener('click', () => setSidebarCollapsed(!appShell.classList.contains('sidebar-collapsed'))); if (restoreExpanded) setSidebarCollapsed(false); document.documentElement.classList.remove('sidebar-restore-expanded'); document.querySelectorAll('a[href^="/management"]').forEach(link => link.addEventListener('click', () => { try { sessionStorage.setItem(sidebarRestoreKey, appShell.classList.contains('sidebar-collapsed') ? 'collapsed' : 'expanded'); } catch {} }));
      const navLinks = [...document.querySelectorAll('nav a[data-anchor], .sidebar-settings[data-anchor]')]; const settingsWorkspace = document.querySelector('#settings-workspace'); const setActiveNav = hash => { const anchor = hash.replace(/^#/, '') || 'overview'; navLinks.forEach(link => link.classList.toggle('active', link.dataset.anchor === anchor)); }; const setWorkspace = hash => { const anchor = hash.replace(/^#/, '') || 'overview'; const settingsOpen = anchor === 'settings'; settingsWorkspace.hidden = !settingsOpen; appShell.classList.toggle('settings-open', settingsOpen); document.querySelector('#topbar-view-title').textContent = settingsOpen ? '设置' : '任务总览'; }; const syncWorkspace = hash => { setActiveNav(hash); setWorkspace(hash); }; navLinks.forEach(link => link.addEventListener('click', () => syncWorkspace(link.hash))); syncWorkspace(window.location.hash); window.addEventListener('hashchange', () => syncWorkspace(window.location.hash));
      const customSelectRoots = new Set();
      const closeCustomSelects = except => customSelectRoots.forEach(root => { if (root !== except) { root.classList.remove('open'); root.querySelector('.custom-select-trigger')?.setAttribute('aria-expanded', 'false'); } });
      document.addEventListener('click', event => { if (!event.target?.closest?.('.custom-select')) closeCustomSelects(); });
      const setupCustomSelect = (rootOrSelector, inputOrSelector, options, value, onChange, iconForValue) => {
        const root = typeof rootOrSelector === 'string' ? document.querySelector(rootOrSelector) : rootOrSelector;
        const input = typeof inputOrSelector === 'string' ? document.querySelector(inputOrSelector) : inputOrSelector;
        if (!root || !input) return null;
        const trigger = root.querySelector('.custom-select-trigger');
        const menu = root.querySelector('.custom-select-menu');
        if (!trigger || !menu) return null;
        let state = root.__relayhubSelectState;
        if (!state) {
          state = { options: [], onChange: null, set: () => {}, update: () => {}, setDisabled: () => {} };
          root.__relayhubSelectState = state;
          customSelectRoots.add(root);
          const open = () => { if (state.disabled) return; closeCustomSelects(root); root.classList.add('open'); trigger.setAttribute('aria-expanded', 'true'); };
          trigger.addEventListener('click', event => { event.stopPropagation(); if (state.disabled) return; root.classList.contains('open') ? (root.classList.remove('open'), trigger.setAttribute('aria-expanded', 'false')) : open(); });
          trigger.addEventListener('keydown', event => { const keys = ['ArrowDown','ArrowUp','Home','End','Enter',' ']; if (state.disabled || (!keys.includes(event.key) && event.key !== 'Escape')) return; event.preventDefault(); if (event.key === 'Escape') { root.classList.remove('open'); trigger.setAttribute('aria-expanded', 'false'); return; } if (event.key === 'Enter' || event.key === ' ') { root.classList.contains('open') ? (root.querySelector('.custom-select-option.selected:not(:disabled):not([data-readonly])') || root.querySelector('.custom-select-option:not(:disabled):not([data-readonly])'))?.focus() : open(); return; } open(); const optionsNodes = [...menu.querySelectorAll('.custom-select-option:not(:disabled):not([data-readonly])')]; if (!optionsNodes.length) return; const selectedIndex = optionsNodes.findIndex(option => option.classList.contains('selected')); const current = selectedIndex >= 0 ? selectedIndex : event.key === 'ArrowUp' ? optionsNodes.length : -1; const next = event.key === 'ArrowDown' ? Math.min(optionsNodes.length - 1, current + 1) : event.key === 'ArrowUp' ? Math.max(0, current - 1) : event.key === 'Home' ? 0 : optionsNodes.length - 1; optionsNodes[next]?.focus(); });
          menu.addEventListener('click', event => { const option = event.target?.closest?.('.custom-select-option'); if (!option || option.disabled || option.dataset.readonly !== undefined) return; state.set(option.dataset.value || '', true); });
          menu.addEventListener('keydown', event => { const option = event.target?.closest?.('.custom-select-option'); if (!option || option.disabled || option.dataset.readonly !== undefined) return; const optionsNodes = [...menu.querySelectorAll('.custom-select-option:not(:disabled):not([data-readonly])')]; const current = optionsNodes.indexOf(option); if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); state.set(option.dataset.value || '', true); trigger.focus(); } else if (event.key === 'Escape') { event.preventDefault(); root.classList.remove('open'); trigger.setAttribute('aria-expanded', 'false'); trigger.focus(); } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); const next = event.key === 'ArrowDown' ? Math.min(optionsNodes.length - 1, current + 1) : Math.max(0, current - 1); optionsNodes[next]?.focus(); } });
        }
        state.onChange = onChange || state.onChange;
        state.iconForValue = iconForValue;
        const optionContent = item => (state.iconForValue?.(item[0]) || '') + esc(item[1]);
        state.update = (nextOptions, nextValue = input.value, notify = false) => { state.options = nextOptions.map(item => [String(item[0]), String(item[1]), Boolean(item[2]), Boolean(item[3])]); menu.innerHTML = state.options.map(item => '<button type="button" class="custom-select-option' + (item[2] ? (item[3] ? ' is-readonly' : ' is-disabled') : '') + '" role="option" aria-selected="false"' + (item[2] && !item[3] ? ' aria-disabled="true" disabled tabindex="-1"' : item[3] ? ' aria-disabled="true" data-readonly' : '') + ' data-value="' + esc(item[0]) + '">' + optionContent(item) + '</button>').join(''); state.set(nextValue, notify); };
        state.set = (nextValue, notify = false) => { const selected = state.options.find(item => item[0] === String(nextValue)) || state.options.find(item => !item[2]) || state.options[0]; input.value = selected?.[0] || ''; trigger.innerHTML = selected ? optionContent(selected) : '请选择'; trigger.classList.toggle('is-disabled', Boolean(selected?.[2] && !selected?.[3])); menu.querySelectorAll('.custom-select-option').forEach(option => { const selectedOption = option.dataset.value === input.value; option.classList.toggle('selected', selectedOption); option.setAttribute('aria-selected', String(selectedOption)); }); root.classList.remove('open'); trigger.setAttribute('aria-expanded', 'false'); if (notify) state.onChange?.(input.value); };
        state.setDisabled = disabled => { state.disabled = Boolean(disabled); trigger.disabled = state.disabled; root.classList.toggle('is-disabled', state.disabled); if (state.disabled) { root.classList.remove('open'); trigger.setAttribute('aria-expanded', 'false'); } };
        state.update(options, value, false);
        return state;
      };
      const renderThemes = () => { const grid = document.querySelector('#theme-grid'); grid.innerHTML = THEMES.map((theme, index) => '<button class="theme-option" data-theme-index="' + index + '"><span class="theme-swatch" style="--swatch:linear-gradient(90deg,' + theme[1] + ' 0 58%,' + theme[2] + ' 58% 100%)"><span class="theme-option-icon" style="--icon-bg:' + theme[1] + ';--icon-accent:' + theme[2] + '" aria-hidden="true"></span></span><strong>' + theme[0] + '</strong><small>' + (index === 0 ? '深色导航 · 琥珀强调' : '导航、强调色与面板层次') + '</small></button>').join(''); grid.querySelectorAll('[data-theme-index]').forEach(button => button.addEventListener('click', () => { applyTheme(Number(button.dataset.themeIndex)); document.querySelector('#theme-panel').hidden = true; })); };
      const currentCandidate = () => board.candidates.find(value => value.id === selectedId) || board.candidates[0];
      const progressClasses = item => board.stages.map(stage => stage.selectable === false ? 'disabled' : item.checkpoints[stage.id]?.status === 'passed' ? 'passed' : item.checkpoints[stage.id]?.status === 'blocked' ? 'blocked' : item.checkpoints[stage.id]?.status === 'in-progress' ? 'active' : '');
      const activeStageCount = () => board.stages.filter(stage => stage.selectable !== false).length || board.stages.length;
      const coverage = () => { const candidates = board.candidates; if (!candidates.length) return null; const total = candidates.length * activeStageCount(); const done = candidates.reduce((sum, item) => sum + progressClasses(item).filter(value => value === 'passed').length, 0); return total ? Math.round(done / total * 100) : 0; };
      const renderHero = () => { const value = coverage(); document.querySelector('#coverage-value').textContent = value === null ? '—' : value + '%'; document.querySelector('#coverage-line').style.setProperty('--coverage', (value || 0) + '%'); document.querySelector('#hero-active').textContent = board.metrics.activeCandidates; document.querySelector('#hero-blocked').textContent = board.metrics.blockedCandidates; document.querySelector('#hero-evidence').textContent = board.evidence.length; document.querySelector('#track-labels').innerHTML = board.stages.map(stage => '<span class="' + (stage.selectable === false ? 'is-disabled' : '') + '">' + esc(stage.shortLabel) + '</span>').join(''); const item = currentCandidate(); document.querySelector('#stage-ladder').innerHTML = board.stages.map(stage => '<i class="' + (stage.selectable === false ? 'disabled' : item ? (item.checkpoints[stage.id]?.status === 'passed' ? 'passed' : item.checkpoints[stage.id]?.status === 'blocked' ? 'blocked' : item.checkpoints[stage.id]?.status === 'in-progress' ? 'active' : '') : '') + '"' + (stage.selectable === false ? '' : ' title="' + esc(stage.label) + '"') + '></i>').join(''); };
      const openEvidence = targetId => taskDetail.open(currentCandidate()?.id, targetId);
       const renderQueue = () => { const queue = board.candidates.filter(item => item.progressStatus === 'blocked').slice(0, 4); document.querySelector('#queue-list').innerHTML = queue.length ? queue.map(item => '<button class="queue-item ' + esc(progressClass(item.currentProgress, item.progressStatus)) + '" data-id="' + esc(item.id) + '"><strong>' + esc(item.title) + '</strong><span>' + esc(progressLabel(item.currentProgress)) + '</span></button>').join('') : '<div class="queue-empty">暂无阻塞或待处理任务</div>'; document.querySelectorAll('.queue-item[data-id]').forEach(button => button.addEventListener('click', () => { selectedId = button.dataset.id; render(); openEvidence(); })); };
      const projectFor = item => board.projects.find(value => value.id === item.projectId);
      const groupFor = item => projectGroup(projectFor(item)?.name || item.projectId || '未归档项目');
      const availableProjectGroups = () => { const projectNames = board.projects.map(project => projectGroup(project.name)); const candidateNames = board.candidates.map(groupFor); return [...new Set([...projectNames, ...candidateNames])]; }; const projectIdsForGroups = groups => groups.flatMap(group => board.projects.filter(project => projectGroup(project.name) === group).map(project => project.id));
      const projectItems = name => board.candidates.filter(item => groupFor(item) === name);
       const projectStats = items => { const completed = items.filter(item => item.currentProgress === 'launched').length; const pending = items.filter(item => item.progressStatus === 'blocked').length; const active = items.length - completed - pending; const total = items.length * activeStageCount(); const passed = items.reduce((sum, item) => sum + progressClasses(item).filter(value => value === 'passed').length, 0); return {completed, pending, active, progress: total ? Math.round(passed / total * 100) : 0}; };
      const platformsFor = item => { const values = item.linkedTargets.map(id => board.targets.find(target => target.id === id)?.platform).filter(value => value && (platformOrder.includes(value) || value === 'custom')); return [...new Set(values.length ? values : ['custom'])]; };
      const selectProject = name => { projectFilter = name || availableProjectGroups()[0] || ''; renderProjectFilters(); renderThreads(); };
      const wireProjectDrag = root => { const items = [...root.querySelectorAll('[data-project-drag]')]; let draggedId = ''; let justDragged = false; const clear = () => items.forEach(item => item.classList.remove('dragging', 'drop-target')); items.forEach(item => { item.setAttribute('aria-grabbed', 'false'); item.addEventListener('dragstart', event => { draggedId = item.dataset.projectDrag || ''; if (!draggedId) return; justDragged = true; item.setAttribute('aria-grabbed', 'true'); item.classList.add('dragging'); event.dataTransfer?.setData('text/plain', draggedId); if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'; }); item.addEventListener('dragover', event => { if (!draggedId || draggedId === item.dataset.projectDrag) return; event.preventDefault(); clear(); item.classList.add('drop-target'); }); item.addEventListener('drop', async event => { event.preventDefault(); const targetId = item.dataset.projectDrag || ''; if (!draggedId || !targetId || draggedId === targetId) return; const groups = [...root.querySelectorAll('[data-project-drag]')].map(value => value.dataset.projectDrag).filter(Boolean); const from = groups.indexOf(draggedId); const to = groups.indexOf(targetId); if (from < 0 || to < 0) return; groups.splice(from, 1); groups.splice(to, 0, draggedId); const ids = projectIdsForGroups(groups); if (!ids.length) return; clear(); try { await request('/api/v1/management/projects/order', {method:'PATCH', body: JSON.stringify({ids})}); await refresh(); showNotice('项目集顺序已保存。'); } catch (error) { showNotice(error.message, true); await refresh(); } }); item.addEventListener('dragend', () => { clear(); item.setAttribute('aria-grabbed', 'false'); window.setTimeout(() => { justDragged = false; }, 0); }); item.addEventListener('click', event => { if (justDragged) { event.preventDefault(); event.stopPropagation(); justDragged = false; } }); }); };
      const renderProjectFilters = () => { const node = document.querySelector('#project-filter'); if (!node) return; const available = availableProjectGroups(); if (!available.includes(projectFilter)) projectFilter = available[0] || ''; const directoryItem = (name, items) => { const stats = projectStats(items); return '<div class="project-filter-item ' + (projectFilter === name ? 'active' : '') + '" data-project-filter="' + esc(name) + '" draggable="true" data-project-drag="' + esc(name) + '" role="button" tabindex="0" title="拖动调整项目集顺序" aria-label="项目集 ' + esc(name) + '，可拖动调整顺序">' + projectLogo(board.projects.find(project => projectGroup(project.name) === name) || name) + '<strong>' + esc(name) + '</strong><span class="tab-count">' + items.length + '</span><small>' + (stats.pending ? stats.pending + ' 项待处理' : stats.completed === items.length && items.length ? '全部完成' : stats.active + ' 项进行中') + '</small><span class="directory-bar"><i class="' + (stats.pending ? 'warn' : '') + '" style="width:' + stats.progress + '%"></i></span></div>'; }; node.innerHTML = available.map(name => directoryItem(name, projectItems(name))).join(''); node.querySelectorAll('[data-project-filter]').forEach(button => { button.addEventListener('click', event => { if (event.defaultPrevented) return; selectProject(button.dataset.projectFilter || ''); }); button.addEventListener('keydown', event => { if (event.key !== 'Enter' && event.key !== ' ') return; event.preventDefault(); selectProject(button.dataset.projectFilter || ''); }); }); wireProjectDrag(node); };
      const targetFor = (item, targetId) => board.targets.find(target => target.id === targetId);
      const targetsForItem = item => item.linkedTargets.map(targetId => targetFor(item, targetId)).filter(Boolean).sort((left, right) => (platformOrder.indexOf(left.platform) - platformOrder.indexOf(right.platform)) || left.name.localeCompare(right.name));
       const targetProgressFor = (item, targetId) => item.targetProgress?.[targetId] || {currentProgress: item.currentProgress, progressStatus: item.progressStatus, checkpoints: item.checkpoints, blockers: item.blockers || []};
      const targetProgressPercent = progress => { const values = board.stages.filter(stage => stage.selectable !== false).map(stage => progress.checkpoints[stage.id]?.status); return values.length ? Math.round(values.filter(status => status === 'passed').length / values.length * 100) : 0; };
      const wireTaskDrag = root => { const cards = [...root.querySelectorAll('[data-task-id]')]; let draggedId = ''; const clear = () => cards.forEach(card => card.classList.remove('dragging', 'drop-target')); const draggedCard = () => cards.find(card => card.dataset.taskId === draggedId); cards.forEach(card => { card.setAttribute('aria-grabbed', 'false'); card.addEventListener('dragstart', event => { draggedId = card.dataset.taskId || ''; card.setAttribute('aria-grabbed', 'true'); card.classList.add('dragging'); event.dataTransfer?.setData('text/plain', draggedId); if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'; }); card.addEventListener('dragover', event => { if (!draggedId || draggedId === card.dataset.taskId || draggedCard()?.dataset.projectId !== card.dataset.projectId) return; event.preventDefault(); clear(); card.classList.add('drop-target'); }); card.addEventListener('drop', async event => { event.preventDefault(); const targetId = card.dataset.taskId || ''; const source = draggedCard(); const projectId = source?.dataset.projectId || ''; if (!draggedId || !targetId || draggedId === targetId || !projectId || projectId !== card.dataset.projectId) { clear(); return; } const ids = cards.filter(value => value.dataset.projectId === projectId).map(value => value.dataset.taskId).filter(Boolean); const from = ids.indexOf(draggedId); const to = ids.indexOf(targetId); if (from < 0 || to < 0) return; ids.splice(from, 1); ids.splice(to, 0, draggedId); clear(); try { await request('/api/v1/management/tasks/order', {method:'PATCH', body: JSON.stringify({projectId, ids})}); await refresh(); showNotice('任务顺序已保存。'); } catch (error) { showNotice(error.message, true); await refresh(); } }); card.addEventListener('dragend', () => { clear(); card.setAttribute('aria-grabbed', 'false'); }); }); };
      const renderThreads = () => {
        const title = document.querySelector('#project-workspace-title');
        const meta = document.querySelector('#project-workspace-meta');
        const workspace = document.querySelector('.project-workspace');
        const summary = document.querySelector('#workspace-summary');
        const node = document.querySelector('#thread-grid');
        const count = document.querySelector('#task-count');
        const list = projectItems(projectFilter);
        workspace?.classList.remove('is-summary');
        if (summary) { summary.hidden = true; summary.innerHTML = ''; }
        if (count) count.textContent = list.length + ' 项任务';
        if (!projectFilter) {
          if (title) title.textContent = '选择项目集';
          if (meta) meta.textContent = '从左侧项目集目录开始查看任务。';
          node.innerHTML = '<div class="empty"><strong>还没有项目集</strong>先创建项目集，再建立测试任务。</div>';
          return;
        }
        if (!list.length) {
          if (title) title.innerHTML = projectLogo(board.projects.find(project => projectGroup(project.name) === projectFilter) || projectFilter) + '<span>' + esc(projectFilter) + '</span>';
          if (meta) meta.textContent = '这个项目集还没有任务。';
          node.innerHTML = '<div class="empty"><strong>还没有任务</strong>创建任务后，这里会展示任务卡片。</div>';
          return;
        }
        const stats = projectStats(list);
        const platformNames = [...new Set(list.flatMap(platformsFor))];
        if (summary) {
          summary.innerHTML = '<div class="workspace-stat"><strong>' + list.length + '</strong><span>任务总数</span></div><div class="workspace-stat"><strong>' + stats.active + '</strong><span>进行中</span></div><div class="workspace-stat"><strong>' + stats.pending + '</strong><span>待处理</span></div><div class="workspace-stat"><strong>' + stats.progress + '%</strong><span>整体完成度</span></div>';
          summary.hidden = false;
        }
        if (title) title.innerHTML = projectLogo(board.projects.find(project => projectGroup(project.name) === projectFilter) || projectFilter) + '<span>' + esc(projectFilter) + '</span>';
        if (meta) meta.textContent = list.length + ' 项任务 · ' + platformNames.length + ' 个适配平台 · 拖动卡片可调整任务顺序';
        const row = item => {
          const progress = progressClasses(item);
           const statusClass = progressClass(item.currentProgress, item.progressStatus);
          const targets = targetsForItem(item);
          const chips = targets.length ? targets.map(target => {
            const targetProgress = targetProgressFor(item, target.id);
            const percent = targetProgressPercent(targetProgress);
             return '<button type="button" class="task-platform-chip ' + (progressClass(targetProgress.currentProgress, targetProgress.progressStatus)) + '" data-platform-focus="' + esc(target.id) + '" aria-label="查看 ' + esc(platformLabel(target.platform)) + '" title="查看 ' + esc(target.name + ' · ' + platformLabel(target.platform)) + '"><span class="platform-chip-mark" aria-hidden="true">' + platformIcon(target.platform) + '</span><span class="platform-chip-copy"><strong>' + esc(platformLabel(target.platform)) + '</strong><small>' + esc(progressLabel(targetProgress.currentProgress)) + '</small></span><span class="platform-chip-bar"><i style="--platform-progress:' + percent + '%"></i></span></button>';
          }).join('') : '<span class="task-platform-empty">未选择适配端</span>';
           const priority = item.priority || 'P1'; const priorityClass = priority === 'P0' ? ' priority-P0' : '';
           return '<article class="task-card ' + statusClass + (item.id === selectedId ? ' selected' : '') + '" draggable="true" data-task-id="' + esc(item.id) + '" data-project-id="' + esc(item.projectId) + '"><div class="task-card-head"><div class="task-card-kind"><span class="drag-grip" aria-hidden="true"></span><span class="thread-kind">' + esc(item.taskType || '需求测试') + '</span></div><span class="thread-status ' + statusClass + '">' + esc(progressLabel(item.currentProgress)) + '</span></div><button type="button" class="task-card-open" data-task-open="' + esc(item.id) + '"><h3>' + esc(item.title) + '</h3><span class="task-card-version' + priorityClass + '"' + (priority === 'P0' ? ' aria-label="优先级 P0"' : '') + '>' + esc(priority) + '</span></button><div class="task-card-facts"><span><small>任务进度</small><strong>' + esc(progressLabel(item.currentProgress)) + '</strong></span><span><small>任务主责</small><strong>' + esc(item.owner || '未分配') + '</strong></span><span><small>证据</small><strong>' + esc(String(item.evidenceCount || 0)) + ' 份</strong></span></div><div class="task-platforms' + (targets.length ? '' : ' empty') + '"><div class="task-platforms-head"><span>适配平台</span><small>' + (targets.length ? '查看适配详情' : '详情中可设置') + '</small></div><div class="task-platform-chips">' + chips + '</div></div><div class="task-card-foot"><div class="task-card-progress" aria-label="整体流程进度">' + progress.map(value => '<i class="' + value + '"></i>').join('') + '</div><span>' + esc(progressLabel(item.currentProgress)) + '</span></div></article>';
        };
        node.innerHTML = '<div class="task-card-grid">' + list.map(row).join('') + '</div>';
        wireTaskDrag(node.querySelector('.task-card-grid'));
        node.querySelectorAll('[data-task-open]').forEach(button => button.addEventListener('click', () => { selectedId = button.dataset.taskOpen; render(); openEvidence(); }));
        node.querySelectorAll('[data-platform-focus]').forEach(button => button.addEventListener('click', event => { event.stopPropagation(); const taskId = button.closest('[data-task-id]')?.dataset.taskId; if (!taskId) return; selectedId = taskId; render(); openEvidence(button.dataset.platformFocus); }));
      };
      ${TASK_DETAIL_SCRIPT}
      const taskDetail = createTaskDetail({ getBoard: () => board, request, refresh: () => refresh(), esc, projectLogo, platformIcon, platformLabel, setupCustomSelect, askConfirm });
      ${TASK_PERSONNEL_SCRIPT}
      const candidatePeople = createTaskPersonnelPicker({getBoard:() => board, esc, showNotice, closeCustomSelects});
      const render = () => { renderHero(); renderQueue(); renderProjectFilters(); renderThreads(); taskDetail.render(); };
      const selectedValues = id => [...document.querySelectorAll('#' + id + ' input:checked')].map(input => input.value);
      const targetLabel = target => target.name + ' · ' + platformLabel(target.platform); const targetsForProject = projectId => { const project = board.projects.find(value => value.id === projectId); const allowed = new Set(project?.targets || []); return board.targets.filter(target => target.enabled && allowed.has(target.id)); }; const renderTargetPicker = (id, selected = [], scope = board.targets) => { const node = document.querySelector('#' + id); node.innerHTML = scope.filter(target => target.enabled).map(target => '<label class="app-choice"><input type="checkbox" value="' + esc(target.id) + '"' + (selected.includes(target.id) ? ' checked' : '') + '><span>' + platformIcon(target.platform) + esc(targetLabel(target)) + '</span></label>').join(''); };
      const projectChoices = () => { const choices = new Map(); board.projects.forEach(project => { const name = projectDisplayName(project.name); const existing = choices.get(name); if (!existing || (project.name === name && existing.project.name !== name)) choices.set(name, {name, project}); }); return [...choices.values()]; }; const fillProjects = () => { const input = document.querySelector('#project-id'); const choices = projectChoices(); const options = choices.map(choice => [choice.project.id, choice.name]); setupCustomSelect('#project-id-select', '#project-id', options.length ? options : [['','暂无项目集，请先创建']], input.value || options[0]?.[0] || '', value => { const project = board.projects.find(item => item.id === value); renderTargetPicker('candidate-apps', project?.targets || [], targetsForProject(project?.id)); }, id => id ? projectLogo(board.projects.find(project => project.id === id)) : ''); const project = board.projects.find(value => value.id === input.value); renderTargetPicker('candidate-apps', project?.targets || [], targetsForProject(project?.id)); };
      const refresh = async () => { board = await request('/api/v1/management/board'); render(); fillProjects(); candidatePeople.refresh(); };
      window.addEventListener('relayhub:settings-saved', () => { void refresh().catch(error => showNotice(error.message,true)); });
       const openModal = () => { const form = document.querySelector('#candidate-form'); form.reset(); candidatePeople.reset(); setupCustomSelect('#candidate-task-type-select', '#candidate-task-type', taskTypeOptions, '需求测试'); setupCustomSelect('#candidate-priority-select', '#candidate-priority', priorityOptions, 'P1'); fillProjects(); openDialog(document.querySelector('#modal'), document.querySelector('#candidate-title')); };
       const openCandidate = () => { if (!board.projects.length) { showNotice('需要新建项目。', true); return; } openModal(); };
      const closeModal = () => { candidatePeople.close(); closeDialog(document.querySelector('#modal')); };
      document.querySelector('#modal').__requestClose = () => { candidatePeople.close(); const modal = document.querySelector('#modal'); modal.hidden = true; modal.__returnFocus?.focus(); delete modal.__returnFocus; };
      renderThemes(); try { applyTheme(Number(localStorage.getItem('relayhub.theme') || 0), false); } catch { applyTheme(0, false); }
      document.querySelector('#theme-trigger').addEventListener('click', event => { event.stopPropagation(); document.querySelector('#theme-panel').hidden = !document.querySelector('#theme-panel').hidden; }); document.addEventListener('click', event => { if (!event.target.closest('#theme-panel') && !event.target.closest('#theme-trigger')) document.querySelector('#theme-panel').hidden = true; });

      const taskTypeOptions = ${taskTypesJson}.map(value => [value, value]); const priorityOptions = [['P0','P0 · 最高'],['P1','P1 · 高'],['P2','P2 · 中'],['P3','P3 · 低']]; setupCustomSelect('#candidate-task-type-select', '#candidate-task-type', taskTypeOptions, '需求测试'); setupCustomSelect('#candidate-priority-select', '#candidate-priority', priorityOptions, 'P1');      renderTargetPicker('candidate-apps');
       document.querySelector('#new-candidate')?.addEventListener('click', openCandidate);
      document.querySelector('#close-modal')?.addEventListener('click', closeModal);
      document.querySelector('#cancel-modal')?.addEventListener('click', closeModal);
      document.querySelector('#refresh')?.addEventListener('click', async event => { const button = event.currentTarget; setButtonBusy(button, '刷新中…'); try { await refresh(); showNotice('任务列表已刷新。'); } catch (error) { showNotice(error.message, true); } finally { setButtonBusy(button); } });
      document.querySelector('#candidate-form').addEventListener('submit', async event => { event.preventDefault(); const form = event.currentTarget; const projectId = document.querySelector('#project-id').value; if (!projectId) { showNotice('需要新建项目。', true); return; } const people = candidatePeople.values(); if (!people) return; const button = event.submitter || form.querySelector('button[type="submit"]'); const body = new FormData(); body.append('projectId', projectId); body.append('taskType', document.querySelector('#candidate-task-type').value); body.append('title', document.querySelector('#candidate-title').value); body.append('owner', people.owner); body.append('testSupports', JSON.stringify(people.testSupports)); body.append('developers', JSON.stringify(people.developers)); body.append('priority', document.querySelector('#candidate-priority').value); body.append('plannedSubmitDate', document.querySelector('#candidate-planned-submit').value); body.append('plannedCompletionDate', document.querySelector('#candidate-planned-completion').value); body.append('actualCompletionDate', document.querySelector('#candidate-actual-completion').value); body.append('linkedTargets', JSON.stringify(selectedValues('candidate-apps'))); setButtonBusy(button, '创建中…'); try { const value = await request('/api/v1/management/tasks', {method:'POST', body}); selectedId = value.id; closeModal(); form.reset(); setupCustomSelect('#candidate-task-type-select', '#candidate-task-type', taskTypeOptions, '需求测试'); setupCustomSelect('#candidate-priority-select', '#candidate-priority', priorityOptions, 'P1'); renderTargetPicker('candidate-apps'); await refresh(); showNotice('任务已创建。'); } catch (error) { showNotice(error.message, true); } finally { setButtonBusy(button); } });      render(); refresh().catch(error => showNotice(error.message, true));
    })();
  </script>
  ${settingsWorkbench.script}
</body>
</html>`;
}
