import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createUniverseLedger, universeEventDigest, UNIVERSE_LEDGER_SCHEMA } from '../features/narrative/qianmu-universe-ledger.js';
import { QIANMU_NARRATIVE_CONTEXT_SCHEMA } from '../features/narrative/qianmu-narrative-context.js';
import { invalidateNarrativeLedgerEntries } from '../features/narrative/qianmu-narrative-ledger.js';
import { storyLines } from './helpers/story-lines.mjs';
import { fingerprintMessages } from '../yimu/contract.mjs';

const clone = structuredClone;
const scope = { accountId: 'local', universeId: 'river', timelineId: 'summer', permissionRevision: 3 };
const reader = { kind: 'reader' };
const character = id => ({ kind: 'character', id });
const parent = ({ story, id, version }) => ({ storyId: story.id, incarnation: story.incarnation, id, version });
const none = { events: [], history: [] };

async function sample(id, line, people = ['gatekeeper']) {
  const story = { id, incarnation: id + '-original', binding: clone(line.binding) };
  const narrativeContext = { schema: QIANMU_NARRATIVE_CONTEXT_SCHEMA, chatKey: story.binding.file,
    claim: 'fact', branch: { kind: 'mainline', id: 'mainline' }, time: { layer: 'past', label: '六月初三入夜' },
    knowledge: { knownBy: people, hiddenFrom: ['stranger'] } };
  const message = line.messages[1];
  const [fingerprint] = await fingerprintMessages([message]);
  const coordinates = { kind: 'prose', recordId: 'msg-2', revisionId: 'revision-1', floor: 2 };
  const entry = { entryId: 'local-fact-1', owner: { chatKey: story.binding.file }, source: { ...coordinates, narrativeContext: clone(narrativeContext) },
    fact: { summary: line.fact, subjectIds: [] }, confidence: { state: 'confirmed' },
    readerVisibility: { scope: 'mainline' }, continuity: { state: 'active' } };
  const proof = { ...coordinates, story: clone(story), scope: clone(scope), message: clone(message), entry };
  const record = { scope: clone(scope), story, id: 'news', version: 1, state: 'confirmed',
    type: 'transport', visibility: 'public', location: id === 'A' ? '北堤' : '南岸', precision: 'period',
    participants: [], summary: line.fact, parents: [], narrativeContext,
    source: { ...coordinates, entryId: entry.entryId, offset: 0, fingerprint, swipeId: 0 } };
  return { record, proof };
}

function fixture(...items) {
  const state = { schema: UNIVERSE_LEDGER_SCHEMA, enabled: true, scope: clone(scope), revision: 1,
    viewer: reader, stories: items.map(({ record }) => clone(record.story)), records: items.map(({ record }) => record) };
  const reads = [];
  const lookup = where => {
    reads.push(where);
    return items.find(item => item.proof?.story.id === where.story.id && item.proof.recordId === where.recordId)?.proof;
  };
  const ledger = createUniverseLedger({ current: () => state, lookup });
  return { state, reads, lookup, ...ledger };
}

const upstream = () => sample('A', { binding: { avatar: 'Lin.png', file: '上游', integrity: 'same' },
  fact: '北堤闸门已经关闭。', messages: [null, { name: '守闸人', mes: '北堤闸门已经关闭。', send_date: 'day-2' }] });
const bytes = lines => Promise.all(lines.flatMap(line => [line.source, line.memory].map(file => readFile(file, 'utf8'))));
const reason = ledger => ledger.read().history.at(-1)?.reason;

test('only expressly registered stories are consulted, even for shared filenames, letter pins and identical ledger anchors', async t => {
  const { A, B, C, trace, open, save, read } = await storyLines(t);
  await open(A);
  const before = await bytes([A, B, C]);
  const a = await sample('A', A), b = await sample('B', B, ['boatman']), c = await sample('C', C);
  const f = fixture(a, b, c);
  f.state.stories.pop();
  const initial = clone(f.state);
  const view = f.read();
  assert.deepEqual(f.reads.map(r => r.story.id), ['A', 'B']);
  assert.deepEqual(view.events.map(e => e.summary), [A.fact, B.fact]);
  assert.deepEqual(view.events.map(e => e.source.floor), [2, 2]);
  assert.deepEqual(view.events.map(e => e.scope), [scope, scope]);
  for (const detail of [A.privateThought, A.proposal, C.fact]) assert.ok(!JSON.stringify(view).includes(detail));
  assert.deepEqual(f.state, initial);
  assert.deepEqual(await bytes([A, B, C]), before);
  assert.deepEqual([trace.requests, trace.writes, trace.reads, trace.opens], [[], [], [], []]);
  const [event] = view.events;
  f.reads.length = 0;
  assert.equal(f.resolve(event.reference).summary, A.fact);
  assert.deepEqual(f.reads.map(r => r.story.id), ['A']);
  const prior = await read(A.binding);
  const edited = clone(A.messages);
  edited[1].mes = '闸门还开着。';
  await save(A, edited);
  const after = await read(A.binding);
  assert.equal(after.document.revision, prior.document.revision);
  assert.ok(after.invalidSourceIds.includes('first'));
  a.proof.message = JSON.parse((await readFile(A.source, 'utf8')).split('\n')[2]);
  assert.equal(f.resolve(event.reference), null);
  assert.equal(reason(f), 'message_revised');
  assert.deepEqual(await bytes([B, C]), before.slice(2));
});

test('absent, ambiguous or stale authority never requests evidence or returns history', async () => {
  assert.deepEqual(createUniverseLedger().read(), none);
  for (const change of [
    s => { s.enabled = false; }, s => { s.schema = 'v2'; }, s => { delete s.viewer; },
    s => { s.viewer = character('reader'); }, s => { s.viewer = character('*'); },
    s => { s.stories = []; }, s => { s.stories.push(clone(s.stories[0])); },
    s => { s.stories.push({ ...s.stories[0], id: 'duplicate' }); },
    s => { s.stories[0].incarnation = 'same-name-new-story'; },
    s => { s.stories[0].binding.avatar = 'Other.png'; }, s => { s.stories[0].binding.integrity = 'new'; },
    s => { s.scope.permissionRevision++; }, s => { s.scope.accountId = 'other'; },
    s => { s.scope.universeId = 'elsewhere'; }, s => { s.scope.timelineId = 'branch'; },
  ]) {
    const f = fixture(await upstream());
    const [event] = f.read().events;
    f.reads.length = 0;
    change(f.state);
    assert.equal(f.resolve(event.reference), null);
    assert.deepEqual(f.read(), none);
    assert.deepEqual(f.reads, []);
  }
});

test('every use checks evidence and current registration again, including changes during lookup', async () => {
  const a = await upstream(), f = fixture(a);
  const [event] = f.read().events;
  event.summary = '改写副本';
  event.story.binding.avatar = 'Other.png';
  assert.deepEqual(f.resolve(event.reference), f.read().events[0]);
  assert.equal(f.resolve(event.reference).summary, a.record.summary);
  assert.equal(f.resolve(event.reference).story.binding.avatar, 'Lin.png');
  assert.deepEqual(createUniverseLedger({ current: () => f.state, lookup: where => {
    f.state.scope.permissionRevision++;
    return f.lookup(where);
  } }).read(), none);
  f.state.scope.permissionRevision--;
  const broken = createUniverseLedger({ current: () => f.state, lookup: () => { throw Error('offline'); } });
  assert.equal(broken.resolve(event.reference), null);
  assert.equal(reason(broken), 'source_unavailable');
  assert.deepEqual(createUniverseLedger({ current: () => { throw Error('not ready'); } }).read(), none);
});

test('reader visibility and actor knowledge stay distinct, actor output has no provenance or private roster', async () => {
  const a = await upstream(), f = fixture(a);
  a.proof.message.extra = { private: 'never return this' };
  const [event] = f.read().events;
  assert.equal(event.location, '北堤');
  assert.deepEqual(event.narrativeContext.knowledge.knownBy, ['gatekeeper']);
  assert.ok(!JSON.stringify(event).includes('never return this'));
  f.state.viewer = character('gatekeeper');
  assert.equal(f.resolve(event.reference), null);
  const [visible] = f.read().events;
  assert.equal(visible.summary, event.summary);
  assert.deepEqual(Object.keys(visible).sort(), ['location', 'precision', 'reference', 'summary', 'time', 'type']);
  for (const id of ['boatman', 'stranger']) {
    f.state.viewer = character(id);
    assert.deepEqual(f.read(), none);
  }
  f.state.viewer = character('gatekeeper');
  a.proof.entry.readerVisibility = { scope: 'limited', viewerIds: ['reader'] };
  assert.deepEqual(f.read(), none);
  f.state.viewer = reader;
  assert.equal(f.read().events.length, 1);
  a.proof.entry.readerVisibility = { scope: 'limited', viewerIds: ['gatekeeper'] };
  assert.deepEqual(f.read(), none);
  f.state.viewer = character('gatekeeper');
  assert.equal(f.read().events.length, 1);
  a.proof.entry.source.narrativeContext.knowledge.hiddenFrom.push('gatekeeper');
  a.record.narrativeContext.knowledge.hiddenFrom.push('gatekeeper');
  assert.deepEqual(f.read(), none);
});

test('no inferred, private, future, parallel, simulated or unsupported claim can pass as prose', async () => {
  for (const change of [
    (r, p) => { p.entry.source.kind = 'simulation'; }, (r, p) => { p.entry.confidence.state = 'inferred'; },
    (r, p) => { p.entry.continuity.state = 'invalidated'; }, (r, p) => { delete p.entry.source.narrativeContext; },
    (r, p) => { p.entry.readerVisibility.scope = 'director_only'; }, (r, p) => { p.entry.owner.chatKey = '渡口'; },
    (r, p) => { p.entry.entryId = 'different-fact-on-same-floor'; },
    (r, p) => { p.entry.readerVisibility.hiddenFrom = [...Array.from({ length: 40 }, (_, i) => 'person' + i), 'reader']; },
    (r, p) => { p.message.extra = { qianmu_injected: true }; }, (r, p) => { p.entry.source.floor++; },
    (r, p) => { p.entry.fact.summary = r.summary = '打算烧掉名单'; },
    r => { r.visibility = 'private'; }, r => { r.state = 'candidate'; }, r => { r.precision = null; },
    r => { r.narrativeContext.time.layer = 'future'; }, r => { r.narrativeContext.claim = 'prediction'; },
    r => { r.narrativeContext.branch = { kind: 'parallel', id: 'next', fork: { branchId: 'mainline', recordId: 'a', revisionId: '1' } }; },
    r => { r.source.kind = 'private_memory'; }, r => { r.source.kind = 'simulation'; }, r => { r.source.offset++; },
  ]) {
    const a = await upstream();
    change(a.record, a.proof);
    assert.deepEqual(fixture(a).read().events, [], String(change));
  }
});

test('floor, message identity, actor binding, swipe and revision all matter even with an identical visible sentence', async () => {
  for (const [expected, change] of [
    ['source_deleted', p => { p.message = null; }], ['source_deleted', p => { p.floor++; }],
    ['swipe_changed', p => { p.message.swipe_id = 1; }], ['message_revised', p => { p.message.name = '新人物'; }],
    ['message_revised', p => { p.message.send_date = 'later'; }], ['revision_changed', p => { p.revisionId = 'new'; }],
    ['source_unavailable', p => { p.story.incarnation = 'replacement'; }], ['source_unavailable', p => { p.scope.accountId = 'other'; }],
    ['source_unavailable', p => { p.story.binding.avatar = 'Other.png'; }], ['source_unavailable', p => { p.story.binding.integrity = 'replacement'; }],
  ]) {
    const a = await upstream(), f = fixture(a);
    const [event] = f.read().events;
    a.proof.message.is_system = true;
    assert.equal(f.resolve(event.reference).summary, event.summary);
    change(a.proof);
    assert.equal(f.resolve(event.reference), null);
    assert.equal(reason(f), expected);
  }
});

test('local ledger withdrawal invalidates independently of an unchanged source file', async () => {
  const a = await upstream(), f = fixture(a);
  const [event] = f.read().events;
  const { entry } = a.proof;
  const result = invalidateNarrativeLedgerEntries({ owner: entry.owner, entries: [entry], revision: 1 },
    { chatKey: entry.owner.chatKey, kind: 'manual', entryIds: [entry.entryId] });
  assert.equal(result.invalidatedEntryIds.length, 1);
  a.proof.entry = result.ledger.entries[0];
  assert.equal(f.resolve(event.reference), null);
  assert.equal(reason(f), 'manual');
});

test('only an independently verified explicit fact confirmation matches this exact event version and audience', async () => {
  const a = await upstream();
  a.record.source = { kind: 'user_confirmation', recordId: 'fact-confirm-1', revisionId: 'review-1' };
  a.record.summary = '用户确认水闸已经关闭。';
  a.proof = { scope, story: a.record.story, ...a.record.source, decision: 'confirm_fact', digest: universeEventDigest(a.record) };
  const f = fixture(a);
  const [event] = f.read().events;
  assert.equal(event.summary, a.record.summary);
  assert.deepEqual(Object.keys(f.reads[0]).sort(), ['kind', 'recordId', 'revisionId', 'scope', 'story']);
  for (const decision of ['approved', 'world_setting', 'produce', 'withdrawn', null]) {
    a.proof.decision = decision;
    assert.equal(f.resolve(event.reference), null);
  }
  a.proof.decision = 'confirm_fact';
  for (const patch of [{ summary: '篡改' }, { location: '别处' }, { participants: ['person'] },
    { narrativeContext: { ...a.record.narrativeContext, knowledge: { knownBy: ['boatman'], hiddenFrom: [] } } }]) {
    f.state.records = [{ ...a.record, ...patch }];
    assert.equal(reason(f), 'unconfirmed');
  }
});

test('revision chains, terminal withdrawals and conflicting history do not resurrect superseded facts', async () => {
  const a = await upstream(), f = fixture(a);
  const [one] = f.read().events;
  const two = { ...a.record, version: 2, precision: 'day' };
  f.state.records.unshift(two);
  assert.equal(f.resolve(one.reference), null);
  assert.equal(f.read().events[0].previousVersion, 1);
  assert.equal(reason(f), 'superseded');
  const stop = { scope, story: a.record.story, id: 'news', version: 3, state: 'withdrawn', reason: 'manual' };
  f.state.records.push(stop);
  const audit = f.read();
  assert.deepEqual(audit.events, []);
  assert.equal(audit.history.at(-1).state, 'withdrawn');
  assert.deepEqual(audit.history[0].source, a.record.source);
  assert.deepEqual(audit.history.map(r => [r.version, r.previousVersion, r.reason]), [[1, null, 'superseded'], [2, 1, 'superseded'], [3, 2, 'manual']]);
  assert.ok(!JSON.stringify(audit).includes(a.record.summary));
  f.state.viewer = character('gatekeeper');
  assert.deepEqual(f.read(), none);
  f.state.viewer = reader;
  for (const chain of [[two], [a.record, two, two], [a.record, two, stop, { ...two, version: 4 }],
    [a.record, { ...two, state: 'invalidated', reason: 'message_revised' }]]) {
    f.state.records = chain;
    assert.deepEqual(f.read().events, []);
  }
});

test('dependencies use exact story, event and version, without relying on order or promoting a cycle', async t => {
  const { A, B, C } = await storyLines(t);
  const a = await sample('A', A), b = await sample('B', B), c = await sample('C', C);
  b.record.parents = [parent(a.record)];
  c.record.parents = [parent(b.record)];
  const f = fixture(c, b, a);
  const view = f.read();
  assert.equal(view.events.length, 3);
  const [last] = view.events;
  assert.deepEqual(last.parents, [parent(b.record)]);
  a.proof.message.mes = '闸门已经重开。';
  assert.equal(f.resolve(last.reference), null);
  assert.deepEqual(f.read().history.map(item => item.reason), ['parent_unavailable', 'parent_unavailable', 'message_revised']);
  a.proof.message = clone(A.messages[1]);
  a.record.parents = [parent(c.record)];
  assert.deepEqual(f.read().events, []);
  a.record.parents = [];
  f.state.records.push({ ...a.record, version: 2 });
  assert.deepEqual(f.read().events.map(e => e.story.id), ['A']);
  b.record.parents = [{ ...parent(a.record), version: 2 }];
  assert.equal(f.read().events.length, 3);
  a.record.story.incarnation = a.proof.story.incarnation = f.state.stories[2].incarnation = 'new-A';
  assert.deepEqual(f.read().events.map(e => e.story.id), ['A']);
  f.state.stories = f.state.stories.slice(0, 2);
  assert.deepEqual(f.read().events, []);
});

test('a boatman can witness the effect without learning who closed the gate, and cannot follow a withdrawn cause', async t => {
  const { A, B, C } = await storyLines(t);
  const a = await sample('A', A), b = await sample('B', B, ['boatman']), c = await sample('C', C);
  b.record.parents = [parent(a.record)];
  const f = fixture(b, a, c);
  f.state.viewer = character('boatman');
  const view = f.read();
  assert.deepEqual(view.events.map(item => item.summary), [B.fact]);
  assert.deepEqual(f.reads.map(item => item.story.id), ['A', 'B']);
  assert.doesNotMatch(JSON.stringify(view), /闸门|gatekeeper|上游|parents|knownBy|渡口|avatar/);
  f.state.records.push({ scope, story: a.record.story, id: 'news', version: 2, state: 'withdrawn', reason: 'manual' });
  f.reads.length = 0;
  assert.equal(f.resolve(view.events[0].reference), null);
  assert.deepEqual(f.reads, []);
  assert.deepEqual(f.read(), none);
});

test('a hidden cause cannot be located through a reader reference, a dependent fact or a withdrawal', async t => {
  const { A, B } = await storyLines(t);
  const a = await sample('A', A), b = await sample('B', B, ['boatman']);
  a.record.id = 'secret-cause';
  b.record.parents = [parent(a.record)];
  const f = fixture(b, a);
  const [effect] = f.read().events;
  for (const context of [a.record.narrativeContext, a.proof.entry.source.narrativeContext]) {
    context.knowledge.hiddenFrom.push('reader');
  }
  f.state.revision++;
  f.reads.length = 0;
  assert.equal(f.resolve(effect.reference), null);
  assert.doesNotMatch(JSON.stringify(f.read()), /secret-cause|A-original|闸门/);
  assert.ok(f.reads.every(where => where.story.id === 'B'));
  f.state.viewer = character('boatman');
  assert.deepEqual(f.read().events.map(event => event.summary), [B.fact]);
  f.state.viewer = reader;
  f.reads.length = 0;
  f.state.records.push({ scope, story: a.record.story, id: a.record.id, version: 2, state: 'withdrawn', reason: 'manual' });
  assert.doesNotMatch(JSON.stringify(f.read()), /secret-cause|A-original|闸门/);
  assert.ok(f.reads.every(where => where.story.id === 'B'));
});

test('source visibility takes priority over a changed message and its audit coordinates', async () => {
  const a = await upstream(), f = fixture(a);
  a.proof.entry.readerVisibility = { scope: 'limited', viewerIds: ['gatekeeper'] };
  assert.deepEqual(f.read(), none);
  a.proof.message.mes += '改动';
  assert.deepEqual(f.read(), none);
  f.state.records.push({ scope, story: a.record.story, id: a.record.id, version: 2, state: 'withdrawn', reason: 'manual' });
  assert.deepEqual(f.read(), none);
});

test('only the anchored excerpt of a multi-sentence floor is shown, never its private context', async () => {
  const a = await upstream();
  const prefix = '第一句只给当事人。';
  a.proof.message.mes = prefix + a.record.summary + '我不敢把真相告诉他。';
  [a.record.source.fingerprint] = await fingerprintMessages([a.proof.message]);
  a.record.source.offset = prefix.length;
  const f = fixture(a);
  const view = f.read();
  assert.equal(view.events[0].summary, a.record.summary);
  assert.doesNotMatch(JSON.stringify(view), /第一句|不敢|真相/);
  a.proof.message.mes += ' ';
  assert.equal(f.resolve(view.events[0].reference), null);
});

test('the ledger is available on demand without any startup consumer or live sharing path', async () => {
  const source = await readFile(new URL('../index.js', import.meta.url), 'utf8');
  const release = JSON.parse(await readFile(new URL('../release-files.json', import.meta.url), 'utf8'));
  assert.match(source, /universeLedger:\s*\{[^}]*import\('\.\/features\/narrative\/qianmu-universe-ledger\.js\?v=[\d.]+'\)/);
  assert.doesNotMatch(source, /featureRuntime\.load\('universeLedger'\)/);
  assert.ok(release.files.includes('features/narrative/qianmu-universe-ledger.js'));
});
