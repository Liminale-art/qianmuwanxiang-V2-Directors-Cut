// 只读事件账本。授权、历史和当次原件由调用方提供，普通聊天不打开此模块。
import { sha256 } from '../../vendor/noble-hashes-2.4.0/sha2.js';
import { bytesToHex } from '../../vendor/noble-hashes-2.4.0/utils.js';
import { chatFileTarget } from '../chat/qianmu-chat-file-target.js';
import { canRevealNarrativeContext, matchingNarrativeContexts, normalizeNarrativeContext } from './qianmu-narrative-context.js';
import { validateNarrativeLedgerEntry, canExposeNarrativeLedgerEntryToMainline } from './qianmu-narrative-ledger.js?v=1.59.202';
import { causalOrder, reached, sceneWindows, storyCoordinate, storyTime } from './qianmu-universe-time.js';
import { sourceRoundMatches, transferWindow } from './qianmu-universe-branches.js';
import { audienceOf, sceneCast, sceneFocus } from './qianmu-universe-cast.js';

export const UNIVERSE_LEDGER_SCHEMA = 'qianmu.universe-ledger.v1';
const encoder = new TextEncoder();
const digest = value => bytesToHex(sha256(encoder.encode(JSON.stringify(value))));
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const number = value => Number.isSafeInteger(value) && value >= 0;
const positive = value => number(value) && value > 0;
const valid = (value, limit = 200) => typeof value === 'string' && value.length > 0 && value !== '*' && value === value.trim()
  && value.length <= limit && !/[\u0000-\u001f\u007f]/.test(value);
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const check = ok => { if (!ok) throw new Error('事件来源不完整'); };
const key = (storyId, eventId) => JSON.stringify([storyId, eventId]);
const empty = () => ({ events: [], history: [] });

function scopeOf({ accountId, universeId, timelineId, permissionRevision }) {
  check(valid(accountId) && valid(universeId) && valid(timelineId) && positive(permissionRevision));
  return { accountId, universeId, timelineId, permissionRevision };
}

function storyOf({ id, incarnation, binding: { avatar, file, integrity } }) {
  check(valid(id) && valid(incarnation) && valid(integrity, 240));
  chatFileTarget({ kind: 'character', avatar, chatId: file });
  return { id, incarnation, binding: { avatar, file, integrity } };
}

// An authoritative registration is separate from event data. No implied membership
// from a shared avatar, book, parent, letter pin or filename.
function viewerOf(viewer) {
  check(viewer?.kind === 'reader' || (viewer?.kind === 'character' && valid(viewer.id, 160) && viewer.id !== 'reader'));
  if (Object.hasOwn(viewer, 'personId')) {
    check(viewer.kind === 'character' && valid(viewer.personId, 160));
    return { kind: 'character', id: viewer.id, personId: viewer.personId };
  }
  return viewer.kind === 'reader' ? { kind: 'reader' } : { kind: 'character', id: viewer.id };
}

function accessOf(value) {
  check(value?.schema === UNIVERSE_LEDGER_SCHEMA && value.enabled === true && positive(value.revision));
  const access = { scope: scopeOf(value.scope), revision: value.revision, viewer: viewerOf(value.viewer) };
  if (Object.hasOwn(value, 'scene')) {
    const scene = value.scene;
    check(equal(access.scope, scopeOf(scene.scope)) && equal(viewerOf(scene.viewer), access.viewer));
    access.scene = { story: storyOf(scene.story), revisionId: scene.revisionId, layer: scene.layer, at: storyTime(scene.at) };
  }
  if (Object.hasOwn(value, 'cast') || access.viewer.personId) {
    check(access.scene && access.viewer.personId && equal(access.scope, scopeOf(value.cast.scope)));
    access.castRevision = value.cast.revisionId;
  }
  return access;
}

function registration(stories) {
  check(Array.isArray(stories) && stories.length > 0);
  const members = new Map(), files = new Set();
  for (const [index, raw] of stories.entries()) {
    const story = storyOf(raw);
    const file = JSON.stringify([story.binding.avatar, story.binding.file]);
    check(!members.has(story.id) && !files.has(file));
    members.set(story.id, { story, index });
    files.add(file);
  }
  return members;
}

function sourceOf(raw) {
  const { kind, recordId, revisionId } = raw;
  check(valid(recordId) && valid(revisionId));
  if (kind === 'user_confirmation') return { kind, recordId, revisionId };
  const { entryId, floor, fingerprint, swipeId, offset } = raw;
  check(kind === 'prose' && valid(entryId) && positive(floor) && hash(fingerprint) && number(swipeId) && number(offset));
  return { kind, recordId, revisionId, entryId, floor, fingerprint, swipeId, offset };
}

function coordinates(raw) {
  const { id, version } = raw;
  check(valid(id) && positive(version));
  return { scope: scopeOf(raw.scope), story: storyOf(raw.story), id, version };
}

function factOf(raw) {
  const origin = coordinates(raw);
  const { type, visibility, location, precision, participants, summary, parents } = raw;
  check(raw.state === 'confirmed' && valid(type, 80) && ['public', 'shared'].includes(visibility));
  check(valid(location, 240) && ['instant', 'day', 'month', 'year', 'period', 'relative', 'unknown'].includes(precision));
  check(valid(summary, 2000) && Array.isArray(participants) && participants.length <= 40);
  const people = Array.from(participants);
  check(people.every(id => valid(id, 160)) && new Set(people).size === people.length);
  const context = normalizeNarrativeContext(raw.narrativeContext);
  check(context.chatKey === origin.story.binding.file && context.branch.kind === 'mainline' && context.claim === 'fact');
  check(['past', 'present'].includes(context.time.layer) && valid(context.time.label, 240));
  check(Array.isArray(parents) && parents.length <= 40);
  const seen = new Set();
  const causes = Array.from(parents, ({ storyId, incarnation, id, version }) => {
    const parent = key(storyId, id);
    check(valid(storyId) && valid(incarnation) && valid(id) && positive(version) && !seen.has(parent));
    seen.add(parent);
    return { storyId, incarnation, id, version };
  });
  const when = Object.hasOwn(raw, 'when') ? storyCoordinate(raw.when) : undefined;
  check(when !== null);
  const audience = Object.hasOwn(raw, 'audience') ? audienceOf(raw.audience) : undefined;
  if (audience) check(!context.knowledge.knownBy.length && (visibility === 'public' || audience.kind === 'organization'));
  if (audience?.kind === 'witness') check(audience.place === location);
  return { ...origin, state: 'confirmed', type, visibility, location, precision, participants: people, ...(when && { when }),
    ...(audience && { audience }), summary, parents: causes, narrativeContext: context, source: sourceOf(raw.source) };
}

// This is a comparison value for an independently supplied confirmation.
// Computing it does not confirm the event.
export function universeEventDigest(record) {
  return digest(factOf(record));
}

const reasons = ['manual', 'source_deleted', 'message_revised', 'swipe_changed', 'permission_changed', 'revision_changed'];
// The legacy ledger trims oversized lists. That could discard an explicit
// exclusion, so shared records must already be within its limits.
function validVisibility(value) {
  if (!['mainline', 'limited'].includes(value?.scope)) return false;
  if ((value.hiddenFrom != null && value.hidden_from != null) || (value.viewerIds != null && value.viewer_ids != null)) return false;
  const lists = [value.hiddenFrom ?? value.hidden_from ?? []];
  if (value.scope === 'limited') lists.push(value.viewerIds ?? value.viewer_ids);
  return lists.every(ids => Array.isArray(ids) && ids.length <= 40 && Array.from(ids).every(id => valid(id, 160)));
}

function readerAllowed(value) {
  return validVisibility(value) && !(value.hiddenFrom ?? value.hidden_from ?? []).includes('reader')
    && (value.scope === 'mainline' || (value.viewerIds ?? value.viewer_ids).includes('reader'));
}

function proseEvidence(event, proof, viewer, permission) {
  const { floor, fingerprint, swipeId, offset, recordId, revisionId } = event.source;
  const { message, entry: raw } = proof;
  if (!message || proof.floor !== floor) return 'source_deleted';
  if ((message.swipe_id ?? 0) !== swipeId) return 'swipe_changed';
  if (typeof message.mes !== 'string' || message.extra?.qianmu_injected || message.tool_calls || message.tool_call_id
    || message.extra?.tool_invocations) return 'source_unavailable';
  // Same tuple as Yimu. Hiding a floor for context management does not edit it.
  const actual = digest([String(message.name || ''), Boolean(message.is_user), false, message.mes, String(message.send_date ?? '')]);
  if (actual !== fingerprint || message.mes.slice(offset, offset + event.summary.length) !== event.summary) return 'message_revised';

  // Never upgrade legacy defaults, a model proposal, or a private note into a fact.
  const { ok, entry } = validateNarrativeLedgerEntry(raw, event.story.binding.file);
  if (!ok || raw.entryId !== event.source.entryId || raw.owner?.chatKey !== event.story.binding.file || raw.source?.kind !== 'prose'
    || !equal(event.when, Object.hasOwn(proof, 'when') ? storyCoordinate(proof.when) : undefined)
    || !equal(event.audience, Object.hasOwn(proof, 'audience') ? audienceOf(proof.audience) : undefined)
    || raw.source.recordId !== recordId || raw.source.revisionId !== revisionId || raw.source.floor !== floor
    || !matchingNarrativeContexts(event, raw.source) || raw.fact?.summary !== event.summary
    || raw.confidence?.state !== 'confirmed' || !equal(entry.fact.subjectIds, event.participants)
    || !validVisibility(raw.readerVisibility)) return 'unconfirmed';
  if (raw.continuity?.state !== 'active' || entry.continuity.invalidatedBy.length) {
    const cause = entry.continuity.invalidatedBy[0]?.split(':')[0];
    return reasons.includes(cause) ? cause : 'unconfirmed';
  }
  if (permission) {
    const { scope, hiddenFrom, viewerIds } = entry.readerVisibility;
    if (hiddenFrom.some(id => permission.identities.includes(id))) return 'hidden';
    if (scope === 'limited' && !viewerIds.some(id => permission.sourceIds.includes(id))) return 'hidden';
    // The original and the independent contact must both authorize a
    // dispatch. Personal records still require a known source identity.
    if (event.audience) return entry.source.authority === 'canon' ? '' : 'hidden';
    return permission.sourceIds.some(id => canExposeNarrativeLedgerEntryToMainline(entry, id)) ? '' : 'hidden';
  }
  return viewer.kind === 'reader' || canExposeNarrativeLedgerEntryToMainline(entry, viewer.id) ? '' : 'hidden';
}

function verify(event, viewer, lookup, auditOnly = false, permission) {
  const { scope, story, source } = event;
  const { kind, recordId, revisionId } = source;
  const where = { scope, story, kind, recordId, revisionId };
  if (kind === 'prose') Object.assign(where, { entryId: source.entryId, floor: source.floor });
  // No event text, approval flag or proposed digest is sent to the evidence provider.
  const proof = lookup(structuredClone(where));
  if (!proof || !equal(scopeOf(proof.scope), scope) || !equal(storyOf(proof.story), story)
    || proof.kind !== kind || proof.recordId !== recordId) return 'source_unavailable';
  // A change of visibility also covers stale evidence and its audit coordinates.
  if (kind === 'prose' && viewer.kind === 'reader'
    && (!readerAllowed(proof.entry?.readerVisibility)
      || proof.entry.source?.narrativeContext?.knowledge?.hiddenFrom?.includes('reader'))) return 'hidden';
  if (auditOnly) return '';
  if (proof.revisionId !== revisionId) return 'revision_changed';
  if (kind === 'prose') return proseEvidence(event, proof, viewer, permission);
  return proof.decision === 'confirm_fact' && proof.digest === digest(event) ? '' : 'unconfirmed';
}

function groupRecords(records, access, members) {
  const groups = new Map();
  for (const raw of records) {
    const origin = coordinates(raw);
    if (!equal(origin.scope, access.scope) || !equal(members.get(origin.story.id)?.story, origin.story)) continue;
    const id = key(origin.story.id, origin.id);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(raw);
  }
  return groups;
}

function latest(rows) {
  // Only the latest contiguous version may be used. A bad replacement never
  // falls back to the old fact. Withdrawals are terminal for this event id.
  rows.sort((a, b) => a.version - b.version);
  if (rows.some((r, i) => r.version !== i + 1 || (i < rows.length - 1 && r.state !== 'confirmed'))) return { reason: 'conflict' };
  const row = rows.at(-1);
  if (row.state === 'withdrawn' || row.state === 'invalidated') {
    return { reason: reasons.includes(row.reason) && rows.length > 1 ? row.reason : 'conflict' };
  }
  try { return { event: factOf(row) }; } catch { return { reason: 'invalid' }; }
}

// Only verify the requested facts and their actual dependencies. Knowing the
// effect need not disclose its cause. A missing or cyclic parent fails closed.
function checkSources(nodes, viewer, lookup, scoped) {
  const needed = new Set();
  for (const [id, node] of nodes) if (node.show) needed.add(id);
  const children = new Map(), ready = [];
  for (const id of needed) {
    const node = nodes.get(id);
    node.pending = node.event.parents.length;
    if (!node.pending) ready.push(id);
    for (const parent of node.event.parents) {
      const from = key(parent.storyId, parent.id);
      const source = nodes.get(from);
      if (source?.event?.version !== parent.version || source.event.story.incarnation !== parent.incarnation) continue;
      const order = causalOrder(source.when, node.when);
      if (order === 'reversed' || causalOrder(source.civil, node.civil) === 'reversed') {
        node.reason = 'cause_after_effect';
        continue;
      }
      if (scoped && order !== 'before') continue;
      needed.add(from);
      if (!children.has(from)) children.set(from, []);
      children.get(from).push(id);
    }
  }
  for (const id of ready) {
    const node = nodes.get(id);
    try { node.reason = verify(node.event, viewer, lookup, false, node.permission); }
    catch { node.reason = 'source_unavailable'; }
    if (node.reason === 'hidden') {
      node.show = false;
      if (viewer.kind === 'reader') continue;
    } else if (node.reason) continue;
    for (const child of children.get(id) || []) if (--nodes.get(child).pending === 0) ready.push(child);
  }
  for (const node of nodes.values()) if (node.pending && !node.reason) node.reason = 'parent_unavailable';
}

// Even a tombstone identifies an event. Omit the chain when a revision is
// hidden. For earlier versions only check visibility, never revive old facts.
function readerHistory(rows, node, viewer, lookup) {
  const history = [];
  const { reason } = node;
  for (const row of rows) {
    const previous = row !== rows.at(-1);
    if (!previous && !reason) continue;
    const superseded = previous && reason !== 'conflict';
    const state = superseded ? 'superseded' : reason === 'conflict' ? 'conflict'
      : row.state === 'withdrawn' ? 'withdrawn' : 'invalidated';
    const item = { storyId: row.story.id, id: row.id, version: row.version, state,
      previousVersion: row.version - 1 || null, reason: superseded ? state : reason };
    if (row.state === 'confirmed') {
      try {
        const past = previous || !node.event ? factOf(row) : node.event;
        if (past.narrativeContext.knowledge.hiddenFrom.includes('reader')) return [];
        if (past.source.kind === 'prose' && (previous || !node.event || node.pending)
          && verify(past, viewer, lookup, true)) return [];
        if (!['conflict', 'source_unavailable', 'unconfirmed'].includes(reason)) item.source = past.source;
      } catch { return []; }
    } else if (!['withdrawn', 'invalidated'].includes(row.state)) return [];
    history.push(item);
  }
  return history;
}

function project(access, groups, lookup, reference, scene) {
  const { viewer } = access, reader = viewer.kind === 'reader';
  const nodes = new Map();
  for (const [id, rows] of groups) {
    const node = latest(rows);
    // Reader output includes parent coordinates, so an explicitly hidden
    // cause cannot participate in the reader's dependency graph.
    if (reader && node.event?.narrativeContext.knowledge.hiddenFrom.includes('reader')) continue;
    nodes.set(id, node);
    if (!node.event) continue;
    const context = node.event.narrativeContext;
    node.civil = storyTime(context.time.label, node.event.precision);
    node.when = node.event.when ? storyTime(node.event.when) : node.civil;
    let eventDigest;
    if (scene) {
      // Other registered stories can prove a parent, but cannot supply
      // the transferred fact in place of the explicitly named story.
      if (scene.source && !equal(scene.source, node.event.story)) continue;
      eventDigest = digest(node.event);
      if (scene.focus && !scene.focus.includes(eventDigest)) continue;
      node.window = scene.windows.get(eventDigest);
      if (!reached(node.when, node.window?.arrived)) continue;
      if (node.window.cargo && node.window.cargo !== node.event.type) continue;
      if (scene.cast) {
        node.permission = scene.cast.permission(node.event, node.window, eventDigest);
        if (!node.permission) continue;
      }
    }
    node.reference = node.window?.transfer ?? (scene
      ? digest([viewer, node.event, scene.identity, node.window]) : digest([viewer, node.event]));
    node.show = (!reference || reference === node.reference)
      && (reader || Boolean(node.permission) || canRevealNarrativeContext(context, viewer.id));
    if (node.show) scene?.focus?.bind(node.reference, eventDigest);
  }
  checkSources(nodes, viewer, lookup, Boolean(scene));
  const { events, history } = empty();
  for (const [id, rows] of groups) {
    const node = nodes.get(id);
    if (!node) continue;
    const { event, reason } = node;
    if (event && !node.show) continue;
    if (reader && !reference && !scene) for (const item of readerHistory(rows, node, viewer, lookup)) history.push(item);
    if (reason) continue;
    if (reader && !scene) events.push({ ...event, reference: node.reference, previousVersion: event.version - 1 || null });
    else if (node.window?.cargo) {
      // A carried document does not import the conditions at its origin.
      events.push({ reference: node.reference, summary: event.summary, type: event.type, kind: 'history' });
    } else {
      // "Present" belongs to the source story. Only pass the original
      // time label and the permitted use in the target scene.
      const { summary, location, type, precision, narrativeContext: { time } } = event;
      events.push({ reference: node.reference, summary, location, type, precision,
        ...(scene ? { kind: node.window.kind, time: { label: time.label } } : { time }) });
    }
  }
  return { events, history };
}

function endpoint({ scope, story, viewer }) {
  return { scope: scopeOf(scope), story: storyOf(story), viewer: viewerOf(viewer) };
}

function distinct(rows, field) {
  const index = new Map();
  for (const row of rows) {
    const id = row?.[field];
    index.set(id, index.has(id) ? null : row);
  }
  return index;
}

function destinationEvidence(snapshot) {
  return digest([snapshot.scene.windows, snapshot.scene.transfers, snapshot.origin, snapshot.round, snapshot.cast, snapshot.scene.focus]);
}

// Resolve only named source catalogs, never another scene or its transfers.
// Group receipts so that multiple facts from one source share one graph.
function transferred(snapshot, access, sourceFor, reference, active, scene) {
  const receipts = snapshot.scene.transfers;
  if (typeof sourceFor !== 'function' || !Array.isArray(receipts) || !receipts.length) return [];
  const routes = receipts.map(item => item?.route);
  const byId = distinct(routes, 'id'), byFact = distinct(routes, 'eventDigest'), requests = new Map();
  const target = { scope: access.scope, story: access.scene.story, viewer: access.viewer };
  const identity = digest([scene.identity, snapshot.origin, snapshot.round]);
  const pins = new Set(Array.isArray(snapshot.origin?.pins) ? snapshot.origin.pins : []);
  for (const item of receipts) {
    try {
      const { route, window } = item;
      if (byId.get(route.id) !== route || byFact.get(route.eventDigest) !== route || !equal(endpoint(route.to), target)) continue;
      if (scene.focus && !scene.focus.includes(route.eventDigest)) continue;
      const from = endpoint(route.from);
      const timing = transferWindow(snapshot, access, route, window, pins);
      if (!timing) continue;
      if (scene.cast && !scene.cast.receivedTransfer(route, storyTime(window.learned?.at))) continue;
      const transfer = digest([identity, route, window]);
      if (reference && reference !== transfer) continue;
      const key = JSON.stringify(from);
      if (!requests.has(key)) requests.set(key, { from, items: [] });
      requests.get(key).items.push({ route, timing: { ...timing, transfer } });
    } catch { /* A malformed receipt cannot hide unrelated local facts. */ }
  }
  const batches = [];
  for (const { from, items } of requests.values()) {
    try {
      check(active());
      const provider = sourceFor(structuredClone(from));
      const source = provider.current(), origin = accessOf(source);
      check(!origin.scene && equal(origin.scope, from.scope) && equal(origin.viewer, from.viewer));
      const members = registration(source.stories);
      check(equal(members.get(from.story.id)?.story, from.story));
      const grants = distinct(source.grants, 'id'), windows = new Map();
      for (const { route, timing } of items) {
        if (equal(grants.get(route.id), route) && sourceRoundMatches(source, route)) windows.set(route.eventDigest, timing);
      }
      if (!windows.size) continue;
      const stamp = digest([source.stories, source.grants, source.round]);
      // Check the live access revision and requested registration at each
      // lookup. Compare the complete evidence once more before returning.
      const unchanged = story => {
        const live = provider.current();
        if (!equal(accessOf(live), origin)) return false;
        if (story) return equal(storyOf(live.stories[members.get(story.id).index]), story);
        return digest([live.stories, live.grants, live.round]) === stamp;
      };
      const groups = groupRecords(source.records, origin, members);
      const view = project(origin, groups, where => {
        check(active() && unchanged(where.story));
        return provider.lookup(where);
      }, reference, { windows, source: from.story, focus: scene.focus });
      batches.push({ unchanged, events: view.events });
    } catch { /* Missing or revoked source. */ }
  }
  return batches.flatMap(({ unchanged, events }) => {
    try { return unchanged() ? events : []; } catch { return []; }
  });
}

// Synchronous, in-memory snapshots only. The owner supplies the current viewer,
// registrations and append-only journal together. Re-resolve before each use.
// A host adapter must advance revision whenever its snapshot changes.
export function createUniverseLedger({ current, lookup, sourceFor } = {}) {
  function projectCurrent(reference, scoped = false) {
    try {
      const snapshot = current(), access = accessOf(snapshot);
      if (!Array.isArray(snapshot.records) || typeof lookup !== 'function') return empty();
      // A scene snapshot cannot be read as an unrestricted catalog or vice versa.
      if (scoped !== Object.hasOwn(snapshot, 'scene')) return empty();
      const members = registration(snapshot.stories);
      let scene;
      if (scoped) {
        const target = access.scene.story;
        check(equal(members.get(target.id)?.story, target));
        const cast = access.viewer.personId ? sceneCast(snapshot.cast, access) : null;
        const windows = sceneWindows(snapshot.scene, access.viewer, access.scene.at, cast);
        if (!windows || (!windows.size && !snapshot.scene.transfers?.length)) return empty();
        const focus = Object.hasOwn(snapshot.scene, 'focus') ? sceneFocus(snapshot.scene.focus) : null;
        const evidence = destinationEvidence(snapshot);
        scene = { windows, cast, focus, identity: digest([access, evidence]), evidence };
      }
      // A previously hidden higher-priority item may now fill the slot.
      // Reapply the same selection before resolving a budgeted reference.
      const wanted = scene?.focus ? undefined : reference;
      const groups = groupRecords(snapshot.records, access, members);
      const view = project(access, groups, where => {
        const live = current(), index = members.get(where.story.id).index;
        check(equal(accessOf(live), access) && equal(storyOf(live.stories[index]), where.story));
        return lookup(where);
      }, wanted, scene);
      if (scene && snapshot.scene.transfers?.length) {
        const { story } = access.scene, { index } = members.get(story.id);
        const active = () => {
          const live = current();
          return equal(accessOf(live), access) && equal(storyOf(live.stories[index]), story);
        };
        if (destinationEvidence(current()) !== scene.evidence) return empty();
        for (const event of transferred(snapshot, access, sourceFor, wanted, active, scene)) view.events.push(event);
      }
      if (scene?.focus) view.events = scene.focus.select(view.events).filter(item => !reference || item.reference === reference);
      const final = current();
      if (!equal(accessOf(final), access) || final.stories.length !== members.size) return empty();
      if (scene && destinationEvidence(final) !== scene.evidence) return empty();
      for (const { index, story } of members.values()) if (!equal(storyOf(final.stories[index]), story)) return empty();
      return view;
    } catch { return empty(); }
  }
  return Object.freeze({
    read: () => projectCurrent(),
    resolve(reference) {
      return hash(reference) ? projectCurrent(reference).events[0] ?? null : null;
    },
    readScene: () => projectCurrent(undefined, true),
    resolveScene(reference) {
      return hash(reference) ? projectCurrent(reference, true).events[0] ?? null : null;
    },
  });
}
