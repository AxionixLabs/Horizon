import { DEFAULT_TARGETS, type WorkflowBoard } from "./types.js";
import { NEEWER_LOGO_DATA, SECURITY_ICON_DATA } from "./assets.js";
import { MANAGEMENT_UI_CONFIG } from "./catalog.js";
import { renderManagementSharedScript } from "./management-shared.js";
import { PLATFORM_ICON_STYLES } from "./platform-icons.js";
import { PROJECT_LOGO_STYLES } from "./project-logos.js";
import { renderSettingsSection, SETTINGS_SECTION_SCRIPT, SETTINGS_SECTION_STYLES } from "./settings-sections.js";

export interface SettingsWorkbenchAssets {
  markup: string;
  script: string;
}

export const TARGET_ADD_CONTROL_STYLES = `
    .target-add-close { display:grid; width:36px; height:36px; flex:0 0 36px; place-items:center; padding:0; border:1px solid var(--line-soft); border-radius:10px; background:var(--panel); color:var(--muted); cursor:pointer; transition:background-color .15s ease,border-color .15s ease,color .15s ease; }
    .target-add-close svg { display:block; width:18px; height:18px; pointer-events:none; }
    .target-add-close:hover { border-color:var(--line); background:var(--mist); color:var(--ink); }
    .target-add-close:focus-visible { outline:2px solid var(--blue); outline-offset:3px; }
    .target-add-form input:disabled { border-color:var(--line-soft); background:var(--mist); color:var(--muted); -webkit-text-fill-color:var(--muted); opacity:1; cursor:default; }
`;

const PROJECT_ACTIONS_SCRIPT = `
const refreshProjects=async()=>{const latest=await request('/api/v1/management/board');projects=latest.projects||projects;};
const beginProjectRename=button=>{const id=button?.dataset.projectRename||'';const project=projects.find(value=>value.id===id);if(!project||!button)return;const input=document.createElement('input');input.className='target-group-project-input';input.type='text';input.value=project.name;input.maxLength=120;input.dataset.projectRenameInput=id;input.setAttribute('aria-label','输入项目名称');button.replaceWith(input);input.focus();input.select();let settled=false,saving=false;const restore=()=>{if(settled)return;settled=true;render()};const commit=async()=>{if(settled||saving)return;const name=input.value.trim();if(!name){showNotice('项目名称不能为空',true);restore();return}if(name===project.name){restore();return}saving=true;input.disabled=true;try{await request('/api/v1/management/projects/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify({name})});await refreshProjects();settled=true;render();window.dispatchEvent(new CustomEvent('relayhub:settings-saved'));showNotice('项目已改名，已有任务已同步。')}catch(error){saving=false;input.disabled=false;showNotice(error.message,true);input.focus();input.select()}};input.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();void commit()}else if(event.key==='Escape'){event.preventDefault();restore()}});input.addEventListener('blur',()=>void commit());input.addEventListener('click',event=>event.stopPropagation());input.addEventListener('mousedown',event=>event.stopPropagation())};
const deleteSettingsProject=async project=>{if(!project)return;if(!await askConfirm('删除项目？','确定删除项目“'+project.name+'”？项目下存在任务时无法删除。','确认删除'))return;try{await request('/api/v1/management/projects/'+encodeURIComponent(project.id),{method:'DELETE'});await refreshProjects();render();window.dispatchEvent(new CustomEvent('relayhub:settings-saved'));showNotice('项目已删除。')}catch(error){showNotice(error.message,true)}};
document.querySelector('#targets')?.addEventListener('click',event=>{const rename=event.target?.closest?.('[data-project-rename]');if(rename){event.preventDefault();event.stopPropagation();beginProjectRename(rename);return}const remove=event.target?.closest?.('[data-project-delete]');if(remove){event.preventDefault();event.stopPropagation();void deleteSettingsProject(projects.find(project=>project.id===remove.dataset.projectDelete));}});
`;

export function renderReleaseTestingSettingsPage(initial: WorkflowBoard, nonce?: string): string {
  const boardJson = JSON.stringify(initial).replace(/</g, "\\u003c");
  const sharedScript = renderManagementSharedScript(MANAGEMENT_UI_CONFIG);
  const defaultTargetsJson = JSON.stringify(DEFAULT_TARGETS).replace(/</g, "\\u003c");
  const nonceAttribute = nonce ? ` nonce="${nonce}"` : "";
  const personnelMarkup = renderSettingsSection("personnel", "人员配置", "维护测试人员与开发人员", `<form class="form" id="personnel-form"><p class="settings-personnel-help">输入姓名查询钉钉联系人；重名时会列出部门、职位等信息供确认。</p><label>姓名<input id="personnel-name" placeholder="例如：张三" autocomplete="off" required></label><label>人员类型<div class="custom-select" id="personnel-role-select"><input type="hidden" id="personnel-role" value="tester"><button type="button" class="custom-select-trigger" aria-haspopup="listbox" aria-expanded="false">测试人员</button><div class="custom-select-menu" role="listbox"></div></div></label><div class="form-foot"><button class="btn primary" type="submit">查询并新增</button></div><div class="personnel-match-picker" id="personnel-match-picker" hidden><div class="personnel-match-heading"><strong>找到多个联系人</strong><span>选择正确的身份后再保存</span></div><label>联系人<div class="custom-select personnel-match-select" id="personnel-match-select-root"><input type="hidden" id="personnel-match-select"><button type="button" class="custom-select-trigger" id="personnel-match-trigger" aria-haspopup="listbox" aria-expanded="false">请选择联系人</button><div class="custom-select-menu" id="personnel-match-options" role="listbox"></div></div></label><div class="personnel-match-preview" id="personnel-match-preview" aria-live="polite"></div><div class="personnel-match-actions"><button class="btn" type="button" id="personnel-match-cancel">取消</button><button class="btn primary" type="button" id="personnel-match-confirm">使用此联系人</button></div></div></form><div class="personnel-list-column"><div class="personnel-list-heading"><strong>已配置人员</strong><span>仅展示已匹配联系人</span></div><div class="personnel-list" id="personnel-list"></div></div>`);
  const platformMarkup = renderSettingsSection("platform", "平台配置", "管理项目适配平台与排列顺序", `<div class="settings-platform-help"><p>拖动项目集调整项目顺序；在项目内拖动平台调整适配端顺序。</p><button class="target-reset" type="button" id="reset">清空设置</button></div><div class="targets" id="targets"></div>`);
  const page = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="${SECURITY_ICON_DATA}"><title>设置 · RelayHub</title><script${nonceAttribute}>(()=>{try{const navigationType=performance.getEntriesByType('navigation')[0]?.type;if(navigationType!=='reload'&&sessionStorage.getItem('relayhub.sidebar.restore')==='expanded')document.documentElement.classList.add('sidebar-restore-expanded')}catch{}})();</script><style>
  :root { --paper:#f5f7f6; --panel:#ffffff; --ink:#17242b; --muted:#6d7a82; --quiet:#8b989c; --line:#dbe2e3; --line-soft:#e9eeee; --nav:#1c2a30; --nav-muted:#aab9bd; --accent:#bd781d; --blue:#2a6576; --mist:#f0f2ef; --green:#3b8064; --red:#b34b45; }
  * { box-sizing:border-box; }
  html { min-height:100%; scrollbar-gutter:stable; }
  body { min-height:100%; margin:0; overflow-x:hidden; background:var(--paper); color:var(--ink); font:14px/1.5 Inter, "Segoe UI", "Microsoft YaHei", sans-serif; }
  button, input { font:inherit; }
  button, a { -webkit-tap-highlight-color:transparent; }
  .shell { min-height:100vh; display:grid; grid-template-columns:72px minmax(0,1fr); background:var(--paper); transition:none; }
  .shell:not(.sidebar-collapsed) { grid-template-columns:252px minmax(0,1fr); }
  .side { position:relative; z-index:3; display:flex; min-width:0; min-height:100vh; flex-direction:column; gap:22px; overflow:visible; background:linear-gradient(180deg,#15272c 0%,#1c3035 100%); box-shadow:8px 0 28px rgba(21,39,44,.08); color:#eef4f2; padding:24px 16px 18px; transition:none; }
  .sidebar-toggle { position:absolute; top:78px; right:-11px; z-index:2; display:grid; place-items:center; width:24px; height:24px; padding:0; border:1px solid #4b656b; border-radius:50%; background:var(--nav); color:#d5e0df; font-size:0; line-height:1; box-shadow:0 4px 12px rgba(18,34,40,.16); cursor:pointer; }
  .sidebar-toggle::before { content:""; width:7px; height:7px; border-right:1.5px solid currentColor; border-bottom:1.5px solid currentColor; transform:rotate(-45deg); transition:transform .16s ease; }
  .shell:not(.sidebar-collapsed) .sidebar-toggle::before { transform:rotate(135deg); }
  .sidebar-toggle:hover { background:#2d454d; }
  .brand { display:flex; align-items:center; gap:11px; min-width:0; padding:0 9px 25px; }
  .brand-icon { width:27px; height:27px; flex:0 0 27px; border-radius:8px; object-fit:cover; }
  .brand > div { min-width:0; display:grid; gap:1px; }
  .brand strong { font-size:14px; letter-spacing:.04em; }
  .brand small { color:var(--nav-muted); font-size:9px; letter-spacing:.14em; }
  .company-logo { display:block; width:112px; height:21px; margin:7px 0 0; object-fit:contain; object-position:left center; filter:invert(1); mix-blend-mode:screen; opacity:.88; }
  .nav-label { color:var(--nav-muted); font-size:10px; letter-spacing:.13em; text-transform:uppercase; }
  nav { display:grid; gap:7px; }
  nav a { display:flex; align-items:center; min-height:42px; border-radius:10px; color:#dce7e4; padding:0 13px; text-decoration:none; transition:background .16s ease, color .16s ease; }
  nav a:hover, nav a.active { background:color-mix(in srgb, var(--accent) 20%, transparent); color:#fff; }
  .nav-icon { width:7px; height:7px; flex:0 0 7px; border:1px solid currentColor; border-radius:2px; }
  .nav-icon.round { border-radius:50%; }
  .side-foot { margin-top:auto; border-top:1px solid rgba(255,255,255,.1); padding-top:15px; color:var(--nav-muted); font-size:11px; }
  .side-foot a { color:#edf4f1; }
  .side-foot p { margin:8px 0 0; line-height:1.6; }
  .shell.sidebar-collapsed .side { padding-left:12px; padding-right:12px; }
  .shell.sidebar-collapsed .brand { justify-content:center; padding-left:0; padding-right:0; }
  .shell.sidebar-collapsed .brand > div, .shell.sidebar-collapsed .nav-label, .shell.sidebar-collapsed .nav-text, .shell.sidebar-collapsed .side-foot p { overflow:hidden; white-space:nowrap; opacity:0; pointer-events:none; }
  .shell.sidebar-collapsed nav a { justify-content:center; padding-left:0; padding-right:0; }
  .shell.sidebar-collapsed .side-foot { padding-left:0; padding-right:0; text-align:center; }
  .shell.sidebar-collapsed .side-foot a { display:block; overflow:hidden; width:100%; height:24px; font-size:0; }
  .shell.sidebar-collapsed .side-foot a::before { content:"←"; display:block; color:#edf4f1; font-size:18px; line-height:24px; }
  .main { min-width:0; padding:34px clamp(20px,4vw,60px) 56px; }
  .top { display:flex; align-items:flex-end; justify-content:space-between; gap:24px; margin-bottom:28px; }
  .crumb { color:var(--muted); font-size:12px; }
  .crumb a { color:var(--blue); text-decoration:none; }
  h1, h2, p { margin-top:0; }
  h1 { margin-bottom:7px; font-size:32px; letter-spacing:-.04em; }
  .lead { max-width:640px; margin-bottom:0; color:var(--muted); font-size:13px; }
  .btn { display:inline-flex; align-items:center; justify-content:center; min-height:38px; border:1px solid var(--line); border-radius:9px; background:var(--panel); color:var(--ink); padding:0 14px; text-decoration:none; cursor:pointer; transition:transform .16s ease, border-color .16s ease, background .16s ease; }
  .btn:hover { transform:translateY(-1px); border-color:var(--blue); }
  .btn.primary { border-color:var(--theme-primary, var(--blue)); background:var(--theme-primary, var(--blue)); color:#fff; }
  .btn.danger { border-color:color-mix(in srgb, var(--red) 50%, var(--line)); color:var(--red); }
  .layout { display:grid; grid-template-columns:minmax(0,1.08fr) minmax(340px,.92fr); gap:18px; align-items:start; }
  .panel { overflow:visible; border:1px solid var(--line); border-radius:16px; background:var(--panel); box-shadow:0 12px 30px rgba(28,42,48,.06); }
  .panel-head { border-radius:16px 16px 0 0; }
  .panel-head { border-bottom:1px solid var(--line-soft); background:linear-gradient(130deg, color-mix(in srgb, var(--mist) 80%, var(--panel)), var(--panel)); padding:21px 23px 17px; }
  .panel-head h2 { margin-bottom:5px; font-size:17px; letter-spacing:-.02em; }
  .panel-head p { margin-bottom:0; color:var(--muted); font-size:12px; }
  .targets { display:grid; gap:10px; padding:13px 22px 20px; }
  .target-group { overflow:hidden; border:1px solid var(--line); border-radius:11px; background:color-mix(in srgb, var(--mist) 42%, var(--panel)); }
  .target-group-head { display:flex; align-items:center; justify-content:space-between; gap:12px; border-bottom:1px solid var(--line-soft); padding:10px 12px 8px; }
  .target-group-head strong { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:12px; }
  .target-group-head small { color:var(--muted); font-size:10px; white-space:nowrap; }
  .target-chips { display:flex; flex-wrap:wrap; gap:7px; padding:10px 12px 12px; }
  .target-chip { display:inline-flex; align-items:center; gap:7px; border:1px solid var(--line); border-radius:7px; background:var(--panel); color:var(--ink); padding:5px 7px 5px 9px; font-size:11px; }
  .target-chip-remove { position:relative; display:inline-flex; align-items:center; justify-content:center; flex:0 0 18px; width:18px; height:18px; padding:0; border:0; border-radius:5px; appearance:none; background:transparent; color:var(--quiet); cursor:pointer; font-size:0; }
  .target-chip-remove::before { content:"×"; display:block; font:400 15px/18px Arial, sans-serif; transform:translateY(-1px); }
  .target-chip-remove:hover { background:color-mix(in srgb, var(--red) 10%, var(--panel)); color:var(--red); }
  .form { display:grid; gap:16px; padding:22px; }
  label { display:grid; gap:7px; color:var(--muted); font-size:12px; }
  input { width:100%; min-height:40px; border:1px solid var(--line); border-radius:9px; outline:0; background:var(--paper); color:var(--ink); padding:0 11px; }
  input:focus { border-color:var(--blue); box-shadow:0 0 0 3px color-mix(in srgb, var(--blue) 14%, transparent); }
  .form-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
  .custom-select { position:relative; }
  .custom-select-trigger { width:100%; min-height:40px; border:1px solid var(--line); border-radius:9px; background:var(--paper); color:var(--ink); padding:0 11px; text-align:left; cursor:pointer; }
  .custom-select.open .custom-select-trigger { border-color:var(--blue); }
  .custom-select-menu { position:absolute; z-index:3; top:calc(100% + 6px); left:0; right:0; display:none; overflow:hidden; border:1px solid var(--line); border-radius:10px; background:var(--panel); box-shadow:0 12px 24px rgba(28,42,48,.14); padding:4px; }
  .custom-select.open .custom-select-menu { display:grid; }
  .custom-select-option { border:0; border-radius:7px; background:transparent; color:var(--ink); padding:8px 9px; text-align:left; cursor:pointer; }
  .custom-select-option:hover, .custom-select-option.selected { background:var(--mist); color:var(--blue); }
  .form-foot { display:flex; justify-content:flex-end; gap:9px; padding-top:2px; }
  .info { margin:0 22px 22px; border:1px solid color-mix(in srgb, var(--accent) 26%, var(--line)); border-radius:10px; background:color-mix(in srgb, var(--accent) 7%, var(--panel)); color:var(--muted); padding:12px 13px; font-size:11px; }
  .info strong { display:block; margin-bottom:3px; color:var(--ink); font-size:12px; }
  .personnel-list { display:grid; gap:8px; padding:0 22px 22px; }
  .personnel-row { display:flex; align-items:center; justify-content:space-between; gap:12px; border:1px solid var(--line); border-radius:10px; background:color-mix(in srgb, var(--mist) 30%, var(--panel)); padding:10px 12px; }
  .personnel-main { min-width:0; display:grid; gap:2px; }
  .personnel-main strong { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:13px; }
  .personnel-main small { color:var(--muted); font-size:10px; }
  .personnel-empty { color:var(--muted); padding:0 0 4px; font-size:11px; }
  .personnel-match-picker { display:grid; gap:11px; border:1px solid color-mix(in srgb,var(--blue) 32%,var(--line)); border-radius:12px; background:color-mix(in srgb,var(--blue) 5%,var(--panel)); padding:13px; }
  .personnel-match-heading { display:flex; align-items:baseline; justify-content:space-between; gap:12px; }
  .personnel-match-heading strong { color:var(--ink); font-size:12px; }
  .personnel-match-heading span { color:var(--muted); font-size:10px; }
  .personnel-match-select { position:relative; }
  .personnel-match-select .custom-select-trigger { min-height:40px; background:var(--panel); }
  .personnel-match-select .custom-select-menu { max-height:220px; overflow:auto; }
  .personnel-match-option { display:grid; gap:2px; border:0; border-radius:7px; background:transparent; color:var(--ink); padding:8px 9px; text-align:left; cursor:pointer; }
  .personnel-match-option strong { font-size:12px; font-weight:600; }
  .personnel-match-option small { color:var(--muted); font-size:10px; }
  .personnel-match-option:hover, .personnel-match-option.selected { background:var(--mist); color:var(--blue); }
  .personnel-match-preview { display:flex; flex-wrap:wrap; gap:6px; min-height:18px; color:var(--muted); font-size:10px; }
  .personnel-match-tag { display:inline-flex; align-items:center; border:1px solid var(--line); border-radius:999px; background:var(--panel); padding:3px 7px; }
  .personnel-match-actions { display:flex; justify-content:flex-end; gap:8px; }
  .notice, .confirm-backdrop { position:fixed; inset:0; z-index:10; }
  .notice { top:50%; right:auto; bottom:auto; left:50%; display:flex; align-items:center; gap:10px; min-width:260px; max-width:420px; transform:translate(-50%,-50%); border:1px solid var(--line); border-radius:12px; background:var(--panel); box-shadow:0 14px 30px rgba(28,42,48,.18); padding:12px 14px; }
  .notice[hidden], .confirm-backdrop[hidden] { display:none; }
  .notice-copy { display:grid; gap:1px; flex:1; }
  .notice-title { font-size:12px; }
  .notice-message { color:var(--muted); font-size:11px; }
  .notice-close { border:0; background:transparent; color:var(--muted); font-size:18px; cursor:pointer; }
  .confirm-backdrop { display:grid; place-items:center; background:rgba(14,24,28,.42); padding:20px; }
  .confirm-dialog { width:min(420px,100%); border:1px solid var(--line); border-radius:16px; background:var(--panel); box-shadow:0 20px 50px rgba(14,24,28,.25); padding:22px; }
  .confirm-kicker { color:var(--accent); font-size:11px; }
  .confirm-dialog h2 { margin:5px 0 6px; font-size:19px; }
  .confirm-dialog p { color:var(--muted); font-size:12px; }
  .confirm-actions { display:flex; justify-content:flex-end; gap:9px; }
  @media (max-width:850px) { .shell, .shell.sidebar-collapsed { grid-template-columns:1fr; } .side { min-height:auto; padding:18px 20px; } .sidebar-toggle { display:none; } .side-foot { margin-top:4px; } .layout { grid-template-columns:1fr; } .main { padding:28px 20px 40px; } }
  @media (max-width:560px) { .top { align-items:flex-start; flex-direction:column; gap:14px; } .form-grid { grid-template-columns:1fr; } .targets { padding-left:14px; padding-right:14px; } .target-group-head { padding-left:10px; padding-right:10px; } .target-chips { padding-left:10px; padding-right:10px; } }
    /* Same workbench language as the overview: paper, graphite, and quiet controls. */
    :root { --paper:#eef2f0; --panel:#fffefa; --ink:#17272b; --muted:#617176; --quiet:#879491; --line:#d7e1df; --line-soft:#e9efed; }
    body { background:var(--paper); }
    .side { background:linear-gradient(180deg,#15272c 0%,#1c3035 100%); box-shadow:8px 0 28px rgba(21,39,44,.08); }
    .main { padding-top:38px; }
    .top { margin-bottom:32px; }
    .panel { border-radius:18px; box-shadow:0 14px 32px rgba(30,48,52,.06); }
    .panel-head { padding:23px 25px 19px; background:color-mix(in srgb,var(--mist) 66%,var(--panel)); }
    .targets { gap:12px; padding:16px 24px 24px; }
    .target-group { border-radius:13px; background:color-mix(in srgb,var(--mist) 32%,var(--panel)); }
    .target-chip { border-radius:9px; padding:6px 8px 6px 10px; }
    .form { gap:18px; padding:24px; }
    input { min-height:44px; border-radius:10px; background:var(--panel); }
    input:hover { border-color:#b8c9c7; }
    .custom-select { position:relative; min-width:0; z-index:1; }
    .custom-select.open { z-index:30; }
    .custom-select-trigger { position:relative; display:flex; align-items:center; justify-content:space-between; gap:12px; width:100%; min-height:44px; border:1px solid var(--line); border-radius:10px; background:var(--panel); color:var(--ink); padding:0 38px 0 12px; text-align:left; cursor:pointer; transition:border-color .16s ease,box-shadow .16s ease,background .16s ease; }
    .custom-select-trigger::after { content:""; position:absolute; right:15px; top:50%; width:7px; height:7px; border-right:1.5px solid currentColor; border-bottom:1.5px solid currentColor; transform:translateY(-65%) rotate(45deg); transition:transform .16s ease,color .16s ease; color:var(--muted); }
    .custom-select.open .custom-select-trigger,.custom-select-trigger:focus-visible { border-color:var(--theme-primary,var(--blue)); box-shadow:0 0 0 4px color-mix(in srgb,var(--theme-primary,var(--blue)) 12%,transparent); outline:0; }
    .custom-select.open .custom-select-trigger::after { transform:translateY(-25%) rotate(225deg); color:var(--theme-primary,var(--blue)); }
    .custom-select-menu { position:absolute; top:calc(100% + 7px); left:0; right:0; z-index:50; display:grid; max-height:236px; overflow-x:hidden; overflow-y:auto; overscroll-behavior:contain; scrollbar-gutter:stable; visibility:hidden; opacity:0; transform:translateY(-5px); pointer-events:none; border:1px solid var(--line); border-radius:12px; background:var(--panel); box-shadow:0 18px 38px rgba(19,39,43,.18); padding:6px; transition:opacity .14s ease,transform .14s ease,visibility .14s ease; }
    .custom-select.open .custom-select-menu { visibility:visible; opacity:1; transform:none; pointer-events:auto; }
    .custom-select-menu::-webkit-scrollbar { width:9px; }
    .custom-select-menu::-webkit-scrollbar-thumb { border:3px solid transparent; border-radius:9px; background:color-mix(in srgb,var(--muted) 38%,transparent); background-clip:padding-box; }
    .custom-select-option { display:flex; align-items:center; justify-content:space-between; width:100%; min-height:38px; border:0; border-radius:8px; background:transparent; color:var(--ink); padding:8px 10px; text-align:left; cursor:pointer; }
    .custom-select-option::after { content:""; width:15px; height:15px; border-radius:50%; opacity:0; background:var(--theme-primary,var(--blue)); box-shadow:inset 0 0 0 4px var(--panel); }
    .custom-select-option:hover,.custom-select-option:focus-visible,.custom-select-option.selected { outline:0; background:color-mix(in srgb,var(--theme-primary,var(--blue)) 10%,var(--panel)); color:var(--theme-secondary,var(--blue)); }
    .custom-select-option.selected { font-weight:700; }
    .custom-select-option.selected::after { opacity:1; }
    .btn { min-height:40px; border-radius:10px; }
    .btn.primary { box-shadow:0 5px 12px color-mix(in srgb,var(--theme-primary,var(--blue)) 18%,transparent); }
    .info { border-radius:12px; padding:14px 15px; }
    .notice { border-radius:16px; box-shadow:0 22px 60px rgba(16,29,34,.22); }
    @media (max-width:560px) { .form { padding:20px 16px; } .targets { padding-left:16px; padding-right:16px; } }
    .target-group { position:relative; transition:border-color .16s ease,box-shadow .16s ease,opacity .16s ease,transform .16s ease; }
    .target-group[draggable="true"], .target-chip[draggable="true"] { cursor:grab; }
    .target-group[draggable="true"]:active, .target-chip[draggable="true"]:active { cursor:grabbing; }
    .target-group.dragging, .target-chip.dragging { opacity:.58; }
    .target-group.drop-target { border-color:var(--theme-primary,var(--blue)); box-shadow:0 0 0 3px color-mix(in srgb,var(--theme-primary,var(--blue)) 14%,transparent); transform:translateY(-1px); }
    .target-group-head { align-items:center; min-height:48px; }
    .target-group-title, .target-group-actions { display:flex; align-items:center; min-width:0; }
    .target-group-title { gap:8px; }
    .target-group-actions { gap:10px; }
    .target-group-head strong, .target-group-project-name { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:13px; }
    .target-group-project-name { border:0; background:transparent; color:var(--ink); padding:2px 0; font-family:inherit; font-size:13px; font-weight:600; line-height:1.25; text-align:left; cursor:text; }
    .target-group-project-name:hover, .target-group-project-name:focus-visible { color:var(--theme-primary, var(--blue)); outline:0; }
    .target-group-project-input { min-width:0; width:min(220px,100%); border:1px solid var(--theme-primary, var(--blue)); border-radius:7px; background:var(--panel); color:var(--ink); padding:5px 8px; font-family:inherit; font-size:13px; font-weight:600; line-height:1.25; box-shadow:0 0 0 3px color-mix(in srgb,var(--theme-primary, var(--blue)) 12%,transparent); }
    .target-group-head small { overflow:hidden; text-overflow:ellipsis; }
    .target-drag-handle, .target-group-grip, .target-chip-grip { color:var(--quiet); font-size:15px; line-height:1; letter-spacing:-.16em; user-select:none; }
    .target-drag-handle { cursor:grab; } .target-group-grip { cursor:grab; margin-right:2px; }
    .target-group-grip { cursor:grab; margin-right:2px; }
    .target-group-add { display:inline-flex; align-items:center; justify-content:center; width:24px; height:24px; flex:0 0 24px; border:1px solid var(--line); border-radius:7px; background:var(--panel); color:var(--theme-primary,var(--blue)); padding:0; font:700 16px/1 Arial,sans-serif; cursor:pointer; transition:border-color .16s ease,background .16s ease,color .16s ease,transform .16s ease; }
    .target-group-add:hover, .target-group-add:focus-visible { border-color:var(--theme-primary,var(--blue)); background:color-mix(in srgb,var(--theme-primary,var(--blue)) 9%,var(--panel)); color:var(--theme-secondary,var(--blue)); outline:0; transform:translateY(-1px); }
    .target-chips { align-items:stretch; }
    .target-chip { gap:6px; transition:border-color .16s ease,box-shadow .16s ease,opacity .16s ease,transform .16s ease; }
    .target-chip.drop-target { border-color:var(--theme-primary,var(--blue)); box-shadow:0 0 0 3px color-mix(in srgb,var(--theme-primary,var(--blue)) 12%,transparent); transform:translateY(-1px); }
    .target-chip-grip { font-size:13px; }
    .target-chip-label { min-width:0; }
    .target-chip-remove { cursor:pointer; }
    .form.is-attention { box-shadow:0 0 0 4px color-mix(in srgb,var(--theme-primary,var(--blue)) 14%,transparent); transition:box-shadow .2s ease; }
    @media (max-width:560px) {
      .target-group-head { flex-wrap:wrap; gap:8px; }
      .target-group-title, .target-group-actions { flex:1 0 100%; }
      .target-group-title strong { white-space:normal; overflow-wrap:anywhere; }
      .target-group-actions { justify-content:space-between; gap:7px; }
      .target-group-project-action { white-space:nowrap; }
    }
    .target-add-backdrop { position:fixed; inset:0; z-index:90; display:grid; place-items:center; padding:20px; background:rgba(16,29,34,.45); }
    .target-add-backdrop[hidden] { display:none; }
    .target-add-dialog { width:min(480px,100%); overflow:visible; border:1px solid var(--line-soft); border-radius:18px; background:var(--panel); box-shadow:0 24px 70px rgba(16,29,34,.22); }
    .target-add-head { display:flex; align-items:flex-start; justify-content:space-between; gap:18px; border-bottom:1px solid var(--line-soft); padding:22px 24px 18px; }
    .target-add-head h2 { margin:4px 0 5px; font-size:20px; line-height:1.2; }
    .target-add-head p { margin:0; color:var(--muted); font-size:12px; }
    .target-add-kicker { color:var(--theme-primary,var(--blue)); font-size:10px; font-weight:800; letter-spacing:.12em; text-transform:uppercase; }
    ${TARGET_ADD_CONTROL_STYLES}
    .target-add-form { display:grid; gap:16px; padding:22px 24px 24px; }
    .target-add-form label { display:grid; gap:7px; color:var(--muted); font-size:12px; font-weight:700; }
    .target-add-head p:empty { display:none; }
     .target-add-logo-input { position:absolute; width:1px; height:1px; opacity:0; pointer-events:none; }
     .target-add-logo-stage { display:grid; justify-items:center; }
     .target-add-logo-button { position:relative; display:grid; place-items:center; width:64px; height:64px; padding:0; border:0; border-radius:16px; background:transparent; cursor:pointer; }
     .target-add-logo-button:hover { background:var(--mist); }
     .target-add-logo-button:focus-visible { outline:2px solid var(--blue); outline-offset:3px; }
     .target-add-logo-button .project-logo { width:56px; height:56px; flex-basis:56px; border-radius:14px; box-shadow:0 4px 12px rgba(22,36,43,.08); }
     .target-add-logo-actions { display:flex; justify-content:center; gap:8px; }
    .target-add-logo-tool { display:grid; place-items:center; width:34px; height:34px; padding:0; border:1px solid var(--line); border-radius:50%; background:var(--panel); color:var(--ink); font-size:18px; line-height:1; cursor:pointer; }
    .target-add-logo-tool:hover { border-color:var(--blue); color:var(--blue); background:var(--mist); }
    .target-add-logo-tool.danger { color:var(--red); }
    .target-add-logo-tool.restore { color:var(--blue); }
    .target-add-logo-tool:disabled { border-color:var(--line-soft); background:var(--mist); color:var(--muted); cursor:not-allowed; opacity:.58; }
    .target-group-logo-button { display:inline-grid; place-items:center; flex:0 0 30px; width:30px; height:30px; padding:0; border:0; border-radius:8px; background:transparent; cursor:pointer; }
    .target-group-logo-button:hover { background:var(--mist); }
    .target-group-logo-button:focus-visible { outline:2px solid var(--blue); outline-offset:2px; }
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
     .target-logo-editor-backdrop { z-index:110; }
     .target-logo-editor-dialog { display:flex; flex-direction:column; width:min(360px,calc(100vw - 24px)); aspect-ratio:1; overflow:hidden; border:1px solid var(--line-soft); border-radius:18px; background:var(--panel); box-shadow:0 24px 70px rgba(16,29,34,.22); }
     .target-logo-editor-head { display:flex; align-items:flex-start; justify-content:space-between; gap:18px; border-bottom:1px solid var(--line-soft); padding:20px 22px 16px; }
     .target-logo-editor-head h2 { margin:4px 0 0; font-size:18px; line-height:1.2; }
     .target-logo-editor-body { display:grid; flex:1; align-content:center; gap:10px; justify-items:center; padding:12px 22px 14px; }
     .target-logo-editor-body .target-add-logo-editor { justify-items:center; width:100%; }
     .target-logo-editor-actions { display:flex; align-items:center; justify-content:flex-end; gap:8px; width:100%; }
     .target-logo-editor-actions .target-add-logo-actions { margin-right:auto; }
     .target-logo-editor-actions .btn { min-width:64px; }
     .target-logo-editor-dialog .target-add-logo-canvas { width:min(100%,168px); }
  .target-add-form .form-foot { display:flex; justify-content:flex-end; gap:10px; padding-top:4px; }
  html.sidebar-restore-expanded .shell { grid-template-columns:252px minmax(0,1fr); }
  html.sidebar-restore-expanded .shell.sidebar-collapsed .side { padding-left:14px; padding-right:14px; }
  html.sidebar-restore-expanded .shell.sidebar-collapsed .brand { justify-content:flex-start; padding-left:9px; padding-right:9px; }
  html.sidebar-restore-expanded .shell.sidebar-collapsed .brand > div, html.sidebar-restore-expanded .shell.sidebar-collapsed .nav-label, html.sidebar-restore-expanded .shell.sidebar-collapsed .nav-text, html.sidebar-restore-expanded .shell.sidebar-collapsed .side-foot p { opacity:1; pointer-events:auto; }
  html.sidebar-restore-expanded .shell.sidebar-collapsed .nav-text { overflow:visible; white-space:normal; }
  html.sidebar-restore-expanded .shell.sidebar-collapsed nav a { justify-content:flex-start; padding-left:13px; padding-right:13px; }
  html.sidebar-restore-expanded .shell.sidebar-collapsed .side-foot { padding-left:9px; padding-right:9px; text-align:left; }
  html.sidebar-restore-expanded .shell.sidebar-collapsed .side-foot a { display:inline; width:auto; height:auto; font-size:inherit; }
  html.sidebar-restore-expanded .shell.sidebar-collapsed .side-foot a::before { display:none; }
  @media (max-width:900px) and (min-width:681px) { html.sidebar-restore-expanded .shell { grid-template-columns:208px minmax(0,1fr); } }
  @media (max-width:850px) { .shell, .shell.sidebar-collapsed { grid-template-columns:1fr; } }
  /* Keep the settings workbench inside the available column at every desktop width. */
  .main, .top, .layout, .layout > .panel, .panel-head, .panel-head p, .targets, .target-group, .target-chips { min-width:0; }
  .main { width:100%; overflow:visible; }
  .panel-head p { max-width:100%; overflow-wrap:anywhere; }
  .target-chip-label { min-width:0; max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .layout { grid-template-columns:minmax(0,1fr) minmax(300px,360px); }
  @media (max-width:1120px) and (min-width:851px) {
    .layout { grid-template-columns:minmax(0,1fr); }
    .top { align-items:flex-start; }
    .top > div { min-width:0; }
    .top > .btn { flex:0 0 auto; }
    .main { padding-left:32px; padding-right:32px; }
  }
  @media (max-width:850px) {
    .side { min-height:0; }
    .main { padding:28px 20px 40px; }
    .top { align-items:flex-start; flex-direction:column; gap:14px; }
    .top > .btn { width:max-content; }
    .layout { grid-template-columns:minmax(0,1fr); }
  }
  @media (max-width:560px) { .target-add-backdrop { padding:12px; } .target-add-head { padding:20px 18px 16px; } .target-add-form { padding:20px 18px 22px; } }
   ${PLATFORM_ICON_STYLES}
   ${PROJECT_LOGO_STYLES}
    .layout { grid-template-columns:repeat(12,minmax(0,1fr)); gap:16px; align-items:start; }
    .targets-panel { grid-column:1 / -1; }
    .platform-panel { display:none; }
    .targets-panel .panel-head { display:flex; align-items:flex-start; justify-content:space-between; gap:16px; }
    .targets-panel .panel-head > div { min-width:0; }
    .target-reset { flex:0 0 auto; border:0; background:transparent; color:var(--muted); padding:2px 0; font-size:11px; cursor:pointer; }
    .target-reset:hover, .target-reset:focus-visible { color:var(--red); outline:0; }
    .personnel-panel { grid-column:1 / -1; }
    .targets { min-height:230px; }
    .targets-empty { display:grid; place-items:center; min-height:180px; border:1px dashed var(--line); border-radius:10px; color:var(--muted); font-size:12px; background:color-mix(in srgb,var(--mist) 34%,var(--panel)); }
    .platform-panel .form { grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px; }
    .platform-panel .form-foot { grid-column:1 / -1; }
    .target-add-placeholder { display:flex; align-items:center; gap:12px; width:100%; min-height:72px; border:1px dashed var(--line); border-radius:12px; background:transparent; color:var(--muted); padding:12px 14px; text-align:left; cursor:pointer; }
    .target-add-placeholder:hover, .target-add-placeholder:focus-visible { border-color:var(--theme-primary,var(--blue)); background:color-mix(in srgb,var(--theme-primary,var(--blue)) 5%,var(--panel)); color:var(--ink); outline:0; }
    .target-add-placeholder-icon { display:grid; place-items:center; width:32px; height:32px; flex:0 0 32px; border:1px solid currentColor; border-radius:9px; color:var(--theme-primary,var(--blue)); font-size:22px; line-height:1; }
    .target-add-placeholder span:last-child { display:grid; gap:2px; min-width:0; }
    .target-add-placeholder strong { color:var(--ink); font-size:13px; font-weight:600; }
    .target-add-placeholder small { color:var(--muted); font-size:11px; }
    .personnel-list-column { min-width:0; display:grid; align-content:start; gap:12px; padding:22px 24px 24px; }
    .personnel-list-heading { display:flex; align-items:baseline; justify-content:space-between; gap:12px; }
    .personnel-list-heading strong { font-size:13px; }
    .personnel-list-heading span { color:var(--muted); font-size:11px; }
    .personnel-list { padding:0; }
    .personnel-empty { min-height:112px; display:grid; place-items:center; border:1px dashed var(--line); border-radius:10px; padding:16px; }
    .info { display:grid; gap:3px; border-left:3px solid var(--accent); border-radius:0 8px 8px 0; }
    @media (max-width:850px) and (min-width:561px) { .targets-panel, .platform-panel { grid-column:1 / -1; } }
    @media (max-width:560px) { .layout { grid-template-columns:minmax(0,1fr); gap:16px; } .targets-panel, .platform-panel, .personnel-panel { grid-column:1; } .platform-panel .form { grid-template-columns:minmax(0,1fr); } .platform-panel .form-foot { grid-column:auto; } .personnel-list-column { padding:20px 16px 22px; } }${SETTINGS_SECTION_STYLES}</style></head><body><div class="shell sidebar-collapsed" id="settings-shell"><aside class="side"><button class="sidebar-toggle" id="settings-sidebar-toggle" type="button" aria-label="展开侧边栏" title="展开侧边栏"></button><div class="brand"><img class="brand-icon" src="${SECURITY_ICON_DATA}" alt="安全图标"><div><strong>RELAYHUB</strong><small>TEST MANAGEMENT</small><img class="company-logo" src="${NEEWER_LOGO_DATA}" alt="NEEWER"></div></div><div class="nav-label">设置模块</div><nav><a class="active" href="/management?view=settings"><span class="nav-icon"></span><span class="nav-text">适配范围</span></a><a href="/weekly-reports"><span class="nav-icon round"></span><span class="nav-text">智能周报</span></a></nav><div class="side-foot"><a href="/management" style="color:inherit;text-decoration:none"><span>← 返回测试工作台</span></a><p>设置只管理平台偏好和范围，不切换测试业务视图。</p></div></aside><main class="main"><div class="top"><div><div class="crumb"><a href="/management">Quality lab</a> / <strong>设置</strong></div><h1>设置</h1><p class="lead">集中管理测试平台的工作范围和运行偏好，后续设置模块可继续扩展。</p></div><a class="btn primary" href="/management">返回测试总览</a></div><div class="layout">${platformMarkup}${personnelMarkup}</div></main></div><div class="notice" id="notice" role="status" aria-live="polite" hidden><span class="notice-icon" aria-hidden="true"></span><div class="notice-copy"><strong class="notice-title">操作完成</strong><span class="notice-message"></span></div><button class="notice-close" type="button" aria-label="关闭提示">×</button></div><div class="confirm-backdrop" id="confirm" hidden><div class="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-message"><div class="confirm-icon" aria-hidden="true">!</div><div class="confirm-copy"><span class="confirm-kicker">请确认操作</span><h2 id="confirm-title">确认继续？</h2><p id="confirm-message"></p></div><div class="confirm-actions"><button class="btn" type="button" id="confirm-cancel">取消</button><button class="btn danger" type="button" id="confirm-accept">确认</button></div></div></div><div class="modal-backdrop target-add-backdrop" id="target-add-modal" hidden><div class="target-add-dialog" role="dialog" aria-modal="true" aria-labelledby="target-add-title"><div class="target-add-head"><div><span class="target-add-kicker">项目平台</span><h2 id="target-add-title">新增项目平台</h2><p>填写项目名称并选择一个适配平台。</p></div><button class="target-add-close" id="target-add-close" type="button" aria-label="关闭新增平台" title="关闭"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="m6 6 12 12M6 18 18 6"/></svg></button></div><form class="target-add-form" id="target-add-form"><label>项目<input id="target-add-project" placeholder="例如：项目名称"></label><label id="target-add-platform-field">平台<div class="custom-select" id="target-add-platform-select"><input type="hidden" id="target-add-platform" value="android"><button type="button" class="custom-select-trigger" aria-haspopup="listbox" aria-expanded="false">Android</button><div class="custom-select-menu" role="listbox"></div></div></label><div class="form-foot"><button class="btn" type="button" id="target-add-cancel">取消</button><button class="btn primary" id="target-add-submit" type="submit">新增平台</button></div></form></div></div><div class="modal-backdrop target-add-backdrop target-logo-editor-backdrop" id="target-logo-editor-modal" hidden><div class="target-logo-editor-dialog" role="dialog" aria-modal="true" aria-labelledby="target-logo-editor-title"><div class="target-logo-editor-head"><div><span class="target-add-kicker">项目 LOGO</span><h2 id="target-logo-editor-title">编辑 LOGO</h2></div><button class="target-add-close" id="target-logo-editor-close" type="button" aria-label="关闭 LOGO 编辑器" title="关闭"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="m6 6 12 12M6 18 18 6"/></svg></button></div><div class="target-logo-editor-body"><input id="target-add-logo" class="target-add-logo-input" type="file" accept="image/png,image/jpeg,image/webp"><div class="target-add-logo-editor" id="target-add-logo-editor"><div class="target-add-logo-canvas" id="target-add-logo-canvas"><img id="target-add-logo-crop-image" alt="LOGO 裁剪预览"><div class="target-add-logo-crop" id="target-add-logo-crop" role="application" aria-label="LOGO 裁剪框"><span class="target-add-logo-handle" data-corner="nw" aria-label="拖动左上角"></span><span class="target-add-logo-handle" data-corner="ne" aria-label="拖动右上角"></span><span class="target-add-logo-handle" data-corner="sw" aria-label="拖动左下角"></span><span class="target-add-logo-handle" data-corner="se" aria-label="拖动右下角"></span></div></div><div class="target-add-logo-actions"><button class="target-add-logo-tool" id="target-add-logo-pick" type="button" aria-label="选择或替换 LOGO" title="选择或替换 LOGO">↥</button><button class="target-add-logo-tool danger" id="target-add-logo-clear" type="button" aria-label="删除 LOGO，恢复默认图标" title="删除 LOGO，恢复默认图标">×</button><button class="target-add-logo-tool restore" id="target-add-logo-restore" type="button" aria-label="恢复原有 LOGO" title="恢复原有 LOGO" disabled>↺</button></div></div><div class="target-logo-editor-actions"><button class="btn" type="button" id="target-logo-editor-cancel">取消</button><button class="btn primary" type="button" id="target-logo-editor-save">完成</button></div></div></div></div><script${nonceAttribute}>(()=>{${sharedScript}const settingsShell=document.querySelector('#settings-shell');const settingsSidebarToggle=document.querySelector('#settings-sidebar-toggle');const sidebarRestoreKey='relayhub.sidebar.restore';let restoreExpanded=false;try{const navigationType=performance.getEntriesByType('navigation')[0]?.type;if(navigationType==='reload')sessionStorage.removeItem(sidebarRestoreKey);restoreExpanded=navigationType!=='reload'&&sessionStorage.getItem(sidebarRestoreKey)==='expanded';sessionStorage.removeItem(sidebarRestoreKey)}catch{}const setSidebarCollapsed=collapsed=>{settingsShell.classList.toggle('sidebar-collapsed',collapsed);settingsSidebarToggle.setAttribute('aria-label',collapsed?'展开侧边栏':'折叠侧边栏');settingsSidebarToggle.title=collapsed?'展开侧边栏':'折叠侧边栏'};if(restoreExpanded)setSidebarCollapsed(false);document.documentElement.classList.remove('sidebar-restore-expanded');settingsSidebarToggle.addEventListener('click',()=>setSidebarCollapsed(!settingsShell.classList.contains('sidebar-collapsed')));document.querySelectorAll('a[href^="/management"],a[href^="/weekly-reports"]').forEach(link=>link.addEventListener('click',()=>{try{sessionStorage.setItem(sidebarRestoreKey,settingsShell.classList.contains('sidebar-collapsed')?'collapsed':'expanded')}catch{}}));const initial=${boardJson};${SETTINGS_SECTION_SCRIPT}const defaultTargets=${defaultTargetsJson};const defaults=defaultTargets.map(target=>[target.kind,target.name,target.platform]);let targets=initial.targets||[];let projects=initial.projects||[];let personnel=initial.personnel||[];const personnelRoleOptions=[['tester','测试人员'],['developer','开发人员']];const personnelRoleLabel=value=>personnelRoleOptions.find(option=>option[0]===value)?.[1]||value;const renderPersonnel=()=>{const root=document.querySelector('#personnel-list');if(!root)return;root.innerHTML=personnel.length?personnel.map(person=>'<div class="personnel-row"><div class="personnel-main"><strong>'+esc(person.name)+'</strong><small>'+esc(personnelRoleLabel(person.role))+' · DingTalk userid 已匹配</small></div><button type="button" class="target-group-project-action danger" data-personnel-delete="'+esc(person.id)+'">删除</button></div>').join(''):'<div class="personnel-empty">暂未配置人员</div>';};let personnelMatches=[];let personnelMatchName='';let personnelMatchRole='tester';const candidateLabel=candidate=>[candidate.name||personnelMatchName,candidate.department,candidate.position,candidate.jobNumber].filter(Boolean).join(' · ')||('钉钉联系人 · '+candidate.userId);const candidateMeta=candidate=>[candidate.department&&('部门：'+candidate.department),candidate.position&&('职位：'+candidate.position),candidate.jobNumber&&('工号：'+candidate.jobNumber),candidate.userId&&('userId：'+candidate.userId)].filter(Boolean).join(' · ');const renderPersonnelMatchPreview=()=>{const input=document.querySelector('#personnel-match-select');const preview=document.querySelector('#personnel-match-preview');if(!input||!preview)return;const candidate=personnelMatches.find(value=>value.userId===input.value);preview.replaceChildren();if(!candidate)return;candidateMeta(candidate).split(' · ').filter(Boolean).forEach(value=>{const tag=document.createElement('span');tag.className='personnel-match-tag';tag.textContent=value;preview.appendChild(tag);});};const closePersonnelMatchMenu=()=>{const root=document.querySelector('#personnel-match-select-root');const trigger=document.querySelector('#personnel-match-trigger');if(root)root.classList.remove('open');if(trigger)trigger.setAttribute('aria-expanded','false');};const openPersonnelMatchPicker=candidates=>{personnelMatches=candidates.filter(value=>value&&typeof value.userId==='string'&&value.userId.trim());const picker=document.querySelector('#personnel-match-picker');const root=document.querySelector('#personnel-match-select-root');const input=document.querySelector('#personnel-match-select');const trigger=document.querySelector('#personnel-match-trigger');const menu=document.querySelector('#personnel-match-options');if(!picker||!root||!input||!trigger||!menu)return;input.value=personnelMatches[0]?.userId||'';trigger.textContent=personnelMatches[0]?candidateLabel(personnelMatches[0]):'请选择联系人';menu.replaceChildren(...personnelMatches.map((candidate,index)=>{const option=document.createElement('button');option.type='button';option.className='personnel-match-option'+(index===0?' selected':'');option.setAttribute('role','option');option.setAttribute('aria-selected',String(index===0));option.innerHTML='<strong>'+esc(candidate.name||personnelMatchName)+'</strong><small>'+esc(candidateMeta(candidate)||('userId：'+candidate.userId))+'</small>';option.onclick=event=>{event.stopPropagation();input.value=candidate.userId;trigger.textContent=candidateLabel(candidate);menu.querySelectorAll('.personnel-match-option').forEach(item=>{item.classList.remove('selected');item.setAttribute('aria-selected','false');});option.classList.add('selected');option.setAttribute('aria-selected','true');closePersonnelMatchMenu();renderPersonnelMatchPreview();};return option;}));trigger.onclick=event=>{event.stopPropagation();const open=root.classList.toggle('open');trigger.setAttribute('aria-expanded',String(open));};if(!root.dataset.bound){root.dataset.bound='true';document.addEventListener('click',event=>{if(!root.contains(event.target))closePersonnelMatchMenu();});}picker.hidden=!personnelMatches.length;renderPersonnelMatchPreview();trigger.focus();};const closePersonnelMatchPicker=()=>{personnelMatches=[];closePersonnelMatchMenu();const picker=document.querySelector('#personnel-match-picker');if(picker)picker.hidden=true;};setupSelect('personnel-role',personnelRoleOptions,'tester');document.querySelector('#personnel-form')?.addEventListener('submit',async event=>{event.preventDefault();const form=event.currentTarget;const name=document.querySelector('#personnel-name')?.value.trim()||'';const role=document.querySelector('#personnel-role')?.value||'tester';if(!name){showNotice('请输入姓名',true);return}personnelMatchName=name;personnelMatchRole=role;const button=event.submitter||form.querySelector('button[type=submit]');setButtonBusy(button,'查询中…');try{const person=await request('/api/v1/management/personnel',{method:'POST',body:JSON.stringify({name,role})});personnel=[...personnel,person];renderPersonnel();closePersonnelMatchPicker();window.dispatchEvent(new CustomEvent('relayhub:settings-saved'));form.reset();setupSelect('personnel-role',personnelRoleOptions,'tester');showNotice('已匹配钉钉联系人并新增人员')}catch(error){if(Array.isArray(error.candidates)&&error.candidates.length>1){openPersonnelMatchPicker(error.candidates);showNotice('请选择正确的钉钉联系人',true)}else showNotice(error.message,true)}finally{setButtonBusy(button)}});document.querySelector('#personnel-match-confirm')?.addEventListener('click',async event=>{const select=document.querySelector('#personnel-match-select');const userId=select?.value||'';if(!userId)return;const button=event.currentTarget;setButtonBusy(button,'保存中…');try{const person=await request('/api/v1/management/personnel',{method:'POST',body:JSON.stringify({name:personnelMatchName,role:personnelMatchRole,userId})});personnel=[...personnel,person];renderPersonnel();closePersonnelMatchPicker();document.querySelector('#personnel-form')?.reset();setupSelect('personnel-role',personnelRoleOptions,'tester');window.dispatchEvent(new CustomEvent('relayhub:settings-saved'));showNotice('已选择并新增人员')}catch(error){showNotice(error.message,true)}finally{setButtonBusy(button)}});document.querySelector('#personnel-match-cancel')?.addEventListener('click',closePersonnelMatchPicker);document.querySelector('#personnel-list')?.addEventListener('click',async event=>{const button=event.target?.closest?.('[data-personnel-delete]');if(!button)return;const person=personnel.find(value=>value.id===button.dataset.personnelDelete);if(!person||!await askConfirm('删除人员？','确定删除「'+person.name+'」的设置吗？','确认删除'))return;setButtonBusy(button,'删除中…');try{await request('/api/v1/management/personnel/'+encodeURIComponent(person.id),{method:'DELETE'});personnel=personnel.filter(value=>value.id!==person.id);renderPersonnel();window.dispatchEvent(new CustomEvent('relayhub:settings-saved'));showNotice('人员设置已删除')}catch(error){showNotice(error.message,true)}finally{setButtonBusy(button)}});renderPersonnel();const projectName=name=>name;const storageName=name=>name;const projectForGroup=name=>projects.find(project=>projectName(project.name)===name);const projectTargetIds=project=>new Set(project?.targets||[]);const groupEntries=()=>{const groups=new Map();const order=[];const addGroup=(name,items)=>{const key=projectName(name);if(!groups.has(key)){groups.set(key,[]);order.push(key)}groups.get(key).push(...items)};projects.forEach(project=>addGroup(project.name,targets.filter(target=>projectTargetIds(project).has(target.id))));targets.forEach(target=>{if(!projects.some(project=>projectTargetIds(project).has(target.id)))addGroup(target.name,[target])});return order.map(name=>[name,groups.get(name)||[]])};const clearDragState=()=>document.querySelectorAll('#targets .dragging,#targets .drop-target').forEach(node=>node.classList.remove('dragging','drop-target'));const reorderGroups=async(names)=>{const ids=names.map(name=>projectForGroup(name)?.id).filter(Boolean);const allIds=projects.map(project=>project.id);if(ids.length!==allIds.length||new Set(ids).size!==ids.length)return;await request('/api/v1/management/projects/order',{method:'PATCH',body:JSON.stringify({ids})});await refreshProjects();render();showNotice('项目集顺序已保存')};const reorderPlatforms=async(groupName,ids)=>{const project=projectForGroup(groupName);const groupTargets=project?targets.filter(target=>projectTargetIds(project).has(target.id)):targets.filter(target=>projectName(target.name)===groupName);if(ids.length!==groupTargets.length||new Set(ids).size!==ids.length||ids.some(id=>!groupTargets.some(target=>target.id===id)))return;const byId=new Map(groupTargets.map(target=>[target.id,target]));let cursor=0;const groupIds=new Set(groupTargets.map(target=>target.id));const ordered=targets.map(target=>groupIds.has(target.id)?byId.get(ids[cursor++]):target);await save(ordered,'平台顺序已保存')};const wireGroupDrag=()=>{const root=document.querySelector('#targets');let dragState=null;const groups=[...root.querySelectorAll('.target-group[data-group-drag]')];groups.forEach(group=>{group.addEventListener('dragstart',event=>{if(event.target.closest('.target-chip'))return;dragState={source:group.dataset.groupDrag||''};group.classList.add('dragging');event.dataTransfer?.setData('text/plain',dragState.source);if(event.dataTransfer)event.dataTransfer.effectAllowed='move'});group.addEventListener('dragover',event=>{if(!dragState||dragState.source===group.dataset.groupDrag)return;event.preventDefault();clearDragState();group.classList.add('drop-target')});group.addEventListener('drop',async event=>{if(!dragState)return;event.preventDefault();const source=dragState.source,destination=group.dataset.groupDrag||'';const names=[...root.querySelectorAll('.target-group[data-group-drag]')].map(item=>item.dataset.groupDrag||'');const from=names.indexOf(source),to=names.indexOf(destination);dragState=null;clearDragState();if(from<0||to<0||from===to)return;const [moved]=names.splice(from,1);names.splice(to,0,moved);await reorderGroups(names)});group.addEventListener('dragend',()=>{dragState=null;clearDragState()})})};const wireTargetDrag=()=>{const root=document.querySelector('#targets');let dragState=null;root.querySelectorAll('.target-chips[data-group-name]').forEach(chips=>{const groupName=chips.dataset.groupName||'';chips.querySelectorAll('.target-chip[data-target-drag]').forEach(chip=>{chip.addEventListener('dragstart',event=>{event.stopPropagation();dragState={source:chip.dataset.targetDrag||'',group:groupName};chip.classList.add('dragging');event.dataTransfer?.setData('text/plain',chip.dataset.targetDrag||'');if(event.dataTransfer)event.dataTransfer.effectAllowed='move'});chip.addEventListener('dragover',event=>{if(!dragState||dragState.group!==groupName||dragState.source===chip.dataset.targetDrag)return;event.preventDefault();chip.classList.add('drop-target')});chip.addEventListener('dragleave',event=>{if(!event.relatedTarget||!chip.contains(event.relatedTarget))chip.classList.remove('drop-target')});chip.addEventListener('drop',async event=>{if(!dragState||dragState.group!==groupName)return;event.preventDefault();const source=dragState.source,destination=chip.dataset.targetDrag||'';const ids=[...chips.querySelectorAll('.target-chip[data-target-drag]')].map(item=>item.dataset.targetDrag||'');dragState=null;clearDragState();const from=ids.indexOf(source),to=ids.indexOf(destination);if(from<0||to<0||from===to)return;const [moved]=ids.splice(from,1);ids.splice(to,0,moved);await reorderPlatforms(groupName,ids)});chip.addEventListener('dragend',()=>{dragState=null;clearDragState()});chip.querySelector('.target-chip-remove')?.addEventListener('mousedown',event=>event.stopPropagation())})})};const render=()=>{const groupsMarkup=groupEntries().map(([groupName,items])=>'<section class=\"target-group\" draggable=\"true\" data-group-drag=\"'+esc(groupName)+'\" aria-label=\"项目集 '+esc(groupName)+'\"><div class=\"target-group-head\"><div class=\"target-group-title\"><span class=\"target-group-grip\" aria-hidden=\"true\">⠿</span><button type=\"button\" class=\"target-group-logo-button\" data-group-logo=\"'+esc(groupName)+'\" aria-label=\"编辑项目 LOGO '+esc(groupName)+'\" title=\"编辑项目 LOGO\">'+projectLogo(projectForGroup(groupName)||groupName)+'</button>'+(projectForGroup(groupName)?'<button type=\"button\" class=\"target-group-project-name\" data-project-rename=\"'+esc(projectForGroup(groupName).id)+'\" aria-label=\"点击改名 '+esc(groupName)+'\" title=\"点击改名\">'+esc(groupName||'未命名项目集')+'</button>':'<strong>'+esc(groupName||'未命名项目集')+'</strong>')+'</div><div class=\"target-group-actions\"><small>'+items.length+' 个平台</small>'+(projectForGroup(groupName)?'<div class=\"target-group-project-actions\"><button type=\"button\" class=\"target-group-project-action danger\" data-project-delete=\"'+esc(projectForGroup(groupName).id)+'\">删除</button></div>':'')+'<button type=\"button\" class=\"target-group-add\" data-group-add=\"'+esc(groupName)+'\" aria-label=\"为项目集 '+esc(groupName)+' 新增平台\" title=\"新增平台\">+</button></div></div><div class=\"target-chips\" data-group-name=\"'+esc(groupName)+'\">'+items.map(target=>'<span class=\"target-chip\" draggable=\"true\" data-target-drag=\"'+esc(target.id)+'\" aria-label=\"可拖动排序 '+esc(platformLabel(target.platform))+'\"><span class=\"target-chip-grip\" aria-hidden=\"true\">⋮⋮</span>'+platformIcon(target.platform)+'<span class=\"target-chip-label\">'+esc((target.kind==='app'?'APP · ':target.kind==='pc'?'PC · ':'')+platformLabel(target.platform))+'</span><button type=\"button\" class=\"target-chip-remove\" data-id=\"'+esc(target.id)+'\" aria-label=\"删除 '+esc(target.name)+' '+esc(platformLabel(target.platform))+'\" title=\"删除\">×</button></span>').join('')+'</div></section>').join('');document.querySelector('#targets').innerHTML=(groupsMarkup||'<div class="targets-empty">暂无适配范围</div>')+'<button type="button" class="target-add-placeholder" id="target-add-placeholder" aria-label="新增项目平台"><span class="target-add-placeholder-icon" aria-hidden="true">+</span><span><strong>新增项目平台</strong><small>为新项目集添加一个适配平台</small></span></button>';document.querySelectorAll('#targets [data-id]').forEach(button=>button.onclick=async()=>{if(!await askConfirm('删除适配对象？','删除后，新项目和新测试任务不会再显示这个适配端，历史记录会保留。','确认删除'))return;const nextTargets=targets.filter(t=>t.id!==button.dataset.id);await save(nextTargets,'适配对象已删除',button,'删除中…')});document.querySelectorAll('#targets [data-group-add]').forEach(button=>button.onclick=()=>openTargetAddModal(button.dataset.groupAdd||''));document.querySelectorAll('#targets [data-group-logo]').forEach(button=>{button.onclick=event=>{event.preventDefault();event.stopPropagation();openTargetLogoModal(button.dataset.groupLogo||'');};});document.querySelector('#target-add-placeholder')?.addEventListener('click',()=>openTargetAddModal(''));wireGroupDrag();wireTargetDrag()};const save=async(nextTargets=targets,message='设置已保存',trigger,busyLabel='保存中…')=>{setButtonBusy(trigger,busyLabel);try{await request('/api/v1/management/targets',{method:'PATCH',body:JSON.stringify({targets:nextTargets})});targets=nextTargets;render();showNotice(message);return true}catch(error){showNotice(error.message,true);return false}finally{setButtonBusy(trigger)}};let targetAddLogoDataUrl = "";
let targetAddLogoChanged = false;
let targetAddLogoDefaultDataUrl = "";
let targetAddLogoOriginalDataUrl = "";
let targetAddLogoRemove = false;
 let targetAddLogoMode = 'target';
 let targetAddLogoProjectName = '';
 let targetAddLogoSnapshot = '';
 let targetAddLogoSnapshotChanged = false;
 let targetAddLogoSnapshotRemove = false;
 let targetAddLogoSnapshotCrop = null;
 let targetAddLogoCrop = null;
let targetAddLogoDrag = null;
const logoImageFrame = () => { const canvas = document.querySelector('#target-add-logo-canvas'); const image = document.querySelector('#target-add-logo-crop-image'); if (!canvas || !image || !image.naturalWidth || !image.naturalHeight) return null; const width = canvas.clientWidth, height = canvas.clientHeight, ratio = image.naturalWidth / image.naturalHeight; if (ratio >= 1) { const imageHeight = width / ratio; return {left:0, top:(height - imageHeight) / 2, width, height:imageHeight}; } const imageWidth = height * ratio; return {left:(width - imageWidth) / 2, top:0, width:imageWidth, height}; };
const renderTargetAddCrop = () => { const editor = document.querySelector('#target-add-logo-editor'); const image = document.querySelector('#target-add-logo-crop-image'); const crop = document.querySelector('#target-add-logo-crop'); if (!editor || !image || !crop) return; editor.hidden = !targetAddLogoDataUrl; if (!targetAddLogoDataUrl) return; if (image.src !== targetAddLogoDataUrl) image.src = targetAddLogoDataUrl; const frame = logoImageFrame(); if (!frame) return; if (!targetAddLogoCrop) targetAddLogoCrop = {left:frame.left + frame.width * .1, top:frame.top + frame.height * .1, right:frame.left + frame.width * .9, bottom:frame.top + frame.height * .9}; crop.style.left = targetAddLogoCrop.left + 'px'; crop.style.top = targetAddLogoCrop.top + 'px'; crop.style.width = Math.max(1, targetAddLogoCrop.right - targetAddLogoCrop.left) + 'px'; crop.style.height = Math.max(1, targetAddLogoCrop.bottom - targetAddLogoCrop.top) + 'px'; };
const syncTargetLogoActionButtons = () => { const restoreButton = document.querySelector('#target-add-logo-restore'); const clearButton = document.querySelector('#target-add-logo-clear'); const restoreValue = targetAddLogoOriginalDataUrl || targetAddLogoDefaultDataUrl; const draftBaseline = targetAddLogoOriginalDataUrl || targetAddLogoDefaultDataUrl; const draftMatchesOriginal = targetAddLogoDataUrl === draftBaseline && !targetAddLogoChanged && !targetAddLogoRemove; const canRestore = Boolean(restoreValue && !draftMatchesOriginal); if (restoreButton) { restoreButton.disabled = !canRestore; restoreButton.setAttribute('aria-disabled', String(!canRestore)); } const clearPending = Boolean(targetAddLogoRemove && targetAddLogoDataUrl === targetAddLogoDefaultDataUrl); if (clearButton) { clearButton.disabled = clearPending; clearButton.setAttribute('aria-pressed', String(clearPending)); } };
const renderTargetAddLogo = () => { const editor = document.querySelector('#target-add-logo-editor'); if (!editor) return; editor.hidden = !targetAddLogoDataUrl; renderTargetAddCrop(); syncTargetLogoActionButtons(); };
const setTargetAddLogo = (value, changed = true) => { targetAddLogoDataUrl = value || ''; targetAddLogoChanged = changed; targetAddLogoRemove = false; targetAddLogoCrop = null; renderTargetAddLogo(); };
const cropImage = document.querySelector('#target-add-logo-crop-image');
cropImage?.addEventListener('load', () => { targetAddLogoCrop = null; renderTargetAddCrop(); });
const cropNode = document.querySelector('#target-add-logo-crop');
cropNode?.addEventListener('pointerdown', event => { const handle = event.target?.closest?.('[data-corner]'); const frame = logoImageFrame(); if (!frame || !targetAddLogoCrop) return; targetAddLogoDrag = {corner:handle?.dataset.corner || 'move', startX:event.clientX, startY:event.clientY, initial:{...targetAddLogoCrop}}; event.preventDefault(); cropNode.setPointerCapture?.(event.pointerId); });
cropNode?.addEventListener('pointermove', event => { const drag = targetAddLogoDrag; const frame = logoImageFrame(); if (!drag || !frame) return; const dx = event.clientX - drag.startX, dy = event.clientY - drag.startY, initial = drag.initial, minSize = 30; const clamp = (value, min, max) => Math.min(max, Math.max(min, value)); const next = {...initial}; if (drag.corner === 'move') { const width = initial.right - initial.left, height = initial.bottom - initial.top; const left = clamp(initial.left + dx, frame.left, frame.left + frame.width - width); const top = clamp(initial.top + dy, frame.top, frame.top + frame.height - height); next.left = left; next.right = left + width; next.top = top; next.bottom = top + height; } else { if (drag.corner.includes('w')) next.left = clamp(initial.left + dx, frame.left, initial.right - minSize); if (drag.corner.includes('e')) next.right = clamp(initial.right + dx, initial.left + minSize, frame.left + frame.width); if (drag.corner.includes('n')) next.top = clamp(initial.top + dy, frame.top, initial.bottom - minSize); if (drag.corner.includes('s')) next.bottom = clamp(initial.bottom + dy, initial.top + minSize, frame.top + frame.height); } targetAddLogoCrop = next; targetAddLogoChanged = true; renderTargetAddCrop(); event.preventDefault(); });
const finishCropDrag = event => { if (!targetAddLogoDrag) return; targetAddLogoDrag = null; cropNode?.releasePointerCapture?.(event.pointerId); };
cropNode?.addEventListener('pointerup', finishCropDrag); cropNode?.addEventListener('pointercancel', finishCropDrag);
document.querySelector('#target-add-logo')?.addEventListener('change', event => { const file = event.target.files?.[0]; if (!file) return; if (file.size > 512 * 1024) { event.target.value = ''; showNotice('项目 LOGO 不能超过 512KB', true); return; } const reader = new FileReader(); reader.onload = () => { const value = typeof reader.result === 'string' ? reader.result : ''; if (!/^data:image\\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) { showNotice('项目 LOGO 仅支持 PNG、JPG 或 WebP 图片', true); return; } targetAddLogoRemove = false; setTargetAddLogo(value, true); }; reader.readAsDataURL(file); });
const clearTargetLogo = event => { event?.preventDefault(); event?.stopPropagation(); const input = document.querySelector('#target-add-logo'); if (input) input.value = ''; targetAddLogoDataUrl = targetAddLogoDefaultDataUrl; targetAddLogoChanged = true; targetAddLogoRemove = true; targetAddLogoCrop = null; renderTargetAddLogo(); }; const restoreTargetLogo = event => { event?.preventDefault(); event?.stopPropagation(); const value = targetAddLogoOriginalDataUrl || targetAddLogoDefaultDataUrl; if (!value) return; targetAddLogoDataUrl = value; targetAddLogoChanged = false; targetAddLogoRemove = false; targetAddLogoCrop = null; renderTargetAddLogo(); }; document.querySelector('#target-add-logo-pick')?.addEventListener('click', () => document.querySelector('#target-add-logo')?.click()); document.querySelector('#target-logo-editor-modal')?.addEventListener('click', event => { const button = event.target?.closest?.('#target-add-logo-clear, #target-add-logo-restore'); if (!button) return; if (button.id === 'target-add-logo-clear') clearTargetLogo(event); else restoreTargetLogo(event); });
const cropTargetAddLogo = async () => { if (targetAddLogoRemove) return ''; if (!targetAddLogoChanged) return targetAddLogoOriginalDataUrl; if (!targetAddLogoDataUrl) return ''; const image = document.querySelector('#target-add-logo-crop-image'); const frame = logoImageFrame(); const crop = targetAddLogoCrop; if (!image || !frame || !crop || !image.naturalWidth || !image.naturalHeight) return targetAddLogoDataUrl; const sourceX = Math.max(0, (crop.left - frame.left) / frame.width * image.naturalWidth); const sourceY = Math.max(0, (crop.top - frame.top) / frame.height * image.naturalHeight); const sourceWidth = Math.min(image.naturalWidth - sourceX, (crop.right - crop.left) / frame.width * image.naturalWidth); const sourceHeight = Math.min(image.naturalHeight - sourceY, (crop.bottom - crop.top) / frame.height * image.naturalHeight); const scale = Math.min(1, 640 / Math.max(sourceWidth, sourceHeight)); const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(sourceWidth * scale)); canvas.height = Math.max(1, Math.round(sourceHeight * scale)); canvas.getContext('2d')?.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, canvas.width, canvas.height); let quality = .88; let output = canvas.toDataURL('image/jpeg', quality); while (output.length > 690000 && quality > .42) { quality -= .1; output = canvas.toDataURL('image/jpeg', quality); } if (output.length > 690000) throw new Error('裁剪后的 LOGO 仍超过 512KB，请换一张更小的图片'); return output; };
const addTarget=async(projectNameValue,platform,button,onSaved)=>{const project=projectForGroup(projectNameValue);const baseTarget=project?.targets?.map(id=>targets.find(target=>target.id===id)).find(Boolean);const name=baseTarget?.name||storageName(projectNameValue),kind=platformKind(platform);if(!projectNameValue||!platform){showNotice('请输入项目名称并选择平台',true);return false}if(targets.some(target=>target.name===name&&target.platform===platform)){showNotice('该项目集已包含此平台',true);return false}const nextTargets=[...targets,{id:kind+'-'+platform+'-'+name.toLowerCase().replace(/[^a-z0-9]+/g,'-')+'-'+Date.now(),name,kind,platform,enabled:true}];const saved=await save(nextTargets,'项目平台已添加',button,'添加中…');if(!saved)return false;await refreshProjects();render();onSaved?.();return true};
const saveProjectLogo=async(button)=>{const project=projectForGroup(targetAddLogoProjectName);if(!project){showNotice('项目不存在，请刷新后重试',true);return false}setButtonBusy(button,'保存中…');try{const logoDataUrl=await cropTargetAddLogo();await request('/api/v1/management/projects/'+encodeURIComponent(project.id),{method:'PATCH',body:JSON.stringify({logoDataUrl:logoDataUrl||null})});await refreshProjects();render();closeTargetLogoEditor();showNotice(logoDataUrl?'项目 LOGO 已更新':'已移除项目 LOGO，已恢复默认图标');return true}catch(error){showNotice(error.message,true);return false}finally{setButtonBusy(button)}};const platformOptions=uiConfig.platforms.map(platform=>[platform.id,platform.label]);const platformKind=value=>uiConfig.platforms.find(platform=>platform.id===value)?.kind||'app';setupSelect('target-platform',platformOptions,'android',undefined,platformIcon);const closeTargetAddModal=()=>{targetAddLogoMode='target';closeDialog(document.querySelector('#target-add-modal'));};const resetTargetLogoState=(name)=>{const project=projectForGroup(name);targetAddLogoProjectName=name;targetAddLogoDefaultDataUrl=projectLogos.generic;targetAddLogoOriginalDataUrl=project?.logoDataUrl||"";targetAddLogoDataUrl=targetAddLogoOriginalDataUrl||targetAddLogoDefaultDataUrl;targetAddLogoChanged=false;targetAddLogoRemove=false;targetAddLogoCrop=null;const fileInput=document.querySelector('#target-add-logo');if(fileInput)fileInput.value='';};const openTargetAddModal=(name)=>{targetAddLogoMode='target';resetTargetLogoState(name);const projectInput=document.querySelector('#target-add-project');if(!projectInput)return;projectInput.value=name;projectInput.disabled=Boolean(name);projectInput.placeholder=name?'':'例如：项目名称';document.querySelector('#target-add-title').textContent=name?'新增平台':'新增项目平台';document.querySelector('.target-add-head p').textContent='';document.querySelector('#target-add-platform-field').hidden=false;const submit=document.querySelector('#target-add-submit');if(submit)submit.textContent='新增平台';openDialog(document.querySelector('#target-add-modal'),document.querySelector('#target-add-platform-select .custom-select-trigger'));};const openTargetLogoEditor=()=>{const modal=document.querySelector('#target-logo-editor-modal');if(!modal)return;targetAddLogoSnapshot=targetAddLogoDataUrl;targetAddLogoSnapshotChanged=targetAddLogoChanged;targetAddLogoSnapshotRemove=targetAddLogoRemove;targetAddLogoSnapshotCrop=targetAddLogoCrop?{...targetAddLogoCrop}:null;openDialog(modal,document.querySelector('#target-add-logo-pick'));renderTargetAddLogo();};const closeTargetLogoEditor=()=>{targetAddLogoMode='target';closeDialog(document.querySelector('#target-logo-editor-modal'));};const cancelTargetLogoEditor=()=>{targetAddLogoDataUrl=targetAddLogoSnapshot;targetAddLogoChanged=targetAddLogoSnapshotChanged;targetAddLogoRemove=targetAddLogoSnapshotRemove;targetAddLogoCrop=targetAddLogoSnapshotCrop?{...targetAddLogoSnapshotCrop}:null;renderTargetAddLogo();closeTargetLogoEditor();};const openTargetLogoModal=name=>{if(!projectForGroup(name)){showNotice('项目不存在，请刷新后重试',true);return}targetAddLogoMode='logo';resetTargetLogoState(name);openTargetLogoEditor();};;setupSelect('target-add-platform',platformOptions,'android',undefined,platformIcon);document.querySelector('#target-add-form').onsubmit=async e=>{e.preventDefault();const form=e.currentTarget;const projectNameValue=document.querySelector('#target-add-project').value.trim(),platform=document.querySelector('#target-add-platform').value;const button=e.submitter||form.querySelector('button[type="submit"]');await addTarget(projectNameValue,platform,button,closeTargetAddModal)};document.querySelector('#target-add-close').onclick=closeTargetAddModal;document.querySelector('#target-add-cancel').onclick=closeTargetAddModal;document.querySelector('#target-add-modal').addEventListener('click',event=>{if(event.target===event.currentTarget)closeTargetAddModal()});document.querySelector('#target-logo-editor-close').onclick=cancelTargetLogoEditor;document.querySelector('#target-logo-editor-cancel').onclick=cancelTargetLogoEditor;document.querySelector('#target-logo-editor-save').onclick=async event=>{if(targetAddLogoMode==='logo')await saveProjectLogo(event.currentTarget);else closeTargetLogoEditor()};document.querySelector('#target-logo-editor-modal').addEventListener('click',event=>{if(event.target===event.currentTarget)cancelTargetLogoEditor()});document.querySelector('#reset').onclick=async()=>{const button=document.querySelector('#reset');if(!await askConfirm('清空平台设置？','将所有项目平台设置清空，已有任务记录会保留。','确认清空设置'))return;const nextTargets=defaults.map(([kind,name,platform])=>({id:kind+'-'+platform+'-'+name.toLowerCase().replace(/[^a-z0-9]+/g,'-'),name,kind,platform,enabled:true}));await save(nextTargets,'已清空平台设置',button,'清空中…')};${PROJECT_ACTIONS_SCRIPT}render();})();</script></body></html>`;
  return page.replace(/<div class="top">[\s\S]*?<\/div><div class="layout">/, '<div class="layout">');
}

/**
 * Extract the settings workbench from the legacy standalone renderer so the
 * homepage can host the same controls without another shell or sidebar.
 */
export function renderReleaseTestingSettingsWorkbench(initial: WorkflowBoard, nonce?: string): SettingsWorkbenchAssets {
  const extractionNonce = nonce ?? "settings-workbench";
  const page = renderReleaseTestingSettingsPage(initial, extractionNonce);
  const mainOpen = '<main class="main">';
  const mainStart = page.indexOf(mainOpen);
  const mainEnd = page.indexOf("</main>", mainStart);
  const modalStart = page.indexOf('<div class="modal-backdrop target-add-backdrop"');
  const scriptStart = page.lastIndexOf("<script");
  const scriptTagEnd = page.indexOf(">", scriptStart);
  const scriptEnd = page.indexOf("</script>", scriptTagEnd);
  if (mainStart < 0 || mainEnd < 0 || modalStart < 0 || scriptStart < 0 || scriptTagEnd < 0 || scriptEnd < 0) {
    throw new Error("Unable to extract settings workbench");
  }
  const mainMarkup = page.slice(mainStart + mainOpen.length, mainEnd)
    .replace(/href="\/management"/g, 'href="#overview"');
  const modalMarkup = page.slice(modalStart, scriptStart);
  const rawScript = page.slice(scriptTagEnd + 1, scriptEnd);
  const iifeOpen = rawScript.indexOf("(()=>{");
  const iifeClose = rawScript.lastIndexOf("})();");
  if (iifeOpen < 0 || iifeClose < 0) throw new Error("Unable to extract settings script");
  const scriptBody = rawScript.slice(iifeOpen + "(()=>{".length, iifeClose);
  const sidebarStart = scriptBody.indexOf("const settingsShell=");
  const initialStart = scriptBody.indexOf("const initial=");
  const homepageScript = sidebarStart >= 0 && initialStart > sidebarStart
    ? scriptBody.slice(0, sidebarStart) + scriptBody.slice(initialStart)
    : scriptBody;
  const syncedScript = homepageScript.replace(
    "targets=nextTargets;render();showNotice",
    "targets=nextTargets;await refreshProjects();render();window.dispatchEvent(new CustomEvent('relayhub:settings-saved'));showNotice",
  );
  return {
    markup: `<section class="settings-workspace" id="settings-workspace" hidden aria-labelledby="settings-title">${mainMarkup.replace("<h1>设置</h1>", '<h1 id="settings-title">设置</h1>')}</section>${modalMarkup}`,
    script: `<script${nonce ? ` nonce="${nonce}"` : ""}>(()=>{${syncedScript}})();</script>`,
  };
}
