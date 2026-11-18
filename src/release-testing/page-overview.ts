import type { WorkflowBoard } from "./types.js";
import { NEEWER_LOGO_DATA, SECURITY_ICON_DATA } from "./assets.js";
import { MANAGEMENT_UI_CONFIG } from "./catalog.js";

export function renderReleaseTestingPage(initial?: WorkflowBoard, nonce?: string): string {
  const initialJson = JSON.stringify(initial ?? null).replace(/</g, "\\u003c");
  const uiConfigJson = JSON.stringify(MANAGEMENT_UI_CONFIG).replace(/</g, "\\u003c");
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
    body { margin: 0; background: var(--paper); color: var(--ink); font: 15px/1.5 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; overflow-x: hidden; }
    button, input, select { font: inherit; }
    button { cursor: pointer; }
    .app-shell { min-height: 100vh; display: grid; grid-template-columns: 72px minmax(0, 1fr); transition: grid-template-columns .22s ease; }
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
    .sidebar-foot { margin-top: auto; border-top: 1px solid #385057; padding: 16px 9px 0; color: var(--nav-muted); font-size: 11px; }
    .live-line { display: flex; align-items: center; gap: 8px; color: #c7d5d6; margin-bottom: 8px; }
    .live-dot { width: 7px; height: 7px; border-radius: 50%; background: #74ae87; }
    .sidebar-toggle { position: absolute; top: 78px; right: -11px; z-index: 2; display: grid; place-items: center; width: 24px; height: 24px; padding: 0; border: 1px solid #4b656b; border-radius: 50%; background: var(--nav); color: #d5e0df; font-size: 0; line-height: 1; box-shadow: 0 4px 12px rgba(18,34,40,.16); }
    .sidebar-toggle::before { content: ""; width: 7px; height: 7px; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(-45deg); transition: transform .16s ease; }
    .app-shell:not(.sidebar-collapsed) .sidebar-toggle::before { transform: rotate(135deg); }
    .sidebar-toggle:hover { background: #2d454d; }
    .sidebar { position: relative; z-index: 3; min-width: 0; overflow: visible; transition: padding .22s ease; }
    .app-shell.sidebar-collapsed .sidebar { padding-left: 12px; padding-right: 12px; }
    .app-shell.sidebar-collapsed .brand { justify-content: center; padding-left: 0; padding-right: 0; }
    .app-shell.sidebar-collapsed .brand > div, .app-shell.sidebar-collapsed .workspace-switch, .app-shell.sidebar-collapsed .nav-label, .app-shell.sidebar-collapsed nav a { overflow: hidden; }
    .app-shell.sidebar-collapsed .brand > div, .app-shell.sidebar-collapsed .workspace-switch, .app-shell.sidebar-collapsed .nav-label, .app-shell.sidebar-collapsed nav a { white-space: nowrap; }
    .app-shell.sidebar-collapsed .brand > div, .app-shell.sidebar-collapsed .workspace-switch, .app-shell.sidebar-collapsed .nav-label, .app-shell.sidebar-collapsed nav a { opacity: 0; pointer-events: none; }
    .app-shell.sidebar-collapsed nav a { opacity: 1; pointer-events: auto; font-size: 0; }
    .app-shell.sidebar-collapsed nav a { justify-content: center; padding-left: 0; padding-right: 0; }
    .app-shell.sidebar-collapsed .sidebar-foot { padding-left: 0; padding-right: 0; }
    .app-shell.sidebar-collapsed .live-line { justify-content: center; font-size: 0; }
    .app-shell.sidebar-collapsed .live-line .live-dot { margin: 0; }
    .ambient-field { display: none; }
    main { min-width: 0; padding: 26px 38px 48px; background: transparent; position: relative; z-index: 1; }
    .topbar { display: flex; justify-content: space-between; align-items: center; gap: 18px; margin-bottom: 30px; }
    .crumb { color: var(--muted); font-size: 12px; }
    .crumb strong { color: var(--ink); font-weight: 600; }
    .top-actions { display: flex; align-items: center; gap: 12px; }
    .today { color: var(--muted); font: 11px ui-monospace, SFMono-Regular, Consolas, monospace; }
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
    .track-labels { display: grid; grid-template-columns: repeat(5, 1fr); gap: 5px; }
    .track-labels span { color: #84999d; font-size: 10px; }
    .stage-ladder { display: grid; grid-template-columns: repeat(9, 1fr); gap: 5px; }
    .stage-ladder i { height: 6px; border-radius: 4px; background: #46595d; }
    .stage-ladder i.passed { background: #7eb18f; }
    .stage-ladder i.active { background: var(--theme-accent-ink, var(--accent)); }
    .stage-ladder i.blocked { background: #b95d54; }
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
    .threads-head, .stream-head { padding: 17px 18px; border-bottom: 1px solid var(--line); }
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
    .thread-progress { display: grid; grid-template-columns: repeat(9, 1fr); gap: 3px; margin-top: 10px; }
    .thread-progress i { height: 4px; background: #e3e8e8; border-radius: 3px; }
    .thread-progress i.passed { background: #83b493; }
    .thread-progress i.active { background: #d4a154; }
    .thread-progress i.blocked { background: #b75b51; }
    .stream { position: sticky; top: 20px; }
    .stream-body { padding: 18px; }
    .stream-focus { padding-bottom: 17px; border-bottom: 1px solid var(--line); }
    .stream-focus .kicker { color: var(--muted); font-size: 10px; text-transform: uppercase; letter-spacing: .1em; }
    .stream-focus h3 { margin: 5px 0; font-size: 18px; letter-spacing: -.04em; }
    .stream-focus .version { color: var(--blue); font: 11px ui-monospace, SFMono-Regular, Consolas, monospace; }
    .stream-list { display: grid; gap: 13px; margin-top: 18px; }
    .stream-item { display: grid; grid-template-columns: 9px 1fr; gap: 9px; }
    .stream-item::before { content: ""; width: 7px; height: 7px; border: 2px solid #aac3c6; border-radius: 50%; margin-top: 4px; }
    .stream-item strong { display: block; font-size: 12px; }
    .stream-item small { color: var(--muted); font-size: 10px; }
    .stream-empty { color: var(--muted); font-size: 12px; padding-top: 14px; }
    .control-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 9px; margin-top: 15px; }
    .control-grid label { color: var(--muted); font-size: 10px; }
    .control-grid select { width: 100%; padding: 7px 8px; font-size: 12px; }
    .control-blocker { display: grid; gap: 5px; color: var(--muted); font-size: 10px; margin-top: 9px; }
    .control-blocker input { padding: 7px 8px; font-size: 12px; }
    .detail-apps-field { margin-top: 10px; }
    .app-picker { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px; margin-top: 6px; }
    .app-choice { position: relative; }
    .app-choice input { position: absolute; opacity: 0; pointer-events: none; }
    .app-choice span { display: block; border: 1px solid var(--line); border-radius: 7px; padding: 7px 8px; color: var(--muted); font-size: 11px; background: #fff; cursor: pointer; }
    .app-choice input:checked + span { color: var(--blue); border-color: #8eabb2; background: var(--blue-pale); font-weight: 650; }
    fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
    fieldset legend { color: var(--muted); font-size: 12px; padding: 0; margin-bottom: 4px; }
    .modal-scroll { max-height: 82vh; overflow: auto; }
    .detail-actions { display: grid; gap: 8px; margin-top: 17px; }
    .detail-actions .btn { width: 100%; }
    .evidence-entry { display: grid; grid-template-columns: 1fr auto; gap: 6px; margin-top: 12px; }
    .evidence-entry input { width: 100%; border: 1px solid var(--line); border-radius: 7px; padding: 7px 8px; }
    .empty { padding: 34px 20px; color: var(--muted); text-align: center; grid-column: 1 / -1; }
    .empty strong { display: block; color: var(--ink); margin-bottom: 4px; }
    .modal-backdrop { position: fixed; inset: 0; z-index: 5; display: grid; place-items: center; background: rgba(16, 29, 34, .45); padding: 20px; }
    .modal-backdrop[hidden] { display: none; }
    .modal { width: min(530px, 100%); background: #fff; border: 1px solid var(--line); border-radius: 14px; box-shadow: 0 24px 70px rgba(18, 34, 40, .24); }
    #modal .modal { width: min(760px, 100%); }
    #project-modal .modal { width: min(660px, 100%); }
    .modal-head { padding: 18px 20px; border-bottom: 1px solid var(--line); display: flex; justify-content: space-between; }
    .modal-head h2 { margin: 0; font-size: 17px; }
    .close { border: 0; background: transparent; color: var(--muted); font-size: 22px; line-height: 1; }
    form { padding: 20px; display: grid; gap: 13px; }
    label { display: grid; gap: 6px; color: var(--muted); font-size: 12px; }
    input, select { border: 1px solid var(--line); border-radius: 7px; background: #fff; color: var(--ink); padding: 9px 10px; }
    input:focus, select:focus, button:focus-visible { outline: 3px solid #cfe2e5; outline-offset: 1px; }
    .form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .form-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 5px; }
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
    @keyframes notice-in { from { opacity: 0; transform: translate(-50%, calc(-50% + 8px)); } to { opacity: 1; transform: translate(-50%, -50%); } }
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
    .evidence-dialog { width: min(1120px, calc(100vw - 36px)); height: min(860px, calc(100vh - 36px)); max-height: calc(100vh - 36px); display: flex; flex-direction: column; overflow: hidden; background: var(--panel); border: 1px solid var(--line); border-radius: 18px; box-shadow: 0 24px 80px rgba(18, 34, 40, .25); }
    .evidence-dialog .stream-head { display: flex; flex: 0 0 auto; justify-content: space-between; align-items: flex-start; position: relative; z-index: 1; padding: 20px 26px; background: var(--panel); }
    .evidence-dialog .stream-body { min-height: 0; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable; padding: 26px 34px 38px 30px; }
    .evidence-close { border: 0; background: #f0f3f2; color: var(--muted); border-radius: 50%; width: 30px; height: 30px; font-size: 18px; }
    @media (max-width: 1120px) { main { padding: 24px; } .hero { grid-template-columns: 1fr; } .signal-map { border-left: 0; border-top: 1px solid #3a4d52; min-height: 170px; } }
    @media (max-width: 680px) { .evidence-modal { padding: 8px; } .evidence-dialog { width: 100%; height: calc(100vh - 16px); max-height: none; border-radius: 14px; } .evidence-dialog .stream-head { padding: 16px 18px; } .evidence-dialog .stream-body { padding: 20px 16px 28px; } }
    @media (max-width: 900px) { .app-shell:not(.sidebar-collapsed) { grid-template-columns: 208px minmax(0, 1fr); } .board-grid { grid-template-columns: 1fr; } .stream { position: static; } }
    @media (max-width: 680px) { .app-shell { display: block; } .sidebar { padding: 16px; } .sidebar-toggle, .workspace-switch, .nav-label, .sidebar-foot { display: none; } nav { display: flex; overflow-x: auto; } nav a { white-space: nowrap; } main { padding: 18px 14px 34px; } .topbar { align-items: flex-start; flex-direction: column; margin-bottom: 22px; } .top-actions { width: 100%; justify-content: space-between; } .hero-copy { padding: 22px; } h1 { font-size: 36px; margin-top: 28px; } .thread-grid { grid-template-columns: 1fr; } .form-grid, .control-grid { grid-template-columns: 1fr; } .app-picker { grid-template-columns: 1fr 1fr; } }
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
    .stream { position: sticky; top: 16px; }
    .stream-head { padding: 16px 18px; }
    .stream-body { padding: 16px 18px 18px; }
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
    .thread-progress { margin: 0; align-self: center; }
    .thread-progress i { height: 4px; border-radius: 1px; }
    .empty { padding: 44px 22px; }
    .stream-focus h3 { letter-spacing: -.02em; }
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
    .project-filter-item { width: 100%; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 9px; align-items: center; text-align: left; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--ink); padding: 10px 10px 9px; }
    .project-filter-item:hover { background: #eef3f0; }
    .project-filter-item.active { border-color: #b9cfd0; background: var(--panel); box-shadow: 0 3px 10px rgba(28,42,48,.05); }
    .project-filter-item strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
    .project-filter-item small { color: var(--muted); font-size: 10px; grid-column: 1; }
    .project-filter-item .tab-count { color: var(--blue); font: 11px ui-monospace, SFMono-Regular, Consolas, monospace; grid-row: 1 / span 2; grid-column: 2; }
    .project-filter-item .directory-bar { height: 3px; grid-column: 1 / -1; margin-top: 5px; border-radius: 3px; background: #e1e8e5; overflow: hidden; }
    .project-filter-item .directory-bar i { display: block; height: 100%; background: var(--green); border-radius: inherit; }
    .project-filter-item .directory-bar i.warn { background: var(--accent); }
    .project-workspace { min-width: 0; background: var(--panel); }
    .workspace-head { display: grid; grid-template-columns: minmax(210px, 1fr) auto auto; align-items: center; gap: 18px; padding: 14px 22px; border-bottom: 1px solid var(--line); }
    .workspace-head h2 { margin: 0; font-size: 18px; letter-spacing: -.03em; }
    .workspace-head p { margin: 4px 0 0; color: var(--muted); font-size: 11px; }
    .workspace-back { border: 0; border-bottom: 1px solid var(--blue); background: transparent; color: var(--blue); padding: 3px 0; font-size: 11px; white-space: nowrap; }
    .workspace-back:hover { color: var(--accent); }
    .workspace-summary { display: flex; align-items: stretch; gap: 7px; padding: 0; }
    .workspace-summary[hidden] { display: none; }
    .workspace-stat { min-width: 66px; min-height: 48px; display: flex; flex-direction: column; justify-content: center; border: 1px solid var(--line); border-radius: 8px; padding: 6px 9px; background: var(--surface-alt); box-shadow: inset 0 -2px 0 color-mix(in srgb, var(--line) 65%, transparent); }
    .workspace-stat strong { display: block; font: 15px ui-monospace, SFMono-Regular, Consolas, monospace; letter-spacing: -.04em; }
    .workspace-stat span { color: var(--muted); font-size: 9px; white-space: nowrap; }
    .project-summary-grid { display: grid; gap: 0; padding: 0 22px 22px; }
    .project-summary-card { display: grid; grid-template-columns: minmax(180px,1.15fr) minmax(170px,1fr) minmax(130px,.8fr) minmax(180px,1.2fr) minmax(120px,.8fr); align-items: center; gap: 16px; width: 100%; text-align: left; border: 0; border-top: 1px solid var(--line); border-radius: 0; background: transparent; color: var(--ink); padding: 15px 10px; transition: background .16s, box-shadow .16s; }
    .project-summary-card:hover { background: var(--surface-alt); box-shadow: inset 3px 0 0 var(--accent); }
    .project-summary-card header { display: flex; justify-content: space-between; gap: 10px; align-items: baseline; }
    .project-summary-card header strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; }
    .project-summary-card header span { color: var(--blue); font: 11px ui-monospace, SFMono-Regular, Consolas, monospace; white-space: nowrap; }
    .project-summary-card p { margin: 0; color: var(--muted); font-size: 11px; }
    .project-summary-card .summary-status { display: flex; flex-wrap: wrap; gap: 8px 12px; color: var(--muted); font-size: 10px; }
    .project-summary-card .summary-status b { color: var(--ink); font-weight: 650; }
    .project-summary-card .summary-platforms { display: flex; gap: 5px; flex-wrap: wrap; }
    .project-summary-card .summary-platforms span { border: 1px solid var(--line); border-radius: 4px; padding: 2px 5px; color: var(--muted); font-size: 10px; }
    .project-summary-card .summary-bar { height: 4px; border-radius: 3px; overflow: hidden; background: #e3e9e7; }
    .project-summary-card .summary-bar i { display: block; width: var(--progress,0%); height: 100%; background: var(--green); }
    .project-summary-card .summary-bar i.warn { background: var(--accent); }
    .thread-grid { grid-template-columns: minmax(0, 1fr); }
    .thread-group { border-bottom: 0; }
    .thread-group-head { display: none; }
    .thread-group { padding: 0 14px 16px; }
    .thread { grid-template-columns: minmax(240px, 2fr) minmax(130px, 1fr) minmax(120px, .85fr) minmax(100px, .75fr) minmax(80px, .65fr) 120px; }
    .thread-group-list { padding-left: 17px; border-left: 1px solid var(--line-soft); margin-left: 24px; }
    .thread .thread-kind { color: var(--quiet); }
    @media (max-width: 960px) {
      .project-board { grid-template-columns: 214px minmax(0,1fr); }
      .project-summary-card { grid-template-columns: minmax(170px,1fr) minmax(140px,1fr) minmax(120px,.8fr); }
      .project-summary-card .summary-platforms { grid-column: 1 / span 2; }
      .project-summary-card .summary-bar { grid-column: 3; }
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
      .project-summary-grid { padding: 0 14px 16px; }
      .thread-group-list { padding-left: 0; margin-left: 14px; }
      .thread { grid-template-columns: minmax(0,1fr) auto; min-height: 84px; padding: 11px 14px 11px 10px; }
      .thread-main, .thread-apps, .thread-stage { grid-column: 1; }
      .thread-owner { display: none; }
      .thread-status { grid-column: 2; grid-row: 1; }
      .thread-progress { grid-column: 1 / -1; max-width: none; }
    }
    @media (max-width: 680px) {
      .project-summary-card { grid-template-columns: minmax(0,1fr) auto; gap: 8px 12px; padding: 14px 4px; }
      .project-summary-card header { grid-column: 1; }
      .project-summary-card p { grid-column: 1 / -1; }
      .project-summary-card .summary-status { grid-column: 1; }
      .project-summary-card .summary-platforms { grid-column: 1 / -1; }
      .project-summary-card .summary-bar { grid-column: 1 / -1; }
    }
    @keyframes board-reveal { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: translateY(0); } }
    @keyframes task-reveal { from { opacity: 0; transform: translateX(-5px); } to { opacity: 1; transform: translateX(0); } }
    .project-summary-grid, .workspace-summary, .thread-group { animation: board-reveal .22s ease-out both; }
    .project-summary-card { animation: board-reveal .22s ease-out both; }
    .project-summary-card:nth-child(2) { animation-delay: .025s; }
    .project-summary-card:nth-child(3) { animation-delay: .05s; }
    .project-summary-card:nth-child(4) { animation-delay: .075s; }
    .project-summary-card:nth-child(5) { animation-delay: .1s; }
    /* Task cards keep the task as the primary object; platforms become small, actionable lanes inside it. */
    .task-card-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 16px; padding: 18px 14px 26px; background: linear-gradient(145deg, color-mix(in srgb, var(--surface-alt) 72%, var(--panel)), var(--panel)); }
    .task-card { position: relative; display: flex; min-height: 300px; flex-direction: column; overflow: hidden; border: 1px solid var(--line); border-radius: 16px; background: var(--panel); box-shadow: 0 10px 25px rgba(28, 42, 48, .07); cursor: grab; transition: transform .18s ease, border-color .18s ease, box-shadow .18s ease, opacity .18s ease; }
    .task-card:hover { transform: translateY(-3px); border-color: color-mix(in srgb, var(--theme-primary) 48%, var(--line)); box-shadow: 0 16px 30px rgba(28, 42, 48, .11); }
    .task-card.dragging { opacity: .48; transform: scale(.985); }
    .task-card.drop-target { border-color: var(--theme-primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--theme-primary) 18%, transparent), 0 16px 30px rgba(28, 42, 48, .11); }
    .task-card.selected { border-color: var(--theme-primary); }
    .task-card-glow { position: absolute; inset: 0 0 auto; height: 92px; pointer-events: none; background: linear-gradient(115deg, color-mix(in srgb, var(--theme-primary) 13%, transparent), transparent 68%); }
    .task-card-head { position: relative; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 15px 18px 0; }
    .task-card-kind { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .drag-grip { width: 16px; height: 20px; flex: 0 0 16px; opacity: .62; cursor: grab; background: radial-gradient(circle, var(--muted) 1.4px, transparent 1.6px); background-size: 5px 5px; }
    .task-card-open { position: relative; display: block; width: 100%; border: 0; background: transparent; color: var(--ink); padding: 14px 18px 8px; text-align: left; }
    .task-card-open:hover { color: var(--theme-secondary); }
    .task-card-open h3 { margin: 0; font-size: 17px; line-height: 1.3; letter-spacing: -.02em; }
    .task-card-version { display: block; margin-top: 7px; color: var(--muted); font: 12px ui-monospace, SFMono-Regular, Consolas, monospace; }
    .task-card-facts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; padding: 8px 18px 14px; }
    .task-card-facts span { display: grid; min-width: 0; gap: 2px; }
    .task-card-facts small { color: var(--muted); font-size: 10px; }
    .task-card-facts strong { overflow: hidden; color: var(--ink); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
    .task-platforms { margin-top: auto; border-top: 1px solid var(--line-soft); background: color-mix(in srgb, var(--surface-alt) 62%, var(--panel)); padding: 13px 18px 12px; }
    .task-platforms-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; color: var(--ink); font-size: 11px; }
    .task-platforms-head small { color: var(--quiet); font-size: 10px; }
    .task-platform-chips { display: flex; flex-wrap: wrap; gap: 7px; }
    .task-platform-chip { position: relative; display: grid; flex: 1 1 122px; grid-template-columns: 24px minmax(0, 1fr); grid-template-rows: auto 3px; min-width: 122px; column-gap: 7px; border: 1px solid var(--line); border-radius: 10px; background: var(--panel); color: var(--ink); padding: 7px 8px; text-align: left; transition: transform .16s ease, border-color .16s ease, opacity .16s ease; }
    .task-platform-chip:hover { transform: translateY(-1px); border-color: var(--theme-primary); }
    .task-platform-chip.is-loading { opacity: .6; pointer-events: none; }
    .platform-chip-mark { display: grid; grid-row: 1 / span 2; place-items: center; width: 24px; height: 24px; border-radius: 8px; background: var(--theme-secondary); color: #fff; font-size: 9px; font-weight: 800; }
    .platform-chip-copy { display: grid; min-width: 0; gap: 1px; }
    .platform-chip-copy strong { font-size: 11px; }
    .platform-chip-copy small { overflow: hidden; color: var(--muted); font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
    .platform-chip-bar { grid-column: 2; height: 3px; margin-top: 5px; overflow: hidden; border-radius: 3px; background: var(--line-soft); }
    .platform-chip-bar i { display: block; width: var(--platform-progress, 0%); height: 100%; background: var(--theme-primary); }
    .task-platform-chip.completed .platform-chip-mark { background: var(--green); }
    .task-platform-chip.blocked .platform-chip-mark { background: var(--red); }
    .task-platform-empty { color: var(--quiet); font-size: 11px; }
    .task-card-foot { display: flex; align-items: center; gap: 10px; padding: 12px 18px 15px; color: var(--muted); font-size: 10px; }
    .task-card-progress { display: grid; flex: 1; grid-template-columns: repeat(4, 1fr); gap: 3px; }
    .task-card-progress i { height: 4px; border-radius: 4px; background: var(--line); }
    .task-card-progress i.passed { background: var(--green); }
    .task-card-progress i.active { background: var(--theme-primary); }
    .task-card-progress i.blocked { background: var(--red); }
    .project-summary-card[draggable="true"], .project-filter-item[draggable="true"] { cursor: grab; }
    .project-summary-card.dragging, .project-filter-item.dragging { opacity: .48; }
    .project-summary-card.drop-target, .project-filter-item.drop-target { border-color: var(--theme-primary); box-shadow: inset 3px 0 0 var(--theme-primary); }
    @media (max-width: 680px) {
      .task-card-grid { grid-template-columns: 1fr; gap: 12px; padding: 12px 10px 20px; }
      .task-card { min-height: 280px; }
      .task-card-open, .task-platforms, .task-card-foot { padding-left: 14px; padding-right: 14px; }
      .task-card-facts { padding-left: 14px; padding-right: 14px; }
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
    .project-summary-card header strong { font-size: 15px; }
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
        <a class="active" data-view="overview" href="/management"><span class="nav-icon"></span>测试总览</a>
        <a data-view="software" href="/management?view=software"><span class="nav-icon"></span>项目集</a>
        <a data-view="execution" href="/management?view=execution"><span class="nav-icon round"></span>测试执行</a>
        <a data-view="evidence" href="/management?view=evidence"><span class="nav-icon"></span>证据与日志</a>
      </nav>
      <div class="sidebar-foot"><div class="live-line"><span class="live-dot"></span>测试数据流在线</div></div>
    </aside>
    <main>
      <header class="topbar"><div class="crumb">Quality lab <span>/</span> <strong>测试总览</strong></div><div class="top-actions"><span class="today">BEIJING · <span id="today">—</span></span><button class="btn theme-trigger" id="theme-trigger" aria-label="切换主题" title="切换主题"><span class="theme-trigger-mark" aria-hidden="true"></span><span id="theme-current-label">主题</span></button><a class="btn theme-trigger" id="settings-trigger" href="/management?view=settings" aria-label="设置" title="设置">设置</a><button class="btn" id="refresh">刷新</button><button class="btn primary" id="new-candidate">新建测试任务</button></div></header>
      <section class="hero-grid">
        <article class="hero">
          <div class="hero-copy"><div><div class="eyebrow">测试工作台 / 证据总览</div><h1>每个版本<br><em>都要有证据</em></h1><p>按项目归组查看任务，进入详情后再处理阶段、适配端和执行记录。</p></div><div class="hero-footer"><div><strong id="hero-active">0</strong>进行中</div><div><strong id="hero-evidence">0</strong>份证据</div><div><strong id="hero-blocked">0</strong>项阻塞</div></div></div>
          <div class="signal-map"><div class="signal-heading"><span>整体测试覆盖</span><strong id="coverage-value">—</strong></div><div class="signal-track"><div class="track-line" id="coverage-line"></div><div class="track-labels" id="track-labels"></div></div><div class="stage-ladder" id="stage-ladder"></div></div>
        </article>
        <aside class="queue"><div class="section-head"><div><h2>注意队列</h2><p>需要测试负责人处理的任务</p></div><a href="/management?view=execution">查看全部</a></div><div class="queue-list" id="queue-list"><div class="queue-empty">暂无待处理任务</div></div></aside>
      </section>
      <section class="board-grid">
        <div class="threads">
          <div class="threads-head">
            <div class="section-head"><div><div class="section-kicker">执行工作区</div><h2>按项目集查看</h2><p>先选项目集，再从任务卡片进入详情；平台进度直接在任务内推进。</p></div><a href="/management?view=evidence">证据索引</a></div>
            <div class="board-summary"><span class="task-count" id="task-count">0 项任务</span><span class="status-key"><i class="status-dot active"></i>进行中</span><span class="status-key"><i class="status-dot blocked"></i>待处理</span></div>
          </div>
          <div class="project-board">
            <aside class="project-directory" aria-label="项目集目录"><div class="directory-head"><span>项目集目录</span><small>按业务线归档</small></div><div class="project-directory-list" id="project-filter"></div></aside>
            <section class="project-workspace"><div class="workspace-head"><div><div class="section-kicker">当前项目集</div><h2 id="project-workspace-title">全部项目集</h2><p id="project-workspace-meta">选择左侧项目集查看平台树和任务。</p></div><div class="workspace-summary" id="workspace-summary" hidden aria-label="项目集统计"></div><button class="workspace-back" id="project-workspace-back" type="button" hidden>查看全部</button></div><div class="thread-grid" id="thread-grid"><div class="empty"><strong>还没有测试任务</strong>先创建项目集，再建立测试任务。</div></div></section>
          </div>
        </div>
      </section>
    </main>
  </div>
  <div class="evidence-modal" id="evidence-modal" hidden><div class="evidence-dialog"><div class="stream-head"><div class="section-head"><div><h2>任务详情与证据</h2><p>阶段、状态、适配 APP 和执行记录</p></div></div><button class="evidence-close" id="close-evidence" aria-label="关闭任务详情">×</button></div><div class="stream-body" id="stream-body"><div class="stream-empty">选择一个测试任务查看阶段、范围和证据。</div></div></div></div>
  <div class="modal-backdrop" id="modal" hidden><div class="modal modal-scroll" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><h2 id="modal-title">新建测试任务</h2><button class="close" id="close-modal" aria-label="关闭">×</button></div><form id="candidate-form"><label>主项目<select id="project-id" required></select></label><div class="form-grid"><label>测试任务标题<input id="candidate-title" placeholder="例如：CT90C-2 多客户端适配" required></label><label>版本、固件或批次（可选）<input id="candidate-version" placeholder="可填写版本、固件或批次"></label></div><label>测试负责人<input id="candidate-owner" placeholder="姓名或账号" required></label><fieldset><legend>适配端</legend><div class="app-picker" id="candidate-apps"></div></fieldset><label>关联设备<input id="candidate-devices" placeholder="多个设备用逗号分隔，例如：Pixel 9, iPhone 16" /></label><div class="form-foot"><button class="btn" type="button" id="new-project">先建主项目</button><button class="btn" type="button" id="cancel-modal">取消</button><button class="btn primary" type="submit">创建测试任务</button></div></form></div></div>
  <div class="modal-backdrop" id="project-modal" hidden><div class="modal modal-scroll" role="dialog" aria-modal="true" aria-labelledby="project-modal-title"><div class="modal-head"><h2 id="project-modal-title">新建主项目</h2><button class="close" id="close-project-modal" aria-label="关闭">×</button></div><form id="project-form"><label>项目集名称<input id="project-name" placeholder="例如：Neewer Studio" required></label><label>项目负责人<input id="project-owner" placeholder="姓名或账号" required></label><fieldset><legend>适配端</legend><div class="app-picker" id="project-apps"></div></fieldset><label>默认设备<input id="project-devices" placeholder="多个设备用逗号分隔" /></label><div class="form-foot"><button class="btn" type="button" id="cancel-project-modal">取消</button><button class="btn primary" type="submit">创建主项目</button></div></form></div></div>
  <div class="notice" id="notice" role="status" aria-live="polite" hidden><span class="notice-icon" aria-hidden="true"></span><div class="notice-copy"><strong class="notice-title">操作完成</strong><span class="notice-message"></span></div><button class="notice-close" type="button" aria-label="关闭提示">×</button></div>
  <div class="confirm-backdrop" id="confirm" hidden><div class="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-message"><div class="confirm-icon" aria-hidden="true">!</div><div class="confirm-copy"><span class="confirm-kicker">请确认操作</span><h2 id="confirm-title">确认继续？</h2><p id="confirm-message"></p></div><div class="confirm-actions"><button class="btn" type="button" id="confirm-cancel">取消</button><button class="btn danger" type="button" id="confirm-accept">确认</button></div></div></div>
  <div class="theme-panel" id="theme-panel" hidden><div class="theme-panel-head"><span class="theme-mark" id="theme-mark" aria-hidden="true"></span><div><span class="theme-kicker">当前工作台主题</span><h2 id="theme-current-name">深海测站</h2></div></div><p>主题会同步改变导航、强调色、标题和面板层次。</p><div class="theme-grid" id="theme-grid"></div></div>
  <div class="modal-backdrop" id="targets-modal" hidden><div class="modal modal-scroll" role="dialog" aria-modal="true" aria-labelledby="targets-title"><div class="modal-head"><h2 id="targets-title">适配端设置</h2><button class="close" id="close-targets" aria-label="关闭适配端设置">×</button></div><p style="padding:0 20px;color:var(--muted);font-size:12px">每个项目集按 iOS、iPadOS、Android、Android Tablet、macOS、Windows、HarmonyOS 记录覆盖范围。</p><div class="target-list" id="target-list"></div><form class="target-add" id="target-form"><div class="form-grid"><label>端名称<input id="target-name" placeholder="例如：Neewer Studio" required></label><label>端类型<select id="target-kind"><option value="app">APP</option><option value="pc">PC</option></select></label></div><label>平台<div class="custom-select" id="target-platform-select"><input type="hidden" id="target-platform" value="android"><button type="button" class="custom-select-trigger">Android</button><div class="custom-select-menu"></div></div></label><div class="form-foot"><button class="btn" type="button" id="reset-targets">恢复默认</button><button class="btn primary" type="submit">新增适配端</button></div></form></div></div>
  <script${nonceAttribute}>
    (() => {
      const initial = ${initialJson}; const uiConfig = ${uiConfigJson}; let board = initial; let selectedId = ''; let projectFilter = 'all';
      const platformLabel = value => uiConfig.platformLabels[value] || value;
      const platformOrder = uiConfig.platformOrder;
      const projectGroups = uiConfig.projectGroups;
      const projectGroup = name => uiConfig.projectAliases[name] || name;
      const projectDisplayName = name => projectGroup(name);
      const targetLabel = target => (target.kind === 'app' ? 'APP' : 'PC') + ' · ' + target.name + ' · ' + platformLabel(target.platform);
      const stageLabel = value => (board?.stages || []).find(stage => stage.id === value)?.label || value;
      const stateLabels = {'to-submit':'待提测','ready-to-test':'待测试','testing':'测试中','test-paused':'已暂停','test-completed':'测试完成','test-fix-verification':'测试完成，待修复后验证','ready-for-pre-release':'可上预发布','pre-release-ready-to-test':'待测试','pre-release-testing':'测试中','pre-release-paused':'已暂停','pre-release-completed':'测试完成','pre-release-fix-verification':'测试完成，待修复后验证','ready-for-install-verification':'可上架前验证','overwrite-verification':'覆盖安装验证','review':'复核','launched':'上线'};
      const stateLabel = value => stateLabels[value] || value || '未设置';
      const statusLabel = value => ({'not-started':'未开始','on-track':'进行中','blocked':'阻塞','awaiting-review':'待评审','completed':'已完成'}[value] || value);
      const kindLabel = () => '项目任务';
      const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
      const showNotice = (message, error = false) => { const node = document.querySelector('#notice'); node.dataset.kind = error ? 'error' : 'success'; node.querySelector('.notice-title').textContent = error ? '操作未完成' : '操作完成'; node.querySelector('.notice-message').textContent = message; node.hidden = false; node.classList.remove('show'); void node.offsetWidth; node.classList.add('show'); window.clearTimeout(window.__noticeTimer); window.__noticeTimer = window.setTimeout(() => { node.hidden = true; }, 4200); };
      const closeNotice = () => { const node = document.querySelector('#notice'); node.hidden = true; window.clearTimeout(window.__noticeTimer); };
      const askConfirm = (title, message, acceptLabel = '确认') => new Promise(resolve => { const backdrop = document.querySelector('#confirm'); const accept = document.querySelector('#confirm-accept'); const cancel = document.querySelector('#confirm-cancel'); const finish = value => { backdrop.hidden = true; document.removeEventListener('keydown', onKeyDown); resolve(value); }; const onKeyDown = event => { if (event.key === 'Escape') finish(false); }; document.querySelector('#confirm-title').textContent = title; document.querySelector('#confirm-message').textContent = message; accept.textContent = acceptLabel; backdrop.hidden = false; accept.onclick = () => finish(true); cancel.onclick = () => finish(false); backdrop.onclick = event => { if (event.target === backdrop) finish(false); }; document.addEventListener('keydown', onKeyDown); accept.focus(); });
      const setButtonBusy = (button, busyLabel) => { if (!button) return; if (busyLabel) { button.dataset.idleLabel ??= button.textContent; button.textContent = busyLabel; button.disabled = true; } else { button.disabled = false; if (button.dataset.idleLabel) { button.textContent = button.dataset.idleLabel; delete button.dataset.idleLabel; } } };      const request = async (path, options = {}) => { const response = await fetch(path, {headers: {'content-type':'application/json'}, ...options}); let value = {}; try { value = await response.json(); } catch {} if (!response.ok) throw new Error(value.error || '请求失败'); return value; };
      const appShell = document.querySelector('#app-shell'); const sidebarToggle = document.querySelector('#sidebar-toggle'); const sidebarRestoreKey = 'relayhub.sidebar.restore'; let restoreExpanded = false; try { const navigationType = performance.getEntriesByType('navigation')[0]?.type; if (navigationType === 'reload') sessionStorage.removeItem(sidebarRestoreKey); restoreExpanded = navigationType !== 'reload' && sessionStorage.getItem(sidebarRestoreKey) === 'expanded'; sessionStorage.removeItem(sidebarRestoreKey); } catch {}
      const setSidebarCollapsed = collapsed => { appShell.classList.toggle('sidebar-collapsed', collapsed); sidebarToggle.setAttribute('aria-label', collapsed ? '展开侧边栏' : '折叠侧边栏'); sidebarToggle.title = collapsed ? '展开侧边栏' : '折叠侧边栏'; };
      sidebarToggle.addEventListener('click', () => setSidebarCollapsed(!appShell.classList.contains('sidebar-collapsed'))); if (restoreExpanded) setSidebarCollapsed(false); document.querySelectorAll('a[href^="/management"]').forEach(link => link.addEventListener('click', () => { try { if (appShell.classList.contains('sidebar-collapsed')) sessionStorage.removeItem(sidebarRestoreKey); else sessionStorage.setItem(sidebarRestoreKey, 'expanded'); } catch {} }));
      const THEMES = [
        ['深海测站','#1c2a30','#bd781d','#f0f2ef'], ['雾岭青松','#263a35','#b18a46','#eef3ed'], ['赤陶工坊','#3b2b2a','#c76b45','#f6eee8'],
        ['月面灰岩','#303235','#c3a56b','#f1f1ed'], ['港湾蓝图','#20384a','#6e9db1','#edf3f5'], ['麦田黄昏','#3d392d','#c58a3c','#f8f2df'],
        ['墨玉书房','#20282b','#769b88','#edf2ef'], ['珊瑚潮汐','#3c2d35','#d17a78','#faeeee'], ['松烟纸页','#2d3032','#a79673','#f5f1e7'],
        ['紫藤夜航','#292438','#b596c9','#f2eff8'], ['琥珀信标','#34291d','#d59a42','#fbf2df'], ['冰川白昼','#243b43','#75aebb','#f4f7f5'],
      ];
      const THEME_SURFACES = [
        ['#fbfbf8','#ffffff','#17242b','#6d7a82','#dbe2e3','#2a6576'], ['#f1f5f0','#fbfdf9','#1f302a','#66786d','#d4ded4','#3d7860'], ['#f8f0eb','#fffaf7','#382724','#7b6b67','#e3d5ce','#a65343'], ['#eef0f0','#fafbfa','#282d30','#687276','#d5dcdd','#4d727c'],
        ['#edf3f6','#fbfdfe','#1c303d','#627985','#d0dde3','#397286'], ['#f6f1e3','#fffdf7','#373023','#786f5a','#e4dac1','#9a6c2c'], ['#eef3ef','#fbfdfb','#202c28','#66736d','#d4dfd8','#4c7b66'], ['#f8edef','#fffafd','#3b2932','#7b6870','#e4d5dc','#a95e70'],
        ['#f4f0e6','#fffdf7','#2e3030','#77736a','#ded7c8','#777052'], ['#f1edf7','#fcfaff','#2c2536','#716a7e','#dcd3e8','#76629c'], ['#f8f0df','#fffaf0','#36291c','#786c5a','#e6d7b8','#a66f28'], ['#edf5f5','#fbfefe','#20343a','#627a7d','#d1e0e0','#467c86'],
      ];
      const applyTheme = (index, announce = true) => { const safeIndex = Number.isInteger(index) && index >= 0 && index < THEMES.length ? index : 0; const theme = THEMES[safeIndex] || THEMES[0]; const surfaces = THEME_SURFACES[safeIndex] || THEME_SURFACES[0]; const vars = ['--paper','--panel','--ink','--muted','--line','--blue']; document.documentElement.style.setProperty('--nav', theme[1]); document.documentElement.style.setProperty('--accent', theme[2]); document.documentElement.style.setProperty('--mist', theme[3]); document.documentElement.style.setProperty('--theme-primary', theme[2]); document.documentElement.style.setProperty('--theme-secondary', theme[1]); document.documentElement.style.setProperty('--theme-accent-ink', theme[2]); surfaces.forEach((value, itemIndex) => document.documentElement.style.setProperty(vars[itemIndex], value)); document.documentElement.style.setProperty('--blue-pale', theme[3]); document.documentElement.style.setProperty('--nav-muted', surfaces[3]); document.documentElement.dataset.theme = String(safeIndex); localStorage.setItem('relayhub.theme', String(safeIndex)); document.querySelectorAll('.theme-option').forEach((node, itemIndex) => node.classList.toggle('selected', itemIndex === safeIndex)); document.querySelector('#theme-current-name').textContent = theme[0]; document.querySelector('#theme-current-label').textContent = theme[0]; document.querySelector('#theme-mark').style.setProperty('--theme-primary', theme[2]); document.querySelector('#theme-mark').style.setProperty('--theme-secondary', theme[1]); if (announce) showNotice('已切换到「' + theme[0] + '」'); };
      const renderThemes = () => { const grid = document.querySelector('#theme-grid'); grid.innerHTML = THEMES.map((theme, index) => '<button class="theme-option" data-theme-index="' + index + '"><span class="theme-swatch" style="--swatch:linear-gradient(90deg,' + theme[1] + ' 0 58%,' + theme[2] + ' 58% 100%)"><span class="theme-option-icon" style="--icon-bg:' + theme[1] + ';--icon-accent:' + theme[2] + '" aria-hidden="true"></span></span><strong>' + theme[0] + '</strong><small>' + (index === 0 ? '深色导航 · 琥珀强调' : '导航、强调色与面板层次') + '</small></button>').join(''); grid.querySelectorAll('[data-theme-index]').forEach(button => button.addEventListener('click', () => { applyTheme(Number(button.dataset.themeIndex)); document.querySelector('#theme-panel').hidden = true; })); };
      const currentCandidate = () => board.candidates.find(value => value.id === selectedId) || board.candidates[0];
      const progressClasses = item => board.stages.map(stage => item.stages[stage.id]?.status === 'passed' ? 'passed' : item.stages[stage.id]?.status === 'blocked' ? 'blocked' : item.stages[stage.id]?.status === 'in-progress' ? 'active' : '');
      const coverage = () => { const candidates = board.candidates; if (!candidates.length) return null; const total = candidates.length * board.stages.length; const done = candidates.reduce((sum, item) => sum + progressClasses(item).filter(value => value === 'passed').length, 0); return Math.round(done / total * 100); };
      const renderHero = () => { const value = coverage(); document.querySelector('#coverage-value').textContent = value === null ? '—' : value + '%'; document.querySelector('#coverage-line').style.setProperty('--coverage', (value || 0) + '%'); document.querySelector('#hero-active').textContent = board.metrics.activeCandidates; document.querySelector('#hero-blocked').textContent = board.metrics.blockedCandidates; document.querySelector('#hero-evidence').textContent = board.evidence.length; document.querySelector('#track-labels').innerHTML = board.stages.map(stage => '<span>' + esc(stage.shortLabel) + '</span>').join(''); const item = currentCandidate(); document.querySelector('#stage-ladder').innerHTML = board.stages.map(stage => '<i class="' + (item ? (item.stages[stage.id]?.status === 'passed' ? 'passed' : item.stages[stage.id]?.status === 'blocked' ? 'blocked' : item.stages[stage.id]?.status === 'in-progress' ? 'active' : '') : '') + '" title="' + esc(stage.label) + '"></i>').join(''); };
      const openEvidence = () => { document.querySelector('#evidence-modal').hidden = false; };
      const closeEvidence = () => { document.querySelector('#evidence-modal').hidden = true; };
      const renderQueue = () => { const queue = board.candidates.filter(item => item.status === 'blocked' || item.status === 'awaiting-review').slice(0, 4); document.querySelector('#queue-list').innerHTML = queue.length ? queue.map(item => '<button class="queue-item ' + esc(item.status) + '" data-id="' + esc(item.id) + '"><strong>' + esc(item.title) + '</strong><span>' + esc(stateLabel(item.currentState)) + ' · ' + esc(stageLabel(item.currentStage)) + '</span></button>').join('') : '<div class="queue-empty">暂无阻塞或待评审任务</div>'; document.querySelectorAll('.queue-item[data-id]').forEach(button => button.addEventListener('click', () => { selectedId = button.dataset.id; render(); openEvidence(); })); };
      const projectFor = item => board.projects.find(value => value.id === item.projectId);
      const groupFor = item => projectGroup(projectFor(item)?.name || item.projectId || '未归档项目');
      const availableProjectGroups = () => { const projectNames = board.projects.map(project => projectGroup(project.name)); const candidateNames = board.candidates.map(groupFor); return [...new Set([...projectNames, ...candidateNames])]; }; const projectIdsForGroups = groups => groups.flatMap(group => board.projects.filter(project => projectGroup(project.name) === group).map(project => project.id));
      const projectItems = name => board.candidates.filter(item => groupFor(item) === name);
      const projectStats = items => { const completed = items.filter(item => item.status === 'completed').length; const pending = items.filter(item => item.status === 'blocked' || item.status === 'awaiting-review').length; const active = items.length - completed - pending; const total = items.length * board.stages.length; const passed = items.reduce((sum, item) => sum + progressClasses(item).filter(value => value === 'passed').length, 0); return {completed, pending, active, progress: total ? Math.round(passed / total * 100) : 0}; };
      const platformsFor = item => { const values = item.linkedTargets.map(id => board.targets.find(target => target.id === id)?.platform).filter(value => value && (platformOrder.includes(value) || value === 'custom')); return [...new Set(values.length ? values : ['custom'])]; };
      const selectProject = name => { projectFilter = name; renderProjectFilters(); renderThreads(); };
      const wireProjectDrag = root => { const items = [...root.querySelectorAll('[data-project-drag]')]; let draggedId = ''; let justDragged = false; const clear = () => items.forEach(item => item.classList.remove('dragging', 'drop-target')); items.forEach(item => { item.setAttribute('aria-grabbed', 'false'); item.addEventListener('dragstart', event => { draggedId = item.dataset.projectDrag || ''; if (!draggedId) return; justDragged = true; item.setAttribute('aria-grabbed', 'true'); item.classList.add('dragging'); event.dataTransfer?.setData('text/plain', draggedId); if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'; }); item.addEventListener('dragover', event => { if (!draggedId || draggedId === item.dataset.projectDrag) return; event.preventDefault(); clear(); item.classList.add('drop-target'); }); item.addEventListener('drop', async event => { event.preventDefault(); const targetId = item.dataset.projectDrag || ''; if (!draggedId || !targetId || draggedId === targetId) return; const groups = [...root.querySelectorAll('[data-project-drag]')].map(value => value.dataset.projectDrag).filter(Boolean); const from = groups.indexOf(draggedId); const to = groups.indexOf(targetId); if (from < 0 || to < 0) return; groups.splice(from, 1); groups.splice(to, 0, draggedId); const ids = projectIdsForGroups(groups); if (!ids.length) return; clear(); try { await request('/api/v1/management/projects/order', {method:'PATCH', body: JSON.stringify({ids})}); await refresh(); showNotice('项目集顺序已保存。'); } catch (error) { showNotice(error.message, true); await refresh(); } }); item.addEventListener('dragend', () => { clear(); item.setAttribute('aria-grabbed', 'false'); window.setTimeout(() => { justDragged = false; }, 0); }); item.addEventListener('click', event => { if (justDragged) { event.preventDefault(); event.stopPropagation(); justDragged = false; } }); }); };
      const renderProjectFilters = () => { const node = document.querySelector('#project-filter'); if (!node) return; const available = availableProjectGroups(); if (projectFilter !== 'all' && !available.includes(projectFilter)) projectFilter = 'all'; const directoryItem = (name, label, items) => { const stats = projectStats(items); const draggable = name === 'all' ? '' : ' draggable="true" data-project-drag="' + esc(name) + '"'; return '<button class="project-filter-item ' + (projectFilter === name ? 'active' : '') + '" data-project-filter="' + esc(name) + '"' + draggable + '><strong>' + esc(label) + '</strong><span class="tab-count">' + items.length + '</span><small>' + (stats.pending ? stats.pending + ' 项待处理' : stats.completed === items.length && items.length ? '全部完成' : stats.active + ' 项进行中') + '</small><span class="directory-bar"><i class="' + (stats.pending ? 'warn' : '') + '" style="width:' + stats.progress + '%"></i></span></button>'; }; node.innerHTML = [directoryItem('all', '全部项目集', board.candidates), ...available.map(name => directoryItem(name, name, projectItems(name)))].join(''); node.querySelectorAll('[data-project-filter]').forEach(button => button.addEventListener('click', event => { if (event.defaultPrevented) return; selectProject(button.dataset.projectFilter || 'all'); })); wireProjectDrag(node); const back = document.querySelector('#project-workspace-back'); if (back) { back.hidden = projectFilter === 'all'; back.onclick = () => selectProject('all'); }; };
      const renderProjectSummary = (name, items) => { const stats = projectStats(items); const platforms = [...new Set(items.flatMap(platformsFor))].map(platform => platform === 'custom' ? '未指定' : platformLabel(platform)); return '<button class="project-summary-card" draggable="true" data-project-drag="' + esc(name) + '" data-project-summary="' + esc(name) + '"><header><strong>' + esc(name) + '</strong><span>' + items.length + ' 项</span></header><p>' + (stats.pending ? stats.pending + ' 项待处理 · ' : '') + (stats.active ? stats.active + ' 项进行中 · ' : '') + (stats.completed ? stats.completed + ' 项已完成' : '等待执行') + '</p><div class="summary-status"><span>完成度 <b>' + stats.progress + '%</b></span><span>平台 <b>' + platforms.length + '</b></span></div><div class="summary-platforms">' + platforms.map(platform => '<span>' + esc(platform) + '</span>').join('') + '</div><div class="summary-bar"><i class="' + (stats.pending ? 'warn' : '') + '" style="--progress:' + stats.progress + '%"></i></div></button>'; };
      const targetFor = (item, targetId) => board.targets.find(target => target.id === targetId);
      const targetsForItem = item => item.linkedTargets.map(targetId => targetFor(item, targetId)).filter(Boolean).sort((left, right) => (platformOrder.indexOf(left.platform) - platformOrder.indexOf(right.platform)) || left.name.localeCompare(right.name));
      const targetProgressFor = (item, targetId) => item.targetProgress?.[targetId] || {currentStage: item.currentStage, currentState: item.currentState, status: item.status, stages: item.stages, blockers: item.blockers || []};
      const targetProgressPercent = progress => { const values = board.stages.map(stage => progress.stages?.[stage.id]?.status); return values.length ? Math.round(values.filter(status => status === 'passed').length / values.length * 100) : 0; };
      const wireTaskDrag = (root, projectId) => { const cards = [...root.querySelectorAll('[data-task-id]')]; let draggedId = ''; const clear = () => cards.forEach(card => card.classList.remove('dragging', 'drop-target')); cards.forEach(card => { card.setAttribute('aria-grabbed', 'false'); card.addEventListener('dragstart', event => { draggedId = card.dataset.taskId || ''; card.setAttribute('aria-grabbed', 'true'); card.classList.add('dragging'); event.dataTransfer?.setData('text/plain', draggedId); if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'; }); card.addEventListener('dragover', event => { if (!draggedId || draggedId === card.dataset.taskId) return; event.preventDefault(); clear(); card.classList.add('drop-target'); }); card.addEventListener('drop', async event => { event.preventDefault(); const targetId = card.dataset.taskId || ''; if (!draggedId || !targetId || draggedId === targetId) return; const ids = [...root.querySelectorAll('[data-task-id]')].map(value => value.dataset.taskId).filter(Boolean); const from = ids.indexOf(draggedId); const to = ids.indexOf(targetId); if (from < 0 || to < 0) return; ids.splice(from, 1); ids.splice(to, 0, draggedId); clear(); try { await request('/api/v1/management/tasks/order', {method:'PATCH', body: JSON.stringify({projectId, ids})}); await refresh(); showNotice('任务顺序已保存。'); } catch (error) { showNotice(error.message, true); await refresh(); } }); card.addEventListener('dragend', () => { clear(); card.setAttribute('aria-grabbed', 'false'); }); }); };
      const renderThreads = () => { const title = document.querySelector('#project-workspace-title'); const meta = document.querySelector('#project-workspace-meta'); const workspace = document.querySelector('.project-workspace'); const summary = document.querySelector('#workspace-summary'); const node = document.querySelector('#thread-grid'); const count = document.querySelector('#task-count'); const list = projectFilter === 'all' ? board.candidates : projectItems(projectFilter); workspace?.classList.toggle('is-summary', projectFilter === 'all'); if (summary) { summary.hidden = true; summary.innerHTML = ''; } if (count) count.textContent = list.length + ' 项任务'; if (!list.length) { if (title) title.textContent = projectFilter === 'all' ? '全部项目集' : projectFilter; if (meta) meta.textContent = '这个项目集还没有测试任务。'; node.innerHTML = '<div class="empty"><strong>还没有测试任务</strong>创建任务后，这里会展示任务卡片。</div>'; return; } const allGroups = projectFilter === 'all' ? availableProjectGroups() : [projectFilter]; if (projectFilter === 'all') { if (title) title.textContent = '全部项目集'; if (meta) meta.textContent = '拖动项目集卡片或左侧目录即可调整顺序。'; node.innerHTML = '<div class="project-summary-grid">' + allGroups.map(name => renderProjectSummary(name, projectItems(name))).join('') + '</div>'; node.querySelectorAll('[data-project-summary]').forEach(button => button.addEventListener('click', event => { if (event.defaultPrevented) return; selectProject(button.dataset.projectSummary || 'all'); })); wireProjectDrag(node); return; } const stats = projectStats(list); const platformNames = [...new Set(list.flatMap(platformsFor))]; if (summary) { summary.innerHTML = '<div class="workspace-stat"><strong>' + list.length + '</strong><span>任务总数</span></div><div class="workspace-stat"><strong>' + stats.active + '</strong><span>进行中</span></div><div class="workspace-stat"><strong>' + stats.pending + '</strong><span>待处理</span></div><div class="workspace-stat"><strong>' + stats.progress + '%</strong><span>整体完成度</span></div>'; summary.hidden = false; } if (title) title.textContent = projectFilter; if (meta) meta.textContent = list.length + ' 项任务 · ' + platformNames.length + ' 个适配平台 · 拖动卡片可调整任务顺序'; const row = item => { const progress = progressClasses(item); const statusClass = item.status === 'blocked' ? 'blocked' : item.status === 'awaiting-review' ? 'awaiting-review' : ''; const targets = targetsForItem(item); const chips = targets.length ? targets.map(target => { const targetProgress = targetProgressFor(item, target.id); const percent = targetProgressPercent(targetProgress); return '<button type="button" class="task-platform-chip ' + (targetProgress.status || '') + '" data-platform-advance="' + esc(target.id) + '" aria-label="推进 ' + esc(platformLabel(target.platform)) + '" title="推进 ' + esc(target.name + ' · ' + platformLabel(target.platform)) + '"><span class="platform-chip-mark">' + esc(platformLabel(target.platform).slice(0, 2)) + '</span><span class="platform-chip-copy"><strong>' + esc(platformLabel(target.platform)) + '</strong><small>' + esc(stateLabel(targetProgress.currentState)) + '</small></span><span class="platform-chip-bar"><i style="--platform-progress:' + percent + '%"></i></span></button>'; }).join('') : '<span class="task-platform-empty">未选择适配端</span>'; return '<article class="task-card ' + statusClass + (item.id === selectedId ? ' selected' : '') + '" draggable="true" data-task-id="' + esc(item.id) + '"><div class="task-card-glow"></div><div class="task-card-head"><div class="task-card-kind"><span class="drag-grip" aria-hidden="true"></span><span class="thread-kind">' + esc(kindLabel(item.kind)) + '</span></div><span class="thread-status ' + statusClass + '">' + esc(statusLabel(item.status)) + '</span></div><button type="button" class="task-card-open" data-task-open="' + esc(item.id) + '"><h3>' + esc(item.title) + '</h3><span class="task-card-version">' + esc(item.version || '未填写版本') + '</span></button><div class="task-card-facts"><span><small>当前阶段</small><strong>' + esc(stateLabel(item.currentState)) + '</strong></span><span><small>负责人</small><strong>' + esc(item.owner || '未分配') + '</strong></span><span><small>证据</small><strong>' + esc(String(item.evidenceCount || 0)) + ' 份</strong></span></div><div class="task-platforms"><div class="task-platforms-head"><span>适配平台</span><small>点击平台推进</small></div><div class="task-platform-chips">' + chips + '</div></div><div class="task-card-foot"><div class="task-card-progress" aria-label="整体流程进度">' + progress.map(value => '<i class="' + value + '"></i>').join('') + '</div><span>' + esc(stageLabel(item.currentStage)) + '</span></div></article>'; }; node.innerHTML = '<div class="task-card-grid">' + list.map(row).join('') + '</div>'; wireTaskDrag(node.querySelector('.task-card-grid'), projectFor(list[0])?.id || ''); node.querySelectorAll('[data-task-open]').forEach(button => button.addEventListener('click', () => { selectedId = button.dataset.taskOpen; render(); openEvidence(); })); node.querySelectorAll('[data-platform-advance]').forEach(button => button.addEventListener('click', async event => { event.stopPropagation(); const targetId = button.dataset.platformAdvance; if (!targetId) return; button.disabled = true; button.classList.add('is-loading'); try { await request('/api/v1/management/tasks/' + encodeURIComponent(button.closest('[data-task-id]')?.dataset.taskId || '') + '/advance', {method:'POST', body: JSON.stringify({targetId})}); await refresh(); showNotice('平台进度已推进。'); } catch (error) { showNotice(error.message, true); } finally { button.disabled = false; button.classList.remove('is-loading'); } })); };
      const renderStream = () => { const item = currentCandidate(); const body = document.querySelector('#stream-body'); if (!item) { body.innerHTML = '<div class="stream-empty">选择一个测试任务查看阶段、范围和证据。</div>'; return; } const project = board.projects.find(value => value.id === item.projectId); const evidence = board.evidence.filter(value => value.candidateId === item.id).slice(0, 6); body.innerHTML = '<div class="stream-focus"><div class="kicker">' + esc(kindLabel(item.kind)) + ' · ' + esc(project?.name || item.projectId) + '</div><h3>' + esc(item.title) + '</h3><div class="version">' + esc(item.version) + ' · ' + esc(item.owner) + '</div></div><div class="stream-list">' + board.stages.filter(stage => item.stages[stage.id]?.status === 'passed' || stage.id === item.currentStage).slice(-4).reverse().map(stage => '<div class="stream-item"><div><strong>' + esc(stage.label) + '</strong><small>' + esc(item.stages[stage.id]?.status === 'passed' ? '阶段已完成' : '当前阶段') + '</small></div></div>').join('') + (evidence.length ? evidence.map(value => '<div class="stream-item"><div><strong>' + esc(value.title) + '</strong><small>' + esc(stageLabel(value.stage)) + ' · 证据</small></div></div>').join('') : '') + '</div><div class="detail-actions"><button class="btn primary" id="advance-stage">推进流程状态</button><div class="evidence-entry"><input id="evidence-title" placeholder="登记日志或测试记录" aria-label="证据标题"><button class="btn" id="add-evidence">登记证据</button></div></div>'; const advance = document.querySelector('#advance-stage'); advance.addEventListener('click', async event => { const button = event.currentTarget; setButtonBusy(button, '推进中…'); try { await request('/api/v1/management/tasks/' + encodeURIComponent(item.id) + '/advance', {method:'POST', body: JSON.stringify({})}); await refresh(); showNotice('测试阶段已推进。'); } catch (error) { showNotice(error.message, true); } finally { setButtonBusy(button); } }); const addEvidence = document.querySelector('#add-evidence'); addEvidence.addEventListener('click', async event => { const input = document.querySelector('#evidence-title'); if (!input.value.trim()) { showNotice('请先填写证据标题', true); input.focus(); return; } const button = event.currentTarget; setButtonBusy(button, '登记中…'); try { await request('/api/v1/management/tasks/' + encodeURIComponent(item.id) + '/evidence', {method:'POST', body: JSON.stringify({kind:'document', title: input.value.trim()})}); await refresh(); showNotice('证据已登记。'); } catch (error) { showNotice(error.message, true); } finally { setButtonBusy(button); } }); };      const renderControls = () => { const item = currentCandidate(); const body = document.querySelector('#stream-body'); if (!item || body.querySelector('.control-grid')) return; const stateOptions = Object.entries(stateLabels).map(([state, label]) => '<option value="' + state + '"' + (state === item.currentState ? ' selected' : '') + '>' + label + '</option>').join(''); const stageOptions = board.stages.map(stage => '<option value="' + esc(stage.id) + '"' + (stage.id === item.currentStage ? ' selected' : '') + '>' + esc(stage.label) + '</option>').join(''); const statusOptions = ['not-started','on-track','awaiting-review','blocked','completed'].map(status => '<option value="' + status + '"' + (status === item.status ? ' selected' : '') + '>' + esc(statusLabel(status)) + '</option>').join(''); body.querySelector('.stream-focus').insertAdjacentHTML('afterend', '<div class="control-grid"><label>流程状态<select id="task-state">' + stateOptions + '</select></label><label>任务状态<select id="task-status">' + statusOptions + '</select></label><label>当前阶段<select id="task-stage">' + stageOptions + '</select></label></div><label class="control-blocker">阻塞说明<input id="task-blockers" value="' + esc(item.blockers.join('；')) + '" placeholder="无阻塞时留空"></label><fieldset class="detail-apps-field"><legend>适配端</legend><div class="app-picker" id="detail-apps"></div></fieldset>'); renderTargetPicker('detail-apps', item.linkedTargets, targetsForProject(item.projectId)); body.querySelector('#save-state')?.remove(); body.querySelector('.detail-actions').insertAdjacentHTML('afterbegin', '<button class="btn primary" id="save-state">保存任务状态</button>'); body.querySelector('#save-state').addEventListener('click', async event => { const button = event.currentTarget; setButtonBusy(button, '保存中…'); try { await request('/api/v1/management/tasks/' + encodeURIComponent(item.id), {method:'PATCH', body: JSON.stringify({currentState: document.querySelector('#task-state').value, status: document.querySelector('#task-status').value, currentStage: document.querySelector('#task-stage').value, blockers: document.querySelector('#task-blockers').value.split('；').map(value => value.trim()).filter(Boolean), linkedTargets: selectedValues('detail-apps')})}); await refresh(); showNotice('任务状态已保存。'); } catch (error) { showNotice(error.message, true); } finally { setButtonBusy(button); } }); };      const render = () => { renderHero(); renderQueue(); renderProjectFilters(); renderThreads(); renderStream(); renderControls(); };
      const selectedValues = id => [...document.querySelectorAll('#' + id + ' input:checked')].map(input => input.value);
      const targetsForProject = projectId => { const project = board.projects.find(value => value.id === projectId); const allowed = new Set(project?.targets || []); return board.targets.filter(target => target.enabled && allowed.has(target.id)); }; const renderTargetPicker = (id, selected = [], scope = board.targets) => { const node = document.querySelector('#' + id); node.innerHTML = scope.filter(target => target.enabled).map(target => '<label class="app-choice"><input type="checkbox" value="' + esc(target.id) + '"' + (selected.includes(target.id) ? ' checked' : '') + '><span>' + esc(targetLabel(target)) + '</span></label>').join(''); };
      const renderTargetSettings = () => { const node = document.querySelector('#target-list'); node.innerHTML = board.targets.map(target => '<div class="target-row"><strong>' + esc(target.name) + '</strong><small>' + esc((target.kind === 'app' ? 'APP' : 'PC') + ' · ' + platformLabel(target.platform)) + '</small><button type="button" data-target-toggle="' + esc(target.id) + '">' + (target.enabled ? '停用' : '启用') + '</button></div>').join(''); node.querySelectorAll('[data-target-toggle]').forEach(button => button.addEventListener('click', async () => { const target = board.targets.find(value => value.id === button.dataset.targetToggle); if (!target) return; const targets = board.targets.map(value => value.id === target.id ? {...value, enabled: !value.enabled} : value); await saveTargets(targets, button, target.enabled ? '适配端已停用' : '适配端已启用', '更新中…'); })); };
      const saveTargets = async (targets, trigger, message = '适配端设置已保存', busyLabel = '保存中…') => { setButtonBusy(trigger, busyLabel); try { await request('/api/v1/management/targets', {method:'PATCH', body: JSON.stringify({targets})}); board.targets = targets; renderTargetSettings(); renderTargetPicker('project-apps'); fillProjects(); showNotice(message); return true; } catch (error) { showNotice(error.message, true); return false; } finally { setButtonBusy(trigger); } };      const fillProjects = () => { const select = document.querySelector('#project-id'); select.innerHTML = board.projects.length ? board.projects.map(project => '<option value="' + esc(project.id) + '">' + esc(projectDisplayName(project.name)) + '</option>').join('') : '<option value="">暂无项目集，请先创建</option>'; const project = board.projects.find(value => value.id === select.value); renderTargetPicker('candidate-apps', project?.targets || [], targetsForProject(project?.id)); };
      const refresh = async () => { board = await request('/api/v1/management/board'); render(); fillProjects(); renderTargetSettings(); };
      const openModal = () => { fillProjects(); document.querySelector('#modal').hidden = false; document.querySelector('#candidate-title').focus(); };
      const closeModal = () => { document.querySelector('#modal').hidden = true; };
      const openProjectModal = () => { document.querySelector('#project-modal').hidden = false; document.querySelector('#project-name').focus(); };
      const closeProjectModal = () => { document.querySelector('#project-modal').hidden = true; };
      const currentView = new URLSearchParams(window.location.search).get('view') || 'overview'; document.querySelectorAll('nav a[data-view]').forEach(link => link.classList.toggle('active', link.dataset.view === currentView));
      renderThemes(); try { applyTheme(Number(localStorage.getItem('relayhub.theme') || 0), false); } catch { applyTheme(0, false); }
      document.querySelector('.notice-close').addEventListener('click', closeNotice);
      document.querySelector('#theme-trigger').addEventListener('click', event => { event.stopPropagation(); document.querySelector('#theme-panel').hidden = !document.querySelector('#theme-panel').hidden; }); document.addEventListener('click', event => { if (!event.target.closest('#theme-panel') && !event.target.closest('#theme-trigger')) document.querySelector('#theme-panel').hidden = true; });
      document.querySelector('#close-targets')?.addEventListener('click', () => { document.querySelector('#targets-modal').hidden = true; });
      const targetPlatformOptions = [['android','Android'],['ios','iOS'],['android-tablet','Android Tablet'],['ipados','iPadOS'],['harmonyos','HarmonyOS'],['windows','Windows'],['macos','macOS'],['custom','自定义']]; const targetPlatformRoot = document.querySelector('#target-platform-select'); const targetPlatformInput = document.querySelector('#target-platform'); const targetPlatformTrigger = targetPlatformRoot?.querySelector('.custom-select-trigger'); const targetPlatformMenu = targetPlatformRoot?.querySelector('.custom-select-menu'); if (targetPlatformRoot && targetPlatformInput && targetPlatformTrigger && targetPlatformMenu) { targetPlatformMenu.innerHTML = targetPlatformOptions.map(([value, label]) => '<button type="button" class="custom-select-option" data-value="' + value + '">' + label + '</button>').join(''); targetPlatformTrigger.addEventListener('click', event => { event.stopPropagation(); targetPlatformRoot.classList.toggle('open'); }); targetPlatformMenu.querySelectorAll('.custom-select-option').forEach(option => option.addEventListener('click', () => { targetPlatformInput.value = option.dataset.value; targetPlatformTrigger.textContent = option.textContent; targetPlatformRoot.classList.remove('open'); })); }
      document.querySelector('#target-form').addEventListener('submit', async event => { event.preventDefault(); const form = event.currentTarget; const name = document.querySelector('#target-name').value.trim(); const kind = document.querySelector('#target-kind').value; const platform = document.querySelector('#target-platform').value; if (!name) { showNotice('请输入适配端名称', true); document.querySelector('#target-name').focus(); return; } const button = event.submitter || form.querySelector('button[type="submit"]'); const id = kind + '-' + platform + '-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Date.now(); if (await saveTargets([...board.targets, {id, name, kind, platform, enabled: true}], button, '适配端已添加', '添加中…')) form.reset(); });
      document.querySelector('#reset-targets').addEventListener('click', async () => { const button = document.querySelector('#reset-targets'); if (!await askConfirm('恢复默认适配端？', '将把当前适配端恢复为系统默认范围，新增的适配端会被移除。', '恢复默认')) return; const defaults = [
        ['app','Neewer Studio','android'],['app','Neewer Studio','ios'],['app','Neewer Home','android'],['app','Neewer Home','ios'],['app','Neewer Flash','android'],['app','Neewer Flash','ios'],['app','Neewer Teleprompter','android'],['app','Neewer Teleprompter','ios'],['app','NCC','android'],['app','NCC','ios'],['pc','NCC','windows'],['pc','NCC','macos'],['app','Neewer Studio','android-tablet'],['app','Neewer Studio','ipados'],['app','Neewer Home','android-tablet'],['app','Neewer Home','ipados'],['app','Neewer Flash','android-tablet'],['app','Neewer Flash','ipados'],['app','Neewer Teleprompter','android-tablet'],['app','Neewer Teleprompter','ipados'],['app','Neewer Mic','android-tablet'],['app','Neewer Mic','ipados'],['app','Neewer Studio Tablet','android-tablet'],['app','Neewer Studio Tablet','ipados'],['app','NCC','android-tablet'],['app','NCC','ipados'],['app','Neewer Studio','android-tablet'],['app','Neewer Studio','ipados'],['app','Neewer Home','android-tablet'],['app','Neewer Home','ipados'],['app','Neewer Flash','android-tablet'],['app','Neewer Flash','ipados'],['app','Neewer Teleprompter','android-tablet'],['app','Neewer Teleprompter','ipados'],['app','Neewer Mic','android-tablet'],['app','Neewer Mic','ipados'],['app','Neewer Studio Tablet','android-tablet'],['app','Neewer Studio Tablet','ipados'],['app','NCC','android-tablet'],['app','NCC','ipados'],
      ].map(([kind,name,platform]) => ({id: kind + '-' + platform + '-' + name.toLowerCase().replace(/[^a-z0-9]+/g,'-'), name, kind, platform, enabled: true})); await saveTargets(defaults, button, '已恢复默认适配端', '恢复中…'); });      document.querySelector('#today').textContent = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'short',day:'numeric'}).format(new Date());
      const refreshButton = document.querySelector('#refresh'); refreshButton.addEventListener('click', async () => { refreshButton.classList.add('is-loading'); setButtonBusy(refreshButton, '刷新中…'); try { await refresh(); showNotice('数据已刷新'); } catch (error) { showNotice(error.message, true); } finally { refreshButton.classList.remove('is-loading'); setButtonBusy(refreshButton); } });
      document.querySelector('#new-candidate').addEventListener('click', openModal); document.querySelector('#close-modal').addEventListener('click', closeModal); document.querySelector('#cancel-modal').addEventListener('click', closeModal); document.querySelector('#close-evidence').addEventListener('click', closeEvidence);
      document.querySelector('#new-project').addEventListener('click', openProjectModal); document.querySelector('#close-project-modal').addEventListener('click', closeProjectModal); document.querySelector('#cancel-project-modal').addEventListener('click', closeProjectModal);
      renderTargetPicker('project-apps'); renderTargetPicker('candidate-apps');
      document.querySelector('#project-id').addEventListener('change', event => { const project = board.projects.find(item => item.id === event.target.value); renderTargetPicker('candidate-apps', project?.targets || []); });
      document.querySelector('#project-form').addEventListener('submit', async event => { event.preventDefault(); const form = event.currentTarget; const button = event.submitter || form.querySelector('button[type="submit"]'); setButtonBusy(button, '创建中…'); try { await request('/api/v1/management/projects', {method:'POST', body: JSON.stringify({name: document.querySelector('#project-name').value, kind: 'software', owner: document.querySelector('#project-owner').value, targets: selectedValues('project-apps'), devices: document.querySelector('#project-devices').value.split(',').map(value => value.trim()).filter(Boolean)})}); form.reset(); renderTargetPicker('project-apps'); closeProjectModal(); await refresh(); showNotice('主项目已创建。'); } catch (error) { showNotice(error.message, true); } finally { setButtonBusy(button); } });
      document.querySelector('#candidate-form').addEventListener('submit', async event => { event.preventDefault(); const form = event.currentTarget; const projectId = document.querySelector('#project-id').value; if (!projectId) { showNotice('请先创建一个主项目。', true); return; } const button = event.submitter || form.querySelector('button[type="submit"]'); setButtonBusy(button, '创建中…'); try { const value = await request('/api/v1/management/tasks', {method:'POST', body: JSON.stringify({projectId, title: document.querySelector('#candidate-title').value, version: document.querySelector('#candidate-version').value, owner: document.querySelector('#candidate-owner').value, linkedTargets: selectedValues('candidate-apps'), linkedDevices: document.querySelector('#candidate-devices').value.split(',').map(value => value.trim()).filter(Boolean)})}); selectedId = value.id; closeModal(); form.reset(); renderTargetPicker('candidate-apps'); await refresh(); showNotice('测试任务已创建。'); } catch (error) { showNotice(error.message, true); } finally { setButtonBusy(button); } });      render(); refresh().catch(error => showNotice(error.message, true));
    })();
  </script>
</body>
</html>`;
}
