// 书架跟随 ST 账户：整份设置被旧的一份盖回去时，书、系列、合集不丢；主动删的不回来。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createReaderShelfSync, READER_SHELF_SLOT, shelfEntryFromRecord, strayBookIds } from '../features/reader/qianmu-reader-shelf-sync.js';
import { detectSeries, shelveSeries } from '../features/reader/qianmu-reader-series.js';

let clock = 1000;
const tick = () => ++clock;
function fakeAccount() {
  const slots = new Map(); let n = 0;
  return { slots, writes: 0, beforeWrite: null,
    async read(slot) { const e = slots.get(slot); return e ? { exists: true, value: structuredClone(e.value), fingerprint: e.fingerprint } : { exists: false }; },
    async write(slot, value, { expectedFingerprint } = {}) {
      const hook = this.beforeWrite; this.beforeWrite = null; if (hook) await hook();
      const e = slots.get(slot);
      if ((expectedFingerprint ?? null) !== (e ? e.fingerprint : null)) throw new Error('conflict');
      slots.set(slot, { value: structuredClone(value), fingerprint: `f${++n}` }); this.writes++;
    } };
}
// 服务器上的 settings.json：整份读、整份写。page() 是一台设备载入一次页面。
function server() {
  const account = fakeAccount(), host = { account, file: { books: [], collections: [] } };
  host.page = ({ keepPlace } = {}) => {
    const p = { coread: structuredClone(host.file), changed: 0, saves: 0 };
    p.sync = createReaderShelfSync({ getCoread: () => p.coread, save: () => p.save(), onChanged: () => { p.changed++; }, keepPlace, storageFactory: async () => account, isConfigured: () => true, now: tick, schedule: () => 0, cancel: () => {} });
    p.sync.adopt(p.coread);
    p.save = () => { p.saves++; p.sync.notice(); host.file = JSON.parse(JSON.stringify(p.coread)); };
    p.edit = async work => { work(p.coread); p.sync.notice(); await Promise.resolve(); p.save(); await Promise.resolve(); };
    return p;
  };
  return host;
}
const book = (id, title, extra = {}) => ({ id, title, author: '', addedAt: tick(), lastReadAt: 0, tags: [], progress: 0, lastChapterIndex: 0, lastOffset: 0, mode: 'text', projSig: 's', ...extra });
const ids = c => c.books.map(b => b.id).sort();
const colOf = (c, name) => c.collections.find(col => col.name === name)?.bookIds.slice().sort();

test('手机上早先打开的页面一存，电脑新导入的系列与合集不会丢', async () => {
  const s = server(); s.file.books.push(book('old', '旧书'));
  const phone = s.page(), pc = s.page();
  await phone.sync.run();
  await pc.edit(c => { c.books.unshift(book('v1', '某漫画 第1卷', { mode: 'comic' }), book('v2', '某漫画 第2卷', { mode: 'comic' })); c.collections.push({ id: 'k', name: '合集甲', bookIds: ['old'], createdAt: tick(), updatedAt: clock }); });
  await pc.sync.run();
  phone.save();   // 旧页面整份写回
  assert.deepEqual(ids(s.file), ['old'], '设置确实被冲掉了');
  const again = s.page(); await again.sync.run();
  assert.deepEqual(ids(again.coread), ['old', 'v1', 'v2']); assert.deepEqual(colOf(again.coread, '合集甲'), ['old']);
  assert.equal(shelveSeries(again.coread.books, detectSeries(again.coread.books)).filter(item => item.series)[0].series.books.length, 2);
  assert.deepEqual(ids(s.file), ['old', 'v1', 'v2'], '补回来的也写回了设置');
  await phone.sync.run(); assert.deepEqual(ids(phone.coread), ['old', 'v1', 'v2'], '旧页面自己也补齐'); assert.equal(phone.changed, 1);
});

test('删掉的书与解散的合集在另一台也没了，不会被旧设置带回来', async () => {
  const s = server(); s.file = { books: [book('a', '甲'), book('b', '乙')], collections: [{ id: 'k', name: '合集', bookIds: ['a', 'b'], createdAt: 1, updatedAt: 1 }] };
  const phone = s.page(), pc = s.page(); await phone.sync.run(); await pc.sync.run();
  await pc.edit(c => { c.collections = []; c.books = c.books.filter(b => b.id !== 'a'); }); await pc.sync.run();
  phone.save(); await phone.sync.run();
  assert.deepEqual(ids(phone.coread), ['b']); assert.deepEqual(phone.coread.collections, []);
  const fresh = s.page(); await fresh.sync.run(); assert.deepEqual(ids(fresh.coread), ['b']);
  await fresh.edit(c => c.books.push(book('a', '甲', { addedAt: 1 }))); await fresh.sync.run(); await phone.sync.run();
  assert.deepEqual(ids(phone.coread), ['a', 'b'], '删过又从备份恢复的，算重新放上');
});

test('载入时就空着的书架不算清空：从账户补回，也不留删除记录', async () => {
  const s = server(); s.file.books = [book('a', '甲')];
  await s.page().sync.run(); s.file = {};
  const p = s.page(); await p.sync.run();
  assert.deepEqual(ids(p.coread), ['a']); assert.deepEqual(s.account.slots.get(READER_SHELF_SLOT).value.goneBooks, {});
});

test('改名、标签、归类听较晚的；读位听较晚读的；条目原地改；开着的书不动读位', async () => {
  const s = server(); s.file = { books: [book('a', '甲')], collections: [] };
  const phone = s.page({ keepPlace: id => id === 'open' }), pc = s.page(); await phone.sync.run(); await pc.sync.run();
  await phone.edit(c => Object.assign(c.books[0], { lastReadAt: 500, lastChapterIndex: 7, progress: 40 })); await phone.sync.run();
  await pc.edit(c => { c.books[0].title = '甲（改）'; c.books[0].tags = ['好']; c.collections.push({ id: 'k', name: '新', bookIds: ['a'], createdAt: tick(), updatedAt: clock }); });
  await pc.sync.run();
  const held = phone.coread.books[0]; await phone.sync.run();
  assert.equal(phone.coread.books[0], held); assert.equal(held.title, '甲（改）'); assert.deepEqual(held.tags, ['好']); assert.equal(held.lastChapterIndex, 7);
  assert.equal(pc.coread.books[0].lastChapterIndex, 7); assert.deepEqual(colOf(phone.coread, '新'), ['a']);
  await pc.edit(c => c.books.push(book('open', '开着', { lastReadAt: 10, lastChapterIndex: 1 }))); await pc.sync.run(); await phone.sync.run();
  await pc.edit(c => Object.assign(c.books.find(b => b.id === 'open'), { lastReadAt: 900, lastChapterIndex: 9 })); await pc.sync.run(); await phone.sync.run();
  assert.equal(phone.coread.books.find(b => b.id === 'open').lastChapterIndex, 1);
});

test('没有变化不写账户；写时撞上别的设备就重读再合，两边的都在；冻结的旧笔记不外传', async () => {
  const s = server(); s.file.books = [book('a', '甲', { notes: [{ text: '私' }] })];
  const phone = s.page(), pc = s.page(); await phone.sync.run(); const n = s.account.writes; await phone.sync.run(); assert.equal(s.account.writes, n);
  assert.doesNotMatch(JSON.stringify(s.account.slots.get(READER_SHELF_SLOT).value), /私/); assert.equal(phone.coread.books[0].notes[0].text, '私');
  await pc.edit(c => c.books.push(book('p', '电脑'))); await phone.edit(c => c.books.push(book('m', '手机')));
  s.account.beforeWrite = () => phone.sync.run();
  await pc.sync.run(); await phone.sync.run();
  assert.deepEqual(ids(pc.coread), ['a', 'm', 'p']); assert.deepEqual(ids(phone.coread), ['a', 'm', 'p']);
});

test('同版合并读过的范围，保留跳过的缺口、独立的笔记数和新读位，换版清掉旧坐标', async () => {
  const s = server(); s.file.books.push(book('a','甲'));
  const pc = s.page(), phone = s.page();
  await pc.edit(c => Object.assign(c.books[0], { lastReadAt: 50, readMax: 300, readSpans: [[0,100],[200,300]], noteCount: 3, noteCountAt: 55 }));
  await phone.edit(c => Object.assign(c.books[0], { lastReadAt: 90, lastOffset: 20, readMax: 130, readSpans: [[100,130]], noteCount: 1, noteCountAt: 10 }));
  await pc.sync.run(); await phone.sync.run(); await pc.sync.run();
  for (const d of [pc, phone]) {
    const b = d.coread.books[0];
    assert.deepEqual(b.readSpans, [[0,130],[200,300]]);
    assert.deepEqual([b.lastOffset,b.readMax,b.noteCount], [20,300,3]);
  }
  await phone.edit(c => { c.books[0] = book('a','新版',{projSig:'next',readSpans:[[1,3]],readMax:3}); });
  await phone.sync.run(); await pc.sync.run();
  assert.deepEqual(pc.coread.books[0].readSpans, [[1,3]]);
  assert.equal(pc.coread.books[0].readMax,3);
});

test('书友档案、保留记忆、标签、主题与阅读目标逐项跟随账户，旧页不会恢复删除或带入接口和开关', async () => {
  const s=server(), a=s.page(), b=s.page(), old=s.page();
  await a.edit(c => Object.assign(c,{companionSessions:[{scope:'A',avatar:'a'}],retainedMemoryBooks:[{id:'r',title:'旧书'}],readerThemes:[{id:'night',name:'夜'}],
    readGoal:60, tagColors:{甲:'red'},memory:{apiKey:'PRIVATE'}, comic:{batchSummary:true}, page:'stats'}));
  await b.edit(c => Object.assign(c,{companionSessions:[{scope:'B',avatar:'b'}],readerRules:[{id:'rule'}],tagColors:{乙:'blue'},homeCards:[{id:'today'}]}));
  await a.sync.run(); await b.sync.run(); old.save();
  const fresh=s.page(); await fresh.sync.run();
  assert.deepEqual(fresh.coread.companionSessions.map(v=>v.scope).sort(),['A','B']);
  assert.deepEqual(fresh.coread.tagColors,{甲:'red',乙:'blue'});
  assert.equal(fresh.coread.retainedMemoryBooks[0].title,'旧书');
  assert.equal(fresh.coread.readGoal,60);
  assert.equal(fresh.coread.readerRules[0].id,'rule');
  assert.equal(fresh.coread.readerThemes[0].name,'夜');
  assert.doesNotMatch(JSON.stringify(s.account.slots.get(READER_SHELF_SLOT).value), /PRIVATE|batchSummary|stats/);
  await b.edit(c=>{ c.readerThemes=[]; c.retainedMemoryBooks=[]; delete c.tagColors.甲; c.readGoal=30; });
  await b.sync.run(); await a.sync.run();
  assert.deepEqual(a.coread.retainedMemoryBooks,[]); assert.deepEqual(a.coread.readerThemes,[]);
  assert.deepEqual(a.coread.tagColors,{乙:'blue'}); assert.equal(a.coread.readGoal,30);
});

test('书架写入期间本机继续修改，旧回执不能重置书名或排版', async () => {
  const s=server(), d=s.page();
  await d.edit(c=>{c.books=[book('a','甲')]; c.fontSizePx=18;});
  s.account.beforeWrite=()=>d.edit(c=>{c.books[0].title='新书名'; c.fontSizePx=24;});
  await d.sync.run(); assert.equal(d.coread.books[0].title,'新书名');
  await d.sync.run(); s.file={}; const fresh=s.page(); await fresh.sync.run();
  assert.equal(fresh.coread.books[0].title,'新书名');
  assert.equal(fresh.coread.fontSizePx,24);
});

test('本机有正文、书架上没有的书可以找回；删过的与只留记忆的不算', () => {
  const coread = { books: [{ id: 'a' }], retainedMemoryBooks: [{ id: 'r' }], shelfStamps: { goneBooks: { d: 5 } } };
  assert.deepEqual(strayBookIds(coread, ['a', 'r', 'd', 'x']), ['x']);
  const comic = shelfEntryFromRecord('x', { meta: { title: '某漫画 第3卷', mode: 'comic' }, chapters: [{ content: '1' }, { content: '2' }], savedAt: 9 }, { hasCover: true });
  assert.deepEqual([comic.title, comic.mode, comic.pageCount, comic.addedAt, comic.hasCover, comic.fmt], ['某漫画 第3卷', 'comic', 2, 9, true, undefined]);
  const text = shelfEntryFromRecord('y', { format: 2, meta: { title: '书' }, chapters: [{ content: '一二三' }], units: [{}], sig: 'S', source: { sha256: 'f'.repeat(64) } });
  assert.deepEqual([text.fmt, text.projSig, text.charCount, text.srcSha.length], [2, 'S', 3, 16]);
});
