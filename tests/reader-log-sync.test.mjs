import test from 'node:test';
import assert from 'node:assert/strict';
import { createReaderLog, readerSummary } from '../features/reader/qianmu-reader-log.js';
import { createReaderLogSync, READER_LOG_SLOT } from '../features/reader/qianmu-reader-log-sync.js';
import { installMemoryIndexedDB } from './helpers/reader-idb-fixture.mjs';
import { createStAccountStorage } from '../qianmu-st-account-storage.js';
import { createReaderShelfSync } from '../features/reader/qianmu-reader-shelf-sync.js';

function server() {
  const account = {
    file: null, revision: 0, writes: 0,
    async read(slot) {
      assert.equal(slot, READER_LOG_SLOT);
      return { exists: !!this.file, value: structuredClone(this.file), fingerprint: this.revision || null };
    },
    async write(slot, value, { expectedFingerprint }) {
      const hook = this.beforeWrite; this.beforeWrite = null;
      await hook?.();
      assert.equal(slot, READER_LOG_SLOT);
      if ((this.revision || null) !== expectedFingerprint) throw Error('conflict');
      this.file = structuredClone(value); this.revision++; this.writes++;
      if (this.lostReply) { this.lostReply = false; throw Error('lost reply'); }
    },
  };
  function open(initial, options = {}) {
    let at = new Date(2026, 11, 27, 10).getTime();
    const state = { readLog: structuredClone(initial) }, save = value => { state.readLog = value; };
    const log = createReaderLog({ load: () => state.readLog, save, now: () => at, journal: true });
    const sync = createReaderLogSync({ log, save, now: () => at, schedule: () => 1, cancel() {},
      storageFactory: async () => account, isConfigured: () => true, ...options });
    function read(book, key, minutes, chars, pos = 0) {
      log.open(book, { pal: { key, name: key }, pos });
      for (let i = 0; i < minutes * 4; i++) { at += 15000; log.touch(); log.tick(); }
      log.progress(pos + chars);
    }
    return { log, sync, state, read };
  }
  return { account, open };
}

test('双端同日累加、两位书友排行、合并后自然达成印记，旧设置和第三端不会冲掉它们', async () => {
  const { account, open } = server();
  const a = open(), b = open();
  a.read('甲', 'A', 6, 100); a.log.quote('甲', '第一句'); a.log.close();
  b.read('乙', 'B', 5, 80); b.log.progress(100, { done: true }); b.log.quote('乙', '第二句'); b.log.close();
  const stale = structuredClone(a.state.readLog);
  account.beforeWrite = () => b.sync.run();
  await a.sync.run(); await b.sync.run();
  const writes = account.writes, fresh = open(), old = open(stale);
  for (const d of [old, fresh, a, b]) {
    await d.sync.run();
    const s = readerSummary(d.log.data, [{id:'甲'}, {id:'乙'}]);
    assert.deepEqual(s.pals.map(p => [p.key, p.ms, p.chars]), [['A', 360000, 100], ['B', 300000, 100]]);
    assert.deepEqual(s.all, {ms:660000,chars:200});
    assert.equal(s.hours[10], 660000);
    assert.deepEqual(s.daily['2026-12-27'], {甲:[360000,100],乙:[300000,100]});
    assert.ok(s.marks.kaijuan && s.marks.zhongjuan && s.marks.tongdu);
    assert.equal(d.log.data.quotes.length, 2);
    assert.equal(d.log.data.pending, undefined);
  }
  assert.equal(account.writes, writes);
  assert.equal(account.file.log.pending, undefined);
});

test('another upload landing after a successful read-back is reconciled on the next check', async () => {
  const {account,open} = server();
  const a=open(), b=open();
  a.read('a','p',6,150); a.log.close();
  b.read('b','q',4,120); b.log.close();
  await a.sync.run();
  // Both uploads passed the old-file check. The second replaces A after A verified its copy.
  account.file = null; account.revision = 0;
  await b.sync.run();
  await a.sync.run(); await b.sync.run(); await a.sync.run();
  const other = open(); await other.sync.run();
  assert.equal(readerSummary(other.log.data).all.ms,600000);
  assert.equal(other.log.data.marks.kaijuan.day,'2026-12-27');
  assert.equal(other.log.data.pals.p.chars,150);
  assert.equal(other.log.data.pals.q.chars,120);
});

test('同一书友同一本书，重叠翻页只计一次，时长与谈话句数独立累加，回执丢失不翻倍', async () => {
  const { account, open } = server();
  const a = open(), b = open();
  for (const d of [a,b]) {
    d.read('b','p',1,d === a ? 120 : 180);
    d.log.talk({ bookId:'b', pal:{key:'p'}, lines:[{text:'你好'}], said:50 });
    d.log.close();
  }
  account.lostReply = true;
  await a.sync.run(); await b.sync.run(); await a.sync.run();
  const data = a.log.data;
  assert.equal(data.books.b.ms,120000);
  assert.equal(data.pals.p.said,100);
  assert.equal(data.books.b.chars,180);
  assert.equal(data.pals.p.chars,180);
  assert.deepEqual(data.daily['2026-12-27'].b,[120000,180]);
  assert.ok(data.marks.duitan);
  const n = account.writes; await a.sync.run(); await b.sync.run(); assert.equal(account.writes,n);
});

test('同步期间继续读、切书友，保留使用中的计时器和未提交页，下一轮不漏不重', async () => {
  const { account, open } = server();
  const d = open();
  d.read('b','p',1,120);
  account.beforeWrite = () => d.log.progress(200);
  await d.sync.run();
  assert.equal(d.log.reading,'b'); assert.equal(d.log.data.pending.length,1);
  assert.equal(d.log.data.books.b.chars,200);
  d.read('b','q',1,20,200); d.log.close(); await d.sync.run();
  const fresh = open(); await fresh.sync.run();
  assert.deepEqual(fresh.log.data.books.b.pals, ['q','p']);
  assert.equal(fresh.log.data.books.b.chars,220);
  assert.equal(fresh.log.data.time.chars.q.ms,60000);
  assert.equal(fresh.log.data.pals.p.chars,200);
  assert.equal(fresh.log.data.pals.q.chars,20);
});

test('旧档印记取最早日期，已读书名、摘句、对话和不同日期的阅读保留，时区与无关设置不外传', async () => {
  const { account, open } = server();
  const a = open({ marks:{kaijuan:{at:22,day:'2026-11-03'}},time:{zone:'UTC'}, days:{'2026-10-03':30},apiKey:'private' });
  const b = open({ marks:{kaijuan:{at:11,day:'2026-10-01'}}, days:{'2026-10-01':25} });
  a.read('b','p',1,50); a.log.retire('b','标题'); a.log.quote('b','摘句'); a.log.close();
  b.log.talk({bookId:'b',pal:{key:'p'},lines:[{text:'对话'}],said:1});
  await a.sync.run(); await b.sync.run(); await a.sync.run();
  assert.equal(a.log.data.marks.kaijuan.at,11);
  assert.equal(a.log.data.time.zone,'UTC');
  assert.equal(a.log.data.talk.lines[0].text,'对话');
  assert.equal(b.log.data.books.b.title,'标题');
  assert.equal(b.log.data.quotes[0].text,'摘句');
  assert.equal(Object.values(b.log.data.days).reduce((a,b)=>a+b,0),105);
  assert.doesNotMatch(JSON.stringify(account.file), /private|zone|pending/);
});

test('离线且整份设置也丢失，重开从同账户暂存恢复一次，其他账户看不到', async () => {
  const holder = {}; const {databases} = installMemoryIndexedDB(holder);
  const { account, open } = server(), options = {indexedDB:holder.indexedDB};
  account.namespace = 'first';
  const d = open(null, options);
  const read = account.read;
  account.read = async () => { throw Error('offline'); };
  d.read('b','p',1,20); d.log.close(); d.sync.notice();
  assert.equal((await d.sync.run()).failed,true);
  assert.equal(databases.get('qianmu-reader-log-sync::first').stores.get('pending').size,1);
  account.read = read; account.namespace = 'other';
  const other = open(null,options); await other.sync.run();
  assert.equal(other.log.data.books.b,undefined);
  account.namespace = 'first';
  const next = open(null,options); await next.sync.run(); await next.sync.run();
  assert.equal(next.log.data.pals.p.chars,20);
  assert.equal(next.log.data.time.chars.p.ms,60000);
  assert.equal(databases.get('qianmu-reader-log-sync::first').stores.get('pending').size,0);
});

test('首次闲时同步之前关页也能留下可恢复的暂存，随后两次关页不重算旧流水', async () => {
  const holder = {}; installMemoryIndexedDB(holder);
  const {account,open} = server(), options = {indexedDB:holder.indexedDB};
  account.namespace = 'early';
  const first = open(null,options);
  first.read('b','p',1,20); first.log.close(); first.sync.notice();
  await first.sync.preserve(); first.sync.dispose();
  const next = open(null,options); await next.sync.run();
  for (const pos of [20,40]) {
    next.read('b','p',1,20,pos); next.log.close(); next.sync.notice();
    await next.sync.preserve(); await next.sync.run();
  }
  const fresh = open(null,options); await fresh.sync.run();
  assert.equal(fresh.log.data.pals.p.chars,60);
  assert.equal(fresh.log.data.books.b.ms,180000);
});

test('实际 ST snapshot 编码、上传回读、重叠写入与账户分区，除传输外使用生产代码', async () => {
  const files = new Map(), {open} = server();
  const client = user => async options => createStAccountStorage({ ...options, origin:'https://st.fixture.invalid',
    isCurrent:()=>true, resolveNamespace:async ()=>'st-user:'+user, headers:()=>({'X-CSRF-Token':'synthetic'}),
    fetchImpl:async (url, request) => {
      const path = new URL(url).pathname;
      if (path === '/api/files/upload') {
        const {name, data} = JSON.parse(request.body);
        const path = '/user/files/'+name;
        files.set(path, JSON.parse(Buffer.from(data,'base64').toString('utf8')));
        return Response.json({path});
      }
      return files.has(path) ? Response.json(files.get(path)) : Response.json({}, {status:404});
    } });
  const options = { storageFactory:client('test'), isConfigured:()=>true, schedule:()=>0, cancel(){} };
  const a=open(null,options), b=open(null,options);
  a.read('one','甲',6,200); a.log.close(); b.read('two','乙',4,150); b.log.close();
  const results = await Promise.all([a.sync.run(),b.sync.run()]);
  assert.ok(results.every(r => r.written));
  const shelf = c => createReaderShelfSync({getCoread:()=>c,save(){}, ...options});
  const c = {books:[{id:'one',title:'一',tags:['读书']}], readGoal:60, readerThemes:[{id:'test',name:'夜色'}], memory:{apiKey:'secret'}};
  await shelf(c).run();
  const empty = {}; await shelf(empty).run();
  assert.equal(empty.readGoal,60); assert.equal(empty.books[0].title,'一');
  const fresh = open(null,options); await fresh.sync.run();
  assert.equal(readerSummary(fresh.log.data).all.ms,600000);
  assert.ok(fresh.log.data.marks.kaijuan);
  const foreign = open(null,{storageFactory:client('other')}); await foreign.sync.run();
  assert.deepEqual(foreign.log.data.books,{});
  assert.equal(files.size,2);
  assert.doesNotMatch(JSON.stringify([...files.values()]),/secret|pending|st-user:/);
});

test('无储存、失去运行权、未知版本时跳过；空白页无写入', async () => {
  const { account, open } = server();
  await open().sync.run(); assert.equal(account.writes,0);
  for (const options of [{isConfigured:()=>false}, {isCurrent:()=>false}, {}]) {
    account.file = {v:2}; const d = open(null,options);
    d.read('b','p',1,20);
    assert.equal((await d.sync.run()).skipped,true);
    assert.ok(d.log.data.pending.length);
    assert.equal(account.writes,0);
  }
});
