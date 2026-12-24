import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createYimuCompanionBridge, syncLink, runLink, formatReadLabel, LINK_TEXT} from '../qianmu-yimu-companion.js';
import {createLinkSync} from '../features/reader/qianmu-reader-link-sync.js';
import {storyboardFunctionSource as section} from './helpers/storyboard-form-fixture.mjs';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const key = 'scope::book';
const selection = {key, bookId: 'book', scope: 'scope', persona: 'Persona.png', avatar: 'Char.png'};
const story = () => ({avatar: 'Char.png', file: 'story', integrity: 'proof'});
const dialog = (id, readTo, summary = '两人聊到车站的分别。') => ({id, summary,
  provenance: {source: 'dialog', sources: ['dialog'], bookId: 'book', bucket: key, readTo, dialogFrom: 0, dialogTo: 0, dialogMessageIds: [`${id}-m`]}});
const book = (id, readTo) => ({id, summary: '书中人物在车站分别。', coveredTo: readTo, keywords: ['车站'],
  provenance: {source: 'book', sources: ['book'], bookId: 'book', bucket: key, readTo, charFrom: 0, charTo: readTo}});

// The reader's real bridge on one side, a stand-in for 忆幕 (which only answers for the story it has open) on the other.
function fixture() {
  const state = {available: true, owner: {}, coread: {books: [{id: 'book', title: '合成书', charCount: 1000}], companionSessions: [{scope: 'scope', avatar: 'Char.png', userAvatar: 'Persona.png'}]},
    characters: [{avatar: 'Char.png', name: '书友'}], personas: [{key: 'Persona.png', name: '读者'}], boundaries: {}, story: story(), currentKey: ''};
  const record = {bookId: 'book', slices: [dialog('d1', 100), book('b1', 200)]};
  const bridge = createYimuCompanionBridge({getState: () => state, resolveAccount: async () => 'st-user:fixture', hash, listKeys: async () => [key], readRecord: async () => record});
  const yimu = {open: story(), stored: null, updates: [], failing: false};
  bridge.api.setLink({
    status: context => JSON.stringify(context.story) !== JSON.stringify(yimu.open) ? null
      : yimu.stored ? {linked: true, confirmedReadTo: yimu.stored.confirmedReadTo, readLabel: yimu.stored.readLabel, updatedAt: 1,
        entryHashes: Object.fromEntries(yimu.stored.entries.map(entry => [entry.id, entry.hash]))} : {linked: false},
    update: async (context, payload) => { yimu.updates.push(payload); if (yimu.failing) throw Error('offline'); yimu.stored = payload.snapshot; return {linked: true}; },
    unlink: async () => { yimu.stored = null; return {linked: false}; },
  });
  const asked = [], toasts = [];
  const ui = {answer: '', ask: async prompt => { asked.push(prompt); return ui.answer; }, confirm: async () => true, notify: (...args) => toasts.push(args)};
  const captured = (confirmedReadTo = 300, readLabel = '第3章 · 30%') => ({selection, confirmedReadTo, readLabel});
  const link = () => bridge.linkUpdate(selection, {confirmedReadTo: 300, readLabel: '第3章 · 30%'});
  return {state, record, bridge, yimu, ui, asked, toasts, captured, link};
}

const sync = (f, captured = f.captured(), options) => syncLink(f.bridge, captured, options);

test('nothing is written while the book is not linked, or when no memory is new or changed', async () => {
  const f = fixture(); assert.equal(await sync(f), 'unlinked');
  await f.link(); f.yimu.updates.length = 0;
  assert.equal(await sync(f), 'unchanged'); assert.equal(await sync(f, f.captured(900, '第9章 · 90%')), 'unchanged', 'a moved boundary alone writes nothing');
  assert.equal(f.yimu.updates.length, 0);
});

test('new and edited memories go over without asking, once', async () => {
  const f = fixture(); await f.link(); f.yimu.updates.length = 0;
  f.record.slices.push(dialog('d2', 400, '两人争论结局是否圆满。')); f.record.slices[0].summary = '两人后来改口，说那不是分别。';
  assert.equal(await sync(f, f.captured(500, '第5章 · 50%')), 'updated');
  assert.deepEqual(f.yimu.updates[0].snapshot.entries.map(entry => entry.id), ['d1', 'b1', 'd2']); assert.equal(f.yimu.updates[0].note, '');
  assert.equal(await sync(f, f.captured(500, '第5章 · 50%')), 'unchanged'); assert.equal(f.yimu.updates.length, 1); assert.equal(f.asked.length, 0);
});

test('a deleted memory leaves the story only when the reader really changed its memories', async () => {
  const f = fixture(); await f.link(); f.yimu.updates.length = 0; f.record.slices.shift();
  assert.equal(await sync(f), 'unchanged'); assert.equal(await sync(f, f.captured(), {removed: true}), 'updated');
  assert.deepEqual(f.yimu.updates[0].snapshot.entries.map(entry => entry.id), ['b1']);
});

test('a failed write is reported; another or no open story writes nothing', async () => {
  const f = fixture(); await f.link(); f.yimu.updates.length = 0; f.record.slices.push(dialog('d2', 250));
  f.yimu.failing = true; assert.equal(await sync(f), 'failed'); f.yimu.failing = false; f.yimu.updates.length = 0;
  f.state.story = {...story(), file: 'another story'}; assert.equal(await sync(f), 'unavailable');
  f.state.story = null; assert.equal(await sync(f), 'unavailable'); assert.equal(f.yimu.updates.length, 0);
  assert.equal(await sync(f, {selection, confirmedReadTo: null}), 'unavailable'); assert.equal(await sync(f, null), 'unavailable');
});

test('leafing back to an earlier page never takes shared memories away from the story', async () => {
  const f = fixture(); await f.link(); f.yimu.updates.length = 0;
  f.record.slices.push(dialog('d2', 50, '重读第一章时的新想法。'));
  assert.equal(await sync(f, f.captured(60, '第1章 · 6%')), 'updated');
  const sent = f.yimu.updates[0].snapshot;
  assert.equal(sent.confirmedReadTo, 300); assert.equal(sent.readLabel, '第3章 · 30%'); assert.deepEqual(sent.entries.map(entry => entry.id), ['d1', 'b1', 'd2']);
});

// ---- 调度 ----
function scheduler(results = []) {
  const timers = [], calls = [], told = [];
  const f = {rows: [], story: story(), busy: false, timers, calls, told,
    captured: (readTo = 300) => ({selection, confirmedReadTo: readTo, readLabel: ''}),
    // 一直跑到没有要跑的计时器（或到了步数）。
    async run(steps = 1) { for (let i = 0; i < steps && timers.length; i++) { timers.shift().fn(); await new Promise(resolve => setImmediate(resolve)); } }};
  f.sync = createLinkSync({links: () => f.rows, save: rows => { f.rows = rows; }, story: () => f.story, busy: () => f.busy, failed: () => told.push('failed'),
    sync: async (captured, options) => { calls.push([captured.confirmedReadTo, options.removed]); const next = results.length > 1 ? results.shift() : results[0]; return typeof next === 'function' ? next(f) : next; },
    setTimer: (fn, ms) => { const timer = {fn, ms}; timers.push(timer); return timer; }, clearTimer: timer => { const at = timers.indexOf(timer); if (at >= 0) timers.splice(at, 1); }});
  return f;
}

test('an update waits for the main reply to finish, then runs once for several saves', async () => {
  const f = scheduler(['updated']); f.busy = true;
  f.sync.queue(f.captured(100), {due: true}); f.sync.queue(f.captured(200), {due: true});
  await f.run(3); assert.equal(f.calls.length, 0); f.busy = false; await f.run();
  assert.deepEqual(f.calls, [[200, false]]); assert.equal(f.sync.state(key), 'synced'); assert.equal(f.rows[0].due, false); assert.equal(f.timers.length, 0, 'nothing keeps running by itself');
});

test('memories made while another chat is open are kept and brought over when the story is opened again', async () => {
  const f = scheduler([f => f.story.file === 'story' ? 'updated' : 'unlinked']);
  f.sync.queue(f.captured()); await f.run(); assert.equal(f.rows.length, 1);
  f.story = {avatar: 'Else.png', file: 'elsewhere', integrity: 'other'}; f.sync.queue(f.captured(500), {due: true}); await f.run();
  assert.equal(f.sync.state(key), 'waiting'); assert.equal(f.rows[0].due, true); assert.equal(f.rows[0].confirmedReadTo, 500);
  f.story = story(); f.calls.length = 0; f.sync.opened(); await f.run(8);
  assert.deepEqual(f.calls, [[500, true]], 'once it is over it is not sent again'); assert.equal(f.rows[0].due, false); assert.equal(f.sync.state(key), 'synced');
});

test('a renamed story chat is still recognised; an unlinked one is forgotten', async () => {
  const f = scheduler(['updated', 'updated', 'unlinked']); f.sync.queue(f.captured()); await f.run();
  f.rows[0].due = true; f.story = {...story(), file: 'renamed'}; f.sync.opened(); await f.run(8);
  assert.deepEqual(f.rows.map(row => [row.story.file, row.due]), [['renamed', false]]);
  f.sync.queue(f.captured()); await f.run(); assert.deepEqual(f.rows, []); assert.equal(f.sync.state(key), '');
});

test('repeated failure is told once, stops by itself, and the button clears it', async () => {
  const f = scheduler(['failed']); f.sync.queue(f.captured(), {due: true}); await f.run(10);
  assert.equal(f.calls.length, 3); assert.deepEqual(f.told, ['failed']); assert.equal(f.sync.state(key), 'failed'); assert.equal(f.rows[0].due, true);
  f.sync.settled(f.captured(), 'updated'); assert.equal(f.sync.state(key), 'synced'); assert.equal(f.rows[0].due, false);
  f.sync.queue(f.captured()); f.sync.dispose(); assert.equal(f.timers.length, 0);
});

// ---- index.js wiring ----
const source = await readFile(new URL('../index.js', import.meta.url), 'utf8');
function host({linked = true, busy = false, autoText = false} = {}) {
  const trace = [], prompts = [], toasts = [];
  const bridge = {linkAvailable: () => linked, linkStatus: async () => null};
  const c = vm.createContext({trace, prompts, toasts, formatReadLabel, reader: {readSpansOf: () => []}, COREAD_AUTO_GAP: 500, Number, Date,
    focusClockBlockExit: () => false, readerLog: null, focusClockCancelEntry() {}, focusClockPauseForReadingExit() {},
    coreadMemoryWrites: busy ? 1 : 0, coreadIdentitySwitchBusy: false, coreadDistilling: false, coreadAutoTextInFlight: false, coreadOpenRequestId: 0,
    coreadStopDialog() {}, readerProactive: null, coreadStopAssistant() {}, coreadClearPendingChatImages() {}, coreadComicStop() {}, coreadComicVisionAbort: null, coreadComicVisionBusy: false,
    coreadAssistantConfig: () => ({historyMode: 'session'}), coreadStoreAssistantHistory: async () => {}, coreadSaveProgress: () => trace.push('saved'), coreadFlushSave: () => {},
    unmountReaderPortal: () => trace.push('unmounted'), renderModal: () => trace.push('rendered'), rerenderMoreIfOpen: () => trace.push('rerender'),
    readerView: {bookId: 'book', companionScope: 'scope', chapterIndex: 2, returnTab: 'coread'}, readerContentCache: {bookId: 'book', chapters: []}, readerDialog: {bookId: 'book'}, activeTab: 'coread',
    coreadCompanionCharacter: () => c.readerView ? {avatar: 'Char.png'} : null, coreadPersona: () => ({key: 'Persona.png'}), coreadCompanionSession: () => null,
    coreadCurrentReadBoundarySync: id => { trace.push(['boundary', id, !!c.readerView]); return {bookId: id, readTo: 300, chapterIndex: 2, progress: 30, exact: true}; },
    coreadBookMeta: () => ({mode: 'text'}), yimuCompanionBridge: bridge, nowMs: () => 1000,
    dialogBusy: false, document: {}, setTimeout, clearTimeout, saveSettings() {}, coreadYimuState: () => ({story: null}), coread: () => ({}),
    runLink: async (given, captured, ui) => { trace.push(['run', given === bridge, captured]); return c.next?.(ui); },
    coreadPromptText: async (...args) => { prompts.push(args); return '记一笔'; }, confirmDialog: async (...args) => { prompts.push(args); return true; },
    toast: (...args) => toasts.push(args),
    coreadMemory: () => ({autoDistillText: autoText}), coreadDialogBucket: id => `scope::${id}`,
    coreadDistillReadText: async (m, options) => { trace.push(['distill', options.maxBatches, !!c.readerView]); return {ok: true, made: 1}; }});
  c.readerDialog.loaded = true; c.readerDialog.bucket = 'scope::book';
  c.reader.createLinkSync = () => ({queue: captured => trace.push(['offer', true, captured]), settled: (captured, result) => trace.push(['settled', result]), state: () => ''});
  vm.runInContext(['coreadCloseReader', 'coreadCaptureLink', 'coreadLinkSyncer', 'coreadLinkQueue', 'coreadRunLink'].map(section).join('\n'), c);   // the second section carries `let coreadLinkState`
  return {c, trace, prompts, toasts};
}
const settle = () => new Promise(resolve => setImmediate(resolve));
const expected = {selection: {key: 'scope::book', bookId: 'book', scope: 'scope', persona: 'Persona.png', avatar: 'Char.png'}, confirmedReadTo: 300, readLabel: '第3章 · 30%'};

test('the reader records who, which book and how far before it tears down, and queues the update only after the UI has closed', async () => {
  const {c, trace} = host();
  c.coreadCloseReader();
  assert.equal(c.readerView, null); assert.equal(c.readerContentCache, null);
  assert.deepEqual(JSON.parse(JSON.stringify(trace)), ['saved', ['boundary', 'book', true], 'unmounted', 'rendered'], 'the position is taken while the reader is still open; nothing waits on the close');
  await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(trace)).at(-1), ['offer', true, expected], 'the update is queued after the modal is repainted');
  assert.ok(!trace.some(step => step[0] === 'distill'), 'with 边读边总结 off nothing is summarised at close');
  const on = host({autoText: true}); on.c.coreadCloseReader(); await settle(); await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(on.trace)).slice(-2), [['distill', 1, false], ['offer', true, expected]], 'with it on: the tail of the read text is summarised first (one batch, after the UI closed), then the offer');
  assert.equal(on.toasts.length, 1);
});

test('the memory page button hands the dialog texts to the reader popup and failures to a toast, and never throws', async () => {
  const {c, prompts, toasts, trace} = host();
  c.next = async ui => {
    const note = await ui.ask({title: '更新关联伴读', body: '正文', placeholder: '这次发生了什么（可不填）', okButton: '更新', cancelButton: '先不用'});
    await ui.confirm({title: '关联伴读', body: '确认', okButton: '关联', cancelButton: '取消'});
    ui.notify('没更新成功，请稍后再试', 'warning'); ui.notify('默认类型');
    return note;
  };
  assert.equal(await c.coreadRunLink(expected), '记一笔');
  assert.deepEqual(JSON.parse(JSON.stringify(prompts)), [['更新关联伴读', '正文', '', {okButton: '更新', cancelButton: '先不用', placeholder: '这次发生了什么（可不填）'}],
    ['关联伴读', '确认', {okButton: '关联', cancelButton: '取消'}]]);
  assert.deepEqual(JSON.parse(JSON.stringify(toasts)), [['没更新成功，请稍后再试', 'warning'], ['默认类型', 'info']]);
  c.next = async () => { throw Error('bridge exploded'); };
  assert.equal(await c.coreadRunLink(expected), 'failed');
  c.next = async () => 'linked';
  assert.equal(await c.coreadRunLink(expected), 'linked');
  assert.deepEqual(JSON.parse(JSON.stringify(trace.slice(-3, -1))), [['run', true, expected], ['settled', 'linked']]); assert.equal(trace.at(-1), 'rerender', 'the memory page button refreshes its 已关联 state');
});

test('nothing is captured or offered when Yimu is not attached, the companion is unknown or the reader refuses to close', async () => {
  let h = host({linked: false}); h.c.coreadCloseReader(); await settle();
  assert.equal(h.c.readerView, null); assert.ok(!h.trace.some(step => Array.isArray(step)), 'no boundary read and no offer');
  h = host({busy: true}); h.c.coreadCloseReader(); await settle();
  assert.notEqual(h.c.readerView, null); assert.deepEqual(h.trace, []); assert.equal(h.toasts.length, 1);
  h = host(); h.c.coreadPersona = () => null;
  assert.equal(h.c.coreadCaptureLink(), null);
  h = host(); h.c.readerView.companionScope = '';
  assert.equal(h.c.coreadCaptureLink(), null, 'an archive without a companion session has no identity to link');
  h = host(); h.c.coreadCurrentReadBoundarySync = id => ({bookId: id, readTo: null});
  assert.equal(h.c.coreadCaptureLink(), null, 'an unknown position is never guessed');
  h = host(); h.c.coreadBookMeta = () => ({mode: 'comic'});
  assert.equal(h.c.coreadCaptureLink().readLabel, '第3页 · 30%');
});

test('the input popup takes custom buttons and a placeholder without changing its other callers', () => {
  const body = section('coreadPromptText');
  assert.match(body, /async function coreadPromptText\(title, label, defaultValue = '', \{ okButton = '确定', cancelButton = '取消', placeholder = '' \} = \{\}\)/);
  assert.match(body, /new Popup\(header, context\.POPUP_TYPE\.INPUT, String\(defaultValue \|\| ''\), \{ okButton, cancelButton \}\)/);
  assert.match(body, /if \(placeholder && popup\.mainInput\) popup\.mainInput\.placeholder = placeholder;/);
  assert.match(source, /if \(linkCapture\) void tail\.then\(\(\) => coreadLinkQueue\(linkCapture\)\);/);
  assert.match(source, /readDictionary: bound => coreadDictFor\(bound\),/);
});

test('runLink is what the memory page button runs: one confirmation to link, the update dialog once linked', async () => {
  const f = fixture(), confirms = [];
  f.ui.confirm = async prompt => { confirms.push(prompt); return true; };
  assert.equal(await runLink(f.bridge, f.captured(), f.ui), 'linked');
  assert.deepEqual(confirms, [{title: '关联伴读', okButton: '关联', cancelButton: '取消', body: '把《合成书》读到 第3章 · 30% 的共读记忆关联到当前故事？'}]);
  assert.equal(f.yimu.updates[0].confirmedLocalOwnership, true, 'the single confirmation carries the ownership consent');
  assert.deepEqual(f.toasts.at(-1), ['已关联。之后的共读记忆会自动更新到这个故事。', 'success']);
  assert.equal(await runLink(f.bridge, f.captured(), f.ui), 'updated'); assert.equal(confirms.length, 1); assert.equal(f.asked.length, 1);
  f.record.slices = [];
  f.yimu.stored = null; assert.equal(await runLink(f.bridge, f.captured(), f.ui), 'unreadable'); assert.deepEqual(f.toasts.at(-1), [LINK_TEXT.nothing, 'info']);
});
