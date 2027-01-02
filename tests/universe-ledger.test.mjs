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

function dated(item, label, when) {
  item.proof.entry.source.narrativeContext.time.label = item.record.narrativeContext.time.label = label;
  if (when !== undefined) {
    item.record.when = clone(when);
    item.proof.when = clone(when);
  }
  return item;
}

function sceneFor(f, target, at, ...windows) {
  const { state } = f;
  state.revision++;
  state.scene = { scope: clone(state.scope), story: clone(target.record.story), viewer: clone(state.viewer),
    revisionId: 'scene-' + state.revision, layer: 'present', at, windows };
  return state.scene;
}

function arrival(item, target, arrived, until, extra = {}) {
  const { id: storyId, incarnation } = target.record.story;
  return { eventDigest: universeEventDigest(item.record), storyId, incarnation, evidenceId: 'notice-1',
    kind: 'effect', arrived, until, ...extra };
}

test('the later cause from 2027 cannot explain 1727, even if the prequel was recorded last', async t => {
  const { A, B, C } = await storyLines(t);
  const a = dated(await sample('A', A), '公元2027年六月初三');
  const b = dated(await sample('B', B), '公元1727年六月初三');
  const c = dated(await sample('C', C), '公元2028年');
  b.record.parents = [parent(a.record)];
  c.record.parents = [parent(b.record)];
  const f = fixture(c, a, b);
  assert.deepEqual(f.read().events.map(e => e.story.id), ['A']);
  assert.equal(reason(f), 'cause_after_effect');
  sceneFor(f, c, '2030', arrival(c, c, '2029', '2031'));
  assert.deepEqual(f.readScene(), none);
  dated(a, '公元1627年');
  assert.equal(f.readScene().events.length, 1);
});

test('the shoal appears before the notice, and a delivered notice is not automatically read', async t => {
  const { A, B, C, trace } = await storyLines(t);
  const a = dated(await sample('A', A, ['boatman']), '1727-06-03T19:00');
  const b = dated(await sample('B', B, ['boatman']), '1727-06-03T21:00');
  b.record.parents = [parent(a.record)];
  const c = dated(await sample('C', C), '1727-06-03T20:00');
  const f = fixture(c, a, b);
  f.state.viewer = character('boatman');
  const catalog = f.read().events;
  f.reads.length = 0;
  assert.deepEqual(f.readScene(), none);
  const water = arrival(b, b, '1727-06-03T21:00', '1727-06-04T09:00',
    { learned: { id: 'boatman', at: '1727-06-03T21:00' } });
  const notice = arrival(a, b, '1727-06-04T06:00', '1727-06-05T00:00',
    { kind: 'history', learned: { id: 'boatman', at: '1727-06-04T08:00' } });
  const at = time => {
    sceneFor(f, b, time, water, notice);
    return f.readScene().events;
  };
  assert.deepEqual(at('1727-06-03T20:00'), []);
  assert.deepEqual(f.reads, []);
  const [visible] = at('1727-06-03T21:00');
  assert.equal(visible.summary, B.fact);
  assert.equal(visible.kind, 'effect');
  assert.doesNotMatch(JSON.stringify(visible), /闸门|上游|parents|entryId|knownBy|notice-1|gatekeeper/);
  assert.deepEqual(f.read(), none);
  assert.equal(f.resolve(catalog[0].reference), null);
  assert.equal(f.resolveScene(catalog[0].reference), null);
  assert.deepEqual(f.resolveScene(visible.reference), visible);
  assert.deepEqual(at('1727-06-04T06:00').map(e => e.summary), [B.fact]);
  assert.equal(f.resolveScene(visible.reference), null);
  assert.equal(at('1727-06-04T08:00').length, 2);
  assert.deepEqual(at('1727-06-04T09:00').map(e => [e.kind, e.summary]), [['history', A.fact]]);
  assert.deepEqual(at('1727-06-05T00:00'), []);
  assert.deepEqual(at('1727-06-03T21:00').map(e => e.summary), [B.fact]);
  assert.deepEqual([trace.requests, trace.writes, trace.reads], [[], [], []]);
});

test('a shared eclipse establishes relative order without converting different local calendars', async t => {
  const { A, B } = await storyLines(t);
  const offset = (earliest, latest = earliest) => ({ anchor: 'eclipse', revisionId: 'eclipse-v1', unit: 'night', earliest, latest });
  const a = dated(await sample('A', A), '永和十二年夏', offset(-4, -1));
  const b = dated(await sample('B', B), '围城第三夜', offset(2));
  b.record.parents = [parent(a.record)];
  const f = fixture(b, a);
  const window = arrival(b, b, offset(3), offset(7));
  const scene = sceneFor(f, b, offset(4, 5), window);
  const [event] = f.readScene().events;
  assert.equal(event.summary, B.fact);
  assert.doesNotMatch(JSON.stringify(event), /闸门|eclipse|parents/);
  for (const change of [{ unit: 'year' }, { anchor: 'another eclipse' }, { revisionId: 'eclipse-v2' },
    { earliest: 6 }, { latest: 7 }, { latest: 4.5 }, { calendar: 'other' }]) {
    scene.at = { ...offset(4, 5), ...change };
    assert.deepEqual(f.readScene(), none);
  }
  scene.at = offset(4, 5);
  for (const change of [{ anchor: 'different' }, { revisionId: 'eclipse-v2' }, { latest: 2 }, { earliest: 3, latest: 3 }]) {
    dated(a, '永和十二年夏', { ...offset(-4, -1), ...change });
    assert.equal(f.resolveScene(event.reference), null);
  }
  dated(a, '永和十二年夏', offset(-4, -1));
  a.proof.when.revisionId = 'withdrawn';
  assert.deepEqual(f.readScene(), none);
  delete a.proof.when;
  assert.deepEqual(f.readScene(), none);
});

test('a surviving source allows a historical reading but cannot keep a short closure in force', async t => {
  const { A, B, C } = await storyLines(t);
  const a = dated(await sample('A', A), '1727-06-03T19:00');
  const b = dated(await sample('B', B), '旧朝末年');
  const c = dated(await sample('C', C), '2027-06-05');
  const f = fixture(a, b, c);
  const closure = arrival(a, b, '1727-06-03T20:00', '1727-06-04T06:00');
  const ancient = sceneFor(f, b, '1727-06-03T22:00', closure);
  const [effect] = f.readScene().events;
  assert.equal(effect.kind, 'effect');
  const trace = arrival(a, c, '2027-06-03', '2027-07', { kind: 'history', evidenceId: 'inscription' });
  const modern = sceneFor(f, c, '2027-06-02', closure, trace);
  assert.deepEqual(f.readScene(), none);
  modern.at = '2027-06-05';
  const [past] = f.readScene().events;
  assert.equal(past.kind, 'history');
  assert.deepEqual(past.time, { label: '1727-06-03T19:00' });
  assert.equal(f.resolveScene(effect.reference), null);
  assert.deepEqual(f.resolveScene(past.reference), past);
  f.state.scene = ancient;
  assert.equal(f.resolveScene(past.reference), null);
  assert.equal(f.readScene().events[0].kind, 'effect');
  ancient.at = '1727-06-04T06:00';
  assert.deepEqual(f.readScene(), none);
  delete f.state.scene;
  assert.equal(f.read().events.length, 3);
  assert.deepEqual(f.read().history, []);
});

test('imprecise dates and missing or invalid times cannot establish arrival, including unsupported scene layers', async () => {
  const a = dated(await upstream(), '2024-02'), f = fixture(a);
  const window = arrival(a, a, '2024-02-03', '2024-04');
  const scene = sceneFor(f, a, '2024-03-05', window);
  assert.deepEqual(f.readScene(), none);
  window.arrived = '2024-03-01';
  assert.equal(f.readScene().events.length, 1);
  for (const time of ['2024-02-29', '2024-03', '2024', '2023-02-29', '2024-03-32',
    '2024-03-02T24:00', '2024-03-02T00:60', '2024-03-02Z', '昨日', '六月', null, 1000]) {
    scene.at = time;
    assert.deepEqual(f.readScene(), none, String(time));
  }
  scene.at = '2024-03-05';
  for (const layer of ['dream', 'hypothesis', 'future', 'parallel', null]) {
    scene.layer = layer;
    assert.deepEqual(f.readScene(), none);
  }
  scene.layer = 'recollection';
  assert.equal(f.readScene().events.length, 1);
  scene.at = '2024-02-28';
  assert.deepEqual(f.readScene(), none);
  scene.at = '2024-03-05';
  dated(a, '三年前');
  window.eventDigest = universeEventDigest(a.record);
  assert.deepEqual(f.readScene(), none);
  assert.deepEqual(f.read(), none);
});

test('a dated original, the scene and its provenance must remain current throughout lookup', async () => {
  for (const change of [
    (s, row) => { row.storyId = 'elsewhere'; }, (s, row) => { row.incarnation = 'new'; },
    (s, row) => { row.eventDigest = '0'.repeat(64); }, (s, row) => { delete row.evidenceId; },
    (s, row) => { delete row.until; }, (s, row) => { row.through = '2030'; },
    (s, row) => { row.kind = 'rumour'; }, (s, row) => { s.windows.push(clone(row)); },
    s => { s.story.binding.integrity = 'other'; }, s => { s.scope.timelineId = 'other'; },
    s => { s.scope.permissionRevision++; }, s => { s.viewer = character('stranger'); },
    s => { delete s.revisionId; }, s => { s.layer = 'dream'; },
  ]) {
    const a = dated(await upstream(), '1727'), f = fixture(a);
    const row = arrival(a, a, '1728', '1730');
    const s = sceneFor(f, a, '1729', row);
    const [event] = f.readScene().events;
    f.reads.length = 0;
    change(s, row);
    assert.equal(f.resolveScene(event.reference), null);
    assert.deepEqual(f.readScene(), none);
    assert.deepEqual(f.reads, []);
  }
  for (const change of [s => { s.at = '1600'; }, s => { s.layer = 'recollection'; },
    s => { s.revisionId = 'rewritten'; }, s => { s.windows = []; }, s => { s.story.incarnation = 'other'; }]) {
    const a = dated(await upstream(), '1727'), f = fixture(a);
    const scene = sceneFor(f, a, '1729', arrival(a, a, '1728', '1730'));
    const dynamic = createUniverseLedger({ current: () => f.state, lookup: where => {
      change(scene);
      return f.lookup(where);
    } });
    assert.deepEqual(dynamic.readScene(), none);
  }
});

test('a character needs their own receipt as well as source visibility and a verified time limit', async () => {
  const a = dated(await upstream(), '2000-02-29'), f = fixture(a);
  f.state.viewer = character('gatekeeper');
  const row = arrival(a, a, '2000-03-01T05:00', '2000-03-02');
  const s = sceneFor(f, a, '2000-03-01T07:00', row);
  for (const learned of [null, { id: 'another', at: s.at }, { id: 'gatekeeper', at: '2000-03-01T04:00' },
    { id: 'gatekeeper', at: '2000-03-01T08:00' }, { id: 'gatekeeper', at: '2000-03' }]) {
    row.learned = learned;
    assert.deepEqual(f.readScene(), none);
  }
  delete row.until;
  row.through = s.at;
  row.learned = { id: 'gatekeeper', at: s.at };
  const [event] = f.readScene().events;
  assert.equal(event.summary, a.record.summary);
  s.at = '2000-03-01T07:01';
  assert.deepEqual(f.readScene(), none);
  s.at = row.through;
  a.proof.entry.readerVisibility = { scope: 'limited', viewerIds: ['reader'] };
  assert.equal(f.resolveScene(event.reference), null);
  a.proof.entry.readerVisibility = { scope: 'mainline' };
  a.proof.message.mes += '改文';
  assert.deepEqual(f.readScene(), none);
  a.proof.message.mes = a.record.summary;
  f.state.records.push({ scope, story: a.record.story, id: 'news', version: 2, state: 'withdrawn', reason: 'manual' });
  assert.deepEqual(f.readScene(), none);
});

test('a user confirmation binds the independent chronology, and an edit cannot reuse its digest', async () => {
  const point = value => ({ calendar: '永和纪年', revisionId: 'v1', unit: 'day', earliest: value, latest: value });
  const a = dated(await upstream(), '永和三年立秋', point(5));
  a.record.source = { kind: 'user_confirmation', recordId: 'day-review', revisionId: 'date-1' };
  a.proof = { scope, story: a.record.story, ...a.record.source, decision: 'confirm_fact', digest: universeEventDigest(a.record) };
  const f = fixture(a);
  const window = arrival(a, a, point(7), point(10));
  sceneFor(f, a, point(8), window);
  assert.equal(f.readScene().events.length, 1);
  a.record.when = point(6);
  assert.deepEqual(f.readScene(), none);
  window.eventDigest = universeEventDigest(a.record);
  assert.notEqual(window.eventDigest, a.proof.digest);
  assert.deepEqual(f.readScene(), none);
  a.proof.digest = window.eventDigest;
  assert.equal(f.readScene().events.length, 1);
});

test('time precision cannot be silently narrowed or a past closure used as present after reopening', async () => {
  const a = dated(await upstream(), '公元1727年6月3日'), f = fixture(a);
  const end = '1727-06-05T06:00';
  const current = arrival(a, a, '1727-06-04', end);
  const history = arrival(a, a, '1727-06-06', '1728', { kind: 'history', evidenceId: 'local-archive' });
  const scene = sceneFor(f, a, '1727-06-05T05:59', history, current);
  assert.equal(f.readScene().events[0].kind, 'effect');
  scene.at = end;
  assert.deepEqual(f.readScene(), none);
  scene.at = '1727-06-07';
  assert.equal(f.readScene().events[0].kind, 'history');
  for (const precision of ['month', 'year', 'relative', 'unknown']) {
    a.record.precision = precision;
    history.eventDigest = universeEventDigest(a.record);
    assert.deepEqual(f.readScene(), none);
  }
});

test('withdrawing an explanation leaves an independently witnessed consequence intact', async t => {
  const { A, B } = await storyLines(t);
  const a = dated(await sample('A', A), '1727-06-03T20:00');
  const b = dated(await sample('B', B), '1727-06-03T21:00');
  const f = fixture(a, b);
  const at = '1727-06-04T06:00';
  sceneFor(f, b, at, arrival(a, b, at, '1727-06-05', { kind: 'history' }),
    arrival(b, b, '1727-06-03T21:00', '1727-06-05', { evidenceId: 'witness' }));
  const [explanation, sight] = f.readScene().events;
  assert.equal(explanation.summary, A.fact);
  assert.equal(sight.summary, B.fact);
  f.state.records.push({ scope, story: a.record.story, id: 'news', version: 2, state: 'withdrawn', reason: 'manual' });
  f.state.revision++;
  assert.equal(f.resolveScene(explanation.reference), null);
  assert.deepEqual(f.readScene().events.map(event => event.summary), [B.fact]);
  assert.deepEqual(f.readScene().history, []);
});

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
