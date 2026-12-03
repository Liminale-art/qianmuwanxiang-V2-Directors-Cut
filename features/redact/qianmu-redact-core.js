// 打码的公共部分：样式表、规则校验、找词、包遮罩、胶带与贴纸素材。书摘成图（features/excerpt/qianmu-excerpt-redact.js）
// 与聊天正文（features/chat/qianmu-chat-redact.js）共用；字本身不改，只把命中的几截包进 <span class="qm-rd">，拿掉就是原文。
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);

// 胶带与贴纸素材（assets/redact/NN.webp，高 128）。slice：两头按原样、中间拉伸到字宽（cap 是左右两头各多少素材像素，
// out 是上下、左右往字外放出多少 em）；tile：按字高整张平铺（爱心、三叶草、云朵）。
export const REDACT_ART = Object.freeze([
    ['t01', '01', '红', 'slice', 380, [34, 34]], ['t02', '02', '蓝刷痕', 'slice', 352, [40, 40]], ['t06', '06', '蓝格', 'slice', 403, [34, 30]],
    ['t09', '09', '黑', 'slice', 399, [30, 30]], ['t10', '10', '黑折角', 'slice', 379, [60, 28]], ['t12', '12', '粉白', 'slice', 303, [40, 40]],
    ['t13', '13', '米白', 'slice', 467, [34, 34]], ['t14', '14', '黑网格', 'slice', 401, [28, 40]], ['t15', '15', '胶片', 'slice', 339, [26, 30]],
    ['t16', '16', '粉刷痕', 'slice', 335, [36, 36]], ['t17', '17', '信纸', 'slice', 487, [28, 28]], ['t18', '18', '绿棋盘', 'slice', 385, [26, 26]],
    ['t19', '19', '绿格', 'slice', 355, [26, 30]], ['t20', '20', '格呢', 'slice', 379, [24, 24]],
    ['s03', '03', '爱心', 'tile', 141], ['s04', '04', '三叶草', 'tile', 129], ['s05', '05', '云朵', 'tile', 195],
    ['s07', '07', '黄气泡', 'slice', 173, [70, 56], [.3, .4]], ['s08', '08', '蓝格气泡', 'slice', 179, [70, 56], [.3, .4]], ['s11', '11', '白气泡', 'slice', 174, [70, 56], [.3, .4]],
].map(([key, file, label, mode, w, cap = null, out = [.12, .22]]) => Object.freeze({key, file, label, mode, w, h: 128, cap, out})));
const ART = new Map(REDACT_ART.map(item => [item.key, item]));
export const redactArt = key => ART.get(key) || null;
export const redactArtUrl = key => ART.has(key) ? new URL(`../../assets/redact/${ART.get(key).file}.webp`, import.meta.url).href : '';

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
    ['tape', '胶带', REDACT_ART.filter(item => item.key[0] === 't').map(item => [item.key, item.label])],
    ['sticker', '贴纸', REDACT_ART.filter(item => item.key[0] === 's').map(item => [item.key, item.label])],
    ['image', '图片', []],
]);
const LOOK_KEYS = REDACT_LOOKS.map(([key]) => key);
export const redactVariants = look => REDACT_LOOKS.find(([key]) => key === look)?.[2] || [];
// 用素材的两种样式：种类列成一格格的小图。
export const usesArt = look => look === 'tape' || look === 'sticker';
export const REDACT_WORD_LIMIT = 20;
const WORD_MAX = 40;
export const REDACT_LABELS = Object.freeze({char: 'Char', user: 'User', word: '***'});
// 换成固定字的几种占位（不论遮的是谁都写这个）。
const FIXED_LABELS = {redacted: '[REDACTED]', expunged: '[DATA EXPUNGED]'};

// 没有规则、规则坏了：null（不打码）。char／user 没写时算开着（新打开打码时两样都遮）。
// imageId：认哪种图片编号（书摘成图是本机成图图片，聊天是打码自己的图）；不给就不收图片。
export function normalizeRedactRule(raw, {imageId = null} = {}) {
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
    if (imageId && isRecord(raw.image) && typeof raw.image.id === 'string' && imageId.test(raw.image.id)) rule.image = {id: raw.image.id};
    return rule;
}

// 要遮的词去重（不分大小写）、长的先认。entries：[{term, label}]（label 是换成文字时写什么）。
export function sortTerms(entries) {
    const terms = new Map();
    for (const {term: raw, label} of entries) {
        const term = String(raw ?? '').trim();
        if (term && !terms.has(term.toLowerCase())) terms.set(term.toLowerCase(), {term, label});
    }
    return [...terms.values()].sort((a, b) => b.term.length - a.term.length);
}

const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const WORDISH = /[A-Za-z0-9]/;
// 编好的规则（没有要遮的词时是 null）。
export function compileRedaction(rule, terms) {
    if (!rule || !terms.length) return null;
    return {look: rule.look, variant: rule.variant || redactVariants(rule.look)[0]?.[0] || '', image: rule.image?.id || '', terms,
        pattern: new RegExp(terms.map(item => escapeRegex(item.term)).join('|'), 'giu'),
        labels: new Map(terms.map(item => [item.term.toLowerCase(), item.label])), longest: Math.max(...terms.map(item => item.term.length))};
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
        out.push({s, e, label: rule.labels.get(match[0].toLowerCase()) ?? REDACT_LABELS.word});
    }
    return out;
}

// 一个容器里的字按顺序连起来找词，命中的那几截各包进一层 span（跨过局部样式的几段时分几截包）。返回包了几截。
// before／after：容器前后紧挨着的字（正文在页与页之间断开时，一个名字可能前半在上一页）；只用来认词，不画。
// skip(textNode)：这段字不认（聊天里代码块、输入框之类）。
export function markRedaction(document, container, rule, before = '', after = '', skip = null) {
    const nodes = [];
    const walker = document.createTreeWalker(container, 4);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (!node.parentNode.closest?.('.qm-rd') && !skip?.(node)) nodes.push(node);
    if (!nodes.length) return 0;
    const own = nodes.map(node => node.nodeValue).join('');
    const ranges = redactRanges(`${before}${own}${after}`, rule).map(range => ({s: range.s - before.length, e: range.e - before.length, label: range.label}))
        .filter(range => range.e > 0 && range.s < own.length);
    if (!ranges.length) return 0;
    let offset = 0, count = 0;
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
            fragment.append(maskSpan(document, value.slice(s, e), rule, range.s >= start ? range.label : ''));
            at = e; count++;
        }
        if (at < value.length) fragment.append(value.slice(at));
        node.replaceWith(fragment);
    }
    return count;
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
function maskSpan(document, text, rule, label) {
    const span = document.createElement('span'), inner = document.createElement('span');
    span.className = `qm-rd is-${rule.look}${rule.variant ? ` is-${rule.variant}` : ''}`;
    inner.className = 'qm-rd-o'; inner.textContent = text;
    const shown = labelOf(rule, text, label);
    if (shown !== null) { span.classList.add('is-swap'); span.dataset.as = shown; }
    if (rule.look === 'stamp') {
        span.dataset.mark = rule.variant === 'blue' ? '审讫' : '机密';
        span.style.setProperty('--qm-rd-turn', `${(seedOf(text) % 17) - 12}deg`);
    }
    span.append(inner);
    return span;
}

// 遮罩要的图（图片、胶带、贴纸）挂在外层节点的 CSS 变量上，一个框只放一份，里面的遮罩都继承。
// images：{img, art, artV}（地址；导出要 data: 地址）。返回 [变量, 值] 的列表，没有图的样式是空列表。
export function redactVars(rule, images = {}) {
    const url = src => src ? `url("${String(src).replace(/["\\\n]/g, '')}")` : '';
    if (!rule) return [];
    if (rule.look === 'image') return images.img ? [['--qm-rd-img', url(images.img)]] : [];
    if (!usesArt(rule.look)) return [];
    return [['--qm-rd-art', url(images.art)], ['--qm-rd-art-v', url(images.artV || images.art)]].filter(([, value]) => value);
}
export const REDACT_VAR_NAMES = Object.freeze(['--qm-rd-img', '--qm-rd-art', '--qm-rd-art-v', '--qm-rd-c']);

// 改字前：拿掉遮罩，框里只剩原来的字。
export function clearRedaction(node) {
    for (const span of [...node.querySelectorAll('.qm-rd')]) span.replaceWith(span.textContent);
    node.normalize();
}

// ── 素材的 data: 地址（书摘导出画进 SVG 图里要内嵌；竖排用转了 90° 的一份）──
const artData = new Map(), artListeners = new Set();
// 有素材读好时通知（画面上先画了没有图的遮罩，读好后重画）。返回取消订阅。
export const onRedactArt = listener => { artListeners.add(listener); return () => artListeners.delete(listener); };
export const redactArtData = key => artData.get(key)?.value || null;
export function loadRedactArt(key, view = globalThis) {
    const art = ART.get(key);
    if (!art) return Promise.resolve(null);
    if (!artData.has(key)) {
        const job = (async () => {
            const response = await view.fetch(redactArtUrl(key));
            if (!response.ok) throw new Error(`素材 ${response.status}`);
            const blob = await response.blob();
            const flat = await new Promise((resolve, reject) => {
                const reader = new view.FileReader();
                reader.onload = () => resolve(String(reader.result));
                reader.onerror = () => reject(reader.error);
                reader.readAsDataURL(blob);
            });
            // 竖排：顺时针转 90°，左头到了上头。贴纸（平铺）竖排也正着放，不转。
            let turned = flat;
            if (art.mode === 'slice') {
                const bitmap = await view.createImageBitmap(blob);
                const canvas = view.document.createElement('canvas');
                canvas.width = bitmap.height; canvas.height = bitmap.width;
                const context = canvas.getContext('2d');
                context.translate(bitmap.height, 0); context.rotate(Math.PI / 2); context.drawImage(bitmap, 0, 0);
                bitmap.close?.();
                turned = canvas.toDataURL('image/png');
                canvas.width = canvas.height = 0;
            }
            const value = {art: flat, artV: turned};
            artData.set(key, {value});
            for (const listener of artListeners) { try { listener(key); } catch (error) { console.warn('[千幕] 打码素材读好后重画出错', error); } }
            return value;
        })();
        artData.set(key, {job});
        job.catch(error => { console.warn('[千幕] 打码素材没读到', key, error); artData.delete(key); });
    }
    const entry = artData.get(key);
    return entry.value ? Promise.resolve(entry.value) : entry.job.catch(() => null);
}

// ── 样式 ───────────────────────────────────────────────────────────────────
// 纹理都是内嵌的小 SVG（导出的 SVG 图里读不到外部地址）。noise：哑光颗粒；holes：印得不全、磨损的缺口（做蒙版）。
const svgUrl = markup => `url("data:image/svg+xml,${encodeURIComponent(markup)}")`;
const SVG = (box, body, aspect = 'none') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" preserveAspectRatio="${aspect}">${body}</svg>`;
const NOISE = svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" stitchTiles="stitch"/>`
    + '<feColorMatrix values="0 0 0 0 .45 0 0 0 0 .45 0 0 0 0 .45 .9 0 0 0 -.42"/></filter><rect width="96" height="96" filter="url(#n)"/></svg>');
const HOLES = svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><filter id="h"><feTurbulence type="fractalNoise" baseFrequency=".55" numOctaves="2" seed="7" stitchTiles="stitch"/>`
    + '<feColorMatrix values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -4 0 0 0 3.1"/></filter><rect width="64" height="64" filter="url(#h)"/></svg>');
// 修正带两头的毛边（竖排时在上下两头）。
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
// 素材：拉伸的两头按字高换算成 em（字的一截约 1.3em 高，再加上下放出去的），平铺的按字高整张排。都不占排版的位置
// （border-image-outset 与抵掉的外边距），竖排用转过的那份。
const em = value => `${Number(value.toFixed(3))}em`;
const ART_CSS = REDACT_ART.map(art => {
    const sel = `.qm-rd.is-${art.key}`;
    if (art.mode === 'tile') {
        return `${sel}{background:var(--qm-rd-art) center/auto 100% round no-repeat;padding:.16em .1em;margin-inline:-.1em}`
            + `.qm-v ${sel}{background-image:var(--qm-rd-art);background-size:100% auto;background-repeat:no-repeat round;padding:.1em .16em;margin-inline:0;margin-block:-.1em}`;
    }
    const high = 1.3 + art.out[0] * 2, [l, r] = art.cap.map(cap => em(cap / art.h * high));
    return `${sel}{border-image-source:var(--qm-rd-art);border-image-slice:0 ${art.cap[1]} 0 ${art.cap[0]} fill;border-image-width:0 ${r} 0 ${l};border-image-outset:${art.out[0]}em ${art.out[1]}em}`
        + `.qm-v ${sel}{border-image-source:var(--qm-rd-art-v);border-image-slice:${art.cap[0]} 0 ${art.cap[1]} 0 fill;border-image-width:${l} 0 ${r} 0;border-image-outset:${art.out[1]}em ${art.out[0]}em}`;
}).join('\n');
// 打码的样式（书摘成图进 BASE_CSS：编辑页、测量、导出同一份；聊天里挂在页面上）。盖上去的几种铺满字的那一块（随字号、字体），
// 上下略放出一点盖住字的边；往左右放出去的用负的外边距抵掉，字的排法与不打码时一样。换字的几种（is-swap）原文藏起、写 data-as。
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
.qm-rd.is-image{${COVER};padding-block:.06em;background:var(--qm-rd-img,linear-gradient(rgba(128,128,128,.55),rgba(128,128,128,.55))) center/cover no-repeat}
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
.qm-rd.is-tape,.qm-rd.is-sticker{${COVER};border:0 solid transparent;border-image-repeat:stretch}
${ART_CSS}
`;
