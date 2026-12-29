import {createTextCollectionOwner} from '../../qianmu-text-collection-owner.js?v=1.59.425';
import {createTextCollectionFloor} from './qianmu-text-collection-floor.js?v=1.59.419';
import {textCollectionFloorSources, textCollectionChatId, collectionSourceKey} from './qianmu-text-collection-source.js';
import {floorProseText, isCharacterFloor} from '../prose/qianmu-prose-floor-entries.js?v=1.59.440';
import {applyTextCollectionTagRules, normalizeTextCollectionTagRules, textCollectionPlainText} from './qianmu-text-collection-markup.js';
import {TEXT_COLLECTION_RAW_LIMIT} from '../../qianmu-text-collection.js';

// This is the entire ST seam: existing host events call refresh/handleClick.
// No mutation observer, settings save, message mutation or render replacement.
export function createTextCollectionHost(options) {
    const window = options.window || options.document?.defaultView || globalThis.window;
    let root = null, owner = null, floor = null, chat = null, metadata = null, location = null, disposed = false, warmed = false;
    const live = () => !disposed && options.isCurrent() === true;
    // 正文收藏的启用开关（账户设置）。关着时楼层上不放星标、也不预读收藏；收藏面板照常能开。
    const enabled = () => { try { return options.collectionEnabled?.read?.() !== false; } catch { return true; } };
    const collectionEnabled = Object.freeze({read: enabled, write: value => {
        options.collectionEnabled?.write?.(value === true);
        if (root && live()) refresh(root);
    }});
    // 正文收藏自己的标签规则（与取材分开存）：只作用在「全文」收藏的楼层原文上。
    const collectionTagRules = Object.freeze({
        read: () => normalizeTextCollectionTagRules(options.collectionTagRules?.read?.()),
        write: value => { options.collectionTagRules?.write?.(normalizeTextCollectionTagRules(value)); },
    });
    // 原文交给 ST 自己的格式化（与楼层同一套正则、Markdown 与净化）。第 0 层不传楼层号：ST 会在那里改写 chat[0]。
    function formatRaw(raw, {charName = '', source = null, floor} = {}) {
        const context = options.getContext?.();
        if (typeof context?.messageFormatting !== 'function') return null;
        const at = floor !== undefined ? floor : locateFloor()(source);
        return context.messageFormatting(raw, charName, false, false, Number.isSafeInteger(at) && at > 0 ? at : undefined);
    }
    // 「全文」：当前这一页回复的原文（message.mes）按标签规则处理后保留标记；纯文本由格式化结果去掉标签得到。
    function fullCapture(message, context, charName) {
        const raw = applyTextCollectionTagRules(typeof message.mes === 'string' ? message.mes : '', collectionTagRules.read());
        if (!raw.trim() || raw.length > TEXT_COLLECTION_RAW_LIMIT) return null;
        let html = null;
        try { html = formatRaw(raw, {charName, floor: Array.isArray(context.chat) ? context.chat.indexOf(message) : undefined}); }
        catch (error) { console.warn('[Qianmu] Collection formatting failed', error); }
        const text = textCollectionPlainText(typeof html === 'string' ? html : raw);
        return text.trim() ? {text, raw} : null;
    }
    function typography(parent) {
        if (!parent) return;
        const doc = parent.ownerDocument, prose = root?.querySelector('.sd-prose-run') || root?.querySelector('.mes_text');
        const style = doc.defaultView.getComputedStyle(prose || doc.body);
        const layout = doc.body.classList.contains('sd-prose-layout');
        const set = (key, value) => { if (value) parent.style.setProperty(key, value); else parent.style.removeProperty(key); };
        set('--qm-prose-font', style.fontFamily);
        set('--qm-prose-size', layout && style.getPropertyValue('--sd-prose-font-size') || style.fontSize);
        set('--qm-prose-letter-spacing', layout && style.getPropertyValue('--sd-prose-letter-spacing') || style.letterSpacing);
        set('--qm-prose-line-height', layout && style.getPropertyValue('--sd-prose-line-height') || style.lineHeight);
        const paragraph = prose?.querySelector('p');
        set('--qm-prose-paragraph-gap', layout && style.getPropertyValue('--sd-prose-paragraph-gap')
            || paragraph && doc.defaultView.getComputedStyle(paragraph).marginBottom || '1em');
    }
    // 收藏条目的楼层：只认当前打开的聊天。来源标识里带着聊天文件的身份与完整性标记，别的聊天、聊天外、
    // 文件被替换或那一层已删除时都对不上，返回 null。每次调用现算一张表，不缓存。
    function locateFloor() {
        const floors = new Map();
        if (live()) {
            const context = options.getContext() || {}, chat = Array.isArray(context.chat) ? context.chat : [];
            const sources = textCollectionFloorSources(context);
            chat.forEach((message, index) => {
                const key = collectionSourceKey(sources.get(message));
                if (key !== null) floors.set(key, index);
            });
        }
        return source => floors.get(collectionSourceKey(source)) ?? null;
    }
    function ensure() {
        if (!live()) return null;
        if (owner?.disposed) { floor?.dispose(); floor = null; owner = null; warmed = false; }
        if (owner) return owner;
        // 收藏列表把当前聊天的条目排在前面。
        const currentChat = () => live() ? textCollectionChatId(options.getContext()) : null;
        owner = createTextCollectionOwner({...options, typography, locateFloor, currentChat, collectionEnabled, collectionTagRules, formatRaw,
            onPreview: links => { if (live() && enabled()) floor?.updateLinks(links, true); },
            onChange: () => { if (live() && enabled()) floor?.updateLinks(owner.floorItems()); }});
        floor = createTextCollectionFloor({getContext: options.getContext, getSourceMap: textCollectionFloorSources,
            getItems: () => owner?.floorItems() || [], applyIcons: options.applyIcons,
            onError: () => options.notify?.('收藏未能完成，请重试。', 'warning'),
            onToggle: ({message, element, source}) => {
                const context = options.getContext(), messages = context.chat, text = message.mes, swipe = message.swipe_id;
                const input = {text: floorProseText(element.querySelector('.mes_text')), ...options.names(), source};
                const full = fullCapture(message, context, input.charName);
                if (full) input.full = full;
                const valid = () => live() && options.getContext().chat === messages && messages.includes(message)
                    && message.mes === text && message.swipe_id === swipe && root?.contains(element)
                    && collectionSourceKey(textCollectionFloorSources(options.getContext()).get(message)) === collectionSourceKey(source);
                return owner.toggle(input, valid);
            },
        });
        return owner;
    }
    // 选字浮钮的「收藏」：只在楼层上能放心形的地方（收藏已启用、当前聊天的角色楼层）。
    function floorOf(element) {
        const id = element?.getAttribute?.('mesid'), context = options.getContext?.();
        const message = /^(0|[1-9]\d*)$/.test(id ?? '') ? context?.chat?.[Number(id)] : null;
        return message && root?.contains(element) && isCharacterFloor(element, message) ? {context, message} : null;
    }
    const canCollect = element => live() && enabled() && !!floorOf(element);
    async function collectSelection(element, text, excerpt = false) {
        const found = canCollect(element) ? floorOf(element) : null;
        if (!found || typeof text !== 'string' || !text.trim()) return false;
        const {context, message} = found, messages = context.chat, mes = message.mes, swipe = message.swipe_id;
        const source = textCollectionFloorSources(context).get(message) ?? null;
        const valid = () => canCollect(element) && options.getContext().chat === messages && messages.includes(message)
            && message.mes === mes && message.swipe_id === swipe && root?.contains(element);
        const input = {text, ...options.names(), source};
        return excerpt ? ensure()?.openExcerpt(input, valid) : ensure()?.collectNow(input, valid) ?? false;
    }
    function refresh(nextRoot) {
        if (!live()) return;
        root = nextRoot;
        const current = ensure(), context = options.getContext();
        const nextLocation = JSON.stringify([context.chatId, context.characterId, context.groupId]);
        if (chat !== context.chat || metadata !== context.chatMetadata || location !== nextLocation) {
            current.chatChanged(); chat = context.chat; metadata = context.chatMetadata; location = nextLocation;
        }
        if (!enabled()) { floor.refresh(null); return; }
        floor.refresh(root);
        if (!warmed && root?.querySelector('.mes')) { warmed = true; void current.warm(); }
    }
    function dispose() {
        if (disposed) return;
        disposed = true; floor?.dispose(); owner?.dispose(); root = null; floor = null; owner = null;
        window?.removeEventListener?.('pageshow', shown);
    }
    function shown() { if (root && live()) refresh(root); }
    window?.addEventListener?.('pageshow', shown);
    async function transfer(method, argument, button) {
        if (button?.disabled) return {status: 'cancelled'};
        if (button) button.disabled = true;
        try { return await ensure()?.[method](argument); }
        catch (error) { if (live()) options.notify?.(error?.message || '收藏操作未完成，请重试。', 'warning'); return {status: 'failed'}; }
        finally { if (button?.isConnected) button.disabled = false; }
    }
    // 书摘成图「插入摘录」：只读当前账户的收藏（没读过就读一次）与当前聊天的楼层对照，不写任何东西。
    async function excerptCollection() {
        const current = ensure();
        if (!current || !await current.warm()) return null;
        const state = current.state();
        return state?.loaded ? {state, locate: locateFloor()} : null;
    }
    return Object.freeze({refresh, canCollect, collectSelection, handleClick: event => live() && enabled() && !!floor?.handleClick(event),
        open: () => ensure()?.open() ?? Promise.resolve(false), dispose, excerptCollection,
        exportBackup: button => transfer('exportBackup', undefined, button),
        importBackup: (file, button) => transfer('importBackup', file, button),
        clear: config => ensure()?.clear(config), summary: valid => ensure()?.summary(valid),
        get busy() { return owner?.busy === true; }});
}
