// 变量记录的前端逻辑。数据规则在 variable-contract.mjs。
// 谁来记（用户 2026-12-01 可选，默认忆幕）：
//   yimu——每一轮只把当前状态带给主模型（写到时自然体现）；回复落定后，忆幕用自己的模型读这一层，写下变化；
//   main——每一轮带上当前状态与「写下变化」的要求，主模型在回复末尾顺带写一段，落定后摘走。
// 「记什么、怎么记」是用户可编辑的提示词（总结提示词「形迹亲历」·变量记录）；下面写死的只是格式。
import { parseStoryDay } from './day-contract.mjs';
import { variableLive, TEMP_FLOORS, carryVariables, VARIABLE_LIMITS } from './variable-contract.mjs';
import { variablePrompt, composePrompt } from './prompt-settings.mjs';
import { sourceState } from './heart-core.mjs';

export const VARIABLE_TAG = '忆幕之变量';
/** 记着的项不多时整份带上；多了只带最近几层提到的对象（以及角色与用户自己）。 */
export const VARIABLE_ALL = 40, VARIABLE_MAX = 60;
const plain = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');

/** 变量记录这一轮由谁写：忆幕（默认）或正文主模型。 */
export const variableBy = settings => (settings?.variableBy === 'main' ? 'main' : 'yimu');
/** 这一轮要不要带变量记录：开关开着、聊天补全、普通的生成（不含后台静默）。 */
export function variableDue(settings, snapshot, type = '') {
    return settings?.variables === true && snapshot?.mainApi === 'openai' && String(snapshot?.name || '').trim() && ['', 'normal', 'swipe', 'regenerate'].includes(type || '');
}
/** 这一轮回复是第几层（滑动是重写最后一层）。 */
const floorOf = (snapshot, type) => snapshot.messages.length + (type === 'swipe' ? 0 : 1);

// Unmarked everyday dress in older saves was often recorded as permanent.
// Never infer removal of equipment, resources, locks or manual records.
function incidental(key, value) {
    return /^(?:当前|今日|日常|上身|下身|身上)?(?:装扮|衣着|衣物|穿着|着装|穿戴|装束|服饰|穿搭|服装|造型|外套|上衣|衣服|下装|鞋子?|裤子|裙子|内搭|发型|神情|表情|姿势|动作|手势|视线|脸色|站姿|坐姿|随手物品)(?:状态|细节|描述)?$/u.test(plain(key))
        && !/装备|耐久|任务|护甲|防护|防弹|防毒|隐身|法器|通行|伪装|潜入|道具|技能|属性|加成|诅咒|绑定|副本|线索|抗性|等级|负重|封印|受损|破损|防御/u.test(value);
}

// Compare dated present scenes, excluding future/replaced and inherited
// evidence. The date variable can mark a new day before summary catches up.
export function variableContinuity(document, floor) {
    const records = document?.variables?.records || [];
    if (!records.some(r => r.value && (r.temp || incidental(r.key, r.value)))) return r => Boolean(r.value);
    const points = [];
    const mark = (at, value) => {
        if (!(at > 0 && at < floor)) return;
        const day = parseStoryDay(value);
        if (day) points.push({ at, day });
    };
    for (const entry of document?.entries || []) {
        if (entry.kind !== 'summary' || entry.status !== 'active' || entry.origin || entry.replacedBy || !entry.source || entry.source.end >= floor) continue;
        for (const scene of entry.scenes || []) {
            if (!scene.date || scene.nature && scene.nature !== 'present') continue;
            mark(scene.evidence?.floors?.[0] ?? entry.source.start, scene.date);
        }
    }
    const date = document?.variables?.records?.find(r => plain(r.entity) === '世界' && plain(r.key) === '日期');
    if (date) for (const item of [...(date.history || []), date]) mark(item.from, item.value);
    let boundary = 0, last;
    for (const { at, day } of points.sort((a, b) => a.at - b.at)) {
        if (last && last.cal === day.cal && (last.m !== day.m || last.d !== day.d || last.y && day.y && last.y !== day.y)) boundary = at;
        last = day;
    }
    return record => {
        if (!variableLive(record, floor)) return false;
        if (record.lock || record.by === 'user' && !record.temp) return true;
        if (!record.temp && !incidental(record.key, record.value)) return true;
        return record.from >= boundary && floor - record.from <= TEMP_FLOORS;
    };
}

/** 写到第 floor 层之前此刻成立的那几项：清空的、兜底期限外的一时状态不带；多了只带最近提到的对象。 */
export function variableLines(document, settings, snapshot, type = '', floor = floorOf(snapshot, type)) {
    // 按这一层之前的样子带：重新生成某一层时，上一版这一层写下的变化不算数（它马上会被这一版顶替）。
    const live = (carryVariables(document?.variables, floor - 1)?.records || []).filter(variableContinuity(document, floor));
    if (live.length <= VARIABLE_ALL) return live;
    const end = Math.min(snapshot.messages.length, floor - 1);
    const spoken = plain(snapshot.messages.slice(Math.max(0, end - Math.max(1, settings?.recent || 3)), end).map(message => message.mes || '').join('\n'));
    const self = new Set([plain(snapshot.name), plain(snapshot.userName)].filter(Boolean));
    return live.filter(record => self.has(plain(record.entity)) || plain(record.entity).length >= 1 && spoken.includes(plain(record.entity)))
        .sort((a, b) => b.from - a.from).slice(0, VARIABLE_MAX);
}
const stateLines = lines => lines.map(record => `${record.entity}｜${record.key}：${record.value}${record.temp ? '（临时）' : ''}`).join('\n');
/** 带给主模型的当前状态；没有记着的项时返回空。 */
export function variableState(document, settings, snapshot, type = '') {
    const lines = variableLines(document, settings, snapshot, type);
    return lines.length ? `<yimu_state>\n以下是此前记录的行动条件。以更新的正文为准，临时项只限原场景。不要照单复述，也不要据旧记录推定此刻的穿戴或动作。\n${stateLines(lines)}\n</yimu_state>` : '';
}
// 格式（写死）：每行「对象｜项目 = 新值」；临时状态 ~=；数量 += / -=；要移除的条目等号后留空。措辞与「状态变量」提示词对上（存续／临时状态、移除条目）。
const FORMAT = '仅保留影响后续选择或需要计数的状态。先核旧项，沿用原对象与项目名。任务结束、约束解除或场景切换使临时项失效时明确清除。忽略日常衣着和随手动作，别把未提及当作物资丢失。每行一项，写成「对象｜项目 = 新值」：存续状态用 =；临时状态用 ~=（这就是它的时效标识）；数量增减用 += 或 -= 加数字；要移除的条目（状态终止、失效或不再成立，含临时状态结束）写成「对象｜项目 =」，等号后留空。';

/** 正文主模型来写时并进请求的那一段：当前状态＋要求；提示词被停用或清空时只带当前状态。 */
export function variableRequest(document, settings, snapshot, type = '') {
    const state = variableState(document, settings, snapshot, type), guide = variablePrompt(settings);
    if (!guide) return state;
    return `${state ? `${state}\n` : ''}写完本轮正文后，按下面的「状态变量」要求在回复最末单独追加一段：\n<${VARIABLE_TAG}>\n对象｜项目 = 新值\n</${VARIABLE_TAG}>\n${guide}\n${FORMAT}没有变化就整段省略。`;
}

/** 忆幕来记时的那一次请求：身份＋变量记录的要求＋格式，资料是此刻的状态与这一层（连同它前面那一层）的正文。提示词被停用或清空时返回空。 */
export function variableTaskPrompt(document, settings, snapshot, floor, log = null) {
    const guide = variablePrompt(settings);
    if (!guide) return '';
    const names = { char: String(snapshot.name || '').trim(), user: String(snapshot.userName || '').trim() };
    const speaker = message => String(message?.name || '').trim() || (message?.is_user ? names.user : names.char) || '（未署名）';
    const rows = [floor - 1, floor].filter(at => at >= 1 && at <= snapshot.messages.length)
        .map(at => ({ at, message: snapshot.messages[at - 1] })).filter(row => String(row.message?.mes || '').trim());
    if (!rows.some(row => row.at === floor)) return '';
    const lines = variableLines(document, settings, snapshot, '', floor);
    const protocol = `${FORMAT}\n只输出这些行，不要别的文字；这一层没有变动就只输出「无」。只录入第 ${floor - 1} 层（下面最后一段）里的变动，它前面那一层只用来看清来龙去脉。`;
    const data = [`<当前状态>\n${lines.length ? stateLines(lines) : '（还没有记着的项）'}\n</当前状态>`,
        ...rows.map(row => `<第${row.at - 1}层 ${speaker(row.message)}>\n${String(row.message.mes).trim()}\n</第${row.at - 1}层>`)].join('\n');
    return composePrompt(settings, 'state', { log, only: entry => entry.id === 'state-variables', protocol, data });
}

const BLOCK = new RegExp(`<${VARIABLE_TAG}>([\\s\\S]*?)(?:</${VARIABLE_TAG}>|$)`, 'g');
const LINE = /^\s*(?:[-*•·]\s*)?([^｜|=\n]+?)\s*[｜|]\s*([^=\n]+?)\s*(~=|\+=|-=|＝|=)\s*(.*?)\s*$/;
const NUMBER = /\d+(?:\.\d+)?/;
/** 一段文字里的变化行（认得的才收，至多一批的上限）。 */
export function parseVariableLines(text) {
    const changes = [];
    for (const line of String(text || '').split('\n')) {
        const match = line.match(LINE);
        if (!match || changes.length >= VARIABLE_LIMITS.batch) continue;
        const entity = match[1].trim().slice(0, VARIABLE_LIMITS.entity), key = match[2].trim().slice(0, VARIABLE_LIMITS.key);
        let value = match[4].replace(/^["“「]|["”」]$/g, '').replace(/[（(](?:一时的|暂时|临时)[)）]$/, '').trim();
        const op = match[3] === '~=' ? 'temp' : match[3] === '+=' ? 'add' : match[3] === '-=' ? 'sub' : 'set';
        if (op === 'add' || op === 'sub') { const number = value.match(NUMBER); if (!number) continue; value = number[0]; }
        if (!entity || !key || value.length > VARIABLE_LIMITS.value) continue;
        // Keep explicit removals and inventory arithmetic even with an apparel key.
        if (value && (op === 'set' || op === 'temp') && incidental(key, value)) continue;
        changes.push({ entity, key, op, value });
    }
    return changes;
}
/** 从回复里摘出变量那一段。返回 { changes, cleaned }：changes 为空表示这次没写；cleaned 是去掉这一段后的正文。
 *  回复在这一段中途被截断（没有收尾标签）：半段不收，正文里照样去掉。 */
export function takeVariables(message) {
    const source = String(message || ''), changes = [];
    const cleaned = source.replace(BLOCK, (whole, body) => {
        if (whole.includes(`</${VARIABLE_TAG}>`)) changes.push(...parseVariableLines(body).slice(0, VARIABLE_LIMITS.batch - changes.length));
        return '';
    }).replace(/\s+$/, '');
    return { changes, cleaned };
}

/** 删了楼之后对一遍变量（同心迹的 settleHeart）：出处找不到了的值撤回，挪了位置的认回新楼层；没记出处的旧值照旧按
 *  「楼层超出眼下的楼数」撤回。只在 ST 真的发出删楼（或删一页滑动）之后、聊天已经读进来时调用。不用改时返回 null。 */
export function settleVariables(variables, messages) {
    const total = Array.isArray(messages) ? messages.length : 0;
    if (!total || !variables?.records?.length) return null;
    const seen = new Set(), sources = [];
    let legacy = false;
    for (const record of variables.records) for (const value of [...record.history, record]) {
        if (value.by === 'user') continue;
        if (!value.src) { if (value.from > total) legacy = true; continue; }
        const key = JSON.stringify([value.src.floor, value.src.swipe, value.src.hash, value.src.date || '']);
        if (seen.has(key)) continue;
        seen.add(key);
        const found = sourceState(messages, value.src);
        if (found.state === 'gone') sources.push({ was: value.src });
        else if (found.state !== 'unknown' && (found.floor !== value.src.floor || found.swipe !== value.src.swipe)) sources.push({ was: value.src, now: { ...value.src, floor: found.floor, swipe: found.swipe } });
    }
    return sources.length || legacy ? { sources, ...(legacy ? { fromFloor: total + 1 } : {}) } : null;
}
