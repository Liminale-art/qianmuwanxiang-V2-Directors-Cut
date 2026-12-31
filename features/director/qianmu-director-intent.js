// 导演意图（推演重构第 4 步，方案第六节）：编剧卡最上面「这个故事」一段，按聊天存在 store.directorIntent。
// 推演和长线都读三项文字。参考年轮只授权推演读取本聊天的往事，开关本身不写入提示词。
// 纯函数：不读写 ST、不调模型。
import { BEAT_INTERVALS } from './qianmu-director-beat.js?v=1.59.748';

export const INTENT_PACES = Object.freeze(['慢热', '适中', '紧凑']);
export const INTENT_FREQUENCIES = Object.freeze(['少', '适中', '多']);
// 节奏：每轮至多几件事各走一步、至多几件新标待浮现。
export const PACE_STEPS = Object.freeze({ 慢热: 2, 适中: 3, 紧凑: 4 });
export const PACE_RIPE = Object.freeze({ 慢热: 1, 适中: 2, 紧凑: 3 });
export const INTENT_TEXT_MAX = 600;
const TEXT_FIELDS = Object.freeze([['tone', '基调'], ['wish', '长线愿望'], ['avoid', '不要的走向']]);

const text = value => typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim().slice(0, INTENT_TEXT_MAX) : '';

export function normalizeIntent(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    tone: text(source.tone), wish: text(source.wish), avoid: text(source.avoid),
    pace: INTENT_PACES.includes(source.pace) ? source.pace : '适中',
    frequency: INTENT_FREQUENCIES.includes(source.frequency) ? source.frequency : '适中',
    spoilerGuard: source.spoilerGuard === true, growthReference: source.growthReference === true,
  };
}

// 改动只认已知的项；返回 { intent, changed, writing }，writing 表示写给推演的文字变了（长线要重整）。
export function updateIntent(raw, change = {}) {
  const before = normalizeIntent(raw), next = normalizeIntent({ ...before, ...change });
  const changed = JSON.stringify(before) !== JSON.stringify(next);
  const writing = TEXT_FIELDS.some(([key]) => before[key] !== next[key]);
  return { intent: next, changed, writing };
}

export const intentParams = raw => {
  const intent = normalizeIntent(raw);
  return { stepsPerRun: PACE_STEPS[intent.pace], ripePerRun: PACE_RIPE[intent.pace], interval: BEAT_INTERVALS[intent.frequency], spoilerGuard: intent.spoilerGuard };
};

// 推演请求里的一段，放在编剧方案之前；三项都空就不带。
export function intentPromptSegment(raw) {
  const intent = normalizeIntent(raw);
  const lines = TEXT_FIELDS.filter(([key]) => intent[key]).map(([key, label]) => `${label}：${intent[key]}`);
  if (!lines.length) return '';
  return `【这个故事】\n用户写下的导演意图。它比下面的编剧方案优先；正文、用户的修正与剧组之律仍在它之上，不替 {{user}} 做决定，也不把愿望写成已经发生的事。「不要的走向」在推演里一律避开。\n${lines.join('\n')}`;
}

// Only the director gets this optional reference. All existing material
// takes priority, including the full schema and output instructions.
export function directorPromptWithGrowth(segments, growth, system, fits) {
  const plain = segments.join('\n\n');
  if (!growth?.text || !growth.current() || growth.quotes.some(quote => plain.includes(quote) || system.includes(quote))) return { prompt: plain };
  const prompt = [segments[0] + '\n\n' + growth.text, ...segments.slice(1)].join('\n\n');
  return fits(prompt) ? { prompt, current: growth.current } : { prompt: plain };
}

// 编剧卡最上面「这个故事」一段。esc：转义函数。
export function renderIntentFields(raw, esc) {
  const intent = normalizeIntent(raw);
  const area = (key, label) => `<label class="sd-intent-field"><span>${label}</span><textarea class="text_pole sd-intent-text" data-intent="${key}" rows="2" maxlength="${INTENT_TEXT_MAX}" spellcheck="false">${esc(intent[key])}</textarea></label>`;
  const chips = (key, label, values) => `<div class="sd-intent-choice"><span>${label}</span><div class="sd-intent-chips" role="radiogroup" aria-label="${label}">${values.map(value => `<button type="button" class="sd-option-chip sd-intent-chip${intent[key] === value ? ' active' : ''}" role="radio" aria-checked="${intent[key] === value}" data-intent="${key}" data-value="${value}">${value}</button>`).join('')}</div></div>`;
  return `<div class="sd-intent">
    <div class="sd-field-head"><h3>这个故事</h3></div>
    ${TEXT_FIELDS.map(([key, label]) => area(key, label)).join('')}
    ${chips('pace', '节奏', INTENT_PACES)}
    ${chips('frequency', '浮现频率', INTENT_FREQUENCIES)}
    <label class="checkbox_label sd-intent-guard"><input type="checkbox" class="sd-intent-growth" ${intent.growthReference ? 'checked' : ''}> 推演时参考年轮</label>
    <label class="checkbox_label sd-intent-guard"><input type="checkbox" class="sd-intent-spoiler" ${intent.spoilerGuard ? 'checked' : ''}> 揭晓前不看</label>
  </div>`;
}
