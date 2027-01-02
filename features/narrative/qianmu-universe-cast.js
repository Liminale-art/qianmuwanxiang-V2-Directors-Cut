// A cast is local to one authorized timeline. Local ids and aliases are
// identifiers attested by the host, never display names or fuzzy matches.
import { reached, storyTime } from './qianmu-universe-time.js';

const id = s => typeof s === 'string' && s.length > 0 && s.length <= 160 && s.trim() === s
  && s !== '*' && s !== 'reader' && !/[\u0000-\u001f\u007f]/.test(s);
const here = (row, story) => row?.storyId === story.id && row.incarnation === story.incarnation;
const covers = (row, start, end = start) => row && reached(storyTime(row.from), start) && reached(end, storyTime(row.through));
const localIds = row => [row.id, ...(row.aliases ?? [])];
const assert = ok => { if (!ok) throw new Error('人物或接触凭据不完整'); };

// An audience describes the means of distribution of a confirmed public
// fact or a scoped dispatch. It cannot widen a personal allow-list.
export function audienceOf(raw) {
  const { kind, place, channel, organizationId, roleId } = raw;
  assert(id(place) && id(channel));
  if (kind === 'organization') {
    assert(id(organizationId) && id(roleId) && Object.keys(raw).length === 5);
    return { kind, place, channel, organizationId, roleId };
  }
  assert(['notice', 'witness'].includes(kind) && Object.keys(raw).length === 3);
  return { kind, place, channel };
}

function appearance(people, personId, story) {
  const local = people.filter(row => here(row, story));
  const matches = local.filter(row => row.personId === personId);
  const actor = matches[0];
  assert(matches.length <= 1 && (!actor || id(actor.continuityId)));
  // Stable ids may also occur in an original's visibility list. Even if
  // this person has no local role, nobody else may claim that key here.
  const keys = new Set([personId]);
  if (actor) {
    assert(actor.aliases === undefined || Array.isArray(actor.aliases));
    for (const key of localIds(actor)) {
      assert(id(key));
      keys.add(key);
    }
    assert(!people.some(row => row.personId !== personId && keys.has(row.personId)));
  }
  for (const row of local) {
    if (row === actor) continue;
    assert(id(row.personId) && (row.aliases === undefined || Array.isArray(row.aliases)));
    assert(!localIds(row).some(key => keys.has(key)));
  }
  return actor ?? null;
}

function indexById(rows = []) {
  const map = new Map();
  for (const row of rows) if (id(row?.id)) map.set(row.id, map.has(row.id) ? null : row);
  return map;
}

export function sceneCast(cast, { viewer, scene }) {
  const { personId } = viewer;
  assert(id(personId) && id(cast.revisionId) && Array.isArray(cast.people) && Array.isArray(cast.contacts));
  const self = appearance(cast.people, personId, scene.story);
  assert(self && localIds(self).includes(viewer.id));
  const actors = new Map([[scene.story.id, self]]);
  const own = row => here(row, scene.story) && row.personId === personId;
  const memberships = indexById(cast.memberships), presences = indexById(cast.presences);
  const receipts = new Map();
  for (const row of indexById(cast.contacts).values()) {
    if (!own(row)) continue;
    const at = storyTime(row.at);
    if (!covers(self, at) || !reached(at, scene.at)) continue;
    if (!receipts.has(row.eventDigest)) receipts.set(row.eventDigest, []);
    receipts.get(row.eventDigest).push({ row, at });
  }

  function received(event, window, origin, contact) {
    const { row, at } = contact;
    if (row.evidenceId !== window.evidenceId || !reached(window.arrived, at)) return false;
    const audience = event.audience;
    if (!audience) return row.kind === 'personal' && covers(origin, at);
    if (row.kind !== audience.kind || row.channel !== audience.channel) return false;
    const presence = presences.get(row.presenceId);
    if (!own(presence) || presence.place !== audience.place || !covers(presence, at)) return false;
    if (audience.kind !== 'organization') return true;
    const member = memberships.get(row.membershipId);
    return own(member) && member.organizationId === audience.organizationId && member.roleId === audience.roleId
      && covers(member, window.arrived, at);
  }

  function permission(event, window, eventDigest) {
    const contacts = receipts.get(eventDigest);
    if (!contacts) return null;
    const { story, narrativeContext: { knowledge } } = event;
    if (!actors.has(story.id)) actors.set(story.id, appearance(cast.people, personId, story));
    const origin = actors.get(story.id);
    if (origin && origin.continuityId !== self.continuityId) return null;
    const sourceIds = origin ? [personId, ...localIds(origin)] : [personId];
    const identities = [...localIds(self), ...sourceIds];
    if (knowledge.hiddenFrom.some(key => identities.includes(key))) return null;
    if (!event.audience && !sourceIds.some(key => knowledge.knownBy.includes(key))) return null;
    if (!contacts.some(contact => received(event, window, origin, contact))) return null;
    return { identities, sourceIds };
  }

  // A crossing already has an independent route and grant. Bind its local
  // receipt to this incarnation and life stage too, without re-exporting it.
  function receivedTransfer(route, timing) {
    return receipts.get(route.eventDigest)?.some(({ row, at }) => row.kind === 'transfer'
      && row.routeId === route.id && row.routeRevision === route.revisionId && row.evidenceId === route.deliveryId
      && reached(timing, at) && reached(at, timing));
  }
  return { permission, receivedTransfer };
}

// The host supplies the evidenced intersections with the current scene and
// its available space. Nothing receives a slot until eligibility is checked.
export function sceneFocus({ limit, items }) {
  assert(Number.isSafeInteger(limit) && limit >= 0 && Array.isArray(items));
  const order = ['participant', 'obstacle', 'witness', 'organization', 'distant'];
  const priorities = new Map(), ranks = new Map();
  for (const [index, item] of items.entries()) {
    const rank = order.indexOf(item?.reason);
    if (rank < 0 || typeof item.eventDigest !== 'string') continue;
    const priority = rank * items.length + index;
    const previous = priorities.get(item.eventDigest);
    if (previous === undefined || priority < previous) priorities.set(item.eventDigest, priority);
  }
  return {
    includes: key => limit > 0 && priorities.has(key),
    bind: (ref, key) => ranks.set(ref, priorities.get(key)),
    select: events => events.sort((a, b) => ranks.get(a.reference) - ranks.get(b.reference)).slice(0, limit),
  };
}
