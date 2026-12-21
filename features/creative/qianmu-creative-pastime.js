// 幕间拾趣的条目（推演重构第 6 步，方案第七节；用户 12-21 定：拾趣仍随推演同一次请求出，不单独请求）：
// 内置条目各有开关，开着的进随机池；用户可自建「空白卡板」，写内容要求与格式，模型在同一次回复里、JSON 之后
// 用外层标记交回这张卡的 HTML，放进不给脚本、不同源的内嵌页显示。这里只放纯函数：设置的整理与修改、
// 请求里那一段说明、把回复里的卡拆出来。不读写 ST、不调模型、不碰界面。
// 内置条目的开关挂在提示词卡同名的那一条上；手机聊天一个开关管私聊与群聊。
export const PASTIME_BUILTIN = Object.freeze(['forum', 'phone_chat', 'moments', 'microblog', 'fourth_wall', 'vignette']);
export const PASTIME_CARD_TAG = 'qianmu-card';
export const PASTIME_CUSTOM_NAME = '空白卡板';
const MAX = { name: 24, text: 20000, custom: 24 };

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const line = (value, max) => (typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '').slice(0, max);
const block = value => (typeof value === 'string' ? value : '').slice(0, MAX.text);

/** 设置里的一份：{ off: 关掉的内置条目, custom: [{ id, name, requirement, format, on }] }。 */
export function normalizePastimeConfig(raw) {
  const source = isObject(raw) ? raw : {}, seen = new Set();
  const off = [...new Set((Array.isArray(source.off) ? source.off : []).filter(id => PASTIME_BUILTIN.includes(id)))];
  const custom = (Array.isArray(source.custom) ? source.custom : []).filter(isObject).map(item => ({
    // id 也拼进输入框的 class 与选择器，只留字母、数字、下划线与连字符（导入的文件可能带别的）
    id: line(item.id, 40).replace(/[^\w-]/gu, ''), name: line(item.name, MAX.name) || PASTIME_CUSTOM_NAME,
    requirement: block(item.requirement), format: block(item.format), on: item.on !== false,
  })).filter(item => item.id && !seen.has(item.id) && seen.add(item.id)).slice(0, MAX.custom);
  return { off, custom };
}

export const pastimeConfigChanged = raw => {
  const config = normalizePastimeConfig(raw);
  return config.off.length + config.custom.length;
};

// 新建一张空白卡板：名字不和已有的重；开着，写下内容要求之后才会被抽到。
export function addPastimeItem(raw, id) {
  const config = normalizePastimeConfig(raw), names = new Set(config.custom.map(item => item.name));
  let name = PASTIME_CUSTOM_NAME;
  for (let n = 2; names.has(name); n++) name = `${PASTIME_CUSTOM_NAME} ${n}`;
  if (config.custom.length >= MAX.custom) return config;
  return { ...config, custom: [...config.custom, { id, name, requirement: '', format: '', on: true }] };
}

// 改一个开关或一项：{ item: 内置 id, on } 或 { custom: id, on?, name?, requirement?, format?, remove? }。
export function updatePastimeConfig(raw, change = {}) {
  const config = normalizePastimeConfig(raw);
  if (PASTIME_BUILTIN.includes(change.item)) {
    const off = new Set(config.off);
    if (change.on) off.delete(change.item); else off.add(change.item);
    return { ...config, off: PASTIME_BUILTIN.filter(id => off.has(id)) };
  }
  if (!change.custom) return config;
  if (change.remove) return { ...config, custom: config.custom.filter(item => item.id !== change.custom) };
  return normalizePastimeConfig({ ...config, custom: config.custom.map(item => item.id !== change.custom ? item : {
    ...item,
    ...(typeof change.on === 'boolean' ? { on: change.on } : {}),
    ...(typeof change.name === 'string' ? { name: change.name } : {}),
    ...(typeof change.requirement === 'string' ? { requirement: change.requirement } : {}),
    ...(typeof change.format === 'string' ? { format: change.format } : {}),
  }) });
}

export const pastimeItemOn = (raw, id) => !normalizePastimeConfig(raw).off.includes(id);
// 内置的全关、也没有能抽的自建条目：这一次起不出拾趣，审片页也不留一张空卡。
export const pastimePoolEmpty = raw => {
  const config = normalizePastimeConfig(raw);
  return config.off.length === PASTIME_BUILTIN.length && !config.custom.some(pastimeCustomDrawable);
};
// 自定义条目没有准入条件，开着、写了内容要求就能抽到。
export const pastimeCustomDrawable = item => item?.on !== false && Boolean(String(item?.requirement || '').trim());

export const CUSTOM_CARD_RULE = '这是用户自定的一张幕间拾趣，按上面的要求与格式写。写出的东西只在这张卡里成立，不进主线记忆、连续性参照或正文，也不替读者揭开主线未解的谜底。这张卡不受「只写纯文本」的限制，用 HTML 交付：可以带 <style> 与内联样式，不写 <script>、事件属性或外部脚本；整张卡写在 JSON 对象之后、放在 <qianmu-card> 与 </qianmu-card> 之间，不放进 JSON。';

// 请求最末「整份用 JSON 交回」那一句后面补的例外（模型最后读到的就是这一句）。
export const pastimeFinalNote = options => options?.interludeType === 'custom'
  ? ` The one exception is this run's custom 幕间拾趣 card: write it after the JSON object, inside <${PASTIME_CARD_TAG}> and </${PASTIME_CARD_TAG}>.` : '';

/** 自定义条目在请求里的那一段（标题由栏目指引拼）。 */
export function customCardGuide(item) {
  const requirement = String(item?.requirement || '').trim(), format = String(item?.format || '').trim();
  return [requirement, format ? `格式：\n${format}` : '', CUSTOM_CARD_RULE].filter(Boolean).join('\n\n');
}

const FENCE = /^\s*```[\w-]*[ \t]*\n?([\s\S]*?)\n?[ \t]*```\s*$/u;
const TAG = /<\s*[a-z!][^>]*>/iu;
function cardBody(raw) {
  let text = String(raw || '').trim();
  const fenced = FENCE.exec(text);
  if (fenced) text = fenced[1].trim();
  if (!text) return null;
  return TAG.test(text) ? { html: text } : { text };
}

// 从第一个像 JSON 对象开头的「{"」起，按字符串感知的括号配对找到它的结尾；CSS 规则的「{ color」不算。
function jsonSpan(text) {
  const open = /\{\s*"/u.exec(text);
  if (!open) return null;
  let depth = 0, string = false, escaped = false;
  for (let i = open.index; i < text.length; i++) {
    const ch = text[i];
    if (string) { if (escaped) escaped = false; else if (ch === '\\') escaped = true; else if (ch === '"') string = false; continue; }
    if (ch === '"') string = true;
    else if (ch === '{' || ch === '[') depth++;
    else if ((ch === '}' || ch === ']') && --depth === 0) return { start: open.index, end: i + 1 };
  }
  return { start: open.index, end: text.length };
}

/**
 * 拆开这一次的回复。custom：这一次抽到自定义条目；json：还有要用 JSON 交回的栏目（推演那一次总有）。
 * 自定义卡认外层的 <qianmu-card>；没有标记时，没别的栏目就整段当卡，有别的栏目就取 JSON 对象之外的部分；
 * 有标签按 HTML，没有就按纯文本。不截断、不丢内容：只有开头标记没有结尾时，开头之后的都算卡。
 * 返回 { json: 交给 JSON 解析的文字, card: { html } | { text } | null }。
 */
export function splitPastimeReply(raw, { custom = false, json = true } = {}) {
  const text = String(raw ?? '');
  if (!custom) return { json: text, card: null };
  const open = new RegExp(`<${PASTIME_CARD_TAG}\\b[^>]*>`, 'iu').exec(text);
  if (open) {
    const start = open.index + open[0].length, close = text.toLowerCase().lastIndexOf(`</${PASTIME_CARD_TAG}`);
    const closed = close >= start, after = closed ? text.indexOf('>', close) : -1;
    const rest = text.slice(0, open.index) + (closed && after >= 0 ? text.slice(after + 1) : '');
    return { json: json ? rest : '', card: cardBody(text.slice(start, closed ? close : text.length)) };
  }
  if (!json) return { json: '', card: cardBody(text) };
  const span = jsonSpan(text);
  if (!span) return { json: '', card: cardBody(text) };
  // JSON 放在代码块里时，取走它之后留下的空代码块不算卡。
  const outside = (text.slice(0, span.start) + text.slice(span.end)).replace(/```[\w-]*\s*```/gu, '');
  return { json: text.slice(span.start, span.end), card: cardBody(outside) };
}

// 模型没按要求、把卡写进了 JSON 的 interlude 里：字符串或其中的 html／content／text 照样认作这张卡。
export function pastimeCardFromJson(value) {
  if (typeof value === 'string') return cardBody(value);
  if (!isObject(value)) return null;
  const body = [value.html, value.content, value.text].find(part => typeof part === 'string' && part.trim());
  return body ? cardBody(body) : null;
}

/** 存下的自定义卡：{ type: 'custom', item, name, html | text }。 */
export function pastimeCustomCard(item, body) {
  if (!body) return null;
  return { type: 'custom', item: line(item?.id, 40), name: line(item?.name, MAX.name) || PASTIME_CUSTOM_NAME,
    ...(body.html ? { html: body.html } : { text: body.text }) };
}

/** 卡里的 HTML 文档：放进不给脚本、不同源的内嵌页（sandbox 留空）。 */
export function pastimeFrameDocument(html) {
  const source = String(html || '');
  const base = '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body{margin:0}body{padding:12px;overflow-wrap:anywhere}</style>';
  const head = /<head(?:\s[^>]*)?>/iu, root = /<html(?:\s[^>]*)?>/iu;
  if (head.test(source)) return source.replace(head, match => match + base);
  if (root.test(source)) return source.replace(root, match => `${match}<head>${base}</head>`);
  return `<!doctype html><html><head>${base}</head><body>${source}</body></html>`;
}
