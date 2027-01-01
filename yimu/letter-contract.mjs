// 来信：角色在约好的日子写来的信，存在所依据的那个聊天的记忆文件里（随续接、备份走），信箱按角色汇总（用户 2026-12-10 采纳）。
// story 故事信件：故事里真有的一封信，打开即 USER 收到；real 隔界书简：写给屏幕外的人，不进故事时间线与正文。只有数据规则，前后端共用。
const fail = message => { throw Object.assign(new Error(message), { status: 400, statusCode: 400 }); };
const need = (ok, message) => { if (!ok) fail(message); };
const clone = value => structuredClone(value);
const natural = (value, label) => { need(Number.isSafeInteger(value) && value >= 0, `${label}无效`); return value; };
const idOf = value => { need(typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value), '信的标识无效'); return value; };
const line = (value, limit, label) => { const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''; need(text && text.length <= limit, `${label}无效或过长`); return text; };
const keyOf = value => { need(typeof value === 'string' && /^(story|real):\d{1,4}-\d{1,2}-\d{1,2}$/.test(value), '信的日期无效'); return value; };

export const LETTER_LIMITS = Object.freeze({ items: 500, done: 2000, text: 20000, days: 10 });
export const LETTER_OPERATIONS = Object.freeze(['letterAdd', 'letterOpen', 'letterRemove', 'letterPin']);
/** 一个归属里一天只有一封：这一天的记号。 */
export const letterKey = (realm, day) => `${realm}:${day.y}-${day.m}-${day.d}`;

function validateLetter(value) {
    need(value && typeof value === 'object' && !Array.isArray(value), '信的格式无效');
    need(['story', 'real'].includes(value.realm), '信的归属无效');
    need(Array.isArray(value.days) && value.days.length >= 1 && value.days.length <= LETTER_LIMITS.days, '信对应的日子无效');
    const text = typeof value.text === 'string' ? value.text.trim() : '';
    need(text && text.length <= LETTER_LIMITS.text, '信的正文无效或过长');
    const result = { id: idOf(value.id), realm: value.realm, key: keyOf(value.key), date: line(value.date, 80, '落款日期'), days: value.days.map(item => line(item, 40, '日子的名称')), text, floor: natural(value.floor, '楼层'), at: natural(value.at, '写信时间') };
    need(result.key.startsWith(`${result.realm}:`), '信的日期与归属不符');
    if (value.unsent === true) result.unsent = true;
    if (value.openedAt !== undefined) { result.openedAt = natural(value.openedAt, '拆信时间'); result.openedFloor = natural(value.openedFloor, '拆信楼层'); }
    return result;
}
export function validateLetters(value) {
    need(value && typeof value === 'object' && !Array.isArray(value), '信箱格式无效');
    const items = value.items ?? [], done = value.done ?? [];
    need(Array.isArray(items) && items.length <= LETTER_LIMITS.items, '信箱满了，请先删掉一些');
    need(Array.isArray(done) && done.length <= LETTER_LIMITS.done, '写信记录无效');
    const ids = new Set();
    return { items: items.map(item => { const letter = validateLetter(item); need(!ids.has(letter.id), '信重复'); ids.add(letter.id); return letter; }),
        done: [...new Set(done.map(keyOf))], ...(value.pin === true ? { pin: true } : {}) };
}
/** 应用一次来信操作，直接改 doc.letters（调用方已复制过）。 */
export function applyLetterOperation(doc, op, opId) {
    const letters = doc.letters ? clone(doc.letters) : { items: [], done: [] };
    if (op.type === 'letterAdd') {
        const item = validateLetter({ ...op.item, id: `${opId}_l`.slice(0, 100), at: op.at });
        need(!letters.done.includes(item.key), '这一天的信已经写过了');
        letters.items.push(item); letters.done = [...letters.done, item.key].slice(-LETTER_LIMITS.done);
    } else if (op.type === 'letterPin') {
        need(doc.enabled && typeof op.pin === 'boolean', '请先在该聊天启用忆幕');
        if (op.expectedPin !== undefined) need(op.expectedPin === (letters.pin === true), '来信选择已变化，请重新打开来信');
        if (op.pin === true) letters.pin = true; else delete letters.pin;
    } else {
        const item = letters.items.find(entry => entry.id === op.itemId);
        need(item, '这封信已经不在了');
        if (op.type === 'letterRemove') letters.items = letters.items.filter(entry => entry !== item);   // done 里留着：删掉的不再重写
        else if (op.type === 'letterOpen') { if (item.openedAt === undefined) { item.openedAt = natural(op.at, '拆信时间'); item.openedFloor = natural(op.floor, '拆信楼层'); } }
        else fail('未知的来信操作');
    }
    doc.letters = validateLetters(letters);
    if (!doc.letters.items.length && !doc.letters.done.length && !doc.letters.pin) delete doc.letters;
}
/** 故事续接：故事信件只带续接点之前写的，续接点之后才拆的算没拆；隔界书简都带。钉住不跟着走。 */
export function carryLetters(letters, cutoff) {
    if (!letters) return undefined;
    const kept = validateLetters(letters), gone = new Set();
    kept.items = kept.items.filter(item => { const stay = item.realm === 'real' || item.floor <= cutoff; if (!stay) gone.add(item.key); return stay; });
    for (const item of kept.items) if (item.realm === 'story' && item.openedFloor > cutoff) { delete item.openedAt; delete item.openedFloor; }
    kept.done = kept.done.filter(key => !gone.has(key)); delete kept.pin;
    return kept.items.length || kept.done.length ? kept : undefined;
}
/** 导入备份时合并：以当前这份为准，只补上没有的。 */
export function mergeLetters(current, imported) {
    if (!imported) return current ? clone(current) : undefined;
    const base = current ? validateLetters(current) : { items: [], done: [] }, extra = validateLetters(imported), ids = new Set(base.items.map(item => item.id));
    for (const item of extra.items) if (!ids.has(item.id) && base.items.length < LETTER_LIMITS.items) base.items.push(item);
    base.items.sort((a, b) => a.at - b.at);
    return validateLetters({ ...base, done: [...new Set([...extra.done, ...base.done])].slice(-LETTER_LIMITS.done) });
}
