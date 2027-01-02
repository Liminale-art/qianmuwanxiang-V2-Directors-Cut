import test from 'node:test';
import assert from 'node:assert/strict';
import { createUniverseLedger, universeEventDigest, UNIVERSE_LEDGER_SCHEMA } from '../features/narrative/qianmu-universe-ledger.js';
import { QIANMU_NARRATIVE_CONTEXT_SCHEMA } from '../features/narrative/qianmu-narrative-context.js';

const clone = structuredClone;
const none = { events: [], history: [] };
const character = id => ({ kind: 'character', id });
const tick = (n, calendar = '河历') => ({ calendar, revisionId: 'v1', unit: '时', earliest: n, latest: n });
const story = id => ({ id, incarnation: id + '-instance', binding: { avatar: 'Lin.png', file: id, integrity: 'same' } });

function fixture(kind = 'fork', options = {}) {
  const a = story('上游'), b = story('渡口');
  const scope = { accountId: 'me', universeId: 'river', timelineId: 'A', permissionRevision: 2 };
  const dest = { ...scope, timelineId: options.line ?? 'B' };
  const viewer = character('驿吏甲'), recipient = character('驿吏乙');
  const base = { schema: UNIVERSE_LEDGER_SCHEMA, enabled: true, revision: 1 };
  const fact = { scope, story: a, id: 'event', version: 1, state: 'confirmed',
    type: options.type ?? (kind === 'fork' || kind === 'loop' ? 'transport' : 'message'),
    visibility: 'shared', location: '北堤', precision: 'instant', participants: [], parents: [],
    summary: options.text ?? (kind === 'fork' || kind === 'loop' ? '北堤已关闸。' : '异地公文写着六月封航。'),
    when: tick(options.when ?? 4),
    narrativeContext: { schema: QIANMU_NARRATIVE_CONTEXT_SCHEMA, chatKey: a.binding.file,
      claim: 'fact', time: { layer: 'past', label: '六月初三' }, branch: { kind: 'mainline', id: 'mainline' },
      knowledge: { knownBy: [viewer.id], hiddenFrom: [] } },
    source: { kind: 'user_confirmation', recordId: 'confirmed', revisionId: 'v1' } };
  const eventDigest = universeEventDigest(fact);
  const proof = { ...fact.source, scope, story: a, decision: 'confirm_fact', digest: eventDigest };
  const source = { ...base, scope, viewer, stories: [a], records: [fact] };
  const route = { id: 'trip-1', revisionId: 'receipt-v1', kind, eventDigest, knownAt: tick(5), departed: tick(6),
    from: { scope, story: a, viewer }, to: { scope: dest, story: b, viewer: recipient }, deliveryId: 'delivery-' + dest.timelineId };
  const arrival = kind === 'fork' ? 6 : kind === 'loop' || kind === 'rewind' ? 1 : 8;
  const window = { storyId: b.id, incarnation: b.incarnation, eventDigest, evidenceId: route.deliveryId, kind: 'history',
    arrived: tick(arrival), learned: { id: recipient.id, at: tick(arrival) }, through: tick(20) };
  const scene = { scope: dest, story: b, viewer: recipient, revisionId: 'scene-1', layer: 'present',
    at: tick(10), windows: [], transfers: [{ route, window }] };
  const target = { ...base, scope: dest, viewer: recipient, stories: [b], records: [], scene };
  if (['fork', 'mail', 'rewind'].includes(kind)) {
    route.origin = { id: 'cut', revisionId: 'cut-v1' };
    target.origin = { ...route.origin, kind: kind === 'rewind' ? 'rewind' : 'fork',
      from: clone(scope), at: tick(kind === 'rewind' ? 1 : 6), pins: [eventDigest] };
  }
  if (kind === 'mail') route.departed = tick(5);
  if (kind === 'passage' || kind === 'rewind') {
    route.cargo = fact.type;
    route.channel = { id: '井口', revisionId: 'gate-v1', entry: '北堤', exit: '渡口', opens: tick(5), until: tick(7), landed: tick(arrival) };
  }
  if (kind === 'loop') {
    route.loop = { id: '雨夜', from: 2, to: 3, reset: tick(1) };
    source.round = { id: '雨夜', index: 2 };
    target.round = { id: '雨夜', index: 3, keepers: [{ from: viewer.id, to: recipient.id }] };
  }
  const grant = () => { source.grants = [clone(route)]; };
  grant();
  const calls = [];
  const provider = { current: () => source, lookup(where) { calls.push(where); return proof; } };
  const args = { current: () => target, lookup: () => null,
    sourceFor(where) { calls.push(where); return provider; } };
  return { source, target, scene, route, window, grant, fact, proof, provider, args, calls, ...createUniverseLedger(args) };
}

test('the same closed gate can be inherited after the event but not before it', () => {
  const f = fixture();
  const [row] = f.readScene().events;
  assert.equal(row.summary, '北堤已关闸。');
  assert.deepEqual(f.resolveScene(row.reference), row);
  assert.deepEqual(f.read(), none);
  assert.equal(f.resolve(row.reference), null);
  assert.deepEqual(f.calls[0], f.route.from);
  assert.ok(!JSON.stringify(row).includes('驿吏'));
  assert.deepEqual(fixture('fork', { when: 7 }).readScene(), none);
  f.scene.at = tick(5);
  assert.equal(f.resolveScene(row.reference), null);
});

test('an ancient inscription first read after the split is not inherited retroactively', () => {
  const f = fixture('fork', { when: -800, text: '旧碑刻有六月闭闸。' });
  f.route.knownAt = tick(7);
  f.grant();
  assert.deepEqual(f.readScene(), none);
  assert.equal(f.calls.length, 0);
  f.route.knownAt = tick(5);
  f.grant();
  assert.equal(f.readScene().events.length, 1);
  f.target.origin.pins = [];
  assert.deepEqual(f.readScene(), none);
});

test('a frozen cut binds its version, history, arrival and scope, including reader access', () => {
  for (const change of [
    f => { f.target.origin.revisionId = 'cut-v2'; }, f => { f.target.origin.at = tick(7); },
    f => { f.target.origin.from.timelineId = 'another'; }, f => { f.target.origin.kind = 'rewind'; },
    f => { f.target.scope.universeId = 'parallel'; }, f => { f.route.knownAt = tick(3); },
    f => { f.window.learned.at = tick(9); }, f => { f.window.arrived = tick(5); },
  ]) {
    const f = fixture();
    change(f);
    f.grant();
    assert.deepEqual(f.readScene(), none);
  }
  const f = fixture();
  f.source.viewer = f.route.from.viewer = { kind: 'reader' };
  f.grant();
  assert.deepEqual(f.readScene(), none);
  f.target.viewer = f.scene.viewer = f.route.to.viewer = { kind: 'reader' };
  delete f.window.learned;
  f.grant();
  assert.equal(f.readScene().events.length, 1);
});

test('a pre-fork letter needs independent delivery in each line and personal receipt', () => {
  const left = fixture('mail'), right = fixture('mail', { line: 'C' });
  right.window.arrived = tick(9);
  right.window.learned.at = tick(11);
  const [letter] = left.readScene().events;
  assert.equal(letter.summary, '异地公文写着六月封航。');
  assert.deepEqual(right.readScene(), none);
  right.scene.at = tick(11);
  assert.equal(right.readScene().events.length, 1);
  assert.equal(right.resolveScene(letter.reference), null);
  right.window.evidenceId = left.window.evidenceId;
  assert.deepEqual(right.readScene(), none);
  left.route.departed = tick(7);
  left.grant();
  assert.deepEqual(left.readScene(), none);
});

test('parallel counterparts share neither knowledge nor credentials, even with the same name', () => {
  const f = fixture('passage');
  f.target.scope.universeId = 'other-river';
  f.grant();
  const [row] = f.readScene().events;
  assert.deepEqual(row, { reference: row.reference, summary: f.fact.summary, type: 'message', kind: 'history' });
  f.route.to.viewer.id = f.source.viewer.id;
  f.window.learned.id = f.source.viewer.id;
  assert.deepEqual(f.readScene(), none);
  assert.equal(f.resolveScene(row.reference), null);
  f.source.grants = [];
  assert.deepEqual(f.readScene(), none);
});

test('each crossing is bound to the actual payload, direction, contact and opening interval', () => {
  for (const type of ['person', 'object', 'message']) {
    const f = fixture('passage', { type, text: type === 'person' ? '驿吏来到井边。' : '一纸异地公文。' });
    assert.equal(f.readScene().events[0].type, type);
    f.scene.at = tick(7);
    assert.deepEqual(f.readScene(), none);
  }
  for (const change of [
    f => { f.route.cargo = 'person'; }, f => { delete f.route.channel.entry; },
    f => { f.route.channel.exit = '*'; }, f => { delete f.route.channel.revisionId; },
    f => { f.route.channel.opens = tick(7); }, f => { f.route.channel.until = tick(6); },
    f => { f.route.channel.landed = tick(9); }, f => { f.route.channel.landed = tick(5); },
    f => { f.window.kind = 'effect'; }, f => { delete f.window.learned; },
    f => { f.route.knownAt = tick(7); }, f => { f.route.departed.latest = 7; },
    f => { [f.route.from, f.route.to] = [f.route.to, f.route.from]; },
  ]) {
    const f = fixture('passage');
    change(f);
    f.grant();
    assert.deepEqual(f.readScene(), none);
  }
  assert.deepEqual(fixture('passage', { type: 'transport' }).readScene(), none);
});

test('a passage transfers the letter only, preserving the local open gate independently', () => {
  const f = fixture('passage');
  const story = f.scene.story;
  const local = { ...clone(f.fact), scope: f.target.scope, story, type: 'transport', summary: '渡口闸门开着。',
    narrativeContext: { ...f.fact.narrativeContext, chatKey: story.binding.file, knowledge: { knownBy: [f.target.viewer.id], hiddenFrom: [] } } };
  const digest = universeEventDigest(local);
  f.target.records.push(local, clone(f.fact));
  f.scene.windows.push({ ...f.window, eventDigest: digest, kind: 'effect' }, clone(f.window));
  const ledger = createUniverseLedger({ ...f.args, lookup: () => ({ ...f.proof, story, scope: f.target.scope, digest }) });
  assert.deepEqual(ledger.readScene().events.map(e => e.kind), ['effect', 'history']);
  f.provider.lookup = () => { throw new Error('offline'); };
  assert.deepEqual(ledger.readScene().events.map(e => e.summary), ['渡口闸门开着。']);
  f.scene.transfers = [];
  assert.deepEqual(ledger.readScene().events.map(e => e.summary), ['渡口闸门开着。']);
});

test('no indirect re-export, local fallback, self-grant or ambiguity between two journeys', () => {
  for (const change of [
    f => { f.source.scene = f.scene; }, f => { f.source.enabled = false; },
    f => { f.source.grants.push(clone(f.route)); }, f => { delete f.source.grants; },
    f => { f.scene.transfers.push(clone(f.scene.transfers[0])); },
    f => { f.route.channel.exit = '东渡口'; }, f => { f.route.revisionId = 'next'; },
    f => { f.target.scope.timelineId = 'A'; f.grant(); },
    f => { f.target.scope.accountId = 'elsewhere'; f.grant(); },
  ]) {
    const f = fixture('passage');
    change(f);
    assert.deepEqual(f.readScene(), none);
    assert.ok(!f.calls.some(call => call.recordId));
  }
  const f = fixture('passage');
  assert.deepEqual(createUniverseLedger({ ...f.args, sourceFor: undefined }).readScene(), none);
  const [row] = f.readScene().events;
  f.calls.length = 0;
  f.route.id = 'trip-2';
  assert.equal(f.resolveScene(row.reference), null);
  assert.equal(f.calls.length, 0);
});

test('the approved source story cannot be substituted for a different registered story', () => {
  const f = fixture('passage');
  const other = story('附近');
  f.source.stories.push(other);
  f.route.from.story = other;
  f.grant();
  assert.deepEqual(f.readScene(), none);
  assert.ok(!f.calls.some(call => call.recordId));
});

test('a time jump backward must land in an explicitly pinned new branch, never overwrite the source', () => {
  const f = fixture('rewind');
  const before = clone(f.source);
  assert.equal(f.readScene().events.length, 1);
  assert.deepEqual(f.source, before);
  for (const change of [
    f => { delete f.target.origin; }, f => { f.target.origin.at = tick(2); },
    f => { f.target.scope.timelineId = 'A'; }, f => { f.route.kind = 'passage'; },
    f => { f.target.origin.pins = []; }, f => { f.route.channel.landed = tick(6); },
  ]) {
    const item = fixture('rewind');
    change(item);
    item.grant();
    assert.deepEqual(item.readScene(), none);
  }
});

test('a loop carries a designated person’s prior knowledge only to the next round', () => {
  const f = fixture('loop');
  const [row] = f.readScene().events;
  assert.equal(row.kind, 'history');
  f.target.round.index++;
  assert.equal(f.resolveScene(row.reference), null);
  for (const change of [
    f => { f.target.round.keepers = []; }, f => { f.source.round.id = 'another'; },
    f => { f.source.round.index = 1; }, f => { f.target.round.keepers[0].to = '同名者'; },
    f => { f.route.loop.to = f.target.round.index = 4; }, f => { f.route.knownAt = tick(7); },
    f => { f.window.kind = 'effect'; }, f => { f.route.loop.reset = tick(2); },
  ]) {
    const item = fixture('loop');
    change(item);
    item.grant();
    assert.deepEqual(item.readScene(), none);
  }
});

function clocks(landing) {
  const f = fixture('passage');
  const local = n => tick(n, '岛历');
  f.route.channel.landed = local(landing);
  f.window.arrived = local(landing);
  f.window.learned.at = local(landing);
  f.window.through = local(130);
  f.scene.at = local(125);
  f.grant();
  return f;
}

test('a single isolated crossing never extrapolates a second trip between two clocks', () => {
  const f = clocks(112);
  const [row] = f.readScene().events;
  assert.ok(row);
  f.route.channel.landed = tick(111, '岛历');
  assert.deepEqual(f.readScene(), none);
  f.grant();
  assert.equal(f.resolveScene(row.reference), null);
  assert.equal(f.readScene().events.length, 1);
  delete f.route.channel.landed;
  f.grant();
  assert.deepEqual(f.readScene(), none);
});

test('an explicit 1 to 3 rate is exact, bounded and tied to both calendar versions', () => {
  const f = clocks(112);
  const rate = { id: 'island', revisionId: 'rate-1', source: tick(2), target: tick(100, '岛历'),
    through: tick(6), sourceTicks: 1, targetTicks: 3 };
  f.route.channel.rate = rate;
  f.grant();
  assert.equal(f.readScene().events.length, 1);
  for (const patch of [{ through: tick(5) }, { targetTicks: 4 }, { sourceTicks: 0 }, { sourceTicks: 1.5 },
    { source: tick(7) }, { target: { ...rate.target, revisionId: 'another' } }, { through: undefined }, { revisionId: '' },
    { sourceTicks: Number.MAX_SAFE_INTEGER, targetTicks: Number.MAX_SAFE_INTEGER - 1 }]) {
    f.route.channel.rate = { ...rate, ...patch };
    f.grant();
    assert.deepEqual(f.readScene(), none);
  }
});

test('a changed fact or withdrawn original cannot be silently replaced under a frozen pin', () => {
  for (const change of [
    f => { f.proof.decision = 'proposal'; }, f => { f.fact.summary = '另一封信'; },
    f => { f.source.records.push({ ...f.fact, version: 2, state: 'withdrawn', reason: 'manual' }); },
    f => { f.source.records.push({ ...f.fact, version: 2, summary: '替换' }); },
    f => { f.source.records.push({ ...f.fact, version: 1 }); },
    f => { f.fact.narrativeContext.knowledge.hiddenFrom.push('驿吏甲'); },
    f => { f.source.scope.permissionRevision++; }, f => { f.source.stories[0].incarnation = 'recreated'; },
  ]) {
    const f = fixture();
    const [row] = f.readScene().events;
    change(f);
    assert.equal(f.resolveScene(row.reference), null);
    assert.deepEqual(f.readScene(), none);
  }
});

test('checking the evidence revalidates both ends even if permission changes in the callback', () => {
  for (const change of [
    f => { f.source.revision++; }, f => { f.target.revision++; }, f => { f.source.grants.length = 0; },
    f => { f.scene.transfers = []; }, f => { f.target.origin.pins.length = 0; },
    f => { f.source.stories[0].binding.file = '同名'; }, f => { f.source.viewer.id = '同位者'; },
  ]) {
    const f = fixture();
    f.provider.lookup = () => { change(f); return f.proof; };
    assert.deepEqual(f.readScene(), none);
  }
});

test('a new confirmation with an earlier story date still falls outside the original cut', () => {
  const f = fixture();
  const replacement = { ...clone(f.fact), version: 2, when: tick(-10), summary: '旧碑上写的是复开。' };
  f.source.records.push(replacement);
  f.window.eventDigest = f.route.eventDigest = f.proof.digest = universeEventDigest(replacement);
  f.grant();
  assert.deepEqual(f.readScene(), none);
  assert.equal(f.calls.length, 0);
});

test('source dependencies from another story are rechecked without importing or disclosing them', () => {
  const f = fixture('passage');
  const upstream = story('密令');
  f.source.stories.push(upstream);
  const cause = { ...clone(f.fact), story: upstream, id: 'order', when: tick(2), summary: '使者奉了密令。',
    narrativeContext: { ...f.fact.narrativeContext, chatKey: upstream.binding.file, knowledge: { knownBy: [], hiddenFrom: ['驿吏甲'] } } };
  f.source.records.push(cause);
  f.fact.parents.push({ storyId: upstream.id, incarnation: upstream.incarnation, id: cause.id, version: 1 });
  f.window.eventDigest = f.route.eventDigest = f.proof.digest = universeEventDigest(f.fact);
  f.grant();
  const parentProof = { ...f.proof, story: upstream, digest: universeEventDigest(cause) };
  f.provider.lookup = where => where.story.id === upstream.id ? parentProof : f.proof;
  const view = f.readScene();
  assert.equal(view.events.length, 1);
  assert.ok(!JSON.stringify(view).includes('密令'));
  parentProof.decision = 'withdraw';
  assert.equal(f.resolveScene(view.events[0].reference), null);
});

test('facts from one provider share a graph, resolving one receipt checks only that fact', () => {
  const f = fixture('passage');
  const second = { ...clone(f.fact), id: 'another', summary: '驿站收到了另一封信。',
    source: { ...f.fact.source, recordId: 'second' } };
  const eventDigest = universeEventDigest(second);
  const route = { ...clone(f.route), id: 'trip-2', eventDigest, deliveryId: 'other' };
  f.scene.transfers.push({ route, window: { ...clone(f.window), eventDigest, evidenceId: route.deliveryId } });
  f.source.grants.push(clone(route));
  f.source.records.push(second);
  f.provider.lookup = where => {
    f.calls.push(where);
    return where.recordId === 'second' ? { ...f.proof, recordId: 'second', digest: eventDigest } : f.proof;
  };
  const rows = f.readScene().events;
  assert.equal(rows.length, 2);
  assert.equal(f.calls.length, 3);
  f.calls.length = 0;
  assert.deepEqual(f.resolveScene(rows[1].reference), rows[1]);
  assert.deepEqual(f.calls.map(c => c.recordId), [undefined, 'second']);
});

test('a transferred letter also requires contact by this particular recipient before their life cutoff', () => {
  const f = fixture('passage');
  const { story, viewer } = f.scene;
  viewer.personId = 'courier-B';
  const who = { personId: viewer.personId, storyId: story.id, incarnation: story.incarnation };
  const actor = { ...who, id: viewer.id, continuityId: 'life-B', from: tick(1), through: tick(8) };
  const receipt = { ...who, id: 'read-1', kind: 'transfer', eventDigest: f.route.eventDigest,
    routeId: f.route.id, routeRevision: f.route.revisionId, evidenceId: f.window.evidenceId, at: tick(8) };
  f.target.cast = { scope: clone(f.target.scope), revisionId: 'v1', people: [actor], contacts: [receipt] };
  f.scene.focus = { items: [{ eventDigest: receipt.eventDigest, reason: 'participant' }], limit: 1 };
  assert.deepEqual(f.readScene(), none);
  f.grant();
  const [event] = f.readScene().events;
  assert.equal(event.summary, f.fact.summary);
  actor.through = tick(7);
  assert.equal(f.resolveScene(event.reference), null);
  assert.deepEqual(f.readScene(), none);
  actor.through = tick(8);
  receipt.routeRevision = 'old';
  assert.deepEqual(f.readScene(), none);
  receipt.routeRevision = f.route.revisionId;
  receipt.personId = 'counterpart';
  assert.deepEqual(f.readScene(), none);
});
