// 快切里的世界书目录（预设栏切到「世界书」展开后）：
// 顶上一行搜索（方案名、角色名、书名都能搜），末尾三个小图标：按系列分组、多选删除、「＋」存为方案；
// 下面一条可折叠的方案栏：收起时显示当前方案（改动过时名字前一个小点）、绑定此聊天、「更多」；展开是全部方案（点一个即套用并收起）；
// 「更多」向下展开更新、还原、默认、改名、删除。再下面列出全部世界书（当前角色的书排最前），每行书名后三个图标：
// 全局（可多本）、角色（附加书可多本；卡里的主书只显示不改）、聊天（只一本）。点书名展开各条开关。
// ui 是视图自己的界面状态（重绘后保持）：{ form, renaming, armed, filter, schemesOpen, moreOpen, picking, picked, groupOpen }。
import { groupPresetNames } from '../../qianmu-st-context-sources.js?v=1.59.450';

const ICON = (el, glyph) => { const i = el('i', `fa-solid ${glyph}`); i.setAttribute('aria-hidden', 'true'); return i; };
const CONFIRM_MS = 4000;
// 按系列分组是一项界面习惯，记在本机。
const GROUP_KEY = 'qianmu.chatToolkit.worldGroups';
const readGrouped = () => { try { return globalThis.localStorage?.getItem(GROUP_KEY) === '1'; } catch { return false; } };
const writeGrouped = on => { try { if (on) globalThis.localStorage?.setItem(GROUP_KEY, '1'); else globalThis.localStorage?.removeItem(GROUP_KEY); } catch { /* 存不下只是下次不分组 */ } };

function iconButton(el, { key, glyph, label, on = false, danger = false, disabled = false }) {
  const b = el('button', `qm-world-icon${on ? ' is-on' : ''}${danger ? ' is-danger' : ''}`); b.type = 'button';
  b.dataset.key = key; b.title = label; b.setAttribute('aria-label', label);
  if (on) b.setAttribute('aria-pressed', 'true');
  b.disabled = disabled;
  b.append(ICON(el, glyph));
  return b;
}
// 条目开关：与正则页同一种开关（按钮＋圆钮），不用 checkbox——ST 给所有 checkbox 画了对号，会叠在圆钮上。
function entrySwitch(el, { key, on, label, onToggle }) {
  const sw = el('button', `qm-regex-switch qm-world-switch${on ? ' is-on' : ''}`); sw.type = 'button';
  sw.dataset.key = key; sw.setAttribute('role', 'switch'); sw.setAttribute('aria-checked', String(on)); sw.setAttribute('aria-label', label);
  sw.append(el('span', 'qm-regex-knob'));
  sw.addEventListener('click', event => { event?.preventDefault?.(); onToggle(!on); });
  return sw;
}
// 多选时行前的勾选框（与预设目录多选同一个样子）。
function pickBox(el, on) {
  const box = el('span', `qm-regex-check${on ? ' is-on' : ''}`); box.setAttribute('aria-hidden', 'true');
  box.append(ICON(el, 'fa-check qm-regex-check-mark'));
  return box;
}

// 一本书一行：书名（点开看条目）＋ 全局／角色／聊天三个图标。挂着的那几个亮起。多选时整行是勾选。
function bookRow(el, book, state, actions, ui, rerender) {
  const mounted = book.global || book.chat || book.main || book.aux || book.persona;
  const box = el('div', `qm-world-book${book.open ? ' is-open' : ''}${mounted ? ' is-mounted' : ''}`);
  const head = el('div', 'qm-world-book-head');
  if (ui.picking) {
    const picked = ui.picked.has(book.name);
    const row = el('button', `qm-world-book-toggle qm-world-pick${picked ? ' is-picked' : ''}`); row.type = 'button'; row.dataset.key = `world-pick:${book.name}`;
    row.setAttribute('role', 'checkbox'); row.setAttribute('aria-checked', String(picked)); row.title = book.name;
    row.append(pickBox(el, picked), el('span', 'qm-world-book-name', book.name));
    row.addEventListener('click', () => { if (picked) ui.picked.delete(book.name); else ui.picked.add(book.name); ui.armed = ''; rerender(); });
    head.append(row); box.append(head);
    return box;
  }
  const toggle = el('button', 'qm-world-book-toggle'); toggle.type = 'button'; toggle.dataset.key = `world-book:${book.name}`;
  toggle.setAttribute('aria-expanded', String(book.open)); toggle.title = book.name;
  toggle.append(ICON(el, 'fa-chevron-right qm-world-caret'), el('span', 'qm-world-book-name', book.name));
  if (book.persona) toggle.append(ICON(el, 'fa-id-badge qm-world-book-mark'));
  if (book.loaded) toggle.append(el('span', 'qm-world-book-count', `${book.entries.filter(e => e.on).length}/${book.entries.length}`));
  toggle.addEventListener('click', () => actions.expand(book.name, !book.open));
  head.append(toggle);
  const marks = el('div', 'qm-world-marks');
  const g = iconButton(el, { key: `world-global:${book.name}`, glyph: 'fa-globe', label: book.global ? '取消全局' : '设为全局', on: book.global });
  g.addEventListener('click', () => actions.toggleGlobal(book.name, !book.global));
  // 角色：主书在角色卡里，这里只显示；附加书可多本。没有角色（群聊）时不能点。
  const charOn = book.main || book.aux;
  const charLabel = book.main ? '角色卡主书（在角色卡里改）' : book.aux ? '取消角色附加' : '设为角色附加';
  const c = iconButton(el, { key: `world-char:${book.name}`, glyph: 'fa-user', label: charLabel, on: charOn, disabled: !state.hasChar || book.main || !state.canAux });
  if (book.main) c.className += ' is-main';
  c.addEventListener('click', () => { if (!book.main) actions.toggleAux(book.name, !book.aux); });
  // 聊天：只能挂一本，点另一本即换过去。
  const t = iconButton(el, { key: `world-chat:${book.name}`, glyph: 'fa-comments', label: book.chat ? '取消聊天世界书' : '设为聊天世界书', on: book.chat, disabled: !state.inChat });
  t.addEventListener('click', () => actions.setChatBook(book.chat ? '' : book.name));
  marks.append(g, c, t);
  head.append(marks);
  box.append(head);

  if (book.open) {
    const list = el('div', 'qm-world-entries');
    if (!book.loaded) list.append(el('div', 'qm-world-empty', '正在读取…'));
    else if (!book.entries.length) list.append(el('div', 'qm-world-empty', '没有条目'));
    for (const e of book.loaded ? book.entries : []) {
      const row = el('div', `qm-world-entry${e.on ? ' is-on' : ''}`); row.title = e.title;
      const flip = on => { void actions.toggleEntry(book.name, e.uid, on); };
      row.append(entrySwitch(el, { key: `world-entry:${book.name}:${e.uid}`, on: e.on, label: e.title, onToggle: flip }), el('span', 'qm-world-entry-name', e.title));
      // 常驻（ST 里的蓝灯）：与 ST 一样用一个蓝点标出
      if (e.constant) { const dot = el('span', 'qm-world-const'); dot.title = '常驻'; dot.setAttribute('aria-label', '常驻'); row.append(dot); }
      row.addEventListener('click', event => { if (event?.target === row || event?.target?.classList?.contains?.('qm-world-entry-name')) flip(!e.on); });
      list.append(row);
    }
    box.append(list);
  }
  return box;
}
// 方案栏：收起时一行（当前方案、绑定此聊天、更多），展开是全部方案。搜索时只列名字对上的方案，有对上的就展开。
function schemeBar(el, { state, actions, ui, rerender, needle }) {
  if (!state.schemes.length) return null;
  const cur = state.schemes.find(s => s.id === state.current) || null;
  const shown = needle ? state.schemes.filter(s => s.name.toLowerCase().includes(needle)) : state.schemes;
  const open = needle ? shown.length > 0 : !!ui.schemesOpen;
  const box = el('div', `qm-world-scheme${open ? ' is-open' : ''}`);
  const head = el('div', 'qm-world-scheme-head');
  const toggle = el('button', 'qm-world-scheme-toggle'); toggle.type = 'button'; toggle.dataset.key = 'world-schemes';
  toggle.setAttribute('aria-expanded', String(open));
  toggle.setAttribute('aria-label', `世界书方案：${cur ? cur.name : '未用方案'}${cur && state.modified ? '（已改动）' : ''}`);
  toggle.append(ICON(el, 'fa-chevron-right qm-world-caret'));
  if (cur && state.modified) toggle.append(el('span', 'qm-world-dot'));
  toggle.append(el('span', `qm-world-scheme-name${cur ? '' : ' is-empty'}`, cur ? cur.name : '未用方案'));
  if (cur?.def) toggle.append(ICON(el, 'fa-star qm-world-chip-mark'));
  toggle.addEventListener('click', () => { ui.schemesOpen = !open; rerender(); });
  head.append(toggle);
  if (cur) {
    const link = iconButton(el, { key: 'world-bind', glyph: 'fa-link', label: cur.bound ? '取消绑定此聊天' : '绑定此聊天', on: cur.bound, disabled: !state.inChat });
    link.addEventListener('click', () => actions.bind(cur.id, !cur.bound));
    const more = iconButton(el, { key: 'world-more', glyph: 'fa-ellipsis', label: '更多', on: !!ui.moreOpen });
    more.setAttribute('aria-expanded', String(!!ui.moreOpen));
    more.addEventListener('click', () => { ui.moreOpen = !ui.moreOpen; ui.renaming = ''; rerender(); });
    head.append(link, more);
  }
  box.append(head);
  if (cur && ui.moreOpen) box.append(moreBar(el, { cur, state, actions, ui, rerender }));
  if (open) {
    const chips = el('div', 'qm-world-chips');
    chips.setAttribute('role', 'radiogroup'); chips.setAttribute('aria-label', '世界书方案');
    for (const s of shown) {
      const on = s.id === state.current;
      const chip = el('button', `qm-world-chip${on ? ' is-current' : ''}`); chip.type = 'button';
      chip.dataset.key = `world-scheme:${s.id}`; chip.setAttribute('role', 'radio'); chip.setAttribute('aria-checked', String(on)); chip.title = s.name;
      if (on && state.modified) chip.append(el('span', 'qm-world-dot'));
      chip.append(el('span', 'qm-world-chip-name', s.name));
      if (s.def) chip.append(ICON(el, 'fa-star qm-world-chip-mark'));
      if (s.bound) chip.append(ICON(el, 'fa-link qm-world-chip-mark'));
      // 点一个：套用（已一致时不动），并把列表收回去。
      chip.addEventListener('click', () => { ui.renaming = ''; ui.armed = ''; ui.schemesOpen = false; if (!on || state.modified) void actions.apply(s.id); rerender(); });
      chips.append(chip);
    }
    box.append(chips);
  }
  return box;
}

// 「更多」：更新方案、还原成方案（都只在改动过时可点）、默认、改名、删除（点两下）。
function moreBar(el, { cur, state, actions, ui, rerender }) {
  const bar = el('div', 'qm-world-bar');
  if (ui.renaming === cur.id) {
    const input = el('input', 'qm-world-name'); input.type = 'text'; input.value = cur.name; input.maxLength = 60; input.dataset.key = 'world-rename';
    input.setAttribute('aria-label', '方案名字');
    const done = commit => { if (ui.renaming !== cur.id) return; ui.renaming = ''; if (commit && input.value.trim() && input.value.trim() !== cur.name) actions.rename(cur.id, input.value); else rerender(); };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); done(true); } else if (e.key === 'Escape') { e.preventDefault(); done(false); } });
    input.addEventListener('blur', () => done(true));
    bar.append(input);
    queueMicrotask(() => { if (input.isConnected) { input.focus(); input.select(); } });
    return bar;
  }
  const save = iconButton(el, { key: 'world-overwrite', glyph: 'fa-floppy-disk', label: '更新方案（存成现在的样子）', disabled: !state.modified });
  save.addEventListener('click', () => { void actions.overwrite(cur.id); });
  const back = iconButton(el, { key: 'world-restore', glyph: 'fa-rotate-left', label: '还原成方案', disabled: !state.modified });
  back.addEventListener('click', () => { void actions.apply(cur.id); });
  const star = iconButton(el, { key: 'world-default', glyph: 'fa-star', label: cur.def ? '取消默认方案' : '设为默认方案', on: cur.def });
  star.addEventListener('click', () => actions.setDefault(cur.id, !cur.def));
  const pen = iconButton(el, { key: 'world-rename-start', glyph: 'fa-pen', label: '改名' });
  pen.addEventListener('click', () => { ui.renaming = cur.id; rerender(); });
  const armed = ui.armed === cur.id;
  const del = iconButton(el, { key: 'world-delete', glyph: armed ? 'fa-check' : 'fa-trash-can', label: armed ? '再点一次删除' : '删除方案', danger: true });
  del.addEventListener('click', () => {
    if (!armed) { ui.armed = cur.id; clearTimeout(ui.armTimer); ui.armTimer = setTimeout(() => { ui.armed = ''; rerender(); }, CONFIRM_MS); rerender(); return; }
    ui.armed = ''; clearTimeout(ui.armTimer); ui.moreOpen = false; actions.remove(cur.id);
  });
  bar.append(save, back, star, pen, del);
  return bar;
}

// 多选删除的底栏：已选几本、删除（点两下）、取消。
function pickBar(el, { ui, actions, rerender }) {
  const bar = el('div', 'qm-regex-selbar qm-world-pickbar');
  bar.append(el('span', 'qm-regex-selbar-count', `已选 ${ui.picked.size} 本`));
  const armed = ui.armed === '@books';
  const remove = el('button', 'qm-regex-selact is-icon is-danger'); remove.type = 'button'; remove.dataset.key = 'world-pick-delete';
  remove.disabled = !ui.picked.size; if (armed) remove.setAttribute('data-armed', 'true');
  const label = armed ? '再点一次删除' : '删除所选世界书';
  remove.setAttribute('aria-label', label); remove.title = label;
  remove.append(ICON(el, armed ? 'fa-check' : 'fa-trash-can'));
  remove.addEventListener('click', () => {
    if (!ui.picked.size) return;
    if (!armed) { ui.armed = '@books'; clearTimeout(ui.armTimer); ui.armTimer = setTimeout(() => { ui.armed = ''; rerender(); }, CONFIRM_MS); rerender(); return; }
    const names = [...ui.picked]; ui.armed = ''; clearTimeout(ui.armTimer); ui.picking = false; ui.picked.clear();
    void actions.removeBooks(names); rerender();
  });
  const cancel = el('button', 'qm-regex-selact is-icon is-quiet'); cancel.type = 'button'; cancel.dataset.key = 'world-pick-cancel';
  cancel.setAttribute('aria-label', '取消'); cancel.title = '取消'; cancel.append(ICON(el, 'fa-xmark'));
  cancel.addEventListener('click', () => { ui.picking = false; ui.picked.clear(); ui.armed = ''; rerender(); });
  bar.append(remove, cancel);
  return bar;
}

export function renderWorldDirectory({ el, state, actions, ui, rerender }) {
  const wrap = el('div', 'qm-world-dir');
  if (!state?.ready) { wrap.append(el('div', 'qm-world-empty', state?.available === false ? '读不到世界书' : '正在读取…')); return wrap; }
  ui.picked ??= new Set(); ui.groupOpen ??= new Map();
  if (ui.grouped === undefined) ui.grouped = readGrouped();
  for (const name of [...ui.picked]) if (!state.books.some(b => b.name === name)) ui.picked.delete(name);
  const needle = String(ui.filter || '').trim().toLowerCase();

  /* 搜索（与下方「搜索正则」同一个样子）＋末尾：按系列分组、多选删除、「＋」存为方案 */
  const row = el('div', 'qm-world-searchrow');
  const box = el('div', 'qm-regex-search');
  const q = el('input', 'qm-regex-search-input'); q.type = 'search'; q.value = ui.filter || ''; q.dataset.key = 'world-books-q';
  q.placeholder = '搜索方案、角色或世界书'; q.setAttribute('aria-label', '搜索方案、角色或世界书');
  let composing = false;
  const query = value => { ui.filter = value; rerender(); };
  q.addEventListener('compositionstart', () => { composing = true; });
  q.addEventListener('compositionend', () => { composing = false; query(q.value); });
  q.addEventListener('input', () => { if (!composing) query(q.value); });
  q.addEventListener('keydown', e => { if (e?.key === 'Escape' && q.value) { e.preventDefault?.(); query(''); } });
  box.append(ICON(el, 'fa-magnifying-glass'), q);
  const group = iconButton(el, { key: 'world-group', glyph: 'fa-layer-group', label: ui.grouped ? '不按系列分组' : '按系列分组', on: ui.grouped });
  group.addEventListener('click', () => { ui.grouped = !ui.grouped; writeGrouped(ui.grouped); rerender(); });
  const manage = iconButton(el, { key: 'world-manage', glyph: 'fa-list-check', label: ui.picking ? '退出多选' : '多选删除', on: !!ui.picking, disabled: !state.canDelete });
  manage.addEventListener('click', () => { ui.picking = !ui.picking; ui.picked.clear(); ui.armed = ''; rerender(); });
  const add = iconButton(el, { key: 'world-saveas', glyph: 'fa-plus', label: '存为方案', on: !!ui.form });
  add.setAttribute('aria-expanded', String(!!ui.form));
  add.addEventListener('click', () => { ui.form = ui.form ? null : { name: '', bind: state.inChat, def: false }; rerender(); });
  row.append(box, group, manage, add);
  wrap.append(row);

  /* 存为方案的表单（点「＋」打开，再点收起） */
  if (ui.form) {
    const f = ui.form, form = el('div', 'qm-world-form');
    const name = el('input', 'qm-world-name'); name.type = 'text'; name.maxLength = 60; name.value = f.name; name.dataset.key = 'world-form-name';
    name.setAttribute('aria-label', '方案名字'); name.placeholder = '方案名字';
    name.addEventListener('input', () => { f.name = name.value; });
    const bind = iconButton(el, { key: 'world-form-bind', glyph: 'fa-link', label: '绑定此聊天', on: f.bind, disabled: !state.inChat });
    bind.addEventListener('click', () => { f.bind = !f.bind; rerender(); });
    const star = iconButton(el, { key: 'world-form-default', glyph: 'fa-star', label: '设为默认方案', on: f.def });
    star.addEventListener('click', () => { f.def = !f.def; rerender(); });
    const ok = iconButton(el, { key: 'world-form-save', glyph: 'fa-check', label: '保存' });
    ok.addEventListener('click', () => { const value = ui.form; ui.form = null; void actions.save({ name: value.name, bind: value.bind, def: value.def }); });
    const cancel = iconButton(el, { key: 'world-form-cancel', glyph: 'fa-xmark', label: '取消' });
    cancel.addEventListener('click', () => { ui.form = null; rerender(); });
    name.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ok.click(); } else if (e.key === 'Escape') { e.preventDefault(); cancel.click(); } });
    form.append(name, bind, star, ok, cancel);
    wrap.append(form);
    if (!f.focused) { f.focused = true; queueMicrotask(() => { if (name.isConnected) name.focus(); }); }
  }

  const schemes = schemeBar(el, { state, actions, ui, rerender, needle });
  if (schemes) wrap.append(schemes);

  /* 全部世界书：书名或用着它的角色名对上搜索；分组时当前角色的书仍在最前，其余按系列收进可折叠的组 */
  const list = el('div', 'qm-world-books');
  list.setAttribute('aria-label', '世界书');
  const hit = b => b.name.toLowerCase().includes(needle) || (b.chars || []).some(n => n.toLowerCase().includes(needle));
  const shown = needle ? state.books.filter(hit) : state.books;
  if (!state.books.length) list.append(el('div', 'qm-world-empty', '还没有世界书'));
  else if (!shown.length) list.append(el('div', 'qm-world-empty', '没有对上的世界书'));
  const row1 = book => bookRow(el, book, state, actions, ui, rerender);
  if (!ui.grouped || needle) for (const book of shown) list.append(row1(book));
  else {
    const mine = shown.filter(b => b.main || b.aux), rest = shown.filter(b => !(b.main || b.aux)), byName = new Map(rest.map(b => [b.name, b]));
    for (const book of mine) list.append(row1(book));
    for (const item of groupPresetNames(rest.map(b => b.name))) {
      if (!item.grouped) { list.append(row1(byName.get(item.name))); continue; }
      const members = item.items.map(entry => byName.get(entry.name)).filter(Boolean);
      const holds = members.some(b => b.global || b.chat || b.persona);
      const open = ui.groupOpen.has(item.base) ? ui.groupOpen.get(item.base) : holds;
      const g = el('div', `qm-world-series${open ? ' is-open' : ''}`);
      const head = el('button', 'qm-world-series-head'); head.type = 'button'; head.dataset.key = `world-series:${item.base}`;
      head.setAttribute('aria-expanded', String(open));
      head.append(ICON(el, 'fa-chevron-right qm-world-caret'), el('span', 'qm-world-book-name', item.base), el('span', 'qm-world-book-count', `${members.length} 本`));
      head.addEventListener('click', () => { ui.groupOpen.set(item.base, !open); rerender(); });
      g.append(head);
      if (open) { const body = el('div', 'qm-world-series-body'); for (const book of members) body.append(row1(book)); g.append(body); }
      list.append(g);
    }
  }
  wrap.append(list);
  if (ui.picking) wrap.append(pickBar(el, { ui, actions, rerender }));
  return wrap;
}
