export const TASK_DETAIL_MARKUP = `
  <div class="evidence-modal" id="evidence-modal" hidden>
    <section class="evidence-dialog" role="dialog" aria-modal="true" aria-labelledby="evidence-title">
      <header class="detail-header">
        <div><div class="detail-context" id="detail-context"></div><h2 id="evidence-title">任务详情与证据</h2><div class="detail-dates" id="detail-dates"></div></div>
        <button class="detail-close" id="close-evidence" type="button" aria-label="关闭任务详情"><svg class="detail-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg></button>
      </header>
      <ol class="detail-route" id="detail-route" aria-label="任务验收路径"></ol>
      <div class="detail-tabs" role="tablist" aria-label="任务详情分区">
        <span class="detail-tabs-caption">任务详情与证据</span>
        <button class="detail-execute-tab" id="detail-execute-tab" data-detail-tab="execute" role="tab" aria-controls="detail-execution" aria-selected="true" type="button">执行</button>
        <button id="detail-records-tab" data-detail-tab="records" role="tab" aria-controls="detail-record-panel" aria-selected="false" type="button">阶段证据 <small id="detail-record-count">0</small></button>
        <button id="detail-files-tab" data-detail-tab="files" role="tab" aria-controls="detail-file-panel" aria-selected="false" type="button">提测内容 <small id="detail-file-count">0</small></button>
        <button id="detail-plan-tab" data-detail-tab="plan" role="tab" aria-controls="detail-plan-panel" aria-selected="false" type="button">测试计划 <small id="detail-plan-count">0</small></button>
      </div>
      <div class="detail-content" id="stream-body" data-view="execute">
        <section class="detail-execution" id="detail-execution" aria-label="任务执行">
          <dl class="detail-people" id="detail-people"></dl>
          <div class="detail-fields">
            <label>任务进度<div class="custom-select" id="task-progress-select"><input type="hidden" id="task-progress"><button type="button" class="custom-select-trigger" aria-haspopup="listbox" aria-expanded="false">请选择</button><div class="custom-select-menu" role="listbox"></div></div></label>
            <label>进度状态<div class="custom-select" id="task-progress-status-select"><input type="hidden" id="task-progress-status"><button type="button" class="custom-select-trigger" aria-haspopup="listbox" aria-expanded="false">请选择</button><div class="custom-select-menu" role="listbox"></div></div></label>
          </div>
          <label class="detail-blockers">阻塞说明<input id="task-blockers" placeholder="有阻塞时填写，多个原因用分号隔开" autocomplete="off"></label>
          <fieldset class="detail-platform-field"><legend>适配端 <small id="detail-platform-count"></small></legend><div class="detail-platforms" id="detail-apps"></div></fieldset>
        </section>
        <aside class="detail-library" aria-label="任务记录与提测内容">
          <section id="detail-record-panel" role="tabpanel" aria-labelledby="detail-records-tab">
            <div class="detail-library-head"><h3>阶段证据</h3><small>历史记录 · 只读</small></div>
            <div class="detail-records" id="detail-records"></div>
            <div class="detail-pager"><button type="button" data-detail-page="-1" data-detail-list="records" aria-label="上一页记录">‹</button><span id="detail-record-page"></span><button type="button" data-detail-page="1" data-detail-list="records" aria-label="下一页记录">›</button></div>
          </section>
          <section class="detail-attachments" id="detail-file-panel" role="tabpanel" aria-labelledby="detail-files-tab" hidden>
            <div class="detail-library-head"><h3>提测内容</h3><small>原始文件可下载</small></div>
            <div class="detail-upload"><label class="detail-file"><span id="detail-file-name">选择附件</span><input id="task-attachment" type="file" aria-label="选择附件（可多选）" multiple accept=".doc,.docx,.pdf,.xlsx,.xls,.zip"></label><button class="detail-button" id="upload-attachment" type="button">上传</button></div>
            <div class="detail-records" id="detail-files"></div>
            <div class="detail-pager"><button type="button" data-detail-page="-1" data-detail-list="files" aria-label="上一页提测内容">‹</button><span id="detail-file-page"></span><button type="button" data-detail-page="1" data-detail-list="files" aria-label="下一页提测内容">›</button></div>
          </section>
          <section class="detail-attachments" id="detail-plan-panel" role="tabpanel" aria-labelledby="detail-plan-tab" hidden>
            <div class="detail-library-head"><h3>测试计划</h3><small>原始文件可下载</small></div>
            <div class="detail-upload"><label class="detail-file"><span id="detail-plan-file-name">选择附件</span><input id="test-plan-attachment" type="file" aria-label="选择附件（可多选）" multiple accept=".doc,.docx,.pdf,.xlsx,.xls,.csv,.xmind"></label><button class="detail-button" id="upload-test-plan" type="button">上传</button></div>
            <div class="detail-records" id="detail-plan-files"></div>
            <div class="detail-pager"><button type="button" data-detail-page="-1" data-detail-list="files" aria-label="上一页测试计划附件">‹</button><span id="detail-plan-file-page"></span><button type="button" data-detail-page="1" data-detail-list="files" aria-label="下一页测试计划附件">›</button></div>
          </section>
        </aside>
      </div>
      <footer class="detail-footer"><p class="detail-feedback" id="detail-feedback" role="status" aria-live="polite">修改后保存任务状态</p><div class="detail-footer-actions"><button class="detail-button" id="advance-stage" type="button">推进下一阶段</button><button class="detail-button primary" id="save-state" type="button">保存任务状态</button></div></footer>
    </section>
  </div>`;

// A mounted detail view owns its draft, pagination and async state. Board refreshes
// update projections without replacing the form or discarding pending edits/files.
export const TASK_DETAIL_SCRIPT = String.raw`
      const createTaskDetail = ({getBoard, request, refresh, esc, projectLogo, platformIcon, platformLabel, setupCustomSelect, askConfirm}) => {
        const root = document.querySelector('#evidence-modal');
        const node = id => root.querySelector('#' + id);
        const state = { id:'', view:'execute', library:'records', viewExplicit:false, pages:{records:0,files:0}, draft:null, baseline:'', dirty:false, busy:false, closing:false, focusedTarget:'', targetKey:'', selectedFiles:[], planFiles:[] };
        const uploadConfigs = [
          {kind:'submission', inputId:'task-attachment', labelId:'detail-file-name', buttonId:'upload-attachment', emptyLabel:'选择附件', successLabel:'提测内容'},
          {kind:'plan', inputId:'test-plan-attachment', labelId:'detail-plan-file-name', buttonId:'upload-test-plan', emptyLabel:'选择附件', successLabel:'测试计划附件'},
        ];
        const queueFor = kind => kind === 'plan' ? state.planFiles : state.selectedFiles;
        const setQueue = (kind, files) => { if (kind === 'plan') state.planFiles = files; else state.selectedFiles = files; };
        let progressSelect;
        let statusSelect;
        const smallScreen = window.matchMedia('(max-width:900px)');
        const current = () => getBoard()?.candidates.find(item => item.id === state.id);
        const projection = item => ({progress:item.currentProgress, progressStatus:item.progressStatus, blockers:item.blockers.join('；'), linkedTargets:[...item.linkedTargets]});
        const fingerprint = draft => JSON.stringify({...draft, linkedTargets:[...draft.linkedTargets].sort()});
        const text = (id, value) => { const element = node(id); if (element.textContent !== value) element.textContent = value; };
        const html = (id, value) => { const element = node(id); if (element.__detailMarkup !== value) { element.innerHTML = value; element.__detailMarkup = value; } };
        const icon = kind => '<svg class="detail-icon" viewBox="0 0 24 24" aria-hidden="true">' + (kind === 'stage' ? '<path d="m5 12 4 4L19 6"/>' : kind === 'current-stage' ? '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/>' : '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5"/>') + '</svg>';
        const stageLabel = id => { const stage = getBoard().stages.find(value => value.id === id); return stage ? stage.label : id; };
        const dateLabel = value => {
          if (!value || !Number.isFinite(Date.parse(value))) return '';
          return new Intl.DateTimeFormat('zh-CN', {timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value));
        };
        const progressStatusSelectable = progress => ['test-running','pre-release-running','install-running'].includes(progress);
        const progressStatusOptions = progress => progressStatusSelectable(progress) ? [['in-progress','进行中'],['blocked','待修复'],['completed','已完成']] : [];
        const syncProgressSelect = progress => { if (progressSelect) progressSelect.setDisabled(progress === 'to-submit'); };
        const syncProgressStatusSelect = progress => {
          if (!statusSelect) return;
          const enabled = progressStatusSelectable(progress);
          statusSelect.update(enabled ? progressStatusOptions(progress) : [], enabled ? state.draft.progressStatus : '', false);
          statusSelect.setDisabled(!enabled);
        };
        const feedback = (message, kind = '') => { text('detail-feedback', message); node('detail-feedback').dataset.kind = kind; node('detail-feedback').title = message; };
        const updateButtons = () => {
          root.querySelectorAll('#detail-execution input, #detail-execution .custom-select-trigger, #task-attachment, #upload-attachment, #test-plan-attachment, #upload-test-plan').forEach(element => {
            const selectState = element.closest('.custom-select')?.__relayhubSelectState;
            element.disabled = state.busy || Boolean(selectState?.disabled);
          });
          node('save-state').disabled = state.busy || !state.dirty || !current();
          node('advance-stage').disabled = state.busy || state.dirty || !current() || current().currentProgress === 'launched';
          uploadConfigs.forEach(config => { node(config.buttonId).disabled = state.busy || !queueFor(config.kind).length; });
          text('detail-platform-count', (state.draft?.linkedTargets.length || 0) + ' 个已选');
        };
        const changed = () => {
          state.dirty = fingerprint(state.draft) !== state.baseline;
          feedback(state.dirty ? '有未保存的修改' : '修改后保存任务状态');
          updateButtons();
        };
        const hydrate = item => {
          state.draft = projection(item);
          state.baseline = fingerprint(state.draft);
          state.dirty = false;
          progressSelect = setupCustomSelect('#task-progress-select', '#task-progress', getBoard().stages.map(stage => [stage.id,stage.label,stage.selectable === false,true]), state.draft.progress, value => { state.draft.progress = value; syncProgressSelect(value); syncProgressStatusSelect(value); changed(); });
          syncProgressSelect(state.draft.progress);
          statusSelect = setupCustomSelect('#task-progress-status-select', '#task-progress-status', progressStatusOptions(state.draft.progress), state.draft.progressStatus, value => { state.draft.progressStatus = value; changed(); });
          syncProgressStatusSelect(state.draft.progress);
          node('task-blockers').value = state.draft.blockers;
          state.targetKey = '';
        };
        const syncTabs = () => {
          node('stream-body').dataset.view = state.view;
          node('detail-record-panel').hidden = state.library !== 'records';
          node('detail-file-panel').hidden = state.library !== 'files';
          node('detail-plan-panel').hidden = state.library !== 'plan';
          const active = smallScreen.matches ? state.view : state.library;
          root.querySelectorAll('[data-detail-tab]').forEach(button => {
            const selected = button.dataset.detailTab === active;
            button.setAttribute('aria-selected', String(selected));
            button.tabIndex = selected ? 0 : -1;
          });
        };
        const setView = view => {
          state.viewExplicit = true;
          state.view = view;
          if (view !== 'execute') state.library = view;
          syncTabs();
        };
        const renderPlatforms = item => {
          const board = getBoard();
          const project = board.projects.find(value => value.id === item.projectId);
          const allowed = new Set(project?.targets || []);
          const selected = new Set(state.draft.linkedTargets);
          const targets = board.targets.filter(target => (target.enabled && allowed.has(target.id)) || item.linkedTargets.includes(target.id));
          const key = JSON.stringify(targets) + state.focusedTarget;
          if (key !== state.targetKey) {
            html('detail-apps', targets.length ? targets.map(target => '<label class="detail-platform' + (target.id === state.focusedTarget ? ' is-focused' : '') + '" title="' + esc(target.name + ' · ' + platformLabel(target.platform)) + '"><input type="checkbox" data-detail-target="' + esc(target.id) + '" value="' + esc(target.id) + '"><span>' + platformIcon(target.platform) + '<span class="detail-platform-name">' + esc(platformLabel(target.platform)) + '</span></span></label>').join('') : '<p class="detail-feedback">当前项目尚未配置适配端</p>');
            state.targetKey = key;
          }
          node('detail-apps').querySelectorAll('input').forEach(input => { input.checked = selected.has(input.value); });
        };
        const recordsFor = item => {
          const board = getBoard();
          const stages = board.stages.filter(stage => stage.selectable !== false && (item.checkpoints[stage.id]?.status === 'passed' || stage.id === item.currentProgress)).reverse().map(stage => ({kind:stage.id === item.currentProgress ? 'current-stage' : 'stage', title:stage.label, meta:stage.id === item.currentProgress ? '当前阶段' : '阶段已完成', date:item.checkpoints[stage.id]?.decidedAt}));
          return stages.concat(board.evidence.filter(value => value.candidateId === item.id).map(value => ({kind:'evidence',title:value.title,meta:stageLabel(value.stage) + ' · 证据',date:value.createdAt})));
        };
        const renderList = (kind, items, size) => {
          const total = Math.max(1, Math.ceil(items.length / size));
          state.pages[kind] = Math.min(state.pages[kind], total - 1);
          const start = state.pages[kind] * size;
          const rows = items.slice(start,start + size);
          const markup = rows.map(value => {
            const title = kind === 'files' ? '<a href="/api/v1/management/task-attachments/' + encodeURIComponent(value.id) + '" title="' + esc(value.fileName) + '">' + esc(value.fileName) + '</a>' : '<strong title="' + esc(value.title) + '">' + esc(value.title) + '</strong>';
            const meta = kind === 'files' ? Math.ceil(value.size / 1024) + ' KB' : value.meta;
            const date = dateLabel(value.createdAt || value.date);
            return '<div class="detail-record">' + icon(value.kind) + '<div>' + title + '<small>' + esc(meta + (date ? ' · ' + date : '')) + '</small></div></div>';
          }).join('');
          const empty = '<div class="detail-empty"><strong>' + (kind === 'files' ? '还没有提测内容' : '还没有阶段证据记录') + '</strong><span>' + (kind === 'files' ? '选择原始文件后上传' : '阶段推进后会在这里保留记录') + '</span></div>';
          (kind === 'files' ? ['detail-files','detail-plan-files'] : ['detail-records']).forEach(id => html(id, markup || empty));
          (kind === 'files' ? ['detail-file-page','detail-plan-file-page'] : ['detail-record-page']).forEach(id => text(id, (state.pages[kind] + 1) + ' / ' + total + ' 页 · 共 ' + items.length + ' 条'));
          root.querySelectorAll('[data-detail-list="' + kind + '"]').forEach(button => { button.disabled = Number(button.dataset.detailPage) < 0 ? state.pages[kind] === 0 : state.pages[kind] === total - 1; });
        };
        const render = () => {
          if (!state.id) return;
          const item = current();
          if (!item) { feedback('任务已不存在，请关闭详情后刷新列表','error'); updateButtons(); return; }
          if (!state.dirty && !state.busy && fingerprint(projection(item)) !== state.baseline) hydrate(item);
          const board = getBoard();
          const project = board.projects.find(value => value.id === item.projectId);
          html('detail-context', projectLogo(project) + '<span>' + esc(project?.name || item.projectId) + ' · ' + esc(item.taskType || '需求测试') + ' · ' + esc(item.priority || 'P1') + '</span>');
          text('evidence-title',item.title);
          node('evidence-title').title = item.title;
          html('detail-dates', [['预计提测',item.plannedSubmitDate],['预计完成',item.plannedCompletionDate],['实际完成',item.actualCompletionDate]].filter(value => value[1]).map(([label,date]) => '<span>' + label + ' ' + esc(date) + '</span>').join('') || '<span>尚未设置计划日期</span>');
          html('detail-people', [['任务主责',item.owner || '未分配'],['任务支撑',item.testSupports?.join('、') || '未分配'],['研发人员',item.developers?.join('、') || '未分配']].map(([label,value]) => '<div><dt>' + label + '</dt><dd title="' + esc(value) + '">' + esc(value) + '</dd></div>').join(''));
          html('detail-route', board.stages.map((stage,index) => {
            const disabled = stage.selectable === false;
            const passed = !disabled && item.checkpoints[stage.id]?.status === 'passed';
            const active = !disabled && stage.id === item.currentProgress;
            const blocked = active && item.progressStatus === 'blocked';
            const title = disabled ? '' : stage.label + (active ? ' · 当前阶段' : passed ? ' · 已完成' : ' · 未完成');
            return '<li class="detail-stop' + (disabled ? ' is-disabled' : '') + (passed ? ' is-passed' : '') + (active ? ' is-current' : '') + (blocked ? ' is-blocked' : '') + '"' + (active ? ' aria-current="step"' : '') + (title ? ' title="' + esc(title) + '"' : '') + '><span class="detail-stop-line"><span class="detail-tick">' + (disabled ? '' : passed ? '✓' : index + 1) + '</span></span><span class="detail-stop-label">' + esc(stage.shortLabel) + '</span></li>';
          }).join(''));
          renderPlatforms(item);
          if (!state.viewExplicit) {
            if (item.currentProgress === 'to-submit') { state.view = 'files'; state.library = 'files'; }
            else if (item.currentProgress === 'test-ready') { state.view = 'plan'; state.library = 'plan'; }
          }
          const records = recordsFor(item);
          const files = (board.attachments || []).filter(value => value.candidateId === item.id);
          text('detail-record-count',String(records.length));
          text('detail-file-count',String(files.length));
          text('detail-plan-count',String(files.length));
          renderList('records',records,7);
          renderList('files',files,6);
          syncTabs();
          updateButtons();
        };
        const close = async () => {
          if (state.closing) return;
          if (state.busy) { feedback('操作进行中，请稍候'); return; }
          if (state.dirty || state.selectedFiles.length || state.planFiles.length) {
            state.closing = true;
            let discard;
            try { discard = await askConfirm('关闭任务详情？','未保存的修改和未上传的文件将被丢弃','放弃并关闭'); }
            finally { state.closing = false; }
            if (!discard) return;
          }
          root.hidden = true;
          document.body.classList.remove('task-detail-open');
          document.querySelector('#app-shell').inert = false;
          document.querySelector('[data-task-open="' + CSS.escape(state.id) + '"]')?.focus({preventScroll:true});
          state.id = '';
        };
        root.__requestClose = close;
        const run = async (action, button, options, success) => {
          if (state.busy || !current()) return;
          state.busy = true;
          const id = state.id;
          const originalLabel = button.textContent;
          button.textContent = action === 'save' ? '保存中…' : action === 'upload' ? '上传中…' : '推进中…';
          updateButtons();
          feedback(button.textContent);
          try {
            const updated = await request('/api/v1/management/tasks/' + encodeURIComponent(id) + (action === 'save' ? '' : action === 'upload' ? '/attachment' : '/advance'), options);
            const board = getBoard();
            board.candidates = board.candidates.map(item => item.id === id ? updated : item);
            if (action === 'save' || action === 'advance') hydrate(updated);
            render();
            try { await refresh(); feedback(success + (state.dirty ? ' · 任务修改尚未保存' : '')); }
            catch { feedback(success + '，列表刷新失败，请稍后刷新','error'); }
          } catch (error) { feedback(error.message || '操作失败，请稍后重试','error'); }
          finally {
            state.busy = false;
            button.textContent = originalLabel;
            updateButtons();
            if (!root.hidden && (document.activeElement === document.body || document.activeElement === button)) button.focus({preventScroll:true});
          }
        };
        const syncUploadSelection = config => {
          const files = queueFor(config.kind);
          const label = files.length === 0 ? config.emptyLabel : files.length === 1 ? files[0].name : '已选择 ' + files.length + ' 个附件';
          text(config.labelId, label);
          node(config.labelId).title = files.length > 1 ? files.map(file => file.name).join('、') : label;
        };
        const syncSelectedFiles = () => syncUploadSelection(uploadConfigs[0]);
        const uploadFileQueue = async config => {
          if (state.busy || !current()) return;
          const files = [...queueFor(config.kind)];
          if (!files.length) { feedback('请先选择附件','error'); return; }
          const button = node(config.buttonId);
          state.busy = true;
          const id = state.id;
          const originalLabel = button.textContent;
          let completed = 0;
          try {
            for (const file of files) {
              button.textContent = files.length > 1 ? '上传 ' + (completed + 1) + '/' + files.length + '…' : '上传中…';
              updateButtons();
              const data = new FormData();
              data.append('attachment', file);
              const updated = await request('/api/v1/management/tasks/' + encodeURIComponent(id) + '/attachment', {method:'POST',body:data});
              const board = getBoard();
              board.candidates = board.candidates.map(item => item.id === id ? updated : item);
              completed += 1;
              setQueue(config.kind, queueFor(config.kind).filter(value => value !== file));
              syncUploadSelection(config);
              feedback('已上传 ' + completed + '/' + files.length + ' 个' + config.successLabel);
            }
            node(config.inputId).value = '';
            render();
            try { await refresh(); feedback(config.successLabel + '已上传' + (completed > 1 ? '（' + completed + ' 个）' : '') + (state.dirty ? ' · 任务修改尚未保存' : '')); }
            catch { feedback(config.successLabel + '已上传，但列表刷新失败，请稍后刷新','error'); }
          } catch (error) {
            node(config.inputId).value = '';
            syncUploadSelection(config);
            feedback(completed ? '已上传 ' + completed + '/' + files.length + ' 个，' + (error.message || '后续上传失败') : (error.message || '上传失败，请稍后重试'),'error');
          } finally {
            state.busy = false;
            button.textContent = originalLabel;
            updateButtons();
            if (!root.hidden && (document.activeElement === document.body || document.activeElement === button)) button.focus({preventScroll:true});
          }
        };
        node('save-state').addEventListener('click', () => {
          if (!state.dirty) return;
          const draft = state.draft;
          void run('save',node('save-state'),{method:'PATCH',body:JSON.stringify({...draft,blockers:draft.blockers.split(/[；;\n]/).map(value => value.trim()).filter(Boolean)})},'任务状态已保存');
        });
        node('advance-stage').addEventListener('click', () => {
          if (state.dirty) return;
          void run('advance',node('advance-stage'),{method:'POST',body:JSON.stringify({})},'任务已推进至下一阶段');
        });
        uploadConfigs.forEach(config => {
          node(config.buttonId).addEventListener('click', () => { void uploadFileQueue(config); });
          node(config.inputId).addEventListener('change', () => { setQueue(config.kind, [...node(config.inputId).files]); syncUploadSelection(config); updateButtons(); });
        });
        node('task-blockers').addEventListener('input', event => { state.draft.blockers = event.target.value; changed(); });
        node('detail-apps').addEventListener('change', event => {
          const input = event.target.closest('[data-detail-target]'); if (!input) return;
          const selected = new Set(state.draft.linkedTargets);
          if (input.checked) selected.add(input.value); else selected.delete(input.value);
          state.draft.linkedTargets = [...selected]; changed();
        });
        root.addEventListener('click', event => {
          const tab = event.target.closest('[data-detail-tab]'); if (tab) setView(tab.dataset.detailTab);
          const page = event.target.closest('[data-detail-page]'); if (page && !page.disabled) { state.pages[page.dataset.detailList] += Number(page.dataset.detailPage); render(); }
          if (event.target === event.currentTarget) void close();
        });
        node('close-evidence').addEventListener('click', () => { void close(); });
        root.addEventListener('keydown', event => {
          if (event.key === 'Escape') {
            event.stopPropagation(); event.preventDefault();
            const menu = root.querySelector('.custom-select.open');
            if (menu) { menu.classList.remove('open'); menu.querySelector('.custom-select-trigger').setAttribute('aria-expanded','false'); menu.querySelector('.custom-select-trigger').focus(); }
            else void close();
          }
          const tab = event.target.closest('[data-detail-tab]');
          if (tab && ['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
            event.preventDefault();
            const tabs = [...root.querySelectorAll('[data-detail-tab]')].filter(value => value.getClientRects().length);
            const index = tabs.indexOf(tab);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
            setView(tabs[next].dataset.detailTab); tabs[next].focus();
          }
          if (event.key === 'Tab') {
            const controls = [...root.querySelectorAll('button,input,a[href],[tabindex="0"]')].filter(value => !value.disabled && value.type !== 'hidden' && value.tabIndex >= 0 && value.getClientRects().length);
            const first = controls[0], last = controls.at(-1);
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
          }
        },true);
        smallScreen.addEventListener('change',syncTabs);
        return {
          render,
          open(id, focusedTarget = '') {
            const item = getBoard().candidates.find(value => value.id === id); if (!item) return;
            const showSubmission = item.currentProgress === 'to-submit';
            const showPlan = item.currentProgress === 'test-ready';
            state.id = id; state.view = showSubmission ? 'files' : showPlan ? 'plan' : 'execute'; state.library = showSubmission ? 'files' : showPlan ? 'plan' : 'records'; state.viewExplicit = false; state.pages = {records:0,files:0}; state.focusedTarget = focusedTarget; state.selectedFiles = []; state.planFiles = [];
            hydrate(item);
            uploadConfigs.forEach(config => { node(config.inputId).value = ''; syncUploadSelection(config); });
            feedback('修改后保存任务状态');
            render();
            root.hidden = false;
            document.body.classList.add('task-detail-open');
            document.querySelector('#app-shell').inert = true;
            node('stream-body').scrollTop = 0;
            node('close-evidence').focus({preventScroll:true});
          },
        };
      };
`;
