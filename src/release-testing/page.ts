import type { WorkflowBoard } from "./types.js";
import { NEEWER_LOGO_DATA, SECURITY_ICON_DATA } from "./assets.js";

function html(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}

export function renderReleaseTestingPage(initial?: WorkflowBoard): string {
  const initialJson = JSON.stringify(initial ?? null).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="icon" href="${SECURITY_ICON_DATA}">
  <title>测试管理平台 · RelayHub</title>
  <style>
    :root { color-scheme: light; --ink: #17242b; --muted: #6d7a82; --line: #dbe2e3; --paper: #fbfbf8; --panel: #fff; --mist: #f0f2ef; --nav: #1c2a30; --nav-muted: #8fa1a6; --accent: #bd781d; --accent-pale: #f3e4cb; --blue: #2a6576; --blue-pale: #e2eff1; --green: #397a59; --green-pale: #e4f1e8; --red: #a34b44; --red-pale: #f6e7e4; --radius: 14px; }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--paper); color: var(--ink); font: 14px/1.5 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; overflow-x: hidden; }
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
    .sidebar-toggle { position: absolute; top: 78px; right: -11px; z-index: 2; width: 22px; height: 22px; border: 1px solid #4b656b; border-radius: 50%; background: var(--nav); color: #d5e0df; font-size: 12px; line-height: 1; box-shadow: 0 4px 12px rgba(18,34,40,.16); }
    .sidebar-toggle:hover { background: #2d454d; }
    .sidebar { position: relative; min-width: 0; overflow: visible; transition: padding .22s ease; }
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
    .btn.primary { color: #fff; border-color: var(--nav); background: var(--nav); }
    .btn.primary:hover { background: #2a3d44; }
    .btn:disabled { opacity: .55; cursor: wait; }
    .btn.compact { padding: 6px 9px; font-size: 12px; }
    .hero-grid { display: grid; grid-template-columns: minmax(0, 1.45fr) minmax(280px, .55fr); gap: 16px; margin-bottom: 22px; }
    .hero { border: 1px solid var(--nav); border-radius: var(--radius); background: var(--nav); color: #f3f6f3; min-height: 286px; display: grid; grid-template-columns: minmax(0, 1fr) 42%; overflow: hidden; }
    .hero-copy { padding: 26px 28px; display: flex; flex-direction: column; justify-content: space-between; }
    .eyebrow { color: #cdb47f; font-size: 10px; letter-spacing: .15em; text-transform: uppercase; font-weight: 700; }
    h1 { font-size: clamp(30px, 4vw, 48px); letter-spacing: -.06em; line-height: 1.02; margin: 34px 0 16px; }
    h1 em { color: #e0b66d; font-style: normal; }
    .hero-copy p { margin: 0; color: #b0c0c1; max-width: 390px; }
    .hero-footer { display: flex; gap: 18px; align-items: center; color: #b0c0c1; font-size: 11px; }
    .hero-footer strong { color: #f1f4f1; font: 18px ui-monospace, SFMono-Regular, Consolas, monospace; margin-right: 4px; }
    .signal-map { border-left: 1px solid color-mix(in srgb, var(--nav) 70%, white); padding: 25px 22px 22px; display: flex; flex-direction: column; justify-content: space-between; background: var(--nav); }
    .signal-heading { display: flex; justify-content: space-between; align-items: baseline; color: #a6b6b8; font-size: 11px; }
    .signal-heading strong { color: #f0f3ef; font: 30px ui-monospace, SFMono-Regular, Consolas, monospace; letter-spacing: -.08em; }
    .signal-track { display: grid; gap: 12px; }
    .track-line { height: 2px; background: #4d5e61; position: relative; }
    .track-line::before { content: ""; position: absolute; left: 0; top: -2px; height: 6px; width: var(--coverage, 0%); background: #d5a455; }
    .track-labels { display: grid; grid-template-columns: repeat(5, 1fr); gap: 5px; }
    .track-labels span { color: #84999d; font-size: 10px; }
    .stage-ladder { display: grid; grid-template-columns: repeat(9, 1fr); gap: 5px; }
    .stage-ladder i { height: 6px; border-radius: 4px; background: #46595d; }
    .stage-ladder i.passed { background: #7eb18f; }
    .stage-ladder i.active { background: #d5a455; }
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
    .notice { position: fixed; right: 24px; bottom: 24px; z-index: 8; width: min(370px, calc(100vw - 32px)); display: grid; grid-template-columns: 30px minmax(0, 1fr) 24px; gap: 11px; align-items: start; border: 1px solid #bad1d2; background: rgba(238,247,246,.96); color: #245b64; border-radius: 14px; padding: 13px 13px 13px 12px; box-shadow: 0 18px 45px rgba(18, 34, 40, .18); backdrop-filter: blur(14px); font-size: 12px; }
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
    @keyframes notice-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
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
    .theme-trigger { width: 34px; height: 34px; display: inline-grid; place-items: center; padding: 0; font-size: 16px; }
    .theme-panel { position: fixed; top: 70px; right: 28px; z-index: 7; width: min(360px, calc(100vw - 32px)); padding: 16px; border: 1px solid var(--line); border-radius: 14px; background: rgba(255,255,255,.97); box-shadow: 0 18px 50px rgba(18,34,40,.18); }
    .theme-panel[hidden] { display: none; }
    .theme-panel h2 { margin: 0; font-size: 15px; }
    .theme-panel p { margin: 4px 0 13px; color: var(--muted); font-size: 11px; }
    .theme-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 7px; }
    .theme-option { border: 1px solid var(--line); border-radius: 8px; background: #fff; text-align: left; padding: 8px; color: var(--ink); }
    .theme-option:hover, .theme-option.selected { border-color: var(--blue); background: var(--blue-pale); }
    .theme-swatch { height: 18px; border-radius: 5px; margin-bottom: 6px; background: var(--swatch); }
    .theme-option strong { display: block; font-size: 11px; }
    .theme-option small { display: block; color: var(--muted); font-size: 9px; margin-top: 2px; }
    .target-list { display: grid; gap: 7px; margin: 14px 20px 0; }
    .target-row { display: grid; grid-template-columns: 1fr auto auto; align-items: center; gap: 8px; border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; font-size: 12px; }
    .target-row small { color: var(--muted); }
    .target-row button { border: 0; background: transparent; color: var(--muted); cursor: pointer; }
    .target-add { border-top: 1px solid var(--line); margin-top: 16px; padding-top: 16px; }
    .evidence-modal { position: fixed; inset: 0; z-index: 6; display: grid; place-items: center; padding: 22px; background: rgba(16, 29, 34, .46); }
    .evidence-modal[hidden] { display: none; }
    .evidence-dialog { width: min(760px, 100%); max-height: min(780px, 88vh); display: flex; flex-direction: column; overflow: hidden; background: var(--panel); border: 1px solid var(--line); border-radius: 16px; box-shadow: 0 24px 80px rgba(18, 34, 40, .25); }
    .evidence-dialog .stream-head { display: flex; flex: 0 0 auto; justify-content: space-between; align-items: flex-start; position: relative; z-index: 1; padding-right: 24px; background: var(--panel); }
    .evidence-dialog .stream-body { min-height: 0; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable; padding: 22px 28px 34px 24px; }
    .evidence-close { border: 0; background: #f0f3f2; color: var(--muted); border-radius: 50%; width: 30px; height: 30px; font-size: 18px; }
    @media (max-width: 1120px) { main { padding: 24px; } .hero { grid-template-columns: 1fr; } .signal-map { border-left: 0; border-top: 1px solid #3a4d52; min-height: 170px; } }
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
    .threads-head::after { content: "任务 · 主项目 · APP · 阶段 · 状态 · 覆盖"; display: block; color: var(--quiet); font-size: 10px; letter-spacing: .08em; margin-top: 12px; }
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
    .thread-table-head { display: grid; grid-template-columns: minmax(240px, 2fr) minmax(140px, 1fr) minmax(120px, .85fr) minmax(100px, .75fr) minmax(80px, .65fr) 120px; gap: 18px; padding: 9px 22px; border-top: 1px solid var(--line-soft); border-bottom: 1px solid var(--line); color: var(--quiet); background: var(--surface-alt); font-size: 10px; }
    .thread-grid { padding: 0; display: grid; gap: 0; background: var(--panel); }
    .thread-group { border-bottom: 1px solid var(--line); }
    .thread-group:last-child { border-bottom: 0; }
    .thread-group-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding: 15px 22px 9px; background: var(--panel); border-left: 3px solid var(--accent); }
    .thread-group-head strong { font-size: 12px; }
    .thread-group-head span { color: var(--muted); font-size: 10px; }
    .thread-group-list { display: grid; }
    .platform-group { border-top: 1px solid var(--line-soft); }
    .platform-group-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 7px 22px 5px; color: var(--muted); background: color-mix(in srgb, var(--surface-alt) 62%, var(--panel)); font-size: 10px; }
    .platform-group-head strong { color: var(--ink); font-size: 10px; font-weight: 700; }
    .platform-group-head span { font: 10px ui-monospace, SFMono-Regular, Consolas, monospace; }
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
      .thread-table-head, .thread { grid-template-columns: minmax(220px, 1.8fr) minmax(125px, 1fr) minmax(115px, .9fr) minmax(92px, .7fr) 86px 105px; gap: 12px; }
    }
    @media (max-width: 900px) {
      .thread-table-head { display: none; }
      .thread-group-head { padding-left: 18px; padding-right: 18px; }
      .platform-group-head, .platform-empty { padding-left: 18px; padding-right: 18px; }
      .thread { grid-template-columns: minmax(220px, 1.5fr) minmax(120px, 1fr) minmax(110px, .9fr) 88px 104px; padding-left: 18px; padding-right: 18px; gap: 10px; }
      .thread-owner { display: none; }
      .thread-progress { grid-column: 1 / -1; max-width: 320px; }
    }
    @media (max-width: 680px) {
      .board-toolbar { align-items: flex-start; flex-direction: column; gap: 8px; }
      .project-filter { width: 100%; overflow-x: auto; padding-bottom: 2px; }
      .board-summary { justify-content: flex-start; }
      .thread-group-head { padding: 13px 14px 8px; }
      .platform-group-head, .platform-empty { padding-left: 14px; padding-right: 14px; }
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
    .workspace-head { display: flex; justify-content: space-between; align-items: center; gap: 15px; padding: 18px 22px 15px; border-bottom: 1px solid var(--line); }
    .workspace-head h2 { margin: 0; font-size: 18px; letter-spacing: -.03em; }
    .workspace-head p { margin: 4px 0 0; color: var(--muted); font-size: 11px; }
    .workspace-back { border: 0; border-bottom: 1px solid var(--blue); background: transparent; color: var(--blue); padding: 3px 0; font-size: 11px; white-space: nowrap; }
    .workspace-back:hover { color: var(--accent); }
    .workspace-summary { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); gap: 8px; padding: 14px 22px 3px; }
    .workspace-stat { border: 1px solid var(--line); border-radius: 8px; padding: 9px 10px; background: var(--surface-alt); }
    .workspace-stat strong { display: block; font: 17px ui-monospace, SFMono-Regular, Consolas, monospace; letter-spacing: -.04em; }
    .workspace-stat span { color: var(--muted); font-size: 10px; }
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
    .thread-table-head { border-top: 0; }
    .thread-grid { grid-template-columns: minmax(0, 1fr); }
    .project-workspace.is-summary .thread-table-head { display: none; }
    .thread-group { border-bottom: 0; }
    .thread-group-head { display: none; }
    .platform-group { border-top: 1px solid var(--line); }
    .platform-group:first-child { border-top: 0; }
    .platform-group-head { width: 100%; border: 0; border-radius: 0; cursor: pointer; text-align: left; padding: 11px 22px; background: var(--surface-alt); }
    .platform-group-head:hover { background: #edf2ef; }
    .platform-group-head::before { content: ""; width: 6px; height: 6px; margin-right: 8px; border-right: 1px solid var(--muted); border-bottom: 1px solid var(--muted); transform: rotate(-45deg) translateY(-1px); transition: transform .16s; }
    .platform-group.is-open .platform-group-head::before { transform: rotate(45deg) translateY(-2px); }
    .platform-group-head strong { flex: 1; }
    .platform-group-head .platform-meta { display: inline-flex; align-items: center; gap: 8px; color: var(--muted); font-size: 10px; }
    .platform-group-head .platform-meta b { color: var(--red); font-weight: 650; }
    .platform-group:not(.is-open) .thread-group-list { display: none; }
    .thread { grid-template-columns: minmax(240px, 2fr) minmax(130px, 1fr) minmax(120px, .85fr) minmax(100px, .75fr) minmax(80px, .65fr) 120px; }
    .thread-group-list { padding-left: 17px; border-left: 1px solid var(--line-soft); margin-left: 24px; }
    .thread .thread-kind { color: var(--quiet); }
    @media (max-width: 960px) {
      .project-board { grid-template-columns: 214px minmax(0,1fr); }
      .project-summary-card { grid-template-columns: minmax(170px,1fr) minmax(140px,1fr) minmax(120px,.8fr); }
      .project-summary-card .summary-platforms { grid-column: 1 / span 2; }
      .project-summary-card .summary-bar { grid-column: 3; }
      .workspace-summary { grid-template-columns: repeat(2, minmax(0,1fr)); }
      .thread-table-head, .thread { grid-template-columns: minmax(200px,1.7fr) minmax(110px,1fr) minmax(110px,.9fr) 86px 105px; }
      .thread-table-head span:nth-child(4), .thread .thread-owner { display: none; }
    }
    @media (max-width: 680px) {
      .project-board { display: block; }
      .project-directory { border-right: 0; border-bottom: 1px solid var(--line); }
      .directory-head { padding: 12px 14px 9px; }
      .project-directory-list { display: flex; overflow-x: auto; padding: 8px 12px 10px; }
      .project-filter-item { min-width: 156px; }
      .workspace-head { padding: 15px 14px 13px; }
      .workspace-summary { padding: 11px 14px 2px; }
      .project-summary-grid { padding: 0 14px 16px; }
      .thread-table-head { display: none; }
      .platform-group-head { padding: 10px 14px; }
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
    .platform-group:not(.is-open) .thread-group-list { display: grid; max-height: 0; opacity: 0; overflow: hidden; transform: translateY(-5px); transition: max-height .26s ease, opacity .18s ease, transform .26s ease; }
    .platform-group.is-open .thread-group-list { max-height: 5000px; opacity: 1; transform: translateY(0); transition: max-height .34s ease, opacity .22s ease, transform .26s ease; }
    .platform-group.is-open .thread:nth-child(1) { animation: task-reveal .2s ease-out both; }
    .platform-group.is-open .thread:nth-child(2) { animation: task-reveal .2s .025s ease-out both; }
    .platform-group.is-open .thread:nth-child(3) { animation: task-reveal .2s .05s ease-out both; }
    .platform-group.is-open .thread:nth-child(4) { animation: task-reveal .2s .075s ease-out both; }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; scroll-behavior: auto !important; transition-duration: .01ms !important; }
    }
  </style>
</head>
<body>
  <div class="ambient-field" aria-hidden="true"></div>
  <div class="app-shell sidebar-collapsed" id="app-shell">
    <aside class="sidebar">
      <button class="sidebar-toggle" id="sidebar-toggle" type="button" aria-label="展开侧边栏" title="展开侧边栏">›</button>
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
      <header class="topbar"><div class="crumb">Quality lab <span>/</span> <strong>测试总览</strong></div><div class="top-actions"><span class="today">BEIJING · <span id="today">—</span></span><button class="btn theme-trigger" id="theme-trigger" aria-label="切换主题" title="切换主题">主题</button><a class="btn theme-trigger" id="settings-trigger" href="/management?view=settings" aria-label="设置" title="设置">设置</a><button class="btn" id="refresh">刷新</button><button class="btn primary" id="new-candidate">新建测试任务</button></div></header>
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
            <div class="section-head"><div><div class="section-kicker">执行工作区</div><h2>按项目集查看</h2><p>先选项目集，再展开平台和任务；任务详情与证据在下一层处理。</p></div><a href="/management?view=evidence">证据索引</a></div>
            <div class="board-summary"><span class="task-count" id="task-count">0 项任务</span><span class="status-key"><i class="status-dot active"></i>进行中</span><span class="status-key"><i class="status-dot blocked"></i>待处理</span></div>
          </div>
          <div class="project-board">
            <aside class="project-directory" aria-label="项目集目录"><div class="directory-head"><span>项目集目录</span><small>按业务线归档</small></div><div class="project-directory-list" id="project-filter"></div></aside>
            <section class="project-workspace"><div class="workspace-head"><div><div class="section-kicker">当前项目集</div><h2 id="project-workspace-title">全部项目集</h2><p id="project-workspace-meta">选择左侧项目集查看平台树和任务。</p></div><button class="workspace-back" id="project-workspace-back" type="button" hidden>查看全部</button></div><div class="thread-grid" id="thread-grid"><div class="empty"><strong>还没有测试任务</strong>先创建项目集，再建立测试任务。</div></div></section>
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
  <div class="theme-panel" id="theme-panel" hidden><h2>选择工作台主题</h2><p>主题只改变视觉氛围，任务和数据保持不变。</p><div class="theme-grid" id="theme-grid"></div></div>
  <div class="modal-backdrop" id="targets-modal" hidden><div class="modal modal-scroll" role="dialog" aria-modal="true" aria-labelledby="targets-title"><div class="modal-head"><h2 id="targets-title">适配端设置</h2><button class="close" id="close-targets" aria-label="关闭适配端设置">×</button></div><p style="padding:0 20px;color:var(--muted);font-size:12px">每个项目集按 iOS、iPadOS、Android、Android Tablet、macOS、Windows、HarmonyOS 记录覆盖范围。</p><div class="target-list" id="target-list"></div><form class="target-add" id="target-form"><div class="form-grid"><label>端名称<input id="target-name" placeholder="例如：Neewer Studio" required></label><label>端类型<select id="target-kind"><option value="app">APP</option><option value="pc">PC</option></select></label></div><label>平台<div class="custom-select" id="target-platform-select"><input type="hidden" id="target-platform" value="android"><button type="button" class="custom-select-trigger">Android</button><div class="custom-select-menu"></div></div></label><div class="form-foot"><button class="btn" type="button" id="reset-targets">恢复默认</button><button class="btn primary" type="submit">新增适配端</button></div></form></div></div>
  <script>
    (() => {
      const initial = ${initialJson}; let board = initial; let selectedId = ''; let projectFilter = 'all'; let collapsedPlatforms = new Set();
      const platformLabel = value => ({android:'Android',ios:'iOS','android-tablet':'Android Tablet',ipados:'iPadOS',windows:'Windows',macos:'macOS',harmonyos:'HarmonyOS',custom:'自定义'}[value] || value);
      const platformOrder = ['ios','ipados','android','android-tablet','macos','windows','harmonyos'];
      const projectGroups = ['Neewer Home','Neewer Studio','Neewer Flash','Neewer Mic','Neewer Teleprompter','Neewer Control Center (NCC)','Neewer Studio Tablet'];
      const projectGroup = name => ({'Neewer Control Center':'Neewer Control Center (NCC)','NCC':'Neewer Control Center (NCC)','Teleprompter':'Neewer Teleprompter','BF07':'Neewer Home'}[name] || name);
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
      const preserveScroll = action => { const left = window.scrollX; const top = window.scrollY; action(); window.scrollTo({left, top, behavior: 'instant'}); };
      const appShell = document.querySelector('#app-shell'); const sidebarToggle = document.querySelector('#sidebar-toggle'); const setSidebarCollapsed = collapsed => { appShell.classList.toggle('sidebar-collapsed', collapsed); sidebarToggle.textContent = collapsed ? '›' : '‹'; sidebarToggle.setAttribute('aria-label', collapsed ? '展开侧边栏' : '折叠侧边栏'); sidebarToggle.title = collapsed ? '展开侧边栏' : '折叠侧边栏'; };
      sidebarToggle.addEventListener('click', () => setSidebarCollapsed(!appShell.classList.contains('sidebar-collapsed')));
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
      const applyTheme = (index, announce = true) => { const theme = THEMES[index] || THEMES[0]; const surfaces = THEME_SURFACES[index] || THEME_SURFACES[0]; const vars = ['--paper','--panel','--ink','--muted','--line','--blue']; document.documentElement.style.setProperty('--nav', theme[1]); document.documentElement.style.setProperty('--accent', theme[2]); document.documentElement.style.setProperty('--mist', theme[3]); surfaces.forEach((value, itemIndex) => document.documentElement.style.setProperty(vars[itemIndex], value)); document.documentElement.style.setProperty('--blue-pale', theme[3]); document.documentElement.style.setProperty('--nav-muted', surfaces[3]); document.documentElement.dataset.theme = String(index); localStorage.setItem('relayhub.theme', String(index)); document.querySelectorAll('.theme-option').forEach((node, itemIndex) => node.classList.toggle('selected', itemIndex === index)); if (announce) showNotice('已切换到「' + theme[0] + '」'); };
      const renderThemes = () => { const grid = document.querySelector('#theme-grid'); grid.innerHTML = THEMES.map((theme, index) => '<button class="theme-option" data-theme-index="' + index + '"><span class="theme-swatch" style="--swatch:linear-gradient(90deg,' + theme[1] + ' 0 62%,' + theme[2] + ' 62% 100%)"></span><strong>' + theme[0] + '</strong><small>测试工作台</small></button>').join(''); grid.querySelectorAll('[data-theme-index]').forEach(button => button.addEventListener('click', () => { applyTheme(Number(button.dataset.themeIndex)); document.querySelector('#theme-panel').hidden = true; })); };
      const currentCandidate = () => board.candidates.find(value => value.id === selectedId) || board.candidates[0];
      const progressClasses = item => board.stages.map(stage => item.stages[stage.id]?.status === 'passed' ? 'passed' : item.stages[stage.id]?.status === 'blocked' ? 'blocked' : item.stages[stage.id]?.status === 'in-progress' ? 'active' : '');
      const coverage = () => { const candidates = board.candidates; if (!candidates.length) return null; const total = candidates.length * board.stages.length; const done = candidates.reduce((sum, item) => sum + progressClasses(item).filter(value => value === 'passed').length, 0); return Math.round(done / total * 100); };
      const renderHero = () => { const value = coverage(); document.querySelector('#coverage-value').textContent = value === null ? '—' : value + '%'; document.querySelector('#coverage-line').style.setProperty('--coverage', (value || 0) + '%'); document.querySelector('#hero-active').textContent = board.metrics.activeCandidates; document.querySelector('#hero-blocked').textContent = board.metrics.blockedCandidates; document.querySelector('#hero-evidence').textContent = board.evidence.length; document.querySelector('#track-labels').innerHTML = board.stages.map(stage => '<span>' + esc(stage.shortLabel) + '</span>').join(''); const item = currentCandidate(); document.querySelector('#stage-ladder').innerHTML = board.stages.map(stage => '<i class="' + (item ? (item.stages[stage.id]?.status === 'passed' ? 'passed' : item.stages[stage.id]?.status === 'blocked' ? 'blocked' : item.stages[stage.id]?.status === 'in-progress' ? 'active' : '') : '') + '" title="' + esc(stage.label) + '"></i>').join(''); };
      const openEvidence = () => { document.querySelector('#evidence-modal').hidden = false; };
      const closeEvidence = () => { document.querySelector('#evidence-modal').hidden = true; };
      const renderQueue = () => { const queue = board.candidates.filter(item => item.status === 'blocked' || item.status === 'awaiting-review').slice(0, 4); document.querySelector('#queue-list').innerHTML = queue.length ? queue.map(item => '<button class="queue-item ' + esc(item.status) + '" data-id="' + esc(item.id) + '"><strong>' + esc(item.title) + '</strong><span>' + esc(stateLabel(item.currentState)) + ' · ' + esc(stageLabel(item.currentStage)) + '</span></button>').join('') : '<div class="queue-empty">暂无阻塞或待评审任务</div>'; document.querySelectorAll('.queue-item[data-id]').forEach(button => button.addEventListener('click', () => { const left = window.scrollX; const top = window.scrollY; selectedId = button.dataset.id; render(); window.scrollTo({left, top, behavior: 'instant'}); openEvidence(); })); };
      const projectFor = item => board.projects.find(value => value.id === item.projectId);
      const groupFor = item => projectGroup(projectFor(item)?.name || item.projectId || '未归档项目');
      const availableProjectGroups = () => { const known = projectGroups.filter(name => board.candidates.some(item => groupFor(item) === name)); const extras = [...new Set(board.candidates.map(groupFor).filter(name => !projectGroups.includes(name)))]; return [...known, ...extras]; };
      const projectItems = name => board.candidates.filter(item => groupFor(item) === name);
      const projectStats = items => { const completed = items.filter(item => item.status === 'completed').length; const pending = items.filter(item => item.status === 'blocked' || item.status === 'awaiting-review').length; const active = items.length - completed - pending; const total = items.length * board.stages.length; const passed = items.reduce((sum, item) => sum + progressClasses(item).filter(value => value === 'passed').length, 0); return {completed, pending, active, progress: total ? Math.round(passed / total * 100) : 0}; };
      const platformsFor = item => { const values = item.linkedTargets.map(id => board.targets.find(target => target.id === id)?.platform).filter(value => value && (platformOrder.includes(value) || value === 'custom')); return [...new Set(values.length ? values : ['custom'])]; };
      const selectProject = name => { preserveScroll(() => { projectFilter = name; renderProjectFilters(); renderThreads(); }); };
      const renderProjectFilters = () => { const node = document.querySelector('#project-filter'); if (!node) return; const available = availableProjectGroups(); if (projectFilter !== 'all' && !available.includes(projectFilter)) projectFilter = 'all'; const directoryItem = (name, label, items) => { const stats = projectStats(items); return '<button class="project-filter-item ' + (projectFilter === name ? 'active' : '') + '" data-project-filter="' + esc(name) + '"><strong>' + esc(label) + '</strong><span class="tab-count">' + items.length + '</span><small>' + (stats.pending ? stats.pending + ' 项待处理' : stats.completed === items.length && items.length ? '全部完成' : stats.active + ' 项进行中') + '</small><span class="directory-bar"><i class="' + (stats.pending ? 'warn' : '') + '" style="width:' + stats.progress + '%"></i></span></button>'; }; node.innerHTML = [directoryItem('all', '全部项目集', board.candidates), ...available.map(name => directoryItem(name, name, projectItems(name)))].join(''); node.querySelectorAll('[data-project-filter]').forEach(button => button.addEventListener('click', () => selectProject(button.dataset.projectFilter || 'all'))); const back = document.querySelector('#project-workspace-back'); if (back) { back.hidden = projectFilter === 'all'; back.onclick = () => selectProject('all'); }; };
      const renderProjectSummary = (name, items) => { const stats = projectStats(items); const platforms = [...new Set(items.flatMap(platformsFor))].map(platform => platform === 'custom' ? '未指定' : platformLabel(platform)); return '<button class="project-summary-card" data-project-summary="' + esc(name) + '"><header><strong>' + esc(name) + '</strong><span>' + items.length + ' 项</span></header><p>' + (stats.pending ? stats.pending + ' 项待处理 · ' : '') + (stats.active ? stats.active + ' 项进行中 · ' : '') + (stats.completed ? stats.completed + ' 项已完成' : '等待执行') + '</p><div class="summary-status"><span>完成度 <b>' + stats.progress + '%</b></span><span>平台 <b>' + platforms.length + '</b></span></div><div class="summary-platforms">' + platforms.map(platform => '<span>' + esc(platform) + '</span>').join('') + '</div><div class="summary-bar"><i class="' + (stats.pending ? 'warn' : '') + '" style="--progress:' + stats.progress + '%"></i></div></button>'; };
      const renderThreads = () => { const title = document.querySelector('#project-workspace-title'); const meta = document.querySelector('#project-workspace-meta'); const workspace = document.querySelector('.project-workspace'); const node = document.querySelector('#thread-grid'); const count = document.querySelector('#task-count'); const list = projectFilter === 'all' ? board.candidates : projectItems(projectFilter); workspace?.classList.toggle('is-summary', projectFilter === 'all'); if (count) count.textContent = list.length + ' 项任务'; if (!list.length) { if (title) title.textContent = projectFilter === 'all' ? '全部项目集' : projectFilter; if (meta) meta.textContent = '这个项目集还没有测试任务。'; node.innerHTML = '<div class="empty"><strong>还没有测试任务</strong>创建任务后，这里会按平台建立任务树。</div>'; return; } const allGroups = projectFilter === 'all' ? availableProjectGroups() : [projectFilter]; if (projectFilter === 'all') { if (title) title.textContent = '全部项目集'; if (meta) meta.textContent = '这里展示项目集摘要；进入单个项目后再展开平台和任务。'; node.innerHTML = '<div class="project-summary-grid">' + allGroups.map(name => renderProjectSummary(name, projectItems(name))).join('') + '</div>'; node.querySelectorAll('[data-project-summary]').forEach(button => button.addEventListener('click', () => selectProject(button.dataset.projectSummary || 'all'))); return; } const stats = projectStats(list); const platformNames = [...new Set(list.flatMap(platformsFor))]; if (title) title.textContent = projectFilter; if (meta) meta.textContent = list.length + ' 项任务 · ' + platformNames.length + ' 个适配平台 · ' + (stats.pending ? stats.pending + ' 项待处理' : '暂无待处理'); const row = item => { const progress = progressClasses(item); const statusClass = item.status === 'blocked' ? 'blocked' : item.status === 'awaiting-review' ? 'awaiting-review' : ''; return '<button class="thread ' + (item.id === selectedId ? 'selected' : '') + '" data-id="' + esc(item.id) + '"><div class="thread-main"><div class="thread-top"><span class="thread-kind">' + esc(kindLabel(item.kind)) + '</span></div><h3>' + esc(item.title) + '</h3><div class="meta">' + esc(item.version || '未填写版本') + '</div></div><div class="thread-apps">' + esc(item.linkedApps.join('、') || '未选择适配端') + '</div><div class="thread-stage"><strong>' + esc(stateLabel(item.currentState)) + '</strong><small>' + esc(stageLabel(item.currentStage)) + '</small></div><div class="thread-owner" title="' + esc(item.owner) + '">' + esc(item.owner || '未分配') + '</div><span class="thread-status ' + statusClass + '">' + esc(statusLabel(item.status)) + '</span><div class="thread-progress">' + progress.map(value => '<i class="' + value + '"></i>').join('') + '</div></button>'; }; const platformBucket = (items, platform, firstPlatform) => { const bucket = items.filter(item => platformsFor(item).includes(platform)); if (!bucket.length) return ''; const attention = bucket.filter(item => item.status === 'blocked' || item.status === 'awaiting-review').length; const key = projectFilter + ':' + platform; const isOpen = !collapsedPlatforms.has(key) && (attention > 0 || platform === firstPlatform); const label = platform === 'custom' ? '未指定平台' : platformLabel(platform); return '<section class="platform-group ' + (isOpen ? 'is-open' : '') + '"><button type="button" class="platform-group-head" data-platform-toggle="' + esc(key) + '" aria-expanded="' + isOpen + '"><strong>' + esc(label) + '</strong><span class="platform-meta"><span>' + bucket.length + ' 项</span>' + (attention ? '<b>' + attention + ' 待处理</b>' : '') + '</span></button><div class="thread-group-list">' + bucket.map(row).join('') + '</div></section>'; }; const firstPlatform = platformOrder.find(platform => platformNames.includes(platform)) || platformNames[0]; node.innerHTML = '<div class="workspace-summary"><div class="workspace-stat"><strong>' + list.length + '</strong><span>任务总数</span></div><div class="workspace-stat"><strong>' + stats.active + '</strong><span>进行中</span></div><div class="workspace-stat"><strong>' + stats.pending + '</strong><span>待处理</span></div><div class="workspace-stat"><strong>' + stats.progress + '%</strong><span>阶段完成度</span></div></div><div class="thread-table-head" aria-hidden="true"><span>任务 / 版本</span><span>适配端</span><span>当前阶段</span><span>负责人</span><span>状态</span><span>覆盖</span></div><section class="thread-group">' + platformOrder.map(platform => platformBucket(list, platform, firstPlatform)).join('') + (platformNames.includes('custom') ? platformBucket(list, 'custom', firstPlatform) : '') + '</section>'; node.querySelectorAll('[data-platform-toggle]').forEach(button => button.addEventListener('click', () => { const key = button.dataset.platformToggle; if (!key) return; if (collapsedPlatforms.has(key)) collapsedPlatforms.delete(key); else collapsedPlatforms.add(key); preserveScroll(() => renderThreads()); })); node.querySelectorAll('[data-id]').forEach(button => button.addEventListener('click', () => { selectedId = button.dataset.id; render(); openEvidence(); })); };      const renderStream = () => { const item = currentCandidate(); const body = document.querySelector('#stream-body'); if (!item) { body.innerHTML = '<div class="stream-empty">选择一个测试任务查看阶段、范围和证据。</div>'; return; } const project = board.projects.find(value => value.id === item.projectId); const evidence = board.evidence.filter(value => value.candidateId === item.id).slice(0, 6); body.innerHTML = '<div class="stream-focus"><div class="kicker">' + esc(kindLabel(item.kind)) + ' · ' + esc(project?.name || item.projectId) + '</div><h3>' + esc(item.title) + '</h3><div class="version">' + esc(item.version) + ' · ' + esc(item.owner) + '</div></div><div class="stream-list">' + board.stages.filter(stage => item.stages[stage.id]?.status === 'passed' || stage.id === item.currentStage).slice(-4).reverse().map(stage => '<div class="stream-item"><div><strong>' + esc(stage.label) + '</strong><small>' + esc(item.stages[stage.id]?.status === 'passed' ? '阶段已完成' : '当前阶段') + '</small></div></div>').join('') + (evidence.length ? evidence.map(value => '<div class="stream-item"><div><strong>' + esc(value.title) + '</strong><small>' + esc(stageLabel(value.stage)) + ' · 证据</small></div></div>').join('') : '') + '</div><div class="detail-actions"><button class="btn primary" id="advance-stage">推进流程状态</button><div class="evidence-entry"><input id="evidence-title" placeholder="登记日志或测试记录" aria-label="证据标题"><button class="btn" id="add-evidence">登记证据</button></div></div>'; const advance = document.querySelector('#advance-stage'); advance.addEventListener('click', async event => { const button = event.currentTarget; setButtonBusy(button, '推进中…'); try { await request('/api/v1/management/tasks/' + encodeURIComponent(item.id) + '/advance', {method:'POST', body: JSON.stringify({})}); await refresh(); showNotice('测试阶段已推进。'); } catch (error) { showNotice(error.message, true); } finally { setButtonBusy(button); } }); const addEvidence = document.querySelector('#add-evidence'); addEvidence.addEventListener('click', async event => { const input = document.querySelector('#evidence-title'); if (!input.value.trim()) { showNotice('请先填写证据标题', true); input.focus(); return; } const button = event.currentTarget; setButtonBusy(button, '登记中…'); try { await request('/api/v1/management/tasks/' + encodeURIComponent(item.id) + '/evidence', {method:'POST', body: JSON.stringify({kind:'document', title: input.value.trim()})}); await refresh(); showNotice('证据已登记。'); } catch (error) { showNotice(error.message, true); } finally { setButtonBusy(button); } }); };      const renderControls = () => { const item = currentCandidate(); const body = document.querySelector('#stream-body'); if (!item || body.querySelector('.control-grid')) return; const stateOptions = Object.entries(stateLabels).map(([state, label]) => '<option value="' + state + '"' + (state === item.currentState ? ' selected' : '') + '>' + label + '</option>').join(''); const stageOptions = board.stages.map(stage => '<option value="' + esc(stage.id) + '"' + (stage.id === item.currentStage ? ' selected' : '') + '>' + esc(stage.label) + '</option>').join(''); const statusOptions = ['not-started','on-track','awaiting-review','blocked','completed'].map(status => '<option value="' + status + '"' + (status === item.status ? ' selected' : '') + '>' + esc(statusLabel(status)) + '</option>').join(''); body.querySelector('.stream-focus').insertAdjacentHTML('afterend', '<div class="control-grid"><label>流程状态<select id="task-state">' + stateOptions + '</select></label><label>任务状态<select id="task-status">' + statusOptions + '</select></label><label>当前阶段<select id="task-stage">' + stageOptions + '</select></label></div><label class="control-blocker">阻塞说明<input id="task-blockers" value="' + esc(item.blockers.join('；')) + '" placeholder="无阻塞时留空"></label><fieldset class="detail-apps-field"><legend>适配端</legend><div class="app-picker" id="detail-apps"></div></fieldset>'); renderTargetPicker('detail-apps', item.linkedTargets, targetsForProject(item.projectId)); body.querySelector('#save-state')?.remove(); body.querySelector('.detail-actions').insertAdjacentHTML('afterbegin', '<button class="btn primary" id="save-state">保存任务状态</button>'); body.querySelector('#save-state').addEventListener('click', async event => { const button = event.currentTarget; setButtonBusy(button, '保存中…'); try { await request('/api/v1/management/tasks/' + encodeURIComponent(item.id), {method:'PATCH', body: JSON.stringify({currentState: document.querySelector('#task-state').value, status: document.querySelector('#task-status').value, currentStage: document.querySelector('#task-stage').value, blockers: document.querySelector('#task-blockers').value.split('；').map(value => value.trim()).filter(Boolean), linkedTargets: selectedValues('detail-apps')})}); await refresh(); showNotice('任务状态已保存。'); } catch (error) { showNotice(error.message, true); } finally { setButtonBusy(button); } }); };      const render = () => { renderHero(); renderQueue(); renderProjectFilters(); renderThreads(); renderStream(); renderControls(); };
      const selectedValues = id => [...document.querySelectorAll('#' + id + ' input:checked')].map(input => input.value);
      const targetsForProject = projectId => { const project = board.projects.find(value => value.id === projectId); const allowed = new Set(project?.targets || []); return board.targets.filter(target => target.enabled && allowed.has(target.id)); }; const renderTargetPicker = (id, selected = [], scope = board.targets) => { const node = document.querySelector('#' + id); node.innerHTML = scope.filter(target => target.enabled).map(target => '<label class="app-choice"><input type="checkbox" value="' + esc(target.id) + '"' + (selected.includes(target.id) ? ' checked' : '') + '><span>' + esc(targetLabel(target)) + '</span></label>').join(''); };
      const renderTargetSettings = () => { const node = document.querySelector('#target-list'); node.innerHTML = board.targets.map(target => '<div class="target-row"><strong>' + esc(target.name) + '</strong><small>' + esc((target.kind === 'app' ? 'APP' : 'PC') + ' · ' + platformLabel(target.platform)) + '</small><button type="button" data-target-toggle="' + esc(target.id) + '">' + (target.enabled ? '停用' : '启用') + '</button></div>').join(''); node.querySelectorAll('[data-target-toggle]').forEach(button => button.addEventListener('click', async () => { const target = board.targets.find(value => value.id === button.dataset.targetToggle); if (!target) return; const targets = board.targets.map(value => value.id === target.id ? {...value, enabled: !value.enabled} : value); await saveTargets(targets, button, target.enabled ? '适配端已停用' : '适配端已启用', '更新中…'); })); };
      const saveTargets = async (targets, trigger, message = '适配端设置已保存', busyLabel = '保存中…') => { setButtonBusy(trigger, busyLabel); try { await request('/api/v1/management/targets', {method:'PATCH', body: JSON.stringify({targets})}); board.targets = targets; renderTargetSettings(); renderTargetPicker('project-apps'); fillProjects(); showNotice(message); return true; } catch (error) { showNotice(error.message, true); return false; } finally { setButtonBusy(trigger); } };      const fillProjects = () => { const select = document.querySelector('#project-id'); select.innerHTML = board.projects.length ? board.projects.map(project => '<option value="' + esc(project.id) + '">' + esc(projectDisplayName(project.name)) + '</option>').join('') : '<option value="">暂无项目集，请先创建</option>'; const project = board.projects.find(value => value.id === select.value); renderTargetPicker('candidate-apps', project?.targets || [], targetsForProject(project?.id)); };
      const refresh = async () => { const left = window.scrollX; const top = window.scrollY; board = await request('/api/v1/management/board'); render(); fillProjects(); renderTargetSettings(); window.scrollTo({left, top, behavior: 'instant'}); };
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
        ['app','Neewer Studio','android'],['app','Neewer Studio','ios'],['app','Neewer Home','android'],['app','Neewer Home','ios'],['app','Neewer Flash','android'],['app','Neewer Flash','ios'],['app','Neewer Teleprompter','android'],['app','Neewer Teleprompter','ios'],['app','NCC','android'],['app','NCC','ios'],['pc','NCC','windows'],['pc','NCC','macos']['app','Neewer Studio','android-tablet'],['app','Neewer Studio','ipados'],['app','Neewer Home','android-tablet'],['app','Neewer Home','ipados'],['app','Neewer Flash','android-tablet'],['app','Neewer Flash','ipados'],['app','Neewer Teleprompter','android-tablet'],['app','Neewer Teleprompter','ipados'],['app','Neewer Mic','android-tablet'],['app','Neewer Mic','ipados'],['app','Neewer Studio Tablet','android-tablet'],['app','Neewer Studio Tablet','ipados'],['app','NCC','android-tablet'],['app','NCC','ipados'],['app','Neewer Studio','android-tablet'],['app','Neewer Studio','ipados'],['app','Neewer Home','android-tablet'],['app','Neewer Home','ipados'],['app','Neewer Flash','android-tablet'],['app','Neewer Flash','ipados'],['app','Neewer Teleprompter','android-tablet'],['app','Neewer Teleprompter','ipados'],['app','Neewer Mic','android-tablet'],['app','Neewer Mic','ipados'],['app','Neewer Studio Tablet','android-tablet'],['app','Neewer Studio Tablet','ipados'],['app','NCC','android-tablet'],['app','NCC','ipados'],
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

export function renderReleaseTestingSettingsPage(initial: WorkflowBoard): string {
  const boardJson = JSON.stringify(initial).replace(/</g, "\\u003c");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="${SECURITY_ICON_DATA}"><title>设置 · RelayHub</title><style>
  :root{--ink:#17242b;--muted:#6d7a82;--line:#dbe2e3;--paper:#fbfbf8;--panel:#fff;--nav:#1c2a30;--nav-muted:#8fa1a6;--blue:#2a6576;--blue-pale:#e2eff1;--accent:#bd781d;--mist:#f0f2ef}*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:14px/1.5 ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}.shell{min-height:100vh;display:grid;grid-template-columns:252px minmax(0,1fr)}.side{background:var(--nav);color:#e9f0f0;padding:24px 16px;display:flex;flex-direction:column}.brand{display:flex;gap:11px;align-items:center;padding:0 9px 28px}.brand-icon{width:27px;height:27px;border-radius:8px;object-fit:cover}.company-logo{display:block;width:112px;height:21px;object-fit:contain;object-position:left center;margin-top:7px;filter:invert(1);mix-blend-mode:screen;opacity:.88}.brand strong{font-size:14px;letter-spacing:.04em}.brand small{display:block;color:var(--nav-muted);font-size:9px;letter-spacing:.13em}.nav-label{color:var(--nav-muted);font-size:10px;letter-spacing:.12em;text-transform:uppercase;padding:0 12px 8px}nav{display:grid;gap:3px}nav a{color:#aebdc0;text-decoration:none;padding:10px 12px;border-radius:8px}nav a:hover,nav a.active{color:#fff;background:#2d454d}.side-foot{margin-top:auto;border-top:1px solid #385057;padding:16px 9px 0;color:var(--nav-muted);font-size:11px}.main{padding:28px 42px;max-width:1180px;width:100%}.top{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:28px}.crumb{color:var(--muted);font-size:12px}.crumb strong{color:var(--ink)}h1{font-size:34px;letter-spacing:-.05em;margin:9px 0 8px}.lead{color:var(--muted);margin:0}.btn{display:inline-block;border:1px solid var(--line);background:var(--panel);color:var(--ink);border-radius:8px;padding:8px 12px;text-decoration:none;font-weight:650}.btn.primary{color:#fff;background:var(--nav);border-color:var(--nav)}.layout{display:grid;grid-template-columns:1fr 360px;gap:16px}.panel{border:1px solid var(--line);border-radius:14px;background:var(--panel);overflow:hidden}.panel-head{padding:17px 20px;border-bottom:1px solid var(--line)}.panel-head h2{font-size:16px;margin:0}.panel-head p{color:var(--muted);font-size:11px;margin:4px 0 0}.targets{padding:12px}.target{display:grid;grid-template-columns:1fr 110px 70px;gap:10px;align-items:center;border:1px solid var(--line);border-radius:9px;padding:11px 12px;margin-bottom:8px}.target small{color:var(--muted)}.target button{border:1px solid #e5c2bd;background:#fff7f5;color:#a34b44;border-radius:7px;padding:5px 8px;cursor:pointer}.target button:hover{background:#fae9e5}.form{padding:20px;display:grid;gap:13px}.form label{display:grid;gap:6px;color:var(--muted);font-size:12px}.form input{padding:11px 12px;border:1px solid var(--line);border-radius:9px;background:var(--panel);min-height:42px}.form input:focus{border-color:#8eabb2;box-shadow:0 0 0 3px #e2eff1}.custom-select{position:relative}.custom-select-trigger{width:100%;display:flex;justify-content:space-between;align-items:center;padding:11px 12px;min-height:42px;border:1px solid var(--line);border-radius:9px;background:var(--panel);color:var(--ink);text-align:left;cursor:pointer}.custom-select-trigger::after{content:"";width:7px;height:7px;border-right:1.5px solid var(--muted);border-bottom:1.5px solid var(--muted);transform:rotate(45deg) translateY(-2px)}.custom-select.open .custom-select-trigger,.custom-select-trigger:hover{border-color:#8eabb2;box-shadow:0 0 0 3px #e2eff1}.custom-select-menu{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:4;padding:5px;border:1px solid var(--line);border-radius:10px;background:var(--panel);box-shadow:0 15px 35px rgba(18,34,40,.16);display:none}.custom-select.open .custom-select-menu{display:grid}.custom-select-option{border:0;background:transparent;border-radius:7px;padding:9px 10px;text-align:left;color:var(--ink);cursor:pointer}.custom-select-option:hover,.custom-select-option.selected{background:var(--blue-pale);color:var(--blue);font-weight:650}.form-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.form-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}.info{padding:20px;color:var(--muted);font-size:12px}.info strong{display:block;color:var(--ink);margin-bottom:8px;font-size:13px}.notice{position:fixed;right:24px;bottom:24px;z-index:8;width:min(370px,calc(100vw - 32px));display:grid;grid-template-columns:30px minmax(0,1fr) 24px;gap:11px;align-items:start;border:1px solid #bad1d2;background:rgba(238,247,246,.96);color:#245b64;border-radius:14px;padding:13px 13px 13px 12px;box-shadow:0 18px 45px rgba(18,34,40,.18);backdrop-filter:blur(14px);font-size:12px}.notice[data-kind=error]{border-color:#e2b5af;background:rgba(250,233,229,.97);color:#8e3f39}.notice-icon{width:30px;height:30px;display:grid;place-items:center;border-radius:10px;background:#d8eeea;color:#287168;font-size:15px;font-weight:800}.notice[data-kind=error] .notice-icon{background:#f1d1cb;color:#a34b44}.notice[data-kind=error] .notice-icon:before{content:"!"}.notice[data-kind=success] .notice-icon:before{content:"✓"}.notice-copy{min-width:0;display:grid;gap:2px;padding-top:1px}.notice-title{color:inherit;font-size:12px}.notice-message{color:color-mix(in srgb,currentColor 76%,transparent);overflow-wrap:anywhere}.notice-close{width:24px;height:24px;border:0;border-radius:7px;background:transparent;color:currentColor;font-size:18px;line-height:1;opacity:.65}.notice-close:hover{background:rgba(36,91,100,.1);opacity:1}.notice[hidden]{display:none}.notice.show{animation:notice-in .22s ease-out}@keyframes notice-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}.confirm-backdrop{position:fixed;inset:0;z-index:12;display:grid;place-items:center;padding:20px;background:rgba(16,29,34,.52);backdrop-filter:blur(4px)}.confirm-backdrop[hidden]{display:none}.confirm-dialog{width:min(420px,100%);display:grid;grid-template-columns:42px 1fr;gap:14px;border:1px solid #d8e1e1;border-radius:18px;background:rgba(255,255,255,.98);padding:22px;box-shadow:0 28px 90px rgba(18,34,40,.28);animation:confirm-in .18s ease-out}.confirm-icon{width:42px;height:42px;display:grid;place-items:center;border-radius:13px;background:#f6e7e4;color:#a34b44;font-size:20px;font-weight:800}.confirm-copy{min-width:0}.confirm-kicker{color:#a34b44;font-size:10px;font-weight:750;letter-spacing:.12em;text-transform:uppercase}.confirm-dialog h2{margin:4px 0 5px;font-size:17px;letter-spacing:-.02em}.confirm-dialog p{margin:0;color:#6d7a82;font-size:12px;line-height:1.6}.confirm-actions{grid-column:1/-1;display:flex;justify-content:flex-end;gap:8px;margin-top:5px}.btn.danger{color:#fff;border-color:#a34b44;background:#a34b44}.btn.danger:hover{background:#8e3f39;border-color:#8e3f39}@keyframes confirm-in{from{opacity:0;transform:translateY(8px) scale(.98)}to{opacity:1;transform:translateY(0) scale(1)}}@media(max-width:800px){.shell{display:block}.side{padding:16px}.side-foot,.nav-label{display:none}nav{display:flex;overflow:auto}nav a{white-space:nowrap}.main{padding:22px 16px}.layout{grid-template-columns:1fr}.form-grid{grid-template-columns:1fr}}
  </style></head><body><div class="shell"><aside class="side"><div class="brand"><img class="brand-icon" src="${SECURITY_ICON_DATA}" alt="安全图标"><div><strong>RELAYHUB</strong><small>TEST MANAGEMENT</small><img class="company-logo" src="${NEEWER_LOGO_DATA}" alt="NEEWER"></div></div><div class="nav-label">设置模块</div><nav><a class="active" href="/management?view=settings">适配范围</a></nav><div class="side-foot"><a href="/management" style="color:inherit;text-decoration:none">← 返回测试工作台</a><p>设置只管理平台偏好和范围，不切换测试业务视图。</p></div></aside><main class="main"><div class="top"><div><div class="crumb"><a href="/management">Quality lab</a> / <strong>设置</strong></div><h1>设置</h1><p class="lead">集中管理测试平台的工作范围和运行偏好，后续设置模块可继续扩展。</p></div><a class="btn primary" href="/management">返回测试总览</a></div><div class="layout"><section class="panel"><div class="panel-head"><h2>适配范围</h2><p>删除后，新项目和新测试任务不会再显示该端；历史记录保留。</p></div><div class="targets" id="targets"></div></section><section class="panel"><div class="panel-head"><h2>新增适配对象</h2><p>用于接入新的 APP、桌面客户端或内部工具。</p></div><form class="form" id="target-form"><div class="form-grid"><label>对象名称<input id="target-name" placeholder="例如：Neewer Studio" required></label><label>对象类型<div class="custom-select" id="target-kind-select"><input type="hidden" id="target-kind" value="app"><button type="button" class="custom-select-trigger">APP</button><div class="custom-select-menu"><button type="button" class="custom-select-option selected" data-value="app">APP</button><button type="button" class="custom-select-option" data-value="pc">PC</button></div></div></label></div><label>平台<div class="custom-select" id="target-platform-select"><input type="hidden" id="target-platform" value="android"><button type="button" class="custom-select-trigger">Android</button><div class="custom-select-menu"></div></div></label><div class="form-foot"><button class="btn" type="button" id="reset">恢复默认</button><button class="btn primary" type="submit">新增适配对象</button></div></form><div class="info"><strong>当前设置模块</strong>项目集统一按平台记录测试覆盖，历史任务和证据继续保留。</div></section></div></main></div><div class="notice" id="notice" role="status" aria-live="polite" hidden><span class="notice-icon" aria-hidden="true"></span><div class="notice-copy"><strong class="notice-title">操作完成</strong><span class="notice-message"></span></div><button class="notice-close" type="button" aria-label="关闭提示">×</button></div><div class="confirm-backdrop" id="confirm" hidden><div class="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-message"><div class="confirm-icon" aria-hidden="true">!</div><div class="confirm-copy"><span class="confirm-kicker">请确认操作</span><h2 id="confirm-title">确认继续？</h2><p id="confirm-message"></p></div><div class="confirm-actions"><button class="btn" type="button" id="confirm-cancel">取消</button><button class="btn danger" type="button" id="confirm-accept">确认</button></div></div></div><script>(()=>{const initial=${boardJson};const THEMES=[['深海测站','#1c2a30','#bd781d','#f0f2ef'],['雾岭青松','#263a35','#b18a46','#eef3ed'],['赤陶工坊','#3b2b2a','#c76b45','#f6eee8'],['月面灰岩','#303235','#c3a56b','#f1f1ed'],['港湾蓝图','#20384a','#6e9db1','#edf3f5'],['麦田黄昏','#3d392d','#c58a3c','#f8f2df'],['墨玉书房','#20282b','#769b88','#edf2ef'],['珊瑚潮汐','#3c2d35','#d17a78','#faeeee'],['松烟纸页','#2d3032','#a79673','#f5f1e7'],['紫藤夜航','#292438','#b596c9','#f2eff8'],['琥珀信标','#34291d','#d59a42','#fbf2df'],['冰川白昼','#243b43','#75aebb','#f4f7f5']];const THEME_SURFACES=[['#fbfbf8','#ffffff','#17242b','#6d7a82','#dbe2e3','#2a6576'],['#f1f5f0','#fbfdf9','#1f302a','#66786d','#d4ded4','#3d7860'],['#f8f0eb','#fffaf7','#382724','#7b6b67','#e3d5ce','#a65343'],['#eef0f0','#fafbfa','#282d30','#687276','#d5dcdd','#4d727c'],['#edf3f6','#fbfdfe','#1c303d','#627985','#d0dde3','#397286'],['#f6f1e3','#fffdf7','#373023','#786f5a','#e4dac1','#9a6c2c'],['#eef3ef','#fbfdfb','#202c28','#66736d','#d4dfd8','#4c7b66'],['#f8edef','#fffafd','#3b2932','#7b6870','#e4d5dc','#a95e70'],['#f4f0e6','#fffdf7','#2e3030','#77736a','#ded7c8','#777052'],['#f1edf7','#fcfaff','#2c2536','#716a7e','#dcd3e8','#76629c'],['#f8f0df','#fffaf0','#36291c','#786c5a','#e6d7b8','#a66f28'],['#edf5f5','#fbfefe','#20343a','#627a7d','#d1e0e0','#467c86']];const applyTheme=index=>{const safeIndex=Number.isInteger(index)&&index>=0&&index<THEMES.length?index:0;const theme=THEMES[safeIndex],surfaces=THEME_SURFACES[safeIndex];const vars=['--paper','--panel','--ink','--muted','--line','--blue'];document.documentElement.style.setProperty('--nav',theme[1]);document.documentElement.style.setProperty('--accent',theme[2]);document.documentElement.style.setProperty('--mist',theme[3]);surfaces.forEach((value,itemIndex)=>document.documentElement.style.setProperty(vars[itemIndex],value));document.documentElement.style.setProperty('--blue-pale',theme[3]);document.documentElement.style.setProperty('--nav-muted',surfaces[3]);document.documentElement.dataset.theme=String(safeIndex)};try{applyTheme(Number(localStorage.getItem('relayhub.theme')||0))}catch{applyTheme(0)};let targets=initial.targets||[];const defaults=[['app','Neewer Studio','android'],['app','Neewer Studio','ios'],['app','Neewer Studio','harmonyos'],['app','Neewer Home','android'],['app','Neewer Home','ios'],['app','Neewer Home','harmonyos'],['app','Neewer Flash','android'],['app','Neewer Flash','ios'],['app','Neewer Flash','harmonyos'],['app','Neewer Teleprompter','android'],['app','Neewer Teleprompter','ios'],['app','Neewer Teleprompter','harmonyos'],['app','Neewer Mic','android'],['app','Neewer Mic','ios'],['app','Neewer Mic','harmonyos'],['app','Neewer Studio Tablet','android'],['app','Neewer Studio Tablet','ios'],['app','Neewer Studio Tablet','harmonyos'],['app','NCC','android'],['app','NCC','ios'],['app','NCC','harmonyos'],['pc','NCC','windows'],['pc','NCC','macos']];const platformLabel=v=>({android:'Android',ios:'iOS',windows:'Windows',macos:'macOS',harmonyos:'HarmonyOS',custom:'自定义'}[v]||v);const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));const notice=(message,error=false)=>{const node=document.querySelector('#notice');node.dataset.kind=error?'error':'success';node.querySelector('.notice-title').textContent=error?'操作未完成':'操作完成';node.querySelector('.notice-message').textContent=message;node.hidden=false;node.classList.remove('show');void node.offsetWidth;node.classList.add('show');window.clearTimeout(window.__noticeTimer);window.__noticeTimer=window.setTimeout(()=>{node.hidden=true},4200)};const closeNotice=()=>{const node=document.querySelector('#notice');node.hidden=true;window.clearTimeout(window.__noticeTimer)};const askConfirm=(title,message,acceptLabel='确认')=>new Promise(resolve=>{const backdrop=document.querySelector('#confirm'),accept=document.querySelector('#confirm-accept'),cancel=document.querySelector('#confirm-cancel'),finish=value=>{backdrop.hidden=true;document.removeEventListener('keydown',onKeyDown);resolve(value)},onKeyDown=event=>{if(event.key==='Escape')finish(false)};document.querySelector('#confirm-title').textContent=title;document.querySelector('#confirm-message').textContent=message;accept.textContent=acceptLabel;backdrop.hidden=false;accept.onclick=()=>finish(true);cancel.onclick=()=>finish(false);backdrop.onclick=event=>{if(event.target===backdrop)finish(false)};document.addEventListener('keydown',onKeyDown);accept.focus()});const setButtonBusy=(button,busyLabel)=>{if(!button)return;if(busyLabel){button.dataset.idleLabel??=button.textContent;button.textContent=busyLabel;button.disabled=true}else{button.disabled=false;if(button.dataset.idleLabel){button.textContent=button.dataset.idleLabel;delete button.dataset.idleLabel}}};document.querySelector('.notice-close').onclick=closeNotice;const request=async(path,opt={})=>{const r=await fetch(path,{headers:{'content-type':'application/json'},...opt});const v=await r.json();if(!r.ok)throw new Error(v.error||'请求失败');return v};const render=()=>{document.querySelector('#targets').innerHTML=targets.map(t=>'<div class="target"><strong>'+esc(t.name)+'</strong><small>'+(t.kind==='app'?'APP':'PC')+' · '+esc(platformLabel(t.platform))+'</small><button type="button" data-id="'+esc(t.id)+'">删除</button></div>').join('');document.querySelectorAll('#targets [data-id]').forEach(button=>button.onclick=async()=>{if(!await askConfirm('删除适配对象？','删除后，新项目和新测试任务不会再显示这个适配端，历史记录会保留。','确认删除'))return;const nextTargets=targets.filter(t=>t.id!==button.dataset.id);await save(nextTargets,'适配对象已删除',button,'删除中…')})};const save=async(nextTargets=targets,message='设置已保存',trigger,busyLabel='保存中…')=>{setButtonBusy(trigger,busyLabel);try{await request('/api/v1/management/targets',{method:'PATCH',body:JSON.stringify({targets:nextTargets})});targets=nextTargets;render();notice(message);return true}catch(error){notice(error.message,true);return false}finally{setButtonBusy(trigger)}};const optionSets={app:[['android','Android'],['ios','iOS'],['android-tablet','Android Tablet'],['ipados','iPadOS'],['harmonyos','HarmonyOS']],pc:[['windows','Windows'],['macos','macOS']]};const setupSelect=(id,options,value,onChange)=>{const root=document.querySelector('#'+id+'-select'),hidden=document.querySelector('#'+id),trigger=root.querySelector('.custom-select-trigger'),menu=root.querySelector('.custom-select-menu');hidden.value=value;trigger.textContent=options.find(item=>item[0]===value)?.[1]||options[0][1];menu.innerHTML=options.map(item=>'<button type="button" class="custom-select-option'+(item[0]===value?' selected':'')+'" data-value="'+item[0]+'">'+item[1]+'</button>').join('');trigger.onclick=event=>{event.stopPropagation();root.classList.toggle('open')};menu.querySelectorAll('.custom-select-option').forEach(option=>option.onclick=()=>{hidden.value=option.dataset.value;trigger.textContent=option.textContent;menu.querySelectorAll('.custom-select-option').forEach(item=>item.classList.toggle('selected',item===option));root.classList.remove('open');onChange?.(hidden.value)});};document.addEventListener('click',()=>document.querySelectorAll('.custom-select.open').forEach(root=>root.classList.remove('open')));const refreshPlatformSelect=()=>setupSelect('target-platform',optionSets[document.querySelector('#target-kind').value],document.querySelector('#target-platform').value||optionSets[document.querySelector('#target-kind').value][0][0]);setupSelect('target-kind', [['app','APP'],['pc','PC']], 'app', ()=>{document.querySelector('#target-platform').value='';refreshPlatformSelect()});refreshPlatformSelect();document.querySelector('#target-form').onsubmit=async e=>{e.preventDefault();const form=e.currentTarget;const name=document.querySelector('#target-name').value.trim(),kind=document.querySelector('#target-kind').value,platform=document.querySelector('#target-platform').value;if(!name){notice('请输入对象名称',true);document.querySelector('#target-name').focus();return}const button=e.submitter||form.querySelector('button[type="submit"]');const nextTargets=[...targets,{id:kind+'-'+platform+'-'+Date.now(),name,kind,platform,enabled:true}];if(await save(nextTargets,'适配对象已添加',button,'添加中…')){form.reset();setupSelect('target-kind',[['app','APP'],['pc','PC']],'app',()=>{document.querySelector('#target-platform').value='';refreshPlatformSelect()});refreshPlatformSelect()}};document.querySelector('#reset').onclick=async()=>{const button=document.querySelector('#reset');if(!await askConfirm('恢复默认适配对象？','将把当前适配对象恢复为系统默认范围，当前新增对象会被移除。','恢复默认'))return;const nextTargets=defaults.map(([kind,name,platform])=>({id:kind+'-'+platform+'-'+name.toLowerCase().replace(/[^a-z0-9]+/g,'-'),name,kind,platform,enabled:true}));await save(nextTargets,'已恢复默认',button,'恢复中…')};render()})();</script></body></html>`;
}
