// 变量记录的前端逻辑：开着时每一轮带上当前状态与「写下变化」的要求，回复落定后把那一段摘走、解析成变化。
// 数据规则在 variable-contract.mjs。由主模型写（它就在写这段正文，最清楚这一层换了什么）；不另调模型。
import { variableLive, carryVariables, VARIABLE_LIMITS, TEMP_FLOORS } from './variable-contract.mjs';

export const VARIABLE_TAG = '忆幕之变量';
/** 记着的项不多时整份带上；多了只带最近几层提到的对象（以及角色与用户自己）。 */
export const VARIABLE_ALL = 40, VARIABLE_MAX = 60;
const plain = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');

/** 这一轮要不要带变量记录：开关开着、聊天补全、普通的生成（不含后台静默）。 */
export function variableDue(settings, snapshot, type = '') {
    return settings?.variables === true && snapshot?.mainApi === 'openai' && String(snapshot?.name || '').trim() && ['', 'normal', 'swipe', 'regenerate'].includes(type || '');
}
/** 这一轮回复是第几层（滑动是重写最后一层）。 */
const floorOf = (snapshot, type) => snapshot.messages.length + (type === 'swipe' ? 0 : 1);

/** 此刻带入的那几项：清空的、过了期的暂时状态不带；多了只带最近提到的对象。 */
export function variableLines(document, settings, snapshot, type = '') {
    const floor = floorOf(snapshot, type), temp = settings?.variableTemp || TEMP_FLOORS;
    // 按这一层之前的样子带：重新生成某一层时，上一版这一层写下的变化不算数（它马上会被这一版顶替）。
    const live = (carryVariables(document?.variables, floor - 1)?.records || []).filter(record => variableLive(record, floor, temp));
    if (live.length <= VARIABLE_ALL) return live;
    const end = snapshot.messages.length - (type === 'swipe' ? 1 : 0);
    const spoken = plain(snapshot.messages.slice(Math.max(0, end - Math.max(1, settings?.recent || 3)), end).map(message => message.mes || '').join('\n'));
    const self = new Set([plain(snapshot.name), plain(snapshot.userName)].filter(Boolean));
    return live.filter(record => self.has(plain(record.entity)) || plain(record.entity).length >= 1 && spoken.includes(plain(record.entity)))
        .sort((a, b) => b.from - a.from).slice(0, VARIABLE_MAX);
}

export function variableRequest(document, settings, snapshot, type = '') {
    const lines = variableLines(document, settings, snapshot, type);
    const state = lines.length ? `<yimu_state>\n以下是故事进行到现在各人各物的当前状态，与角色设定不同处以此为准；写到时自然体现，不必复述。\n${lines.map(record => `${record.entity}｜${record.key}：${record.value}${record.temp ? '（一时的）' : ''}`).join('\n')}\n</yimu_state>\n` : '';
    return `${state}写完本轮正文后，若正文里明确写到外貌、衣着、随身物品、物品放在哪、数量消耗、伤势或去向等变化，在回复最末单独追加一段：\n<${VARIABLE_TAG}>\n对象｜项目 = 新值\n</${VARIABLE_TAG}>\n每行一项。只是一时的状态用 ~=（如淋湿、醉了）；数量增减用 += 或 -= 加数字；某项不再成立就写「对象｜项目 =」，等号后留空。只记正文明确写出的变化，不推测；已记着且没变的不重复写；没有变化就整段省略。`;
}

const BLOCK = new RegExp(`<${VARIABLE_TAG}>([\\s\\S]*?)(?:</${VARIABLE_TAG}>|$)`, 'g');
const LINE = /^\s*(?:[-*•·]\s*)?([^｜|=\n]+?)\s*[｜|]\s*([^=\n]+?)\s*(~=|\+=|-=|＝|=)\s*(.*?)\s*$/;
const NUMBER = /\d+(?:\.\d+)?/;
/** 从回复里摘出变量那一段。返回 { changes, cleaned }：changes 为空表示这次没写；cleaned 是去掉这一段后的正文。
 *  回复在这一段中途被截断（没有收尾标签）：半段不收，正文里照样去掉。 */
export function takeVariables(message) {
    const source = String(message || ''), changes = [];
    const cleaned = source.replace(BLOCK, (whole, body) => {
        if (!whole.includes(`</${VARIABLE_TAG}>`)) return '';
        for (const line of String(body || '').split('\n')) {
            const match = line.match(LINE);
            if (!match || changes.length >= VARIABLE_LIMITS.batch) continue;
            const entity = match[1].trim().slice(0, VARIABLE_LIMITS.entity), key = match[2].trim().slice(0, VARIABLE_LIMITS.key);
            let value = match[4].replace(/^["“「]|["”」]$/g, '').replace(/[（(](?:一时的|暂时)[)）]$/, '').trim();
            const op = match[3] === '~=' ? 'temp' : match[3] === '+=' ? 'add' : match[3] === '-=' ? 'sub' : 'set';
            if (op === 'add' || op === 'sub') { const number = value.match(NUMBER); if (!number) continue; value = number[0]; }
            if (!entity || !key || value.length > VARIABLE_LIMITS.value) continue;
            changes.push({ entity, key, op, value });
        }
        return '';
    }).replace(/\s+$/, '');
    return { changes, cleaned };
}
