import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import * as reader from '../qianmu-reader.js';
import { stripDialogQuotes } from '../qianmu-storyboard-utils.js';
import { isSpokenMemory, memoryPlace } from '../features/reader/qianmu-reader-memory-context.js';
import { storyboardFunctionSource as section } from './helpers/storyboard-form-fixture.mjs';

const chapters = [['雨夜', 100], ['', 100], ['站台', 100]].map(([title, n]) => ({ title, content: '字'.repeat(n) }));
const projection = reader.createProjection(chapters);
const slice = (id, source, provenance, extra = {}) => reader.normalizeCoreadSlice({ id, src: source === 'book' ? 'text' : source, summary: `${id}的内容`, keywords: ['车站'], ts: 1, ...extra, provenance: { source, readTo: 50, ...provenance } });
const talk = (id, from, to, extra = {}, provenance = {}) => slice(id, 'dialog', { dialogFrom: from, dialogTo: to, dialogMessageIds: Array.from({ length: to - from + 1 }, (_, i) => `m${from + i}`), ...provenance }, extra);
const messages = (n) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, role: i % 2 ? 'friend' : 'user', text: `话${i}` }));

test('the window is the words sent with the reply: before the pending messages, at most the chosen count', () => {
  const list = [...messages(6), { id: 'p1', role: 'user', text: '问' }, { id: 'p2', role: 'user', text: '再问' }];
  const spoken = reader.spokenWindow(list, 3);
  assert.equal(spoken.from, 3); assert.deepEqual(spoken.history.map((m) => m.id), ['m3', 'm4', 'm5']);
  assert.ok(spoken.ids.has('p2')); assert.equal(reader.spokenWindow([], 5).from, 0); assert.equal(reader.spokenWindow(null, 0).length, 0);
});

test('only a conversation memory wholly inside the window is dropped', () => {
  const spoken = reader.spokenWindow(messages(10), 6), inside = (s) => isSpokenMemory(s, spoken);   // m4–m9
  assert.equal(inside(talk('a', 4, 9)), true); assert.equal(inside(talk('b', 3, 6)), false, 'one line is already out');
  assert.equal(inside(talk('c', 4, 10)), false); assert.equal(inside(talk('d', 4, 6, { edited: true })), false, 'the reader changed it');
  assert.equal(inside(talk('e', 4, 6, {}, { dialogArchived: true })), false); assert.equal(inside(talk('f', 4, 6, {}, { dialogMessageIds: ['gone'] })), false, 'the words were replaced');
  assert.equal(inside(slice('g', 'book', { charFrom: 4, charTo: 9 })), false); assert.equal(inside(slice('h', 'mixed', { sources: ['dialog', 'book'], dialogFrom: 4, dialogTo: 6 })), false);
  assert.equal(isSpokenMemory(talk('a', 4, 9), null), false);
  const stage = reader.buildCoreadStage([talk('p', 4, 5), talk('q', 6, 7)], { summary: 's' }, { id: 'st' }); assert.equal(inside(stage), true);
  assert.equal(inside(reader.buildCoreadStage([talk('p', 2, 3), talk('q', 4, 7)], { summary: 's' }, { id: 'st' })), false);
});

test('places come from character positions, so an edited table of contents cannot mislabel them', () => {
  const at = (s, extra) => memoryPlace(s, { projection, ...extra });
  assert.equal(at(slice('a', 'book', { charFrom: 0, charTo: 100, chapterFrom: 2, chapterTo: 2 })), '雨夜');
  assert.equal(at(slice('b', 'book', { charFrom: 50, charTo: 250 })), '雨夜 到 站台'); assert.equal(at(slice('c', 'book', { charFrom: 120, charTo: 180 })), '第 2 章');
  assert.equal(at(talk('d', 0, 1, {}, { readTo: 230 })), '读到 站台 时'); assert.equal(at(talk('d', 0, 1, {}, { readTo: 0 })), '读到 雨夜 时');
  assert.equal(at(slice('e', 'book', { chapterFrom: 0, chapterTo: 1 }), { comic: true }), '第 1 页 到 第 2 页'); assert.equal(at(slice('f', 'mixed', {})), '');
  assert.equal(memoryPlace(talk('d', 0, 1), {}), '');
});

test('book and conversation are written apart, in reading and time order, with no empty heading', () => {
  const hits = [talk('后聊', 4, 5, { ts: 9 }, { createdAt: 9 }), slice('后文', 'book', { charFrom: 200, charTo: 260 }), talk('先聊', 0, 1, {}, { createdAt: 2 }), slice('前文', 'book', { charFrom: 0, charTo: 90 }), slice('旧', 'mixed', {})].map((s) => ({ slice: s }));
  const [book, dialog, other] = reader.memorySections(hits, { projection });
  assert.match(book, /^【书里读到的.*\n1\. 〔雨夜〕前文的内容\n2\. 〔站台〕后文的内容$/); assert.match(dialog, /^【你们以前聊过的.*\n1\. 〔读到 雨夜 时〕先聊的内容\n2\. .*后聊的内容$/);
  assert.match(other, /^【其他记忆.*\n1\. 旧的内容$/);
  assert.equal(reader.memorySections(hits.slice(1, 2), { projection }).length, 1); assert.deepEqual(reader.memorySections([], {}), []);
});

// 真实的 coreadGenerateReply → buildCompanionContext → 发给模型的提示词
function replyFixture({ slices, count, notes = [], away = 0, shelf = [], archives = {} }) {
  const sent = [], view = { bookId: 'book', chapterIndex: 2, offset: 50, companionScope: 'A', awayDays: away, sessionStart: 1000 };
  const dialog = { bucket: 'A::book', bookId: 'book', loaded: true, slices, stages: [], messages: [...messages(10), { id: 'p', role: 'user', text: '车站后来呢' }] };
  const memory = { recallScanMessages: 8, recentInject: 1, recallCount: 2, autoDistill: false };
  const c = vm.createContext({
    reader, console, MODULE_NAME: 'fixture', AbortController, setTimeout, stripDialogQuotes, readerView: view, readerDialog: dialog, dialogBusy: false, dialogAbort: null, dialogGenToken: 0, settings: {},
    document: { getElementById: () => null }, coreadDialogBucket: () => 'A::book', coreadMemory: () => memory, coread: () => ({ books: shelf }), readerChatSync: { get: async (key) => { if (archives[key] === 'bad') throw new Error('disk'); return archives[key]; } }, COREAD_DIALOG_OUTPUT_PROTOCOL: '',
    coreadCompanion: () => ({ recentDialogueCount: count, replyLinesMin: 1, replyLinesMax: 3, presets: [], visiblePercent: 15, visibleCharsBefore: 6000 }),
    coreadCompanionCharacter: () => ({ name: '友' }), coreadPersona: () => ({ key: 'u', name: '我' }), coreadResolveCompanionMacro: async (t) => t || '', coreadBookMeta: (id) => (id && id !== 'book' ? shelf.find((b) => b.id === id) : { title: '书', mode: 'text' }),
    readerContentCache: { bookId: 'book', chapters }, coreadProjectionOf: () => projection, coreadReadAt: () => 250, coreadReadMax: () => 250, coreadBoundaryAt: () => ({ bookId: 'book', readTo: 250 }), coreadKnowsAll: () => false,
    coreadChatCompanionWb: () => ({ worldBooks: [] }), cleanContextText: (t) => t, coreadSharedQueryVector: () => null, coreadEchoTick() {}, coreadPipelineFailed() {}, coreadReaderNotes: () => ({ notes }),
    coreadRetrieveHits: async (q, n, exclude, m, pool) => pool.filter((s) => !exclude.has(s.id)).slice(0, n).map((s) => ({ slice: s, hits: ['车站'], score: 1 })),
    yimuCompanionBridge: { consume: async () => ({ active: false, text: '' }) },
    companionCharName: () => '友', coreadUserName: () => '我', uid: (() => { let n = 0; return (p) => `${p}-${++n}`; })(), coreadSyncDialogButtons() {}, coreadPrepareStory() {}, renderReaderDialogMessages: () => '',
    applyQianmuIcons() {}, scrollDialogToBottom() {}, coreadComicConfig: () => ({}), blobStore: {}, parseCoreadDialogOutput: (t) => ({ lines: [t], reply: t, thought: '' }), coreadCleanThoughtText: (t) => t,
    coreadExplainError: (e) => e.message, refreshMoreIfRecords() {}, coreadDistill: async () => ({}), toast() {}, coreadSaveDialog: async () => true, confirmDialog: async () => true,
    callCoreadDialogModel: async (system, user) => { sent.push({ system, user }); return '嗯'; },
  });
  vm.runInContext(['lastFriendBatchRange', 'coreadGenerateReply', 'buildCompanionContext', 'coreadSafeSlices', 'coreadRecallPoolFor', 'coreadRecentSlices', 'coreadRecordInjection', 'coreadNormalizeSlices', 'coreadSeriesVolumes'].map(section).join('\n') + "\nvar coreadSeriesCache = { bucket: '', volumes: null };", c);
  c.coreadRecallSlices = (q, n, exclude, pool) => pool.filter((s) => (s.keywords || []).some((k) => q.includes(k))).slice(0, n).map((s) => ({ slice: s, hits: [], score: 1 }));
  return { c, dialog, sent };
}

test('the prompt really sent: words still in the conversation give their places to other memories', async () => {
  const slices = [talk('旧谈', 0, 3, {}, { createdAt: 1 }), talk('新谈', 4, 9, {}, { createdAt: 5 }), slice('书事', 'book', { charFrom: 0, charTo: 90, createdAt: 2 }, { coveredFrom: 0, coveredTo: 90 })];
  const near = replyFixture({ slices, count: 6 }); await near.c.coreadGenerateReply(false);
  const { system, user } = near.sent[0];
  assert.match(user, /【最近的对话】\n我：话4\n[\s\S]*友：话9\n/); assert.doesNotMatch(user, /话3/); assert.match(user, /车站后来呢/);
  assert.doesNotMatch(system, /新谈的内容/); assert.match(system, /【书里读到的[^\n]*\n1\. 〔雨夜〕书事的内容\n\n【你们以前聊过的[^\n]*\n1\. 〔读到 雨夜 时〕旧谈的内容/);
  assert.equal(near.dialog.lastInjected.flow.spoken, 1); assert.deepEqual(Array.from(near.dialog.lastInjected.items, (x) => x.id), ['书事', '旧谈']);
  const far = replyFixture({ slices, count: 2 }); await far.c.coreadGenerateReply(false);
  assert.match(far.sent[0].system, /新谈的内容/, 'once its words are out of the window the memory comes back'); assert.equal(far.dialog.lastInjected.flow.spoken, 0);
  const all = replyFixture({ slices: slices.slice(0, 2), count: 200 }); await all.c.coreadGenerateReply(false);
  assert.doesNotMatch(all.sent[0].system, /聊过的（|书里读到的（/, 'nothing left to carry: no empty heading');
});

const line = (id, from, to, extra = {}) => ({ id, kind: 'highlight', from, to, text: `${id}原文`, annotation: '', ...extra });

test('nearby highlights: never past the reading position, near ones first, notes preferred, written in book order', () => {
  const of = (notes, readTo = 250) => reader.nearbyNotes(notes, { projection, readTo, userName: '我' });
  const one = of([line('甲', 10, 20), line('后', 240, 251), line('未定位', null, null), { id: 'b', kind: 'bookmark', from: 30, text: '书签' }, line('乙', 210, 230, { annotation: ' 这里\n很妙 ' })]);
  assert.equal(one.count, 2); assert.equal(one.text.split('】\n')[1], '1. 〔雨夜〕原文：甲原文\n2. 〔站台〕原文：乙原文\n   我写的批注：这里 很妙');
  const many = of([line('批', 1, 5, { annotation: '想法' }), ...Array.from({ length: 8 }, (_, i) => line(`n${i}`, 100 + i * 10, 105 + i * 10))]);
  assert.equal(many.count, 5); assert.match(many.text, /批原文[\s\S]*n4[\s\S]*n7/); assert.doesNotMatch(many.text, /n3原文/);
  assert.equal(of([line('远', 0, 5)], 7000).count, 0, 'too far back'); assert.deepEqual(of([]), { text: '', count: 0 }); assert.equal(of(null).count, 0);
  assert.equal(of([line('图', 1, 9, { text: '⟦img:3⟧' })]).count, 0); assert.match(of([line('长', 1, 200, { text: '字'.repeat(500) })]).text, /原文：字{200}…$/);
});

test('the prompt really sent carries nearby highlights before the current passage, and none from later pages', async () => {
  const e = replyFixture({ slices: [], count: 20, notes: [line('甲', 210, 220, { annotation: '舍不得' }), line('后文', 260, 270)] }); await e.c.coreadGenerateReply(false);
  assert.match(e.sent[0].system, /【我在附近划过的句子[^\n]*\n1\. 〔站台〕原文：甲原文\n   我写的批注：舍不得\n\n【当前读到的段落/); assert.doesNotMatch(e.sent[0].system, /后文原文/);
  assert.equal(e.dialog.lastInjected.flow.notes, 1);
  const none = replyFixture({ slices: [], count: 20 }); await none.c.coreadGenerateReply(false); assert.doesNotMatch(none.sent[0].system, /划过的句子/);
});

test('after days away the first prompt says so, the next one does not', async () => {
  const e = replyFixture({ slices: [], count: 20, away: 6 }); await e.c.coreadGenerateReply(false);
  e.dialog.messages.push({ id: 'p9', role: 'user', text: '再问' }); await e.c.coreadGenerateReply(false);
  assert.match(e.sent[0].system, /已有 6 天[^\n]*\n\n【当前读到的段落/); assert.doesNotMatch(e.sent[1].system, /隔了些日子/);
});

test('a later volume carries what was read and said in earlier ones, up to where each was read', async () => {
  const shelf = [{ id: 'v1', title: '山中来信1', readMax: 200 }, { id: 'v2', title: '山中来信2', readMax: 90 }, { id: 'book', title: '山中来信3' }, { id: 'v4', title: '山中来信4', readMax: 300 }, { id: 'x', title: '别的书', readMax: 300 }];
  const part = (id, from, to) => slice(id, 'book', { charFrom: from, charTo: to }, { coveredFrom: from, coveredTo: to, keywords: [] });
  const archives = { 'A::v1': { slices: [part('一头', 0, 90), part('一尾', 90, 200), talk('一谈', 0, 3, {}, { readTo: 100 })] }, 'A::v2': { slices: [part('二头', 0, 80), part('二后', 80, 300)] }, 'A::v4': { slices: [part('四', 0, 90)] }, 'A::x': { slices: [part('别', 0, 90)] }, 'B::v1': { slices: [part('旁人', 0, 90)] } };
  const e = replyFixture({ slices: [], count: 20, shelf, archives }); await e.c.coreadGenerateReply(false); const { system } = e.sent[0];
  assert.match(system, /【同系列前几卷的内容[^\n]*\n1\. 〔《山中来信1》〕一尾的内容\n2\. 〔《山中来信2》〕二头的内容\n\n【读前几卷时你们聊过的[^\n]*\n1\. 〔《山中来信1》〕一谈的内容/);
  assert.doesNotMatch(system, /二后|四的|别的内容|旁人/); assert.equal(e.dialog.lastInjected.flow.series, 3);
  const broken = replyFixture({ slices: [], count: 20, shelf, archives: { ...archives, 'A::v1': 'bad' } }); const warn = console.warn; console.warn = () => {};
  try { await broken.c.coreadGenerateReply(false); } finally { console.warn = warn; }
  assert.match(broken.sent[0].system, /二头的内容/, 'one unreadable archive does not stop the reply'); assert.doesNotMatch(broken.sent[0].system, /一尾/);
  const alone = replyFixture({ slices: [], count: 20, shelf: shelf.slice(2, 3) }); await alone.c.coreadGenerateReply(false); assert.doesNotMatch(alone.sent[0].system, /前几卷/);
});
