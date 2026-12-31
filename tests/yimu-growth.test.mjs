import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOperation, createDocument, validateDocument } from '../yimu/contract.mjs';
import { carryHeart } from '../yimu/heart-contract.mjs';
import { fingerprintMessages } from '../yimu/contract.mjs';
import { createGrowthLore } from '../yimu/growth-lore.mjs';
import { growthAsk, growthPage, growthContext, growthLog, readGrowth } from '../yimu/growth-core.mjs';
import { portableDocument, restoreBackupDocument } from '../yimu/backup-contract.mjs';
import { mergeBackupDocument } from '../yimu/backup-merge.mjs';
import { heartEmpty, heartData, heartExportHtml } from '../yimu/heart-view.mjs';
import { HEART_THEMES } from '../yimu/heart-themes.mjs';

const binding = { avatar: 'Actor.png', file: 'story', integrity: 'key-story' };
const base = { card: 'c'.repeat(64), text: '原设仅供比对。', at: 1 };
const keep = { point: '不交钥匙', text: '拒绝生人代管', floor: 1, dir: 'keep' };
const change = (document, operation) => applyOperation(document, operation).document;
const start = () => change({...createDocument(binding), enabled: true}, {id: 'on', type: 'growth', expectedRevision: 0, value: true});
const add = (id = 'first', start = 1) => ({
    type: 'append', id, expectedEpoch: 1,
    entry: {id, kind: 'summary', text: '切片', source: {start, end: start + 1, hashes: ['a'.repeat(64), 'b'.repeat(64)]}},
    growth: {base, items: [{...keep, floor: start}], at: 4},
});

test('年轮 is absent on old documents, disabled on other chats and cannot outlive an in-flight opt-out', () => {
    const old = validateDocument({...createDocument(binding), schema: 7});
    assert.equal(old.growth, undefined);
    assert.equal(old.heart, undefined);
    assert.throws(() => change(old, {type: 'growth', id: 'no', value: true, expectedRevision: 0}), /启用/);
    const doc = start();
    assert.deepEqual(doc.settings, old.settings);
    assert.equal(createDocument({...binding, file: 'other'}).growth, undefined);
    const off = change(doc, {type: 'growth', id: 'off', value: false, expectedRevision: 1});
    assert.throws(() => change(off, add()), /设置已变化/);
    assert.equal(change(off, {...add(), expectedEpoch: off.epoch}).heart, undefined);
    assert.throws(() => change(doc, {type: 'growth', id: 'stale', value: false, expectedRevision: 0}), /另一设备/);
});

test('年轮 derives identity, evidence and story coordinates from the adopted slice; retries do not duplicate', () => {
    const id = 'i'.repeat(99);
    const op = add(id + '1');
    Object.assign(op.growth.items[0], {id: 'forged', hash: 'f'.repeat(64), inherited: true, observedAt: 9, unknown: 'discard'});
    const doc = change(start(), op);
    const item = doc.heart.selfTraces[0];
    assert.deepEqual(item, {...keep, id: id + '1_0', cause: '', aware: null, date: '', at: 4, card: base.card,
        hash: 'a'.repeat(64), validFrom: 1, observedAt: 2});
    assert.deepEqual(change(doc, op), doc);
    const next = change(doc, add(id + '2', 3));
    assert.equal(new Set(next.heart.selfTraces.map(x => x.id)).size, 2);
    assert.deepEqual(carryHeart(next.heart, 3).selfTraces, [item]);
    const inherited = carryHeart(next.heart, 2, {continuation: true});
    const continued = change({...start(), heart: inherited}, add('local'));
    assert.deepEqual(continued.heart.selfTraces.map(row => !!row.inherited), [true, false]);
    const broken = add('invalid', 3);
    broken.growth.items[0].floor = 2;
    assert.throws(() => change(doc, broken), /对比或出处/);
    assert.deepEqual(doc.heart.selfTraces, [item]);
});

test('年轮 never infers a cause, date or awareness from a shift; rejects broken batches without clearing evidence', async () => {
    const ask = await growthAsk({personality: '有戒心，不交钥匙'}, '阿澈');
    const parse = (value, slices = []) => readGrowth(JSON.stringify(value), ask, {start: 1, end: 2}, slices, [{mes:'拒绝生人代管，交给初见的人'}], undefined, 2);
    const shift = {...keep, dir: 'shift', text: '交给初见的人', date: '未知'};
    const value = {base: base.text, selves: [shift]};
    const result = parse(value);
    assert.equal(result.items[0].date, '');
    assert.equal(result.items[0].aware, null);
    assert.doesNotMatch(growthLog(result), /缘由|意识到|漂移/);
    assert.equal(parse(value, [{source: {start: 1, end: 2}, scenes: [
        {date: '昨日', nature: 'memory'}, {date: '初三', nature: 'present', evidence: {floors: [1]}}]}]).items[0].date, '初三');
    for (const bad of [{}, {selves: null}, {selves: [{...shift, point: '未写过'}]}, {...value, selves: [keep, keep, keep]},
        ...[{floor: 0}, {dir: 'drift'}, {point: ''}, {text: '长'.repeat(121)}, {text: '他从此一概信任别人'}, {cause: 3}, {aware: 'true'}].map(p => ({...value, selves: [keep, {...shift, ...p}]}))]) {
        assert.equal(parse(bad), null);
    }
    assert.deepEqual(parse({...value, selves: []}).items, []);
    assert.equal(await growthAsk({persona: '用户'}, '阿澈'), null);
});

test('年轮 backup restores evidence, never permission, and merges without replacing the recipient or mixing baselines', () => {
    const original = change(start(), add());
    const portable = portableDocument(original);
    assert.equal(portable.growth, undefined);
    const restore = doc => restoreBackupDocument(doc, {binding, mappings: {source_0: binding}}).document;
    const restored = restore(portable);
    assert.deepEqual(restored.heart, original.heart);
    assert.equal(restored.growth, undefined);
    assert.equal(restore(createDocument(binding)).heart, undefined);
    const merge = (target, id) => mergeBackupDocument(target, restored, {operationId: id, packageId: 'backup'});
    const merged = merge(createDocument(binding), 'once').document;
    assert.deepEqual(merged.heart, restored.heart);
    assert.equal(merge(merged, 'twice').outcome, 'duplicate');
    const local = structuredClone(original);
    local.heart.selfTraces[0].text = '保留本地对比';
    assert.deepEqual(merge(local, 'local').document.heart, local.heart);
    local.heart.base.card = 'd'.repeat(64);
    local.heart.selfTraces = [];
    assert.deepEqual(merge(local, 'different').document.heart, local.heart);
});

test('年轮 is private to the memory file; a shared heart page and loose cleanup cannot introduce or erase it', () => {
    const doc = change(start(), add());
    const html = heartExportHtml(HEART_THEMES[0], heartData({document: doc}), doc.heart);
    assert.doesNotMatch(html, /原设仅供比对|拒绝生人代管|selfTraces/);
    assert.equal(change(start(), {id: 'html', type: 'heartImport', heart: doc.heart}).heart.base, undefined);
    assert.deepEqual(change(doc, {id: 'loose', type: 'heartClear', scope: 'loose'}).heart, doc.heart);
    assert.deepEqual(change(doc, {id: 'old', type: 'purge', scope: 'traces', expectedRevision: doc.revision}).heart, doc.heart);
    assert.throws(() => change(doc, {id:'clear', type:'heartClear', expectedRevision:0}), /年轮资料已变化/);
    assert.equal(change(doc, {id: 'clear', type: 'heartClear', expectedRevision:doc.revision}).heart.base, undefined);
    const purged = change(doc, {id: 'all', type: 'purge', scope: 'all', expectedRevision: doc.revision});
    assert.equal(purged.heart, undefined);
    assert.equal(purged.growth, true);
});

test('年轮 uses both unabridged card fields on every batch, ignores legacy summaries and checks both excerpts', async () => {
    const fields = {description:'  “旧事”\n' + '话'.repeat(500) + '{{char}}  ', personality:'\t不交钥匙\n'};
    const first = await growthAsk(fields, '守库人');
    const ask = await growthAsk(fields, '守库人', {base:{card:first.fingerprint, text:'旧分类'}});
    assert.deepEqual(JSON.parse(ask.data.slice(ask.data.indexOf('{'))), fields);
    assert.doesNotMatch(ask.protocol + ask.data, /旧分类|"base"/);
    assert.doesNotMatch(ask.redact(ask.data), /旧事|话{500}/);
    assert.equal(ask.matches({...fields, description:fields.description.trim()}), false);
    const parse = items => readGrowth(JSON.stringify({base:'无效概括', selves:items}), ask, {start:1,end:1}, [],
        [{mes:'<think>在想什么</think>他拒绝生人代管。'}]);
    assert.equal(parse([{...keep, text:'在想什么'}]), null);
    assert.equal(parse([{...keep, point:'突然大度'}]), null);
    assert.equal(parse([{...keep, text:'他变成了另一个人'}]), null);
    const result = parse([keep,keep]);
    assert.equal(result.items.length, 1);
    assert.equal(result.base.text, undefined);
    assert.doesNotMatch(growthLog(result), /偏移|照旧|改变|旧分类/);
});

test('年轮 limits are local, revision-checked and require separate confirmation to trim existing records', () => {
    const original = change(change(start(), add()), add('next',3));
    const limit = {id:'limit',type:'growthLimit',value:1, expectedRevision:original.configRevision};
    for (const value of [0,-1,1.1,'400',3001]) assert.throws(()=>change(original,{...limit,value}),/整数/);
    assert.throws(()=>change(original,limit),/确认/);
    assert.throws(()=>change(original,{...limit,trimRevision:0}),/确认/);
    const doc = change(original,{...limit,trimRevision:original.revision});
    assert.equal(doc.growthLimit,1);
    assert.deepEqual(doc.heart.selfTraces.map(x=>x.floor),[3]);
    assert.equal(original.heart.selfTraces.length,2);
    assert.throws(()=>change(doc,add('old',5)), /设置已变化/);
    const next = change(doc,{...add('new',5), expectedEpoch:doc.epoch});
    assert.deepEqual(next.heart.selfTraces.map(x=>x.floor),[5]);
    const merge = mergeBackupDocument(next, original, {operationId:'merge',packageId:'old_copy'});
    assert.deepEqual(merge.document.heart.selfTraces, next.heart.selfTraces);
    const wide = change(next,{...limit,id:'wide',value:700,expectedRevision:next.configRevision});
    const enabled = change(wide,{id:'inject',type:'growthInject',value:true,expectedRevision:wide.configRevision});
    const backup = portableDocument(enabled);
    assert.equal(backup.growthLimit,700); assert.equal(backup.growthInject,undefined);
    assert.equal(restoreBackupDocument(backup,{binding,mappings:{source_0:binding}}).document.growthLimit,700);
    const off = change(enabled,{id:'off',type:'growth',value:false,expectedRevision:enabled.configRevision});
    assert.equal(off.growthInject,undefined);
    assert.throws(()=>change(off,{id:'inject2',type:'growthInject',value:true,expectedRevision:off.configRevision}), /开启年轮/);
});

test('年轮 brings past words in story order without the card, labels, conjecture, stale or inherited evidence', async () => {
    const ask = await growthAsk({description:'原文标记，不交钥匙'}, '守库人');
    const messages = [{mes:'拒绝生人代管'},{mes:'朋友来时，他把钥匙交了出去'}];
    const hashes = await fingerprintMessages(messages);
    const op = add();
    op.entry.source.hashes=hashes;
    op.growth.base={card:ask.fingerprint,at:1};
    op.growth.items.push({...keep,dir:'shift',text:messages[1].mes, floor:2, cause:'不可外传'});
    const doc = change(start(),op);
    const context = (d=doc, rows=d.entries, fingerprints=hashes) => growthContext(d,ask,rows,messages,fingerprints)?.text || '';
    assert.equal(context(),'');
    doc.growthInject=true;
    assert.match(context(), /拒绝生人代管[\s\S]*朋友来时/);
    assert.doesNotMatch(context(), /原文标记|不交钥匙|不可外传|keep|shift|照旧|偏移/);
    const retained = present => growthContext(doc,ask,doc.entries,messages,hashes,undefined,{present});
    assert.equal(retained([messages[1].mes]),null);
    assert.doesNotMatch(retained([messages[0].mes]).text,/拒绝生人代管/);
    assert.equal(context(doc,[]),'');
    for (const change of [{status:'excluded'},{edited:true},{origin:{}},{candidate:{}},{status:'deleted'}])
        assert.equal(context(doc,[{...doc.entries[0],...change}]),'');
    assert.equal(context(doc,doc.entries,[hashes[0],'x']),'');
    const other=structuredClone(doc);
    other.heart.selfTraces[1].inherited=true;
    assert.equal(context(other),'');
    doc.heart.selfTraces[1].card='f'.repeat(64);
    assert.equal(context(),'');
});

test('年轮 pairs a different reaction with an exception from another day before a more recent same-day example', async () => {
    const ask = await growthAsk({personality: '不交钥匙'}, '守库人');
    const messages = ['他第一次拒绝生人代管。', '他暂时让朋友接手。', '他拒绝伙计代管。', '他把钥匙交给朋友。'].map(mes => ({mes}));
    const hashes = await fingerprintMessages(messages);
    let doc = start();
    for (const startFloor of [1, 3]) {
        const op = add('day_' + startFloor, startFloor);
        op.entry.source.hashes = hashes.slice(startFloor - 1, startFloor + 1);
        op.growth.base = {card: ask.fingerprint, at: 1};
        op.growth.items = [startFloor, startFloor + 1].map(floor => ({
            ...keep, floor, text: messages[floor - 1].mes, date: floor <= 2 ? '初三' : '初四', dir: floor % 2 ? 'keep' : 'shift',
        }));
        doc = change(doc, op);
    }
    doc.growthInject = true;
    const context = selected => growthContext(doc, ask, selected, messages, hashes)?.text || '';
    assert.match(context(doc.entries), /拒绝生人代管[\s\S]*把钥匙交给朋友/);
    assert.doesNotMatch(context(doc.entries), /暂时让朋友接手|拒绝伙计代管/);
    assert.match(context(doc.entries.slice(1)), /拒绝伙计代管[\s\S]*把钥匙交给朋友/);
    assert.doesNotMatch(context(doc.entries.slice(1)), /拒绝生人代管/);
});

const decision = (doc, action, values = {}) => change(doc, {
    type: 'heartGrowth', id: action + doc.revision, action, expectedRevision: doc.revision,
    itemId: 'first_0', at: 42, ...values,
});
const handwritten = {floor: 2, hash: 'b'.repeat(64), text: '我的手记', date: '初三'};
const redo = (doc, items = [keep]) => {
    const op = add();
    return change(doc, { ...op, id: 'redo' + doc.revision, type: 'redo', entryId: 'first',
        expectedRevision: doc.entries[0].revision, growth: { ...op.growth, items } });
};

test('年轮 corrections and vetoes stay on the evidence across regenerated ids and omitted or repeated quotes', () => {
    const initial = change(start(), add());
    const edited = decision(initial, 'edit', {text: '自己的读法', date: '初八'});
    const rejected = decision(edited, 'reject');
    const omitted = redo(rejected, []);
    assert.equal(omitted.heart.selfTraces[0].detached, true);
    const updated = redo(omitted, [keep, {...keep, dir:'shift'}]);
    const [row] = updated.heart.selfTraces;
    assert.equal(updated.heart.selfTraces.length, 1);
    assert.equal(row.id, 'first_0');
    assert.equal(row.detached, undefined);
    assert.equal(row.rejected, true);
    assert.equal(row.edit.text, '自己的读法');
    assert.equal(row.text, keep.text);
    const restored = decision(updated, 'restore');
    assert.equal(restored.heart.selfTraces[0].edit.date, '初八');
    assert.deepEqual(decision(restored, 'undo').heart.selfTraces, initial.heart.selfTraces);
    const other = redo(rejected, [{...keep, text:'另一个片段'}]);
    assert.equal(other.heart.selfTraces.length, 2);
    assert.equal(other.heart.selfTraces.at(-1).rejected, undefined);
    assert.throws(() => decision(rejected, 'restore', {expectedRevision: initial.revision}), /已变化/);
    assert.throws(() => decision(rejected, 'remove'), /出处/);
    assert.throws(() => decision(initial, 'edit', {text:' '}), /出处/);
    assert.throws(() => decision(initial, 'edit', {text:'甲'.repeat(601)}), /出处/);
    const inherited = carryHeart(rejected.heart, 2, {continuation:true});
    assert.deepEqual(change({...start(),heart:inherited},add('new')).heart.selfTraces.map(x=>!!x.rejected),[true,false]);
});

test('年轮 handwritten notes can precede the first summary, survive a private backup and never reach the share page', () => {
    const doc = decision(start(), 'add', handwritten);
    const item = doc.heart.selfTraces[0], itemId = item.id;
    assert.ok(heartEmpty({document: createDocument(binding)}));
    assert.ok(!heartEmpty({document: start()}));
    assert.ok(!heartEmpty({document: {heart: doc.heart}}));
    assert.equal(carryHeart(doc.heart, 1), undefined);
    assert.equal(carryHeart(doc.heart, 2, {continuation:true}).selfTraces[0].inherited, true);
    const restored = restoreBackupDocument(portableDocument(doc), {binding, mappings:{source_0:binding}}).document;
    assert.equal(restored.growth, undefined);
    assert.deepEqual(restored.heart, doc.heart);
    const updated = decision(doc,'edit',{itemId, text:'改过的手记'});
    const merged = mergeBackupDocument(updated, restored, {operationId:'merge', packageId:'old'}).document;
    assert.deepEqual(merged.heart,updated.heart);
    assert.deepEqual(decision(updated, 'undo', {itemId}).heart, doc.heart);
    for (const theme of HEART_THEMES) {
        const html = heartExportHtml(theme, {...heartData({document:updated}),growth:{description:'未公开原设'}}, updated.heart);
        assert.doesNotMatch(html, /我的手记|改过的手记|未公开原设|selfTraces/);
    }
    assert.equal(decision(updated, 'remove', {itemId}).heart.selfTraces.length, 0);
    assert.throws(() => decision(doc,'reject',{itemId}), /出处/);
    assert.throws(() => decision(doc,'add',{...handwritten,floor:0}), /出处/);
    assert.throws(() => decision({...doc,growth:false},'add',handwritten), /开启年轮/);
});

test('年轮 protects decisions at capacity and refuses reductions that would erase them', () => {
    const rejected = decision(change(start(),add()), 'reject');
    const doc = decision(rejected,'add',handwritten);
    const trim = value => change(doc,{id:'trim',type:'growthLimit',value,trimRevision:doc.revision,expectedRevision:doc.configRevision});
    assert.throws(()=>trim(1),/手写/);
    const two = trim(2);
    const capped = change(two,{...add('later',3),expectedEpoch:two.epoch});
    assert.deepEqual(capped.heart.selfTraces,two.heart.selfTraces);
    assert.throws(()=>decision(capped,'add',handwritten),/上限/);
    const next = decision(capped,'restore');
    const more = change(next,{...add('latest',5),expectedEpoch:next.epoch});
    assert.deepEqual(more.heart.selfTraces.map(row=>row.text),['我的手记',keep.text]);
});

test('年轮 follows the native character scan, checking actual inclusion, chat ownership and invalidation', async () => {
    let current = binding;
    const fields = {description:'',personality:'',world:'本卡'};
    const capture = createGrowthLore(key => key.file === current.file ? {...fields} : null);
    const world = {uid:0, world:'本卡', content:' {{char}}从不交钥匙。 '};
    const other = {uid:1,world:'副册',content:'他从不饮酒。'};
    const hidden = {uid:2,world:'副册',content:'禁用。',disable:true};
    const missing = {uid:3,world:'副册',content:'已裁掉。'};
    const notFired = {uid:4,world:'副册',content:'未触发。'};
    const global = {uid:0,world:'全局',content:'别人的设定。'};
    const trigger = () => {
        capture.start(binding);
        capture.event('WORLDINFO_ENTRIES_LOADED',[{characterLore:[other,hidden,missing,notFired],globalLore:[global,world]}]);
        capture.event('WORLD_INFO_ACTIVATED',[[{...world,content:'阿澈从不交钥匙。'},other,hidden,missing,global]]);
        capture.event('GENERATE_AFTER_DATA',[{prompt:'仅预览'},true]);
        capture.event('CHAT_COMPLETION_SETTINGS_READY',[{messages:[{content:'阿澈从不交钥匙。禁用。未触发。别人的设定。'},{content:[{text:other.content}]}]}]);
    };
    assert.equal(await growthAsk(capture.read(binding),'阿澈'),null);
    trigger();
    assert.deepEqual(capture.read(binding).lore,[world.content,other.content]);
    const ask = await growthAsk(capture.read(binding),'阿澈');
    assert.ok(ask.contains('不交钥匙'));
    assert.doesNotMatch(ask.data,/阿澈|禁用|未触发|别人的|裁掉/);
    assert.doesNotMatch(ask.redact(ask.data),/钥匙|饮酒/);
    current = {...binding,file:'别处'};
    assert.equal(capture.read(current).lore,undefined);
    current = binding;
    for (const name of ['CHAT_CHANGED','WORLDINFO_SETTINGS_UPDATED','WORLDINFO_UPDATED']) {
        trigger();
        capture.event(name,[]);
        assert.equal(ask.matches(capture.read(binding)),false);
    }
    trigger();
    capture.start(binding);
    capture.event('CHAT_COMPLETION_SETTINGS_READY',[{messages:[{content:world.content}]}]);
    assert.equal(capture.read(binding).lore,undefined,'本轮没有激活记录，不能沿用旧轮');
    trigger();fields.world='已换书';
    assert.equal(capture.read(binding).lore,undefined);
});

test('年轮 keeps author literals once and rechecks the active passage without changing identity for unrelated entries', async () => {
    const fields={description:'  不交钥匙。 ',personality:'不交钥匙。',lore:['不交钥匙。',' \n夜里巡街。','夜里巡街。','{{char}} 每逢朔日不出门。']};
    const ask=await growthAsk(fields,'守库人');
    for(const part of ['不交钥匙。','夜里巡街。','{{char}}']) assert.equal(ask.data.split(part).length,2);
    const next=await growthAsk({...fields,lore:['夜里巡街。']},'守库人');
    assert.equal(next.fingerprint,ask.fingerprint);
    assert.equal(ask.matches({...fields,lore:[]}),false);
    assert.equal(next.contains('每逢朔日'),false);
    assert.equal(next.contains('夜里巡街。'),true);
});

test('年轮 private view omits the raw card, distinguishes sources and omits every assessment, including during an edit', async () => {
    const fields = {description:'  不交钥匙\n{{char}} <i>原设</i>  ',personality:'\t夜里不眠。'};
    const messages = [{mes:keep.text},{mes:'朋友来时他把钥匙交了出去'}], hashes = await fingerprintMessages(messages);
    const ask = await growthAsk(fields,'守库人'), op = add();
    op.entry.source.hashes=hashes; op.growth.base={card:ask.fingerprint,at:1};
    op.growth.items[0].dir='shift';
    const doc = {...change(start(),op),growthInject:true};
    const page = (document,card=fields,source=messages) => growthPage({document,snapshot:{name:'守库人',messages:source}},card);
    const data = await page(doc);
    assert.doesNotMatch(JSON.stringify(data), /description|personality|夜里不眠|{{char}}|<i>/);
    assert.equal(data.rows[0].date,'');
    assert.equal(data.rows[0].floor,0);
    assert.equal(data.rows[0].note,'');
    assert.doesNotMatch(JSON.stringify(data),/shift|keep|point|aware|cause|原设仅供/);
    assert.equal((await page(doc,{...fields, personality:'另一版'})).rows[0].note,'旧版角色卡');
    assert.equal((await page(doc,fields,[messages[0]])).rows[0].note,'出处已变');
    assert.equal((await page({...doc, entries:[{...doc.entries[0],candidate:{}}]})).rows[0].note,'切片待定');
    const context = current => growthContext(current,ask,current.entries,messages,hashes)?.text || '';
    const edited = decision(doc,'edit',{text:'我的补充'});
    assert.equal((await page(edited)).rows[0].original,keep.text);
    assert.ok(context(doc)); assert.equal(context(edited),'');
    assert.equal(context(decision(doc,'reject')),'');
    assert.equal(context(decision(redo(edited,[]),'undo')),'');
    assert.equal(context(decision(edited,'undo')),context(doc));
});
