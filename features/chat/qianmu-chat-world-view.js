// 快切里的世界书目录（预设栏切到「世界书」展开后）：
// 顶上一行搜索（方案名、角色名、书名都能搜）＋末尾「＋」存为方案；
// 下面一条可折叠的方案栏：收起时显示当前方案（改动过时名字前一个小点）、绑定了此聊天的用户头像、「更多」；
// 展开是全部方案（点即套用）；点头像出用户名单（点谁就绑定／解绑谁），「更多」向下展开更新、还原、默认、改名、删除。
// 再下面列出全部世界书（当前角色的书排最前），每行书名后三个图标：全局（可多本）、角色（附加书可多本；卡里的主书只显示不改）、聊天（只一本）。
// 点书名展开各条开关。ui 是视图自己的界面状态（重绘后保持）：{ form, renaming, armed, filter, schemesOpen, userMenu, moreOpen }。

const ICON = (el, glyph) => { const i = el('i', `fa-solid ${glyph}`); i.setAttribute('aria-hidden', 'true'); return i; };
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
// 条目开关：与正则页同一种开关（按钮＋圆钮），不用 checkbox——ST 给所有 checkbox 画了对号，会叠在圆钮上。
function entrySwitch(el, { key, on, label, onToggle }) {
  const sw = el('button', `qm-regex-switch qm-world-switch${on ? ' is-on' : ''}`); sw.type = 'button';
  sw.dataset.key = key; sw.setAttribute('role', 'switch'); sw.setAttribute('aria-checked', String(on)); sw.setAttribute('aria-label', label);
  sw.append(el('span', 'qm-regex-knob'));
  sw.addEventListener('click', event => { event?.preventDefault?.(); onToggle(!on); });
  return sw;
}
// 用户头像；user 为 null＝「任何用户」。
function avatar(el, user) {
  const a = el('span', `qm-world-avatar${user ? '' : ' is-any'}`); a.setAttribute('aria-hidden', 'true');
  if (user?.avatar) { const img = el('img'); img.src = user.avatar; img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; a.append(img); }
  else a.append(ICON(el, user ? 'fa-user' : 'fa-users'));
  return a;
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

// 方案栏：收起时一行（当前方案、绑定用户头像、更多），展开是全部方案。搜索时只列名字对上的方案，有对上的就展开。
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
    const named = id => (id ? state.users.find(u => u.id === id) || { id, name: id } : null);
    const who = el('button', `qm-world-avatars${cur.bound.length ? '' : ' is-none'}${ui.userMenu ? ' is-on' : ''}`); who.type = 'button'; who.dataset.key = 'world-users';
    who.setAttribute('aria-expanded', String(!!ui.userMenu));
    const whoLabel = cur.bound.length ? `绑定此聊天：${cur.bound.map(id => named(id)?.name || '任何用户').join('、')}` : '绑定此聊天';
    who.setAttribute('aria-label', whoLabel); who.title = whoLabel;
    who.disabled = !state.inChat;
    if (cur.bound.length) for (const id of cur.bound) who.append(avatar(el, named(id)));
    else who.append(ICON(el, 'fa-link'));
    who.addEventListener('click', () => { ui.userMenu = !ui.userMenu; ui.moreOpen = false; rerender(); });
    const more = iconButton(el, { key: 'world-more', glyph: 'fa-ellipsis', label: '更多', on: !!ui.moreOpen });
    more.setAttribute('aria-expanded', String(!!ui.moreOpen));
    more.addEventListener('click', () => { ui.moreOpen = !ui.moreOpen; ui.userMenu = false; ui.renaming = ''; rerender(); });
    head.append(who, more);
  }
  box.append(head);

  if (cur && ui.userMenu && state.inChat) {
    // 用户名单：点谁就让这套方案在此聊天里绑定／解绑谁（「任何用户」＝不限人设）。每个用户只绑一套。
    const menu = el('div', 'qm-world-usermenu');
    for (const u of [null, ...state.users]) {
      const id = u ? u.id : '', bound = cur.bound.includes(id);
      const row = el('button', `qm-world-userrow${bound ? ' is-on' : ''}`); row.type = 'button'; row.dataset.key = `world-bind:${id}`;
      row.setAttribute('aria-pressed', String(bound));
      row.append(avatar(el, u), el('span', 'qm-world-username', u ? u.name || u.id : '任何用户'));
      if (bound) row.append(ICON(el, 'fa-check qm-world-usercheck'));
      row.addEventListener('click', () => actions.bind(cur.id, !bound, id));
      menu.append(row);
    }
    box.append(menu);
  }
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
      if (s.bound.length) chip.append(ICON(el, 'fa-link qm-world-chip-mark'));
      chip.addEventListener('click', () => { ui.renaming = ''; ui.armed = ''; if (!on || state.modified) void actions.apply(s.id); });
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

export function renderWorldDirectory({ el, state, actions, ui, rerender }) {
  const wrap = el('div', 'qm-world-dir');
  if (!state?.ready) { wrap.append(el('div', 'qm-world-empty', state?.available === false ? '读不到世界书' : '正在读取…')); return wrap; }
  const needle = String(ui.filter || '').trim().toLowerCase();

  /* 搜索（与下方「搜索正则」同一个样子）＋末尾「＋」存为方案 */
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
  const add = iconButton(el, { key: 'world-saveas', glyph: 'fa-plus', label: '存为方案', on: !!ui.form });
  add.setAttribute('aria-expanded', String(!!ui.form));
  add.addEventListener('click', () => { ui.form = ui.form ? null : { name: '', bind: state.inChat, user: '', def: false }; rerender(); });
  row.append(box, add);
  wrap.append(row);

  /* 存为方案的表单（点「＋」打开，再点收起） */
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
  }

  const schemes = schemeBar(el, { state, actions, ui, rerender, needle });
  if (schemes) wrap.append(schemes);

  /* 全部世界书：书名或用着它的角色名对上搜索 */
  const list = el('div', 'qm-world-books');
  list.setAttribute('aria-label', '世界书');
  const hit = b => b.name.toLowerCase().includes(needle) || (b.chars || []).some(n => n.toLowerCase().includes(needle));
  const shown = needle ? state.books.filter(hit) : state.books;
  if (!state.books.length) list.append(el('div', 'qm-world-empty', '还没有世界书'));
  else if (!shown.length) list.append(el('div', 'qm-world-empty', '没有对上的世界书'));
  for (const book of shown) list.append(bookRow(el, book, state, actions));
  wrap.append(list);
  return wrap;
}
