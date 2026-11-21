/** Shared disclosure panels for the standalone and embedded settings pages. */
export function renderSettingsSection(id: "platform" | "personnel", title: string, description: string, body: string): string {
  return `<details class="panel settings-section ${id === "platform" ? "targets" : "personnel"}-panel" id="settings-${id}" data-settings-section="${id}" open>
    <summary class="settings-section-head" aria-controls="settings-${id}-body">
      <div class="settings-section-copy"><h2 id="settings-${id}-title">${title}</h2><p>${description}</p></div>
      <span class="settings-section-action" aria-hidden="true"><span class="settings-section-expand">展开</span><span class="settings-section-collapse">收起</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></span>
    </summary>
    <div class="settings-section-body" id="settings-${id}-body" role="region" aria-labelledby="settings-${id}-title">${body}</div>
  </details>`;
}

export const SETTINGS_SECTION_STYLES = `
  .panel.settings-section { display:block; min-width:0; overflow:visible; border-radius:16px; box-shadow:0 4px 16px rgba(30,48,52,.03); }
  .settings-section > .settings-section-head { display:flex; align-items:center; justify-content:space-between; gap:16px; min-height:88px; padding:20px 24px; border-radius:15px; list-style:none; cursor:pointer; transition:background-color .16s ease; }
  .settings-section > .settings-section-head::-webkit-details-marker { display:none; }
  .settings-section > .settings-section-head::marker { content:""; }
  .settings-section[open] > .settings-section-head { border-radius:15px 15px 0 0; }
  .settings-section > .settings-section-head:hover { background:color-mix(in srgb,var(--mist) 48%,var(--panel)); }
  .settings-section > .settings-section-head:focus-visible { outline:2px solid var(--blue); outline-offset:-4px; }
  .settings-section-copy { min-width:0; }
  .settings-section-copy h2 { margin:0; color:var(--ink); font-size:16px; font-weight:600; line-height:24px; }
  .settings-section-copy p { margin:4px 0 0; color:var(--muted); font-size:12px; line-height:20px; }
  .settings-section-action { display:flex; flex:0 0 auto; align-items:center; gap:8px; color:var(--muted); font-size:12px; line-height:20px; }
  .settings-section-action svg { display:block; width:18px; height:18px; }
  .settings-section[open] > summary .settings-section-action svg { transform:rotate(180deg); }
  .settings-section-expand, .settings-section:not([open]) > summary .settings-section-collapse { display:none; }
  .settings-section:not([open]) > summary .settings-section-expand { display:inline; }
  .settings-section-body { min-width:0; border-top:1px solid var(--line-soft); }
  .settings-section:not([open]) > .settings-section-body { display:none; }
  .settings-platform-help { display:flex; align-items:flex-start; justify-content:space-between; gap:16px; padding:16px 24px 0; }
  .settings-platform-help p { margin:0; color:var(--muted); font-size:12px; line-height:20px; }
  .personnel-panel > .settings-section-body { display:grid; grid-template-columns:minmax(280px,.8fr) minmax(0,1.2fr); align-items:stretch; }
  .personnel-panel > .settings-section-body > .form { align-content:start; border-right:1px solid var(--line-soft); }
  .settings-personnel-help { margin:0; color:var(--muted); font-size:12px; line-height:20px; }
  @media (max-width:720px) {
    .settings-section > .settings-section-head { padding:20px 16px; }
    .settings-section-copy p { font-size:11px; }
    .settings-platform-help { padding:16px 16px 0; }
    .personnel-panel > .settings-section-body { grid-template-columns:minmax(0,1fr); }
    .personnel-panel > .settings-section-body > .form { border-right:0; border-bottom:1px solid var(--line-soft); }
  }
`;

export const SETTINGS_SECTION_SCRIPT = `
  document.querySelectorAll('[data-settings-section]').forEach(section => {
    const storageKey = 'relayhub.settings.section.' + section.dataset.settingsSection;
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved === 'collapsed' || saved === 'expanded') section.open = saved === 'expanded';
    } catch {}
    section.addEventListener('toggle', () => {
      if (!section.open) {
        const body = section.querySelector('.settings-section-body');
        if (body?.contains(document.activeElement)) section.querySelector('summary')?.focus({ preventScroll: true });
        section.querySelectorAll('.custom-select.open').forEach(select => {
          select.classList.remove('open');
          select.querySelector('.custom-select-trigger')?.setAttribute('aria-expanded', 'false');
        });
      }
      try { localStorage.setItem(storageKey, section.open ? 'expanded' : 'collapsed'); } catch {}
    });
  });
`;
