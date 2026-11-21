// Design approach: unslop by Damir Sokolovsky (@heydamir), CC BY 4.0.
export const TASK_DETAIL_STYLES = `
    body.task-detail-open { overflow:hidden; }
    #evidence-modal { z-index:6; padding:24px; }
    #evidence-modal .evidence-dialog { --detail-ink:#20282b; --detail-secondary:#535f64; --detail-muted:#69767b; --detail-line:#e2e6e7; --detail-surface:#f6f7f7; width:min(1184px,100%); height:min(800px,calc(100dvh - 48px)); max-height:none; display:grid; grid-template-rows:auto 64px 44px minmax(0,1fr) 72px; border:1px solid var(--detail-line); border-radius:16px; background:#fff; color:var(--detail-ink); box-shadow:0 8px 32px rgba(20,28,32,.16); font-size:14px; line-height:1.5; }
    #evidence-modal .evidence-dialog { overflow:hidden; }
    #evidence-modal [hidden] { display:none !important; }
    #evidence-modal button, #evidence-modal input { font:inherit; }
    #evidence-modal button { transition:background .16s ease,color .16s ease,border-color .16s ease; transform:none; }
    #evidence-modal button:focus-visible, #evidence-modal input:focus-visible, #evidence-modal a:focus-visible { outline:2px solid var(--blue); outline-offset:2px; }
    #evidence-modal button:disabled { cursor:default; opacity:.48; }
    #evidence-modal .detail-header { display:grid; grid-template-columns:minmax(0,1fr) 36px; gap:16px; padding:16px 24px 12px; border-bottom:1px solid var(--detail-line); }
    #evidence-modal .detail-context { display:flex; align-items:center; gap:8px; height:28px; color:var(--detail-secondary); font-size:12px; }
    #evidence-modal .detail-context .project-logo { width:24px; height:24px; flex-basis:24px; border-radius:6px; }
    #evidence-modal .detail-context span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    #evidence-modal h2 { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; min-height:48px; margin:8px 0 0; font-size:22px; line-height:24px; letter-spacing:0; font-weight:600; }
    #evidence-modal .detail-close { width:36px; height:36px; display:grid; place-items:center; border:1px solid var(--detail-line); border-radius:8px; background:#fff; color:var(--detail-secondary); }
    #evidence-modal .detail-close:hover { background:var(--detail-surface); }
    #evidence-modal .custom-select-trigger.is-disabled, #evidence-modal .custom-select-trigger:disabled { color:var(--detail-muted); background:var(--detail-surface); border-color:#cbd2d5; cursor:not-allowed; }
    #evidence-modal #task-progress-select [data-value="to-submit"] { cursor:not-allowed; }
    #evidence-modal #task-progress-select [data-value="to-submit"]:hover, #evidence-modal #task-progress-select [data-value="to-submit"]:focus-visible { background:transparent; color:inherit; }
    #evidence-modal .detail-icon { width:18px; height:18px; flex:none; stroke:currentColor; stroke-width:1.5; fill:none; stroke-linecap:round; stroke-linejoin:round; }
    #evidence-modal .detail-route { display:grid; grid-auto-flow:column; grid-auto-columns:minmax(0,1fr); align-items:center; gap:8px; padding:8px 24px; margin:0; list-style:none; border-bottom:1px solid var(--detail-line); }
    #evidence-modal .detail-stop { min-width:0; color:var(--detail-muted); font-size:12px; }
    #evidence-modal .detail-stop-line { display:flex; align-items:center; gap:8px; margin-bottom:4px; }
    #evidence-modal .detail-stop-line::after { content:''; height:1px; flex:1; background:var(--detail-line); }
    #evidence-modal .detail-stop:last-child .detail-stop-line::after { visibility:hidden; }
    #evidence-modal .detail-tick { display:grid; place-items:center; width:20px; height:20px; flex:none; border:1px solid #c6cdd0; border-radius:4px; background:#fff; font:12px/1 ui-monospace,Consolas,monospace; font-variant-numeric:tabular-nums; }
    #evidence-modal .detail-stop-label { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    #evidence-modal .detail-stop.is-passed .detail-tick { color:#336348; background:#edf4ef; border-color:#bdd0c2; }
    #evidence-modal .detail-stop.is-disabled { color:#9aa5a8; opacity:.58; pointer-events:none; }
    #evidence-modal .detail-stop.is-disabled .detail-tick { color:transparent; background:#f3f5f5; border-color:#e2e6e7; }
    #evidence-modal .detail-stop.is-current { color:var(--detail-ink); font-weight:600; }
    #evidence-modal .detail-stop.is-current .detail-tick { color:#fff; background:var(--detail-ink); border-color:var(--detail-ink); box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 24%,#fff); }
    #evidence-modal .detail-stop.is-blocked .detail-tick { color:#963a32; background:#fbefed; border-color:#dcb8b2; }
    #evidence-modal .detail-tabs { display:flex; align-items:stretch; gap:24px; padding:0 24px; border-bottom:1px solid var(--detail-line); }
    #evidence-modal .detail-tabs button { display:flex; align-items:center; justify-content:center; gap:8px; padding:0; border:0; border-bottom:2px solid transparent; border-radius:0; color:var(--detail-muted); background:transparent; font-size:13px; font-weight:500; white-space:nowrap; }
    #evidence-modal .detail-tabs button[aria-selected=true] { color:var(--detail-ink); border-bottom-color:var(--accent); }
    #evidence-modal .detail-tabs .detail-execute-tab { display:none; }
    #evidence-modal .detail-tabs small { min-width:3ch; text-align:right; font:12px ui-monospace,Consolas,monospace; font-variant-numeric:tabular-nums; }
    #evidence-modal .detail-tabs-caption { flex:1; display:flex; align-items:center; color:var(--detail-secondary); font-size:12px; }
    #evidence-modal .detail-content { display:grid; grid-template-columns:minmax(0,1.08fr) minmax(0,1fr); min-height:0; overflow:auto; overscroll-behavior:contain; scrollbar-gutter:stable; padding:0; }
    #evidence-modal .detail-execution { min-width:0; padding:20px 24px; border-right:1px solid var(--detail-line); }
    #evidence-modal .detail-people { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px 16px; margin:0 0 12px; }
    #evidence-modal .detail-people div { min-width:0; }
    #evidence-modal dt { margin:0 0 2px; color:var(--detail-muted); font-size:12px; }
    #evidence-modal dd { margin:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--detail-ink); font-size:13px; }
    #evidence-modal .detail-fields { display:grid; grid-template-columns:minmax(0,1.5fr) minmax(0,1fr); gap:12px; }
    #evidence-modal label { display:grid; gap:4px; margin:0; color:var(--detail-secondary); font-size:12px; font-weight:400; }
    #evidence-modal .detail-blockers { margin-top:12px; }
    #evidence-modal .detail-fields input, #evidence-modal .detail-blockers input { min-width:0; width:100%; height:40px; border:1px solid #cbd2d5; border-radius:8px; padding:8px 12px; color:var(--detail-ink); background:#fff; font-size:13px; }
    #evidence-modal .custom-select-trigger { min-width:0; min-height:40px; height:40px; border-color:#cbd2d5; border-radius:8px; padding:8px 32px 8px 12px; color:var(--detail-ink); background:#fff; font-size:13px; font-weight:400; }
    #evidence-modal .custom-select-menu { max-height:280px; border-color:var(--detail-line); border-radius:8px; padding:4px; box-shadow:0 8px 24px rgba(20,28,32,.1); }
    #evidence-modal .custom-select-option { min-height:36px; border-radius:4px; font-size:13px; font-weight:400; }
    #evidence-modal .detail-platform-field { margin-top:12px; }
    #evidence-modal .detail-platform-field legend { display:flex; justify-content:space-between; width:100%; margin:0 0 8px; color:var(--detail-secondary); font-size:12px; }
    #evidence-modal .detail-platform-field legend small { font-size:12px; color:var(--detail-muted); }
    #evidence-modal .detail-platforms { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; }
    #evidence-modal .detail-platform { position:relative; min-width:0; }
    #evidence-modal .detail-platform input { position:absolute; width:1px; height:1px; opacity:0; }
    #evidence-modal .detail-platform > span { display:flex; align-items:center; gap:8px; min-height:40px; padding:8px; border:1px solid var(--detail-line); border-radius:8px; color:var(--detail-secondary); background:#fff; cursor:pointer; font-size:12px; }
    #evidence-modal .detail-platform .platform-icon { flex:0 0 18px; width:18px; height:18px; }
    #evidence-modal .detail-platform-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    #evidence-modal .detail-platform > span::after { content:''; width:8px; height:8px; flex:0 0 8px; margin-left:auto; border:1px solid #a4aeb2; border-radius:2px; }
    #evidence-modal .detail-platform input:checked + span { color:var(--detail-ink); border-color:#afbabe; background:var(--detail-surface); }
    #evidence-modal .detail-platform input:checked + span::after { background:var(--detail-ink); border-color:var(--detail-ink); box-shadow:inset 0 0 0 2px #fff; }
    #evidence-modal .detail-platform input:focus-visible + span { outline:2px solid var(--blue); outline-offset:2px; }
    #evidence-modal .detail-platform.is-focused > span { border-color:var(--accent); }
    #evidence-modal .detail-library { display:flex; flex-direction:column; min-width:0; min-height:100%; padding:16px 24px 12px; }
    #evidence-modal .detail-library > [role=tabpanel] { display:flex; flex-direction:column; flex:1; }
    #evidence-modal .detail-library-head { display:flex; flex:none; align-items:center; justify-content:space-between; gap:12px; min-height:24px; margin-bottom:8px; }
    #evidence-modal h3 { margin:0; font-size:14px; font-weight:600; letter-spacing:0; }
    #evidence-modal .detail-library-head small { color:var(--detail-muted); font-size:12px; font-variant-numeric:tabular-nums; }
    #evidence-modal .detail-records { display:flex; flex-direction:column; flex:1 0 auto; min-height:0; }
    #evidence-modal .detail-record { display:grid; flex:none; grid-template-columns:20px minmax(0,1fr); align-items:center; gap:12px; height:42px; padding:3px 0; border-bottom:1px solid var(--detail-line); }
    #evidence-modal .detail-record .detail-icon { color:var(--detail-muted); }
    #evidence-modal .detail-record strong, #evidence-modal .detail-record a { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:13px; line-height:18px; font-weight:500; color:var(--detail-ink); }
    #evidence-modal .detail-record a { text-decoration:underline; text-underline-offset:3px; }
    #evidence-modal .detail-record small { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; margin-top:2px; color:var(--detail-muted); font-size:12px; line-height:16px; font-variant-numeric:tabular-nums; }
    #evidence-modal .detail-empty { display:grid; flex:1; place-content:center; min-height:168px; gap:8px; text-align:center; color:var(--detail-muted); font-size:13px; }
    #evidence-modal .detail-empty strong { color:var(--detail-secondary); font-size:14px; font-weight:500; }
    #evidence-modal .detail-pager { display:flex; flex:none; align-items:center; justify-content:space-between; gap:12px; height:32px; margin-top:8px; color:var(--detail-muted); font-size:12px; font-variant-numeric:tabular-nums; }
    #evidence-modal .detail-pager button { display:grid; place-items:center; width:32px; height:32px; border:1px solid var(--detail-line); border-radius:8px; color:var(--detail-secondary); background:#fff; }
    #evidence-modal .detail-upload { display:grid; flex:none; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:8px; margin-bottom:8px; }
    #evidence-modal .detail-file { position:relative; height:40px; display:flex; align-items:center; gap:8px; min-width:0; padding:8px 12px; border:1px dashed #aeb8bc; border-radius:8px; color:var(--detail-secondary); }
    #evidence-modal .detail-file input { position:absolute; inset:0; width:100%; height:100%; opacity:0; cursor:pointer; }
    #evidence-modal .detail-file:focus-within { outline:2px solid var(--blue); outline-offset:2px; }
    #evidence-modal .detail-file span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:13px; }
    #evidence-modal .detail-button { display:inline-flex; align-items:center; justify-content:center; gap:8px; height:40px; padding:8px 16px; border:1px solid #cbd2d5; border-radius:8px; background:#fff; color:var(--detail-ink); font-size:13px; font-weight:500; white-space:nowrap; box-shadow:none; }
    #evidence-modal .detail-button:hover { background:var(--detail-surface); }
    #evidence-modal .detail-button.primary { border-color:var(--detail-ink); background:var(--detail-ink); color:#fff; }
    #evidence-modal .detail-button.primary:hover { background:#354247; }
    #evidence-modal .detail-footer { display:flex; align-items:center; justify-content:space-between; gap:16px; padding:16px 24px; border-top:1px solid var(--detail-line); background:#fff; }
    #evidence-modal .detail-feedback { min-width:0; margin:0; color:var(--detail-muted); font-size:12px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    #evidence-modal .detail-feedback[data-kind=error] { color:#963a32; }
    #evidence-modal .detail-footer-actions { display:flex; flex:none; align-items:center; gap:8px; }
    #evidence-modal #save-state { width:112px; }
    #evidence-modal #advance-stage { width:128px; }
    #evidence-modal #upload-attachment { width:80px; }
    #evidence-modal #upload-test-plan { width:80px; }
    #evidence-modal .detail-dates { display:flex; align-items:center; gap:16px; color:var(--detail-muted); font-size:12px; font-variant-numeric:tabular-nums; }
    @media (max-width:900px) {
      #evidence-modal { padding:12px; }
      #evidence-modal .evidence-dialog { width:100%; height:calc(100dvh - 24px); grid-template-rows:auto 56px 44px minmax(0,1fr) 88px; }
      #evidence-modal .detail-header { padding:16px; }
      #evidence-modal h2 { min-height:56px; font-size:20px; line-height:28px; }
      #evidence-modal .detail-route { padding:4px 16px; gap:4px; }
      #evidence-modal .detail-stop-label { font-size:11px; }
      #evidence-modal .detail-tabs { padding:0 16px; justify-content:space-between; gap:16px; }
      #evidence-modal .detail-tabs .detail-execute-tab { display:flex; }
      #evidence-modal .detail-tabs-caption { display:none; }
      #evidence-modal .detail-content { display:block; }
      #evidence-modal .detail-execution, #evidence-modal .detail-library { padding:16px; border:0; }
      #evidence-modal .detail-content[data-view=execute] .detail-library { display:none; }
      #evidence-modal .detail-content:not([data-view=execute]) .detail-execution { display:none; }
      #evidence-modal .detail-platforms { grid-template-columns:repeat(2,minmax(0,1fr)); }
      #evidence-modal .detail-people { gap:8px; margin-bottom:12px; }
      #evidence-modal .detail-fields { gap:8px; }
      #evidence-modal .detail-blockers { margin-top:8px; }
      #evidence-modal .detail-platform-field { margin-top:12px; }
      #evidence-modal .detail-footer { display:grid; grid-template-columns:1fr; gap:4px; padding:8px 16px; }
      #evidence-modal .detail-feedback { line-height:20px; }
      #evidence-modal .detail-footer-actions { justify-content:flex-end; }
      #evidence-modal .detail-dates { flex-wrap:wrap; gap:4px 12px; font-size:11px; }
    }
    @media (max-width:420px) {
      #evidence-modal .detail-stop:not(.is-current) .detail-stop-label { visibility:hidden; }
      #evidence-modal .detail-stop.is-current { overflow:visible; }
      #evidence-modal .detail-stop.is-current .detail-stop-label { width:88px; overflow:visible; }
      #evidence-modal .detail-stop.is-current:last-child .detail-stop-label { transform:translateX(-24px); }
    }
    @media (prefers-reduced-motion:reduce) { #evidence-modal * { transition:none !important; animation:none !important; } }
`;
