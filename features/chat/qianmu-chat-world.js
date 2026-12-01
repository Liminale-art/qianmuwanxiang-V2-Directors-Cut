// 聊天工具包快切：世界书方案。一套方案＝挂了哪些世界书（全局、聊天、角色附加）＋这些书（含角色主书、人设书）里各条的开关。
// 方案存千幕设置（随账户），条目开关按 uid 区间压缩；绑定存本聊天的 chat_metadata：[{ id, user }]，user 空＝任何用户。
// 进聊天（或在聊天里换人设）时按绑定套用：先找限定了当前用户的，再找不限用户的，都没有用默认方案；离开不还原。
// 套用只写有差别的：全局选择、聊天书、角色附加书、各书里开关不同的条目（改条目＝改书文件本身，ST 的世界书就是这样存的）。
// 角色卡上的主书不改：方案记下时的主书与现在不同只提示一次。
//
// host（loadHost() 解析出的宿主接口，index.js 从 ST 的 world-info.js 与 personas.js 取）：
//   names()            全部世界书名
//   globalNames()      全局选中的书
//   setGlobal(names)   改全局选中（走 ST 自己的选择框 change）
//   chatBook()/setChatBook(name|'')
//   charLore()         { file, main, aux, canAux }（群聊、无角色时 file 为空）
//   setAux(file, names)
//   personaBook()      当前人设绑定的书（只读）
//   load(name)         书的数据（ST 缓存里的那份，不要直接改）
//   save(name, data)   立即写书文件，并刷新开着的世界书编辑器
//   user()             当前用户人设 id；users() → [{ id, name, avatar }]
//   charBooks()        [{ name, books }]：每个角色卡里的主书与附加书（按角色名搜书用）

export const WORLD_SCHEME_LIMIT = 40;
const text = value => (typeof value === 'string' ? value.trim() : '');
const uniq = list => [...new Set((Array.isArray(list) ? list : []).map(text).filter(Boolean))];
const record = value => !!value && typeof value === 'object' && !Array.isArray(value);

/* ── uid 区间编码：「0-12,15,20-30」 ── */

export function encodeUids(uids) {
  const list = [...new Set((uids || []).map(Number).filter(n => Number.isInteger(n) && n >= 0))].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < list.length; i++) {
    let j = i;
    while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
    out.push(j > i ? `${list[i]}-${list[j]}` : String(list[i]));
    i = j;
  }
  return out.join(',');
}
export function decodeUids(value, cap = 100000) {
  const out = [];
  for (const part of String(value || '').split(',')) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(part);
    if (!m) continue;
    const a = Number(m[1]), b = m[2] === undefined ? a : Number(m[2]);
    for (let n = Math.min(a, b); n <= Math.max(a, b) && out.length < cap; n++) out.push(n);
  }
  return out;
}

/* ── 方案的规范形 ── */

function normalizeScheme(raw) {
  if (!record(raw) || !text(raw.id) || !text(raw.name)) return null;
  const entries = {};
  if (record(raw.entries)) {
    for (const [book, v] of Object.entries(raw.entries)) {
      if (!text(book) || !record(v)) continue;
      const on = typeof v.on === 'string' ? v.on : '', off = typeof v.off === 'string' ? v.off : '';
      if (on || off) entries[book] = { ...(on ? { on } : {}), ...(off ? { off } : {}) };
    }
  }
  return {
    id: text(raw.id), name: text(raw.name).slice(0, 60), global: uniq(raw.global), chat: text(raw.chat),
    char: text(raw.char), main: text(raw.main), aux: uniq(raw.aux), entries,
  };
}
export function normalizeWorldSchemes(raw) {
  const list = (Array.isArray(raw?.list) ? raw.list : []).map(normalizeScheme).filter(Boolean);
  const seen = new Set(), out = [];
  for (const s of list) { if (seen.has(s.id) || out.length >= WORLD_SCHEME_LIMIT) continue; seen.add(s.id); out.push(s); }
  const def = text(raw?.def);
  return { list: out, def: out.some(s => s.id === def) ? def : '' };
}
export function normalizeWorldBinding(raw) {
  const out = [], seen = new Set();
  for (const b of Array.isArray(raw) ? raw : []) {
    const id = text(b?.id), user = text(b?.user);
    if (!id || seen.has(user)) continue;   // 每个用户（含「任何用户」）最多一条
    seen.add(user); out.push(user ? { id, user } : { id });
  }
  return out;
}
/** 名字不重：重了在后面加数字（「名字 2」起）。 */
export function freeSchemeName(name, list, exceptId = '') {
  const base = text(name) || '世界书方案';
  const taken = new Set(list.filter(s => s.id !== exceptId).map(s => s.name));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
}

/** 这个聊天此刻该用哪套：限定当前用户的 → 不限用户的 → 默认方案。 */
export function pickWorldScheme({ binding = [], schemes, user = '' }) {
  const has = id => schemes.list.some(s => s.id === id);
  const mine = binding.find(b => b.user && b.user === user && has(b.id));
  const any = binding.find(b => !b.user && has(b.id));
  const id = mine?.id || any?.id || schemes.def || '';
  return { id, from: mine ? 'user' : any ? 'chat' : id ? 'default' : '' };
}

/* ── 记下与套用 ── */

const entryList = data => (record(data?.entries) ? Object.values(data.entries) : []).filter(e => record(e) && Number.isInteger(Number(e.uid)));
export const entryTitle = e => text(e.comment) || (Array.isArray(e.key) ? e.key.map(text).filter(Boolean).join('、') : '') || `#${e.uid}`;

/** 此刻挂着、开关要记的书：全局 ∪ 聊天 ∪ 角色主书与附加书 ∪ 人设书。 */
export function mountedBooks(m) {
  return uniq([...m.global, m.chat, m.char.main, ...m.char.aux, m.persona]).filter(name => m.names.includes(name));
}
export function captureWorldScheme(m, books, { id, name }) {
  const entries = {};
  for (const book of mountedBooks(m)) {
    const list = entryList(books[book]);
    if (!list.length) continue;
    const on = encodeUids(list.filter(e => !e.disable).map(e => e.uid)), off = encodeUids(list.filter(e => e.disable).map(e => e.uid));
    entries[book] = { ...(on ? { on } : {}), ...(off ? { off } : {}) };
  }
  return normalizeScheme({ id, name, global: m.global, chat: m.chat, char: m.char.file, main: m.char.main, aux: m.char.file ? m.char.aux : [], entries });
}
/**
 * 把方案对到此刻：要改的全局选择、聊天书、附加书、各书的条目，以及找不到的书。books 只需含方案里有条目记录且还在的书。
 * 返回的 changes 计数 0 表示已经一致。
 */
export function planWorldScheme(scheme, m, books) {
  const exists = name => m.names.includes(name);
  const missing = new Set();
  const global = scheme.global.filter(name => { if (!exists(name)) { missing.add(name); return false; } return true; });
  const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));
  const plan = { global: null, chat: null, aux: null, entries: {}, missing: [], mainDiffers: false, changes: 0 };
  if (!sameSet(global, m.global)) { plan.global = global; plan.changes++; }
  const chat = scheme.chat && !exists(scheme.chat) ? (missing.add(scheme.chat), m.chat) : scheme.chat;
  if (chat !== m.chat) { plan.chat = chat; plan.changes++; }
  if (scheme.char && scheme.char === m.char.file) {
    const aux = scheme.aux.filter(name => { if (!exists(name)) { missing.add(name); return false; } return true; });
    if (m.char.canAux && !sameSet(aux, m.char.aux)) { plan.aux = aux; plan.changes++; }
    if (scheme.main !== m.char.main) plan.mainDiffers = true;
  }
  for (const [book, v] of Object.entries(scheme.entries)) {
    if (!exists(book)) { missing.add(book); continue; }
    const data = books[book];
    if (!data) continue;
    const want = new Map();
    for (const uid of decodeUids(v.on)) want.set(uid, true);
    for (const uid of decodeUids(v.off)) want.set(uid, false);
    const flips = [];
    for (const e of entryList(data)) {
      const uid = Number(e.uid);
      if (want.has(uid) && want.get(uid) === !!e.disable) flips.push([uid, want.get(uid)]);
    }
    if (flips.length) { plan.entries[book] = flips; plan.changes += flips.length; }
  }
  plan.missing = [...missing];
  return plan;
}
/** 书数据的副本，按 flips 改好开关（[uid, on]）。不碰 ST 缓存里那份。 */
export function flipEntries(data, flips) {
  const next = structuredClone(data);
  for (const [uid, on] of flips) {
    const e = Object.values(next.entries || {}).find(x => Number(x?.uid) === uid);
    if (e) e.disable = !on;
  }
  return next;
}

/* ── 控制器 ── */

export function createChatWorld({ loadHost, readSchemes = () => ({}), writeSchemes = () => {}, readBinding = () => [], writeBinding = () => {},
  chatId = () => '', notify = () => {}, onChange = () => {}, warn = (m, e) => console.warn(`[qianmu] ${m}`, e) } = {}) {
  let host = null, hostJob = null, busy = false, seenChat = '', lastApplied = { chat: '', id: '', user: '' };
  const open = new Set(), books = new Map();   // books：此刻展开或要比对的书（名 → 数据）
  let modified = false, mainNoticed = '', applySeq = 0;
  const schemes = () => normalizeWorldSchemes(readSchemes());
  const binding = () => normalizeWorldBinding(readBinding());

  function ensureHost() {
    if (host) return Promise.resolve(host);
    if (!hostJob) hostJob = Promise.resolve().then(loadHost).then(h => { host = h; return h; }, error => { hostJob = null; throw error; });
    return hostJob;
  }
  function mounts() {
    const names = host.names();
    const char = host.charLore() || {};
    return { names, global: uniq(host.globalNames()), chat: text(host.chatBook()), persona: text(host.personaBook()),
      char: { file: text(char.file), main: text(char.main), aux: uniq(char.aux), canAux: !!char.canAux && !!text(char.file) } };
  }
  async function loadBooks(names) {
    for (const name of names) {
      if (books.has(name)) continue;
      const data = await host.load(name);
      if (data) books.set(name, data);
    }
    return Object.fromEntries(books);
  }
  const forget = () => books.clear();
  let refreshJob = null;
  function refreshBooks() {
    if (refreshJob) return refreshJob;
    refreshJob = (async () => {
      const names = new Set(host.names()), fresh = new Map();
      for (const name of books.keys()) { if (!names.has(name)) continue; const data = await host.load(name); if (data) fresh.set(name, data); }
      books.clear();
      for (const [name, data] of fresh) books.set(name, data);
    })().finally(() => { refreshJob = null; });
    return refreshJob;
  }
  const currentId = () => (lastApplied.chat === chatId() ? lastApplied.id : pickWorldScheme({ binding: binding(), schemes: schemes(), user: host?.user?.() || '' }).id);

  // 改动后比一下当前方案还一致不一致（标在顶上那半的「已改」）
  async function recheck() {
    if (!host) return;
    const m = mounts();
    await loadBooks([...open].filter(b => m.names.includes(b)));   // 世界书一改缓存就清了，展开着的书要重读
    const s = schemes().list.find(x => x.id === currentId());
    if (!s) { modified = false; return; }
    const plan = planWorldScheme(s, m, await loadBooks(Object.keys(s.entries).filter(b => m.names.includes(b))));
    modified = plan.changes > 0;
  }
  const changed = () => { recheck().then(onChange, error => { warn('world scheme recheck', error); onChange(); }); };

  async function writePlan(plan) {
    if (plan.global) host.setGlobal(plan.global);
    if (plan.chat !== null) await host.setChatBook(plan.chat);
    if (plan.aux) host.setAux(mounts().char.file, plan.aux);
    for (const [book, flips] of Object.entries(plan.entries)) {
      const next = flipEntries(books.get(book), flips);
      await host.save(book, next);
      books.set(book, next);
    }
  }
  async function apply(id, { auto = false } = {}) {
    await ensureHost();
    const s = schemes().list.find(x => x.id === id);
    if (!s) return 0;
    const seq = ++applySeq, chat = chatId();
    const m = mounts();
    const data = await loadBooks(Object.keys(s.entries).filter(b => m.names.includes(b)));
    if (seq !== applySeq || chat !== chatId()) return 0;        // 套用中途换了聊天：放弃
    const plan = planWorldScheme(s, m, data);
    if (plan.changes) await writePlan(plan);
    lastApplied = { chat, id, user: host.user() || '' };
    modified = false;
    if (plan.mainDiffers && mainNoticed !== `${chat}\n${id}`) { mainNoticed = `${chat}\n${id}`; notify(`方案「${s.name}」记下时角色主书是「${s.main || '无'}」，现在是「${m.char.main || '无'}」；主书在角色卡里，没有改。`, 'info'); }
    if (plan.missing.length) notify(`方案「${s.name}」里有找不到的世界书：${plan.missing.join('、')}`, 'warning');
    if (plan.changes) notify(`已套用世界书方案「${s.name}」${auto ? '' : `（改了 ${plan.changes} 处）`}`, auto ? 'info' : 'success');
    onChange();
    return plan.changes;
  }

  let again = false;
  async function autoApply() {
    const chat = chatId();
    if (!chat) return;
    if (busy) { again = true; return; }   // 正在套（比如换人设那次）：套完再按此刻的聊天与用户挑一次，不丢这次
    try { await autoApplyOnce(chat); }
    finally { if (again) { again = false; void autoApply(); } }
  }
  async function autoApplyOnce(chat) {
    const s = schemes();
    if (!s.list.length) return;
    try {
      await ensureHost();
      const pick = pickWorldScheme({ binding: binding(), schemes: s, user: host.user() || '' });
      if (!pick.id) return;
      if (lastApplied.chat === chat && lastApplied.id === pick.id && lastApplied.user === (host.user() || '')) return;
      busy = true;
      await apply(pick.id, { auto: true });
    } catch (error) { warn('world scheme auto apply', error); notify(`世界书方案没有套上：${error?.message || error}`, 'warning'); }
    finally { busy = false; }
  }

  const run = (label, fn) => Promise.resolve().then(ensureHost).then(fn).catch(error => { warn(label, error); notify(`${label}：${error?.message || error}`, 'warning'); });
  const saveSchemes = next => writeSchemes(normalizeWorldSchemes(next));
  const uid = () => `ws-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  const actions = Object.freeze({
    load: () => run('世界书读取失败', async () => { const m = mounts(); await loadBooks([...open].filter(b => m.names.includes(b))); await recheck(); onChange(); }),
    apply: id => run('世界书方案没有套上', () => apply(id)),
    async save({ name, bind = false, user = '', def = false } = {}) {
      return run('方案没有存上', async () => {
        const s = schemes();
        if (s.list.length >= WORLD_SCHEME_LIMIT) { notify(`世界书方案最多 ${WORLD_SCHEME_LIMIT} 套`, 'warning'); return; }
        const m = mounts(), data = await loadBooks(mountedBooks(m));
        const scheme = captureWorldScheme(m, data, { id: uid(), name: freeSchemeName(name, s.list) });
        saveSchemes({ list: [...s.list, scheme], def: def ? scheme.id : s.def });
        if (bind) actions.bind(scheme.id, true, user);
        lastApplied = { chat: chatId(), id: scheme.id, user: host.user() || '' };
        modified = false; onChange();
        notify(`已存为世界书方案「${scheme.name}」`, 'success');
      });
    },
    overwrite: id => run('方案没有存上', async () => {
      const s = schemes(), old = s.list.find(x => x.id === id);
      if (!old) return;
      const m = mounts(), data = await loadBooks(mountedBooks(m));
      const scheme = captureWorldScheme(m, data, { id, name: old.name });
      saveSchemes({ list: s.list.map(x => (x.id === id ? scheme : x)), def: s.def });
      lastApplied = { chat: chatId(), id, user: host.user() || '' };
      modified = false; onChange();
      notify(`已覆盖方案「${old.name}」`, 'success');
    }),
    rename(id, name) {
      const s = schemes(), next = text(name);
      if (!next || !s.list.some(x => x.id === id)) return;
      saveSchemes({ list: s.list.map(x => (x.id === id ? { ...x, name: freeSchemeName(next, s.list, id) } : x)), def: s.def });
      onChange();
    },
    remove(id) {
      const s = schemes();
      saveSchemes({ list: s.list.filter(x => x.id !== id), def: s.def === id ? '' : s.def });
      const b = binding(), kept = b.filter(x => x.id !== id);
      if (kept.length !== b.length) writeBinding(kept);
      if (lastApplied.id === id) lastApplied = { chat: '', id: '', user: '' };
      onChange();
    },
    /** 绑定本聊天：user 空＝任何用户；同一用户只留一条。off 时去掉这套方案对该用户的绑定。 */
    bind(id, on, user = '') {
      const u = text(user), list = binding();
      writeBinding(on ? [...list.filter(x => (x.user || '') !== u), u ? { id, user: u } : { id }] : list.filter(x => !((x.user || '') === u && x.id === id)));
      onChange();
    },
    setDefault(id, on) { const s = schemes(); saveSchemes({ list: s.list, def: on ? id : s.def === id ? '' : s.def }); onChange(); },
    toggleGlobal: (name, on) => run('全局世界书没有改上', () => { const g = mounts().global; host.setGlobal(on ? uniq([...g, name]) : g.filter(x => x !== name)); changed(); }),
    setChatBook: name => run('聊天世界书没有改上', async () => { await host.setChatBook(text(name)); changed(); }),
    toggleAux: (name, on) => run('角色附加世界书没有改上', () => { const c = mounts().char; if (!c.canAux) return; host.setAux(c.file, on ? uniq([...c.aux, name]) : c.aux.filter(x => x !== name)); changed(); }),
    toggleEntry: (book, entryUid, on) => run('条目开关没有写上', async () => {
      await loadBooks([book]);
      const data = books.get(book);
      if (!data) return;
      const next = flipEntries(data, [[Number(entryUid), !!on]]);
      await host.save(book, next);
      books.set(book, next);
      changed();
    }),
    expand(book, on) { if (on) open.add(book); else open.delete(book); if (on && !books.has(book)) void actions.load(); else onChange(); },
  });

  function state() {
    if (!host) {
      if (!hostJob) ensureHost().then(() => onChange(), error => warn('world host', error));
      return { ready: false, available: true };
    }
    let m;
    try { m = mounts(); } catch (error) { warn('world mounts', error); return { ready: false, available: false }; }
    const s = schemes(), b = binding(), user = host.user() || '';
    const cur = currentId();
    // 每本书一行，带它此刻挂在哪：全局（可多本）、角色主书（卡里，只读）／附加（可多本）、聊天（只一本）、人设（只读），
    // 以及哪些角色用着它（主书或附加书，供按角色名搜）。当前角色的书排最前，其余照 ST 的顺序。
    const users = new Map();
    for (const c of host.charBooks?.() || []) for (const book of c.books) { if (!users.has(book)) users.set(book, []); users.get(book).push(c.name); }
    const view = name => {
      const data = books.get(name);
      return { name, loaded: !!data, open: open.has(name), chars: users.get(name) || [],
        global: m.global.includes(name), chat: m.chat === name, main: m.char.main === name, aux: m.char.aux.includes(name), persona: m.persona === name,
        entries: data ? entryList(data).map(e => ({ uid: Number(e.uid), title: entryTitle(e), on: !e.disable, constant: !!e.constant })).sort((x, y) => x.uid - y.uid) : [] };
    };
    const list = m.names.map(view);
    const mine = b => (b.main || b.aux ? 0 : 1);
    return {
      ready: true, available: true, busy, inChat: !!chatId(), modified,
      schemes: s.list.map(x => ({ id: x.id, name: x.name, def: s.def === x.id, bound: b.filter(y => y.id === x.id).map(y => y.user || '') })),
      current: s.list.some(x => x.id === cur) ? cur : '',
      user, users: host.users(),
      hasChar: !!m.char.file, canAux: m.char.canAux,
      books: list.map((book, i) => [book, i]).sort((x, y) => mine(x[0]) - mine(y[0]) || x[1] - y[1]).map(([book]) => book),
    };
  }

  const events = Object.freeze({
    chatChanged() {
      const now = text(chatId());
      if (now === seenChat) return;              // 同一聊天的重载回声：不再套
      seenChat = now; forget(); open.clear(); modified = false;
      void autoApply();
    },
    personaChanged() { void autoApply(); },
    // 世界书改了：已读过的书重新读一遍，读好之前照旧显示旧的（先清空会让展开着的书闪成「正在读取…」、列表变短、滚动位置丢掉）。
    worldChanged() { if (!host) { forget(); return; } refreshBooks().then(changed, error => { warn('world books refresh', error); forget(); changed(); }); },
  });
  return Object.freeze({ actions, state, events, ready: () => ensureHost().then(() => { onChange(); return true; }) });
}

/**
 * ST 的世界书接口（wi＝world-info.js、pe＝personas.js 的模块对象；导出的 let 是活绑定，每次现读）。
 * 全局选择走 ST 自己的选择框：选好各项再发 change，由 ST 写 selected_world_info 并存设置。
 */
export function createStWorldHost({ wi, pe, getContext, jq = globalThis.jQuery, warn = (m, e) => console.warn(`[qianmu] ${m}`, e) }) {
  const ctx = () => getContext() || {};
  const names = () => (Array.isArray(wi.world_names) ? [...wi.world_names] : []);
  return {
    names,
    globalNames: () => (Array.isArray(wi.selected_world_info) ? [...wi.selected_world_info] : []),
    setGlobal(list) {
      const all = wi.world_names || [], want = new Set(list);
      const select = jq?.('#world_info');
      if (!select?.length) throw new Error('找不到 ST 的全局世界书选择框');
      select.find('option').each(function () { if (this.value === '') return; const name = all[Number(this.value)]; if (name !== undefined) this.selected = want.has(name); });
      select.trigger('change');
    },
    chatBook: () => text(ctx().chatMetadata?.[wi.METADATA_KEY]),
    async setChatBook(name) {
      const c = ctx(), meta = c.chatMetadata;
      if (!meta || typeof c.saveMetadata !== 'function') throw new Error('现在没有打开的聊天');
      if (name) meta[wi.METADATA_KEY] = name; else delete meta[wi.METADATA_KEY];
      jq?.('.chat_lorebook_button').toggleClass('world_set', !!name);
      await c.saveMetadata();
    },
    charLore() {
      const c = ctx();
      if (c.groupId || c.characterId === undefined || c.characterId === null) return null;
      const ch = c.characters?.[c.characterId], file = String(ch?.avatar || '').replace(/.[^/.]+$/, '');
      if (!file) return null;
      const extra = (wi.world_info?.charLore || []).find(e => e?.name === file);
      return { file, main: text(ch?.data?.extensions?.world), aux: extra?.extraBooks || [], canAux: typeof wi.charSetAuxWorlds === 'function' };
    },
    setAux(file, list) { wi.charSetAuxWorlds(file, list); },
    personaBook: () => text(ctx().powerUserSettings?.persona_description_lorebook),
    load: name => wi.loadWorldInfo(name),
    async save(name, data) {
      await wi.saveWorldInfo(name, data, true);
      const reload = ctx().reloadWorldInfoEditor;
      if (typeof reload === 'function') { try { reload(name); } catch (error) { warn('world editor reload', error); } }
    },
    user: () => text(pe.user_avatar),
    users() {
      const c = ctx(), thumb = typeof c.getThumbnailUrl === 'function' ? id => c.getThumbnailUrl('persona', id) : () => '';
      return Object.entries(c.powerUserSettings?.personas || {}).map(([id, name]) => ({ id, name: text(String(name || '')) || id, avatar: thumb(id) }));
    },
    /** 每个角色用着哪些书（卡里的主书＋附加书），只给有书的角色。 */
    charBooks() {
      const lore = wi.world_info?.charLore || [];
      return (ctx().characters || []).map(ch => {
        const file = String(ch?.avatar || '').replace(/\.[^/.]+$/, '');
        const aux = lore.find(e => e?.name === file)?.extraBooks || [];
        return { name: text(ch?.name), books: uniq([text(ch?.data?.extensions?.world), ...aux]) };
      }).filter(c => c.name && c.books.length);
    },
  };
}
