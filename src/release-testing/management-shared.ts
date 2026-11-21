import type { MANAGEMENT_UI_CONFIG } from "./catalog.js";
import { PLATFORM_ICON_DATA } from "./platform-icons.js";
import { PROJECT_LOGO_CONFIG } from "./project-logos.js";

type ManagementUiConfig = typeof MANAGEMENT_UI_CONFIG;

const THEMES = [
  ["深海测站", "#1c2a30", "#bd781d", "#f0f2ef"], ["雾岭青松", "#263a35", "#b18a46", "#eef3ed"], ["赤陶工坊", "#3b2b2a", "#c76b45", "#f6eee8"],
  ["月面灰岩", "#303235", "#c3a56b", "#f1f1ed"], ["港湾蓝图", "#20384a", "#6e9db1", "#edf3f5"], ["麦田黄昏", "#3d392d", "#c58a3c", "#f8f2df"],
  ["墨玉书房", "#20282b", "#769b88", "#edf2ef"], ["珊瑚潮汐", "#3c2d35", "#d17a78", "#faeeee"], ["松烟纸页", "#2d3032", "#a79673", "#f5f1e7"],
  ["紫藤夜航", "#292438", "#b596c9", "#f2eff8"], ["琥珀信标", "#34291d", "#d59a42", "#fbf2df"], ["冰川白昼", "#243b43", "#75aebb", "#f4f7f5"],
] as const;

const THEME_SURFACES = [
  ["#fbfbf8", "#ffffff", "#17242b", "#6d7a82", "#dbe2e3", "#2a6576"], ["#f1f5f0", "#fbfdf9", "#1f302a", "#66786d", "#d4ded4", "#3d7860"], ["#f8f0eb", "#fffaf7", "#382724", "#7b6b67", "#e3d5ce", "#a65343"], ["#eef0f0", "#fafbfa", "#282d30", "#687276", "#d5dcdd", "#4d727c"],
  ["#edf3f6", "#fbfdfe", "#1c303d", "#627985", "#d0dde3", "#397286"], ["#f6f1e3", "#fffdf7", "#373023", "#786f5a", "#e4dac1", "#9a6c2c"], ["#eef3ef", "#fbfdfb", "#202c28", "#66736d", "#d4dfd8", "#4c7b66"], ["#f8edef", "#fffafd", "#3b2932", "#7b6870", "#e4d5dc", "#a95e70"],
  ["#f4f0e6", "#fffdf7", "#2e3030", "#77736a", "#ded7c8", "#777052"], ["#f1edf7", "#fcfaff", "#2c2536", "#716a7e", "#dcd3e8", "#76629c"], ["#f8f0df", "#fffaf0", "#36291c", "#786c5a", "#e6d7b8", "#a66f28"], ["#edf5f5", "#fbfefe", "#20343a", "#627a7d", "#d1e0e0", "#467c86"],
] as const;

export function renderManagementSharedScript(config: ManagementUiConfig): string {
  const uiConfigJson = JSON.stringify(config).replace(/</g, "\\u003c");
  const themesJson = JSON.stringify(THEMES);
  const surfacesJson = JSON.stringify(THEME_SURFACES);
  return `const uiConfig = ${uiConfigJson};
      const THEMES = ${themesJson};
      const THEME_SURFACES = ${surfacesJson};
      const platformLabel = value => uiConfig.platformLabels[value] || value;
      const platformIcons = ${JSON.stringify(PLATFORM_ICON_DATA)};
      const platformIcon = value => '<img class="platform-icon" src="' + (Object.hasOwn(platformIcons, value) ? platformIcons[value] : platformIcons.custom) + '" alt="" aria-hidden="true" width="18" height="18" draggable="false">';
      const projectLogos = ${JSON.stringify(PROJECT_LOGO_CONFIG)};
      const projectLogo = value => {
        const project = value && typeof value === 'object' ? value : null;
        const name = project?.name ?? value;
        const custom = typeof project?.logoDataUrl === 'string' && /^data:image\\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(project.logoDataUrl) ? project.logoDataUrl : '';
        const key = String(name ?? '').trim().toLowerCase().replace(/\\s+/g, ' ');
        const id = Object.hasOwn(projectLogos.aliases, key) ? projectLogos.aliases[key] : null;
        return '<img class="project-logo' + (custom || id ? '' : ' is-generic') + '" src="' + (custom || (id ? projectLogos.images[id] : projectLogos.generic)) + '" alt="" aria-hidden="true" width="28" height="28" draggable="false">';
      };
      const projectGroup = name => uiConfig.projectAliases[name] || name;
      const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
      const showNotice = (message, error = false) => { const node = document.querySelector('#notice'); if (!node) return; node.dataset.kind = error ? 'error' : 'success'; node.querySelector('.notice-title').textContent = error ? '操作未完成' : '操作完成'; node.querySelector('.notice-message').textContent = message; node.hidden = false; node.classList.remove('show'); void node.offsetWidth; node.classList.add('show'); window.clearTimeout(window.__noticeTimer); window.__noticeTimer = window.setTimeout(() => { node.hidden = true; }, 4200); };
      const closeNotice = () => { const node = document.querySelector('#notice'); if (!node) return; node.hidden = true; window.clearTimeout(window.__noticeTimer); };
      let confirmReturnFocus = null;
      const askConfirm = (title, message, acceptLabel = '确认') => new Promise(resolve => { const backdrop = document.querySelector('#confirm'); const accept = document.querySelector('#confirm-accept'); const cancel = document.querySelector('#confirm-cancel'); if (!backdrop || !accept || !cancel) { resolve(false); return; } confirmReturnFocus = document.activeElement; const finish = value => { backdrop.hidden = true; document.removeEventListener('keydown', onKeyDown); if (confirmReturnFocus instanceof HTMLElement) confirmReturnFocus.focus(); confirmReturnFocus = null; resolve(value); }; const onKeyDown = event => { if (event.key === 'Escape') finish(false); }; document.querySelector('#confirm-title').textContent = title; document.querySelector('#confirm-message').textContent = message; accept.textContent = acceptLabel; backdrop.hidden = false; accept.onclick = () => finish(true); cancel.onclick = () => finish(false); backdrop.onclick = event => { if (event.target === backdrop) finish(false); }; document.addEventListener('keydown', onKeyDown); accept.focus(); });
      const setButtonBusy = (button, busyLabel) => { if (!button) return; if (busyLabel) { button.dataset.idleLabel ??= button.textContent; button.textContent = busyLabel; button.disabled = true; } else { button.disabled = false; if (button.dataset.idleLabel) { button.textContent = button.dataset.idleLabel; delete button.dataset.idleLabel; } } };
      const setupSelect = (inputId, options, value, onChange, iconForValue) => {
        const input = document.getElementById(inputId);
        const root = input?.closest('.custom-select');
        const trigger = root?.querySelector('.custom-select-trigger');
        const menu = root?.querySelector('.custom-select-menu');
        if (!input || !root || !trigger || !menu) return;
        const close = () => { root.classList.remove('open'); trigger.setAttribute('aria-expanded','false'); };
        const optionContent = (optionValue, label) => (iconForValue?.(optionValue) || '') + esc(label);
        const render = () => {
          menu.innerHTML = options.map(([optionValue, label]) => '<button type="button" class="custom-select-option" data-value="' + esc(optionValue) + '"' + (String(optionValue) === String(input.value) ? ' aria-current="true"' : '') + '>' + optionContent(optionValue, label) + '</button>').join('');
          const selected = options.find(([optionValue]) => String(optionValue) === String(input.value));
          trigger.innerHTML = selected ? optionContent(selected[0], selected[1]) : '请选择';
          menu.querySelectorAll('.custom-select-option').forEach(option => option.addEventListener('click', () => { input.value = option.dataset.value || ''; render(); close(); onChange?.(input.value); }));
        };
        input.value = options.some(([optionValue]) => String(optionValue) === String(value)) ? value : options[0]?.[0] || '';
        trigger.type = 'button';
        trigger.setAttribute('aria-haspopup','listbox');
        trigger.setAttribute('aria-expanded','false');
        trigger.onclick = event => { event.stopPropagation(); const open = root.classList.toggle('open'); trigger.setAttribute('aria-expanded', String(open)); };
        render();
        document.addEventListener('click', event => { if (!root.contains(event.target)) close(); });
      };
      const request = async (path, options = {}) => { const controller = new AbortController(); const timeout = window.setTimeout(() => controller.abort(), 15000); try { const formBody = typeof FormData !== 'undefined' && options.body instanceof FormData; const headers = formBody ? {...(options.headers || {})} : {'content-type':'application/json', ...(options.headers || {})}; const response = await fetch(path, {...options, headers, signal: controller.signal}); let value = {}; try { value = await response.json(); } catch {} if (!response.ok) throw new Error(value.error || '请求失败'); return value; } catch (error) { if (error?.name === 'AbortError') throw new Error('请求超时，请稍后重试'); throw error; } finally { window.clearTimeout(timeout); } };
      const applyTheme = (index, announce = true) => { const safeIndex = Number.isInteger(index) && index >= 0 && index < THEMES.length ? index : 0; const theme = THEMES[safeIndex] || THEMES[0]; const surfaces = THEME_SURFACES[safeIndex] || THEME_SURFACES[0]; const vars = ['--paper','--panel','--ink','--muted','--line','--blue']; document.documentElement.style.setProperty('--nav', theme[1]); document.documentElement.style.setProperty('--accent', theme[2]); document.documentElement.style.setProperty('--mist', theme[3]); document.documentElement.style.setProperty('--theme-primary', theme[2]); document.documentElement.style.setProperty('--theme-secondary', theme[1]); document.documentElement.style.setProperty('--theme-accent-ink', theme[2]); surfaces.forEach((value, itemIndex) => document.documentElement.style.setProperty(vars[itemIndex], value)); document.documentElement.style.setProperty('--blue-pale', theme[3]); document.documentElement.style.setProperty('--nav-muted', surfaces[3]); document.documentElement.dataset.theme = String(safeIndex); try { localStorage.setItem('relayhub.theme', String(safeIndex)); } catch {} document.querySelectorAll('.theme-option').forEach((node, itemIndex) => node.classList.toggle('selected', itemIndex === safeIndex)); document.querySelector('#theme-current-name')?.replaceChildren(theme[0]); document.querySelector('#theme-current-label')?.replaceChildren(theme[0]); document.querySelector('#theme-mark')?.style.setProperty('--theme-primary', theme[2]); document.querySelector('#theme-mark')?.style.setProperty('--theme-secondary', theme[1]); if (announce) showNotice('已切换到「' + theme[0] + '」'); };
      try { applyTheme(Number(localStorage.getItem('relayhub.theme') || 0), false); } catch { applyTheme(0, false); }
      document.querySelector('.notice-close')?.addEventListener('click', closeNotice);
      const openDialog = (dialog, focusTarget) => { if (!dialog) return; dialog.hidden = false; dialog.__returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null; focusTarget?.focus(); };
      const closeDialog = dialog => { if (!dialog) return; if (dialog.__requestClose) { void dialog.__requestClose(); return; } const returnFocus = dialog.__returnFocus; dialog.hidden = true; delete dialog.__returnFocus; if (returnFocus instanceof HTMLElement) returnFocus.focus(); };
      document.addEventListener('keydown', event => { if (event.key !== 'Escape') return; const dialog = [...document.querySelectorAll('.modal-backdrop:not([hidden]), .evidence-modal:not([hidden])')].pop(); if (dialog) closeDialog(dialog); });
      `;
}
