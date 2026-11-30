// 快切里的世界书目录（预设目录那一行的右半展开后）：顶上一排方案（点即套用）与当前方案的几个图标，
// 下面按全局／角色／聊天／人设列书（点书名展开各条开关，条目多时可搜），底部贴底「存为方案」。
// ui 是视图自己的界面状态（重绘后保持）：{ form, renaming, armed, pickUser }。

const ICON = (el, glyph) => { const i = el('i', `fa-solid ${glyph}`); i.setAttribute('aria-hidden', 'true'); return i; };
const SEARCH_AT = 12;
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

export function renderWorldDirectory({ el, state, actions, ui, rerender }) {
  const wrap = el('div', 'qm-world-dir');
  if (!state?.ready) { wrap.append(el('div', 'qm-world-empty', state?.available === false ? '读不到世界书' : '正在读取…')); return wrap; }
  const cur = state.schemes.find(s => s.id === state.current) || null;

  /* 方案一排 */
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
  if (state.schemes.length) wrap.append(chips);

  /* 当前方案的几个图标 */
  if (cur) {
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

  /* 各组书 */
  const used = new Set([...state.global.map(b => b.name), state.chatBook?.name, state.char?.main?.name, ...(state.char?.aux || []).map(b => b.name), state.persona?.name].filter(Boolean));
  const addSelect = (key, onPick) => {
    const free = state.names.filter(n => !used.has(n));
    if (!free.length) return null;
    const sel = el('select', 'qm-world-add'); sel.dataset.key = key; sel.setAttribute('aria-label', '添加世界书');
    const first = el('option', '', '＋'); first.value = ''; sel.append(first);
    for (const n of free) { const o = el('option', '', n); o.value = n; sel.append(o); }
    sel.addEventListener('change', () => { if (sel.value) onPick(sel.value); });
    return sel;
  };
  const bookRow = (book, { remove = null } = {}) => {
    const box = el('div', `qm-world-book${book.open ? ' is-open' : ''}`);
    const head = el('div', 'qm-world-book-head');
    const toggle = el('button', 'qm-world-book-toggle'); toggle.type = 'button'; toggle.dataset.key = `world-book:${book.name}`;
    toggle.setAttribute('aria-expanded', String(book.open)); toggle.title = book.name;
    toggle.append(ICON(el, 'fa-chevron-right qm-world-caret'), el('span', 'qm-world-book-name', book.name));
    if (book.loaded) toggle.append(el('span', 'qm-world-book-count', `${book.entries.filter(e => e.on).length}/${book.entries.length}`));
    toggle.addEventListener('click', () => actions.expand(book.name, !book.open));
    head.append(toggle);
    if (remove) { const x = iconButton(el, { key: `world-unmount:${book.name}`, glyph: 'fa-xmark', label: '取下这本' }); x.addEventListener('click', remove); head.append(x); }
    box.append(head);
    if (book.open) {
      const list = el('div', 'qm-world-entries');
      if (!book.loaded) list.append(el('div', 'qm-world-empty', '正在读取…'));
      else {
        if (book.entries.length > SEARCH_AT) {
          const q = el('input', 'qm-world-search'); q.type = 'search'; q.value = book.query; q.dataset.key = `world-q:${book.name}`; q.setAttribute('aria-label', '搜索条目');
          let composing = false;
          q.addEventListener('compositionstart', () => { composing = true; });
          q.addEventListener('compositionend', () => { composing = false; actions.setQuery(book.name, q.value); });
          q.addEventListener('input', () => { if (!composing) actions.setQuery(book.name, q.value); });
          list.append(q);
        }
        const needle = book.query.trim().toLowerCase();
        for (const e of book.entries) {
          if (needle && !e.title.toLowerCase().includes(needle)) continue;
          const row = el('label', `qm-world-entry${e.on ? ' is-on' : ''}`); row.title = e.title;
          const sw = el('input', 'qm-world-switch'); sw.type = 'checkbox'; sw.checked = e.on; sw.dataset.key = `world-entry:${book.name}:${e.uid}`;
          sw.addEventListener('change', () => { void actions.toggleEntry(book.name, e.uid, sw.checked); });
          row.append(sw, el('span', 'qm-world-entry-name', e.title));
          if (e.constant) row.append(el('span', 'qm-world-const'));
          list.append(row);
        }
      }
      box.append(list);
    }
    return box;
  };
  const group = (title, rows, add) => {
    if (!rows.length && !add) return;
    const g = el('div', 'qm-world-group');
    const head = el('div', 'qm-world-group-head'); head.append(el('span', 'qm-world-group-title', title));
    if (add) head.append(add);
    g.append(head, ...rows);
    wrap.append(g);
  };
  group('全局', state.global.map(b => bookRow(b, { remove: () => actions.toggleGlobal(b.name, false) })), addSelect('world-add-global', n => actions.toggleGlobal(n, true)));
  if (state.char) {
    const rows = [];
    if (state.char.main) rows.push(bookRow(state.char.main));
    for (const b of state.char.aux) rows.push(bookRow(b, state.char.canAux ? { remove: () => actions.toggleAux(b.name, false) } : {}));
    group('角色', rows, state.char.canAux ? addSelect('world-add-aux', n => actions.toggleAux(n, true)) : null);
  }
  if (state.inChat) group('聊天', state.chatBook ? [bookRow(state.chatBook, { remove: () => actions.setChatBook('') })] : [], state.chatBook ? null : addSelect('world-add-chat', n => actions.setChatBook(n)));
  if (state.persona) group('人设', [bookRow(state.persona)], null);

  /* 存为方案（贴底） */
  const foot = el('div', 'qm-world-foot');
  if (ui.form) {
    const f = ui.form;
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
    ok.addEventListener('click', () => { const form = ui.form; ui.form = null; void actions.save(form); });
    const cancel = iconButton(el, { key: 'world-form-cancel', glyph: 'fa-xmark', label: '取消' });
    cancel.addEventListener('click', () => { ui.form = null; rerender(); });
    name.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ok.click(); } else if (e.key === 'Escape') { e.preventDefault(); cancel.click(); } });
    foot.append(name, bind, users, star, ok, cancel);
  } else {
    const add = el('button', 'qm-world-saveas'); add.type = 'button'; add.dataset.key = 'world-saveas';
    add.append(ICON(el, 'fa-plus'), el('span', '', '存为方案'));
    add.addEventListener('click', () => { ui.form = { name: '', bind: state.inChat, user: '', def: false }; rerender(); });
    foot.append(add);
  }
  wrap.append(foot);
  return wrap;
}
