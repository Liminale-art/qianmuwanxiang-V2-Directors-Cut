import test from 'node:test';
import assert from 'node:assert/strict';
import { createUniverseLedger, universeEventDigest, UNIVERSE_LEDGER_SCHEMA } from '../features/narrative/qianmu-universe-ledger.js';
import { QIANMU_NARRATIVE_CONTEXT_SCHEMA } from '../features/narrative/qianmu-narrative-context.js';
import { fingerprintMessages } from '../yimu/contract.mjs';

const tick = n => ({ calendar: '河历', unit: 'day', revisionId: 'r1', earliest: n, latest: n });
const story = id => ({ id, incarnation: id + '-1', binding: { avatar: 'Lin.png', file: id, integrity: 'same' } });
const local = story => ({ storyId: story.id, incarnation: story.incarnation });
const none = { events: [], history: [] };
const clone = structuredClone;

function fixture(count = 1) {
  const scope = { accountId: 'me', universeId: 'river', timelineId: 'summer', permissionRevision: 1 };
  const source = story('商会'), target = story('南岸');
  const people = Array.from({ length: count }, (_, i) => ({ ...local(target), personId: 'p' + i, id: 'local' + i,
    aliases: ['alias' + i], name: '阿林', continuityId: 'life' + i, from: tick(1), through: tick(40) }));
  const cast = { scope: clone(scope), revisionId: 'roster1', people, contacts: [], memberships: [], presences: [] };
  const scene = { scope, story: target, revisionId: 's1', layer: 'present', at: tick(20), windows: [] };
  const state = { schema: UNIVERSE_LEDGER_SCHEMA, scope, enabled: true, revision: 1, stories: [source, target],
    records: [], scene, cast };
  const select = (i, id = people[i].id) => {
    state.viewer = scene.viewer = { kind: 'character', id, personId: people[i].personId };
  };
  select(0);
  const proofs = new Map(), reads = [];
  const lookup = where => { reads.push(where); return proofs.get(where.recordId); };
  function add(kind = 'organization', summary = '渡口今日停航。', hiddenFrom = []) {
    const id = 'f' + state.records.length;
    const record = { scope, story: source, id, version: 1, state: 'confirmed', type: 'transport',
      visibility: kind === 'organization' || kind === 'personal' ? 'shared' : 'public',
      location: '渡口', precision: 'instant', participants: [], parents: [], when: tick(3), summary,
      narrativeContext: { schema: QIANMU_NARRATIVE_CONTEXT_SCHEMA, chatKey: source.binding.file, claim: 'fact',
        time: { layer: 'past', label: '六月初三' }, branch: { kind: 'mainline', id: 'mainline' },
        knowledge: { knownBy: kind === 'personal' ? ['scribe'] : [], hiddenFrom } },
      source: { kind: 'user_confirmation', recordId: id, revisionId: '1' } };
    if (kind !== 'personal') record.audience = { kind, place: '渡口', channel: 'board',
      ...(kind === 'organization' && { organizationId: 'guild', roleId: 'keeper' }) };
    const proof = { scope, story: source, ...record.source, decision: 'confirm_fact', digest: universeEventDigest(record) };
    proofs.set(id, proof);
    state.records.push(record);
    const window = { ...local(target), eventDigest: proof.digest, evidenceId: 'delivery-' + id,
      arrived: tick(5), kind: 'effect', through: tick(30) };
    scene.windows.push(window);
    const contact = (i, at = 7) => {
      const who = { ...local(target), personId: people[i].personId };
      const suffix = id + '-' + i;
      const receipt = { ...who, id: 'read-' + suffix, eventDigest: window.eventDigest, evidenceId: window.evidenceId,
        kind, at: tick(at) };
      if (kind !== 'personal') {
        receipt.channel = 'board';
        receipt.presenceId = 'here-' + suffix;
        cast.presences.push({ ...who, id: receipt.presenceId, place: '渡口', from: tick(1), through: tick(9) });
      }
      if (kind === 'organization') {
        receipt.membershipId = 'staff-' + suffix;
        cast.memberships.push({ ...who, id: receipt.membershipId, organizationId: 'guild', roleId: 'keeper',
          from: tick(2), through: tick(10) });
      }
      cast.contacts.push(receipt);
      return receipt;
    };
    return { record, proof, window, contact };
  }
  return { state, cast, scene, select, source, target, add, reads, lookup, ...createUniverseLedger({ current: () => state, lookup }) };
}

function personal() {
  const f = fixture(2), item = f.add('personal', '我曾在北堤守闸。');
  f.cast.people.push({ ...clone(f.cast.people[0]), ...local(f.source), id: 'secretary', aliases: ['scribe'] });
  const receipt = item.contact(0);
  return { ...f, ...item, receipt };
}

test('a registered alias follows the same life across stories, display names and duplicate local ids do not', () => {
  const f = personal();
  f.select(0, 'alias0');
  const [row] = f.readScene().events;
  assert.equal(row.summary, f.record.summary);
  assert.deepEqual(f.resolveScene(row.reference), row);
  f.select(1);
  f.contact(1);
  assert.deepEqual(f.readScene(), none);
  f.select(0, '阿林');
  assert.deepEqual(f.readScene(), none);
  f.select(0);
  f.cast.people[1].aliases.push('local0');
  assert.deepEqual(f.readScene(), none);
});

test('a copied local identifier and a legacy learned time cannot turn a namesake into the source actor', () => {
  const f = personal();
  f.cast.people[1].id = 'scribe';
  f.select(1);
  f.window.learned = { id: 'scribe', at: tick(7) };
  f.contact(1);
  assert.deepEqual(f.readScene(), none);
  assert.equal(f.reads.length, 0);
});

test('one hundred members share one bulletin, only the people with evidence at the time know it', () => {
  const f = fixture(100);
  const { contact, record } = f.add('organization', '商会暂停发船。', ['alias99']);
  for (let i = 0; i < 100; i++) if (i !== 4) contact(i);
  f.cast.memberships[1].from = tick(6);
  f.cast.presences[2].through = tick(6);
  f.cast.memberships[3].roleId = 'other';
  const before = clone(f.state.records), informed = [];
  for (let i = 0; i < 100; i++) {
    f.select(i);
    const { events, history } = f.readScene();
    assert.deepEqual(history, []);
    if (!events.length) continue;
    assert.equal(events.length, 1);
    assert.equal(events[0].summary, record.summary);
    assert.doesNotMatch(JSON.stringify(events), /staff-|life|guild|alias|local|商会内部名册|阿林/);
    informed.push(i);
  }
  assert.deepEqual(informed, [0, ...Array.from({ length: 94 }, (_, i) => i + 5)]);
  assert.equal(f.reads.length, 95);
  assert.deepEqual(f.state.records, before);
  assert.equal(f.state.records.length, 1);
  assert.equal(f.scene.windows.length, 1);
});

test('an older self can remember the earlier receipt but the young self cannot borrow later knowledge', () => {
  const f = personal();
  const later = f.add('personal', '我在晚年才见到那封信。');
  later.contact(0, 19);
  assert.deepEqual(f.readScene().events.map(e => e.summary), [f.record.summary, later.record.summary]);
  f.cast.people[0].through = tick(12);
  assert.deepEqual(f.readScene().events.map(e => e.summary), [f.record.summary]);
  f.cast.people[0].through = tick(40);
  f.scene.at = tick(10);
  f.scene.layer = 'recollection';
  assert.deepEqual(f.readScene().events.map(e => e.summary), [f.record.summary]);
  f.cast.people[2].from = tick(8);
  assert.deepEqual(f.readScene(), none);
});

test('identity requires the same registered life, scope, incarnation, viewer and source identifiers', () => {
  for (const change of [
    f => { f.cast.people[2].continuityId = 'prior-life'; },
    f => { f.cast.people[2].incarnation = 'recreated'; },
    f => { f.cast.people[2].aliases = ['unknown']; },
    f => { f.cast.people[2].personId = 'other'; },
    f => { f.cast.people.push(clone(f.cast.people[2])); },
    f => { f.cast.scope.timelineId = 'parallel'; }, f => { f.cast.scope.universeId = 'elsewhere'; },
    f => { f.cast.scope.permissionRevision++; }, f => { f.cast.scope.accountId = 'another'; },
    f => { f.scene.viewer = { ...f.scene.viewer, personId: 'other' }; },
    f => { delete f.state.cast; }, f => { delete f.state.viewer.personId; },
    f => { f.receipt.personId = 'p1'; }, f => { f.receipt.incarnation = 'recreated'; },
    f => { f.receipt.evidenceId = 'other'; }, f => { f.receipt.at = tick(4); },
    f => { f.receipt.at = tick(21); }, f => { f.receipt.at = { ...tick(19), latest: 21 }; },
    f => { f.cast.contacts.push(clone(f.receipt)); },
  ]) {
    const f = personal();
    change(f);
    assert.deepEqual(f.readScene(), none);
    assert.deepEqual(f.reads, []);
  }
});

test('source, alias and personal exclusions all win over positive contact', () => {
  for (const hidden of ['p0', 'alias0', 'secretary', 'scribe', 'local0']) {
    const f = personal();
    f.record.narrativeContext.knowledge.hiddenFrom.push(hidden);
    f.receipt.eventDigest = f.window.eventDigest = f.proof.digest = universeEventDigest(f.record);
    assert.deepEqual(f.readScene(), none);
    assert.deepEqual(f.reads, []);
  }
});

test('40 exclusions remain intact, 41 never truncates or turns an allow-list into public access', () => {
  const f = fixture();
  const ids = Array.from({ length: 40 }, (_, i) => 'other' + i);
  const item = f.add('notice', '码头告示写着停航。', ids);
  item.contact(0);
  assert.equal(f.readScene().events.length, 1);
  ids.push('p0');
  assert.throws(() => universeEventDigest(item.record));
  assert.deepEqual(f.readScene(), none);
  ids.pop();
  item.record.narrativeContext.knowledge.knownBy = ['only-me'];
  assert.throws(() => universeEventDigest(item.record));
  assert.deepEqual(f.readScene(), none);
  delete item.record.audience;
  item.record.narrativeContext.knowledge.knownBy = ids;
  assert.ok(universeEventDigest(item.record));
  ids.push('alias0');
  assert.throws(() => universeEventDigest(item.record));
  assert.deepEqual(f.readScene(), none);
});

test('a notice, a personal sighting and an organizational dispatch are independent channels', () => {
  const f = fixture(2);
  const notice = f.add('notice', '公示牌上贴着停航告示。');
  const seen = f.add('witness', '缆绳还系在岸边。');
  const why = f.add('organization', '分会接到了封航令。');
  const rumor = f.add('notice', '码头上有人传言北堤决口。');
  notice.contact(0);
  seen.contact(1);
  why.contact(0);
  rumor.contact(1);
  assert.deepEqual(f.readScene().events.map(e => e.summary), [notice.record.summary, why.record.summary]);
  f.select(1);
  assert.deepEqual(f.readScene().events.map(e => e.summary), [seen.record.summary, rumor.record.summary]);
  f.cast.presences[1].place = '城外';
  assert.deepEqual(f.readScene().events.map(e => e.summary), [rumor.record.summary]);
  f.cast.contacts[3].channel = 'different';
  assert.deepEqual(f.readScene(), none);
});

test('membership and presence are checked at the time, an expired office does not erase what was learned', () => {
  const f = fixture(2);
  const item = f.add();
  const receipt = item.contact(0);
  const [member] = f.cast.memberships;
  const [presence] = f.cast.presences;
  member.from = tick(5);
  member.through = presence.through = tick(7);
  assert.equal(f.readScene().events.length, 1);
  for (const [row, field, wrong] of [
    [member, 'from', tick(6)], [member, 'through', tick(6)], [member, 'organizationId', 'other'],
    [member, 'personId', 'p1'], [member, 'roleId', 'guest'], [member, 'incarnation', 'other'],
    [presence, 'personId', 'p1'], [presence, 'place', '城外'], [presence, 'through', tick(6)],
    [receipt, 'presenceId', 'another'], [receipt, 'membershipId', 'another'], [receipt, 'kind', 'notice'],
  ]) {
    const previous = row[field];
    row[field] = wrong;
    assert.deepEqual(f.readScene(), none);
    row[field] = previous;
  }
  f.cast.memberships.push(clone(member));
  assert.deepEqual(f.readScene(), none);
});

test('no personal receipt is invented by a roster, a visible notice or a legacy shortcut', () => {
  const f = fixture();
  const item = f.add('notice');
  item.window.learned = { id: 'local0', at: tick(6) };
  assert.deepEqual(f.readScene(), none);
  const contact = item.contact(0);
  f.cast.contacts.push({ ...contact, id: 'heard-again' });
  assert.equal(f.readScene().events.length, 1);
  delete f.state.cast;
  delete f.state.viewer.personId;
  assert.deepEqual(f.readScene(), none);
});

test('a user confirmation binds the communication channel, place, role and explicit audience', () => {
  const f = fixture();
  const item = f.add();
  const contact = item.contact(0);
  const [row] = f.readScene().events;
  item.record.audience.channel = contact.channel = 'new-board';
  contact.eventDigest = item.window.eventDigest = universeEventDigest(item.record);
  assert.equal(f.resolveScene(row.reference), null);
  assert.deepEqual(f.readScene(), none);
  item.proof.digest = item.window.eventDigest;
  assert.equal(f.readScene().events.length, 1);
  item.record.audience.extra = 'wider';
  assert.throws(() => universeEventDigest(item.record));
  delete item.record.audience.extra;
  item.record.audience = { kind: 'notice', channel: 'board', place: '渡口' };
  assert.throws(() => universeEventDigest(item.record));
});

async function prose() {
  const f = fixture();
  const item = f.add();
  const receipt = item.contact(0);
  const { record, proof } = item;
  const message = { name: '驿吏', mes: record.summary + '无人知道的另一句。', send_date: 'day-5' };
  const [fingerprint] = await fingerprintMessages([message]);
  const source = { kind: 'prose', recordId: record.id, revisionId: 'r1', floor: 2 };
  record.source = { ...source, entryId: 'entry', offset: 0, swipeId: 0, fingerprint };
  const entry = { entryId: 'entry', owner: { chatKey: record.story.binding.file },
    source: { ...source, narrativeContext: clone(record.narrativeContext) },
    fact: { summary: record.summary, subjectIds: [] }, confidence: { state: 'confirmed' },
    readerVisibility: { scope: 'mainline' }, continuity: { state: 'active' } };
  Object.assign(proof, source, { entry, message, audience: clone(record.audience), when: clone(record.when) });
  receipt.eventDigest = item.window.eventDigest = universeEventDigest(record);
  return { ...f, ...item, entry, message };
}

test('prose needs its own distribution evidence and personal exclusions still override a public announcement', async () => {
  const f = await prose();
  const [event] = f.readScene().events;
  assert.equal(event.summary, f.record.summary);
  assert.ok(!JSON.stringify(event).includes('无人知道'));
  f.entry.readerVisibility = { scope: 'limited', viewerIds: ['another'] };
  assert.deepEqual(f.readScene(), none);
  f.entry.readerVisibility.viewerIds = ['p0'];
  assert.equal(f.readScene().events.length, 1);
  f.entry.readerVisibility.hiddenFrom = ['alias0'];
  assert.deepEqual(f.readScene(), none);
  f.entry.readerVisibility = { scope: 'mainline', hiddenFrom: Array(40).fill('another').concat('p0') };
  assert.deepEqual(f.readScene(), none);
  f.entry.readerVisibility = { scope: 'mainline' };
  f.proof.audience.roleId = 'other';
  assert.deepEqual(f.readScene(), none);
  delete f.proof.audience;
  assert.deepEqual(f.readScene(), none);
  f.proof.audience = clone(f.record.audience);
  f.message.mes += '修订';
  assert.equal(f.resolveScene(event.reference), null);
});

test('a live change of viewer, contact or roster discards the in-flight result and stale references', () => {
  for (const change of [
    f => { f.cast.contacts = []; }, f => { f.cast.revisionId = 'new'; },
    f => { f.cast.people[0].through = tick(4); }, f => { f.select(1); },
    f => { f.cast.people[2].aliases = []; },
  ]) {
    const f = personal();
    const [event] = f.readScene().events;
    const dynamic = createUniverseLedger({ current: () => f.state, lookup(where) { change(f); return f.lookup(where); } });
    assert.deepEqual(dynamic.readScene(), none);
    assert.equal(f.resolveScene(event.reference), null);
  }
});

test('a stable person key cannot be borrowed from a different actor’s local alias on a limited original', async () => {
  const f = await prose();
  f.entry.readerVisibility = { scope: 'limited', viewerIds: ['p0'] };
  f.cast.people.push({ ...local(f.source), personId: 'p9', id: 'secretary', aliases: ['p0'],
    continuityId: 'other-life', from: tick(1), through: tick(15) });
  assert.deepEqual(f.readScene(), none);
});

test('a confirmed personal fact can use the stable key once the original identity has been established', () => {
  const f = personal();
  f.record.narrativeContext.knowledge.knownBy = ['p0'];
  f.receipt.eventDigest = f.window.eventDigest = f.proof.digest = universeEventDigest(f.record);
  assert.equal(f.readScene().events.length, 1);
  f.cast.people.pop();
  assert.deepEqual(f.readScene(), none);
});

test('scene slots follow relevant intersections only after validation, with one place per fact', () => {
  const f = fixture();
  const remote = f.add('notice', '远渡口仍可行船。');
  const missed = f.add('notice', '当事人尚未听说的私事。');
  const blocked = f.add('organization', '货船无法离港。');
  const bystander = f.add('witness', '雨水漫上栈桥。');
  const other = f.add('notice', '城门换了灯。');
  for (const item of [remote, blocked, bystander, other]) item.contact(0);
  const rank = (item, reason) => ({ eventDigest: item.window.eventDigest, reason });
  f.scene.focus = { limit: 2, items: [rank(remote, 'distant'), rank(missed, 'participant'), rank(bystander, 'witness'),
    rank(blocked, 'organization'), rank(blocked, 'obstacle')] };
  const rows = f.readScene().events;
  assert.deepEqual(rows.map(e => e.summary), [blocked.record.summary, bystander.record.summary]);
  assert.ok(!f.reads.some(where => [other.record.id, missed.record.id].includes(where.recordId)));
  assert.deepEqual(f.resolveScene(rows[1].reference), rows[1]);
  blocked.proof.decision = 'revoke';
  const fallback = f.readScene().events;
  assert.deepEqual(fallback.map(e => e.summary), [bystander.record.summary, remote.record.summary]);
  blocked.proof.decision = 'confirm_fact';
  assert.equal(f.resolveScene(fallback[1].reference), null);
  f.scene.focus.limit = 0;
  assert.deepEqual(f.readScene(), none);
  f.scene.focus.limit = -1;
  assert.deepEqual(f.readScene(), none);
});
