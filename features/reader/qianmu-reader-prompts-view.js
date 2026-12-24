// 伴读·总结提示词卡：预设一行、分组页签、条目（拖动排序、双击改名、开关、删除）。版式与忆幕的总结提示词卡一致。
// 只画页面与绑拖动／改名；增删、预设、导入导出由 index.js 接线。

const iconButton = (cls, icon, title, disabled = false) => `<button type="button" class="sd-reader-mbtn sd-reader-pt-icon ${cls}" title="${title}" aria-label="${title}"${disabled ? ' disabled' : ''}><i class="fa-solid ${icon}"></i></button>`;

export function renderCoreadPromptItems(items, toggle, esc) {
  return [...items].sort((a, b) => a.order - b.order).map((it) => `
    <details class="sd-reader-promptblock sd-reader-sumitem${it.enabled === false ? ' is-off' : ''}" data-id="${esc(it.id)}">
      <summary class="sd-reader-pt-head">
        <span class="sd-reader-pt-drag" draggable="true" title="拖动排序" aria-hidden="true"><i class="fa-solid fa-grip-lines"></i></span>
        <span class="sd-reader-pt-title" title="双击改名">${esc(it.title)}</span>
        <input class="sd-reader-minput sd-reader-sumitem-title" data-id="${esc(it.id)}" value="${esc(it.title)}" maxlength="160" aria-label="条目名称" hidden>
        ${toggle('sd-reader-sumitem-on', it.enabled !== false)}
        ${it.builtin ? '' : `<button type="button" class="sd-reader-pt-del sd-reader-sumitem-del" data-id="${esc(it.id)}" title="删除" aria-label="删除"><i class="fa-solid fa-trash"></i></button>`}
        <i class="fa-solid fa-chevron-down sd-reader-pt-chevron" aria-hidden="true"></i>
      </summary>
      <div class="sd-reader-promptedit">
        <textarea class="sd-reader-mtextarea sd-reader-sumitem-text" data-id="${esc(it.id)}" rows="8" aria-label="${esc(it.title)}">${esc(it.text)}</textarea>
      </div>
    </details>`).join('');
}

/** kinds: [[kind, label]]；presets: [{id,name}]。 */
export function renderCoreadPromptCard({ kinds, active, items, presets, presetId, open }, toggle, esc) {
  return `
    <details class="sd-reader-mcard sd-reader-sumcard" data-keep-open="prompts"${open}>
      <summary class="sd-reader-mcard-head"><i class="fa-solid fa-pen-nib"></i> 总结提示词</summary>
      <div class="sd-reader-promptpreset">
        <select class="sd-reader-minput sd-reader-sumpreset-sel" aria-label="总结提示词预设">
          <option value="">默认方案</option>
          ${presets.map((p) => `<option value="${esc(p.id)}"${presetId === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}
        </select>
        ${iconButton('sd-reader-sumitem-add', 'fa-plus', '新增条目')}
        ${iconButton('sd-reader-sumpreset-save', 'fa-floppy-disk', '存为预设')}
        ${iconButton('sd-reader-sumitem-import', 'fa-file-import', '导入')}
        ${iconButton('sd-reader-sumitem-export', 'fa-file-export', '导出')}
        ${iconButton('sd-reader-sumitem-restore', 'fa-rotate-left', '恢复内置默认')}
        ${iconButton('sd-reader-sumpreset-del', 'fa-trash', '删除选中预设', !presetId)}
      </div>
      <div class="sd-reader-sumtabs" role="group" aria-label="提示词分组">${kinds.map(([kind, label]) => `<button type="button" class="sd-reader-sumtab${kind === active ? ' active' : ''}" data-kind="${esc(kind)}" aria-pressed="${kind === active}">${esc(label)}</button>`).join('')}</div>
      <div class="sd-reader-sumitems" data-kind="${esc(active)}">${renderCoreadPromptItems(items, toggle, esc)}</div>
    </details>`;
}

/** 把 id 那条挪到 targetId 的位置（往下拖落在它后面，往上拖落在它前面），序号重排。没动返回 false。 */
export function moveCoreadPrompt(group, id, targetId) {
  const list = [...group].sort((a, b) => a.order - b.order), from = list.findIndex((it) => it.id === id), to = list.findIndex((it) => it.id === targetId);
  if (from < 0 || to < 0 || from === to) return false;
  list.splice(to, 0, ...list.splice(from, 1));
  list.forEach((it, i) => { it.order = i; });
  return true;
}

/** 拖动排序（鼠标用原生拖放，触屏按住把手）与双击改名。page 是伴读中心页，绑一次；onMove(id, targetId) 由宿主落库重画。 */
export function bindCoreadPromptCard(page, { onMove }) {
  if (!page) return;
  const ITEM = '.sd-reader-sumitem';
  let dragging = null, target = null;
  const mark = (row) => {
    page.querySelectorAll(`${ITEM}[data-drop]`).forEach((el) => { delete el.dataset.drop; });
    target = row && dragging && row !== dragging && row.parentElement === dragging.parentElement ? row : null;
    if (target) target.dataset.drop = dragging.compareDocumentPosition(target) & 4 ? 'after' : 'before';
  };
  const begin = (row) => { dragging = row; row.dataset.dragging = '1'; };
  const finish = (commit) => {
    const from = dragging, to = target;
    mark(null); if (from) delete from.dataset.dragging; dragging = null;
    if (commit && from && to) onMove(from.dataset.id, to.dataset.id);
  };
  const handleRow = (e) => e.target.closest?.('.sd-reader-pt-drag')?.closest(ITEM);
  page.addEventListener('dragstart', (e) => { const row = handleRow(e); if (!row) return; begin(row); e.dataTransfer?.setData('text/plain', row.dataset.id); });
  page.addEventListener('dragover', (e) => { if (!dragging) return; mark(e.target.closest?.(ITEM)); if (target) e.preventDefault(); });
  page.addEventListener('drop', (e) => { if (!dragging) return; e.preventDefault(); finish(true); });
  page.addEventListener('dragend', () => finish(false));
  page.addEventListener('pointerdown', (e) => {
    const row = e.pointerType !== 'mouse' && handleRow(e); if (!row) return;
    e.preventDefault(); begin(row);
    const handle = e.target.closest('.sd-reader-pt-drag');
    const over = (ev) => mark(document.elementFromPoint(ev.clientX, ev.clientY)?.closest(ITEM));
    const end = (ev) => { handle.removeEventListener('pointermove', over); handle.removeEventListener('pointerup', end); handle.removeEventListener('pointercancel', end); finish(ev.type === 'pointerup'); };
    try { handle.setPointerCapture(e.pointerId); } catch (_) { /* 指针已抬起 */ }
    handle.addEventListener('pointermove', over); handle.addEventListener('pointerup', end); handle.addEventListener('pointercancel', end);
  });
  // 单击把手、改名框不该展开条目；改名框里打空格也不该。
  page.addEventListener('click', (e) => { if (e.target.closest?.('.sd-reader-pt-drag, .sd-reader-sumitem-title')) e.preventDefault(); });
  page.addEventListener('dblclick', (e) => {
    const title = e.target.closest?.('.sd-reader-pt-title'); if (!title) return;
    e.preventDefault();
    const input = title.parentElement.querySelector('.sd-reader-sumitem-title');
    title.hidden = true; input.hidden = false; input.focus(); input.select();
  });
  page.addEventListener('keyup', (e) => { if (e.key === ' ' && e.target.matches?.('.sd-reader-sumitem-title')) e.preventDefault(); });
  page.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches?.('.sd-reader-sumitem-title')) { e.preventDefault(); e.target.blur(); } });
  page.addEventListener('focusout', (e) => {
    if (!e.target.matches?.('.sd-reader-sumitem-title')) return;
    const title = e.target.parentElement.querySelector('.sd-reader-pt-title');
    if (!e.target.value.trim()) { e.target.value = title.textContent; e.target.dispatchEvent(new Event('input', { bubbles: true })); }
    title.textContent = e.target.value; e.target.hidden = true; title.hidden = false;
  });
}
