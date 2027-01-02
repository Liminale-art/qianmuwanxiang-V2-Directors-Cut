// Directed, independently attested transfers between two histories. A route
// pins one local fact. It never opens a timeline or grants further travel.
import { causalOrder, reached, sceneWindows, storyTime } from './qianmu-universe-time.js';

const id = value => typeof value === 'string' && value.length > 0 && value.length <= 200
  && value.trim() === value && value !== '*' && !/[\u0000-\u001f\u007f]/.test(value);
const versioned = value => id(value?.id) && id(value.revisionId);
const positive = value => Number.isSafeInteger(value) && value > 0;
const instant = t => t && t.earliest === t.latest;
const same = (a, b) => reached(a, b) && reached(b, a);
const sameLine = (a, b) => a.accountId === b.accountId && a.universeId === b.universeId && a.timelineId === b.timelineId;

// One pair of observations justifies only that trip. For a rate, require an
// explicit interval and exact integer ticks on both clocks. Civil labels are
// sortable, but subtracting two YYYYMMDDhhmm values is never a duration.
function matchesRate(rate, departure, landing) {
  const start = storyTime(rate?.source), end = storyTime(rate?.through), target = storyTime(rate?.target);
  if (!instant(start) || !instant(end) || !instant(target) || start.axis === 'civil' || target.axis === 'civil'
    || start.axis === target.axis || !versioned(rate) || !positive(rate.sourceTicks) || !positive(rate.targetTicks)
    || !reached(start, departure) || !reached(departure, end) || !reached(target, landing)) return false;
  const delta = (a, b) => BigInt(b.earliest) - BigInt(a.earliest);
  return delta(start, departure) * BigInt(rate.targetTicks) === delta(target, landing) * BigInt(rate.sourceTicks);
}

function atOrigin(origin, route, kind, pins) {
  const from = route.from.scope;
  return origin?.kind === kind && versioned(origin) && origin.id === route.origin?.id
    && origin.revisionId === route.origin.revisionId && sameLine(from, origin.from)
    && from.permissionRevision === origin.from.permissionRevision
    && pins.has(route.eventDigest);
}

function crossed(route, snapshot, window, departure, pins) {
  const { kind, from, to, channel, loop } = route;
  const universe = from.scope.universeId === to.scope.universeId;
  const { arrived, learned } = window;
  const inherited = !learned || same(learned, arrived);
  if (kind === 'fork' || kind === 'mail') {
    if (!universe || !atOrigin(snapshot.origin, route, 'fork', pins)) return false;
    const cut = storyTime(snapshot.origin.at);
    if (!instant(cut)) return false;
    if (kind === 'fork') return same(departure, cut) && same(cut, arrived) && inherited;
    return reached(departure, cut) && reached(cut, arrived);
  }
  if (kind === 'loop') {
    const round = snapshot.round;
    return universe && from.viewer.kind === 'character' && id(loop?.id) && loop.id === round?.id
      && positive(loop.from) && positive(loop.to) && loop.from + 1 === loop.to && loop.to === round.index
      && Array.isArray(round.keepers) && round.keepers.some(pair => pair?.from === from.viewer.id && pair.to === to.viewer.id)
      && same(storyTime(loop.reset), arrived) && inherited;
  }
  if (!['passage', 'rewind'].includes(kind) || !['person', 'object', 'message'].includes(route.cargo)
    || !versioned(channel) || !id(channel.entry) || !id(channel.exit)
    || !reached(storyTime(channel.opens), departure)
    || causalOrder(departure, storyTime(channel.until)) !== 'before') return false;
  const landing = storyTime(channel.landed);
  if (!instant(landing) || !reached(landing, arrived)) return false;
  if (kind === 'rewind') {
    return universe && !Object.hasOwn(channel, 'rate') && causalOrder(landing, departure) === 'before'
      && atOrigin(snapshot.origin, route, 'rewind', pins) && same(storyTime(snapshot.origin.at), landing);
  }
  if (Object.hasOwn(channel, 'rate')) return matchesRate(channel.rate, departure, landing);
  return landing.axis !== departure.axis || reached(departure, landing);
}

// The destination supplies its own arrival and contact evidence. A source
// permission cannot certify that a letter was delivered in the other story.
export function transferWindow(snapshot, access, route, evidence, pins) {
  const { from, to, eventDigest, departed } = route;
  if (!versioned(route) || from.scope.accountId !== access.scope.accountId || sameLine(from.scope, access.scope)
    || from.viewer.kind !== to.viewer.kind || evidence?.kind !== 'history' || evidence.eventDigest !== eventDigest
    || evidence.evidenceId !== route.deliveryId) return null;
  const window = sceneWindows({ ...snapshot.scene, windows: [evidence] }, access.viewer, access.scene.at)?.get(eventDigest);
  const departure = storyTime(departed);
  if (!window || !instant(departure) || !crossed(route, snapshot, window, departure, pins)) return null;
  const known = from.viewer.kind === 'character' ? storyTime(route.knownAt) : departure;
  if (!reached(known, departure)) return null;
  // The source fact must precede personal knowledge (or the reader cutoff).
  // Its clock need not be comparable to the clock of the destination.
  return { arrived: known, kind: 'history', cargo: route.kind === 'mail' ? 'message' : route.cargo };
}

export function sourceRoundMatches(snapshot, route) {
  return route.kind !== 'loop' || (snapshot.round?.id === route.loop.id && snapshot.round.index === route.loop.from);
}
