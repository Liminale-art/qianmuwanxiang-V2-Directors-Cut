// One timeline, many independent scene times. No device dates, inferred
// calendars, elapsed chat turns or conversion rates between different clocks.
const validId = value => typeof value === 'string' && value.length > 0 && value.length <= 200
  && value === value.trim() && value !== '*' && !/[\u0000-\u001f\u007f]/.test(value);

// A host may supply an ordinal range on a shared calendar or offsets from
// one verified event. The anchor version and the unit are part of the axis.
export function storyCoordinate(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { revisionId, unit, earliest, latest } = raw;
  const basis = Object.hasOwn(raw, 'anchor') ? 'anchor' : 'calendar';
  if (Object.keys(raw).length !== 5 || ![basis, 'revisionId', 'unit', 'earliest', 'latest'].every(k => Object.hasOwn(raw, k))
    || !validId(raw[basis]) || !validId(revisionId) || !validId(unit)
    || !Number.isSafeInteger(earliest) || !Number.isSafeInteger(latest) || earliest > latest) return null;
  return { [basis]: raw[basis], revisionId, unit, earliest, latest };
}

// Only full, unambiguous civil labels are parsed. For an explicit CE year
// followed by a traditional month/day keep the year, never guess a day.
function civil(label, precision) {
  if (typeof label !== 'string' || label.length > 80) return null;
  if (precision === 'unknown' || precision === 'relative') return null;
  const ce = /^公元([1-9]\d{0,3})年(?:(?:正|冬|腊|十[一二]?|[一二三四五六七八九])月(?:初[一二三四五六七八九十]|[十廿][一二三四五六七八九]|[二三]十))?$/.exec(label);
  const numeric = /^(?:公元)?(\d{4})年(?:(\d{1,2})月(?:(\d{1,2})日)?)?$/.exec(label);
  const parts = /^(\d{4})(?:-(\d{2})(?:-(\d{2})(?:T(\d{2}):(\d{2}))?)?)?$/.exec(label);
  if (!ce && !numeric && !parts) return null;
  const [, y, m, d, h, minute] = ce || numeric || parts;
  const year = Number(y);
  let month = Number(m), day = Number(d);
  if (!year || (m && (month < 1 || month > 12))) return null;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if ((d && (day < 1 || day > days[month - 1])) || Number(h) > 23 || Number(minute) > 59) return null;
  // Sortable civil coordinates, not durations. No UTC conversion.
  const tick = (mo, date, hhmm) => ((year * 100 + mo) * 100 + date) * 10000 + hhmm;
  if (precision === 'year') month = undefined;
  if (!month || precision === 'month') day = undefined;
  const hhmm = day && h && precision !== 'day' ? Number(h + minute) : null;
  return { axis: 'civil', earliest: tick(month || 1, day || 1, hhmm ?? 0),
    latest: tick(month || 12, day || days[(month || 12) - 1], hhmm ?? 2359) };
}

export function storyTime(value, precision) {
  if (typeof value === 'string') return civil(value, precision);
  const point = storyCoordinate(value);
  if (!point) return null;
  const { earliest, latest, ...axis } = point;
  return { axis: JSON.stringify(axis), earliest, latest };
}

// A month and its third day overlap. Only an order true for the whole
// uncertainty interval can establish a causal dependency.
export function causalOrder(parent, child) {
  if (!parent || !child || parent.axis !== child.axis) return 'unknown';
  if (parent.earliest > child.latest) return 'reversed';
  return parent.latest < child.earliest ? 'before' : 'unknown';
}

export function reached(earlier, later) {
  return earlier && later && earlier.axis === later.axis && earlier.latest <= later.earliest;
}

// Windows are independently evidenced for the target story. Physical
// effects, reports and personal receipt need not travel together.
export function sceneWindows(scene, viewer, now, cast) {
  if (!now || !validId(scene.revisionId) || !['present', 'recollection'].includes(scene.layer)
    || !Array.isArray(scene.windows)) return null;
  const windows = new Map();
  for (const row of scene.windows) {
    if (!row || row.storyId !== scene.story.id || row.incarnation !== scene.story.incarnation
      || typeof row.eventDigest !== 'string' || !/^[a-f0-9]{64}$/.test(row.eventDigest)) continue;
    const id = row.eventDigest;
    if (!validId(row.evidenceId) || !['effect', 'history'].includes(row.kind)) continue;
    const arrived = storyTime(row.arrived);
    if (!reached(arrived, now)) continue;
    // until is the first inactive instant. through is the last time for
    // which continuity has actually been verified. Missing both is unsafe.
    const expires = Object.hasOwn(row, 'until');
    if (expires === Object.hasOwn(row, 'through')) continue;
    const end = storyTime(expires ? row.until : row.through);
    if (expires ? causalOrder(now, end) !== 'before' : !reached(now, end)) continue;
    // Cast scenes check each person's independent receipt against the
    // source fact in project(). Never substitute a legacy local-id match.
    const personal = viewer.kind === 'character' && !cast;
    const learned = personal ? storyTime(row.learned?.at) : null;
    if (personal) {
      if (row.learned?.id !== viewer.id || !reached(arrived, learned) || !reached(learned, now)) continue;
    }
    // An expired closure can be followed by a historical account. If two
    // eligible records overlap, do not decide by insertion order.
    windows.set(id, windows.has(id) ? null : { arrived, learned, kind: row.kind, evidenceId: row.evidenceId, expires, end });
  }
  return windows;
}
