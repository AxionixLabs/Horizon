const PERSONNEL_FIELDS = [
  { id: "candidate-owner", label: "任务主责", multiple: false },
  { id: "candidate-supports", label: "任务支撑", multiple: true },
  { id: "candidate-developers", label: "研发人员", multiple: true },
] as const;

export function renderTaskPersonnelField(id: typeof PERSONNEL_FIELDS[number]["id"]): string {
  const field = PERSONNEL_FIELDS.find(value => value.id === id)!;
  return `<div class="personnel-field"><span id="${id}-label">${field.label}${field.multiple ? '<small>可多选</small>' : '<small>必选</small>'}</span><div class="custom-select personnel-picker" id="${id}-select"><input type="hidden" id="${id}" value="${field.multiple ? "[]" : ""}"><button type="button" class="custom-select-trigger" aria-haspopup="listbox" aria-expanded="false" aria-controls="${id}-options" aria-labelledby="${id}-label ${id}-value"${field.multiple ? "" : ' aria-required="true"'}><span id="${id}-value">选择${field.label}</span></button><div class="personnel-menu" popover="manual"><div class="personnel-search"><input type="search" placeholder="搜索姓名" aria-label="搜索${field.label}" autocomplete="off"></div><div class="personnel-options" id="${id}-options" role="listbox" aria-labelledby="${id}-label"${field.multiple ? ' aria-multiselectable="true"' : ""}></div><div class="personnel-menu-foot"><span class="personnel-selection-count"></span><button type="button" data-personnel-clear>清空</button><button type="button" data-personnel-done>完成</button></div></div></div></div>`;
}

export const TASK_PERSONNEL_STYLES = `
    .personnel-field { display:grid; align-content:start; min-width:0; gap:6px; color:var(--muted); font-size:12px; }
    .personnel-field > span { display:flex; align-items:center; gap:8px; font-weight:560; }
    .personnel-field > span small { color:var(--muted); font-size:11px; font-weight:400; }
    .personnel-picker .custom-select-trigger > span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .personnel-picker .custom-select-trigger[data-empty=true] { color:var(--muted); }
    .personnel-picker .custom-select-trigger[aria-invalid=true] { border-color:var(--red); }
    .personnel-menu { position:fixed; inset:auto; margin:0; padding:0; display:grid; grid-template-rows:auto minmax(0,1fr) auto; overflow:hidden; border:1px solid var(--line); border-radius:12px; background:var(--panel); color:var(--ink); box-shadow:0 12px 32px rgba(19,39,43,.16); font-size:13px; }
    .personnel-menu:not(:popover-open) { display:none; }
    .personnel-search { padding:10px; border-bottom:1px solid var(--line); }
    .personnel-search input { width:100%; min-width:0; height:36px; padding:6px 10px; border:1px solid var(--line); border-radius:7px; background:var(--paper); color:var(--ink); font-size:13px; }
    .personnel-options { min-height:0; overflow:auto; overscroll-behavior:contain; padding:4px; }
    .personnel-option { display:flex; align-items:center; justify-content:space-between; gap:12px; width:100%; min-height:40px; padding:8px 10px; border:0; border-radius:7px; background:transparent; color:var(--ink); text-align:left; font-size:13px; }
    .personnel-option span { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .personnel-option::after { content:''; flex:none; width:14px; height:14px; border:1px solid var(--muted); border-radius:50%; }
    [aria-multiselectable=true] .personnel-option::after { border-radius:3px; }
    .personnel-option[aria-selected=true] { background:color-mix(in srgb,var(--theme-primary) 10%,var(--panel)); }
    .personnel-option[aria-selected=true]::after { border-color:var(--theme-primary); background:var(--theme-primary); box-shadow:inset 0 0 0 3px var(--panel); }
    .personnel-option:hover, .personnel-option:focus-visible { background:var(--mist); outline:2px solid var(--blue); outline-offset:-2px; }
    .personnel-picker-empty { margin:0; padding:20px 12px; color:var(--muted); font-size:12px; text-align:center; }
    .personnel-menu-foot { display:flex; align-items:center; gap:12px; min-height:44px; padding:8px 12px; border-top:1px solid var(--line); color:var(--muted); font-size:12px; }
    .personnel-selection-count { margin-right:auto; }
    .personnel-menu-foot button { border:0; padding:4px; background:transparent; color:var(--blue); font-size:12px; }
    .personnel-menu-foot button:disabled { color:var(--muted); opacity:.5; cursor:default; }
`;

export const TASK_PERSONNEL_SCRIPT = String.raw`
      const createTaskPersonnelPicker = ({getBoard, esc, showNotice, closeCustomSelects}) => {
        const fields = [
          {id:'candidate-owner', label:'任务主责', role:'tester', multiple:false},
          {id:'candidate-supports', label:'任务支撑', role:'tester', multiple:true},
          {id:'candidate-developers', label:'研发人员', role:'developer', multiple:true},
        ].map(config => {
          const root = document.getElementById(config.id + '-select');
          return {...config, root, input:document.getElementById(config.id), trigger:root.querySelector('.custom-select-trigger'), menu:root.querySelector('.personnel-menu'), search:root.querySelector('input[type=search]'), list:root.querySelector('.personnel-options'), selected:[], options:[]};
        });
        let active = null;
        const close = (restoreFocus = false) => {
          if (!active) return;
          const field = active; active = null;
          field.menu.hidePopover(); field.root.classList.remove('open'); field.trigger.setAttribute('aria-expanded','false');
          if (restoreFocus) field.trigger.focus({preventScroll:true});
        };
        const update = field => {
          const names = field.selected.map(id => field.options.find(person => person.id === id)?.name).filter(Boolean);
          field.input.value = field.multiple ? JSON.stringify(field.selected) : field.selected[0] || '';
          const label = names.length ? names.join('、') : '选择' + field.label;
          document.getElementById(field.id + '-value').textContent = label;
          field.trigger.title = names.join('、'); field.trigger.dataset.empty = String(!names.length);
          if (names.length) field.trigger.removeAttribute('aria-invalid');
          field.menu.querySelector('.personnel-selection-count').textContent = '已选 ' + names.length + ' 人';
          field.menu.querySelector('[data-personnel-clear]').disabled = !names.length;
          field.list.querySelectorAll('[role=option]').forEach(option => option.setAttribute('aria-selected',String(field.selected.includes(option.dataset.personId))));
        };
        const renderOptions = field => {
          const query = field.search.value.trim().toLocaleLowerCase();
          const people = field.options.filter(person => person.name.toLocaleLowerCase().includes(query));
          field.list.innerHTML = people.map(person => '<button type="button" class="personnel-option" role="option" tabindex="-1" data-person-id="' + esc(person.id) + '" aria-selected="' + field.selected.includes(person.id) + '" title="' + esc(person.name) + '"><span>' + esc(person.name) + '</span></button>').join('') || '<p class="personnel-picker-empty">' + (field.options.length ? '没有匹配的人员' : '请先在设置中添加' + (field.role === 'tester' ? '测试人员' : '开发人员')) + '</p>';
        };
        const position = () => {
          if (!active) return;
          const field = active, anchor = field.trigger.getBoundingClientRect();
          const viewport = window.visualViewport;
          const top = viewport?.offsetTop || 0, left = viewport?.offsetLeft || 0;
          const width = viewport?.width || window.innerWidth, height = viewport?.height || window.innerHeight;
          if (anchor.bottom < top || anchor.top > top + height) { close(); return; }
          const below = Math.max(0,top + height - anchor.bottom - 16), above = Math.max(0,anchor.top - top - 16);
          const upward = below < 280 && above > below;
          const menuWidth = Math.min(anchor.width,width - 24);
          field.menu.style.width = menuWidth + 'px';
          field.menu.style.maxHeight = Math.min(320,upward ? above : below) + 'px';
          field.menu.style.left = Math.max(left + 12,Math.min(anchor.left,left + width - menuWidth - 12)) + 'px';
          field.menu.style.top = (upward ? anchor.top - field.menu.offsetHeight - 8 : anchor.bottom + 8) + 'px';
        };
        const refresh = () => {
          const people = getBoard()?.personnel || [];
          let removed = false;
          fields.forEach(field => {
            field.options = people.filter(person => person.enabled && person.role === field.role).slice().sort((a,b) => (a.sortOrder || 0) - (b.sortOrder || 0));
            const selected = field.selected.filter(id => field.options.some(person => person.id === id));
            removed ||= selected.length !== field.selected.length;
            field.selected = selected; renderOptions(field); update(field);
          });
          if (removed && !document.getElementById('modal').hidden) showNotice('人员设置已变化，请重新确认任务人员。',true);
          position();
        };
        const open = field => {
          close(); closeCustomSelects(); refresh(); active = field;
          field.search.value = ''; renderOptions(field);
          field.root.classList.add('open'); field.trigger.setAttribute('aria-expanded','true');
          field.menu.showPopover(); position(); field.search.focus({preventScroll:true});
          window.requestAnimationFrame(() => { if (active === field) position(); });
        };
        fields.forEach(field => {
          field.trigger.addEventListener('click', () => active === field ? close() : open(field));
          field.trigger.addEventListener('keydown', event => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); open(field); } });
          field.search.addEventListener('input', () => { renderOptions(field); position(); });
          field.menu.addEventListener('click', event => {
            const option = event.target.closest('[data-person-id]');
            if (option) {
              const id = option.dataset.personId;
              field.selected = field.multiple ? field.selected.includes(id) ? field.selected.filter(value => value !== id) : [...field.selected,id] : [id];
              update(field); if (!field.multiple) close(true);
            }
            if (event.target.closest('[data-personnel-clear]')) { field.selected = []; update(field); }
            if (event.target.closest('[data-personnel-done]')) close(true);
          });
          field.menu.addEventListener('keydown', event => {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
            if (event.target === field.search && event.key === 'Enter') { event.preventDefault(); return; }
            if (!['ArrowDown','ArrowUp','Home','End'].includes(event.key) || (event.target === field.search && ['Home','End'].includes(event.key))) return;
            event.preventDefault();
            const options = [...field.list.querySelectorAll('[role=option]')];
            const current = options.indexOf(document.activeElement);
            const index = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : event.key === 'ArrowDown' ? Math.min(options.length - 1,current + 1) : Math.max(0,current - 1);
            options[index]?.focus();
          });
        });
        document.addEventListener('pointerdown', event => { if (active && !active.root.contains(event.target)) close(); });
        document.addEventListener('focusin', event => { if (active && !active.root.contains(event.target)) close(); });
        document.addEventListener('scroll', event => { if (active && !active.menu.contains(event.target)) position(); },true);
        window.addEventListener('resize',position);
        window.visualViewport?.addEventListener('resize',position);
        return {
          close, refresh,
          reset() { close(); fields.forEach(field => { field.selected = []; field.search.value = ''; field.trigger.removeAttribute('aria-invalid'); }); refresh(); },
          values() {
            refresh();
            if (!fields[0].selected.length) { fields[0].trigger.setAttribute('aria-invalid','true'); showNotice('请选择任务主责。',true); fields[0].trigger.focus(); return null; }
            const names = field => field.selected.map(id => field.options.find(person => person.id === id).name);
            return {owner:names(fields[0])[0], testSupports:names(fields[1]), developers:names(fields[2])};
          },
        };
      };
`;
