// 快切的世界书方案：uid 区间编码、方案规范形、记下与比对、只写差别、按聊天／用户／默认挑方案、目录视图。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeUids, decodeUids, normalizeWorldSchemes, normalizeWorldBinding, freeSchemeName, pickWorldScheme,
  mountedBooks, captureWorldScheme, planWorldScheme, flipEntries, createChatWorld, createStWorldHost,
} from '../features/chat/qianmu-chat-world.js';
import { renderWorldDirectory } from '../features/chat/qianmu-chat-world-view.js';

const book = (...rows) => ({ entries: Object.fromEntries(rows.map(([uid, on, comment = `条目${uid}`]) => [String(uid), { uid, disable: !on, comment, key: [] }])) });

test('uids pack into ranges and come back in order', () => {
  assert.equal(encodeUids([5, 0, 1, 2, 9, 3, 7, 8]), '0-3,5,7-9');
  assert.deepEqual(decodeUids('0-3,5,7-9'), [0, 1, 2, 3, 5, 7, 8, 9]);
  assert.deepEqual(decodeUids('x, 4 ,2-1'), [4, 1, 2]);
  assert.equal(encodeUids([]), '');
});

test('schemes and bindings normalize: bad rows dropped, one binding per user, default must exist', () => {
  const s = normalizeWorldSchemes({ list: [{ id: 'a', name: '日常', global: ['甲', '甲', ''], entries: { 甲: { on: '0-2' }, 乙: {} } }, { id: 'a', name: '重复' }, { name: '无 id' }], def: 'x' });
  assert.equal(s.list.length, 1);
  assert.deepEqual(s.list[0].global, ['甲']);
  assert.deepEqual(s.list[0].entries, { 甲: { on: '0-2' } });
  assert.equal(s.def, '');
  assert.deepEqual(normalizeWorldBinding([{ id: 'a' }, { id: 'b' }, { id: 'c', user: 'u1' }, { id: 'd', user: 'u1' }]), [{ id: 'a' }, { id: 'c', user: 'u1' }]);
  assert.equal(freeSchemeName('日常', s.list), '日常 2');
  assert.equal(freeSchemeName('', []), '世界书方案');
});

test('the scheme for this chat: the current user\'s binding, then any-user binding, then the default', () => {
  const schemes = normalizeWorldSchemes({ list: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'd', name: 'D' }], def: 'd' });
  const binding = [{ id: 'a' }, { id: 'b', user: 'u2' }];
  assert.deepEqual(pickWorldScheme({ binding, schemes, user: 'u2' }), { id: 'b', from: 'user' });
  assert.deepEqual(pickWorldScheme({ binding, schemes, user: 'u1' }), { id: 'a', from: 'chat' });
  assert.deepEqual(pickWorldScheme({ binding: [], schemes, user: 'u1' }), { id: 'd', from: 'default' });
  assert.deepEqual(pickWorldScheme({ binding: [{ id: 'gone' }], schemes: normalizeWorldSchemes({ list: [] }), user: '' }), { id: '', from: '' });
});

const mounts = over => ({ names: ['甲', '乙', '丙', '主', '人设'], global: ['甲'], chat: '乙', persona: '人设', char: { file: 'card', main: '主', aux: ['丙'], canAux: true }, ...over });

test('capture records every mounted book (global, chat, character main and extra, persona) and plan writes only the differences', () => {
  const m = mounts();
  assert.deepEqual(mountedBooks(m), ['甲', '乙', '主', '丙', '人设']);
  const books = { 甲: book([0, true], [1, false], [2, true]), 乙: book([0, true]), 主: book([4, false]), 丙: book([0, true]), 人设: book([0, true]) };
  const s = captureWorldScheme(m, books, { id: 's1', name: '日常' });
  assert.deepEqual(s.entries.甲, { on: '0,2', off: '1' });
  assert.equal(s.char, 'card'); assert.equal(s.main, '主'); assert.deepEqual(s.aux, ['丙']);
  assert.equal(planWorldScheme(s, m, books).changes, 0, 'the moment it is saved it matches');

  // 之后：全局多挂一本、聊天书取下、一条开关变了、附加书去掉
  const now = mounts({ global: ['甲', '丙'], chat: '', char: { file: 'card', main: '主', aux: [], canAux: true } });
  const moved = { ...books, 甲: book([0, true], [1, true], [2, true], [3, true]) };
  const plan = planWorldScheme(s, now, moved);
  assert.deepEqual(plan.global, ['甲']);
  assert.equal(plan.chat, '乙');
  assert.deepEqual(plan.aux, ['丙']);
  assert.deepEqual(plan.entries.甲, [[1, false]], 'only entry 1 flips; entry 3 is new and left alone');
  assert.equal(plan.changes, 4);
  assert.equal(plan.mainDiffers, false);
});

test('another character keeps its own extra books; missing books are reported, not invented', () => {
  const s = normalizeWorldSchemes({ list: [{ id: 's', name: 'S', global: ['甲', '没了'], chat: '也没了', char: 'card', main: '主', aux: ['丙'], entries: { 没了: { on: '0' } } }] }).list[0];
  const other = mounts({ global: ['甲'], chat: '乙', char: { file: 'other', main: '别的', aux: [], canAux: true } });
  const plan = planWorldScheme(s, other, {});
  assert.equal(plan.aux, null, 'a different character: extra books untouched');
  assert.equal(plan.global, null);
  assert.equal(plan.chat, null, 'the chat book that no longer exists does not clear the current one');
  assert.deepEqual(plan.missing.sort(), ['也没了', '没了']);
  const same = planWorldScheme(s, mounts({ char: { file: 'card', main: '换了', aux: ['丙'], canAux: true } }), {});
  assert.equal(same.mainDiffers, true);
});

test('flipEntries copies the book and never touches the cached one', () => {
  const data = book([0, true], [1, true]);
  const next = flipEntries(data, [[1, false]]);
  assert.equal(data.entries['1'].disable, false);
  assert.equal(next.entries['1'].disable, true);
});

function fakeHost(over = {}) {
  const store = { 甲: book([0, true], [1, true]), 乙: book([0, true]), 丙: book([0, false]) };
  const h = {
    store, saves: [], global: ['甲'], chat: '', aux: [], user: 'u1',
    names: () => Object.keys(store), globalNames: () => h.global, setGlobal(v) { h.global = [...v]; },
    chatBook: () => h.chat, async setChatBook(v) { h.chat = v; }, charLore: () => ({ file: 'card', main: '', aux: h.aux, canAux: true }), setAux(_, v) { h.aux = [...v]; },
    personaBook: () => '', load: async name => store[name], async save(name, data) { h.saves.push(name); store[name] = data; },
    users: () => [{ id: 'u1', name: '我' }, { id: 'u2', name: '另一个' }], ...over,
  };
  h.userFn = () => h.user;
  return h;
}
function controller(h, { chat = 'c1' } = {}) {
  const box = { schemes: {}, binding: [], chat, notes: [] };
  const ctl = createChatWorld({
    loadHost: async () => ({ ...h, user: () => h.user }), readSchemes: () => box.schemes, writeSchemes: v => { box.schemes = v; },
    readBinding: () => box.binding, writeBinding: v => { box.binding = v; }, chatId: () => box.chat, notify: (m, l) => box.notes.push([l, m]),
  });
  return { ctl, box };
}
const settle = () => new Promise(r => setTimeout(r, 0));

test('save, change things, apply: only the differences are written back, through the host', async () => {
  const h = fakeHost();
  const { ctl, box } = controller(h);
  await ctl.ready();
  await ctl.actions.save({ name: '日常', bind: true });
  assert.equal(box.schemes.list.length, 1);
  assert.deepEqual(box.binding, [{ id: box.schemes.list[0].id }]);
  // 改：多挂一本、开一条、关一条
  h.global = ['甲', '丙']; h.store.甲 = book([0, false], [1, true]);
  ctl.events.worldChanged(); await settle(); await settle();
  assert.equal(ctl.state().modified, true);
  await ctl.actions.apply(box.schemes.list[0].id);
  assert.deepEqual(h.global, ['甲']);
  assert.equal(h.store.甲.entries['0'].disable, false);
  assert.deepEqual(h.saves, ['甲'], 'only the book whose entries differ is saved');
  assert.equal(ctl.state().modified, false);
});

test('entering a chat applies its binding, then the default; the same chat reloading does not re-apply', async () => {
  const h = fakeHost();
  const { ctl, box } = controller(h);
  await ctl.ready();
  await ctl.actions.save({ name: '默认', def: true });
  h.global = ['甲', '乙'];
  await ctl.actions.save({ name: '战斗' });
  const [def, fight] = box.schemes.list;
  box.binding = [{ id: fight.id, user: 'u2' }];
  box.chat = 'c2'; ctl.events.chatChanged(); await settle(); await settle(); await settle();
  assert.deepEqual(h.global, ['甲'], 'user u1 is not bound: the default applies');
  h.user = 'u2'; ctl.events.personaChanged(); await settle(); await settle(); await settle();
  assert.deepEqual(h.global, ['甲', '乙'], 'switching to u2 applies its scheme');
  h.global = ['丙'];
  ctl.events.chatChanged(); await settle(); await settle();
  assert.deepEqual(h.global, ['丙'], 'the same chat firing CHAT_CHANGED again does not fight the user');
  assert.equal(ctl.state().current, fight.id);
  assert.equal(def.name, '默认');
});

test('binding is per user, removing a scheme drops its bindings and the default', async () => {
  const h = fakeHost();
  const { ctl, box } = controller(h);
  await ctl.ready();
  await ctl.actions.save({ name: 'A', def: true });
  const id = box.schemes.list[0].id;
  ctl.actions.bind(id, true, 'u2'); ctl.actions.bind(id, true, '');
  assert.deepEqual(box.binding, [{ id, user: 'u2' }, { id }]);
  ctl.actions.bind(id, false, 'u2');
  assert.deepEqual(box.binding, [{ id }]);
  ctl.actions.remove(id);
  assert.deepEqual(box.binding, []);
  assert.deepEqual(box.schemes, { list: [], def: '' });
});

test('the ST host sets the global selection through its select box and the chat book through chat metadata', async () => {
  const options = [{ value: '' , selected: false }, { value: '0', selected: true }, { value: '1', selected: false }];
  let changed = 0, saved = 0;
  const select = { length: 1, find: () => ({ each(fn) { options.forEach(o => fn.call(o)); } }), trigger: e => { if (e === 'change') changed++; } };
  const jq = sel => (sel === '#world_info' ? select : { toggleClass() {} });
  const meta = {};
  const wi = { world_names: ['甲', '乙'], selected_world_info: ['甲'], METADATA_KEY: 'world_info', world_info: { charLore: [{ name: 'card', extraBooks: ['乙'] }] }, charSetAuxWorlds() {}, loadWorldInfo: async () => null, saveWorldInfo: async () => {} };
  const host = createStWorldHost({ wi, pe: { user_avatar: 'me.png' }, jq, getContext: () => ({ chatMetadata: meta, saveMetadata: async () => { saved++; }, characterId: 0, characters: [{ avatar: 'card.png', data: { extensions: { world: '甲' } } }], powerUserSettings: { personas: { 'me.png': '我' } } }) });
  host.setGlobal(['乙']);
  assert.deepEqual(options.map(o => o.selected), [false, false, true]);
  assert.equal(changed, 1);
  await host.setChatBook('乙');
  assert.equal(meta.world_info, '乙'); assert.equal(saved, 1);
  assert.deepEqual(host.charLore(), { file: 'card', main: '甲', aux: ['乙'], canAux: true });
  assert.equal(host.user(), 'me.png');
  assert.deepEqual(host.users(), [{ id: 'me.png', name: '我', avatar: '' }]);
});

function fakeEl(tag, className = '', text) {
  const node = { tag, className, textContent: text ?? '', children: [], dataset: {}, attrs: {}, listeners: {}, value: '', selected: false, checked: false, disabled: false, isConnected: false };
  node.append = (...kids) => { node.children.push(...kids.filter(Boolean)); };
  node.setAttribute = (k, v) => { node.attrs[k] = String(v); };
  node.addEventListener = (type, fn) => { node.listeners[type] = fn; };
  return node;
}
const walk = (n, out = []) => { out.push(n); for (const c of n.children || []) walk(c, out); return out; };

test('the controller state: the current character\'s books come first, the rest in ST order; books carry the characters using them', async () => {
  const h = fakeHost({ charLore: () => ({ file: 'card', main: '丙', aux: [], canAux: true }), charBooks: () => [{ name: '阿杰', books: ['丙'] }, { name: '小林', books: ['乙', '丙'] }] });
  h.chat = '乙';
  const { ctl } = controller(h);
  await ctl.ready();
  const s = ctl.state();
  assert.deepEqual(s.books.map(b => [b.name, b.global, b.main, b.aux, b.chat]), [['丙', false, true, false, false], ['甲', true, false, false, false], ['乙', false, false, false, true]]);
  assert.deepEqual(s.books.find(b => b.name === '丙').chars, ['阿杰', '小林']);
  assert.equal(s.hasChar, true); assert.equal(s.canAux, true);
});

test('an expanded book is read again after a world change clears the cache', async () => {
  const h = fakeHost();
  const { ctl } = controller(h);
  await ctl.ready();
  ctl.actions.expand('甲', true); await settle(); await settle();
  assert.equal(ctl.state().books[0].loaded, true);
  ctl.events.worldChanged(); await settle(); await settle();
  assert.equal(ctl.state().books[0].loaded, true, 'not stuck on 正在读取');
});

const bookView = (name, over = {}) => ({ name, loaded: false, open: false, chars: [], global: false, chat: false, main: false, aux: false, persona: false, entries: [], ...over });
const uiState = over => ({ form: null, renaming: '', armed: '', filter: '', schemesOpen: false, userMenu: false, moreOpen: false, ...over });
const baseState = over => ({
  ready: true, available: true, inChat: true, modified: true, current: 's1', user: 'u1', users: [{ id: 'u1', name: '我', avatar: '/thumbnail?type=persona&file=u1.png' }], hasChar: true, canAux: true,
  schemes: [{ id: 's1', name: '日常', def: true, bound: ['u1'] }, { id: 's2', name: '战斗', def: false, bound: [] }],
  books: [
    bookView('甲', { global: true, loaded: true, open: true, entries: [{ uid: 0, title: '城镇', on: true, constant: false }, { uid: 1, title: '地牢', on: false, constant: true }] }),
    bookView('乙', { main: true, chars: ['阿杰'] }), bookView('丙', { chat: true }), bookView('丁'),
  ], ...over,
});
const recorder = () => { const calls = []; return { calls, actions: new Proxy({}, { get: (_, k) => (...args) => { calls.push([k, ...args]); } }) }; };

test('the directory view: a search row ending in ＋, a folded scheme bar, every book with global/character/chat icons', () => {
  const { calls, actions } = recorder();
  const state = baseState(), ui = uiState();
  let rerenders = 0;
  const all = walk(renderWorldDirectory({ el: fakeEl, state, actions, ui, rerender: () => { rerenders++; } }));
  const key = k => all.find(n => n.dataset.key === k);
  const row = all.find(n => n.className === 'qm-world-searchrow');
  assert.equal(row.children[0].className, 'qm-regex-search', 'same search box as the regex page');
  assert.equal(row.children.at(-1).dataset.key, 'world-saveas', '＋ sits at the end of the search row');
  // 方案栏收起：显示当前方案，改动过时名字前一个点，绑定的用户头像，更多
  assert.equal(key('world-schemes').attrs['aria-expanded'], 'false');
  assert.equal(key('world-scheme:s1'), undefined, 'folded: no chips');
  assert.ok(walk(key('world-schemes')).some(n => n.className === 'qm-world-dot'));
  assert.ok(walk(key('world-users')).some(n => n.tag === 'img' && n.src.includes('u1.png')));
  assert.equal(key('world-overwrite'), undefined, 'update/restore live behind 更多');
  // 条目开关是按钮，不是 checkbox（ST 给 checkbox 画的对号会叠在圆钮上）；没有条目搜索
  const sw = key('world-entry:甲:1');
  assert.equal(sw.tag, 'button'); assert.equal(sw.attrs.role, 'switch'); assert.equal(sw.attrs['aria-checked'], 'false');
  sw.listeners.click({});
  assert.deepEqual(calls.pop(), ['toggleEntry', '甲', 1, true]);
  assert.equal(key('world-q:甲'), undefined);
  assert.equal(all.find(n => n.className === 'qm-world-const')?.title, '常驻');
  key('world-global:甲').listeners.click(); assert.deepEqual(calls.pop(), ['toggleGlobal', '甲', false]);
  key('world-global:丁').listeners.click(); assert.deepEqual(calls.pop(), ['toggleGlobal', '丁', true]);
  key('world-char:丁').listeners.click(); assert.deepEqual(calls.pop(), ['toggleAux', '丁', true]);
  assert.equal(key('world-char:乙').disabled, true); assert.equal(key('world-char:乙').attrs['aria-pressed'], 'true');
  key('world-chat:丁').listeners.click(); assert.deepEqual(calls.pop(), ['setChatBook', '丁']);
  key('world-chat:丙').listeners.click(); assert.deepEqual(calls.pop(), ['setChatBook', '']);
  key('world-schemes').listeners.click();
  assert.equal(ui.schemesOpen, true); assert.equal(rerenders, 1);
});

test('the scheme bar opens into chips, the avatar into a user list that binds, 更多 into update/restore/default/rename/delete', () => {
  const { calls, actions } = recorder();
  const state = baseState(), ui = uiState({ schemesOpen: true, userMenu: true });
  let all = walk(renderWorldDirectory({ el: fakeEl, state, actions, ui, rerender: () => {} }));
  const key = k => all.find(n => n.dataset.key === k);
  assert.equal(key('world-scheme:s1').attrs['aria-checked'], 'true');
  key('world-scheme:s2').listeners.click(); assert.deepEqual(calls.pop(), ['apply', 's2']);
  assert.equal(key('world-bind:u1').attrs['aria-pressed'], 'true');
  key('world-bind:u1').listeners.click(); assert.deepEqual(calls.pop(), ['bind', 's1', false, 'u1']);
  key('world-bind:').listeners.click(); assert.deepEqual(calls.pop(), ['bind', 's1', true, '']);
  key('world-more').listeners.click();
  assert.equal(ui.moreOpen, true); assert.equal(ui.userMenu, false, 'one fold at a time');
  all = walk(renderWorldDirectory({ el: fakeEl, state, actions, ui, rerender: () => {} }));
  assert.equal(key('world-overwrite').disabled, false, 'modified: update is offered');
  key('world-restore').listeners.click(); assert.deepEqual(calls.pop(), ['apply', 's1']);
  key('world-default').listeners.click(); assert.deepEqual(calls.pop(), ['setDefault', 's1', false]);
  const clean = walk(renderWorldDirectory({ el: fakeEl, state: baseState({ modified: false }), actions, ui, rerender: () => {} }));
  assert.equal(clean.find(n => n.dataset.key === 'world-overwrite').disabled, true);
  assert.equal(clean.find(n => n.dataset.key === 'world-restore').disabled, true);
});

test('save-as: ＋ opens the form under the search row, saving sends the form', () => {
  const { calls, actions } = recorder();
  const state = baseState(), ui = uiState();
  walk(renderWorldDirectory({ el: fakeEl, state, actions, ui, rerender: () => {} })).find(n => n.dataset.key === 'world-saveas').listeners.click();
  assert.equal(ui.form.bind, true);
  ui.form.name = '新的';
  const again = walk(renderWorldDirectory({ el: fakeEl, state, actions, ui, rerender: () => {} }));
  assert.equal(again.find(n => n.dataset.key === 'world-saveas').attrs['aria-expanded'], 'true');
  again.find(n => n.dataset.key === 'world-form-save').listeners.click();
  const [name, value] = calls.pop();
  assert.equal(name, 'save'); assert.deepEqual({ ...value, focused: undefined }, { name: '新的', bind: true, user: '', def: false, focused: undefined });
  assert.equal(ui.form, null);
});

test('search matches scheme names, book names and the characters using a book; no character disables the character icons', () => {
  const state = baseState({ inChat: false, hasChar: false, canAux: false });
  const books = ui => walk(renderWorldDirectory({ el: fakeEl, state, actions: {}, ui, rerender: () => {} }));
  const names = all => all.filter(n => n.className === 'qm-world-book-name').map(n => n.textContent);
  assert.deepEqual(names(books(uiState({ filter: '阿杰' }))), ['乙'], 'by character name');
  assert.deepEqual(names(books(uiState({ filter: '丁' }))), ['丁'], 'by book name');
  const bySchemes = books(uiState({ filter: '战斗' }));
  assert.deepEqual(bySchemes.filter(n => n.dataset.key?.startsWith?.('world-scheme:')).map(n => n.dataset.key), ['world-scheme:s2'], 'matching schemes show unfolded');
  const all = books(uiState());
  assert.equal(all.find(n => n.dataset.key === 'world-char:丁').disabled, true);
  assert.equal(all.find(n => n.dataset.key === 'world-chat:丁').disabled, true, 'not in a chat');
});
