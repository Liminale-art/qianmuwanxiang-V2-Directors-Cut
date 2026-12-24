import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import * as reader from '../qianmu-reader.js';
import { stripDialogQuotes } from '../qianmu-storyboard-utils.js';
import { createChatRingtone } from '../features/chat/qianmu-chat-ringtone.js';
import { storyboardFunctionSource as section } from './helpers/storyboard-form-fixture.mjs';

const MIN = 60000, on = { ...reader.normalizeProactive({ enabled: true }) };

test('主动开口默认关；打开后两种时机都开、间隔 15 分钟、不响铃；坏值归回默认', () => {
  assert.deepEqual(reader.normalizeProactive(), { enabled: false, chapterEnd: true, pause: true, gapMinutes: 15, sound: '', volume: 80 });
  assert.deepEqual(reader.normalizeProactive({ enabled: true, pause: false, gapMinutes: '', sound: 'javascript:x', volume: 999 }), { enabled: true, chapterEnd: true, pause: false, gapMinutes: 15, sound: '', volume: 100 });
  assert.equal(reader.normalizeProactive({ gapMinutes: 0 }).gapMinutes, 1); assert.equal(reader.normalizeProactive({ sound: 'preset:line-default' }).sound, 'preset:line-default');
});

test('间隔按最后一条对话算，没聊过不用等', () => {
  assert.equal(reader.proactiveWait(on, [], 1e9), 0);
  assert.equal(reader.proactiveWait(on, [{ ts: 1e9 - 5 * MIN }, { ts: 0 }], 1e9), 10 * MIN);
  assert.equal(reader.proactiveWait(on, [{ ts: 1e9 - 15 * MIN }], 1e9), 0);
});

const book = (sizes, extra = {}) => { const chapters = sizes.map((n, i) => ({ title: `第${i + 1}章`, content: '字'.repeat(n) })); return { chapters, projection: reader.createProjection(chapters), ...extra }; };
const at = (ch, off, endCh = ch, end = off) => ({ start: { ch, off }, end: { ch: endCh, off: end } });

test('顺着翻过章末才算读完一章；跳目录、往回翻、短扉页不算', () => {
  const cache = book([1000, 1000, 50, 1000]);
  assert.deepEqual(reader.finishedChapter({ cache, prev: { ch: 0, seenCh: 0, seenTo: 1000 }, loc: at(1, 0, 1, 300) }), { index: 0, label: '第1章', last: false });
  assert.equal(reader.finishedChapter({ cache, prev: { ch: 0, seenCh: 0, seenTo: 400 }, loc: at(1, 0) }), null, '没看到章末就跳走');
  assert.equal(reader.finishedChapter({ cache, prev: { ch: 0, seenCh: 0, seenTo: 1000 }, loc: at(3, 0) }), null, '跳过了中间的章');
  assert.equal(reader.finishedChapter({ cache, prev: { ch: 1, seenCh: 1, seenTo: 1000 }, loc: at(0, 0) }), null);
  assert.equal(reader.finishedChapter({ cache, prev: { ch: 2, seenCh: 2, seenTo: 50 }, loc: at(3, 0) }), null, '扉页');
  assert.equal(reader.finishedChapter({ cache, prev: { ch: 0 }, loc: at(1, 0) }), null, '刚打开书');
  assert.deepEqual(reader.finishedChapter({ cache, prev: { ch: 3, seenCh: 3, seenTo: 600 }, loc: at(3, 700, 3, 1000) }), { index: 3, label: '', last: true });
  assert.equal(reader.finishedChapter({ cache, prev: { ch: 3, seenCh: 3, seenTo: 1000 }, loc: at(3, 600, 3, 1000) }), null, '已经到过末尾');
});

test('漫画按目录里的话分章，没有目录只认整本读完', () => {
  const pages = Array(30).fill(10), units = pages.map(() => ({ kind: 'toc' }));
  const cache = book(pages, { units, toc: [{ label: '第一话', unit: 0 }, { label: '第二话', unit: 12 }] });
  const turn = (c, from, to) => reader.finishedChapter({ cache: c, comic: true, prev: { ch: from, seenCh: from, seenTo: 10 }, loc: at(to, 0, to, 10) });
  assert.deepEqual(turn(cache, 11, 12), { index: 11, label: '第一话', last: false });
  assert.equal(turn(cache, 5, 6), null); assert.equal(turn(book(pages), 11, 12), null);
  assert.equal(turn(cache, 28, 29).last, true);
});

function clock({ config = on, state = 'yes', messages = [] } = {}) {
  const e = { t: 1e9, timers: new Map(), spoke: [], config, state, messages }; let id = 0;
  e.p = reader.createProactive({ config: () => e.config, messages: () => e.messages, ready: () => e.state, speak: (o) => { e.spoke.push(o); e.messages.push({ ts: e.t }); },
    now: () => e.t, setTimer: (fn, ms) => { e.timers.set(++id, { fn, at: e.t + ms }); return id; }, clearTimer: (k) => e.timers.delete(k) });
  e.run = (ms) => { const end = e.t + ms; for (;;) { const next = [...e.timers].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; e.timers.delete(next[0]); e.t = next[1].at; next[1].fn(); } e.t = end; };
  return e;
}

test('停在同一页只开口一次，翻页后重新算；间隔没到就等到够', () => {
  const e = clock();
  e.p.moved(); e.run(2 * MIN); e.p.moved(); e.run(2 * MIN); assert.equal(e.spoke.length, 0, '一直在翻页');
  e.run(MIN); assert.equal(e.spoke.length, 1); assert.equal(e.spoke[0].kind, 'pause');
  e.run(120 * MIN); assert.equal(e.spoke.length, 1, '人离开了也不会一直说');
  e.messages.push({ ts: e.t }); e.p.moved(); e.run(14 * MIN); assert.equal(e.spoke.length, 1); e.run(2 * MIN); assert.equal(e.spoke.length, 2);
  assert.notEqual(e.spoke[0].id, e.spoke[1].id);
});

test('读完一章稍等再开口，同一章只算一次；正忙时停留会往后等，关掉就不说', () => {
  const chapter = { index: 0, label: '第1章', last: false };
  const e = clock(); e.p.moved(chapter); e.run(6000); assert.deepEqual([e.spoke.length, e.spoke[0].kind, e.spoke[0].label], [1, 'chapter', '第1章']);
  e.messages.length = 0; e.p.moved(chapter); e.run(6000); assert.equal(e.spoke.length, 1);
  const busy = clock({ state: 'later' }); busy.p.moved(); busy.run(4 * MIN); assert.equal(busy.spoke.length, 0); busy.state = 'yes'; busy.run(3 * MIN); assert.equal(busy.spoke.length, 1);
  for (const config of [{ ...on, enabled: false }, { ...on, pause: false, chapterEnd: false }]) { const off = clock({ config }); off.p.moved(chapter); off.run(60 * MIN); assert.equal(off.spoke.length, 0); }
  const closed = clock(); closed.p.moved(chapter); closed.p.stop(); closed.run(60 * MIN); assert.equal(closed.spoke.length, 0);
});

// 真实的 coreadGenerateReply
function replyFixture(messages, { model = async () => '你看那盏灯\n一直没灭' } = {}) {
  const e = { toasts: [], prompts: [], spoke: 0, model }, view = { bookId: 'book' };
  const dialog = e.dialog = { bucket: 'A', bookId: 'book', loaded: true, slices: [], messages };
  const c = e.c = vm.createContext({ reader, console: { warn() {} }, MODULE_NAME: 'fixture', AbortController, setTimeout, stripDialogQuotes,
    readerView: view, readerDialog: dialog, dialogBusy: false, dialogAuto: false, dialogAbort: null, dialogGenToken: 0, settings: {}, document: { getElementById: () => null, querySelector: () => null },
    coreadDialogBucket: () => 'A', coreadMemory: () => ({}), coreadCompanion: () => ({ recentDialogueCount: 20, replyLinesMin: 1, replyLinesMax: 3 }),
    buildCompanionContext: async () => { e.during?.(); return { systemPrompt: 'SYS' }; }, companionCharName: () => '友', coreadUserName: () => '我', uid: (() => { let n = 0; return () => `n${++n}`; })(),
    coreadSyncDialogButtons() {}, coreadPrepareStory() {}, renderReaderDialogMessages: () => '', applyQianmuIcons() {}, scrollDialogToBottom() {}, coreadBookMeta: () => ({ mode: 'text' }), blobStore: {},
    parseCoreadDialogOutput: (t) => ({ lines: String(t).split('\n').filter(Boolean), reply: String(t), thought: '' }), coreadCleanThoughtText: (t) => t, coreadExplainError: (x) => x.message,
    toast: (m, l) => e.toasts.push([m, l]), coreadSaveDialog: async () => true, coreadFriendSpoke: () => { e.spoke++; }, confirmDialog: async () => true,
    callCoreadDialogModel: async (s, user) => { e.prompts.push(user); return e.model(); } });
  vm.runInContext(['lastFriendBatchRange', 'coreadGenerateReply', 'coreadStopDialog'].map(section).join('\n'), c);
  return e;
}
const opener = { id: 'o1', kind: 'chapter', label: '第三章', last: false };

test('没有用户的话也能开口；这一批自成一批，重新生成不会带走上一批回复', async () => {
  const e = replyFixture([{ id: 'u', role: 'user', text: '嗯' }, { id: 'f', role: 'friend', text: '旧回复' }]);
  await e.c.coreadGenerateReply(false, opener);
  assert.deepEqual(e.dialog.messages.map((m) => m.text), ['嗯', '旧回复', '你看那盏灯', '一直没灭']); assert.equal(e.spoke, 1);
  assert.match(e.prompts[0], /我刚读完「第三章」，还没说话。这次由你先开口/); assert.doesNotMatch(e.prompts[0], /刚说（/);
  e.model = async () => '换一句';
  await e.c.coreadGenerateReply(true);
  assert.deepEqual(e.dialog.messages.map((m) => m.text), ['嗯', '旧回复', '换一句']); assert.match(e.prompts[1], /这次由你先开口/); assert.equal(e.spoke, 1);
  assert.equal(e.dialog.messages[2].opener.id, 'o1');
});

test('组装期间用户先说了话就作罢；失败只提示一次并停用到下次打开；空回复不冒充说话', async () => {
  const raced = replyFixture([]); raced.during = () => raced.dialog.messages.push({ id: 'u', role: 'user', text: '在吗' });
  await raced.c.coreadGenerateReply(false, opener); assert.equal(raced.prompts.length, 0); assert.equal(raced.c.dialogBusy, false);
  for (const model of [async () => { throw new Error('HTTP 500'); }, async () => '']) {
    const e = replyFixture([], { model }); await e.c.coreadGenerateReply(false, opener);
    assert.equal(e.dialog.messages.length, 0); assert.equal(e.toasts.length, 1); assert.match(e.toasts[0][0], /主动对话失败/); assert.equal(e.c.readerView.proactiveOff, true); assert.equal(e.spoke, 0); assert.equal(e.c.dialogAuto, false);
  }
});

test('设定卡：关着只有总开关；名字转义；选中的铃声已移除时回到不响；改动写回夹好的值', () => {
  const esc = (v) => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'), toggle = (cls, v) => `[${cls}:${v}]`;
  const off = reader.renderProactiveCard(reader.normalizeProactive(), {}, toggle, esc); assert.match(off, /proactive-enabled:false/); assert.doesNotMatch(off, /读完一章|<select/);
  const html = reader.renderProactiveCard({ ...on, sound: 'local:a' }, { presets: [{ group: 'G', id: 'p1', label: '叮' }], localSounds: [{ id: 'a', name: '<x>' }] }, toggle, esc);
  assert.match(html, /value="local:a" selected>&lt;x></); assert.match(html, /value="preset:p1">叮/); assert.match(html, /value="15"/);
  const target = { value: '9999', classList: { contains: (n) => n === 'sd-reader-proactive-gapMinutes' } };
  const change = reader.readProactiveField(target, on); assert.equal(change.key, 'gapMinutes'); assert.equal(change.config.gapMinutes, 1440); assert.equal(target.value, '1440');
  assert.equal(reader.readProactiveField({ classList: { contains: () => false } }, on), null);
});

test('借用铃声库响一声，不碰聊天通知自己的选择', async () => {
  const settings = {}, played = [];
  const ring = createChatRingtone({ getOwner: () => settings, save() {}, getContext: () => ({}), resolveNamespace: () => 'ns', document: { querySelectorAll: () => [] }, window: {}, indexedDB: null, AudioContext: null,
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} }, Audio: class { constructor(url) { this.url = url; this.paused = true; } addEventListener() {} pause() {} async play() { played.push([this.url, this.volume]); this.paused = false; } } });
  const before = JSON.stringify(ring.state());
  assert.equal(await ring.playChoice('preset:line-crystal', 50), true); assert.match(played[0][0], /line-crystal\.mp3$/); assert.equal(played[0][1], 0.5);
  for (const bad of ['', 'preset:none', 'local:none', 'url']) assert.equal(await ring.playChoice(bad, 50), false);
  assert.equal(played.length, 1); assert.equal(JSON.stringify(ring.state()), before);
});
