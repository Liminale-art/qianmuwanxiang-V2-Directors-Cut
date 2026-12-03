// 书摘成图 · 打码：把正文、文本框、对话与批注里的角色名、用户名（各自开关）和自定义的词遮起来。
// 稿上记一份规则（doc.redact，跟稿、方案、模板、上次的版式走）；字本身不改，编辑页、测量、缩略图与导出画同一套节点，
// 改字时先把遮罩拿掉（clearRedaction），露出原文。
import {originsOf} from './qianmu-excerpt-bind.js';

const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
// 样式与各自的几种（第一种是默认）。文字：角色名→Char、用户名→User、自定义词→***；图片：本地／链接，铺满字的那一块。
export const REDACT_LOOKS = Object.freeze([
    ['blur', '模糊', []],
    ['frost', '毛玻璃', []],
    ['text', '文字', []],
    ['whiteout', '修正带', [['roller', '修正带'], ['fluid', '涂改液']]],
    ['ink', '墨迹', [['scribble', '钢笔涂抹'], ['blot', '墨滴']]],
    ['stamp', '印章', [['red', '朱红'], ['blue', '靛蓝']]],
    ['barcode', '条码', [['bars', '条码'], ['serial', '编号贴']]],
    ['placeholder', '占位', [['skeleton', '骨架条'], ['redacted', 'REDACTED'], ['expunged', 'DATA EXPUNGED'], ['recalled', '已撤回']]],
    ['tape', '胶带', [['plain', '素色'], ['grid', '格纹'], ['stripe', '斜纹']]],
    ['image', '图片', []],
]);
const LOOK_KEYS = REDACT_LOOKS.map(([key]) => key);
export const redactVariants = look => REDACT_LOOKS.find(([key]) => key === look)?.[2] || [];
export const REDACT_WORD_LIMIT = 20;
const WORD_MAX = 40;
const LABELS = {char: 'Char', user: 'User', word: '***'};
// 换成固定字的几种占位（不论遮的是谁都写这个）。
const FIXED_LABELS = {redacted: '[REDACTED]', expunged: '[DATA EXPUNGED]'};

// 没有规则、规则坏了：null（不打码）。char／user 没写时算开着（新打开打码时两样都遮）。
export function normalizeRedact(raw) {
    if (!isRecord(raw)) return null;
    const words = [], seen = new Set();
    for (const item of Array.isArray(raw.words) ? raw.words : []) {
        const word = typeof item === 'string' ? item.replace(/\s+/g, ' ').trim().slice(0, WORD_MAX) : '';
        if (!word || seen.has(word.toLowerCase()) || words.length >= REDACT_WORD_LIMIT) continue;
        seen.add(word.toLowerCase()); words.push(word);
    }
    const rule = {char: raw.char !== false, user: raw.user !== false, words, look: LOOK_KEYS.includes(raw.look) ? raw.look : 'blur'};
    // 几种里选的是哪一种：只记这个样式认得的（换样式时由调用方清掉）。
    if (redactVariants(rule.look).some(([key]) => key === raw.variant)) rule.variant = raw.variant;
    if (isRecord(raw.image) && typeof raw.image.id === 'string' && /^img_[\w-]{1,64}$/.test(raw.image.id)) rule.image = {id: raw.image.id};
    return rule;
}

// 要遮的词：开着角色名时是这张稿的角色名与插入的各段摘录的角色名，用户名同样；再加自定义的词。长的先认。
export function redactTerms(doc) {
    const rule = doc?.redact;
    if (!rule) return [];
    const terms = new Map();
    const add = (value, kind) => {
        const term = String(value ?? '').trim();
        if (term && !terms.has(term.toLowerCase())) terms.set(term.toLowerCase(), {term, label: LABELS[kind]});
    };
    const origins = [...originsOf(doc).values()];
    if (rule.char) { add(doc.fields?.char, 'char'); for (const origin of origins) add(origin.char, 'char'); }
    if (rule.user) { add(doc.fields?.user, 'user'); for (const origin of origins) add(origin.user, 'user'); }
    for (const word of rule.words || []) add(word, 'word');
    return [...terms.values()].sort((a, b) => b.term.length - a.term.length);
}

const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const WORDISH = /[A-Za-z0-9]/;
// 编好的规则：按稿缓存，规则、名字或插入的摘录变了才重编（测量时每框要建好多次）。
const compiled = new WeakMap();
export function redactRule(doc) {
    if (!doc?.redact) return null;
    const terms = redactTerms(doc);
    const key = JSON.stringify([doc.redact, terms]);
    const cached = compiled.get(doc);
    if (cached?.key === key) return cached.rule;
    const rule = terms.length ? {look: doc.redact.look, variant: doc.redact.variant || redactVariants(doc.redact.look)[0]?.[0] || '', image: doc.redact.image?.id || '', terms,
        pattern: new RegExp(terms.map(item => escapeRegex(item.term)).join('|'), 'giu'),
        labels: new Map(terms.map(item => [item.term.toLowerCase(), item.label])), longest: Math.max(...terms.map(item => item.term.length))} : null;
    compiled.set(doc, {key, rule});
    return rule;
}

// 一段字里要遮的区间 [{s, e, label}]。英文、数字开头或结尾的词要整词对上（「Al」不遮「Also」），大小写不论。
export function redactRanges(text, rule) {
    const out = [];
    if (!rule || !text) return out;
    const pattern = new RegExp(rule.pattern.source, rule.pattern.flags);
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
        const s = match.index, e = s + match[0].length;
        if (!match[0]) { pattern.lastIndex++; continue; }
        const head = WORDISH.test(match[0][0]) && WORDISH.test(text[s - 1] || ''), tail = WORDISH.test(match[0].at(-1)) && WORDISH.test(text[e] || '');
        if (head || tail) { pattern.lastIndex = s + 1; continue; }
        out.push({s, e, label: rule.labels.get(match[0].toLowerCase()) ?? LABELS.word});
    }
    return out;
}

// 一个容器里的字按顺序连起来找词，命中的那几截各包进一层 span（跨过局部样式的几段时分几截包）。
// before／after：容器前后紧挨着的字（正文在页与页之间断开时，一个名字可能前半在上一页）；只用来认词，不画。
function markContainer(document, container, rule, ctx, before = '', after = '') {
    const nodes = [];
    const walker = document.createTreeWalker(container, 4);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (!node.parentNode.closest?.('.qm-rd')) nodes.push(node);
    if (!nodes.length) return;
    const own = nodes.map(node => node.nodeValue).join('');
    const ranges = redactRanges(`${before}${own}${after}`, rule).map(range => ({s: range.s - before.length, e: range.e - before.length, label: range.label}))
        .filter(range => range.e > 0 && range.s < own.length);
    if (!ranges.length) return;
    let offset = 0;
    for (const node of nodes) {
        const value = node.nodeValue, start = offset, end = offset + value.length;
        offset = end;
        const cuts = ranges.filter(range => range.s < end && range.e > start);
        if (!cuts.length) continue;
        const fragment = document.createDocumentFragment();
        let at = 0;
        for (const range of cuts) {
            const s = Math.max(0, range.s - start), e = Math.min(value.length, range.e - start);
            if (s > at) fragment.append(value.slice(at, s));
            // 换成文字时：标签只写在词开头那一截上，词的其余几截（跨页、跨样式）只遮不写。
            fragment.append(maskSpan(document, value.slice(s, e), rule, ctx, range.s >= start ? range.label : ''));
            at = e;
        }
        if (at < value.length) fragment.append(value.slice(at));
        node.replaceWith(fragment);
    }
}
// 同一个词每次画出来一样（导出与编辑页一致），不同的词略有不同：印章歪的角度、编号贴上的号。
function seedOf(text) {
    let hash = 2166136261;
    for (const char of text) { hash ^= char.codePointAt(0); hash = Math.imul(hash, 16777619) >>> 0; }
    return hash;
}
// 换成别的字的几种：写的是什么（空串＝这一截只遮不写）。
// label 是空串时这一截是词的后半（跨页、跨样式），只遮不写。不换字的样式返回 null。
function labelOf(rule, text, label) {
    let shown = null;
    if (rule.look === 'text') shown = label;
    else if (rule.look === 'placeholder' && rule.variant !== 'skeleton') shown = FIXED_LABELS[rule.variant] || '已撤回';
    else if (rule.look === 'barcode' && rule.variant === 'serial') shown = `No.${(seedOf(text) % 100000).toString().padStart(5, '0')}`;
    return shown === null ? null : label === '' ? '' : shown;
}
function maskSpan(document, text, rule, ctx, label) {
    const span = document.createElement('span'), inner = document.createElement('span');
    span.className = `qm-rd is-${rule.look}${rule.variant ? ` is-${rule.variant}` : ''}`;
    inner.className = 'qm-rd-o'; inner.textContent = text;
    const shown = labelOf(rule, text, label);
    if (shown !== null) { span.classList.add('is-swap'); span.dataset.as = shown; }
    if (rule.look === 'stamp') {
        const seed = seedOf(text);
        span.dataset.mark = rule.variant === 'blue' ? '审讫' : '机密';
        span.style.setProperty('--qm-rd-turn', `${(seed % 17) - 12}deg`);
    }
    if (rule.look === 'image') {
        const src = rule.image ? ctx?.imageSrc?.(rule.image) || '' : '';
        if (src) span.style.setProperty('--qm-rd-img', `url("${src.replace(/["\\\n]/g, '')}")`);
        else span.classList.add('is-noimg');
    }
    span.append(inner);
    return span;
}

// 建好的元素节点上打码。slice：正文框这一页分到的区间（前后各看几个字，认跨页的名字）。
export function redactElement(document, doc, element, node, ctx, slice = null) {
    const rule = redactRule(doc);
    if (!rule || !node) return;
    // 墨迹、钢笔涂抹按字的颜色画；渐变字的字色是透明的，改用它记的纯色或页面文字色。
    if (element.props?.colorGrad) node.style.setProperty('--qm-rd-c', element.props.color || doc.ink);
    if (element.kind === 'text') { markContainer(document, node, rule, ctx); return; }
    if (element.kind === 'dialog') { for (const part of node.querySelectorAll('.qm-who, .qm-line')) markContainer(document, part, rule, ctx); return; }
    if (element.kind === 'annot') { for (const part of node.querySelectorAll('.qm-quote, .qm-note')) markContainer(document, part, rule, ctx); return; }
    if (element.kind !== 'body' || !slice) return;
    const paragraphs = [...node.children].filter(child => child.tagName === 'P'), body = doc.body || '', reach = rule.longest - 1;
    paragraphs.forEach((p, index) => markContainer(document, p, rule, ctx,
        index === 0 ? body.slice(Math.max(0, slice.start - reach), slice.start) : '',
        index === paragraphs.length - 1 ? body.slice(slice.end, slice.end + reach) : ''));
}

// 改字前：拿掉遮罩，框里只剩原来的字。
export function clearRedaction(node) {
    for (const span of [...node.querySelectorAll('.qm-rd')]) span.replaceWith(span.textContent);
    node.normalize();
}

// ── 样式 ───────────────────────────────────────────────────────────────────
// 纹理都是内嵌的小 SVG（导出的 SVG 图里读不到外部地址）。noise：哑光颗粒；holes：印得不全、磨损的缺口（做蒙版）。
const svgUrl = markup => `url("data:image/svg+xml,${encodeURIComponent(markup)}")`;
const SVG = (box, body, aspect = 'none') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" preserveAspectRatio="${aspect}">${body}</svg>`;
const NOISE = svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" stitchTiles="stitch"/>`
    + '<feColorMatrix values="0 0 0 0 .45 0 0 0 0 .45 0 0 0 0 .45 .9 0 0 0 -.42"/></filter><rect width="96" height="96" filter="url(#n)"/></svg>');
const HOLES = svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><filter id="h"><feTurbulence type="fractalNoise" baseFrequency=".55" numOctaves="2" seed="7" stitchTiles="stitch"/>`
    + '<feColorMatrix values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -4 0 0 0 3.1"/></filter><rect width="64" height="64" filter="url(#h)"/></svg>');
// 胶带、修正带两头的毛边（竖排时在上下两头）。
const LEFT = svgUrl(SVG('0 0 10 40', '<polygon points="10,0 4,0 7,4 2,8 6,12 1,16 5,20 2,24 7,28 3,32 6,36 4,40 10,40"/>'));
const RIGHT = svgUrl(SVG('0 0 10 40', '<polygon points="0,0 6,0 3,4 8,8 4,12 9,16 5,20 8,24 3,28 7,32 4,36 6,40 0,40"/>'));
const TOP = svgUrl(SVG('0 0 40 10', '<polygon points="0,10 0,4 4,7 8,2 12,6 16,1 20,5 24,2 28,7 32,3 36,6 40,4 40,10"/>'));
const BOTTOM = svgUrl(SVG('0 0 40 10', '<polygon points="0,0 0,6 4,3 8,8 12,4 16,9 20,5 24,8 28,3 32,7 36,4 40,6 40,0"/>'));
// 修正带的刮擦边：细碎、偶尔一道缺口。
const SCRAPE_L = svgUrl(SVG('0 0 6 40', '<polygon points="6,0 1.5,0 2.5,3 .5,6 2,9 1,13 3,15 .8,19 2,24 .3,27 2.6,31 1,35 2,40 6,40"/>'));
const SCRAPE_R = svgUrl(SVG('0 0 6 40', '<polygon points="0,0 4.5,0 3.5,4 5.6,7 4,11 5.2,14 3,17 5.5,21 4.2,26 5.8,29 3.4,33 5,37 4,40 0,40"/>'));
// 钢笔来回划掉：两道密的上下折线交叠，再压一道横着的抖线；笔画粗细不一，横向平铺（竖排时纵向）。
const SCRIBBLE_PATHS = '<path stroke-width="2.2" d="M-1 4 2.5 17 4 3 6.5 18 8 2.5 10.5 17.5 12 3.5 14.5 18 16 3 18.5 17 20 2.5 22.5 18 24 3 26.5 17.5 28 3 31 17"/>'
    + '<path stroke-width="1.6" d="M-1 15 1.5 3 3.5 16.5 5.5 2 7.5 17 9.5 3 11.5 16 13.5 2.5 15.5 17 17.5 3.5 19.5 16.5 21.5 2 23.5 17 25.5 3 27.5 16 29.5 2.5 31 15"/>'
    + '<path stroke-width="2.6" d="M-1 10C4 7 7 13 11 9.5S18 7 21 11 27 8 31 10"/>';
const SCRIBBLE = svgUrl(SVG('0 0 30 20', `<g fill="none" stroke="#000" stroke-linecap="round" stroke-linejoin="round">${SCRIBBLE_PATHS}</g>`));
const SCRIBBLE_V = svgUrl(SVG('0 0 20 30', `<g fill="none" stroke="#000" stroke-linecap="round" stroke-linejoin="round" transform="translate(20 0) rotate(90)">${SCRIBBLE_PATHS}</g>`));
// 一滴墨：椭圆加两点溅墨，边缘按纸纤维抖开（低频的形、高频的毛边）。
const BLOT = svgUrl(SVG('0 0 100 60', '<filter id="f" x="-20%" y="-30%" width="140%" height="160%"><feTurbulence type="fractalNoise" baseFrequency=".05 .09" numOctaves="2" seed="5" result="a"/>'
    + '<feDisplacementMap in="SourceGraphic" in2="a" scale="16" result="b"/><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="1" seed="2" result="c"/>'
    + '<feDisplacementMap in="b" in2="c" scale="5" result="d"/><feGaussianBlur in="d" stdDeviation=".5"/></filter>'
    + '<g filter="url(#f)"><ellipse cx="50" cy="31" rx="43" ry="21"/><circle cx="90" cy="14" r="4"/><circle cx="8" cy="49" r="2.6"/><circle cx="80" cy="52" r="1.8"/></g>'));
const SOLID = 'linear-gradient(#000,#000)';
const COVER = 'color:transparent;-webkit-text-fill-color:transparent;-webkit-text-stroke:0;text-shadow:none;-webkit-box-decoration-break:clone;box-decoration-break:clone';
const MASK = (images, sizes, positions, repeat = 'no-repeat') => ['image', 'size', 'position', 'repeat'].map((key, index) => {
    const value = [images, sizes, positions, repeat][index];
    return `-webkit-mask-${key}:${value};mask-${key}:${value}`;
}).join(';');
const EDGES_H = (l, r, w) => MASK(`${l},${r},${SOLID}`, `${w} 100%,${w} 100%,calc(100% - ${w} - ${w} + .02em) 100%`, 'left center,right center,center');
const EDGES_V = (t, b, w) => MASK(`${t},${b},${SOLID}`, `100% ${w},100% ${w},100% calc(100% - ${w} - ${w} + .02em)`, 'center top,center bottom,center');
const INK = 'var(--qm-rd-c,currentColor)';
// 打码的样式（进 BASE_CSS：编辑页、测量、导出同一份）。盖上去的几种铺满字的那一块（随字号、字体），上下略放出一点盖住字的边；
// 往左右放出去的用负的外边距抵掉，字的排法与不打码时一样。换字的几种（is-swap）原文藏起、写 data-as。
export const REDACT_CSS = `
.qm-rd{-webkit-box-decoration-break:clone;box-decoration-break:clone}
.qm-rd.is-swap>.qm-rd-o{display:none}
.qm-rd.is-swap::before{content:attr(data-as)}
.qm-rd.is-blur>.qm-rd-o{display:inline-block;filter:blur(.16em)}
.qm-rd.is-frost{position:relative}
.qm-rd.is-frost>.qm-rd-o{display:inline-block;filter:blur(.11em);opacity:.85}
.qm-rd.is-frost::after{content:"";position:absolute;inset:-.03em -.1em;border-radius:.22em;pointer-events:none;
background:${NOISE} 0 0/48px 48px,linear-gradient(180deg,rgba(255,255,255,.5),rgba(255,255,255,.2) 60%,rgba(255,255,255,.32));
box-shadow:inset 0 0 0 .02em rgba(255,255,255,.75),inset 0 .05em 0 rgba(255,255,255,.6),0 .02em .06em rgba(0,0,0,.1)}
.qm-rd.is-image{${COVER};padding-block:.06em;background:var(--qm-rd-img) center/cover no-repeat}
.qm-rd.is-image.is-noimg{background:currentColor}
.qm-rd.is-whiteout{${COVER};padding:.1em .14em;margin-inline:-.14em;box-shadow:0 .02em .05em rgba(0,0,0,.16);
background:${NOISE} 0 0/40px 40px,linear-gradient(180deg,rgba(255,255,255,.7),rgba(0,0,0,.035)),#f7f5ef}
.qm-rd.is-whiteout.is-roller{${EDGES_H(SCRAPE_L, SCRAPE_R, '.2em')}}
.qm-v .qm-rd.is-whiteout{padding:.14em .1em}
.qm-v .qm-rd.is-whiteout.is-roller{${EDGES_V(TOP, BOTTOM, '.2em')}}
.qm-rd.is-whiteout.is-fluid{border-radius:.5em .32em .55em .38em/.55em .42em .48em .6em;
background:radial-gradient(ellipse 60% 45% at 32% 28%,rgba(255,255,255,.95),rgba(255,255,255,0) 70%),${NOISE} 0 0/40px 40px,linear-gradient(180deg,#fbfaf6,#efece3);
box-shadow:inset 0 -.05em .07em rgba(0,0,0,.08),inset 0 .04em .03em rgba(255,255,255,.9),0 .03em .07em rgba(0,0,0,.2)}
.qm-rd.is-ink{-webkit-text-stroke:0;text-shadow:none;background:${INK}}
.qm-rd.is-ink>.qm-rd-o{color:transparent;-webkit-text-fill-color:transparent}
.qm-rd.is-ink.is-scribble{padding:.06em .08em;margin-inline:-.08em;${MASK(SCRIBBLE, 'auto 100%', '0 center', 'repeat-x')}}
.qm-v .qm-rd.is-ink.is-scribble{padding:.08em .06em;${MASK(SCRIBBLE_V, '100% auto', 'center 0', 'repeat-y')}}
.qm-rd.is-ink.is-blot{padding:.22em .16em;margin-inline:-.16em;background:radial-gradient(ellipse at 46% 44%,color-mix(in srgb,${INK} 80%,#000),${INK} 70%);${MASK(BLOT, '100% 100%', 'center')}}
.qm-v .qm-rd.is-ink.is-blot{padding:.16em .22em;margin-inline:0;margin-block:-.16em}
.qm-rd.is-stamp{position:relative}
.qm-rd.is-stamp>.qm-rd-o{display:inline-block;filter:blur(.12em);opacity:.7}
.qm-rd.is-stamp::after{content:attr(data-mark);position:absolute;left:50%;top:50%;display:flex;align-items:center;justify-content:center;
min-width:3.8em;width:calc(100% + .2em);height:2.1em;padding:0 .3em;box-sizing:border-box;transform:translate(-50%,-50%) rotate(var(--qm-rd-turn,-6deg));
border:.17em solid;border-radius:.26em;box-shadow:inset 0 0 0 .1em rgba(255,255,255,.35),inset 0 0 0 .19em;font:700 .55em/1 "Noto Serif SC","Songti SC",serif;letter-spacing:.3em;text-indent:.3em;white-space:nowrap;
color:rgba(190,40,34,.92);background:rgba(190,40,34,.34);mix-blend-mode:multiply;pointer-events:none;
${MASK(HOLES, '28px 28px', '0 0', 'repeat')}}
.qm-rd.is-stamp.is-blue::after{color:rgba(36,62,140,.9);background:rgba(36,62,140,.32)}
.qm-v .qm-rd.is-stamp::after{width:2.1em;min-width:0;height:calc(100% + .2em);min-height:3.8em;padding:.3em 0}
.qm-rd.is-barcode.is-bars{${COVER};padding:.06em .12em;margin-inline:-.12em;background-color:#fbfaf6;
background-image:linear-gradient(90deg,rgba(255,255,255,.35),rgba(255,255,255,0) 40%),repeating-linear-gradient(90deg,#141414 0 .07em,transparent .07em .17em),repeating-linear-gradient(90deg,transparent 0 .11em,#141414 .11em .14em,transparent .14em .37em),repeating-linear-gradient(90deg,#141414 0 .03em,transparent .03em .29em);
${MASK(HOLES, '22px 22px', '0 0', 'repeat')}}
.qm-v .qm-rd.is-barcode.is-bars{padding:.12em .06em;margin-inline:0;background-image:linear-gradient(180deg,rgba(255,255,255,.35),rgba(255,255,255,0) 40%),repeating-linear-gradient(0deg,#141414 0 .07em,transparent .07em .17em),repeating-linear-gradient(0deg,transparent 0 .11em,#141414 .11em .14em,transparent .14em .37em),repeating-linear-gradient(0deg,#141414 0 .03em,transparent .03em .29em)}
.qm-rd.is-barcode.is-serial{padding:.08em .3em;border:1px solid rgba(0,0,0,.4);border-radius:.12em;background:${NOISE} 0 0/40px 40px,#fdfdfa;color:#2b2b2b;-webkit-text-fill-color:#2b2b2b;
-webkit-text-stroke:0;text-shadow:none;box-shadow:0 .02em .05em rgba(0,0,0,.16)}
.qm-rd.is-barcode.is-serial::before{font:600 .58em/1 ui-monospace,SFMono-Regular,Consolas,monospace;letter-spacing:.06em;vertical-align:.12em}
.qm-rd.is-placeholder{-webkit-text-stroke:0;text-shadow:none}
.qm-rd.is-skeleton{${COVER};border-radius:.3em;background:linear-gradient(90deg,rgba(128,128,128,.16),rgba(128,128,128,.3) 45%,rgba(128,128,128,.16) 90%)}
.qm-rd.is-redacted,.qm-rd.is-expunged{padding:.1em .3em;border-radius:.12em;background:rgba(128,128,128,.12)}
.qm-rd.is-redacted::before,.qm-rd.is-expunged::before{font:600 .58em/1 ui-monospace,SFMono-Regular,Consolas,monospace;letter-spacing:.08em;opacity:.8;vertical-align:.12em}
.qm-rd.is-recalled{padding:.1em .45em;border-radius:.8em;background:rgba(128,128,128,.14);color:rgba(128,128,128,.95);-webkit-text-fill-color:rgba(128,128,128,.95)}
.qm-rd.is-recalled::before{font-size:.6em;vertical-align:.14em;letter-spacing:.05em}
.qm-rd.is-tape{${COVER};padding:.12em .2em;margin-inline:-.2em;opacity:.94;${EDGES_H(LEFT, RIGHT, '.34em')}}
.qm-v .qm-rd.is-tape{padding:.2em .12em;margin-inline:0;${EDGES_V(TOP, BOTTOM, '.34em')}}
.qm-rd.is-plain{background:linear-gradient(180deg,rgba(255,255,255,.22),rgba(0,0,0,.05)),#e7d6b3}
.qm-rd.is-grid{background:repeating-linear-gradient(0deg,rgba(255,255,255,.55) 0 .06em,transparent .06em .36em),repeating-linear-gradient(90deg,rgba(255,255,255,.55) 0 .06em,transparent .06em .36em),#efc9cc}
.qm-rd.is-stripe{background:repeating-linear-gradient(45deg,rgba(255,255,255,.5) 0 .16em,transparent .16em .34em),#c5dbe3}
`;
