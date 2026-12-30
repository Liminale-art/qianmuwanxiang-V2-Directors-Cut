// 心迹页的三样东西：印象（观察日记）、心迹、关系年表。只有数据规则，前后端共用。
// 痕迹（document.observations）是原料：同一件事在不同的日子里被看见够多次，才凝成一条印象。
import { growthFields, carryGrowth, mergeGrowth } from './growth-contract.mjs';
const fail = message => { throw Object.assign(new Error(message), { status: 400, statusCode: 400 }); };
const need = (ok, message) => { if (!ok) fail(message); };
const clone = value => structuredClone(value);
const idOf = value => { need(typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value), '心迹条目标识无效'); return value; };
const str = (value, limit, label) => { const text = typeof value === 'string' ? value.trim() : ''; need(text && text.length <= limit, `${label}无效或过长`); return text; };
const stamp = value => { need(Number.isSafeInteger(value) && value >= 0, '心迹的记录时间无效'); return value; };
const floorOf = value => { need(Number.isSafeInteger(value) && value >= 1, '心迹的依据楼层无效'); return value; };

export const HEART_LIMITS = Object.freeze({ impressions: 300, thoughts: 300, events: 300, days: 12, batch: 40 });
export const THOUGHT_GROUPS = Object.freeze(['you', 'self', 'others', 'books']);
/** 把握程度只看「在几个不同的日子里看见过」：3 个日子起步，6 个日子笃定。不到 3 个的还只是留意，不算印象。 */
export const sureOf = days => days >= 6 ? 3 : days >= 4 ? 2 : days >= 3 ? 1 : 0;
/** 把握的三档（用户 2026-11-30 定：微茫、渐朗、明迹，换掉「也许／我觉得／笃定」）。0 档是还没成存照的印象。 */
export const SURE_WORDS = Object.freeze(['印象', '微茫', '渐朗', '明迹']);
/** 被存照引作依据的印象（痕迹）：它们挂在那条存照下面，不再单列在「印象」一栏。 */
export const citedTraces = heart => new Set((heart?.impressions || []).flatMap(item => item.traces || []));
const storyDate = (value, label) => { need(typeof value === 'string' && value.trim() && value.length <= 60, label + '无效'); return value.trim(); };
const traceIds = (value, label) => { need(Array.isArray(value) && value.length <= 60 && new Set(value).size === value.length, label + '无效'); return value.map(idOf); };
/** 一条印象的把握程度。用户自己写下或改过的（own）是他认定的，直接算笃定；主模型写下时自己给的把握（sure）直接算数，
 *  不必再等三个日子（用户 2026-11-25）；两者都没有的旧印象仍按日子数。 */
export const gradeOf = item => item?.own === true ? 3 : Math.max(sureOf(item?.days?.length || 0), Number.isSafeInteger(item?.sure) ? item.sure : 0);

/** 正文指纹（FNV-1a，32 位，8 位十六进制）：只用来看出那一层的字改没改过，不防伪。 */
export function sourceHash(text) {
    let hash = 0x811c9dc5;
    for (const char of String(text ?? '')) { const code = char.codePointAt(0); hash ^= code & 0xff; hash = Math.imul(hash, 0x01000193); if (code > 0xff) { hash ^= code >>> 8; hash = Math.imul(hash, 0x01000193); } }
    return (hash >>> 0).toString(16).padStart(8, '0');
}
/** 主模型写下这一条时那一层回复的样子：第几层、第几页滑动、那一页的发送时间（ST 的 send_date，改字不变，删楼后用它认回挪了位置的楼层）、正文指纹。 */
export function validateSource(value) {
    need(value && typeof value === 'object' && !Array.isArray(value), '心迹的出处无效');
    need(Number.isSafeInteger(value.swipe) && value.swipe >= 0 && value.swipe <= 9999, '心迹出处的滑动页无效');
    need(typeof value.hash === 'string' && /^[0-9a-f]{8}$/.test(value.hash), '心迹出处的指纹无效');
    const result = { floor: floorOf(value.floor), swipe: value.swipe, hash: value.hash };
    if (value.date !== undefined && value.date !== '') { need(typeof value.date === 'string' && value.date.length <= 40, '心迹出处的时间无效'); result.date = value.date; }
    return result;
}

function validateDay(value) {
    need(value && typeof value === 'object' && !Array.isArray(value), '印象的依据无效');
    return { day: str(value.day, 60, '印象的日子'), text: str(value.text, 300, '印象的依据'), at: stamp(value.at) };
}
function validateImpression(value) {
    need(value && typeof value === 'object' && !Array.isArray(value), '印象格式无效');
    need(Array.isArray(value.days) && value.days.length >= 1 && value.days.length <= HEART_LIMITS.days, '印象的依据数量无效');
    const result = { id: idOf(value.id), about: str(value.about, 120, '印象的对象'), text: str(value.text, 400, '印象'), days: value.days.map(validateDay), at: stamp(value.at), updatedAt: stamp(value.updatedAt) };
    need(new Set(result.days.map(item => item.day)).size === result.days.length, '印象的日子重复');
    if (value.was !== undefined && value.was !== '') result.was = str(value.was, 400, '原先的印象');
    if (value.own === true) result.own = true; // 用户自己写下或改过：整理时不再改它的说法
    // date：故事里的日子（主模型写下时给的，不明确就没有）；traces：引作依据的印象（痕迹的标识）。
    if (value.date !== undefined) result.date = storyDate(value.date, '存照的故事日期');
    if (value.traces !== undefined) result.traces = traceIds(value.traces, '存照的依据');
    if (value.sure !== undefined) { need([1, 2, 3].includes(value.sure), '印象的把握程度无效'); result.sure = value.sure; }
    // 主模型在某一层的回复里写下的（born）或改写过的（rev 留着改写前的样子）：那一层被重新生成或删掉时据此撤回。
    if (value.born !== undefined) result.born = floorOf(value.born);
    if (value.src !== undefined) result.src = validateSource(value.src);
    if (value.rev !== undefined) {
        need(value.rev && typeof value.rev === 'object' && Array.isArray(value.rev.days) && value.rev.days.length >= 1 && value.rev.days.length <= HEART_LIMITS.days, '印象的改写记录无效');
        result.rev = { floor: floorOf(value.rev.floor), text: str(value.rev.text, 400, '改写前的印象'), days: value.rev.days.map(validateDay),
            ...(value.rev.sure !== undefined ? { sure: value.rev.sure } : {}), ...(value.rev.was ? { was: str(value.rev.was, 400, '原先的印象') } : {}),
            ...(value.rev.traces ? { traces: traceIds(value.rev.traces, '改写前的依据') } : {}), ...(value.rev.date ? { date: storyDate(value.rev.date, '改写前的故事日期') } : {}),
            ...(value.rev.src ? { src: validateSource(value.rev.src) } : {}) };
        if (result.rev.sure !== undefined) need([1, 2, 3].includes(result.rev.sure), '印象的把握程度无效');
    }
    return result;
}
function validateThought(value) {
    need(value && typeof value === 'object' && !Array.isArray(value), '心迹格式无效');
    need(THOUGHT_GROUPS.includes(value.group), '心迹的对象类别无效');
    const result = { id: idOf(value.id), group: value.group, about: str(value.about, 120, '心迹的对象'), text: str(value.text, 2000, '心迹'), floor: floorOf(value.floor), at: stamp(value.at) };
    if (value.date !== undefined && value.date !== '') result.date = storyDate(value.date, '心迹的故事日期');
    if (value.src !== undefined) { result.src = validateSource(value.src); need(result.src.floor === result.floor, '心迹的出处与楼层对不上'); }
    if (value.own === true) result.own = true; // 用户自己补记的：删楼时不跟着撤回
    return result;
}
function validateEvent(value) {
    need(value && typeof value === 'object' && !Array.isArray(value), '年表条目格式无效');
    const result = { id: idOf(value.id), title: str(value.title, 60, '年表标题'), text: str(value.text, 600, '年表内容'), floor: floorOf(value.floor), at: stamp(value.at) };
    if (value.date !== undefined && value.date !== '') result.date = str(value.date, 60, '年表日期');
    return result;
}
function unique(list, label) { const ids = new Set(); for (const item of list) { need(!ids.has(item.id), `${label}标识重复`); ids.add(item.id); } return list; }

export function validateHeart(value) {
    need(value && typeof value === 'object' && !Array.isArray(value), '心迹资料格式无效');
    const list = (key, check, label) => { const items = value[key] ?? []; need(Array.isArray(items) && items.length <= HEART_LIMITS[key], `${label}数量无效`); return unique(items.map(check), label); };
    const mark = key => { const number = value[key] ?? 0; need(Number.isSafeInteger(number) && number >= 0, '心迹的进度无效'); return number; };
    return { ...growthFields(value), impressions: list('impressions', validateImpression, '印象'), thoughts: list('thoughts', validateThought, '心迹'), events: list('events', validateEvent, '年表'),
        eventFloor: mark('eventFloor'), thoughtFloor: mark('thoughtFloor'), ...(value.impressionFloor ? { impressionFloor: mark('impressionFloor') } : {}) };
}
export const emptyHeart = () => ({ impressions: [], thoughts: [], events: [], eventFloor: 0, thoughtFloor: 0 });
export const heartOf = document => document?.heart ? clone(document.heart) : emptyHeart();
export const HEART_OPERATIONS = Object.freeze(['heartDiary', 'heartThought', 'heartRemove', 'heartImport', 'heartEdit', 'heartAdd', 'heartClear', 'heartRevert', 'heartSettle']);
/** 把一条存照上主模型最近那一笔撤掉：改写过的恢复成改写前，新写的返回 null（整条删掉）。 */
function takeBack(item) {
    if (!item.rev) return null;
    const { rev, ...rest } = item, restored = { ...rest, text: rev.text, days: rev.days };
    if (rev.sure !== undefined) restored.sure = rev.sure; else delete restored.sure;
    if (rev.was) restored.was = rev.was; else delete restored.was;
    if (rev.traces) restored.traces = rev.traces; else delete restored.traces;
    if (rev.date) restored.date = rev.date; else delete restored.date;
    if (rev.src) restored.src = rev.src; else delete restored.src;
    return restored;
}
/** 撤回主模型在某层（only）或某层之后写下的存照：新写的删掉，改写过的恢复成改写前。用户改过的（own）不动。
 *  swipe：同一层换一页重新生成时，只撤回同一页上一次写下的（别的滑动页写下的留着，跟着滑页走）；改写一律只认最后一次生成。 */
function revertFrom(heart, floor, { only = false, swipe } = {}) {
    const hit = value => Number.isSafeInteger(value) && (only ? value === floor : value >= floor);
    const samePage = item => swipe === undefined || !item.src || item.src.swipe === swipe;
    heart.impressions = heart.impressions.flatMap(item => {
        if (item.own) return [item];
        if (hit(item.born)) return samePage(item) ? [] : [item];
        if (item.rev && hit(item.rev.floor)) return [takeBack(item)];
        return [item];
    });
}

/** 应用一次心迹操作，直接改 doc（调用方已复制过）。opId 用来给新条目编号。 */
export function applyHeartOperation(doc, op, opId) {
    const heart = heartOf(doc), at = stamp(op.at ?? 0);
    if (op.type === 'heartDiary') {
        // 一次日记整理的结果：新痕迹归进印象（沿用已有的，或新开一条），年表添上新的节点。
        need(Array.isArray(op.impressions) && op.impressions.length <= HEART_LIMITS.batch && Array.isArray(op.events) && op.events.length <= HEART_LIMITS.batch, '凝成存照的结果无效');
        const traces = new Map((doc.observations || []).map(item => [item.id, item])), used = new Set();
        // 同一层重新生成（重 roll、滑动）：先撤回这一层上一次写下与改写的，再记这一次的——只认最后留下的回复。
        const src = op.src !== undefined ? validateSource(op.src) : undefined;
        if (op.replaceFloor !== undefined) revertFrom(heart, floorOf(op.replaceFloor), { only: true, ...(src ? { swipe: src.swipe } : {}) });
        const born = op.replaceFloor !== undefined ? op.replaceFloor : undefined;
        op.impressions.forEach((item, index) => {
            need(item && typeof item === 'object' && (Array.isArray(item.traces) && item.traces.length <= 60 || item.direct), '印象的依据无效');
            // direct：主模型写回复时顺带写下的印象，依据就是这一轮本身（那一天＋它写的这句），不经过痕迹。
            const fresh = item.direct ? [{ day: str(item.direct.day, 60, '印象的日子'), text: str(item.text, 300, '印象的依据'), at }] : item.traces.flatMap(ref => {
                const trace = traces.get(ref?.id);
                if (!trace) return []; // 整理期间这条痕迹已被重新总结换掉：跳过，不让整次结果作废。
                used.add(trace.id);
                return [{ day: str(ref.day, 60, '印象的日子'), text: trace.text, at: trace.at }];
            });
            const existing = typeof item.id === 'string' ? heart.impressions.find(entry => entry.id === item.id) : null;
            if (!existing && !fresh.length) return;
            if (existing && item.direct && born !== undefined && existing.born !== born && existing.rev?.floor !== born) {
                existing.rev = { floor: born, text: existing.text, days: clone(existing.days), ...(existing.sure !== undefined ? { sure: existing.sure } : {}), ...(existing.was ? { was: existing.was } : {}),
                ...(existing.traces ? { traces: [...existing.traces] } : {}), ...(existing.date ? { date: existing.date } : {}), ...(existing.src ? { src: clone(existing.src) } : {}) };
            }
            const target = existing || { id: `${opId}_i${index}`.slice(0, 100), about: str(item.about, 120, '印象的对象'), text: '', days: [], at, updatedAt: at,
                ...(item.direct && born !== undefined ? { born } : {}) };
            // 用户改过的印象只添依据，不改说法。
            const text = existing?.own ? existing.text : str(item.text, 400, '印象');
            if (existing && !existing.own && item.was !== undefined && item.was !== '' && text !== existing.text) target.was = str(item.was, 400, '原先的印象');
            target.text = text;
            if (!existing?.own && item.sure !== undefined) { need([1, 2, 3].includes(item.sure), '印象的把握程度无效'); target.sure = item.sure; }
            // 主模型写存照时引作依据的印象（cites：痕迹标识）：挂到这条存照下，改口时依据只增不减。已不在的痕迹跳过。
            if (item.cites !== undefined) {
                const cites = traceIds(item.cites, '存照的依据').filter(ref => traces.has(ref));
                if (cites.length) target.traces = [...new Set([...(target.traces || []), ...cites])].slice(-60);
            }
            if (item.date !== undefined && item.date !== '') target.date = storyDate(item.date, '存照的故事日期');
            if (item.direct && src && !existing?.own) target.src = src;
            const days = new Map(target.days.map(day => [day.day, day]));
            for (const day of fresh) if (!days.has(day.day)) days.set(day.day, day);
            // 只留最近的十二个日子作依据；笃定只要六个，够用。
            target.days = [...days.values()].sort((a, b) => a.at - b.at).slice(-HEART_LIMITS.days);
            if (fresh.length || text !== existing?.text) target.updatedAt = at;
            if (!existing) heart.impressions.push(target);
        });
        for (const ref of Array.isArray(op.used) ? op.used : []) if (traces.has(ref)) used.add(ref);
        if (used.size) doc.observations = (doc.observations || []).map(item => used.has(item.id) ? { ...item, used: true } : item);
        op.events.forEach((item, index) => {
            const event = validateEvent({ ...item, id: `${opId}_e${index}`.slice(0, 100), at });
            if (!heart.events.some(entry => entry.floor === event.floor && entry.title === event.title)) heart.events.push(event);
        });
        heart.events.sort((a, b) => a.floor - b.floor || a.at - b.at);
        if (op.eventFloor !== undefined) { need(Number.isSafeInteger(op.eventFloor) && op.eventFloor >= 0, '年表进度无效'); heart.eventFloor = Math.max(heart.eventFloor, op.eventFloor); }
        // 问过主模型要存照的那一层：不论这次写没写都记下，间隔从这里算起（同一层重新生成时会再问）。
        if (op.impressionFloor !== undefined) heart.impressionFloor = floorOf(op.impressionFloor);
    } else if (op.type === 'heartThought') {
        // 一则心迹。同一楼层重新生成时，新的顶掉旧的；模型这次没写（item 为空）也记下问过，不必每轮都问。
        // 带着出处（src）时只顶掉同一页滑动上一次写下的：换一页重新生成，别的页写下的留着，滑回去还在。
        const floor = floorOf(op.floor), src = op.src !== undefined ? validateSource(op.src) : undefined;
        heart.thoughts = heart.thoughts.filter(entry => entry.floor !== floor || entry.own || src && entry.src && entry.src.swipe !== src.swipe);
        if (op.item) {
            heart.thoughts.push(validateThought({ ...op.item, id: `${opId}_t`.slice(0, 100), floor, at, ...(src ? { src: { ...src, floor } } : {}) }));
            heart.thoughts.sort((a, b) => a.floor - b.floor || a.at - b.at);
        }
        heart.thoughtFloor = Math.max(heart.thoughtFloor, floor);
    } else if (op.type === 'heartImport') {
        // 把一份导出的心迹页并进来：按条去重，已有的不覆盖。
        need(op.heart && typeof op.heart === 'object', '没有可并入的心迹资料');
        const { impressions, thoughts, events, eventFloor, thoughtFloor } = op.heart;
        const merged = mergeHeart(heart, { impressions, thoughts, events, eventFloor, thoughtFloor });
        doc.heart = merged;
        return;
    } else if (op.type === 'heartClear' && op.scope !== 'loose') {
        // 一键清空：存照、心迹、年表连同待凝定的印象（痕迹）。进度留着，清掉的不会被下一次总结重新拾回；要找回就用「补全」。
        delete doc.observations;
        doc.heart = validateHeart({ ...emptyHeart(), eventFloor: heart.eventFloor, thoughtFloor: heart.thoughtFloor, impressionFloor: heart.impressionFloor || 0 });
        return;
    } else if (op.type === 'heartClear' && op.scope === 'loose') {
        // 只清「待凝定的印象」那一栏：没用过的痕迹，以及还没凝定的印象。存照、心迹、年表不动。
        const cited = citedTraces(heart);
        doc.observations = (doc.observations || []).filter(item => item.used || cited.has(item.id));
        heart.impressions = heart.impressions.filter(item => gradeOf(item) >= 1);
    } else if (op.type === 'heartEdit' && op.kind === 'trace') {
        const trace = (doc.observations || []).find(item => item.id === op.itemId);
        need(trace, '这一条已经不在了');
        if (op.about !== undefined) trace.about = str(op.about, 120, '写的是谁');
        trace.text = str(op.text, 300, '痕迹');
        // 故事日期：给了空的就去掉。
        if (op.date !== undefined) { if (op.date === '') delete trace.date; else trace.date = str(op.date, 60, '故事日期'); }
        return;
    } else if (op.type === 'heartSettle') {
        // 对一遍出处之后的结果：moves 给条目换上新的出处（删楼后楼层挪了、用户确认「保留」），drops 撤回出处已经不在的（删掉的楼层）。
        // rewind：问过的进度不超过眼下的楼层数（删了楼，下一次照常再问）。
        const moves = Array.isArray(op.moves) ? op.moves : [], drops = Array.isArray(op.drops) ? op.drops : [];
        need(moves.length + drops.length + (Array.isArray(op.forget) ? op.forget.length : 0) <= 2 * HEART_LIMITS.thoughts + 2 * HEART_LIMITS.impressions, '对出处的结果过多');
        const keyOf = kind => { const key = { thought: 'thoughts', impression: 'impressions' }[kind]; need(key, '出处只记在心迹与存照上'); return key; };
        for (const move of moves) {
            const entry = heart[keyOf(move?.kind)].find(item => item.id === move.itemId), src = validateSource(move.src);
            if (!entry) continue; // 期间被删掉了：跳过，不让整次作废
            if (move.kind === 'thought') { entry.floor = src.floor; entry.src = src; continue; }
            const old = entry.src?.floor;
            if (entry.rev && entry.rev.floor === old) entry.rev.floor = src.floor; else if (entry.born !== undefined && entry.born === old) entry.born = src.floor;
            entry.src = src;
        }
        // forget：用户对「原文已不在」的那条点了保留，从此不再跟出处走。
        for (const forget of Array.isArray(op.forget) ? op.forget : []) { const entry = heart[keyOf(forget?.kind)].find(item => item.id === forget.itemId); if (entry) delete entry.src; }
        const dropped = new Map(drops.map(drop => [`${keyOf(drop?.kind)}:${drop.itemId}`, drop.whole === true]));
        heart.thoughts = heart.thoughts.filter(item => !dropped.has(`thoughts:${item.id}`));
        // whole：这条存照最早写下的那一层也不在了，改写前的样子也不留。
        heart.impressions = heart.impressions.flatMap(item => !dropped.has(`impressions:${item.id}`) || item.own ? [item] : dropped.get(`impressions:${item.id}`) ? [] : [takeBack(item)].filter(Boolean));
        heart.thoughts.sort((a, b) => a.floor - b.floor || a.at - b.at);
        if (op.rewind !== undefined) {
            need(Number.isSafeInteger(op.rewind) && op.rewind >= 0, '心迹的进度无效');
            heart.thoughtFloor = Math.min(heart.thoughtFloor, op.rewind);
            if (heart.impressionFloor) heart.impressionFloor = Math.min(heart.impressionFloor, op.rewind);
        }
    } else if (op.type === 'heartRevert') {
        // 某一层起的回复被删掉了：那些回复里写下的心迹与存照一并撤回，问过的进度退回到删掉之前。
        const from = floorOf(op.fromFloor);
        revertFrom(heart, from);
        heart.thoughts = heart.thoughts.filter(entry => entry.floor < from);
        heart.thoughtFloor = Math.min(heart.thoughtFloor, from - 1);
        if (heart.impressionFloor) heart.impressionFloor = Math.min(heart.impressionFloor, from - 1);
    } else if (op.type === 'heartRemove' && op.kind === 'trace') {
        // 「还在留意的」里的一条痕迹：直接删掉，不留底。
        const before = (doc.observations || []).length;
        doc.observations = (doc.observations || []).filter(entry => entry.id !== op.itemId);
        need(doc.observations.length < before, '这一条已经不在了');
        if (heart.impressions.some(item => item.traces?.includes(op.itemId))) {
            for (const item of heart.impressions) if (item.traces) { item.traces = item.traces.filter(ref => ref !== op.itemId); if (!item.traces.length) delete item.traces; }
            doc.heart = validateHeart(heart);
        }
        return;
    } else if (op.type === 'heartEdit') {
        // 改一条日记、心迹或年表。只改给出的字段；改过的日记记为用户认定（own）。
        const key = { impression: 'impressions', thought: 'thoughts', event: 'events' }[op.kind];
        need(key, '要修改的心迹类别无效');
        const entry = heart[key].find(item => item.id === op.itemId);
        need(entry, '这一条已经不在了');
        if (op.kind === 'impression') {
            if (op.about !== undefined) entry.about = str(op.about, 120, '存照写的是谁');
            entry.text = str(op.text, 400, '存照'); entry.own = true; entry.updatedAt = at; delete entry.was;
        } else if (op.kind === 'thought') {
            if (op.about !== undefined) entry.about = str(op.about, 120, '心迹写的是谁');
            entry.text = str(op.text, 2000, '心迹');
        } else {
            entry.title = str(op.title, 60, '年表标题'); entry.text = str(op.text, 600, '年表内容');
            if (op.date !== undefined) { if (op.date === '') delete entry.date; else entry.date = str(op.date, 60, '年表日期'); }
            if (op.floor !== undefined) entry.floor = floorOf(op.floor);
            heart.events.sort((a, b) => a.floor - b.floor || a.at - b.at);
        }
        // 存照与心迹的故事日期：给了空的就去掉。
        if (op.kind !== 'event' && op.date !== undefined) { if (op.date === '') delete entry.date; else entry.date = storyDate(op.date, '故事日期'); }
    } else if (op.type === 'heartAdd') {
        // 用户自己补记一条。日记直接算认定的；心迹与年表要给出它落在哪一层。
        const item = op.item;
        need(item && typeof item === 'object' && !Array.isArray(item), '补记的内容无效');
        if (op.kind === 'impression') {
            const text = str(item.text, 400, '存照');
            heart.impressions.push({ id: `${opId}_a`.slice(0, 100), about: str(item.about, 120, '存照写的是谁'), text,
                days: [{ day: str(item.day, 60, '存照的日子'), text: text.slice(0, 300), at }], at, updatedAt: at, own: true, ...(item.date ? { date: storyDate(item.date, '故事日期') } : {}) });
        } else if (op.kind === 'thought') {
            need(THOUGHT_GROUPS.includes(item.group), '心迹的对象类别无效');
            heart.thoughts.push({ id: `${opId}_a`.slice(0, 100), group: item.group, about: str(item.about, 120, '心迹写的是谁'), text: str(item.text, 2000, '心迹'), floor: floorOf(item.floor), at, own: true, ...(item.date ? { date: storyDate(item.date, '故事日期') } : {}) });
            heart.thoughts.sort((a, b) => a.floor - b.floor || a.at - b.at);
        } else if (op.kind === 'event') {
            heart.events.push({ id: `${opId}_a`.slice(0, 100), title: str(item.title, 60, '年表标题'), text: str(item.text, 600, '年表内容'), floor: floorOf(item.floor), at,
                ...(item.date ? { date: str(item.date, 60, '年表日期') } : {}) });
            heart.events.sort((a, b) => a.floor - b.floor || a.at - b.at);
        } else fail('要补记的心迹类别无效');
    } else if (op.type === 'heartRemove') {
        const key = { impression: 'impressions', thought: 'thoughts', event: 'events' }[op.kind];
        need(key, '要删除的心迹类别无效');
        const before = heart[key].length;
        heart[key] = heart[key].filter(entry => entry.id !== op.itemId);
        need(heart[key].length < before, '这一条已经不在了');
    } else fail('未知的心迹操作');
    for (const key of ['impressions', 'thoughts', 'events']) if (heart[key].length > HEART_LIMITS[key]) heart[key] = heart[key].slice(-HEART_LIMITS[key]);
    doc.heart = validateHeart(heart);
}

/** 两份心迹资料合并（导入备份时用）：按标识去重，已有的不被覆盖。 */
export function mergeHeart(current, imported, growthLimit) {
    if (!imported) return current ? clone(current) : undefined;
    const base = current ? clone(current) : emptyHeart(), extra = validateHeart(imported);
    mergeGrowth(base, extra, growthLimit);
    for (const key of ['impressions', 'thoughts', 'events']) {
        const have = new Set(base[key].map(item => item.id));
        base[key] = [...base[key], ...extra[key].filter(item => !have.has(item.id))].slice(-HEART_LIMITS[key]);
    }
    base.thoughts.sort((a, b) => a.floor - b.floor || a.at - b.at); base.events.sort((a, b) => a.floor - b.floor || a.at - b.at);
    base.eventFloor = Math.max(base.eventFloor, extra.eventFloor); base.thoughtFloor = Math.max(base.thoughtFloor, extra.thoughtFloor);
    return validateHeart(base);
}
/** 故事续接：印象整份带走（它不属于哪一层），心迹与年表只带续接点之前的。 */
export function carryHeart(heart, cutoff, { continuation = false } = {}) {
    if (!heart) return undefined;
    const value = validateHeart(heart);
    const carried = { ...carryGrowth(value, cutoff, continuation),
        impressions: value.impressions, thoughts: value.thoughts.filter(item => item.floor <= cutoff), events: value.events.filter(item => item.floor <= cutoff),
        eventFloor: Math.min(value.eventFloor, cutoff), thoughtFloor: Math.min(value.thoughtFloor, cutoff) };
    return carried.base || carried.selfTraces?.length || carried.impressions.length || carried.thoughts.length || carried.events.length ? carried : undefined;
}
