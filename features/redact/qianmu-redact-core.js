// 打码的公共部分：样式表、规则校验、找词、包遮罩、胶带与贴纸素材。书摘成图（features/excerpt/qianmu-excerpt-redact.js）
// 与聊天正文（features/chat/qianmu-chat-redact.js）共用；字本身不改，只把命中的几截包进 <span class="qm-rd">，拿掉就是原文。
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);

// 胶带、贴纸与笔触素材（assets/redact/NN.webp，高 128）。tape：按字高等比缩放，中间铺字宽、两头（cap：左右各多少素材像素）露在字外一点；
// pic：贴纸，整张等比缩到字高，换掉名字（不铺、不拉伸）；stroke：笔触，整张盖住这个词（随词长短铺满那一块）。
const group = (mode, rows) => rows.map(([key, file, label, w, cap = null]) => Object.freeze({key, file, label, mode, w, h: 128, cap}));
export const REDACT_ART = Object.freeze([
    ...group('tape', [
        ['t01', '01', '红', 380, [34, 34]], ['t02', '02', '蓝刷痕', 352, [40, 40]], ['t06', '06', '蓝格', 403, [34, 30]],
        ['t09', '09', '黑', 399, [30, 30]], ['t10', '10', '黑折角', 379, [60, 28]], ['t12', '12', '粉白', 303, [40, 40]],
        ['t13', '13', '米白', 467, [34, 34]], ['t14', '14', '黑网格', 401, [28, 40]], ['t15', '15', '胶片', 339, [26, 30]],
        ['t16', '16', '粉刷痕', 335, [36, 36]], ['t17', '17', '信纸', 487, [28, 28]], ['t18', '18', '绿棋盘', 385, [26, 26]],
        ['t19', '19', '绿格', 355, [26, 30]], ['t20', '20', '格呢', 379, [24, 24]]]),
    ...group('pic', [
        ['s03', '03', '爱心', 141], ['s04', '04', '三叶草', 129], ['s05', '05', '云朵', 195],
        ['s07', '07', '黄气泡', 173], ['s08', '08', '蓝格气泡', 179], ['s11', '11', '白气泡', 174],
        ['s21', '21', '蝴蝶结', 233], ['s22', '22', '火漆', 122], ['s23', '23', '睡猫', 153], ['s24', '24', '探头猫', 208],
        ['s25', '25', '黄眼猫', 179], ['s26', '26', '猫头', 144], ['s27', '27', '趴猫', 162], ['s28', '28', '坐猫', 115],
        ['s29', '29', '尖耳猫', 112], ['s30', '30', '网点星', 132], ['s31', '31', '网点心', 147], ['s32', '32', '墨团', 168]]),
    ...group('stroke', [
        ['b33', '33', '乱线', 184], ['b34', '34', '涂团', 144], ['b35', '35', '刷痕', 209], ['b36', '36', '横扫', 334],
        ['b37', '37', '粗横', 213], ['b38', '38', '蓝刷', 482], ['b39', '39', '墨晕', 206], ['b40', '40', '炭晕', 182],
        ['b41', '41', '青晕', 190], ['b42', '42', '铅笔', 384]]),
]);
const ART = new Map(REDACT_ART.map(item => [item.key, item]));
export const redactArt = key => ART.get(key) || null;
export const redactArtUrl = key => ART.has(key) ? new URL(`../../assets/redact/${ART.get(key).file}.webp`, import.meta.url).href : '';

// 样式与各自的几种（第一种是默认）。文字：角色名→Char、用户名→User、自定义词→***；图片：本地／链接，铺满字的那一块。
export const REDACT_LOOKS = Object.freeze([
    ['blur', '模糊', []],
    ['frost', '毛玻璃', []],
    ['text', '文字', []],
    ['whiteout', '修正带', [['roller', '修正带'], ['fluid', '涂改液']]],
    ['stamp', '印章', [['red', '朱红'], ['blue', '靛蓝']]],
    ['barcode', '条码', []],
    ['placeholder', '占位', [['skeleton', '骨架条'], ['redacted', 'REDACTED'], ['expunged', 'DATA EXPUNGED'], ['recalled', '已撤回']]],
    ['tape', '胶带', REDACT_ART.filter(item => item.mode === 'tape').map(item => [item.key, item.label])],
    ['sticker', '贴纸', REDACT_ART.filter(item => item.mode === 'pic').map(item => [item.key, item.label])],
    ['stroke', '笔触', REDACT_ART.filter(item => item.mode === 'stroke').map(item => [item.key, item.label])],
    ['image', '图片', []],
]);
const LOOK_KEYS = REDACT_LOOKS.map(([key]) => key);
export const redactVariants = look => REDACT_LOOKS.find(([key]) => key === look)?.[2] || [];
// 用素材的几种样式：种类列成一格格的小图。
export const usesArt = look => look === 'tape' || look === 'sticker' || look === 'stroke';
// 竖排要转 90° 的素材（贴纸正着放）。
const turns = art => art.mode === 'tape' || art.mode === 'stroke';
export const REDACT_WORD_LIMIT = 20;
const WORD_MAX = 40;
export const REDACT_LABELS = Object.freeze({char: 'Char', user: 'User', word: '***'});
// 换成固定字的几种占位（不论遮的是谁都写这个）。
const FIXED_LABELS = {redacted: '[REDACTED]', expunged: '[DATA EXPUNGED]'};

// 一种效果：{look, variant?, image?}。variant 只记这个样式认得的（换样式时由调用方清掉）；image 只收 imageId 认得的编号。
function normalizeStyle(raw, imageId) {
    if (!isRecord(raw)) return null;
    const style = {look: LOOK_KEYS.includes(raw.look) ? raw.look : 'blur'};
    if (redactVariants(style.look).some(([key]) => key === raw.variant)) style.variant = raw.variant;
    if (imageId && isRecord(raw.image) && typeof raw.image.id === 'string' && imageId.test(raw.image.id)) style.image = {id: raw.image.id};
    return style;
}
const pickStyle = value => ({look: value.look, ...(value.variant ? {variant: value.variant} : {}), ...(value.image ? {image: {id: value.image.id}} : {})});
// 没有规则、规则坏了：null（不打码）。char／user 没写时算开着（新打开打码时两样都遮）。
// imageId：认哪种图片编号（书摘成图是本机成图图片，聊天是打码自己的图）；不给就不收图片。
// styles：角色名、用户名与各个自定义词各自的效果（{char, user, words: {词: 效果}}，没设的用规则本身的 look）；只有 styles: true 时收。
export function normalizeRedactRule(raw, {imageId = null, styles = false} = {}) {
    if (!isRecord(raw)) return null;
    const words = [], seen = new Set();
    for (const item of Array.isArray(raw.words) ? raw.words : []) {
        const word = typeof item === 'string' ? item.replace(/\s+/g, ' ').trim().slice(0, WORD_MAX) : '';
        if (!word || seen.has(word.toLowerCase()) || words.length >= REDACT_WORD_LIMIT) continue;
        seen.add(word.toLowerCase()); words.push(word);
    }
    const rule = {char: raw.char !== false, user: raw.user !== false, words, ...normalizeStyle(raw, imageId)};
    // off：列着但这会儿不遮的词（各自的勾选框）。
    const off = Array.isArray(raw.off) ? words.filter(word => raw.off.includes(word)) : [];
    if (off.length) rule.off = off;
    if (styles && isRecord(raw.styles)) {
        const own = {}, wordStyles = {};
        for (const kind of ['char', 'user']) { const style = normalizeStyle(raw.styles[kind], imageId); if (style) own[kind] = style; }
        const source = isRecord(raw.styles.words) ? raw.styles.words : {};
        for (const word of words) { const style = Object.hasOwn(source, word) ? normalizeStyle(source[word], imageId) : null; if (style) wordStyles[word] = style; }
        if (Object.keys(wordStyles).length) own.words = wordStyles;
        if (Object.keys(own).length) rule.styles = own;
    }
    return rule;
}
// 某一项的效果：kind 是 char／user／word（word 时给词）。没单设的用规则本身的。
export function styleOf(rule, kind, word = '') {
    if (!rule) return null;
    const own = kind === 'word' ? rule.styles?.words?.[word] : rule.styles?.[kind];
    return pickStyle(own || rule);
}
// 改某一项的效果：返回新的规则（未校验，交给 normalizeRedactRule）。
export function withStyle(rule, kind, word, style) {
    const styles = structuredClone(rule.styles || {});
    if (kind === 'word') styles.words = {...styles.words, [word]: style}; else styles[kind] = style;
    return {...rule, styles};
}
// 这会儿要遮的自定义词（去掉勾掉的）。
export const activeWords = rule => (rule?.words || []).filter(word => !rule.off?.includes(word));
// 改一个词：效果与勾选跟着走；新词已在列表里时不改。返回新的规则（未校验）。
export function renameWord(rule, from, to) {
    const word = String(to ?? '').replace(/\s+/g, ' ').trim().slice(0, WORD_MAX);
    if (!word || word === from || rule.words.some(item => item.toLowerCase() === word.toLowerCase() && item !== from)) return rule;
    const next = {...rule, words: rule.words.map(item => item === from ? word : item)};
    if (rule.off) next.off = rule.off.map(item => item === from ? word : item);
    if (rule.styles?.words && Object.hasOwn(rule.styles.words, from)) {
        const words = {...rule.styles.words, [word]: rule.styles.words[from]};
        delete words[from];
        next.styles = {...rule.styles, words};
    }
    return next;
}
// 规则里用到的全部效果（规则本身的、单设的）。
export const ruleStyles = rule => rule ? [pickStyle(rule), ...['char', 'user'].map(kind => rule.styles?.[kind]).filter(Boolean), ...Object.values(rule.styles?.words || {})] : [];
// 效果选的是哪一种（没选就是第一种）。
export const variantOf = style => style?.variant || redactVariants(style?.look)[0]?.[0] || '';

// 要遮的词去重（不分大小写）、长的先认。entries：[{term, label, style?}]（label 是换成文字时写什么；style 是这个词的效果，不给用规则的）。
export function sortTerms(entries) {
    const terms = new Map();
    for (const {term: raw, label, style} of entries) {
        const term = String(raw ?? '').trim();
        if (term && !terms.has(term.toLowerCase())) terms.set(term.toLowerCase(), style ? {term, label, style} : {term, label});
    }
    return [...terms.values()].sort((a, b) => b.term.length - a.term.length);
}

const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const WORDISH = /[A-Za-z0-9]/;
// 编好的规则（没有要遮的词时是 null）。styles：用到的各种效果（去重），挂图、读素材用。
export function compileRedaction(rule, terms) {
    if (!rule || !terms.length) return null;
    const base = pickStyle(rule), info = new Map(), styles = new Map();
    for (const item of terms) {
        const style = item.style ? pickStyle(item.style) : base;
        info.set(item.term.toLowerCase(), {label: item.label, style});
        styles.set(JSON.stringify(style), style);
    }
    return {terms, info, styles: [...styles.values()],
        pattern: new RegExp(terms.map(item => escapeRegex(item.term)).join('|'), 'giu'), longest: Math.max(...terms.map(item => item.term.length))};
}

// 一段字里要遮的区间 [{s, e, label, style}]。英文、数字开头或结尾的词要整词对上（「Al」不遮「Also」），大小写不论。
export function redactRanges(text, rule) {
    const out = [];
    if (!rule || !text) return out;
    const pattern = new RegExp(rule.pattern.source, rule.pattern.flags);
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
        const s = match.index, e = s + match[0].length;
        if (!match[0]) { pattern.lastIndex++; continue; }
        const head = WORDISH.test(match[0][0]) && WORDISH.test(text[s - 1] || ''), tail = WORDISH.test(match[0].at(-1)) && WORDISH.test(text[e] || '');
        if (head || tail) { pattern.lastIndex = s + 1; continue; }
        const key = match[0].toLowerCase(), hit = rule.info.get(key);
        out.push({s, e, label: hit?.label ?? REDACT_LABELS.word, style: hit?.style || rule.styles[0], key});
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
    const ranges = redactRanges(`${before}${own}${after}`, rule).map(range => ({...range, s: range.s - before.length, e: range.e - before.length}))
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
            fragment.append(maskSpan(document, value.slice(s, e), range.style, range.s >= start ? range.label : '', range.key));
            at = e; count++;
        }
        if (at < value.length) fragment.append(value.slice(at));
        node.replaceWith(fragment);
    }
    return count;
}
// 同一个词每次画出来一样（导出与编辑页一致），不同的词略有不同：印章歪的角度。
function seedOf(text) {
    let hash = 2166136261;
    for (const char of text) { hash ^= char.codePointAt(0); hash = Math.imul(hash, 16777619) >>> 0; }
    return hash;
}
// 换成别的字的几种：写的是什么（空串＝这一截只遮不写）。
// label 是空串时这一截是词的后半（跨页、跨样式），只遮不写。不换字的样式返回 null。
function labelOf(style, label) {
    let shown = null;
    if (style.look === 'text') shown = label;
    else if (style.look === 'placeholder' && style.variant && style.variant !== 'skeleton') shown = FIXED_LABELS[style.variant] || '已撤回';
    return shown === null ? null : label === '' ? '' : shown;
}
// key：命中的词（小写），记在遮罩上，只换效果时按它找回这个词的新效果。
function maskSpan(document, text, style, label, key = '') {
    const span = document.createElement('span'), inner = document.createElement('span');
    inner.className = 'qm-rd-o'; inner.textContent = text;
    if (key) span.dataset.k = key;
    dress(span, text, style, label);
    span.append(inner);
    return span;
}
// 按效果给遮罩穿上类名与标记（新包的、换效果的都走这里）。
function dress(span, text, style, label) {
    const variant = variantOf(style);
    span.className = `qm-rd is-${style.look}${variant ? ` is-${variant}` : ''}${label === '' ? ' is-tail' : ''}`;
    delete span.dataset.as; delete span.dataset.mark;
    span.style.removeProperty?.('--qm-rd-turn'); span.style.removeProperty?.('--qm-rd-i');
    const shown = labelOf({...style, variant}, label);
    if (shown !== null) { span.classList.add('is-swap'); span.dataset.as = shown; }
    if (style.look === 'stamp') {
        span.dataset.mark = variant === 'blue' ? '审讫' : '机密';
        span.style.setProperty('--qm-rd-turn', `${(seedOf(text) % 17) - 12}deg`);
    }
    // 图片挂在外层节点的变量上（按图片编号一张一个），这一截认它自己的那张。
    if (style.look === 'image' && style.image) span.style.setProperty('--qm-rd-i', `var(--qm-rd-img-${style.image.id})`);
}
// 要遮的词没变、只换了效果：已包好的遮罩就地换上新效果，不拆了重包（长聊天里几万处时快得多）。
// 认不出的（没记词、词不在规则里）返回 false，交给调用方整个重包。
export function restyleRedaction(container, rule) {
    const spans = [...container.querySelectorAll('.qm-rd')];
    if (spans.some(span => !rule.info.has(span.dataset.k))) return false;
    for (const span of spans) {
        const hit = rule.info.get(span.dataset.k), tail = span.classList.contains('is-tail');
        dress(span, span.firstElementChild?.textContent ?? span.textContent, hit.style, tail ? '' : hit.label);
    }
    return true;
}

// 遮罩要的图（图片、胶带、贴纸）挂在外层节点的 CSS 变量上，一个框只放一份，里面的遮罩都继承；每张图一个变量
// （--qm-rd-img-编号、--qm-rd-art-素材、竖排的胶带 --qm-rd-art-v-素材）。styles：用到的效果；
// img(id) → 图片地址，art(key) → {art, artV}（地址；导出要 data: 地址）。返回 [变量, 值] 的列表，没有图的效果不出。
export function redactVars(styles, {img = () => '', art = () => null} = {}) {
    const url = src => `url("${String(src).replace(/["\\\n]/g, '')}")`, out = new Map();
    for (const style of styles || []) {
        if (style.look === 'image' && style.image) {
            const src = img(style.image.id);
            if (src) out.set(`--qm-rd-img-${style.image.id}`, url(src));
        } else if (usesArt(style.look)) {
            const key = variantOf(style), data = ART.has(key) ? art(key) : null;
            if (!data?.art) continue;
            out.set(`--qm-rd-art-${key}`, url(data.art));
            if (turns(ART.get(key))) out.set(`--qm-rd-art-v-${key}`, url(data.artV || data.art));
        }
    }
    return [...out];
}
// 框上挂的打码变量（遮罩用的图、墨色）：都以这个开头。
export const isRedactVar = name => typeof name === 'string' && name.startsWith('--qm-rd-');
// 用到的素材（胶带、贴纸）的编号。
export const redactArtKeys = styles => [...new Set((styles || []).filter(style => usesArt(style.look)).map(variantOf).filter(key => ART.has(key)))];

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
            // 竖排：胶带、笔触顺时针转 90°，左头到了上头。贴纸竖排也正着放，不转。
            let turned = flat;
            if (turns(art)) {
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
const SOLID = 'linear-gradient(#000,#000)';
const COVER = 'color:transparent;-webkit-text-fill-color:transparent;-webkit-text-stroke:0;text-shadow:none;-webkit-box-decoration-break:clone;box-decoration-break:clone';
const MASK = (images, sizes, positions, repeat = 'no-repeat') => ['image', 'size', 'position', 'repeat'].map((key, index) => {
    const value = [images, sizes, positions, repeat][index];
    return `-webkit-mask-${key}:${value};mask-${key}:${value}`;
}).join(';');
const EDGES_H = (l, r, w) => MASK(`${l},${r},${SOLID}`, `${w} 100%,${w} 100%,calc(100% - ${w} - ${w} + .02em) 100%`, 'left center,right center,center');
const EDGES_V = (t, b, w) => MASK(`${t},${b},${SOLID}`, `100% ${w},100% ${w},100% calc(100% - ${w} - ${w} + .02em)`, 'center top,center bottom,center');
// 胶带、贴纸按字高等比缩放，不拉伸。胶带：字宽那一段铺素材的中间（比素材长时整条接着铺），左右两头另画在两个伪元素上、
// 各往字外露 .2em（absolute，不占排版的位置）；竖排用转过的那份、两头在上下。贴纸：整张换掉名字（宽按素材比例）。
// 笔触：整张盖住这个词那一块（长词横向铺开，像随手涂掉）；竖排用转过的那份。
const em = value => `${Number(value.toFixed(3))}em`;
const TAPE_H = 1.3 + .12 * 2, PIC_H = 1.4;
const ART_CSS = REDACT_ART.map(art => {
    const sel = `.qm-rd.is-${art.key}`;
    if (art.mode === 'pic') {
        return `${sel}::before{width:${em(PIC_H * art.w / art.h)};background-image:var(--qm-rd-art-${art.key})}`
            + `.qm-v ${sel}::before{width:${em(PIC_H)};height:${em(PIC_H * art.h / art.w)}}`;
    }
    if (art.mode === 'stroke') return `${sel}{background-image:var(--qm-rd-art-${art.key})}.qm-v ${sel}{background-image:var(--qm-rd-art-v-${art.key})}`;
    const [l, r] = art.cap.map(cap => cap / art.h * TAPE_H);
    return `${sel}{background-image:var(--qm-rd-art-${art.key})}${sel}::before,${sel}::after{background-image:var(--qm-rd-art-${art.key})}`
        + `${sel}::before{width:${em(l)};right:calc(100% - ${em(l - .2)})}${sel}::after{width:${em(r)};left:calc(100% - ${em(r - .2)})}`
        + `.qm-v ${sel},.qm-v ${sel}::before,.qm-v ${sel}::after{background-image:var(--qm-rd-art-v-${art.key})}`
        + `.qm-v ${sel}::before{height:${em(l)};bottom:calc(100% - ${em(l - .2)})}.qm-v ${sel}::after{height:${em(r)};top:calc(100% - ${em(r - .2)})}`;
}).join('\n');
// 打码的样式（书摘成图进 BASE_CSS：编辑页、测量、导出同一份；聊天里挂在页面上）。盖上去的几种铺满字的那一块（随字号、字体），
// 上下略放出一点盖住字的边；往左右放出去的用负的外边距抵掉，字的排法与不打码时一样。换字的几种（is-swap）原文藏起、写 data-as；
// 贴纸整张换掉名字。模糊、毛玻璃、印章的原文是 inline-block（滤镜要），不跟段落的首行缩进。
export const REDACT_CSS = `
.qm-rd{-webkit-box-decoration-break:clone;box-decoration-break:clone}
.qm-rd.is-swap>.qm-rd-o{display:none}
.qm-rd.is-swap::before{content:attr(data-as)}
.qm-rd:is(.is-blur,.is-frost,.is-stamp)>.qm-rd-o{display:inline-block;text-indent:0}
.qm-rd.is-blur>.qm-rd-o{filter:blur(.18em)}
.qm-rd.is-frost{position:relative}
.qm-rd.is-frost>.qm-rd-o{filter:blur(.13em);opacity:.85}
.qm-rd.is-frost::after{content:"";position:absolute;inset:-.03em -.1em;border-radius:.22em;pointer-events:none;
background:${NOISE} 0 0/48px 48px,linear-gradient(180deg,rgba(255,255,255,.5),rgba(255,255,255,.2) 60%,rgba(255,255,255,.32));
box-shadow:inset 0 0 0 .02em rgba(255,255,255,.75),inset 0 .05em 0 rgba(255,255,255,.6),0 .02em .06em rgba(0,0,0,.1)}
.qm-rd.is-image{${COVER};padding-block:.06em;background:var(--qm-rd-i,linear-gradient(rgba(128,128,128,.55),rgba(128,128,128,.55))) center/contain no-repeat}
.qm-rd.is-whiteout{${COVER};padding:.1em .14em;margin-inline:-.14em;box-shadow:0 .02em .05em rgba(0,0,0,.16);
background:${NOISE} 0 0/40px 40px,linear-gradient(180deg,rgba(255,255,255,.7),rgba(0,0,0,.035)),#f7f5ef}
.qm-rd.is-whiteout.is-roller{${EDGES_H(SCRAPE_L, SCRAPE_R, '.2em')}}
.qm-v .qm-rd.is-whiteout{padding:.14em .1em}
.qm-v .qm-rd.is-whiteout.is-roller{${EDGES_V(TOP, BOTTOM, '.2em')}}
.qm-rd.is-whiteout.is-fluid{border-radius:.5em .32em .55em .38em/.55em .42em .48em .6em;
background:radial-gradient(ellipse 60% 45% at 32% 28%,rgba(255,255,255,.95),rgba(255,255,255,0) 70%),${NOISE} 0 0/40px 40px,linear-gradient(180deg,#fbfaf6,#efece3);
box-shadow:inset 0 -.05em .07em rgba(0,0,0,.08),inset 0 .04em .03em rgba(255,255,255,.9),0 .03em .07em rgba(0,0,0,.2)}
.qm-rd.is-stamp{position:relative}
.qm-rd.is-stamp>.qm-rd-o{filter:blur(.12em);opacity:.7}
.qm-rd.is-stamp::after{content:attr(data-mark);position:absolute;left:50%;top:50%;display:flex;align-items:center;justify-content:center;
min-width:3.8em;width:calc(100% + .2em);height:2.1em;padding:0 .3em;box-sizing:border-box;transform:translate(-50%,-50%) rotate(var(--qm-rd-turn,-6deg));
border:.17em solid;border-radius:.26em;box-shadow:inset 0 0 0 .1em rgba(255,255,255,.35),inset 0 0 0 .19em;font:700 .55em/1 "Noto Serif SC","Songti SC",serif;letter-spacing:.3em;text-indent:.3em;white-space:nowrap;
color:rgba(190,40,34,.92);background:rgba(190,40,34,.34);mix-blend-mode:multiply;pointer-events:none;
${MASK(HOLES, '28px 28px', '0 0', 'repeat')}}
.qm-rd.is-stamp.is-blue::after{color:rgba(36,62,140,.9);background:rgba(36,62,140,.32)}
.qm-v .qm-rd.is-stamp::after{width:2.1em;min-width:0;height:calc(100% + .2em);min-height:3.8em;padding:.3em 0}
.qm-rd.is-barcode{${COVER};padding:.06em .12em;margin-inline:-.12em;background-color:#fbfaf6;
background-image:linear-gradient(90deg,rgba(255,255,255,.35),rgba(255,255,255,0) 40%),repeating-linear-gradient(90deg,#141414 0 .07em,transparent .07em .17em),repeating-linear-gradient(90deg,transparent 0 .11em,#141414 .11em .14em,transparent .14em .37em),repeating-linear-gradient(90deg,#141414 0 .03em,transparent .03em .29em);
${MASK(HOLES, '22px 22px', '0 0', 'repeat')}}
.qm-v .qm-rd.is-barcode{padding:.12em .06em;margin-inline:0;background-image:linear-gradient(180deg,rgba(255,255,255,.35),rgba(255,255,255,0) 40%),repeating-linear-gradient(0deg,#141414 0 .07em,transparent .07em .17em),repeating-linear-gradient(0deg,transparent 0 .11em,#141414 .11em .14em,transparent .14em .37em),repeating-linear-gradient(0deg,#141414 0 .03em,transparent .03em .29em)}
.qm-rd.is-placeholder{-webkit-text-stroke:0;text-shadow:none}
.qm-rd.is-skeleton{${COVER};border-radius:.3em;background:linear-gradient(90deg,rgba(128,128,128,.16),rgba(128,128,128,.3) 45%,rgba(128,128,128,.16) 90%)}
.qm-rd.is-redacted,.qm-rd.is-expunged{padding:.1em .3em;border-radius:.12em;background:rgba(128,128,128,.12)}
.qm-rd.is-redacted::before,.qm-rd.is-expunged::before{font:600 .58em/1 ui-monospace,SFMono-Regular,Consolas,monospace;letter-spacing:.08em;opacity:.8;vertical-align:.12em}
.qm-rd.is-recalled{padding:.1em .45em;border-radius:.8em;background:rgba(128,128,128,.14);color:rgba(128,128,128,.95);-webkit-text-fill-color:rgba(128,128,128,.95)}
.qm-rd.is-recalled::before{font-size:.6em;vertical-align:.14em;letter-spacing:.05em}
.qm-rd.is-tape{${COVER};position:relative;padding-block:.12em;background-position:center;background-size:auto 100%;background-repeat:repeat-x}
.qm-rd.is-tape::before,.qm-rd.is-tape::after{content:"";position:absolute;top:0;bottom:0;background-size:auto 100%;background-repeat:no-repeat;pointer-events:none}
.qm-rd.is-tape::before{background-position:left center}
.qm-rd.is-tape::after{background-position:right center}
.qm-v .qm-rd.is-tape{background-size:100% auto;background-repeat:repeat-y}
.qm-v .qm-rd.is-tape::before,.qm-v .qm-rd.is-tape::after{left:0;right:0;width:auto;background-size:100% auto}
.qm-v .qm-rd.is-tape::before{top:auto;background-position:center top}
.qm-v .qm-rd.is-tape::after{bottom:auto;background-position:center bottom}
.qm-rd.is-sticker>.qm-rd-o{display:none}
.qm-rd.is-sticker.is-tail{display:none}
.qm-rd.is-sticker::before{content:"";display:inline-block;height:${em(PIC_H)};vertical-align:-.32em;background:center/contain no-repeat}
.qm-v .qm-rd.is-sticker::before{vertical-align:middle}
.qm-rd.is-stroke{${COVER};padding:.14em .18em;margin-inline:-.18em;background-position:center;background-size:100% 100%;background-repeat:no-repeat}
.qm-v .qm-rd.is-stroke{padding:.18em .14em;margin-inline:0;margin-block:-.18em}
${ART_CSS}
`;
