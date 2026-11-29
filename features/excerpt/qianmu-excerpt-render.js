// 书摘成图 · 排版与出图。编辑页与导出用同一个 buildPage：编辑页把它放进影子根（样式与 ST 互不影响），
// 导出时把同一棵节点序列化进 SVG 的 foreignObject 再画到画布上——所见即所得，竖排、两端对齐、模板 CSS 都由浏览器排。
// 正文在各页正文框之间流动：逐框用真实排版量出能放下多少字（二分），排不下就加续页。
import {PAGE_WIDTH, MAX_PAGES, PAGE_BREAK, pageHeight} from './qianmu-excerpt-doc.js';
import {shapePath, rowSegments, wrapObstacles, boxesOverlap} from './qianmu-excerpt-shape.js';
import {gradientCss, svgGradient, dashArray, featherMaskUrl} from './qianmu-excerpt-paint.js';

export const BASE_CSS = `
.page{position:relative;width:${PAGE_WIDTH}px;margin:0;overflow:hidden;background:var(--paper);color:var(--ink);font-size:24px;line-height:1.6;box-sizing:border-box;text-rendering:optimizeLegibility;-webkit-font-smoothing:antialiased;font-kerning:normal;isolation:isolate}
.page *{box-sizing:border-box}
.qm-hidden{display:none!important}
.qm-bg{position:absolute;left:0;top:0;width:100%;height:100%;object-fit:cover;pointer-events:none;user-select:none;max-width:none}
.qm-grain{position:absolute;left:0;top:0;width:100%;height:100%;z-index:0;pointer-events:none;background-repeat:repeat;background-position:0 0}
.qm-el{position:absolute;margin:0;padding:0}
.qm-text,.qm-body{white-space:pre-wrap;overflow-wrap:break-word;line-break:strict;hanging-punctuation:none}
.qm-text{overflow:visible}
.qm-body{overflow:hidden;text-indent:2em}
.qm-v{writing-mode:vertical-rl;text-orientation:mixed}
.qm-body p{margin:0;text-indent:inherit}
.qm-body p+p{margin-block-start:var(--qm-gap,.55em)}
.qm-body p.qm-cont{text-indent:0}
.qm-image{overflow:hidden}
.qm-image>img{position:absolute;max-width:none;max-height:none;pointer-events:none;user-select:none}
.qm-image.qm-empty{border:1.5px solid currentColor}
.qm-image.qm-empty>svg{position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible}
.qm-rect,.qm-ellipse{border:2px solid currentColor}
.qm-ellipse{border-radius:50%}
.qm-line{overflow:visible}
.qm-line>svg{position:absolute;left:0;top:0;overflow:visible}
.qm-dialog{overflow:visible;display:flex;flex-direction:column;gap:var(--qm-gap,.55em)}
.qm-say{margin:0;white-space:pre-wrap;overflow-wrap:break-word;line-break:strict}
.qm-who{font-weight:600;color:var(--qm-who,inherit)}
.qm-dialog.is-script .qm-who::after{content:"："}
.qm-dialog.is-bubble .qm-say{max-width:84%;align-self:flex-start;padding:.45em .8em;border-radius:.9em;background:color-mix(in srgb,currentColor 8%,transparent)}
.qm-dialog.is-bubble .qm-say.is-user{align-self:flex-end}
.qm-dialog.is-bubble .qm-who{display:block;margin-bottom:.15em;font-size:.72em;opacity:.75}
.qm-shape{overflow:visible}
.qm-stroke{position:absolute;left:0;top:0;overflow:visible;pointer-events:none}
.qm-image.qm-empty.is-shaped{border:0}
.qm-body p.qm-seg{position:absolute;margin:0;text-indent:0}
.qm-body p.qm-seg.is-first{text-indent:inherit}
`;

export const FONT_STACKS = Object.freeze({
    serif: '"Noto Serif SC","Source Han Serif SC","Songti SC","STSong","SimSun",serif',
    sans: '"Noto Sans SC","Source Han Sans SC","PingFang SC","Microsoft YaHei","Heiti SC",sans-serif',
    kai: '"LXGW WenKai","Kaiti SC","STKaiti","KaiTi",serif',
    mono: '"JetBrains Mono","SFMono-Regular",Consolas,monospace',
});

function fontFamily(key, families) {
    if (!key) return '';
    if (FONT_STACKS[key]) return FONT_STACKS[key];
    const family = families?.get?.(key);
    return family ? `"${String(family).replace(/["\\]/g, '')}",${FONT_STACKS.serif}` : '';
}

const BOXES = new Set(['rect', 'ellipse', 'image', 'shape']);
const isDashed = p => p.dashStyle === 'dash' || p.dashStyle === 'dot';
// 描边由框里的 SVG 画（CSS 边框画不出间隙可调的虚线、渐变与非矩形）：形状元素总是；矩形、圆用了新线型或渐变描边时；图片框非矩形或同上时。
export function svgStroke(element) {
    const p = element.props || {};
    if (element.kind === 'shape') return element.shape?.type !== 'mask';
    if (element.kind === 'rect' || element.kind === 'ellipse') return isDashed(p) || !!p.strokeGrad;
    if (element.kind === 'image') return !!element.shape || isDashed(p) || !!p.strokeGrad;
    return false;
}
export function strokeWidthOf(element) {
    const p = element.props || {};
    if (p.strokeWidth !== undefined) return p.strokeWidth;
    return element.kind === 'image' ? (p.stroke ? 3 : 0) : 2;
}
const quoteUrl = url => `url("${String(url).replace(/["\\\n]/g, '')}")`;
// 裁形与羽化：返回加到行内样式里的几项。图片框只裁形；形状、矩形、圆可以羽化（形状内模糊的边缘渐隐）。
function clipCss(element, ctx) {
    const p = element.props || {}, w = Math.max(1, element.w), h = Math.max(1, element.h);
    const feather = element.kind === 'image' ? 0 : p.feather || 0;
    const mask = url => [`-webkit-mask-image:${url}`, `mask-image:${url}`, '-webkit-mask-size:100% 100%', 'mask-size:100% 100%', '-webkit-mask-repeat:no-repeat', 'mask-repeat:no-repeat'];
    if (element.kind === 'shape' && element.shape?.type === 'mask') {
        const src = ctx.imageSrc?.(element.shape.mask.id) || '';
        if (!src) return [];
        if (feather > 0 && src.startsWith('data:')) return mask(quoteUrl(featherMaskUrl({maskSrc: src, w, h, feather, inset: feather / 2})));
        return mask(quoteUrl(src));
    }
    const shape = element.kind === 'shape' || element.kind === 'image' ? element.shape : element.kind === 'ellipse' ? {type: 'ellipse'} : null;
    // 形状内模糊（不论羽化）走蒙版：浏览器的 backdrop-filter 不按 clip-path 裁。
    if (feather > 0 || shape && element.kind === 'shape' && p.blur > 0) return mask(quoteUrl(featherMaskUrl({path: shapePath(shape, w, h, feather / 2), w, h, feather})));
    if (shape && element.kind !== 'ellipse') return [`clip-path:path('${shapePath(shape, w, h)}')`];
    return [];
}
export function elementCss(element, ctx = {}) {
    const {families, z = 1} = ctx;
    const p = element.props || {};
    const parts = [`left:${element.x}px`, `top:${element.y}px`, `width:${element.w}px`, `height:${element.h}px`, `z-index:${z}`];
    if (element.base) parts.push(element.base);
    const family = fontFamily(p.font, families);
    if (family) parts.push(`font-family:${family}`);
    if (p.size !== undefined) parts.push(`font-size:${p.size}px`);
    if (p.lh !== undefined) parts.push(`line-height:${p.lh}`);
    if (p.ls !== undefined) parts.push(`letter-spacing:${p.ls}em`);
    if (p.color && element.kind !== 'line') parts.push(`color:${p.color}`);
    if (p.align) parts.push(`text-align:${p.align}`);
    if (p.weight !== undefined) parts.push(`font-weight:${p.weight}`);
    if (p.italic !== undefined) parts.push(`font-style:${p.italic ? 'italic' : 'normal'}`);
    if (p.indent !== undefined) parts.push(`text-indent:${p.indent}em`);
    if (p.gap !== undefined) parts.push(`--qm-gap:${p.gap}em`);
    if (p.nameColor) parts.push(`--qm-who:${p.nameColor}`);
    if (p.opacity !== undefined) parts.push(`opacity:${p.opacity}`);
    if (p.blend) parts.push(`mix-blend-mode:${p.blend}`);
    if (p.rotate) parts.push(`transform:rotate(${p.rotate}deg)`);
    // 文字渐变：背景裁到字形（正文按行环绕时由每一行各自画，见 buildElement）。
    if (p.colorGrad && (element.kind === 'text' || element.kind === 'body') && !ctx.segmented) {
        parts.push(`background-image:${gradientCss(p.colorGrad, p.color || ctx.ink)}`, '-webkit-background-clip:text', 'background-clip:text', 'color:transparent', '-webkit-text-fill-color:transparent');
    }
    if (BOXES.has(element.kind)) {
        const solid = p.fill && p.fill !== 'none' ? p.fill : '';
        const fill = p.fillGrad && element.kind !== 'image' ? gradientCss(p.fillGrad, solid || ctx.ink) : '';
        const blurred = element.kind !== 'image' && p.blur > 0 ? ctx.blurImages?.get?.(element.id) : null;
        if (blurred) {
            // 出图：模糊好的底图垫在填充下面（编辑页里这一层是浏览器的 backdrop-filter）。
            const layers = [fill || (solid ? `linear-gradient(${solid},${solid})` : ''), `${quoteUrl(blurred)} 0 0/100% 100% no-repeat`].filter(Boolean);
            parts.push(`background:${layers.join(',')}`);
        } else if (fill) parts.push(`background:${fill}`);
        else if (p.fill) parts.push(`background:${p.fill === 'none' ? 'transparent' : p.fill}`);
        if (!blurred && element.kind !== 'image' && p.blur > 0) parts.push(`-webkit-backdrop-filter:blur(${p.blur}px)`, `backdrop-filter:blur(${p.blur}px)`);
        if (svgStroke(element)) { if (element.kind !== 'shape') parts.push('border-style:none'); }
        else if (element.kind !== 'shape') {
            const dash = !p.dashStyle && p.dash === true;
            if (p.stroke) parts.push(`border-color:${p.stroke}`, 'border-style:' + (dash ? 'dashed' : 'solid'));
            else if (dash) parts.push('border-style:dashed');
            if (p.strokeWidth !== undefined) parts.push(`border-width:${p.strokeWidth}px`, `border-style:${dash ? 'dashed' : 'solid'}`);
        }
        if (p.radius !== undefined && (element.kind === 'rect' || element.kind === 'image' && !element.shape)) parts.push(`border-radius:${p.radius}px`);
        parts.push(...clipCss(element, ctx));
    }
    return parts.join(';');
}

// 图片按「铺满框」放，再按缩放与取景中心平移；取景不出框。
export function imageGeometry(frameW, frameH, image) {
    const base = Math.max(frameW / image.w, frameH / image.h), scale = base * (image.zoom || 1);
    const w = image.w * scale, h = image.h * scale;
    const left = Math.min(0, Math.max(frameW - w, frameW / 2 - image.cx * w));
    const top = Math.min(0, Math.max(frameH - h, frameH / 2 - image.cy * h));
    return {w, h, left, top};
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function svg(document, tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    return node;
}

export function bodyParagraphs(body, start, end) {
    const text = body.slice(start, end);
    const cont = start > 0 && body[start - 1] !== '\n' && body[start - 1] !== PAGE_BREAK;
    return {paragraphs: text.split('\n'), cont};
}

export function fillParagraphs(document, box, paragraphs, cont) {
    box.replaceChildren(...paragraphs.map((text, index) => {
        const p = document.createElement('p');
        if (index === 0 && cont) p.className = 'qm-cont';
        if (text) p.textContent = text; else p.append(document.createElement('br'));
        return p;
    }));
}

// 框里画描边的 SVG：矩形（含圆角）、圆、其余形状的路径，描边整条落在框里。
function strokeSvg(document, element, ink) {
    const p = element.props || {}, width = strokeWidthOf(element);
    if (!(width > 0)) return null;
    const w = Math.max(1, element.w), h = Math.max(1, element.h), half = width / 2;
    const mark = svg(document, 'svg', {class: 'qm-stroke', width: w, height: h, viewBox: `0 0 ${w} ${h}`});
    let shape;
    if (element.kind === 'ellipse') shape = svg(document, 'ellipse', {cx: w / 2, cy: h / 2, rx: Math.max(0, w / 2 - half), ry: Math.max(0, h / 2 - half)});
    else if (element.kind === 'rect' || element.kind === 'image' && !element.shape) {
        const radius = Math.max(0, Math.min(p.radius ?? 0, Math.min(w, h) / 2) - half);
        shape = svg(document, 'rect', {x: half, y: half, width: Math.max(0, w - width), height: Math.max(0, h - width), rx: radius, ry: radius});
    } else shape = svg(document, 'path', {d: shapePath(element.shape, w, h, half)});
    let paint = p.stroke || 'currentColor';
    if (p.strokeGrad) {
        const id = `qmg-${element.id}-s`, defs = svg(document, 'defs', {});
        defs.append(svgGradient(document, id, p.strokeGrad, p.stroke || ink, w, h));
        mark.append(defs); paint = `url(#${id})`;
    }
    const attrs = {fill: 'none', stroke: paint, 'stroke-width': width, 'stroke-linejoin': 'round'};
    const dash = dashArray(p.dashStyle, width, p.dashGap) || (!p.dashStyle && p.dash ? {array: `${width * 4} ${width * 3}`, cap: 'butt'} : null);
    if (dash) { attrs['stroke-dasharray'] = dash.array; attrs['stroke-linecap'] = dash.cap; }
    for (const [key, value] of Object.entries(attrs)) shape.setAttribute(key, String(value));
    mark.append(shape);
    return mark;
}

// 正文按行环绕：每一行是一段（左右各一段时同一行两段），位置与宽度在排版时量好；两端对齐的行（不是段末）撑满。
function fillSegments(document, node, doc, element, slice, ctx) {
    const p = element.props || {}, grad = p.colorGrad ? gradientCss(p.colorGrad, p.color || ctx.ink) : '';
    node.replaceChildren(...slice.lines.map(line => {
        const seg = document.createElement('p');
        seg.className = `qm-seg${line.first ? ' is-first' : ''}`;
        // 宽度多留 1px：同样的字、同样的宽在浏览器里是一行，留一点免得小数取整时末字掉到下一行。
        let style = `left:${line.x}px;top:${line.y}px;width:${line.w + 1}px`;
        if (line.j) style += ';text-align-last:justify';
        // 文字渐变铺满整个正文框：每段用同一张渐变，按自己的位置错开。
        if (grad) style += `;background-image:${grad};background-size:${element.w}px ${element.h}px;background-position:${-line.x}px ${-line.y}px;-webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-fill-color:transparent`;
        seg.setAttribute('style', style);
        const text = doc.body.slice(line.start, line.end);
        if (text) seg.textContent = text; else seg.append(document.createElement('br'));
        return seg;
    }));
}

export function buildElement(document, doc, page, element, layoutPage, ctx, z) {
    const node = document.createElement('div');
    const vertical = element.vertical ? ' qm-v' : '';
    const empty = element.kind === 'image' && !element.image ? ` qm-empty${element.shape ? ' is-shaped' : ''}` : '';
    const look = element.kind === 'dialog' ? (element.look === 'bubble' ? ' is-bubble' : ' is-script') : '';
    node.className = `qm-el qm-${element.kind}${vertical}${empty}${look}${element.cls ? ` ${element.cls}` : ''}${element.hidden ? ' qm-hidden' : ''}`;
    node.dataset.id = element.id;
    const slice = element.kind === 'body' ? layoutPage?.slices?.[element.id] : null;
    const style = {families: ctx.families, z, ink: doc.ink, imageSrc: ctx.imageSrc, blurImages: ctx.blurImages, segmented: !!slice?.lines};
    node.setAttribute('style', elementCss(element, style));
    if (element.kind === 'text') node.textContent = element.text;
    else if (element.kind === 'dialog') {
        (element.lines || []).forEach((line, index) => {
            const say = document.createElement('p'), who = document.createElement('span'), words = document.createElement('span');
            say.className = `qm-say is-${line.who === 'user' ? 'user' : 'friend'}`; say.dataset.index = String(index);
            who.className = 'qm-who'; who.textContent = line.name;
            words.className = 'qm-line'; words.textContent = line.text;
            say.append(...(line.name ? [who] : []), words);
            node.append(say);
        });
    } else if (element.kind === 'body') {
        if (slice?.lines) fillSegments(document, node, doc, element, slice, style);
        else if (slice) { const {paragraphs, cont} = bodyParagraphs(doc.body, slice.start, slice.end); if (slice.end > slice.start) fillParagraphs(document, node, paragraphs, cont); }
    } else if (element.kind === 'image') {
        if (element.image) {
            const src = ctx.imageSrc?.(element.image.id);
            if (src) {
                const img = document.createElement('img');
                const g = imageGeometry(element.w, element.h, element.image);
                img.setAttribute('src', src); img.setAttribute('alt', '');
                img.setAttribute('style', `left:${g.left}px;top:${g.top}px;width:${g.w}px;height:${g.h}px`);
                node.append(img);
            }
        } else {
            const mark = svg(document, 'svg', {viewBox: `0 0 ${Math.max(1, element.w)} ${Math.max(1, element.h)}`, preserveAspectRatio: 'none'});
            const stroke = {stroke: 'currentColor', 'stroke-width': 1.2, 'vector-effect': 'non-scaling-stroke'};
            if (element.shape) mark.append(svg(document, 'path', {d: shapePath(element.shape, element.w, element.h, 1), fill: 'none', ...stroke, 'stroke-width': 3}));
            mark.append(svg(document, 'line', {x1: 0, y1: 0, x2: element.w, y2: element.h, ...stroke}), svg(document, 'line', {x1: element.w, y1: 0, x2: 0, y2: element.h, ...stroke}));
            node.append(mark);
        }
        if (svgStroke(element)) { const mark = strokeSvg(document, element, doc.ink); if (mark) node.append(mark); }
    } else if ((element.kind === 'rect' || element.kind === 'ellipse' || element.kind === 'shape') && svgStroke(element)) {
        const mark = strokeSvg(document, element, doc.ink);
        if (mark) node.append(mark);
    } else if (element.kind === 'line') {
        const p = element.props || {}, width = p.strokeWidth ?? 1.5;
        const w = Math.max(element.w, 0), h = Math.max(element.h, 0);
        const mark = svg(document, 'svg', {width: Math.max(1, w), height: Math.max(1, h)});
        const [y1, y2] = element.dir === -1 ? [h, 0] : [0, h];
        let paint = p.stroke || 'currentColor';
        if (p.strokeGrad) {
            const id = `qmg-${element.id}-s`, defs = svg(document, 'defs', {});
            defs.append(svgGradient(document, id, p.strokeGrad, p.stroke || doc.ink, Math.max(1, w), Math.max(1, h)));
            mark.append(defs); paint = `url(#${id})`;
        }
        const attrs = {x1: 0, y1, x2: w, y2, stroke: paint, 'stroke-width': width, 'stroke-linecap': 'butt'};
        const dash = dashArray(p.dashStyle, width, p.dashGap);
        if (dash) { attrs['stroke-dasharray'] = dash.array; attrs['stroke-linecap'] = dash.cap; }
        else if (!p.dashStyle && p.dash) attrs['stroke-dasharray'] = `${width * 4} ${width * 3}`;
        mark.append(svg(document, 'line', attrs));
        node.append(mark);
    }
    return node;
}

export const pageStyle = (doc, height) => `--paper:${doc.paper};--ink:${doc.ink};height:${height}px`;

// 纸面杂色层：几块边长互质的平铺小图叠在同一个层上（按纸色、颗粒大小生成一次），浓淡用整层透明度调，编辑页与导出同一组图。
// tile.layers：[{src, w, h, x, y}]（显示尺寸与起点，页面 px，最上层在前）；旧的单块 {src, size} 也认。
export function grainStyle(doc, ctx) {
    const amount = doc.grain?.amount || 0, tile = amount > 0 ? ctx.grainTile?.(doc.paper, doc.grain.size) : null;
    if (!tile) return '';
    const layers = tile.layers || [{src: tile.src, w: tile.size, h: tile.size, x: 0, y: 0}];
    const list = pick => layers.map(pick).join(',');
    return `background-image:${list(layer => `url("${layer.src}")`)};background-size:${list(layer => `${layer.w}px ${layer.h}px`)};`
        + `background-position:${list(layer => `${layer.x}px ${layer.y}px`)};opacity:${Math.round(amount) / 100}`;
}
export function buildGrain(document, doc, ctx) {
    const css = grainStyle(doc, ctx);
    if (!css) return null;
    const node = document.createElement('div');
    node.className = 'qm-grain'; node.setAttribute('style', css);
    return node;
}

// 一页的节点树。ctx：families（字体库 id → 已注册的字体名）、imageSrc（图片 id → 地址）、grainTile（纸色, 颗粒 → {src, size}）、
// omitHidden（导出时隐藏的元素不进图；编辑页里留着节点、只是不显示，好在图层里点选）、blurImages（出图时：模糊元素 id → 模糊好的底图）。
export function buildPage(document, doc, page, layoutPage, ctx = {}) {
    const height = layoutPage?.h || pageHeight(doc);
    const root = document.createElement('div');
    root.className = 'page';
    root.setAttribute('style', pageStyle(doc, height));
    if (doc.bg?.image) {
        const src = ctx.imageSrc?.(doc.bg.image);
        if (src) {
            const img = document.createElement('img');
            img.className = 'qm-bg'; img.setAttribute('src', src); img.setAttribute('alt', '');
            img.setAttribute('style', `opacity:${doc.bg.opacity ?? 1}`);
            root.append(img);
        }
    }
    const grain = buildGrain(document, doc, ctx);
    if (grain) root.append(grain);
    if (page.decor) {
        const holder = document.createElement('template');
        holder.innerHTML = page.decor;
        root.append(holder.content);
    }
    // below：只画这一层以下的元素（出图时合成形状内模糊用）。
    const below = Number.isInteger(ctx.below) ? ctx.below : Infinity;
    page.elements.forEach((element, index) => { if (index < below && !(element.hidden && ctx.omitHidden)) root.append(buildElement(document, doc, page, element, layoutPage, ctx, index + 1)); });
    return root;
}

// ── 纸面杂色 ───────────────────────────────────────────────────────────────
// 颗粒颜色随纸色走：取纸的色相，浅纸上偏深、深纸上偏浅，再掺少量反向的点，像纸里的纤维与杂质。
function hexToHsl(hex) {
    const raw = String(hex || '').replace('#', '');
    const [r, g, b] = [0, 2, 4].map(at => (Number.parseInt(raw.slice(at, at + 2), 16) || 0) / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
    let h = 0, s = 0;
    if (d) {
        s = d / (1 - Math.abs(2 * l - 1));
        h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
        h = (h * 60 + 360) % 360;
    }
    return {h, s, l};
}
const hsl = ({h, s, l}) => `hsl(${h.toFixed(1)} ${(Math.min(1, Math.max(0, s)) * 100).toFixed(1)}% ${(Math.min(1, Math.max(0, l)) * 100).toFixed(1)}%)`;
export function grainColors(paper) {
    const {h, s, l} = hexToHsl(paper);
    const darker = {h, s: Math.min(1, s * 1.1 + 0.06), l: l * 0.42}, lighter = {h, s: s * 0.7, l: l + (1 - l) * 0.75};
    return l > 0.45 ? {main: hsl(darker), minor: hsl(lighter)} : {main: hsl({h, s: s * 0.8, l: l + (1 - l) * 0.5}), minor: hsl({h, s, l: l * 0.5})};
}
function seeded(seed) {
    let value = seed >>> 0;
    return () => {
        value = (value + 0x6d2b79f5) >>> 0;
        let t = value;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
// 新杂色（1.59.633 起）：旧的是一块方图平铺，小颗粒铺满整页时看得出一格一格。现在是几块边长各不相同的质数尺寸小图叠在一起，
// 每块随机错开起点，任何两块的接缝都不对齐，整体不重复：八块细颗粒、一块稀疏的杂质与纤维、一块放大显示的云絮
// （纸面淡淡的深浅不匀）。颗粒按格子直接写像素（比逐个画矩形快），杂质与纤维仍用画笔。总用量与旧的单块图同样的每平方像素密度。
const MOTTLE_SCALE = 6;
// [宽, 高]（页面 px），都是质数。细颗粒分到八块小图里，每块只占颗粒的八分之一：任何一块的周期上相关都很弱，单块里的颗粒也认不出来。
// 显眼的杂质与长纤维单放一块稀疏的大图；云絮是低分辨率图，放大 MOTTLE_SCALE 倍显示。
// 尺寸挑过：1500 px 以内，任意两块的整数倍都不落在 4 px 以内（几块同时对齐会叠出一处明显的重复）。
const GRAIN_DIMS = Object.freeze({
    fine: Object.freeze([[101, 109], [107, 113], [137, 167], [149, 173], [163, 179], [181, 193], [191, 199], [197, 211]]),
    sparse: [349, 373], mottle: [167, 151],
});
export const GRAIN_PERIODS = Object.freeze([...GRAIN_DIMS.fine, GRAIN_DIMS.sparse, GRAIN_DIMS.mottle.map(value => value * MOTTLE_SCALE)]);
const grainK = size => 0.7 + size * 0.25;
function hslRgb(text) {
    const [h, s, l] = /hsl\(([\d.]+) ([\d.]+)% ([\d.]+)%\)/.exec(text).slice(1).map(Number);
    const c = (1 - Math.abs(2 * l / 100 - 1)) * s / 100, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l / 100 - c / 2;
    const rgb = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return rgb.map(value => Math.round((value + m) * 255));
}
// 一块颗粒图。density：颗粒格（边长约 k）里撒多少粒（按格数的比例）；三成用浅色（反向）。
function grainLayer(document, w, h, k, seed, colors, {density = 0, blobs = 0, specks = 0, fibres = 0, longFibres = 0} = {}) {
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const context = canvas.getContext('2d'), image = context.createImageData(w, h), data = image.data;
    const random = seeded(seed), between = (a, b) => a + random() * (b - a);
    const [main, minor] = [hslRgb(colors.main), hslRgb(colors.minor)];
    const put = (x0, y0, x1, y1, rgb, alpha) => {
        const a = Math.round(alpha * 255);
        for (let y = y0; y < y1; y++) {
            const row = ((y % h + h) % h) * w;
            for (let x = x0; x < x1; x++) {
                const at = (row + (x % w + w) % w) * 4;
                if (data[at + 3] >= a) continue;
                data[at] = rgb[0]; data[at + 1] = rgb[1]; data[at + 2] = rgb[2]; data[at + 3] = a;
            }
        }
    };
    // 颗粒落在格子上（格子按整数份切，首尾相接，平铺时接得上），随机撒 density×格数 粒；多数一格，少数横或竖连两格。
    const gw = Math.max(1, Math.round(w / k)), gh = Math.max(1, Math.round(h / k));
    const cx = index => Math.floor(index * w / gw), cy = index => Math.floor(index * h / gh);
    for (let count = Math.round(density * gw * gh); count > 0; count--) {
        const i = Math.floor(random() * gw), j = Math.floor(random() * gh), shape = random(), wide = shape < 0.12 ? 2 : 1, tall = shape > 0.9 ? 2 : 1;
        put(cx(i), cy(j), cx(i + wide), cy(j + tall), random() < 0.3 ? minor : main, between(0.08, 0.3));
    }
    // 稍大的浅斑：近似圆形的一小团。
    for (let index = 0; index < blobs; index++) {
        const x = random() * w, y = random() * h, r = k * between(0.7, 1.6), rgb = random() < 0.4 ? minor : main, alpha = between(0.07, 0.22);
        for (let dy = -Math.ceil(r); dy <= Math.ceil(r); dy++) {
            const half = Math.sqrt(Math.max(0, r * r - dy * dy));
            if (half > 0.35) put(Math.round(x - half), Math.round(y + dy), Math.round(x + half), Math.round(y + dy) + 1, rgb, alpha);
        }
    }
    context.putImageData(image, 0, 0);
    // 靠边的杂质、纤维在对边再画一次。
    const wrapped = (x, y, reach, draw) => {
        for (const dx of [0, -w, w]) for (const dy of [0, -h, h]) {
            if (dx && (dx < 0 ? x < w - reach : x > reach)) continue;
            if (dy && (dy < 0 ? y < h - reach : y > reach)) continue;
            draw(x + dx, y + dy);
        }
    };
    context.fillStyle = colors.main; context.lineCap = 'round';
    for (let index = 0; index < specks; index++) {
        const x = random() * w, y = random() * h, r = k * between(0.8, 1.8);
        context.globalAlpha = between(0.3, 0.55);
        wrapped(x, y, r, (px, py) => { context.beginPath(); context.arc(px, py, r, 0, Math.PI * 2); context.fill(); });
    }
    // 纤维：多数是短而弯的一小段，少数是又长又淡、带两道弯的长丝。
    const fibre = long => {
        const x = random() * w, y = random() * h, length = k * (long ? between(40, 110) : between(6, 22)), angle = random() * Math.PI;
        const bend1 = between(-0.5, 0.5) * length * (long ? 0.4 : 1), bend2 = long ? between(-0.25, 0.25) * length : 0;
        const ex = Math.cos(angle) * length, ey = Math.sin(angle) * length, nx = -Math.sin(angle), ny = Math.cos(angle);
        context.strokeStyle = random() < 0.5 ? colors.minor : colors.main;
        context.globalAlpha = long ? between(0.05, 0.12) : between(0.07, 0.2);
        context.lineWidth = k * (long ? between(0.35, 0.6) : between(0.45, 0.9));
        wrapped(x, y, length + Math.abs(bend1) + Math.abs(bend2), (px, py) => {
            context.beginPath(); context.moveTo(px, py);
            context.bezierCurveTo(px + ex / 3 + nx * bend1, py + ey / 3 + ny * bend1, px + ex * 2 / 3 + nx * bend2, py + ey * 2 / 3 + ny * bend2, px + ex, py + ey);
            context.stroke();
        });
    };
    for (let index = 0; index < fibres; index++) fibre(false);
    for (let index = 0; index < longFibres; index++) fibre(true);
    const src = canvas.toDataURL('image/png');
    canvas.width = canvas.height = 0;
    return src;
}
// 云絮：两层平滑噪声（格点按宽高整数份取，首尾相接），放大显示后是纸面淡淡的深浅不匀，颜色用颗粒的深色。
function mottleLayer(document, w, h, seed, color) {
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const context = canvas.getContext('2d'), image = context.createImageData(w, h), data = image.data, random = seeded(seed), rgb = hslRgb(color);
    const smooth = t => t * t * (3 - 2 * t);
    const octave = (nx, ny) => {
        const grid = Float32Array.from({length: nx * ny}, () => random()), at = (i, j) => grid[(j % ny) * nx + (i % nx)];
        return (u, v) => {
            const x = u * nx, y = v * ny, i = Math.floor(x), j = Math.floor(y), fx = smooth(x - i), fy = smooth(y - j);
            const top = at(i, j) + (at(i + 1, j) - at(i, j)) * fx, bottom = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * fx;
            return top + (bottom - top) * fy;
        };
    };
    const coarse = octave(5, 4), fine = octave(13, 11);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const at = (y * w + x) * 4, value = coarse(x / w, y / h) * 0.65 + fine(x / w, y / h) * 0.35;
        data[at] = rgb[0]; data[at + 1] = rgb[1]; data[at + 2] = rgb[2];
        data[at + 3] = Math.round(Math.max(0, value - 0.45) * 0.14 * 255);
    }
    context.putImageData(image, 0, 0);
    const src = canvas.toDataURL('image/png');
    canvas.width = canvas.height = 0;
    return src;
}
// 一种纸色与颗粒大小的整组图：{layers: [{src, w, h, x, y}]}（最上层在前；显示尺寸与起点，页面 px）。图案只随颗粒大小变，换纸色只换颜色。
export function renderGrainTiles(document, paper, size) {
    const k = grainK(size), colors = grainColors(paper), cell = (200 * k) ** 2;
    const per = (count, [w, h]) => Math.round(count * w * h / cell);
    const seed = index => 0x51ed27 + size * 7919 + index * 15485863;
    const place = seeded(0x9e3779b1 + size * 104729);
    const at = (src, w, h) => ({src, w, h, x: -Math.round(place() * w), y: -Math.round(place() * h)});
    const {fine, sparse, mottle} = GRAIN_DIMS, share = 0.13 / fine.length;
    const layers = [
        at(grainLayer(document, sparse[0], sparse[1], k, seed(9), colors, {specks: per(26, sparse), fibres: per(12, sparse), longFibres: per(4, sparse)}), ...sparse),
        ...fine.map((dims, index) => at(grainLayer(document, dims[0], dims[1], k, seed(index + 1), colors, {density: share, blobs: per(380 / fine.length, dims), fibres: per(48 / fine.length, dims)}), ...dims)).reverse(),
        at(mottleLayer(document, mottle[0], mottle[1], seed(8), colors.main), mottle[0] * MOTTLE_SCALE, mottle[1] * MOTTLE_SCALE),
    ];
    return {layers};
}
// 按（纸色, 颗粒）缓存，拖动元素、改字都不会重画；一种纸色的八档颗粒都留得住（一组约 80KB），来回拖颗粒滑杆只画一遍。
export function createGrainTiles(document, limit = 10) {
    const tiles = new Map();
    return {
        get(paper, size) {
            const key = `${paper}|${size}`;
            let tile = tiles.get(key);
            if (tile) { tiles.delete(key); tiles.set(key, tile); return tile; }
            tile = renderGrainTiles(document, paper, size);
            tiles.set(key, tile);
            while (tiles.size > limit) tiles.delete(tiles.keys().next().value);
            return tile;
        },
        clear() { tiles.clear(); },
    };
}

// ── 测量与分页 ─────────────────────────────────────────────────────────────
const CLOSING = /[，。、；：！？）》」』〕】〉”’…—·,.;:!?)\]}%]/;
const OPENING = /[（《「『〔【〈“‘([{]/;
export function adjustBreak(body, start, count) {
    let end = start + count;
    if (end >= body.length || count <= 0) return count;
    const code = body.charCodeAt(end);
    if (code >= 0xdc00 && code <= 0xdfff) end--;
    for (let guard = 0; guard < 4 && end > start + 1 && CLOSING.test(body[end]); guard++) end--;
    for (let guard = 0; guard < 3 && end > start + 1 && OPENING.test(body[end - 1]); guard++) end--;
    if (/[A-Za-z0-9]/.test(body[end - 1] || '') && /[A-Za-z0-9]/.test(body[end] || '')) {
        const space = body.lastIndexOf(' ', end);
        if (space > start && end - space < 24) end = space + 1;
    }
    return Math.max(0, end - start);
}

export function createMeasurer(document, css) {
    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'position:fixed;left:-40000px;top:0;width:1080px;height:0;overflow:hidden;visibility:hidden;pointer-events:none;contain:layout style';
    const shadow = host.attachShadow({mode: 'open'});
    const style = document.createElement('style');
    style.textContent = `${BASE_CSS}\n${css || ''}`;
    const page = document.createElement('div');
    page.className = 'page'; page.style.height = '20000px';
    shadow.append(style, page);
    document.body.append(host);
    let box = null, metrics = null;
    const paragraph = (text, className = '') => { const p = document.createElement('p'); if (className) p.className = className; p.textContent = text; return p; };
    return {
        prepare(doc, element, ctx) {
            page.style.setProperty('--paper', doc.paper); page.style.setProperty('--ink', doc.ink);
            box?.remove();
            box = buildElement(document, doc, {elements: [element]}, element, {slices: {}}, ctx, 1);
            box.style.top = '0px';
            page.append(box);
            metrics = null;
            return box;
        },
        // 按框面积与字号粗估能放多少字，只作试排起点。
        estimate(element) {
            const style = box.ownerDocument.defaultView.getComputedStyle(box);
            const size = Number.parseFloat(style.fontSize) || 24, line = Number.parseFloat(style.lineHeight) || size * 1.6;
            const across = element.vertical ? element.h : element.w, down = element.vertical ? element.w : element.h;
            return Math.max(1, Math.floor(across / size) * Math.floor(down / line));
        },
        fits(vertical) {
            return vertical ? box.scrollWidth <= box.clientWidth + 1 : box.scrollHeight <= box.clientHeight + 1;
        },
        fill(paragraphs, cont) { fillParagraphs(document, box, paragraphs, cont); },
        // 按行环绕要的尺寸：一行多高（两段之间的段距另算）、框的内宽内高、对齐方式、字号。量一次记到下次 prepare。
        metrics() {
            if (metrics) return metrics;
            const first = paragraph('国'), second = paragraph('国');
            box.replaceChildren(first, second);
            const a = first.getBoundingClientRect(), b = second.getBoundingClientRect(), computed = box.ownerDocument.defaultView.getComputedStyle(box);
            metrics = {lh: a.height || 1, gap: Math.max(0, b.top - a.bottom), width: box.clientWidth, height: box.clientHeight,
                align: computed.textAlign, size: Number.parseFloat(computed.fontSize) || 24, indent: Number.parseFloat(computed.textIndent) || 0};
            box.replaceChildren();
            return metrics;
        },
        // 一段字依次排进宽度各不相同的几行：框里先放一列靠右的空浮动块（每行一块、一行高），把第 k 行挤成 widths[k] 宽，
        // 让浏览器照常断行（标点禁则、西文不拆词、首行缩进都由它管），再按字的位置读出每行在哪里断。返回每行的结束位置。
        breakLines(text, widths, {cont = false} = {}) {
            const {lh, width, size} = this.metrics();
            const spacers = widths.map(w => {
                const node = document.createElement('div');
                node.style.cssText = `float:right;clear:right;width:${Math.max(0, width - w)}px;height:${lh}px`;
                return node;
            });
            const room = widths.reduce((sum, w) => sum + w, 0);
            let feed = Math.min(text.length, Math.ceil(room / Math.max(4, size * 0.45)) + 32);
            for (;;) {
                const p = paragraph(text.slice(0, feed), cont ? 'qm-cont' : '');
                box.replaceChildren(...spacers, p);
                const node = p.firstChild, length = feed, range = document.createRange(), top = p.getBoundingClientRect().top;
                const rowOf = index => {
                    range.setStart(node, index); range.setEnd(node, index + 1);
                    const rect = range.getBoundingClientRect();
                    return Math.floor(((rect.top + rect.bottom) / 2 - top) / lh);
                };
                const ends = [];
                let low = 0;
                for (let row = 0; row < widths.length; row++) {
                    if (!length || rowOf(length - 1) <= row) { ends.push(length); break; }
                    // 第一个落到下一行的字
                    let a = low, b = length - 1;
                    while (a < b) { const middle = (a + b) >> 1; if (rowOf(middle) > row) b = middle; else a = middle + 1; }
                    ends.push(a); low = a;
                }
                box.replaceChildren();
                // 喂进去的字刚好在这些行里排完、后面其实还有：多喂一些再量（行尾断在哪儿要看后面的字）。
                if (ends.at(-1) >= length && length < text.length) { feed = Math.min(text.length, feed * 2 + 64); continue; }
                return ends;
            }
        },
        dispose() { host.remove(); },
    };
}

// 按行环绕排一个正文框：从上往下一行一行地，每行去掉图片占住的部分（左右各剩一段就两段都排），段与段之间空出段距。
// obstacles 是页面坐标里的环绕图片（见 wrapObstacles）。返回排进的字数与每一段的位置、宽度、字的区间。
function wrapFit(measurer, doc, element, ctx, start, limit, obstacles) {
    measurer.prepare(doc, element, ctx);
    const body = doc.body, m = measurer.metrics(), minWidth = Math.max(m.size * 2 + Math.max(0, m.indent || 0), 24);   // 至少放得下缩进加两个字
    const local = obstacles.map(item => ({gap: item.gap, points: item.points.map(([x, y]) => [x - element.x, y - element.y])}));
    const lines = [];
    let pos = start, y = 0;
    while (pos < limit) {
        let end = body.indexOf('\n', pos);
        if (end < 0 || end > limit) end = limit;
        const cont = pos === start && start > 0 && body[start - 1] !== '\n' && body[start - 1] !== PAGE_BREAK;
        const slots = [];
        for (let top = y; top + m.lh <= m.height + 1; top += m.lh) for (const segment of rowSegments(m.width, top, top + m.lh, local, minWidth)) slots.push({...segment, y: top});
        if (!slots.length) break;
        const text = body.slice(pos, end);
        const ends = text ? measurer.breakLines(text, slots.map(slot => slot.w), {cont}) : [0];
        let from = 0;
        ends.forEach((to, index) => {
            const slot = slots[index], last = to >= text.length;
            lines.push({x: slot.x, y: r2(slot.y), w: slot.w, start: pos + from, end: pos + to, first: index === 0 && !cont, last,
                j: m.align === 'justify' && !last});
            from = to;
        });
        if (from < text.length) { pos += from; break; }
        pos = end;
        y = slots[ends.length - 1].y + m.lh + m.gap;
        if (pos < limit && body[pos] === '\n') pos++; else break;
    }
    return {count: pos - start, lines};
}
const r2 = value => Math.round(value * 100) / 100;

// 量一个框放得下多少字：从估计值（上次这框排到的字数，或按字号与框面积估）起步，先倍增找到上下界再二分。
// 每次试排只摆约一框的字，比从「剩下的全部」开始二分省得多；结果与逐个二分相同。
function fitCount(measurer, doc, element, ctx, start, limit, hint) {
    const total = limit - start;
    if (total <= 0) return 0;
    measurer.prepare(doc, element, ctx);
    const body = doc.body;
    const fits = count => {
        const {paragraphs, cont} = bodyParagraphs(body, start, start + count);
        measurer.fill(paragraphs, cont);
        return measurer.fits(element.vertical);
    };
    const guess = Math.min(total, Math.max(1, Math.round(hint || measurer.estimate?.(element) || 512)));
    let low = 0, fail = total + 1, step = Math.max(16, Math.ceil(guess / 10));
    if (fits(guess)) {
        low = guess;
        while (low < total) {
            const next = Math.min(total, low + step);
            if (fits(next)) { low = next; step *= 2; } else { fail = next; break; }
        }
        if (low === total) return total;
    } else {
        fail = guess;
        while (fail > 1) {
            const next = Math.max(0, fail - step);
            if (next === 0) break;
            if (fits(next)) { low = next; break; }
            fail = next; step *= 2;
        }
    }
    while (fail - low > 1) {
        const middle = Math.floor((low + fail) / 2);
        if (fits(middle)) low = middle; else fail = middle;
    }
    return adjustBreak(body, start, low);
}

// 横排正文框碰到开了环绕的图片时按行环绕排（wrapFit），其余照旧整框试排（fitCount）。
function flowPage(measurer, doc, bodies, ctx, pos, segmentEnd, hints, obstacles = []) {
    const slices = {};
    let cursor = pos;
    for (const element of bodies) {
        if (doc.body[cursor] === '\n' && cursor < segmentEnd) cursor++;
        const near = element.vertical || typeof measurer.breakLines !== 'function' ? [] : obstacles.filter(item => boxesOverlap(item.box, element));
        if (near.length) {
            const {count, lines} = wrapFit(measurer, doc, element, ctx, cursor, segmentEnd, near);
            slices[element.id] = {start: cursor, end: cursor + count, lines};
            cursor += count;
            continue;
        }
        const count = fitCount(measurer, doc, element, ctx, cursor, segmentEnd, hints?.get(element.id));
        hints?.set(element.id, count);
        slices[element.id] = {start: cursor, end: cursor + count};
        cursor += count;
    }
    return {slices, cursor};
}
const flowBodies = page => page.elements.filter(element => element.kind === 'body' && !element.hidden).sort((a, b) => a.flow - b.flow);

// 拖动环绕图片（或环绕图片旁的正文框）时只重排这一页：从这一页原来的起点排起，后面的页等松手后整份重排。
export function relayoutPage(doc, layout, pageId, {measurer, ctx = {}, hints = null}) {
    const page = doc.pages.find(item => item.id === pageId), entry = layout?.pages?.find(item => item.id === pageId);
    if (!page || !entry) return null;
    const breakAt = doc.body.indexOf(PAGE_BREAK, entry.start);
    const segmentEnd = breakAt < 0 ? doc.body.length : breakAt;
    entry.slices = flowPage(measurer, doc, flowBodies(page), ctx, entry.start, segmentEnd, hints, wrapObstacles(page)).slices;
    return entry;
}

// 排整份稿：返回每页的高度与各正文框分到的正文区间；需要时在 doc.pages 末尾补续页、去掉排空的自动续页。
// hints：框 id → 上次排到的字数（同一张排版台里跨次复用，只用来加快试排）。
export function layoutDoc(doc, {measurer, ctx = {}, makePage, hints = null}) {
    const body = doc.body, height = pageHeight(doc);
    const pages = [];
    let pos = 0, stuck = false;
    for (let index = 0; ; index++) {
        if (index >= doc.pages.length) {
            if (pos >= body.length || doc.pages.length >= MAX_PAGES || typeof makePage !== 'function') break;
            const next = makePage();
            if (!next.elements.some(element => element.kind === 'body')) break;
            doc.pages.push(next);
        }
        const page = doc.pages[index];
        // 隐藏的正文框不分正文，字流到下一个框。
        const bodies = flowBodies(page);
        const breakAt = body.indexOf(PAGE_BREAK, pos);
        const segmentEnd = breakAt < 0 ? body.length : breakAt;
        const startedAt = pos;
        let slices = {};
        if (bodies.length) {
            const flowed = flowPage(measurer, doc, bodies, ctx, pos, segmentEnd, hints, wrapObstacles(page));
            slices = flowed.slices; pos = flowed.cursor;
            if (pos >= segmentEnd && segmentEnd < body.length) pos = segmentEnd + 1;
            else if (pos === startedAt && pos < body.length) stuck = true;
        }
        pages.push({id: page.id, h: height, slices, start: startedAt,
            breakBefore: startedAt > 0 && body[startedAt - 1] === PAGE_BREAK ? startedAt - 1 : -1});
        if (stuck) break;
    }
    // 去掉末尾没分到正文的自动续页。
    while (doc.pages.length > 1) {
        const last = doc.pages[doc.pages.length - 1], entry = pages.find(item => item.id === last.id);
        const empty = !entry || Object.values(entry.slices).every(slice => slice.end <= slice.start);
        if (!last.auto || !empty) break;
        doc.pages.pop();
        const at = pages.findIndex(item => item.id === last.id);
        if (at >= 0) pages.splice(at, 1);
    }
    return {pages, remaining: Math.max(0, body.length - pos), stuck};
}

// ── 导出 ───────────────────────────────────────────────────────────────────
export async function blobToDataUrl(blob) {
    if (typeof FileReader !== 'function') {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let binary = '';
        for (let at = 0; at < bytes.length; at += 8192) binary += String.fromCharCode(...bytes.subarray(at, at + 8192));
        return `data:${blob.type || 'application/octet-stream'};base64,${btoa(binary)}`;
    }
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error || new Error('读取失败'));
        reader.readAsDataURL(blob);
    });
}

function rangesIntersect(range, text) {
    if (!range) return true;
    const spans = range.split(',').map(item => item.trim().replace(/^U\+/i, '').split('-')).map(([a, b = a]) => [Number.parseInt(a.replace(/\?/g, '0'), 16), Number.parseInt(b.replace(/\?/g, 'f'), 16)]);
    for (const char of text) {
        const code = char.codePointAt(0);
        if (spans.some(([a, b]) => code >= a && code <= b)) return true;
    }
    return false;
}

// 字体库里的字体要内嵌进 SVG（SVG 图里读不到页面已注册的字体）；分片网络字体只带用得到的那几片。
export async function embedFonts(usage, {faces, fetch: fetcher = globalThis.fetch, signal}) {
    const families = new Map(), rules = [];
    let index = 0;
    for (const [id, text] of usage) {
        const list = await faces(id);
        if (!list?.length) continue;
        const family = `QmX${++index}`;
        let added = 0;
        for (const face of list) {
            if (!rangesIntersect(face.unicodeRange, text)) continue;
            try {
                const response = await fetcher(face.url, {signal, credentials: 'omit'});
                if (!response.ok) continue;
                const data = await blobToDataUrl(await response.blob());
                rules.push(`@font-face{font-family:"${family}";src:url("${data}");font-weight:${face.weight || 400};font-style:${face.style || 'normal'};${face.unicodeRange ? `unicode-range:${face.unicodeRange};` : ''}font-display:block}`);
                added++;
            } catch (error) { if (error?.name === 'AbortError') throw error; }
        }
        if (added) families.set(id, family);
    }
    return {families, css: rules.join('\n')};
}

const XHTML = 'http://www.w3.org/1999/xhtml';
export function pageSvg(document, pageNode, css, width, height) {
    const wrapper = document.createElementNS(XHTML, 'div');
    wrapper.setAttribute('style', `width:${width}px;height:${height}px;margin:0;padding:0`);
    const style = document.createElementNS(XHTML, 'style');
    style.textContent = css;
    wrapper.append(style, pageNode);
    const xml = new document.defaultView.XMLSerializer().serializeToString(wrapper);
    return `<svg xmlns="${SVG_NS}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><foreignObject x="0" y="0" width="${width}" height="${height}">${xml}</foreignObject></svg>`;
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
// 把一页的 SVG 画到画布上（用完由调用方把画布宽高置 0 释放）。
export async function svgToCanvas(document, markup, width, height, signal) {
    const view = document.defaultView;
    const image = new view.Image();
    image.decoding = 'sync';
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
    await image.decode();
    if (signal?.aborted) throw new DOMException('已停止', 'AbortError');
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d', {willReadFrequently: true});
    // SVG 里的内嵌字体在部分浏览器（Safari）第一次画时还没就绪：画一次、稍等、清掉再画。
    context.drawImage(image, 0, 0, width, height);
    await pause(120);
    if (signal?.aborted) { canvas.width = canvas.height = 0; throw new DOMException('已停止', 'AbortError'); }
    context.clearRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    return canvas;
}
export async function svgToPng(document, markup, width, height, signal) {
    const canvas = await svgToCanvas(document, markup, width, height, signal);
    try { return await canvasToPng(canvas); } finally { canvas.width = canvas.height = 0; }
}
export function canvasToPng(canvas) {
    return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('图片生成失败')), 'image/png'));
}

// 一页画成画布：有形状内模糊时，从下往上逐个先画出它下面的画面、取那一块模糊后垫进这个元素，最后整页再画一次。
// context 同 buildPage；返回的画布由调用方释放。
export async function renderPageCanvas(document, doc, page, info, context, css, {signal, blurRegion} = {}) {
    const width = PAGE_WIDTH, height = Math.round(info.h);
    const blurImages = new Map();
    const blurred = page.elements.map((element, index) => ({element, index}))
        .filter(({element}) => (element.kind === 'rect' || element.kind === 'ellipse' || element.kind === 'shape') && element.props?.blur > 0 && !element.hidden);
    for (const {element, index} of blurred) {
        if (typeof blurRegion !== 'function') break;
        const under = await svgToCanvas(document, pageSvg(document, buildPage(document, doc, page, info, {...context, blurImages, below: index}), css, width, height), width, height, signal);
        try { blurImages.set(element.id, blurRegion(document, under, element, element.props.blur)); }
        finally { under.width = under.height = 0; }
    }
    return svgToCanvas(document, pageSvg(document, buildPage(document, doc, page, info, {...context, blurImages}), css, width, height), width, height, signal);
}
