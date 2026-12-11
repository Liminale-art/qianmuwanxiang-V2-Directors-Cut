// 角色记忆（亲历片段）：故事里的人各自亲身记得的片段——第一人称、只写此人当时看到听到感到的，
// 带情绪与强度、勾起它的感官细节、当时在场的人；新的事让某人对旧片段有了新的理解时，另加「后知后觉」（旧称「后来才明白」），原片段不改。
// 记谁：角色与用户一直记；其他人在两批以上的总结里出现过就记（常驻），另可手动设「常驻」或「不记」（用户 2026-11-30）。
// 只有数据规则，前后端共用。
const fail = message => { throw Object.assign(new Error(message), { status: 400, statusCode: 400 }); };
const need = (ok, message) => { if (!ok) fail(message); };
const clone = value => structuredClone(value);
const idOf = value => { need(typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value), '亲历片段标识无效'); return value; };
const stamp = value => { need(Number.isSafeInteger(value) && value >= 0, '亲历片段的记录时间无效'); return value; };
const floorOf = value => { need(Number.isSafeInteger(value) && value >= 1, '亲历片段的楼层无效'); return value; };

// fragments 是能存的硬上限；平时按设置「最多保留片段」（RECOLLECT_KEEP）收，满了按 trimRecollect 的先后删。
export const RECOLLECT_LIMITS = Object.freeze({ fragments: 20000, people: 200, batch: 12, text: 120, gist: 40, cue: 16, cues: 3, with: 8, notes: 3, note: 80, batches: 20 });
/** 「最多保留片段」（用户 2026-12-11）：默认 1000，可调到 100–20000（有上万层的长聊天）。 */
export const RECOLLECT_KEEP = Object.freeze({ fallback: 1000, min: 100, max: RECOLLECT_LIMITS.fragments });
export const RECOLLECT_OPERATIONS = Object.freeze(['memRecord', 'memEdit', 'memRemove', 'memPerson']);
/** 情绪只认这几种，好拿来比「心境相近」。一段记忆可以叠几种（用户 2026-11-30：情绪有复杂度），按轻重排，至多三种。 */
export const FEELS = Object.freeze(['喜', '怒', '哀', '惧', '惊', '羞', '念', '安', '厌']);
export const FEELS_MAX = 3;
/** 一组情绪：只留认得的、去重、按给的先后（先重后轻）、至多三种。 */
export const feelsOf = value => [...new Set((Array.isArray(value) ? value : []).filter(item => FEELS.includes(item)))].slice(0, FEELS_MAX);
/** 出现在这么多批不同的总结里，就算常驻。 */
export const STEADY_BATCHES = 2;

const text = (value, limit, label, { empty = false } = {}) => {
    // 存的字照原样（全角标点不能被换成半角）；只有比名字时才做 NFKC。
    const result = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
    need((empty || result) && result.length <= limit, `${label}无效或过长`);
    return result;
};
export const personKey = name => String(name || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
/**
 * 模型写的名字常常是简称（角色卡叫「林墨白」，正文与模型都写「墨白」；卡名带姓氏、模型只写名）。
 * 与角色、用户的名字对得上就算同一个人：完全相同；或是卡名里用空格、间隔号分开的一段；
 * 或都是汉字、短的那个至少两字且包含在长的里、长短只差一两个字。对不上的照原样当作别人。
 */
export function sameName(name, full) {
    const a = personKey(name), b = personKey(full);
    if (!a || !b) return false;
    if (a === b) return true;
    const parts = value => String(value || '').normalize('NFKC').split(/[\s·・•.,，、_\-]+/).map(personKey).filter(part => part.length >= 2);
    if (parts(full).includes(a) || parts(name).includes(b)) return true;
    const [short, long] = a.length <= b.length ? [a, b] : [b, a];
    return /^\p{Script=Han}+$/u.test(long) && short.length >= 2 && long.length - short.length <= 2 && long.includes(short);
}
const names = (value, limit, each, label) => {
    const list = value ?? [];
    need(Array.isArray(list) && list.length <= limit, `${label}无效`);
    const seen = new Set();
    return list.map(item => text(item, each, label)).filter(item => !seen.has(personKey(item)) && seen.add(personKey(item)));
};

function validateNote(value) {
    need(value && typeof value === 'object' && !Array.isArray(value), '「后来才明白」格式无效');
    return { text: text(value.text, RECOLLECT_LIMITS.note, '「后来才明白」'), floor: floorOf(value.floor), at: stamp(value.at) };
}
function validateFragment(value) {
    need(value && typeof value === 'object' && !Array.isArray(value), '亲历片段格式无效');
    const result = { id: idOf(value.id), who: text(value.who, 40, '亲历片段的人'), text: text(value.text, RECOLLECT_LIMITS.text, '亲历片段'),
        gist: text(value.gist ?? '', RECOLLECT_LIMITS.gist, '亲历片段的大意', { empty: true }), strength: value.strength,
        cues: names(value.cues, RECOLLECT_LIMITS.cues, RECOLLECT_LIMITS.cue, '勾起它的细节'), with: names(value.with, RECOLLECT_LIMITS.with, 40, '在场的人'),
        floor: floorOf(value.floor), at: stamp(value.at) };
    need([1, 2, 3, 4, 5].includes(result.strength), '亲历片段的强度无效');
    if (value.feels !== undefined) {
        need(Array.isArray(value.feels) && value.feels.length <= FEELS_MAX && value.feels.every(item => FEELS.includes(item)) && new Set(value.feels).size === value.feels.length, '亲历片段的情绪无效');
        if (value.feels.length) result.feels = [...value.feels];
    }
    if (value.date !== undefined && value.date !== '') result.date = text(value.date, 60, '亲历片段的日期');
    if (value.own === true) result.own = true; // 用户自己写或改过：重新总结时不换掉
    const later = value.later ?? [];
    need(Array.isArray(later) && later.length <= RECOLLECT_LIMITS.notes, '「后来才明白」数量无效');
    if (later.length) result.later = later.map(validateNote);
    return result;
}
function validatePerson(value) {
    need(value && typeof value === 'object' && !Array.isArray(value), '记忆名单格式无效');
    const batches = value.batches ?? [];
    need(Array.isArray(batches) && batches.length <= RECOLLECT_LIMITS.batches && batches.every(item => Number.isSafeInteger(item) && item >= 1), '记忆名单的出现记录无效');
    const result = { name: text(value.name, 40, '记忆名单里的名字'), batches: [...new Set(batches)] };
    if (value.pin === true) result.pin = true;
    if (value.mute === true) result.mute = true;
    return result;
}
export function validateRecollect(value) {
    need(value && typeof value === 'object' && !Array.isArray(value), '角色记忆格式无效');
    const fragments = value.fragments ?? [], people = value.people ?? [];
    need(Array.isArray(fragments) && fragments.length <= RECOLLECT_LIMITS.fragments && Array.isArray(people) && people.length <= RECOLLECT_LIMITS.people, '角色记忆数量无效');
    const ids = new Set(), keys = new Set();
    const result = {
        fragments: fragments.map(item => { const result = validateFragment(item); need(!ids.has(result.id), '亲历片段标识重复'); ids.add(result.id); return result; }),
        people: people.map(item => { const result = validatePerson(item); need(!keys.has(personKey(result.name)), '记忆名单重名'); keys.add(personKey(result.name)); return result; }),
    };
    // readTo：已经读过、存录到的最后一层（单独存录按它接着往下读）。
    if (value.readTo !== undefined) { need(Number.isSafeInteger(value.readTo) && value.readTo >= 0, '私忆存录进度无效'); if (value.readTo) result.readTo = value.readTo; }
    return result;
}
export const recollectOf = document => document?.recollect ? clone(document.recollect) : { fragments: [], people: [] };
const emptyRecollect = recollect => !recollect.fragments.length && !recollect.people.length && !recollect.readTo;
/** 这个人记不记：角色与用户一直记；不记的不记；手动常驻的记；其余出现过两批以上的记。 */
export function tracked(recollect, name, { char = '', user = '' } = {}) {
    const key = personKey(name);
    if (!key) return false;
    if (key === personKey(char) || key === personKey(user)) return true;
    const person = (recollect?.people || []).find(item => personKey(item.name) === key);
    return Boolean(person && !person.mute && (person.pin || person.batches.length >= STEADY_BATCHES));
}

/**
 * 超过「最多保留片段」时删哪些（用户 2026-12-11：先删非主角的、难忘程度低的，逐级往上）。
 * 先后：非主角 1–2 → 非主角 3 → 主角 1–2 → 主角 3 → 非主角 4–5 → 主角 4–5；同一级里先删楼层早的。
 * 主角＝角色与用户（简称也算）。用户自己写或改过的（own）从不自动删，只剩它们时可以超过上限。
 */
export function trimRecollect(fragments, keep = RECOLLECT_KEEP.fallback, main = []) {
    const over = fragments.length - keep;
    if (over <= 0) return fragments;
    const isMain = who => main.some(name => sameName(who, name));
    const tier = item => (isMain(item.who) ? [2, 3, 5] : [0, 1, 4])[item.strength <= 2 ? 0 : item.strength === 3 ? 1 : 2];
    const drop = new Set(fragments.filter(item => !item.own).map(item => ({ item, tier: tier(item) }))
        .sort((a, b) => a.tier - b.tier || a.item.floor - b.item.floor || a.item.at - b.item.at).slice(0, over).map(row => row.item.id));
    return fragments.filter(item => !drop.has(item.id));
}
const keepOf = op => {
    if (op.keep === undefined) return RECOLLECT_KEEP.fallback;
    need(Number.isSafeInteger(op.keep) && op.keep >= RECOLLECT_KEEP.min && op.keep <= RECOLLECT_KEEP.max, '最多保留片段无效');
    return op.keep;
};
const mainOf = op => names(op.main, 2, 40, '主角名字');

function personFor(recollect, name) {
    let person = recollect.people.find(item => personKey(item.name) === personKey(name));
    if (!person) {
        if (recollect.people.length >= RECOLLECT_LIMITS.people) return null;
        person = { name: text(name, 40, '记忆名单里的名字'), batches: [] };
        recollect.people.push(person);
    }
    return person;
}

/** 应用一次角色记忆操作，直接改 doc（调用方已复制过）。opId 用来给新条目编号。 */
export function applyRecollectOperation(doc, op, opId) {
    const recollect = recollectOf(doc), at = stamp(op.at ?? 0);
    if (op.type === 'memRecord') {
        // 一批切片总结拾到的：这一段原有的（用户写的除外）换成这一次的；「后来才明白」挂到旧片段上；出现过的人记一笔。
        need(op.range && Number.isSafeInteger(op.range.start) && op.range.start >= 1 && Number.isSafeInteger(op.range.end) && op.range.end >= op.range.start, '亲历片段的范围无效');
        need(Array.isArray(op.items) && op.items.length <= RECOLLECT_LIMITS.batch && Array.isArray(op.later ?? []) && (op.later ?? []).length <= RECOLLECT_LIMITS.batch, '亲历片段无效');
        const inside = floor => floor >= op.range.start && floor <= op.range.end;
        recollect.fragments = recollect.fragments.filter(item => item.own || !inside(item.floor));
        for (const item of recollect.fragments) if (item.later) { item.later = item.later.filter(note => !inside(note.floor)); if (!item.later.length) delete item.later; }
        op.items.forEach((item, index) => {
            need(item && typeof item === 'object' && inside(item.floor), '亲历片段的依据不在本次总结范围内');
            recollect.fragments.push(validateFragment({ ...item, id: `${opId}_m${index}`.slice(0, 100), at, own: false }));
        });
        for (const note of op.later ?? []) {
            const target = recollect.fragments.find(item => item.id === note?.id);
            if (!target || target.floor >= op.range.start) continue; // 只给更早的片段加注
            target.later = [...(target.later || []), validateNote({ text: note.text, floor: inside(note.floor) ? note.floor : op.range.end, at })].slice(-RECOLLECT_LIMITS.notes);
        }
        for (const name of names(op.seen, 40, 40, '出现过的人')) {
            const person = personFor(recollect, name);
            if (person) person.batches = [...new Set([...person.batches, op.range.start])].sort((a, b) => a - b).slice(-RECOLLECT_LIMITS.batches);
        }
        recollect.fragments.sort((a, b) => a.floor - b.floor || a.at - b.at);
        recollect.fragments = trimRecollect(recollect.fragments, keepOf(op), mainOf(op));
        recollect.readTo = Math.max(recollect.readTo || 0, op.range.end);
    } else if (op.type === 'memEdit') {
        // 用户改一条或补记一条：记为用户写的，重新总结时不换掉。
        const fields = { who: op.who, text: op.text, gist: op.gist ?? '', strength: op.strength ?? 3, cues: op.cues ?? [], with: op.with ?? [], feels: feelsOf(op.feels), ...(op.date ? { date: op.date } : {}) };
        if (op.itemId) {
            const index = recollect.fragments.findIndex(item => item.id === op.itemId);
            need(index >= 0, '这一条已经不在了');
            const old = recollect.fragments[index];
            recollect.fragments[index] = validateFragment({ ...old, ...fields, id: old.id, floor: old.floor, at: old.at, ...(old.later ? { later: old.later } : {}), own: true });
        } else {
            recollect.fragments.push(validateFragment({ ...fields, id: `${opId}_u`.slice(0, 100), floor: floorOf(op.floor), at, own: true }));
            recollect.fragments.sort((a, b) => a.floor - b.floor || a.at - b.at);
        }
        recollect.fragments = trimRecollect(recollect.fragments, keepOf(op), mainOf(op));
        need(recollect.fragments.length <= RECOLLECT_LIMITS.fragments, '亲历片段已满，请先删掉一些');
    } else if (op.type === 'memRemove') {
        const before = recollect.fragments.length;
        recollect.fragments = recollect.fragments.filter(item => item.id !== op.itemId);
        need(recollect.fragments.length < before, '这一条已经不在了');
    } else if (op.type === 'memPerson') {
        // 名单：常驻（pin）或不记（mute），两者互斥；都关就回到按出现次数算。
        const person = personFor(recollect, op.name);
        need(person, '记忆名单已满');
        if (op.pin !== undefined) { if (op.pin === true) { person.pin = true; delete person.mute; } else delete person.pin; }
        if (op.mute !== undefined) { if (op.mute === true) { person.mute = true; delete person.pin; } else delete person.mute; }
    } else fail('未知的角色记忆操作');
    doc.recollect = validateRecollect(recollect);
    if (emptyRecollect(doc.recollect)) delete doc.recollect;
}

/** 故事续接：只带续接点之前的片段与注；名单照带（出现记录只留之前的）。 */
export function carryRecollect(value, cutoff) {
    if (!value) return undefined;
    const recollect = validateRecollect(value);
    const fragments = recollect.fragments.filter(item => item.floor <= cutoff).map(item => {
        const later = (item.later || []).filter(note => note.floor <= cutoff), { later: _, ...rest } = item;
        return later.length ? { ...rest, later } : rest;
    });
    const people = recollect.people.map(person => ({ ...person, batches: person.batches.filter(start => start <= cutoff) })).filter(person => person.pin || person.mute || person.batches.length);
    const readTo = Math.min(recollect.readTo || 0, cutoff);
    return fragments.length || people.length || readTo ? { fragments, people, ...(readTo ? { readTo } : {}) } : undefined;
}
/** 导入备份时合并：片段按标识去重，名单以当前这份为准、只补上没有的名字。 */
export function mergeRecollect(current, imported) {
    if (!imported) return current ? clone(current) : undefined;
    const base = current ? validateRecollect(current) : { fragments: [], people: [] }, extra = validateRecollect(imported);
    const ids = new Set(base.fragments.map(item => item.id)), keys = new Set(base.people.map(item => personKey(item.name)));
    base.fragments = trimRecollect([...base.fragments, ...extra.fragments.filter(item => !ids.has(item.id))].sort((a, b) => a.floor - b.floor || a.at - b.at), RECOLLECT_LIMITS.fragments);
    base.people = [...base.people, ...extra.people.filter(item => !keys.has(personKey(item.name)))].slice(0, RECOLLECT_LIMITS.people);
    if (!base.readTo && extra.readTo) base.readTo = extra.readTo;
    return emptyRecollect(base) ? undefined : validateRecollect(base);
}
