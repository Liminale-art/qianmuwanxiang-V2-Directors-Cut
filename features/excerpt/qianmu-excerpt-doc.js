// 书摘成图 · 稿件模型：一份稿 = 模板样式 + 若干页（每页一组可编辑元素）+ 一段正文（在各页正文框里依次流动）。
// 纯数据与校验，不碰 DOM。正文是收藏原文的副本，在这里怎么改都不回写收藏。
import {PAGE_WIDTH, ELEMENT_KINDS, BUILTIN_TEMPLATES, parseExcerptTemplate, resolveFields, hasFieldToken,
    sanitizeCss, sanitizeClass, sanitizeDecor, normalizeHex} from './qianmu-excerpt-template.js';
import {normalizeShape, normalizeAngle, normalizePageShape, FRAME_SHAPES, FREE_SHAPES} from './qianmu-excerpt-shape.js';
import {normalizeGradient, DASH_STYLES, BLUR_LIMITS, WAVE_DENSITY} from './qianmu-excerpt-paint.js';
import {normalizeTextBind, normalizeAvatarBind, normalizeOrigins} from './qianmu-excerpt-bind.js';
import {normalizeEffects, presetEffects} from './qianmu-excerpt-effects.js';
import {normalizePalette, normalizeRefs, applyPalette, PAGE_REF_KEYS, normalizePaletteSets} from './qianmu-excerpt-palette.js';
import {normalizeSpans, remapSpans} from './qianmu-excerpt-spans.js';
import {normalizeRedact} from './qianmu-excerpt-redact.js';
import {normalizeSketch, normalizeBrushSettings, normalizeUserBrushes} from './qianmu-excerpt-ink.js';

export {PAGE_WIDTH};
export const MAX_PAGE_HEIGHT = 15000;       // iOS 画布面积上限约 1678 万像素，1080 宽时留一点余量
export const MAX_PAGES = 60;
export const MIN_PAGE_HEIGHT = 300;
export const RATIOS = Object.freeze([
    Object.freeze({key: 'tpl', label: '原始比例'}),
    Object.freeze({key: '1:1', label: '1:1'}),
    Object.freeze({key: '4:5', label: '4:5'}),
    Object.freeze({key: '3:4', label: '3:4'}),
    Object.freeze({key: '2:3', label: '2:3'}),
    Object.freeze({key: '9:16', label: '9:16'}),
    Object.freeze({key: 'long', label: '长图'}),
    Object.freeze({key: 'custom', label: '自定义'}),
]);
const RATIO_KEYS = new Set(RATIOS.map(ratio => ratio.key));
// ink（笔迹）只在画布上画出来，模板代码里没有这一种。
const KIND_SET = new Set([...ELEMENT_KINDS, 'ink']);
export const PAGE_BREAK = '\f';

export function newId(prefix = 'e') {
    const random = globalThis.crypto?.randomUUID?.().replaceAll('-', '').slice(0, 12) || Math.random().toString(36).slice(2, 14);
    return `${prefix}_${random}`;
}

const clamp = (value, min, max, fallback) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};
const round = value => Math.round(value * 100) / 100;
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
const shortString = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : '';

// 自定义比例「宽:高」，各取 1–99 的整数；不合规的返回空串。
export function normalizeCustomRatio(value) {
    const match = /^(\d{1,2}):(\d{1,2})$/.exec(String(value ?? ''));
    if (!match) return '';
    const w = Number(match[1]), h = Number(match[2]);
    return w >= 1 && h >= 1 ? `${w}:${h}` : '';
}
// 页高：原始比例 = 模板设计高；其余按宽 1080 换算（自定义比例限在页高上下限之间）。
// 长图（long）每页的高跟着内容走，排版时算出来记在页上（page.h）；这里给的是第一页上次算出的高（还没排过就是模板设计高）。
export function pageHeight(doc) {
    const ratio = doc?.ratio;
    if (ratio === 'long') return Math.round(clamp(doc?.pages?.[0]?.h, MIN_PAGE_HEIGHT, MAX_PAGE_HEIGHT, doc?.template?.height || 1440));
    if (!ratio || ratio === 'tpl' || !RATIO_KEYS.has(ratio)) return doc?.template?.height || 1440;
    const custom = ratio === 'custom' ? normalizeCustomRatio(doc.customRatio) : ratio;
    if (!custom) return doc?.template?.height || 1440;
    const [a, b] = custom.split(':').map(Number);
    return Math.round(clamp(PAGE_WIDTH * b / a, MIN_PAGE_HEIGHT, MAX_PAGE_HEIGHT, 1440));
}
// 纸面杂色：amount 0–100（0 为关），size 1–8（颗粒大小）。
export const GRAIN_SIZES = Object.freeze({min: 1, max: 8});
export function normalizeGrain(raw) {
    const value = isRecord(raw) ? raw : {};
    return {amount: Math.round(clamp(value.amount, 0, 100, 0)), size: Math.round(clamp(value.size, GRAIN_SIZES.min, GRAIN_SIZES.max, 3))};
}

// 正文副本：统一换行，空行并为段落分隔（段距由排版控制），保留分页符。
export function normalizeBody(text) {
    return String(text ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n(?:[ \t]*\n)+/g, '\n')
        .replace(/\n?\f\n?/g, PAGE_BREAK).replace(/^\n+|\n+$/g, '').slice(0, 200_000);
}

const FONT_KEYS = new Set(['serif', 'sans', 'kai', 'mono']);
const ALIGNS = new Set(['left', 'center', 'right', 'justify']);
const WEIGHTS = new Set([300, 400, 500, 600, 700, 900]);
// 图层混合模式（CSS mix-blend-mode 的取值）；没写时跟模板，写 normal 可以盖掉模板里的混合。
export const BLEND_MODES = Object.freeze(['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn',
    'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity']);
const BLEND_SET = new Set(BLEND_MODES);
// 用户在成图页上改的样式。没写的项沿用模板的类样式。图层的不透明度与混合也是样式（opacity、blend），「恢复模板样式」一并清掉。
export function normalizeProps(raw) {
    const props = {};
    if (!isRecord(raw)) return props;
    if (typeof raw.font === 'string' && (FONT_KEYS.has(raw.font) || /^[\w-]{1,120}$/.test(raw.font))) props.font = raw.font;
    const number = (key, min, max) => { if (raw[key] !== undefined && raw[key] !== null && Number.isFinite(Number(raw[key]))) props[key] = round(clamp(raw[key], min, max, min)); };
    number('size', 6, 400); number('lh', 0.6, 5); number('ls', -0.5, 3); number('indent', 0, 8); number('gap', 0, 6);
    number('opacity', 0, 1); number('strokeWidth', 0, 60); number('radius', 0, 540);
    // 旋转：绕元素中心，度（正值顺时针），规整到 (-180, 180]；0 不记。
    if (raw.rotate !== undefined && raw.rotate !== null && Number.isFinite(Number(raw.rotate))) { const turn = normalizeAngle(raw.rotate); if (turn) props.rotate = turn; }
    for (const key of ['color', 'stroke', 'nameColor']) { const hex = normalizeHex(raw[key]); if (hex) props[key] = hex; }
    if (raw.fill === 'none') props.fill = 'none'; else { const hex = normalizeHex(raw.fill); if (hex) props.fill = hex; }
    if (ALIGNS.has(raw.align)) props.align = raw.align;
    if (WEIGHTS.has(Number(raw.weight))) props.weight = Number(raw.weight);
    if (typeof raw.italic === 'boolean') props.italic = raw.italic;
    if (typeof raw.dash === 'boolean') props.dash = raw.dash;
    if (BLEND_SET.has(raw.blend)) props.blend = raw.blend;
    // 第三批：线型与间隙、渐变（填充 fillGrad、文字 colorGrad、描边 strokeGrad）、形状内模糊与羽化。没写时与旧稿一样。
    if (DASH_STYLES.includes(raw.dashStyle)) props.dashStyle = raw.dashStyle;
    number('dashGap', 0, 200); number('wave', WAVE_DENSITY.min, WAVE_DENSITY.max);
    for (const key of ['fillGrad', 'colorGrad', 'strokeGrad']) { const grad = normalizeGradient(raw[key]); if (grad) props[key] = grad; }
    number('blur', 0, BLUR_LIMITS.blur); number('feather', 0, BLUR_LIMITS.feather);
    // 第四批：颜色项引用的色板格子（refs）、效果（effects，从上到下依次作用）与它出自的效果方案（fxPreset，导出模板时带上那个方案）。
    const refs = normalizeRefs(raw.refs);
    if (refs) props.refs = refs;
    const effects = normalizeEffects(raw.effects);
    if (effects.length) props.effects = effects;
    if (effects.length && typeof raw.fxPreset === 'string' && /^[\w-]{1,48}$/.test(raw.fxPreset)) props.fxPreset = raw.fxPreset;
    return props;
}

// 图层锁：pos 锁住位置与大小，style 锁住样式。旧稿没有这一项时两样都不锁。
export function normalizeLock(raw) {
    return {pos: raw?.pos === true, style: raw?.style === true};
}

function normalizeImage(raw) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || !/^img_[\w-]{1,64}$/.test(raw.id)) return null;
    const w = clamp(raw.w, 1, 20000, 0), h = clamp(raw.h, 1, 20000, 0);
    if (!w || !h) return null;
    // 缩放可小于 1（图在框里缩小）；这时取景中心会落到 0–1 之外（缩到 0.1 倍时约 -4 到 5）。
    return {id: raw.id, w, h, cx: clamp(raw.cx, -5, 6, 0.5), cy: clamp(raw.cy, -5, 6, 0.5), zoom: round(clamp(raw.zoom, 0.1, 8, 1))};
}

// 书友对话的一句：who 是 user（你）或 friend（书友）；id 是伴读对话里那条消息的编号（用来在挑选时打勾）。
export function normalizeLines(raw) {
    return (Array.isArray(raw) ? raw : []).slice(0, 40).filter(isRecord).map(line => ({
        id: typeof line.id === 'string' ? line.id.slice(0, 64) : '', who: line.who === 'user' ? 'user' : 'friend',
        name: shortString(line.name, 40), text: shortString(line.text, 2000),
    })).filter(line => line.text.trim());
}

// 批注的一条：伴读里一条划线的原文（quote）与它的批注（note）；id 是那条笔记的编号（用来在挑选时打勾）。
export const ANNOT_LOOKS = Object.freeze(['margin', 'foot', 'sticky']);
export function normalizeAnnots(raw) {
    return (Array.isArray(raw) ? raw : []).filter(isRecord).map(item => ({
        id: typeof item.id === 'string' ? item.id.slice(0, 64) : '', quote: shortString(item.quote, 2000), note: shortString(item.note, 2000),
    })).filter(item => item.note.trim()).slice(0, 20);
}

export function normalizeElement(raw, pageH = 1440) {
    if (!isRecord(raw) || !KIND_SET.has(raw.kind)) return null;
    const element = {
        id: typeof raw.id === 'string' && /^[\w-]{1,48}$/.test(raw.id) ? raw.id : newId(),
        kind: raw.kind,
        x: round(clamp(raw.x, -PAGE_WIDTH, PAGE_WIDTH * 2, 0)),
        y: round(clamp(raw.y, -pageH, MAX_PAGE_HEIGHT * 2, 0)),
        w: round(clamp(raw.w, 0, PAGE_WIDTH * 3, 100)),
        h: round(clamp(raw.h, 0, MAX_PAGE_HEIGHT * 2, 100)),
        cls: sanitizeClass(raw.cls),
        base: sanitizeCss(shortString(raw.base, 4000), 4000).replace(/[{}]/g, ''),
        props: normalizeProps(raw.props),
        hidden: raw.hidden === true,
        lock: normalizeLock(raw.lock),
    };
    // tpl：这个元素在它所出自的模板里的记号（「恢复模板样式」按它找回模板里的样子）；自己加的元素没有。
    if (typeof raw.tpl === 'string' && /^[\w-]{1,48}$/.test(raw.tpl)) element.tpl = raw.tpl;
    if (element.kind === 'text') {
        element.text = shortString(raw.text, 5000);
        element.src = typeof raw.src === 'string' ? raw.src.slice(0, 2000) : null;
        if (typeof raw.field === 'string' && /^[a-z]{1,32}$/.test(raw.field)) element.field = raw.field;
        // 绑定到出处的字段（名字、书名、章节……）与插入进来的摘录的出处；都是可选的。
        const bind = normalizeTextBind(raw.bind), origins = normalizeOrigins(raw.origins);
        if (bind) element.bind = bind;
        if (origins.length) element.origins = origins;
        // 局部样式（按字的区间）。方案里跟着字段走的文本框没有 text，区间按 spanText（存方案时的那段字）记，套用时再挪到新的字上。
        const spanText = typeof raw.text !== 'string' && typeof raw.spanText === 'string' ? raw.spanText.slice(0, 5000) : null;
        const spans = normalizeSpans(raw.spans, (spanText ?? element.text).length);
        if (spans.length) { element.spans = spans; if (spanText !== null) element.spanText = spanText; }
    }
    if (element.kind === 'text' || element.kind === 'body' || element.kind === 'dialog' || element.kind === 'annot') element.vertical = raw.vertical === true;
    // 批注：旁批（批注缩在原文下、左边一道线）、脚注（原文带序号，批注列在下面）、便签（批注在一张小底色纸上）。
    if (element.kind === 'annot') { element.look = ANNOT_LOOKS.includes(raw.look) ? raw.look : 'margin'; element.notes = normalizeAnnots(raw.notes); }
    if (element.kind === 'dialog') { element.look = raw.look === 'bubble' ? 'bubble' : 'script'; element.lines = normalizeLines(raw.lines); }
    if (element.kind === 'body') element.flow = Math.round(clamp(raw.flow, 0, 999, 0));
    if (element.kind === 'line') element.dir = raw.dir === -1 ? -1 : 1;
    if (element.kind === 'image') {
        element.image = normalizeImage(raw.image);
        // 图框形状（不写是矩形）。旧稿里的「环绕」（wrap）已去掉，读回时丢弃，正文照常整框排。
        const shape = normalizeShape(raw.shape, FRAME_SHAPES);
        if (shape && shape.type !== 'rect') element.shape = shape;
        // 头像框：图从绑定的头像取（这条摘录的角色、用户人设或选定的角色），image 里留着取景。
        const bind = normalizeAvatarBind(raw.bind);
        if (bind) element.bind = bind;
        // 背景图层：页面属性里的「背景图」加的那一层（在最下面，与别的图片框一样能挪、缩放、锁、隐藏、混合）。
        if (raw.bg === true) element.bg = true;
    }
    if (element.kind === 'shape') element.shape = normalizeShape(raw.shape, FREE_SHAPES) || {type: 'star', sides: 5};
    if (element.kind === 'ink') element.sketch = normalizeSketch(raw.sketch);
    if (element.kind !== 'line') { element.w = Math.max(element.w, 4); element.h = Math.max(element.h, 4); }
    return element;
}

function normalizeLayout(raw, pageH) {
    if (!isRecord(raw)) return null;
    const elements = (Array.isArray(raw.elements) ? raw.elements : []).slice(0, 300).map(item => normalizeElement(item, pageH)).filter(Boolean);
    const ids = new Set();
    for (const element of elements) { if (ids.has(element.id)) element.id = newId(); ids.add(element.id); }
    return {decor: sanitizeDecor(shortString(raw.decor, 200_000)), elements};
}

function normalizeTemplateInfo(raw) {
    if (!isRecord(raw)) return null;
    return {name: shortString(raw.name, 40) || '未命名模板', css: sanitizeCss(shortString(raw.css, 120_000)), height: Math.round(clamp(raw.height, 300, 20000, 1440))};
}

// 背景图层：铺满整页的图片框（与旧版的背景图一样按「铺满」取景）。source：{image 图片编号, w, h 原图尺寸, opacity, bind}。
export function makeBackgroundLayer(source, height) {
    const image = typeof source?.image === 'string' && /^img_[\w-]{1,64}$/.test(source.image) && source.w >= 1 && source.h >= 1
        ? {id: source.image, w: source.w, h: source.h, cx: 0.5, cy: 0.5, zoom: 1} : null;
    const opacity = round(clamp(source?.opacity, 0, 1, 1));
    // 新加的背景图层锁着（点纸面不会把它拖走），图层页里一下就能解开。
    return normalizeElement({kind: 'image', bg: true, x: 0, y: 0, w: PAGE_WIDTH, h: height, image, bind: source?.bind, props: opacity < 1 ? {opacity} : {}, lock: {pos: true, style: true}}, height);
}
// 旧稿（1.59.640 及以前）的背景图是页面属性 bg：打开时改成每页（与续页底版）最下面的一层背景图层。只此一处读旧格式。
function adoptOldBackground(raw, layouts, height) {
    const bg = isRecord(raw) ? raw : null, bind = normalizeAvatarBind(bg?.bind);
    const image = typeof bg?.image === 'string' && /^img_[\w-]{1,64}$/.test(bg.image) ? bg.image : '';
    if (!image && !bind) return;
    const source = {image, w: clamp(bg.w, 0, 20000, 0), h: clamp(bg.h, 0, 20000, 0), opacity: bg.opacity, bind};
    for (const layout of layouts) if (layout && !layout.elements.some(element => element.bg)) layout.elements.unshift(makeBackgroundLayer(source, height));
}
// 第四批：色板、页面引用的格子、页面形状。都是可选的，旧稿没有就是没有。
function pageExtras(raw) {
    const extras = {}, palette = normalizePalette(raw.palette), refs = normalizeRefs(raw.refs, PAGE_REF_KEYS), pageShape = normalizePageShape(raw.pageShape);
    if (palette.length) extras.palette = palette;
    if (refs) extras.refs = refs;
    if (pageShape) extras.pageShape = pageShape;
    const redact = normalizeRedact(raw.redact);   // 打码规则（见 qianmu-excerpt-redact.js）
    if (redact) extras.redact = redact;
    return extras;
}

// 比例：认不出的（含已去掉的旧选项）回到原始比例；自定义比例坏了也回到原始比例。
function ratioOf(raw) {
    const customRatio = normalizeCustomRatio(raw.customRatio);
    const ratio = RATIO_KEYS.has(raw.ratio) && (raw.ratio !== 'custom' || customRatio) ? raw.ratio : 'tpl';
    return customRatio ? {ratio, customRatio} : {ratio};
}

// 版式的来历：modified 是套用模板（或方案）之后改过版式；schemeId 表示版式名来自那个方案，没有就是来自模板（templateId）。
function basisOf(raw) {
    const basis = {};
    if (raw.modified === true) basis.modified = true;
    if (typeof raw.schemeId === 'string' && /^[\w-]{1,48}$/.test(raw.schemeId)) basis.schemeId = raw.schemeId;
    return basis;
}

// 从存储读回的稿件一律重新校验：任何一项坏了只丢那一项，整份坏了返回 null（照新稿开）。
export function normalizeDoc(raw) {
    if (!isRecord(raw) || raw.v !== 1) return null;
    const template = normalizeTemplateInfo(raw.template);
    if (!template) return null;
    const doc = {v: 1, templateId: shortString(raw.templateId, 80), template, name: shortString(raw.name, 40), ...ratioOf(raw), ...basisOf(raw)};
    const height = pageHeight(doc);
    doc.paper = normalizeHex(raw.paper, '#ffffff');
    doc.ink = normalizeHex(raw.ink, '#222222');
    doc.grain = normalizeGrain(raw.grain);
    Object.assign(doc, pageExtras(raw));
    doc.pages = (Array.isArray(raw.pages) ? raw.pages : []).slice(0, MAX_PAGES).map(page => {
        const layout = normalizeLayout(page, height);
        if (!layout) return null;
        const entry = {id: typeof page.id === 'string' && /^[\w-]{1,48}$/.test(page.id) ? page.id : newId('p'), kind: page.kind === 'rest' ? 'rest' : 'first', auto: page.auto === true, ...layout};
        // 长图页上次排出来的高（只在长图时有）。
        if (doc.ratio === 'long' && page.h !== undefined && Number.isFinite(Number(page.h))) entry.h = Math.round(clamp(page.h, MIN_PAGE_HEIGHT, MAX_PAGE_HEIGHT, 1440));
        return entry;
    }).filter(Boolean);
    if (!doc.pages.length) return null;
    doc.restLayout = normalizeLayout(raw.restLayout, height) || {decor: '', elements: []};
    adoptOldBackground(raw.bg, [...doc.pages, doc.restLayout], height);
    applyPalette(doc);
    doc.body = normalizeBody(raw.body).replace(/\f{2,}/g, PAGE_BREAK);
    doc.fields = isRecord(raw.fields) ? Object.fromEntries(Object.entries(raw.fields).filter(([key, value]) => /^[a-z]{1,16}$/.test(key) && typeof value === 'string').map(([key, value]) => [key, value.slice(0, 200)])) : {};
    return doc;
}

// 占位都没值时剩下的只有这些连接符，这样的文本框不出现。
const EMPTY_FIELD_MARKS = /[\s·｜|/、，,第层《》“”]/g;

// 模板里的一页 → 稿里的一页：给元素编号、填占位字段、按页高缩放纵向位置。
// prefix：模板记号的前缀（第一页 f、续页 r），记号是元素在模板那一页里的序号。
function instantiateLayout(layout, fields, scaleY, lines = [], prefix = 'f', notes = []) {
    const elements = [];
    let flow = 0;
    for (const [index, source] of (layout?.elements || []).entries()) {
        const element = normalizeElement({...source, id: newId(), tpl: `${prefix}${index}`, y: source.y * scaleY, h: source.h * scaleY}, MAX_PAGE_HEIGHT);
        if (!element) continue;
        if (element.kind === 'text') {
            const src = typeof source.src === 'string' ? source.src : null;
            if (src !== null) {
                element.src = src;
                element.text = resolveFields(src, fields);
                // 占位全是空值（比如不在当前聊天、没有楼层号）时，这个文本框就不出现。
                if (hasFieldToken(src) && !element.text.replace(EMPTY_FIELD_MARKS, '')) continue;
            } else element.text = String(source.text ?? '');
        }
        if (element.kind === 'body') element.flow = flow++;
        if (element.kind === 'dialog') { element.lines = normalizeLines(lines); if (!element.lines.length) continue; }
        if (element.kind === 'annot') { element.notes = normalizeAnnots(notes); if (!element.notes.length) continue; }
        elements.push(element);
    }
    return {decor: layout?.decor || '', elements};
}

export function builtinTemplate(id) {
    const entry = BUILTIN_TEMPLATES.find(item => item.id === id);
    return entry ? parseExcerptTemplate(entry.source).template : null;
}

// 用模板起一份新稿。
export function createDoc({template, templateId, body, fields = {}, ratio = 'tpl', customRatio = '', grain = null, lines = [], notes = []}) {
    const doc = {v: 1, templateId, template: {name: template.name, css: template.css, height: template.height}, name: template.name,
        ...ratioOf({ratio, customRatio}), paper: template.paper, ink: template.ink, grain: normalizeGrain(grain),
        body: normalizeBody(body), fields: {...fields}};
    const scale = pageHeight(doc) / template.height;
    doc.pages = [{id: newId('p'), kind: 'first', auto: false, ...instantiateLayout(template.first, fields, scale, lines, 'f', notes)}];
    doc.restLayout = instantiateLayout(template.rest || template.first, fields, scale, lines, template.rest ? 'r' : 'f', notes);
    return doc;
}

// 新建画布：白纸上只有一个正文框（正文总要有地方排），不属于任何模板，版式名是空的（显示「未命名」）。
const BLANK_BODY = Object.freeze({kind: 'body', x: 120, y: 140, w: 840, h: 1160, cls: '', base: 'font-size:28px;line-height:1.9'});
export const BLANK_TEMPLATE = Object.freeze({name: '', height: 1440, paper: '#ffffff', ink: '#222222', css: '',
    first: Object.freeze({decor: '', elements: Object.freeze([BLANK_BODY])}), rest: null});
export function createBlankDoc({body, fields = {}, ratio = 'tpl', customRatio = '', lines = [], notes = []}) {
    const doc = createDoc({template: BLANK_TEMPLATE, templateId: '', body, fields, ratio, customRatio, lines, notes});
    doc.name = '';
    for (const layout of [...doc.pages, doc.restLayout]) for (const element of layout.elements) delete element.tpl;
    return doc;
}

// 方案 = 稿件去掉内容：保留名称、模板样式、比例、纸色与杂色、背景、首页与续页的元素（文本框记占位原样，没改过的跟着新收藏换名字）。
function schemeLayout(page) {
    // 笔迹是画上去的内容（又大），不进方案、模板与上次的版式。
    return {decor: page.decor, elements: page.elements.filter(element => element.kind !== 'ink').map(element => {
        const copy = structuredClone(element);
        if (copy.kind === 'text' && copy.src !== null) { if (copy.spans) copy.spanText = copy.text; delete copy.text; }
        if (copy.kind === 'dialog') copy.lines = [];   // 对话是内容，方案只记它的位置与样式
        if (copy.kind === 'annot') copy.notes = [];    // 批注同样
        return copy;
    })};
}
export function schemeFromDoc(doc) {
    const rest = doc.pages.find(page => page.kind === 'rest');
    return {v: 1, templateId: doc.templateId, template: structuredClone(doc.template), name: doc.name || '', ...ratioOf(doc), ...basisOf(doc), paper: doc.paper, ink: doc.ink,
        grain: normalizeGrain(doc.grain), ...structuredClone(pageExtras(doc)), first: schemeLayout(doc.pages[0]), rest: schemeLayout(rest || doc.restLayout)};
}

export function normalizeScheme(raw) {
    if (!isRecord(raw) || raw.v !== 1) return null;
    const template = normalizeTemplateInfo(raw.template);
    if (!template) return null;
    const scheme = {v: 1, templateId: shortString(raw.templateId, 80), template, name: shortString(raw.name, 40), ...ratioOf(raw), ...basisOf(raw)};
    const height = pageHeight(scheme);
    const keepSrc = layout => {
        // normalizeElement 会给缺 text 的文本框补空串；方案里要分清「跟字段走」与「写死的字」。
        const normalized = normalizeLayout(layout, height);
        if (!normalized) return null;
        normalized.elements.forEach((element, index) => {
            const source = layout.elements?.[index];
            if (element.kind === 'text' && typeof source?.src === 'string' && typeof source.text !== 'string') delete element.text;
        });
        return normalized;
    };
    scheme.first = keepSrc(raw.first);
    if (!scheme.first) return null;
    scheme.rest = keepSrc(raw.rest) || {decor: '', elements: []};
    scheme.paper = normalizeHex(raw.paper, '#ffffff');
    scheme.ink = normalizeHex(raw.ink, '#222222');
    scheme.grain = normalizeGrain(raw.grain);
    Object.assign(scheme, pageExtras(raw));
    adoptOldBackground(raw.bg, [scheme.first, scheme.rest], height);
    applyPalette(scheme);
    return scheme;
}

function layoutFromScheme(layout, fields, lines = [], notes = []) {
    const elements = [];
    for (const source of layout.elements) {
        const element = {...structuredClone(source), id: newId()};
        if (element.kind === 'text') {
            if (typeof element.text !== 'string') {
                element.text = resolveFields(element.src || '', fields);
                if (element.spans) { const spans = remapSpans(element.spans, element.spanText, element.text); if (spans.length) element.spans = spans; else delete element.spans; }
                delete element.spanText;
                // 自己绑定的字段没有值时留一个空框；模板占位全空时这个框不出现。
                if (!element.bind && hasFieldToken(element.src) && !element.text.replace(EMPTY_FIELD_MARKS, '')) continue;
            }
        }
        if (element.kind === 'dialog') { element.lines = normalizeLines(lines); if (!element.lines.length) continue; }
        if (element.kind === 'annot') { element.notes = normalizeAnnots(notes); if (!element.notes.length) continue; }
        elements.push(element);
    }
    return {decor: layout.decor, elements};
}

// 用方案（含「上次的设置」、存成版式的自建模板）起一份新稿；name 是方案在列表里的名字（不给就用方案里记的）。
// 版式的来历（改过没有、来自哪个方案）照方案里记的；套用方案、模板时由调用方改写。
export function createDocFromScheme(scheme, {body, fields = {}, lines = [], notes = [], name}) {
    const doc = {v: 1, templateId: scheme.templateId, template: structuredClone(scheme.template), name: shortString(name ?? scheme.name, 40),
        ...ratioOf(scheme), ...basisOf(scheme), paper: scheme.paper, ink: scheme.ink, grain: normalizeGrain(scheme.grain),
        ...structuredClone(pageExtras(scheme)), body: normalizeBody(body), fields: {...fields}};
    doc.pages = [{id: newId('p'), kind: 'first', auto: false, ...layoutFromScheme(scheme.first, fields, lines, notes)}];
    doc.restLayout = layoutFromScheme(scheme.rest, fields, lines, notes);
    return doc;
}

// 换比例：各页元素的纵向位置与高度按页高等比换算，字号不动。自定义比例要给出「宽:高」。
// 换成长图或从长图换回来时元素不动（长图的高跟着内容走，没有可比的页高）；换成长图时先记下原来的页高（背景图层按它认出是不是铺满整页）。
export function setRatio(doc, ratio, customRatio = doc.customRatio) {
    const custom = normalizeCustomRatio(customRatio);
    if (!RATIO_KEYS.has(ratio) || ratio === 'custom' && !custom) return false;
    if (doc.ratio === ratio && (ratio !== 'custom' || doc.customRatio === custom)) return false;
    const before = pageHeight(doc), wasLong = doc.ratio === 'long';
    doc.ratio = ratio;
    if (custom) doc.customRatio = custom;
    if (ratio === 'long') { for (const page of doc.pages || []) page.h = before; return true; }
    if (wasLong) {
        // 从长图换回来：每页按它的长图高缩到新的页高（长高了的正文框跟着缩回页里，正文照常分页）。
        const height = pageHeight(doc);
        const scale = (layout, from) => {
            const factor = height / Math.max(1, from || before);
            if (factor !== 1) for (const element of layout.elements) { element.y = round(element.y * factor); element.h = round(element.h * factor); }
        };
        for (const page of doc.pages || []) { scale(page, page.h); delete page.h; }
        if (doc.restLayout) scale(doc.restLayout, before);
        return true;
    }
    const factor = pageHeight(doc) / before;
    if (factor !== 1) {
        for (const layout of [...doc.pages, doc.restLayout]) {
            for (const element of layout.elements) { element.y = round(element.y * factor); element.h = round(element.h * factor); }
        }
    }
    return true;
}

// 续页：沿用稿里最后一张续页（用户在续页上的改动跟着走），没有就用模板的续页版式。
export function makeContinuationPage(doc) {
    const last = [...doc.pages].reverse().find(page => page.kind === 'rest');
    const source = last || doc.restLayout;
    const page = {id: newId('p'), kind: 'rest', auto: true, decor: source.decor, elements: source.elements.map(element => ({...structuredClone(element), id: newId()}))};
    return page;
}

export function cloneDoc(doc) { return structuredClone(doc); }

// ── 设置里的书摘成图资料（随账户）：上次的版式按入口分开（正文收藏 last／伴读 lastReader），方案与自建模板共用 ──
export const SCHEME_LIMIT = 50, TEMPLATE_LIMIT = 30, SWATCH_LIMIT = 32, MASK_LIMIT = 40, FX_PRESET_LIMIT = 30;
// 色盘格子：没存过时是 null（用默认色）；存过就是用户的那一组（可以是空的）。
export const DEFAULT_SWATCHES = Object.freeze(['#000000', '#ffffff', '#d8211e', '#b5322a', '#8b584a', '#527c69', '#5c79d3', '#7b65a7']);
function normalizeSwatches(raw) {
    return Array.isArray(raw) ? [...new Set(raw.map(value => normalizeHex(value)).filter(Boolean))].slice(0, SWATCH_LIMIT) : null;
}
// 导入的蒙版形状：图在本机成图存储里（与插图同一处），这里只记编号与尺寸。
function normalizeMasks(raw) {
    const seen = new Set();
    return (Array.isArray(raw) ? raw : []).map(item => normalizeShape({type: 'mask', mask: item}, ['mask'])?.mask).filter(item => item && !seen.has(item.id) && seen.add(item.id)).slice(0, MASK_LIMIT);
}
// 自建模板两种：source 是一段 HTML＋CSS（自己写或导入的 .html）；scheme 是从画布存下的版式（新建模板、覆盖、另存为副本），带 name。
// group：模板菜单里的分组名（没写的在「我的模板」组）。
export function normalizeTemplateRecord(item) {
    if (!isRecord(item)) return null;
    const group = shortString(item.group, 20).trim();
    const base = {id: typeof item.id === 'string' && /^[\w-]{1,48}$/.test(item.id) ? item.id : newId('t'), updatedAt: Number(item.updatedAt) || 0, ...(group ? {group} : {})};
    if (item.scheme !== undefined) {
        const scheme = normalizeScheme(item.scheme);
        if (!scheme) return null;
        delete scheme.modified; delete scheme.schemeId;
        return {...base, name: shortString(item.name, 40).trim() || scheme.name || '未命名模板', scheme};
    }
    if (typeof item.source !== 'string' || !parseExcerptTemplate(item.source).ok) return null;
    return {...base, source: item.source.slice(0, 200_000)};
}
// 效果方案：一组效果起个名字，套到任何图层上（{id, name, effects}，不带色板引用；很小，随账户设置走）。
export function normalizeFxPresets(raw) {
    const seen = new Set();
    return (Array.isArray(raw) ? raw : []).filter(isRecord).map(item => {
        const effects = presetEffects(item.effects);
        if (!effects.length) return null;
        const id = typeof item.id === 'string' && /^[\w-]{1,48}$/.test(item.id) && !seen.has(item.id) ? item.id : newId('fp');
        seen.add(id);
        return {id, name: shortString(item.name, 20).trim() || '效果方案', effects};
    }).filter(Boolean).slice(0, FX_PRESET_LIMIT);
}
export function normalizeStudioSettings(raw) {
    const value = isRecord(raw) ? raw : {};
    const last = normalizeScheme(value.last), lastReader = normalizeScheme(value.lastReader);
    const schemes = (Array.isArray(value.schemes) ? value.schemes : []).slice(0, SCHEME_LIMIT).map(item => {
        const scheme = isRecord(item) && normalizeScheme(item.scheme);
        return scheme && {id: typeof item.id === 'string' && /^[\w-]{1,48}$/.test(item.id) ? item.id : newId('s'), name: shortString(item.name, 40).trim() || '未命名方案', scheme};
    }).filter(Boolean);
    const templates = (Array.isArray(value.templates) ? value.templates : []).slice(0, TEMPLATE_LIMIT).map(normalizeTemplateRecord).filter(Boolean);
    return {last, lastReader, schemes, templates, swatches: normalizeSwatches(value.swatches), masks: normalizeMasks(value.masks), fxPresets: normalizeFxPresets(value.fxPresets), paletteSets: normalizePaletteSets(value.paletteSets),
        brush: normalizeBrushSettings(value.brush), brushes: normalizeUserBrushes(value.brushes)};
}
