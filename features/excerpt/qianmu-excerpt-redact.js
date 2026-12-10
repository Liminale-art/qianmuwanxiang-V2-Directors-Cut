// 书摘成图 · 打码：把正文、文本框、对话与批注里的角色名、用户名（各自开关）和自定义的词遮起来。
// 稿上记一份规则（doc.redact，跟稿、方案、模板、上次的版式走）；字本身不改，编辑页、测量、缩略图与导出画同一套节点，
// 改字时先把遮罩拿掉（clearRedaction），露出原文。找词、遮罩与样式在 features/redact/qianmu-redact-core.js（聊天正文也用）。
import {originsOf} from './qianmu-excerpt-bind.js';
import {normalizeRedactRule, sortTerms, compileRedaction, markRedaction, redactVars, redactArtKeys, redactArtData, loadRedactArt,
    activeWords, styleOf, ruleStyles, REDACT_LABELS} from '../redact/qianmu-redact-core.js';

export {onRedactArt, redactImageRatio, REDACT_LOOKS, redactVariants, REDACT_WORD_LIMIT, REDACT_CSS, redactRanges, clearRedaction, usesArt, REDACT_ART, redactArtUrl, isRedactVar,
    styleOf, withStyle, variantOf} from '../redact/qianmu-redact-core.js';

const IMAGE_ID = /^img_[\w-]{1,64}$/;
// 角色名、用户名与各个自定义词各自的效果（styles），同聊天里的打码。
export const normalizeRedact = raw => normalizeRedactRule(raw, {imageId: IMAGE_ID, styles: true});
// 打码用到的图（规则本身的与各项单设的）：保留、换号、单画图层时都认这一份。
export const redactImageIds = rule => [...new Set(ruleStyles(rule).filter(style => style.look === 'image' && style.image).map(style => style.image.id))];

// 要遮的词：开着角色名时是这张稿的角色名与插入的各段摘录的角色名，用户名同样；再加自定义的词。长的先认。各按自己的效果。
export function redactTerms(doc) {
    const rule = doc?.redact;
    if (!rule) return [];
    const entries = [], origins = [...originsOf(doc).values()];
    const add = (value, kind, word = '') => entries.push({term: value, label: REDACT_LABELS[kind], style: styleOf(rule, kind, word)});
    if (rule.char) { add(doc.fields?.char, 'char'); for (const origin of origins) add(origin.char, 'char'); }
    if (rule.user) { add(doc.fields?.user, 'user'); for (const origin of origins) add(origin.user, 'user'); }
    for (const word of activeWords(rule)) add(word, 'word', word);
    return sortTerms(entries);
}

// 编好的规则：按稿缓存，规则、名字或插入的摘录变了才重编（测量时每框要建好多次）。
const compiled = new WeakMap();
export function redactRule(doc) {
    if (!doc?.redact) return null;
    const terms = redactTerms(doc);
    const key = JSON.stringify([doc.redact, terms]);
    const cached = compiled.get(doc);
    if (cached?.key === key) return cached.rule;
    const rule = compileRedaction(doc.redact, terms);
    compiled.set(doc, {key, rule});
    return rule;
}

// 胶带、贴纸的素材读好了没有（导出、单独画图层前要读好；编辑页打开稿、换样式时先读）。
export const redactArtReady = doc => !doc?.redact || redactArtKeys(redactRule(doc)?.styles).every(key => !!redactArtData(key));
export async function prepareRedaction(doc, view = globalThis) {
    await Promise.all(redactArtKeys(redactRule(doc)?.styles).map(key => loadRedactArt(key, view)));
}

// 建好的元素节点上打码。slice：正文框这一页分到的区间（前后各看几个字，认跨页的名字）。
export function redactElement(document, doc, element, node, ctx, slice = null) {
    const rule = redactRule(doc);
    if (!rule || !node) return;
    // 素材还没读：先画没有图的遮罩，去读（读好后 onRedactArt 通知编辑页重画；导出前由 prepareRedaction 读好）。
    for (const key of redactArtKeys(rule.styles)) if (!redactArtData(key) && typeof document.defaultView?.fetch === 'function') void loadRedactArt(key, document.defaultView);
    for (const [name, value] of redactVars(rule.styles, {img: id => ctx?.imageSrc?.(id) || '', art: redactArtData})) node.style.setProperty(name, value);
    if (element.kind === 'text') { markRedaction(document, node, rule); return; }
    if (element.kind === 'dialog') { for (const part of node.querySelectorAll('.qm-who, .qm-line')) markRedaction(document, part, rule); return; }
    if (element.kind === 'annot') { for (const part of node.querySelectorAll('.qm-quote, .qm-note')) markRedaction(document, part, rule); return; }
    if (element.kind !== 'body' || !slice) return;
    const paragraphs = [...node.children].filter(child => child.tagName === 'P'), body = doc.body || '', reach = rule.longest - 1;
    paragraphs.forEach((p, index) => markRedaction(document, p, rule,
        index === 0 ? body.slice(Math.max(0, slice.start - reach), slice.start) : '',
        index === paragraphs.length - 1 ? body.slice(slice.end, slice.end + reach) : ''));
}
