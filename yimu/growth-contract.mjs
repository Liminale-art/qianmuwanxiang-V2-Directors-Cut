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

// The evidence floor and the end of its source slice are story coordinates.
// at is the recording time, never used to invent a story date.
function trace(value) {
    check(typeof value?.id === 'string' && /^[a-zA-Z0-9_-]{1,102}$/.test(value.id));
    check(integer(value.at) && digest(value.card) && digest(value.hash));
    check(integer(value.validFrom) && value.validFrom === value.floor && integer(value.observedAt));
    return { id: value.id, ...comparison(value, 1, value.observedAt), at: value.at, card: value.card,
        hash: value.hash, validFrom: value.validFrom, observedAt: value.observedAt,
        ...(value.inherited === true ? { inherited: true } : {}) };
}

export function growthFields(heart) {
    if (heart?.base === undefined && heart?.selfTraces === undefined) return {};
    const base = growthBase(heart.base);
    check(Array.isArray(heart.selfTraces) && heart.selfTraces.length <= GROWTH_MAX);
    const selfTraces = heart.selfTraces.map(trace);
    check(new Set(selfTraces.map(item => item.id)).size === selfTraces.length);
    return { base, selfTraces };
}

// Called inside the accepted summary operation. A rejected edit, a manual candidate
// or an unsuccessful write must never advance the comparison independently.
export function recordGrowth(heart, patch, source, opId, limit = GROWTH_DEFAULT) {
    check(validGrowthLimit(limit));
    const base = growthBase(patch?.base);
    check(integer(patch.at) && Array.isArray(patch.items) && patch.items.length <= 2);
    const kept = (heart.selfTraces || []).filter(item => item.inherited || item.floor < source.start || item.floor > source.end);
    const added = patch.items.map((item, index) => {
        const value = comparison(item, source.start, source.end);
        return trace({ ...value, id: `${opId}_${index}`, at: patch.at, card: base.card,
            hash: source.hashes[value.floor - source.start], validFrom: value.floor, observedAt: source.end });
    });
    heart.base = base;
    heart.selfTraces = [...kept, ...added].slice(-limit);
}

export function carryGrowth(heart, cutoff, continuation) {
    if (!heart.base) return {};
    const selfTraces = heart.selfTraces.filter(item => item.inherited || item.observedAt <= cutoff);
    return { base: heart.base, selfTraces: continuation ? selfTraces.map(item => ({ ...item, inherited: true })) : selfTraces };
}

export function mergeGrowth(heart, extra, limit = GROWTH_DEFAULT) {
    if (!extra.base) return;
    if (!heart.base) {
        Object.assign(heart, growthFields(extra));
        heart.selfTraces = heart.selfTraces.slice(-limit);
        return;
    }
    if (heart.base.card !== extra.base.card) return;
    const seen = new Set(heart.selfTraces.map(item => item.id));
    const occupied = new Set(heart.selfTraces.filter(item => !item.inherited).map(item => item.floor));
    const missing = extra.selfTraces.filter(item => !seen.has(item.id) && (item.inherited || !occupied.has(item.floor)));
    heart.selfTraces = [...missing, ...heart.selfTraces].slice(-limit);
}
