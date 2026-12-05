// 书摘成图 · 模板库：副本命名、模板记号（恢复模板样式按它找回模板里的样子）、模板文件的导出与导入（带上模板用到的图）。
// 纯数据，不碰 DOM。导入的文件一律当作不可信：先限大小与结构，图按文件头重新认类型，图的编号全部换新。
import {normalizeScheme, normalizeTemplateRecord, normalizeFxPresets, newId} from './qianmu-excerpt-doc.js';
import {parseExcerptTemplate, TEMPLATE_SOURCE_LIMIT} from './qianmu-excerpt-template.js';
import {imageIdsOf} from './qianmu-excerpt-store.js';
import {unbindImages} from './qianmu-excerpt-bind.js';
import {safeImageBlob} from '../reader/qianmu-reader-media.js';
import {parseBoundedJson, base64DecodedLength} from '../../qianmu-json-input.js';

export const TEMPLATE_FILE_TYPE = 'qianmu-excerpt-template';
export const TEMPLATE_FILE_LIMITS = Object.freeze({fileBytes: 64 * 1048576, images: 40, imageBytes: 16 * 1048576, totalImageBytes: 48 * 1048576});
const NAME_LIMIT = 40;
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
const IMAGE_ID = /^img_[\w-]{1,64}$/;

// 副本名：原名（去掉末尾的序号）后面加下一个没人用的数字，从 2 起，如「素笺 · 居中 2」。
export function nextCopyName(name, taken = []) {
    const used = new Set([...taken].map(item => String(item ?? '').trim()));
    const root = String(name ?? '').trim().replace(/\s+\d+$/, '') || '未命名模板';
    for (let n = 2; n < 10_000; n++) {
        const suffix = ` ${n}`, candidate = `${Array.from(root).slice(0, NAME_LIMIT - suffix.length).join('')}${suffix}`;
        if (!used.has(candidate)) return candidate;
    }
    return `${Array.from(root).slice(0, NAME_LIMIT - 9).join('')} ${Date.now() % 100_000_000}`;
}

// 存成模板前给每个元素一个记号：没有的、同一页里重复的（复制出来的）换一个新的。layouts：稿的各页与续页底版，或方案的 first／rest。
export function stampTemplateRefs(layouts) {
    for (const layout of layouts) {
        const seen = new Set();
        for (const element of layout?.elements || []) {
            if (!element.tpl || seen.has(element.tpl)) element.tpl = newId('k');
            seen.add(element.tpl);
        }
    }
    return layouts;
}

// 模板里这个记号的元素的样式；pageKind 是元素所在页（first／rest），先找同一种页。找不到返回 null。
export function templateStyleOf(scheme, ref, pageKind = 'first') {
    if (!scheme || !ref) return null;
    const order = pageKind === 'rest' ? [scheme.rest, scheme.first] : [scheme.first, scheme.rest];
    for (const layout of order) {
        const found = layout?.elements?.find(element => element.tpl === ref);
        if (found) return structuredClone(found.props || {});
    }
    return null;
}

// 恢复模板样式后的 props：模板里的样式（没有就是空的，即模板的类样式），旋转角照留现在的（它跟位置一起算）。
export function restoredProps(current, fromTemplate) {
    const next = isRecord(fromTemplate) ? structuredClone(fromTemplate) : {};
    delete next.rotate;
    if (current?.rotate) next.rotate = current.rotate;
    return next;
}

function bytesToBase64(bytes) {
    let binary = '';
    for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    return btoa(binary);
}
function base64ToBytes(data) {
    const binary = atob(data), bytes = new Uint8Array(binary.length);
    for (let at = 0; at < binary.length; at++) bytes[at] = binary.charCodeAt(at);
    return bytes;
}
const dimension = value => { const number = Math.round(Number(value)); return Number.isFinite(number) && number >= 1 && number <= 20000 ? number : 0; };

// 模板文件：一个 JSON，{type, version, name, group?, scheme | source, images: [{id, w, h, data(base64)}], presets?: [{id, name, effects}]}。
// template：{name, group?, scheme} 或 {name, group?, source}；getImage(id) → {blob, w, h}（本机成图图片）；
// presets：本机的效果方案，版式里有图层套用了哪个（props.fxPreset）就把那个带上。
// 返回 {blob, missing}：missing 是模板里引用了、本机却没有的图的张数（这些图框导入后是空框）。
// 版式里套用过的效果方案编号。
export function presetIdsOf(scheme) {
    const ids = new Set();
    for (const layout of [scheme?.first, scheme?.rest]) for (const element of layout?.elements || []) if (element?.props?.fxPreset) ids.add(element.props.fxPreset);
    return ids;
}
export async function packTemplateFile(template, {getImage, presets = []}) {
    const payload = {type: TEMPLATE_FILE_TYPE, version: 1, name: String(template?.name || '').slice(0, NAME_LIMIT) || '未命名模板'};
    if (template?.group) payload.group = String(template.group).slice(0, 20);
    let missing = 0;
    if (template?.scheme) {
        // 绑定的头像不内嵌：到了别的设备按那里的头像取（版式里只留绑定）。
        const scheme = unbindImages(template.scheme);
        delete scheme.modified; delete scheme.schemeId;
        stampTemplateRefs([scheme.first, scheme.rest]);
        payload.scheme = scheme;
        payload.images = [];
        for (const id of new Set(imageIdsOf(scheme))) {
            const record = await getImage(id);
            const blob = await safeImageBlob(record?.blob);
            if (!blob) { missing++; console.warn('[千幕] 导出模板：本机没有这张图，图框导出为空', id); continue; }
            payload.images.push({id, w: dimension(record.w), h: dimension(record.h), data: bytesToBase64(new Uint8Array(await blob.arrayBuffer()))});
        }
        const used = presetIdsOf(scheme), carried = normalizeFxPresets(presets).filter(preset => used.has(preset.id));
        if (carried.length) payload.presets = carried;
    } else if (typeof template?.source === 'string') payload.source = template.source;
    else throw new TypeError('模板没有内容');
    return {blob: new Blob([JSON.stringify(payload)], {type: 'application/json'}), missing};
}

// 把方案里的图编号换成 map 里的新号；map 里没有的：图框变空、用到它的蒙版形状删掉、蒙版做的页面形状回到矩形。
export function remapSchemeImages(scheme, map) {
    const next = structuredClone(scheme);
    if (next.pageShape?.mask?.id) {
        const id = map.get(next.pageShape.mask.id);
        if (id) next.pageShape.mask.id = id; else delete next.pageShape;
    }
    // 打码的图（规则本身的与各项单设的）没带进来：图去掉，样式退回模糊。
    const own = next.redact?.styles;
    for (const style of [next.redact, own?.char, own?.user, ...Object.values(own?.words || {})]) {
        if (!style?.image?.id) continue;
        const id = map.get(style.image.id);
        if (id) style.image.id = id; else { delete style.image; if (style.look === 'image') style.look = 'blur'; }
    }
    for (const layout of [next.first, next.rest]) {
        if (!layout?.elements) continue;
        layout.elements = layout.elements.filter(element => {
            if (element.image?.id) { const id = map.get(element.image.id); if (id) element.image.id = id; else element.image = null; }
            if (element.shape?.mask?.id) { const id = map.get(element.shape.mask.id); if (!id) return false; element.shape.mask.id = id; }
            return true;
        });
    }
    return next;
}

// 读模板文件。text 是文件内容：以 { 开头的按模板文件读，否则当作 .html 模板源码。
// 返回 {record, images, skipped, presets}：record 是可以存进自建模板的一条（还没有 id 与时间）；images 是要写进本机成图图片的
// [{id(新号), blob, w, h}]；skipped 是认不出、读不了的图的张数；presets 是模板带来的效果方案（规整过）。不合规时抛出能照着改的一句话。
export async function readTemplateFile(text, {limits = TEMPLATE_FILE_LIMITS} = {}) {
    if (typeof text !== 'string' || !text.trim()) throw new Error('模板文件是空的');
    if (!text.trimStart().startsWith('{')) {
        if (text.length > TEMPLATE_SOURCE_LIMIT) throw new Error('模板超过 200KB');
        const parsed = parseExcerptTemplate(text);
        if (!parsed.ok) throw new Error(parsed.error);
        return {record: {source: text}, images: [], skipped: 0};
    }
    const payload = parseBoundedJson(text, {maxBytes: limits.fileBytes, maxDepth: 40, maxNodes: 400_000, label: '模板文件'});
    if (!isRecord(payload) || payload.type !== TEMPLATE_FILE_TYPE || payload.version !== 1) throw new Error('不是千幕书摘模板文件');
    const name = typeof payload.name === 'string' ? payload.name.trim().slice(0, NAME_LIMIT) : '';
    const group = typeof payload.group === 'string' ? payload.group.trim().slice(0, 20) : '';
    if (typeof payload.source === 'string' && payload.scheme === undefined) {
        const record = normalizeTemplateRecord({source: payload.source, ...(group ? {group} : {})});
        if (!record) throw new Error(parseExcerptTemplate(payload.source).error || '模板源码无效');
        return {record: {source: record.source, ...(record.group ? {group: record.group} : {})}, images: [], skipped: 0};
    }
    const scheme = normalizeScheme(payload.scheme);
    if (!scheme || payload.source !== undefined) throw new Error('模板文件里的版式无效');
    const list = payload.images === undefined ? [] : payload.images;
    if (!Array.isArray(list)) throw new Error('模板文件里的图无效');
    if (list.length > limits.images) throw new Error(`模板文件里的图超过 ${limits.images} 张`);
    const wanted = new Set(imageIdsOf(scheme)), map = new Map(), images = [], seen = new Set();
    let total = 0, skipped = 0;
    for (const item of list) {
        if (!isRecord(item) || typeof item.id !== 'string' || !IMAGE_ID.test(item.id) || seen.has(item.id)) throw new Error('模板文件里的图无效');
        seen.add(item.id);
        if (!wanted.has(item.id)) continue;      // 版式里没用到的图不收
        const size = base64DecodedLength(item.data, {maxEncodedBytes: Math.ceil(limits.imageBytes / 3) * 4 + 4, maxBytes: limits.imageBytes});
        total += size;
        if (total > limits.totalImageBytes) throw new Error('模板文件里的图太大');
        const blob = await safeImageBlob(new Blob([base64ToBytes(item.data)]));
        if (!blob) { skipped++; console.warn('[千幕] 导入模板：认不出的图没收', item.id); continue; }
        const id = newId('img');
        map.set(item.id, id);
        images.push({id, blob, w: dimension(item.w), h: dimension(item.h)});
    }
    skipped += [...wanted].filter(id => !seen.has(id)).length;
    const remapped = normalizeScheme(remapSchemeImages(scheme, map));
    if (!remapped) throw new Error('模板文件里的版式无效');
    stampTemplateRefs([remapped.first, remapped.rest]);
    const record = normalizeTemplateRecord({name: name || remapped.name, scheme: remapped, ...(group ? {group} : {})});
    if (!record) throw new Error('模板文件里的版式无效');
    const presets = payload.presets === undefined ? [] : normalizeFxPresets(Array.isArray(payload.presets) ? payload.presets.slice(0, 30) : []);
    return {record: {name: record.name, scheme: record.scheme, ...(record.group ? {group: record.group} : {})}, images, skipped, presets};
}
