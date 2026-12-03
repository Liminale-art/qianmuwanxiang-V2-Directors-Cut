// 书摘成图 · 来源与绑定：插入的摘录记着它的出处（origin），文本框与头像框可以绑定到出处上。
// 纯数据，不碰 DOM。模板（方案、自建模板、模板文件）里存的是绑定本身，套到别的摘录上时按新的出处重新取值。
import {excerptFields, resolveFields} from './qianmu-excerpt-template.js';
import {remapSpans} from './qianmu-excerpt-spans.js';

const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
const short = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const ORIGIN_ID = /^[\w:.-]{1,80}$/;
export const ORIGIN_LIMIT = 20;

// 头像文件名（ST 角色卡或人设的头像文件）：只认文件名，不带路径。
export function normalizeAvatarFile(value) {
    const file = short(value, 200);
    return file && !/[\\/]|^\.\.?$|[\u0000-\u001f]/.test(file) ? file : '';
}

// 一段摘录的出处。kind：collection 正文收藏／reader 伴读。楼层只在插入时那个聊天里对得上，记下来不再重算。
export function normalizeOrigin(raw) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || !ORIGIN_ID.test(raw.id)) return null;
    const origin = {id: raw.id, kind: raw.kind === 'reader' ? 'reader' : 'collection'};
    for (const [key, limit] of [['title', 40], ['char', 40], ['user', 40], ['chat', 200], ['sentAt', 60], ['createdAt', 60], ['book', 80], ['author', 60], ['chapter', 80]]) {
        const value = short(raw[key], limit);
        if (value) origin[key] = value;
    }
    const avatar = normalizeAvatarFile(raw.avatar);
    if (avatar) origin.avatar = avatar;
    if (Number.isSafeInteger(raw.floor) && raw.floor >= 0) origin.floor = raw.floor;
    return origin;
}
export function normalizeOrigins(raw) {
    const seen = new Set();
    return (Array.isArray(raw) ? raw : []).map(normalizeOrigin).filter(item => item && !seen.has(item.id) && seen.add(item.id)).slice(0, ORIGIN_LIMIT);
}

// 文本框能绑定的字段（与模板占位同名）。
export const BIND_FIELDS = Object.freeze([['char', '角色名'], ['user', '用户名'], ['book', '书名'], ['chapter', '章节'], ['floor', '楼层'], ['date', '日期']]);
const FIELD_SET = new Set(BIND_FIELDS.map(([key]) => key));
export const bindToken = field => `{{${field}}}`;
// 头像：char 这条摘录的角色（群聊是说话的那位）、user 当前用户人设、pick 选定的一个角色或人设（file 是它的头像文件，kind: 'user' 时是人设）。
const AVATAR_KINDS = new Set(['char', 'user', 'pick']);
// 文本框的绑定 {field, from?}；from 是插入的某段摘录的出处编号，没写就是这张稿本来的那条摘录。
export function normalizeTextBind(raw) {
    if (!isRecord(raw) || !FIELD_SET.has(raw.field)) return null;
    const bind = {field: raw.field};
    if (typeof raw.from === 'string' && ORIGIN_ID.test(raw.from)) bind.from = raw.from;
    return bind;
}
// 图片框、背景图的头像绑定 {avatar, file?, name?, from?}。
export function normalizeAvatarBind(raw) {
    if (!isRecord(raw) || !AVATAR_KINDS.has(raw.avatar)) return null;
    const bind = {avatar: raw.avatar};
    if (raw.avatar === 'pick') {
        const file = normalizeAvatarFile(raw.file);
        if (!file) return null;
        bind.file = file;
        if (raw.kind === 'user') bind.kind = 'user';   // 任选的是人设头像（没写＝角色头像）
        const name = short(raw.name, 40);
        if (name) bind.name = name;
    }
    if (raw.avatar === 'char' && typeof raw.from === 'string' && ORIGIN_ID.test(raw.from)) bind.from = raw.from;
    return bind;
}

function layoutsOf(doc) { return [...(doc?.pages || []), doc?.restLayout, doc?.first, doc?.rest].filter(Boolean); }
// 稿里所有插入过的摘录出处（按编号）。
export function originsOf(doc) {
    const map = new Map();
    for (const layout of layoutsOf(doc)) for (const element of layout.elements || []) {
        for (const origin of element.origins || []) if (!map.has(origin.id)) map.set(origin.id, origin);
    }
    return map;
}
export function originFields(origin) {
    return excerptFields({charName: origin?.char, userName: origin?.user, floor: Number.isSafeInteger(origin?.floor) ? origin.floor : null,
        sentAt: origin?.sentAt, createdAt: origin?.createdAt, book: origin?.book, author: origin?.author, chapter: origin?.chapter});
}
// 绑定文本框按出处重新取值：from 对得上稿里的某段摘录就用它的字段，否则用这张稿本来的字段（doc.fields）。返回改了几处。
export function refreshTextBindings(doc) {
    const origins = originsOf(doc);
    let count = 0;
    for (const layout of layoutsOf(doc)) for (const element of layout.elements || []) {
        if (element.kind !== 'text' || !element.bind) continue;
        const origin = element.bind.from ? origins.get(element.bind.from) : null;
        const text = resolveFields(bindToken(element.bind.field), origin ? originFields(origin) : doc.fields || {});
        element.src = bindToken(element.bind.field);
        if (element.text !== text) {
            // 局部样式按前后两段字的差别挪过去（整段都加粗的，换了名字照样整段加粗）。
            if (element.spans) { const spans = remapSpans(element.spans, element.text, text); if (spans.length) element.spans = spans; else delete element.spans; }
            element.text = text; count++;
        }
    }
    return count;
}
// 头像绑定要的那张头像：{kind: 'char'|'user', file}；缺了（没有人设头像、这条摘录的角色认不出）返回 null。
// main：这张稿本来那条摘录的出处；host.charFile(origin)：按出处找角色头像文件；persona：当前人设的头像文件。
export function avatarTarget(bind, {origins = new Map(), main = null, persona = '', charFile = () => ''} = {}) {
    if (!bind) return null;
    if (bind.avatar === 'user') return persona ? {kind: 'user', file: persona} : null;
    if (bind.avatar === 'pick') return bind.file ? {kind: bind.kind === 'user' ? 'user' : 'char', file: bind.file} : null;
    const origin = (bind.from && origins.get(bind.from)) || main;
    const file = origin ? normalizeAvatarFile(origin.avatar) || normalizeAvatarFile(charFile(origin)) : '';
    return file ? {kind: 'char', file} : null;
}
// 绑定头像在本机成图图片里的编号：同一张头像总是同一个号（换了摘录就换号，不必清旧的，整理时按引用留）。
export function avatarImageId({kind, file}) {
    let hash = 2166136261;
    for (const char of `${kind}\u0000${file}`) { hash ^= char.codePointAt(0); hash = Math.imul(hash, 16777619) >>> 0; }
    return `img_av_${kind}_${hash.toString(36)}`;
}
// 导出模板文件前：绑定的头像不内嵌（到了别的设备按那里的头像取），图框（含背景图层）只留绑定。
export function unbindImages(scheme) {
    const next = structuredClone(scheme);
    for (const layout of layoutsOf(next)) for (const element of layout.elements || []) if (element.kind === 'image' && element.bind) element.image = null;
    return next;
}
// 绑定下拉里列哪些字段：只列取得到值的（正文收藏没有书名、章节，楼层对不上就没有楼层）；现在绑着的那项总列着。
// 绑着某段插入的摘录时看那一段；绑着原摘录时看这张稿本来的字段；还没绑时原摘录与插入的各段有一处有值就列。
export function bindFieldOptions(doc, bind = null) {
    const origins = originsOf(doc), sets = [];
    const has = fields => key => String(fields?.[key] ?? '').trim() !== '';
    if (bind?.from && origins.has(bind.from)) sets.push(has(originFields(origins.get(bind.from))));
    else {
        sets.push(has(doc?.fields || {}));
        if (!bind) for (const origin of origins.values()) sets.push(has(originFields(origin)));
    }
    return BIND_FIELDS.filter(([key]) => key === bind?.field || sets.some(test => test(key)));
}
// 出处在下拉里的名字：角色（或书名）＋那段话的开头。
export function originLabel(origin) {
    const who = origin.kind === 'reader' ? [origin.book, origin.chapter].filter(Boolean).join(' · ') : [origin.char, Number.isSafeInteger(origin.floor) ? `#${origin.floor}` : ''].filter(Boolean).join(' ');
    return [who, origin.title].filter(Boolean).join('：') || origin.id;
}
