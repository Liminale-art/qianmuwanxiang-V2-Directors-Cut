// 书摘成图 · 插入摘录的来源：正文收藏（按文件夹、搜索，沿用收藏自己的筛选）与伴读这本书的划线、笔记。
// 只读现成的收藏与笔记，不另存一份；段落按收藏「选段」同一种分法（空行分段）。
import {filterTextCollectionItems} from '../text-collection/qianmu-text-collection-organization.js';
import {textCollectionParagraphRanges} from '../text-collection/qianmu-text-collection-markup.js';
import {normalizeOrigin} from './qianmu-excerpt-bind.js';

export function excerptParagraphs(text) {
    const value = String(text ?? '');
    return textCollectionParagraphRanges(value).map(range => value.slice(range.start, range.end).trim()).filter(Boolean);
}
const oneLine = text => String(text ?? '').replace(/\s+/g, ' ').trim();
const headOf = text => Array.from(oneLine(text)).slice(0, 18).join('');
const dateOf = value => { const at = Date.parse(value || ''); return Number.isFinite(at) ? new Date(at).toLocaleDateString('zh-CN') : ''; };

// 收藏条目的出处：楼层在当前聊天里对得上时，说话的角色与头像按那一层（群聊是那一位）；否则按收藏时记的角色名找角色卡。
export function collectionOrigin(item, {floor = null, context = null} = {}) {
    const chat = Array.isArray(context?.chat) ? context.chat : [];
    const message = Number.isSafeInteger(floor) && floor >= 0 ? chat[floor] : null;
    const speaker = message && !message.is_user && typeof message.name === 'string' ? message.name : '';
    const characters = Array.isArray(context?.characters) ? context.characters : [];
    let avatar = '';
    if (message && !message.is_user) {
        avatar = typeof message.original_avatar === 'string' && message.original_avatar ? message.original_avatar
            : context?.groupId ? '' : characters[context?.characterId]?.avatar || '';
    }
    const name = speaker || item.charName || '';
    if (!avatar && name) avatar = characters.find(character => character?.name === name)?.avatar || '';
    let sentAt = '';
    try { const parsed = JSON.parse(item.source?.messageId || 'null'); sentAt = Array.isArray(parsed) && typeof parsed[1] === 'string' ? parsed[1] : ''; }
    catch (error) { console.warn('[千幕] 插入摘录：收藏的来源标识读不出时刻', item.id, error); }
    return normalizeOrigin({id: item.id, kind: 'collection', title: headOf(item.text), char: name, user: item.userName, avatar,
        floor: Number.isSafeInteger(floor) ? floor : null, chat: item.source?.chatId || '', sentAt, createdAt: item.createdAt});
}

// 来源的统一样子（排版台只认这个）：{key, label, load() → {folders: [{id, name}], list(query, folderId) → [条目]}}。
// 条目：{id, title, preview, paragraphs, origin}。read() → {state 收藏的当前状态, locate 楼层查找}，读不到时返回 null。
export function collectionExcerptSource({read, context = () => globalThis.SillyTavern?.getContext?.() || null}) {
    return Object.freeze({key: 'collection', label: '收藏', async load() {
        const got = await read();
        const state = got?.state;
        if (!state?.loaded) throw new Error('收藏读不出');
        const locate = typeof got.locate === 'function' ? got.locate : () => null;
        const host = context();
        const entry = item => {
            let floor = null;
            try { floor = locate(item.source); } catch (error) { console.warn('[千幕] 插入摘录：楼层对不上', item.id, error); }
            return {id: item.id, title: `${item.charName || '未命名角色'} · ${dateOf(item.createdAt)}`, preview: oneLine(item.text),
                paragraphs: excerptParagraphs(item.text), origin: collectionOrigin(item, {floor: Number.isSafeInteger(floor) ? floor : null, context: host})};
        };
        const folders = (state.organization?.folders || []).map(folder => ({id: folder.id, name: folder.name}));
        return {folders, list: (query = '', folderId = null) => filterTextCollectionItems(state, {query, folderId}).map(entry)};
    }});
}

// 伴读这条划线的出处。ctx：{book, author, char 书友, user, avatar 书友的头像文件, chapterTitle(章序号)}。
export function readerOrigin(note, ctx = {}) {
    return normalizeOrigin({id: String(note?.id || ''), kind: 'reader', title: headOf(note?.text), char: ctx.char, user: ctx.user, avatar: ctx.avatar,
        book: ctx.book, author: ctx.author, chapter: Number.isInteger(note?.ch) ? ctx.chapterTitle?.(note.ch) || '' : '',
        sentAt: Number(note?.at) ? new Date(Number(note.at)).toISOString() : ''});
}
function noteSource(key, label, notes, ctx, textOf) {
    const items = notes.filter(note => note?.kind === 'highlight' && oneLine(textOf(note))).map(note => {
        const origin = readerOrigin(note, ctx);
        return origin && {id: note.id, title: key === 'notes' ? headOf(note.text) : origin.chapter || ctx.book || '', preview: oneLine(textOf(note)),
            paragraphs: excerptParagraphs(textOf(note)), origin};
    }).filter(Boolean);
    return Object.freeze({key, label, async load() {
        return {folders: [], list: (query = '') => {
            const needle = oneLine(query).toLocaleLowerCase();
            return needle ? items.filter(item => `${item.title} ${item.preview}`.toLocaleLowerCase().includes(needle)) : items;
        }};
    }});
}
// 从伴读打开时：这条划线的出处，插入摘录可选的来源（收藏、这本书的划线、笔记），以及「批注」元素可选的批注（有批注的划线，原文与批注成对）。
// annotation 是这条划线的编号：它有批注时，新加的批注元素默认就是它。collection() 同收藏来源的 read。
export function readerExcerptInput(note, notes, ctx, collection) {
    const list = Array.isArray(notes) ? notes : [];
    const sources = [noteSource('marks', '划线', list, ctx, item => item.text), noteSource('notes', '笔记', list, ctx, item => item.annotation)];
    if (typeof collection === 'function') sources.unshift(collectionExcerptSource({read: collection}));
    const annotations = list.filter(item => item?.kind === 'highlight' && oneLine(item.annotation)).map(item => ({id: String(item.id || ''), quote: String(item.text || ''), note: String(item.annotation || '')}));
    return {origin: readerOrigin(note, ctx), sources, annotations, annotation: String(note?.id || '')};
}
