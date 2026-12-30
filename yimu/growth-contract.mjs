// Only observations, local to this story. A different reaction is not a change of personality.
export const GROWTH_DEFAULT = 300, GROWTH_MAX = 3000;
export const validGrowthLimit = value => Number.isSafeInteger(value) && value >= 1 && value <= GROWTH_MAX;
function check(ok) {
    if (!ok) throw Object.assign(new Error('年轮的对比或出处无效'), { status: 400, statusCode: 400 });
}
const integer = n => Number.isSafeInteger(n) && n > 0;
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function line(value, max, optional = false) {
    check(typeof value === 'string' && (optional || value.trim()) && value.length <= max * 2 && [...value.trim()].length <= max);
    return value.trim();
}
export function growthBase(value) {
    check(digest(value?.card) && integer(value.at));
    // Pre-0.8.126 backups can contain a model summary. Keep it readable,
    // but never synthesize a new one or use it as card content.
    return { ...(value.text === undefined ? {} : { text: line(value.text, 300) }), card: value.card, at: value.at };
}

export function comparison(value, start, end) {
    check(integer(value?.floor) && value.floor >= start && value.floor <= end);
    check(value.dir === 'keep' || value.dir === 'shift');
    check(value.aware == null || typeof value.aware === 'boolean');
    return { point: line(value.point, 60), dir: value.dir, cause: line(value.cause ?? '', 100, true),
        aware: value.aware ?? null, text: line(value.text, 120), date: line(value.date ?? '', 60, true), floor: value.floor };
}

// Keep the source verbatim. A correction never changes the quote used to
// identify a repeat, and a handwritten note is never a model observation.
export const protectedTrace = item => Boolean(item.own || item.edit || item.rejected);
function writing(value) {
    return { text: line(value?.text, 600), date: line(value.date ?? '', 60, true) };
}
function trace(value) {
    check(typeof value?.id === 'string' && /^[a-zA-Z0-9_-]{1,102}$/.test(value.id));
    check(integer(value.at) && digest(value.hash) && integer(value.floor));
    check(value.validFrom === value.floor && integer(value.observedAt));
    const common = { id: value.id, at: value.at, floor: value.floor, hash: value.hash,
        validFrom: value.floor, observedAt: value.observedAt,
        ...(value.edit !== undefined ? { edit: writing(value.edit) } : {}),
        ...(value.inherited === true ? { inherited: true } : {}) };
    if (value.own === true) {
        check(value.floor === value.observedAt && !value.rejected && !value.detached);
        return { ...common, own: true, ...writing(value) };
    }
    check(digest(value.card));
    return { ...common, ...comparison(value, 1, value.observedAt), card: value.card,
        ...(value.rejected === true ? { rejected: true } : {}),
        ...(value.detached === true ? { detached: true } : {}) };
}

export function growthFields(heart) {
    if (heart?.base === undefined && heart?.selfTraces === undefined) return {};
    const base = heart.base === undefined ? null : growthBase(heart.base);
    check(Array.isArray(heart.selfTraces) && heart.selfTraces.length <= GROWTH_MAX);
    const selfTraces = heart.selfTraces.map(trace);
    check(base || selfTraces.every(item => item.own));
    check(new Set(selfTraces.map(item => item.id)).size === selfTraces.length);
    return { ...(base ? { base } : {}), selfTraces };
}

// The configured limit includes manual decisions. Never evict one silently.
export function trimGrowth(items, limit) {
    let remove = items.length - limit;
    if (remove <= 0) return items;
    const kept = items.filter(item => {
        if (!remove || protectedTrace(item)) return true;
        remove--;
        return false;
    });
    if (kept.length > limit) throw Object.assign(new Error('请先调高自我痕迹上限，或撤回部分手写、手改或否决'), { status: 409, statusCode: 409 });
    return kept;
}

export function amendGrowth(heart, op, limit = GROWTH_DEFAULT) {
    const items = heart.selfTraces ??= [];
    if (op.action === 'add') {
        items.push(trace({ id: op.id + '_m', own: true, at: op.at, hash: op.hash, floor: op.floor,
            observedAt: op.floor, validFrom: op.floor, ...writing(op) }));
        heart.selfTraces = trimGrowth(items, limit);
        return;
    }
    const item = items.find(row => row.id === op.itemId);
    check(item);
    if (op.action === 'reject' && !item.own && !item.rejected) item.rejected = true;
    else if (op.action === 'restore' && item.rejected) delete item.rejected;
    else if (op.action === 'edit' && !item.rejected) {
        const edit = writing(op);
        if (edit.text === item.text && edit.date === item.date) delete item.edit;
        else item.edit = edit;
    } else if (op.action === 'undo' && item.edit && !item.rejected) delete item.edit;
    else if (op.action === 'remove' && item.own) items.splice(items.indexOf(item), 1);
    else check(false);
}

const anchor = item => JSON.stringify([item.card, item.floor, item.hash, item.text]);
export function recordGrowth(heart, patch, source, opId, limit = GROWTH_DEFAULT) {
    check(validGrowthLimit(limit));
    const base = growthBase(patch?.base);
    check(integer(patch.at) && Array.isArray(patch.items) && patch.items.length <= 2);
    const kept = [], decisions = new Map();
    for (const item of heart.selfTraces || []) {
        if (item.inherited || item.own || item.floor < source.start || item.floor > source.end) kept.push(item);
        else if (protectedTrace(item)) {
            // Still accessible if the new summary drops the quote. Undoing a
            // decision cannot make that superseded evidence eligible again.
            const saved = { ...item, detached: true };
            kept.push(saved);
            decisions.set(anchor(item), saved);
        }
    }
    const seen = new Set();
    patch.items.forEach((item, index) => {
        const value = comparison(item, source.start, source.end);
        const fresh = trace({ ...value, id: `${opId}_${index}`, at: patch.at, card: base.card,
            hash: source.hashes[value.floor - source.start], validFrom: value.floor, observedAt: source.end });
        const key = anchor(fresh), saved = decisions.get(key);
        if (seen.has(key)) return;
        seen.add(key);
        if (saved) {
            Object.assign(saved, fresh, { id: saved.id });
            delete saved.detached;
        } else kept.push(fresh);
    });
    heart.base = base;
    heart.selfTraces = trimGrowth(kept, limit);
}

export function carryGrowth(heart, cutoff, continuation) {
    if (!heart.selfTraces) return {};
    const selfTraces = heart.selfTraces.filter(item => item.inherited || item.observedAt <= cutoff);
    return { ...(heart.base ? { base: heart.base } : {}),
        selfTraces: continuation ? selfTraces.map(item => trace({ ...item, inherited: true })) : selfTraces };
}

export function mergeGrowth(heart, extra, limit = GROWTH_DEFAULT) {
    if (!extra.selfTraces || heart.base && extra.base && heart.base.card !== extra.base.card) return;
    const local = heart.selfTraces || [];
    const seen = new Set(local.map(item => item.id));
    const occupied = new Set(local.filter(item => !item.inherited && !item.own).map(item => item.floor));
    const missing = extra.selfTraces.filter(item => !seen.has(item.id) && (item.own || item.inherited || !occupied.has(item.floor)));
    if (!heart.base && extra.base) heart.base = extra.base;
    heart.selfTraces = [...trimGrowth(missing, Math.max(0, limit - local.length)), ...local];
}
