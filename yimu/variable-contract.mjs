// 变量记录：故事里各人、各物「现在是什么样」——外貌、衣着、随身物、东西放在哪、数量、伤势、去向……
// 每一项是「对象｜项目 = 值」，带它从第几层起成立；改了就把旧值压进历史（不删），程序按楼层先后算出当前值，
// 不让模型去判断哪个更新（用户 2026-11-30 定方案）。只有数据规则，前后端共用。
const fail = message => { throw Object.assign(new Error(message), { status: 400, statusCode: 400 }); };
const need = (ok, message) => { if (!ok) fail(message); };
const clone = value => structuredClone(value);
const idOf = value => { need(typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value), '变量标识无效'); return value; };
const stamp = value => { need(Number.isSafeInteger(value) && value >= 0, '变量的记录时间无效'); return value; };
const floorOf = value => { need(Number.isSafeInteger(value) && value >= 0, '变量的楼层无效'); return value; };

export const VARIABLE_LIMITS = Object.freeze({ records: 400, history: 12, entity: 40, key: 24, value: 120, batch: 16 });
export const VARIABLE_OPERATIONS = Object.freeze(['varSet', 'varEdit', 'varLock', 'varRemove', 'varRevert']);
/** 「暂时」的状态（淋湿了、醉了、脸红）过了这么多层没再写到，就不再带入（只是不带，记录还在）。 */
export const TEMP_FLOORS = 20;
/** 一时的状态何时过去由模型清掉（用户 2026-12-01）；模型一直没清的，这么多层后不再带入，只作兜底。 */
export const TEMP_SAFETY = 60;

const text = (value, limit, label, { empty = false } = {}) => {
    // 存的字照原样（全角标点不能被换成半角）；只有比对象与项目名时才做 NFKC。
    const result = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
    need((empty || result) && result.length <= limit, `${label}无效或过长`);
    return result;
};
/** 同一个对象、同一个项目认作一条：不分全角半角、大小写与多余的空格。 */
export const variableKey = (entity, key) => `${String(entity).normalize('NFKC').replace(/\s+/g, '').toLowerCase()}\n${String(key).normalize('NFKC').replace(/\s+/g, '').toLowerCase()}`;

function validateValue(value, label) {
    need(value && typeof value === 'object' && !Array.isArray(value), `${label}格式无效`);
    const result = { value: text(value.value, VARIABLE_LIMITS.value, `${label}的值`, { empty: true }), from: floorOf(value.from), at: stamp(value.at) };
    if (value.by === 'user') result.by = 'user'; // 用户自己改的：删楼、重新生成时不撤回
    if (value.temp === true) result.temp = true;
    return result;
}
function validateRecord(value) {
    need(value && typeof value === 'object' && !Array.isArray(value), '变量格式无效');
    const result = { id: idOf(value.id), entity: text(value.entity, VARIABLE_LIMITS.entity, '变量的对象'), key: text(value.key, VARIABLE_LIMITS.key, '变量的项目'), ...validateValue(value, '变量') };
    if (value.lock === true) result.lock = true; // 锁定：模型改不动，只有用户能改
    const history = value.history ?? [];
    need(Array.isArray(history) && history.length <= VARIABLE_LIMITS.history, '变量的历史无效');
    result.history = history.map(item => validateValue(item, '变量的旧值'));
    return result;
}
export function validateVariables(value) {
    need(value && typeof value === 'object' && !Array.isArray(value), '变量记录格式无效');
    const records = value.records ?? [];
    need(Array.isArray(records) && records.length <= VARIABLE_LIMITS.records, '变量数量无效');
    const ids = new Set(), keys = new Set();
    return { records: records.map(item => {
        const record = validateRecord(item), key = variableKey(record.entity, record.key);
        need(!ids.has(record.id) && !keys.has(key), '变量重复'); ids.add(record.id); keys.add(key);
        return record;
    }) };
}
export const variablesOf = document => document?.variables ? clone(document.variables) : { records: [] };

/** 这一项此刻带不带入：清空了的不带；一时的状态过了 TEMP_SAFETY 层还没被清掉也不带。 */
export const variableLive = (record, floor, tempFloors = TEMP_SAFETY) => Boolean(record?.value) && !(record.temp && floor - record.from > tempFloors);

const current = record => ({ value: record.value, from: record.from, at: record.at, ...(record.by ? { by: record.by } : {}), ...(record.temp ? { temp: true } : {}) });
function replaceWith(record, next) {
    record.history = [...record.history, current(record)].slice(-VARIABLE_LIMITS.history);
    record.value = next.value; record.from = next.from; record.at = next.at;
    if (next.by) record.by = next.by; else delete record.by;
    if (next.temp) record.temp = true; else delete record.temp;
}
/** 撤回模型在某层（only）或某层之后写下的值：退回历史里的上一个值，没有上一个就整条去掉。用户改的不动。 */
function revert(records, floor, { only = false } = {}) {
    const hit = from => from > 0 && (only ? from === floor : from >= floor);
    return records.flatMap(record => {
        while (record.by !== 'user' && hit(record.from)) {
            const last = record.history.pop();
            if (!last) return [];
            record.value = last.value; record.from = last.from; record.at = last.at;
            if (last.by) record.by = last.by; else delete record.by;
            if (last.temp) record.temp = true; else delete record.temp;
            if (only) break;
        }
        return [record];
    });
}
// 数量的增减：取当前值里的第一个数，加减后放回原处（「3 片」-1 →「2 片」）。当前没有数时，加就从 0 起，减就不动。
const NUMBER = /-?\d+(?:\.\d+)?/;
function shifted(value, delta) {
    const match = String(value || '').match(NUMBER);
    if (!match) return delta > 0 ? String(delta) : null;
    const next = Math.round((Number(match[0]) + delta) * 1000) / 1000;
    return value.slice(0, match.index) + String(Math.max(0, next)) + value.slice(match.index + match[0].length);
}

/** 应用一次变量操作，直接改 doc（调用方已复制过）。opId 用来给新条目编号。 */
export function applyVariableOperation(doc, op, opId) {
    const vars = variablesOf(doc), at = stamp(op.at ?? 0);
    const find = (entity, key) => vars.records.find(item => variableKey(item.entity, item.key) === variableKey(entity, key));
    if (op.type === 'varSet') {
        // 主模型这一层回复末尾写下的变化。同一层重新生成时先撤回这一层上一次写的，只认最后留下的回复。
        const floor = floorOf(op.floor);
        need(floor >= 1 && Array.isArray(op.changes) && op.changes.length <= VARIABLE_LIMITS.batch, '变量变化无效');
        if (op.replaceFloor !== undefined) vars.records = revert(vars.records, floorOf(op.replaceFloor), { only: true });
        op.changes.forEach((change, index) => {
            need(change && typeof change === 'object' && ['set', 'temp', 'add', 'sub'].includes(change.op), '变量变化无效');
            const entity = text(change.entity, VARIABLE_LIMITS.entity, '变量的对象'), key = text(change.key, VARIABLE_LIMITS.key, '变量的项目');
            const record = find(entity, key);
            if (record?.lock) return;
            let value;
            if (change.op === 'add' || change.op === 'sub') {
                const delta = Number(change.value);
                need(Number.isFinite(delta) && delta >= 0, '数量的增减无效');
                value = shifted(record?.value || '', change.op === 'add' ? delta : -delta);
                if (value === null) return;
            } else value = text(change.value, VARIABLE_LIMITS.value, '变量的值', { empty: true });
            const next = { value, from: floor, at, ...(change.op === 'temp' ? { temp: true } : {}) };
            if (!record) {
                if (!value) return; // 本来就没有的，清空无从谈起
                need(vars.records.length < VARIABLE_LIMITS.records, '变量记录已满，请先删掉一些不再需要的');
                vars.records.push({ id: `${opId}_v${index}`.slice(0, 100), entity, key, ...next, history: [] });
            } else if (record.value !== value || Boolean(record.temp) !== Boolean(next.temp)) replaceWith(record, next);
        });
    } else if (op.type === 'varRevert') {
        // 某一层起的回复被删掉了：那些回复里写下的变化一并撤回。
        vars.records = revert(vars.records, floorOf(op.fromFloor));
    } else if (op.type === 'varEdit') {
        // 用户自己改或补记一项。改了对象或项目名、撞上已有的另一项时不合并，直接拒绝。
        const entity = text(op.entity, VARIABLE_LIMITS.entity, '变量的对象'), key = text(op.key, VARIABLE_LIMITS.key, '变量的项目');
        const value = text(op.value, VARIABLE_LIMITS.value, '变量的值'), floor = floorOf(op.floor ?? 0);
        const record = op.itemId ? vars.records.find(item => item.id === op.itemId) : find(entity, key);
        need(!op.itemId || record, '这一项已经不在了');
        const clash = find(entity, key);
        need(!clash || clash === record, '已有同名的一项');
        const next = { value, from: floor, at, by: 'user', ...(op.temp === true ? { temp: true } : {}) };
        if (!record) {
            need(vars.records.length < VARIABLE_LIMITS.records, '变量记录已满，请先删掉一些不再需要的');
            vars.records.push({ id: `${opId}_u`.slice(0, 100), entity, key, ...next, history: [] });
        } else {
            record.entity = entity; record.key = key;
            if (record.value !== value || Boolean(record.temp) !== Boolean(next.temp) || record.by !== 'user') replaceWith(record, next);
        }
    } else if (op.type === 'varLock') {
        const record = vars.records.find(item => item.id === op.itemId);
        need(record, '这一项已经不在了');
        if (op.lock === true) record.lock = true; else delete record.lock;
    } else if (op.type === 'varRemove') {
        const before = vars.records.length;
        vars.records = vars.records.filter(item => item.id !== op.itemId);
        need(vars.records.length < before, '这一项已经不在了');
    } else fail('未知的变量操作');
    doc.variables = validateVariables(vars);
    if (!doc.variables.records.length) delete doc.variables;
}

/** 故事续接：只带续接点那一刻的样子（之后才写下的值退回去）。 */
export function carryVariables(variables, cutoff) {
    if (!variables?.records?.length) return undefined;
    const records = validateVariables(variables).records.flatMap(record => {
        while (record.from > cutoff) { const last = record.history.pop(); if (!last) return []; Object.assign(record, last); if (!last.by) delete record.by; if (!last.temp) delete record.temp; }
        record.history = record.history.filter(item => item.from <= cutoff);
        return [record];
    });
    return records.length ? { records } : undefined;
}
/** 导入备份时合并：同一项以当前这份为准，只补上没有的。 */
export function mergeVariables(current, imported) {
    if (!imported?.records?.length) return current ? clone(current) : undefined;
    const base = current ? validateVariables(current) : { records: [] }, have = new Set(base.records.map(item => variableKey(item.entity, item.key))), ids = new Set(base.records.map(item => item.id));
    for (const record of validateVariables(imported).records) if (!have.has(variableKey(record.entity, record.key)) && !ids.has(record.id)) base.records.push(record);
    base.records = base.records.slice(0, VARIABLE_LIMITS.records);
    return base.records.length ? validateVariables(base) : undefined;
}
