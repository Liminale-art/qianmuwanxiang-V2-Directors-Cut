// 快切里的世界书目录（预设栏切到「世界书」展开后）：顶上一排方案（点即套用），最右「存为方案」；当前方案的几个图标；
// 下面像预设列表那样列出全部世界书，每行书名后三个图标：全局（可多本）、角色（附加书可多本；卡里的主书只显示不改）、聊天（只一本）。
// 点书名展开各条开关，条目多时可搜。ui 是视图自己的界面状态（重绘后保持）：{ form, renaming, armed, pickUser, filter }。

const ICON = (el, glyph) => { const i = el('i', `fa-solid ${glyph}`); i.setAttribute('aria-hidden', 'true'); return i; };
const SEARCH_AT = 12;
const BOOK_SEARCH_AT = 8;
const CONFIRM_MS = 4000;

function iconButton(el, { key, glyph, label, on = false, danger = false, disabled = false }) {
  const b = el('button', `qm-world-icon${on ? ' is-on' : ''}${danger ? ' is-danger' : ''}`); b.type = 'button';
  b.dataset.key = key; b.title = label; b.setAttribute('aria-label', label);
  if (on) b.setAttribute('aria-pressed', 'true');
  b.disabled = disabled;
  b.append(ICON(el, glyph));
  return b;
}
function userSelect(el, users, value, key) {
  const sel = el('select', 'qm-world-user'); sel.dataset.key = key; sel.setAttribute('aria-label', '用户');
  const add = (v, label) => { const o = el('option', '', label); o.value = v; if (v === value) o.selected = true; sel.append(o); };
  add('', '任何用户');
  for (const u of users) add(u.id, u.name || u.id);
  return sel;
}
// 输入法组字时不过滤，组完再算。
function searchField(el, { key, value, label, onQuery }) {
  const q = el('input', 'qm-world-search'); q.type = 'search'; q.value = value; q.dataset.key = key; q.setAttribute('aria-label', label);
  let composing = false;
  q.addEventListener('compositionstart', () => { composing = true; });
  q.addEventListener('compositionend', () => { composing = false; onQuery(q.value); });
  q.addEventListener('input', () => { if (!composing) onQuery(q.value); });
  return q;
}
// 条目开关：与正则页同一种开关（按钮＋圆钮），不用 checkbox——ST 给所有 checkbox 画了对号，会叠在圆钮上。
function entrySwitch(el, { key, on, label, onToggle }) {
  const sw = el('button', `qm-regex-switch qm-world-switch${on ? ' is-on' : ''}`); sw.type = 'button';
  sw.dataset.key = key; sw.setAttribute('role', 'switch'); sw.setAttribute('aria-checked', String(on)); sw.setAttribute('aria-label', label);
  sw.append(el('span', 'qm-regex-knob'));
  sw.addEventListener('click', event => { event?.preventDefault?.(); onToggle(!on); });
  return sw;
}

// 一本书一行：书名（点开看条目）＋ 全局／角色／聊天三个图标。挂着的那几个亮起。
function bookRow(el, book, state, actions) {
  const mounted = book.global || book.chat || book.main || book.aux || book.persona;
  const box = el('div', `qm-world-book${book.open ? ' is-open' : ''}${mounted ? ' is-mounted' : ''}`);
  const head = el('div', 'qm-world-book-head');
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
    else {
      if (book.entries.length > SEARCH_AT) list.append(searchField(el, { key: `world-q:${book.name}`, value: book.query, label: '搜索条目', onQuery: v => actions.setQuery(book.name, v) }));
      const needle = book.query.trim().toLowerCase();
      if (!book.entries.length) list.append(el('div', 'qm-world-empty', '没有条目'));
      for (const e of book.entries) {
        if (needle && !e.title.toLowerCase().includes(needle)) continue;
        const row = el('div', `qm-world-entry${e.on ? ' is-on' : ''}`); row.title = e.title;
        const flip = on => { void actions.toggleEntry(book.name, e.uid, on); };
        row.append(entrySwitch(el, { key: `world-entry:${book.name}:${e.uid}`, on: e.on, label: e.title, onToggle: flip }), el('span', 'qm-world-entry-name', e.title));
        if (e.constant) row.append(el('span', 'qm-world-const'));
        row.addEventListener('click', event => { if (event?.target === row || event?.target?.classList?.contains?.('qm-world-entry-name')) flip(!e.on); });
        list.append(row);
      }
    }
    box.append(list);
  }
  return box;
}

export function renderWorldDirectory({ el, state, actions, ui, rerender }) {
  const wrap = el('div', 'qm-world-dir');
  if (!state?.ready) { wrap.append(el('div', 'qm-world-empty', state?.available === false ? '读不到世界书' : '正在读取…')); return wrap; }
  const cur = state.schemes.find(s => s.id === state.current) || null;

  /* 方案一排，最右「存为方案」 */
  const top = el('div', 'qm-world-top');
  const chips = el('div', 'qm-world-chips');
  chips.setAttribute('role', 'radiogroup'); chips.setAttribute('aria-label', '世界书方案');
  for (const s of state.schemes) {
    const on = s.id === state.current;
    const chip = el('button', `qm-world-chip${on ? ' is-current' : ''}`); chip.type = 'button';
    chip.dataset.key = `world-scheme:${s.id}`; chip.setAttribute('role', 'radio'); chip.setAttribute('aria-checked', String(on)); chip.title = s.name;
    chip.append(el('span', 'qm-world-chip-name', s.name));
    if (s.def) chip.append(ICON(el, 'fa-star qm-world-chip-mark'));
    if (s.bound.length) chip.append(ICON(el, 'fa-link qm-world-chip-mark'));
    if (on && state.modified) chip.append(el('span', 'qm-world-dot'));
    chip.addEventListener('click', () => { ui.renaming = ''; ui.armed = ''; if (!on || state.modified) void actions.apply(s.id); });
    chips.append(chip);
  }
  const saveAs = el('button', `qm-world-saveas${ui.form ? ' is-on' : ''}`); saveAs.type = 'button'; saveAs.dataset.key = 'world-saveas';
  saveAs.setAttribute('aria-expanded', String(!!ui.form));
  saveAs.append(ICON(el, 'fa-plus'), el('span', '', '存为方案'));
  saveAs.addEventListener('click', () => { ui.form = ui.form ? null : { name: '', bind: state.inChat, user: '', def: false }; rerender(); });
  top.append(chips, saveAs);
  wrap.append(top);
  /* 存为方案的表单（点右上「存为方案」打开，再点收起） */
  if (ui.form) {
    const f = ui.form, form = el('div', 'qm-world-form');
    const name = el('input', 'qm-world-name'); name.type = 'text'; name.maxLength = 60; name.value = f.name; name.dataset.key = 'world-form-name';
    name.setAttribute('aria-label', '方案名字'); name.placeholder = '方案名字';
    name.addEventListener('input', () => { f.name = name.value; });
    const bind = iconButton(el, { key: 'world-form-bind', glyph: 'fa-link', label: '绑定此聊天', on: f.bind, disabled: !state.inChat });
    bind.addEventListener('click', () => { f.bind = !f.bind; rerender(); });
    const users = userSelect(el, state.users, f.user, 'world-form-user');
    users.disabled = !f.bind;
    users.addEventListener('change', () => { f.user = users.value; });
    const star = iconButton(el, { key: 'world-form-default', glyph: 'fa-star', label: '设为默认方案', on: f.def });
    star.addEventListener('click', () => { f.def = !f.def; rerender(); });
    const ok = iconButton(el, { key: 'world-form-save', glyph: 'fa-check', label: '保存' });
    ok.addEventListener('click', () => { const value = ui.form; ui.form = null; void actions.save(value); });
    const cancel = iconButton(el, { key: 'world-form-cancel', glyph: 'fa-xmark', label: '取消' });
    cancel.addEventListener('click', () => { ui.form = null; rerender(); });
    name.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ok.click(); } else if (e.key === 'Escape') { e.preventDefault(); cancel.click(); } });
    form.append(name, bind, users, star, ok, cancel);
    wrap.append(form);
    if (!f.focused) { f.focused = true; queueMicrotask(() => { if (name.isConnected) name.focus(); }); }
  } else if (cur) {
    /* 当前方案的几个图标 */
    const bar = el('div', 'qm-world-bar');
    if (ui.renaming === cur.id) {
      const input = el('input', 'qm-world-name'); input.type = 'text'; input.value = cur.name; input.maxLength = 60; input.dataset.key = 'world-rename';
      input.setAttribute('aria-label', '方案名字');
      const done = commit => { if (ui.renaming !== cur.id) return; ui.renaming = ''; if (commit && input.value.trim() && input.value.trim() !== cur.name) actions.rename(cur.id, input.value); else rerender(); };
      input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); done(true); } else if (e.key === 'Escape') { e.preventDefault(); done(false); } });
      input.addEventListener('blur', () => done(true));
      bar.append(input);
      queueMicrotask(() => { if (input.isConnected) { input.focus(); input.select(); } });
    } else {
      const pickUser = ui.pickUser.has(cur.id) ? ui.pickUser.get(cur.id) : (cur.bound.length === 1 ? cur.bound[0] : '');
      const bound = cur.bound.includes(pickUser);
      const save = iconButton(el, { key: 'world-overwrite', glyph: 'fa-floppy-disk', label: '用此刻的世界书覆盖这套方案', disabled: !state.modified });
      save.addEventListener('click', () => { void actions.overwrite(cur.id); });
      const link = iconButton(el, { key: 'world-bind', glyph: 'fa-link', label: bound ? '取消绑定此聊天' : '绑定此聊天', on: bound, disabled: !state.inChat });
      link.addEventListener('click', () => actions.bind(cur.id, !bound, pickUser));
      const users = userSelect(el, state.users, pickUser, 'world-bind-user');
      users.disabled = !state.inChat;
      users.addEventListener('change', () => { ui.pickUser.set(cur.id, users.value); rerender(); });
      const star = iconButton(el, { key: 'world-default', glyph: 'fa-star', label: cur.def ? '取消默认方案' : '设为默认方案', on: cur.def });
      star.addEventListener('click', () => actions.setDefault(cur.id, !cur.def));
      const pen = iconButton(el, { key: 'world-rename-start', glyph: 'fa-pen', label: '改名' });
      pen.addEventListener('click', () => { ui.renaming = cur.id; rerender(); });
      const armed = ui.armed === cur.id;
      const del = iconButton(el, { key: 'world-delete', glyph: armed ? 'fa-check' : 'fa-trash-can', label: armed ? '再点一次删除' : '删除方案', danger: true });
      del.addEventListener('click', () => {
        if (!armed) { ui.armed = cur.id; clearTimeout(ui.armTimer); ui.armTimer = setTimeout(() => { ui.armed = ''; rerender(); }, CONFIRM_MS); rerender(); return; }
        ui.armed = ''; clearTimeout(ui.armTimer); actions.remove(cur.id);
      });
      bar.append(save, link, users, star, pen, del);
    }
    wrap.append(bar);
  }

  /* 全部世界书 */
  const list = el('div', 'qm-world-books');
  list.setAttribute('aria-label', '世界书');
  if (state.books.length > BOOK_SEARCH_AT) {
    list.append(searchField(el, { key: 'world-books-q', value: ui.filter || '', label: '搜索世界书', onQuery: v => { ui.filter = v; rerender(); } }));
  }
  const needle = String(ui.filter || '').trim().toLowerCase();
  const shown = needle ? state.books.filter(b => b.name.toLowerCase().includes(needle)) : state.books;
  if (!state.books.length) list.append(el('div', 'qm-world-empty', '还没有世界书'));
  else if (!shown.length) list.append(el('div', 'qm-world-empty', '没有对上的世界书'));
  for (const book of shown) list.append(bookRow(el, book, state, actions));
  wrap.append(list);
  return wrap;
}
