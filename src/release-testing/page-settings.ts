import { DEFAULT_TARGETS, type WorkflowBoard } from "./types.js";
import { NEEWER_LOGO_DATA, SECURITY_ICON_DATA } from "./assets.js";
import { MANAGEMENT_UI_CONFIG } from "./catalog.js";
import { renderManagementSharedScript } from "./management-shared.js";

export function renderReleaseTestingSettingsPage(initial: WorkflowBoard, nonce?: string): string {
  const boardJson = JSON.stringify(initial).replace(/</g, "\\u003c");
  const sharedScript = renderManagementSharedScript(MANAGEMENT_UI_CONFIG);
  const defaultTargetsJson = JSON.stringify(DEFAULT_TARGETS).replace(/</g, "\\u003c");
  const nonceAttribute = nonce ? ` nonce="${nonce}"` : "";
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="${SECURITY_ICON_DATA}"><title>设置 · RelayHub</title><style>
  :root { --paper:#f5f7f6; --panel:#ffffff; --ink:#17242b; --muted:#6d7a82; --quiet:#8b989c; --line:#dbe2e3; --line-soft:#e9eeee; --nav:#1c2a30; --nav-muted:#aab9bd; --accent:#bd781d; --blue:#2a6576; --mist:#f0f2ef; --green:#3b8064; --red:#b34b45; }
  * { box-sizing:border-box; }
  html, body { min-height:100%; }
  body { margin:0; background:var(--paper); color:var(--ink); font:14px/1.5 Inter, "Segoe UI", "Microsoft YaHei", sans-serif; }
  button, input { font:inherit; }
  button, a { -webkit-tap-highlight-color:transparent; }
  .shell { min-height:100vh; display:grid; grid-template-columns:252px minmax(0,1fr); }
  .side { display:flex; min-height:100vh; flex-direction:column; gap:22px; background:var(--nav); color:#eef4f2; padding:28px 18px 20px; }
  .brand { display:flex; align-items:center; gap:12px; min-width:0; }
  .brand-icon { width:38px; height:38px; flex:0 0 38px; border-radius:11px; object-fit:cover; }
  .brand > div { min-width:0; display:grid; gap:1px; }
  .brand strong { font-size:14px; letter-spacing:.04em; }
  .brand small { color:var(--nav-muted); font-size:9px; letter-spacing:.14em; }
  .company-logo { display:block; width:128px; height:28px; margin-top:5px; object-fit:contain; object-position:left center; }
  .nav-label { color:var(--nav-muted); font-size:10px; letter-spacing:.13em; text-transform:uppercase; }
  nav { display:grid; gap:7px; }
  nav a { display:flex; align-items:center; min-height:42px; border-radius:10px; color:#dce7e4; padding:0 13px; text-decoration:none; transition:background .16s ease, color .16s ease; }
  nav a:hover, nav a.active { background:color-mix(in srgb, var(--accent) 20%, transparent); color:#fff; }
  .side-foot { margin-top:auto; border-top:1px solid rgba(255,255,255,.1); padding-top:15px; color:var(--nav-muted); font-size:11px; }
  .side-foot a { color:#edf4f1; }
  .side-foot p { margin:8px 0 0; line-height:1.6; }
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
  .target-chip::before { width:6px; height:6px; border-radius:50%; background:var(--theme-primary, var(--blue)); content:""; }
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
  @media (max-width:850px) { .shell { grid-template-columns:1fr; } .side { min-height:auto; padding:18px 20px; } .side-foot { margin-top:4px; } .layout { grid-template-columns:1fr; } .main { padding:28px 20px 40px; } }
  @media (max-width:560px) { .top { align-items:flex-start; flex-direction:column; gap:14px; } .form-grid { grid-template-columns:1fr; } .targets { padding-left:14px; padding-right:14px; } .target-group-head { padding-left:10px; padding-right:10px; } .target-chips { padding-left:10px; padding-right:10px; } }
   </style></head><body><div class="shell"><aside class="side"><div class="brand"><img class="brand-icon" src="${SECURITY_ICON_DATA}" alt="安全图标"><div><strong>RELAYHUB</strong><small>TEST MANAGEMENT</small><img class="company-logo" src="${NEEWER_LOGO_DATA}" alt="NEEWER"></div></div><div class="nav-label">设置模块</div><nav><a class="active" href="/management?view=settings">适配范围</a><a href="/weekly-reports">智能周报</a></nav><div class="side-foot"><a href="/management" style="color:inherit;text-decoration:none">← 返回测试工作台</a><p>设置只管理平台偏好和范围，不切换测试业务视图。</p></div></aside><main class="main"><div class="top"><div><div class="crumb"><a href="/management">Quality lab</a> / <strong>设置</strong></div><h1>设置</h1><p class="lead">集中管理测试平台的工作范围和运行偏好，后续设置模块可继续扩展。</p></div><a class="btn primary" href="/management">返回测试总览</a></div><div class="layout"><section class="panel"><div class="panel-head"><h2>适配范围</h2><p>删除后，新项目和新测试任务不会再显示该端；历史记录保留。</p></div><div class="targets" id="targets"></div></section><section class="panel"><div class="panel-head"><h2>新增适配对象</h2><p>用于接入新的 APP、桌面客户端或内部工具。</p></div><form class="form" id="target-form"><div class="form-grid"><label>对象名称<input id="target-name" placeholder="例如：Neewer Studio" required></label><label>对象类型<div class="custom-select" id="target-kind-select"><input type="hidden" id="target-kind" value="app"><button type="button" class="custom-select-trigger">APP</button><div class="custom-select-menu"><button type="button" class="custom-select-option selected" data-value="app">APP</button><button type="button" class="custom-select-option" data-value="pc">PC</button></div></div></label></div><label>平台<div class="custom-select" id="target-platform-select"><input type="hidden" id="target-platform" value="android"><button type="button" class="custom-select-trigger">Android</button><div class="custom-select-menu"></div></div></label><div class="form-foot"><button class="btn" type="button" id="reset">恢复默认</button><button class="btn primary" type="submit">新增适配对象</button></div></form><div class="info"><strong>当前设置模块</strong>项目集统一按平台记录测试覆盖，历史任务和证据继续保留。</div></section></div></main></div><div class="notice" id="notice" role="status" aria-live="polite" hidden><span class="notice-icon" aria-hidden="true"></span><div class="notice-copy"><strong class="notice-title">操作完成</strong><span class="notice-message"></span></div><button class="notice-close" type="button" aria-label="关闭提示">×</button></div><div class="confirm-backdrop" id="confirm" hidden><div class="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-message"><div class="confirm-icon" aria-hidden="true">!</div><div class="confirm-copy"><span class="confirm-kicker">请确认操作</span><h2 id="confirm-title">确认继续？</h2><p id="confirm-message"></p></div><div class="confirm-actions"><button class="btn" type="button" id="confirm-cancel">取消</button><button class="btn danger" type="button" id="confirm-accept">确认</button></div></div></div><script${nonceAttribute}>(()=>{${sharedScript}const initial=${boardJson};const defaultTargets=${defaultTargetsJson};const defaults=defaultTargets.map(target=>[target.kind,target.name,target.platform]);let targets=initial.targets||[];const render=()=>{const groups=new Map();targets.forEach(target=>{const key=target.name;const items=groups.get(key)||[];items.push(target);groups.set(key,items)});document.querySelector('#targets').innerHTML=[...groups.values()].map(items=>'<section class="target-group"><div class="target-group-head"><strong>'+esc(items[0]?.name||'未命名对象')+'</strong><small>'+[...new Set(items.map(item=>item.kind==='app'?'APP':'PC'))].join(' + ')+' · '+items.length+' 个平台</small></div><div class="target-chips">'+items.map(target=>'<span class="target-chip">'+esc((target.kind==='app'?'APP · ':'PC · ')+platformLabel(target.platform))+'<button type="button" class="target-chip-remove" data-id="'+esc(target.id)+'" aria-label="删除 '+esc(target.name)+' '+esc(platformLabel(target.platform))+'" title="删除">×</button></span>').join('')+'</div></section>').join('');document.querySelectorAll('#targets [data-id]').forEach(button=>button.onclick=async()=>{if(!await askConfirm('删除适配对象？','删除后，新项目和新测试任务不会再显示这个适配端，历史记录会保留。','确认删除'))return;const nextTargets=targets.filter(t=>t.id!==button.dataset.id);await save(nextTargets,'适配对象已删除',button,'删除中…')})};const save=async(nextTargets=targets,message='设置已保存',trigger,busyLabel='保存中…')=>{setButtonBusy(trigger,busyLabel);try{await request('/api/v1/management/targets',{method:'PATCH',body:JSON.stringify({targets:nextTargets})});targets=nextTargets;render();showNotice(message);return true}catch(error){showNotice(error.message,true);return false}finally{setButtonBusy(trigger)}};const optionSets=Object.fromEntries(['app','pc'].map(kind=>[kind,uiConfig.platforms.filter(platform=>platform.kind===kind&&platform.id!=='custom').map(platform=>[platform.id,platform.label])]));const setupSelect=(id,options,value,onChange)=>{const root=document.querySelector('#'+id+'-select'),hidden=document.querySelector('#'+id),trigger=root.querySelector('.custom-select-trigger'),menu=root.querySelector('.custom-select-menu');hidden.value=value;trigger.textContent=options.find(item=>item[0]===value)?.[1]||options[0][1];menu.innerHTML=options.map(item=>'<button type="button" class="custom-select-option'+(item[0]===value?' selected':'')+'" data-value="'+item[0]+'">'+item[1]+'</button>').join('');trigger.onclick=event=>{event.stopPropagation();root.classList.toggle('open')};menu.querySelectorAll('.custom-select-option').forEach(option=>option.onclick=()=>{hidden.value=option.dataset.value;trigger.textContent=option.textContent;menu.querySelectorAll('.custom-select-option').forEach(item=>item.classList.toggle('selected',item===option));root.classList.remove('open');onChange?.(hidden.value)});};document.addEventListener('click',()=>document.querySelectorAll('.custom-select.open').forEach(root=>root.classList.remove('open')));const refreshPlatformSelect=()=>setupSelect('target-platform',optionSets[document.querySelector('#target-kind').value],document.querySelector('#target-platform').value||optionSets[document.querySelector('#target-kind').value][0][0]);setupSelect('target-kind', [['app','APP'],['pc','PC']],'app',()=>{document.querySelector('#target-platform').value='';refreshPlatformSelect()});refreshPlatformSelect();document.querySelector('#target-form').onsubmit=async e=>{e.preventDefault();const form=e.currentTarget;const name=document.querySelector('#target-name').value.trim(),kind=document.querySelector('#target-kind').value,platform=document.querySelector('#target-platform').value;if(!name){showNotice('请输入对象名称',true);document.querySelector('#target-name').focus();return}const button=e.submitter||form.querySelector('button[type="submit"]');const nextTargets=[...targets,{id:kind+'-'+platform+'-'+Date.now(),name,kind,platform,enabled:true}];if(await save(nextTargets,'适配对象已添加',button,'添加中…')){form.reset();setupSelect('target-kind',[['app','APP'],['pc','PC']],'app',()=>{document.querySelector('#target-platform').value='';refreshPlatformSelect()});refreshPlatformSelect()}};document.querySelector('#reset').onclick=async()=>{const button=document.querySelector('#reset');if(!await askConfirm('恢复默认适配对象？','将把当前适配对象恢复为系统默认范围，当前新增对象会被移除。','恢复默认'))return;const nextTargets=defaults.map(([kind,name,platform])=>({id:kind+'-'+platform+'-'+name.toLowerCase().replace(/[^a-z0-9]+/g,'-'),name,kind,platform,enabled:true}));await save(nextTargets,'已恢复默认',button,'恢复中…')};render()})();</script></body></html>`;
}