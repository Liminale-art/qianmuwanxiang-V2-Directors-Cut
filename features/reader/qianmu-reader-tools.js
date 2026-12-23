// 阅读页的划线工具浮窗（选中正文 / 点已有划线 → 跟随定位弹出）。从 index.js 搬出（S3）。
// 选区、划线都按投影偏移记（view.selection()、view.markAt()），工具条在滚动时每帧按那段字的矩形重新定位，
// 整段移出视图时藏起，滚回来再出现（方案 5.10）。document 上的 selectionchange 只挂一次，destroy 时摘掉。

import { bindColorPicker } from '../appearance/qianmu-color-picker.js';

/**
 * stageRoot：阅读层 portal；bodyEl：滚动容器；view()：当前书视图；deps：
 *   addHighlight(text, style, {ch, from, to}) → noteId（ch：选区所在单元，滚动时可能不是当前章）   deleteNote(id)   findNote(id)   notePlainText(note)
 *   copyText(text)   openExcerpt(id)   openAssistant(text)   openNoteDialog(id)   refresh()（划线变了以后原地刷新）
 *   openName(hit) → 是否弹出了人物卡   closeName() → 是否收起了一张（R5，可缺）
 *   setColor(hex)    sanitizeHexColor(v)   warn(message, error)
 */
export function bindReaderTools(stageRoot, bodyEl, view, deps) {
  const tools = stageRoot.querySelector('.sd-reader-hltools');
  if (!tools || !bodyEl) return null;
  const lvMain = tools.querySelector('.sd-reader-hltools-main');
  const lvStyles = tools.querySelector('.sd-reader-hltools-styles');
  const lvExist = tools.querySelector('.sd-reader-hltools-exist');
  const colorBtn = lvStyles.querySelector('.sd-reader-hlcolor'), colorBox = tools.querySelector('.sd-reader-hlpicker');
  let picker = null;
  let pendingText = '';    // 新选区文本
  let pendingRange = null; // 新选区在它那个单元里的区间 {ch, from, to}，划线按它存位置
  let pendingMark = '';    // 已划线 noteId
  let anchorRange = null;  // 工具条跟着哪一段字（选区或划线）
  let level = 'main';
  let toolInteracting = false;
  let selDebounce = null, followFrame = 0;

  const showLevel = (lv) => {
    level = lv;
    lvMain.hidden = lv !== 'main'; lvStyles.hidden = lv !== 'styles'; lvExist.hidden = lv !== 'exist';
    if (colorBox) { colorBox.hidden = true; colorBtn?.setAttribute('aria-expanded', 'false'); }
  };
  const hideTools = () => { tools.hidden = true; anchorRange = null; };
  const clearSelection = () => view()?.clearSelection();
  // 跟随那段字定位：优先上方，顶部不够则下方；左右夹到舞台内。整段不在视图里时藏起（状态留着，滚回来再出现）。
  const place = () => {
    const v = view();
    if (!anchorRange || !v) return;
    const rects = v.rangeRects(anchorRange.from, anchorRange.to, anchorRange.ch);
    const port = v.viewport();
    const seen = (rects || []).filter((r) => port && r.bottom > port.top && r.top < port.bottom);
    if (!seen.length) { tools.hidden = true; return; }
    const rect = anchorRange.kind === 'sel' ? seen[seen.length - 1] : seen[0];
    tools.hidden = false;
    const host = stageRoot.getBoundingClientRect();
    const w = tools.offsetWidth || 160, h = tools.offsetHeight || 44;
    let top = rect.top - host.top - h - 10;
    if (top < 58) top = rect.bottom - host.top + 10;   // 顶部空间不足 → 下方
    top = Math.min(top, host.height - h - 80);
    let left = rect.left - host.left + rect.width / 2 - w / 2;
    left = Math.max(8, Math.min(left, host.width - w - 8));
    tools.style.left = `${left}px`; tools.style.top = `${Math.max(8, top)}px`;
  };
  const showTools = (range, lv) => {
    anchorRange = range;
    showLevel(lv);
    tools.hidden = false;
    requestAnimationFrame(place);
  };
  const follow = () => {
    if (!anchorRange || followFrame) return;
    followFrame = requestAnimationFrame(() => { followFrame = 0; place(); });
  };

  // 选中正文 → 父级。移动端长按选字往往只触发 selectionchange（不必有 touchend/mouseup 落在正文上），
  // 故三路监听（selectionchange 兜底 + touchend/mouseup 提速）合流到一个去抖的 onSelect，避免移动端选完不弹窗。
  const onSelect = () => {
    let sel = null;
    try { sel = view()?.selection() || null; }
    catch (error) { deps.warn('selection offset failed', error); }
    if (!sel) {
      if (toolInteracting || colorBox?.contains?.(document.activeElement)) return;   // 点进色盘的输入框会让正文选区消失，工具条留着
      // 新选区被用户取消时立即收起；已划线菜单由正文点击逻辑独立管理。
      if (!pendingMark) { pendingText = ''; pendingRange = null; hideTools(); }
      return;
    }
    // 还是刚才那段字（同一次选择会来好几个事件）：不把已经展开的样式级、色盘收回去
    if (!tools.hidden && anchorRange?.kind === 'sel' && anchorRange.ch === sel.ch && anchorRange.from === sel.from && anchorRange.to === sel.to) return;
    pendingText = sel.text.trim(); pendingRange = { ch: sel.ch, from: sel.from, to: sel.to }; pendingMark = '';
    showTools({ kind: 'sel', ch: sel.ch, from: sel.from, to: sel.to }, 'main');
  };
  const scheduleSelect = (delay) => { if (selDebounce) clearTimeout(selDebounce); selDebounce = setTimeout(onSelect, delay); };
  const onMouseUp = () => scheduleSelect(30), onTouchEnd = () => scheduleSelect(120), onSelChange = () => scheduleSelect(140);
  bodyEl.addEventListener('mouseup', onMouseUp);
  bodyEl.addEventListener('touchend', onTouchEnd);
  bodyEl.addEventListener('scroll', follow, { passive: true });
  // 分页翻过一页（书视图在滚动容器上发 qm-turn）：工具条收起
  const onTurn = () => { pendingMark = ''; pendingText = ''; pendingRange = null; hideTools(); };
  bodyEl.addEventListener('qm-turn', onTurn);
  document.addEventListener('selectionchange', onSelChange);
  // 不阻止 pointerdown（iOS 会因此吞掉 click）；改用短暂交互锁保护已缓存的选区。
  tools.addEventListener('pointerdown', () => { toolInteracting = true; });
  const releaseToolLock = () => setTimeout(() => { toolInteracting = false; }, 180);
  tools.addEventListener('pointerup', releaseToolLock);
  tools.addEventListener('pointercancel', releaseToolLock);

  // 父级：划线 → 展开样式级；笔记 → 建划线(荧光默认)并即开笔记
  lvMain.querySelector('[data-act="highlight"]').onclick = () => { showLevel('styles'); requestAnimationFrame(place); };
  // 目录编辑时（TXT）：选中的那一行设为章名
  const headingBtn = lvMain.querySelector('[data-act="heading"]');
  if (headingBtn) headingBtn.onclick = () => { const range = pendingRange; hideTools(); clearSelection(); if (range) deps.markHeading?.(range); };
  lvMain.querySelector('[data-act="note"]').onclick = () => {
    const text = pendingText, range = pendingRange; hideTools(); clearSelection();
    if (text) { const id = deps.addHighlight(text, 'mark', range); deps.refresh(); if (id) deps.openNoteDialog(id); }
  };
  lvMain.querySelector('[data-act="copy"]').onclick = () => {
    const text = pendingText; hideTools(); clearSelection();
    if (text) void deps.copyText(text);
  };
  lvMain.querySelector('[data-act="image"]').onclick = () => {
    const text = pendingText, range = pendingRange; hideTools(); clearSelection();
    if (text) { const id = deps.addHighlight(text, 'mark', range); deps.refresh(); if (id) void deps.openExcerpt(id); }
  };
  lvMain.querySelector('[data-act="assistant"]').onclick = (event) => {
    event.preventDefault(); event.stopPropagation(); event.stopImmediatePropagation?.();
    const text = pendingText;
    if (text) deps.openAssistant(text);
    requestAnimationFrame(() => { hideTools(); clearSelection(); });
  };
  // 样式级：返回箭头 / 三样式 / 取色（荧光自动半透明）
  lvStyles.querySelector('[data-back]').onclick = () => showLevel('main');
  // 取色用千幕统一色盘，点色块展开在工具条下面；拖动时不写设置，松手才记
  if (colorBtn && colorBox) {
    const show = (hex) => { colorBtn.dataset.color = hex; colorBtn.querySelector('span').style.background = hex; };
    const bindPicker = () => bindColorPicker(colorBox, { value: colorBtn.dataset.color, onInput: show, onChange: (hex) => { show(hex); deps.setColor(deps.sanitizeHexColor(hex)); } });
    colorBtn.onclick = () => { picker ||= bindPicker(); colorBox.hidden = !colorBox.hidden; colorBtn.setAttribute('aria-expanded', String(!colorBox.hidden)); requestAnimationFrame(place); };
  }
  lvStyles.querySelectorAll('button[data-style]').forEach((btn) => btn.addEventListener('click', () => {
    const text = pendingText, range = pendingRange; hideTools(); clearSelection();
    showLevel('main');   // 划线后自动返回上一级
    if (text) { deps.addHighlight(text, btn.dataset.style || 'mark', range); deps.refresh(); }
  }));
  // 已划线级：笔记 / 复制 / 成图 / 问助手 / 取消划线
  lvExist.querySelector('[data-act="note"]').onclick = () => { const id = pendingMark; hideTools(); if (id) deps.openNoteDialog(id); };
  lvExist.querySelector('[data-act="copy"]').onclick = () => { const note = deps.findNote(pendingMark); hideTools(); if (note) void deps.copyText(deps.notePlainText(note)); };
  lvExist.querySelector('[data-act="image"]').onclick = () => { const id = pendingMark; hideTools(); if (id) void deps.openExcerpt(id); };
  lvExist.querySelector('[data-act="assistant"]').onclick = (event) => {
    event.preventDefault(); event.stopPropagation(); event.stopImmediatePropagation?.();
    const note = deps.findNote(pendingMark);
    if (note) deps.openAssistant(deps.notePlainText(note));
    requestAnimationFrame(() => { hideTools(); clearSelection(); });
  };
  lvExist.querySelector('[data-act="remove"]').onclick = () => {
    const id = pendingMark; hideTools(); pendingMark = '';
    if (id) { deps.deleteNote(id); deps.refresh(); }   // 原地更新·不重渲不跳动
  };

  return {
    /**
     * 正文上的一次点击：人物卡开着就先收卡；点中已有划线就弹「已划线」级；点中人物名（R5）就弹人物卡。接下了返回 true。
     * deps.closeName() / deps.openName(hit) 可缺。
     */
    tap(event) {
      if (deps.closeName?.()) return true;
      const hit = view()?.markAt(event.clientX, event.clientY);
      if (!hit) {
        const name = deps.openName && view()?.markAt(event.clientX, event.clientY, { names: true });
        return !!name && !!deps.openName(name);
      }
      pendingMark = hit.id; pendingText = ''; pendingRange = null;
      showTools({ kind: 'mark', ch: hit.ch, from: hit.from, to: hit.to }, 'exist');
      return true;
    },
    open: () => !tools.hidden,
    hide() { pendingMark = ''; hideTools(); },
    level: () => level,
    destroy() {
      picker?.dispose();
      if (selDebounce) clearTimeout(selDebounce);
      if (followFrame) cancelAnimationFrame(followFrame);
      document.removeEventListener('selectionchange', onSelChange);
      bodyEl.removeEventListener('mouseup', onMouseUp);
      bodyEl.removeEventListener('touchend', onTouchEnd);
      bodyEl.removeEventListener('scroll', follow);
      bodyEl.removeEventListener('qm-turn', onTurn);
    },
  };
}
