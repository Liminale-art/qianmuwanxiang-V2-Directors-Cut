// 聊天工具包 · 排版 · 打码：聊天正文（.mes_text）里的角色名、用户名（各自开关）与自定义的词按选的样式遮起来。
// 只改页面上画出来的样子，聊天记录、复制、发给模型的都是原文；关掉就把遮罩拿掉。样式与书摘成图同一套（features/redact/qianmu-redact-core.js）。
// 设置存在 settings.chatRedact：{on, rule, schemes:[{id, name, rule}], images:{rimg_…: 地址}}（本地选的图压小存成 data: 地址，链接原样存）。
import {normalizeRedactRule, sortTerms, compileRedaction, markRedaction, redactVars, usesArt, redactArtUrl, REDACT_LOOKS,
    redactVariants, REDACT_WORD_LIMIT, REDACT_LABELS, REDACT_CSS} from '../redact/qianmu-redact-core.js';

const IMAGE_ID = /^rimg_[\w-]{1,40}$/;
const SCHEME_LIMIT = 30, IMAGE_LIMIT = 12, IMAGE_EDGE = 480, NAME_MAX = 30;
const STYLE_ID = 'qm-chat-redact-style';
const SKIP = 'pre, code, script, style, textarea, input, select, .qm-rd';
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
export const normalizeChatRule = raw => normalizeRedactRule(raw, {imageId: IMAGE_ID});
const DEFAULT_RULE = Object.freeze({char: true, user: true, words: [], look: 'blur'});
const newId = prefix => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const isImageSrc = value => typeof value === 'string' && (/^data:image\/(png|jpeg|webp|gif);base64,[\w+/=]+$/.test(value) && value.length < 1_500_000 || /^https?:\/\/[^\s"'()\\]+$/i.test(value));

export function normalizeChatRedact(raw) {
    const value = isRecord(raw) ? raw : {};
    const images = {};
    for (const [id, src] of Object.entries(isRecord(value.images) ? value.images : {})) if (IMAGE_ID.test(id) && isImageSrc(src) && Object.keys(images).length < IMAGE_LIMIT) images[id] = src;
    const schemes = [], seen = new Set();
    for (const item of Array.isArray(value.schemes) ? value.schemes : []) {
        const rule = normalizeChatRule(item?.rule), name = typeof item?.name === 'string' ? item.name.trim().slice(0, NAME_MAX) : '';
        const id = typeof item?.id === 'string' && /^rs_[\w-]{1,40}$/.test(item.id) ? item.id : '';
        if (!rule || !name || !id || seen.has(id) || schemes.length >= SCHEME_LIMIT) continue;
        seen.add(id); schemes.push({id, name, rule});
    }
    return {on: value.on === true, rule: normalizeChatRule(value.rule) || {...DEFAULT_RULE, words: []}, schemes, images};
}
// 图片只留规则与方案里还用着的。
function pruneImages(state) {
    const used = new Set([state.rule, ...state.schemes.map(item => item.rule)].map(rule => rule.image?.id).filter(Boolean));
    for (const id of Object.keys(state.images)) if (!used.has(id)) delete state.images[id];
}
const sameRule = (a, b) => JSON.stringify(normalizeChatRule(a)) === JSON.stringify(normalizeChatRule(b));

// 这个聊天里要遮的名字：角色名是当前角色与聊天里各角色楼层的名字（群聊里每位），用户名是当前人设与用户楼层的名字。
export function chatTerms(rule, context) {
    if (!rule) return [];
    const chat = Array.isArray(context?.chat) ? context.chat : [], entries = [];
    const add = (term, kind) => entries.push({term, label: REDACT_LABELS[kind]});
    if (rule.char) { add(context?.name2, 'char'); for (const message of chat) if (!message?.is_user && !message?.is_system) add(message?.name, 'char'); }
    if (rule.user) { add(context?.name1, 'user'); for (const message of chat) if (message?.is_user) add(message?.name, 'user'); }
    for (const word of rule.words || []) add(word, 'word');
    return sortTerms(entries);
}

// 页面上的样式（只在聊天里用，书摘成图在自己的影子根里另有一份）。
const VIEW_CSS = `
#story-director-floor-nav .sd-prose-checks .qm-cr-check{position:relative;padding-right:4px}
#story-director-floor-nav .qm-cr-open{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;width:28px;height:28px;margin-left:auto;padding:0;border:0;border-radius:999px;background:transparent;color:var(--sd-muted);cursor:pointer}
#story-director-floor-nav .qm-cr-open:hover{background:var(--sd-glass-weak);color:var(--sd-text)}
#story-director-floor-nav .qm-cr-open i{font-size:12px}
#story-director-floor-nav .sd-floor-panel.qm-cr-open-page{height:var(--qm-cr-lock-h,auto)}
#story-director-floor-nav .sd-floor-panel.qm-cr-open-page>:is(header,.sd-floor-tabs){display:none}
#story-director-floor-nav .sd-floor-panel.qm-cr-open-page>[data-floor-view="layout"]{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:none}
#story-director-floor-nav .sd-floor-panel.qm-cr-open-page>[data-floor-view="layout"]>:not(.qm-cr-page){display:none!important}
#story-director-floor-nav .qm-cr-page{display:flex;flex-direction:column;gap:10px;min-width:0;animation:qm-ring-sub-in .22s ease-out}
#story-director-floor-nav .qm-cr-card{display:flex;flex-direction:column;gap:8px;min-width:0;padding:var(--qm-floor-card-pad,11px);border:1px solid var(--sd-hairline);border-radius:var(--qm-card-radius,13px);background:var(--sd-card)}
#story-director-floor-nav[data-qm-theme] .qm-cr-card{background:var(--qm-skin-material,var(--sd-card))!important;border-color:var(--qm-line,var(--sd-hairline))!important}
#story-director-floor-nav .qm-cr-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}
#story-director-floor-nav .qm-cr-label{flex:0 0 3.2em;color:var(--sd-muted);font-size:var(--qm-type-caption)}
#story-director-floor-nav .qm-cr-btn{min-height:32px;padding:0 12px;border:1px solid var(--sd-border);border-radius:999px;background:var(--sd-glass-weak);color:var(--sd-text);font-size:var(--qm-type-body);cursor:pointer;white-space:nowrap}
#story-director-floor-nav .qm-cr-btn[aria-pressed="true"]{border-color:var(--sd-primary);color:var(--sd-primary);font-weight:600}
#story-director-floor-nav .qm-cr-row>:is(select,input){flex:1 1 8em;box-sizing:border-box;min-width:0;min-height:32px;padding:5px 10px;border:1px solid var(--sd-border);border-radius:var(--qm-button-radius,8px);background:var(--sd-input-bg);color:var(--sd-text);font:inherit;font-size:var(--qm-type-body)}
#story-director-floor-nav .qm-cr-chip{display:inline-flex;align-items:center;gap:2px;height:26px;padding:0 2px 0 10px;border-radius:13px;background:var(--sd-glass-weak);color:var(--sd-text);font-size:var(--qm-type-caption)}
#story-director-floor-nav .qm-cr-chip button{width:22px;height:22px;padding:0;border:0;border-radius:11px;background:transparent;color:var(--sd-muted);cursor:pointer}
#story-director-floor-nav .qm-cr-seg{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);flex:1 1 100%;gap:3px;padding:3px;border:1px solid var(--sd-hairline);border-radius:999px;background:var(--sd-glass-weak)}
#story-director-floor-nav .qm-cr-seg button{min-height:28px;padding:0 6px;border:0;border-radius:999px;background:transparent;color:var(--sd-muted);font-size:var(--qm-type-caption);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}
#story-director-floor-nav .qm-cr-seg button[aria-pressed="true"]{background:var(--sd-card);color:var(--sd-text);font-weight:600;box-shadow:0 1px 3px rgba(0,0,0,.08)}
#story-director-floor-nav .qm-cr-art{display:grid;grid-template-columns:repeat(auto-fill,minmax(54px,1fr));gap:5px;flex:1 1 100%}
#story-director-floor-nav .qm-cr-art button{display:flex;align-items:center;justify-content:center;height:36px;padding:3px;border:1px solid var(--sd-hairline);border-radius:8px;background:var(--sd-glass-weak);cursor:pointer}
#story-director-floor-nav .qm-cr-art button[aria-pressed="true"]{border-color:var(--sd-primary);box-shadow:inset 0 0 0 1px var(--sd-primary)}
#story-director-floor-nav .qm-cr-art img{display:block;max-width:100%;max-height:100%;object-fit:contain;pointer-events:none}
#story-director-floor-nav .qm-cr-preview{padding:10px 12px;border-radius:10px;background:var(--sd-input-bg);color:var(--sd-text);font-size:calc(var(--qm-type-body,13px) + 2px);line-height:1.8;overflow-wrap:anywhere}
#story-director-floor-nav .qm-cr-schemes{display:flex;flex-direction:column;min-width:0;border:1px solid var(--sd-hairline);border-radius:10px;overflow:hidden}
#story-director-floor-nav .qm-cr-scheme{display:flex;align-items:center;gap:2px;min-width:0;border-top:1px solid var(--sd-hairline)}
#story-director-floor-nav .qm-cr-scheme:first-child{border-top:0}
#story-director-floor-nav .qm-cr-scheme>button:first-child{flex:1 1 auto;min-width:0;min-height:38px;padding:0 12px;border:0;background:transparent;color:var(--sd-text);font-size:var(--qm-type-body);text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}
#story-director-floor-nav .qm-cr-scheme.is-current>button:first-child{color:var(--sd-primary);font-weight:600}
#story-director-floor-nav .qm-cr-scheme>input{flex:1 1 auto;min-width:0;margin:4px 6px;min-height:30px;padding:3px 8px;border:1px solid var(--sd-border);border-radius:8px;background:var(--sd-input-bg);color:var(--sd-text);font:inherit}
#story-director-floor-nav .qm-cr-scheme>.qm-ring-iconbtn{width:30px;height:30px;margin-right:4px;border:0;background:transparent;color:var(--sd-muted)}
@media (prefers-reduced-motion: reduce){#story-director-floor-nav .qm-cr-page{animation:none}}
`;

export function createChatRedact({getOwner, save, getContext, notify = () => {}, document = globalThis.document}) {
    let observer = null, frame = 0, key = '', compiled = null, disposed = false;
    const pending = new Set();
    const view = () => document?.defaultView || globalThis;
    const state = () => {
        const owner = getOwner?.();
        return normalizeChatRedact(owner?.chatRedact);
    };
    const commit = mutate => {
        const owner = getOwner?.();
        if (!owner) return;
        const next = normalizeChatRedact(owner.chatRedact);
        mutate(next);
        pruneImages(next);
        owner.chatRedact = normalizeChatRedact(next);
        try { save?.(); } catch (error) { console.warn('[千幕] 打码设置没存上', error); }
        apply();
    };
    const chatRoot = () => document?.getElementById?.('chat') || null;
    const ensureStyle = () => {
        if (!document?.head || document.getElementById(STYLE_ID)) return;
        const style = document.createElement('style');
        style.id = STYLE_ID; style.textContent = `${REDACT_CSS}\n${VIEW_CSS}`;
        document.head.append(style);
    };
    const skip = node => !!node.parentElement?.closest?.(SKIP);
    const vars = (rule, images) => redactVars(rule, {img: rule.image ? images[rule.image.id] || '' : '', art: usesArt(rule.look) ? redactArtUrl(rule.variant || redactVariants(rule.look)[0]?.[0]) : ''});
    function unmarkAll() {
        const chat = chatRoot();
        if (!chat) return;
        // 只把遮罩换回原来的字，不合并相邻的文字节点（合并会让排版以为段落变了、整层重排）。
        for (const span of [...chat.querySelectorAll('.qm-rd')]) span.replaceWith(document.createTextNode(span.textContent));
    }
    // 先把观察停下，改完把自己引起的变动丢掉再接着看（不然自己包的 span 又触发一轮）。
    function quietly(work) {
        const chat = chatRoot();
        observer?.disconnect();
        try { work(); }
        finally { if (observer && chat?.isConnected) { observer.takeRecords(); observer.observe(chat, {childList: true, subtree: true, characterData: true}); } }
    }
    function markRoots(roots) {
        if (!compiled) return;
        for (const root of roots) if (root.isConnected) markRedaction(document, root, compiled, '', '', skip);
    }
    function flush() {
        frame = 0;
        const roots = [...pending]; pending.clear();
        refreshKey();
        if (!compiled) return;
        quietly(() => markRoots(roots));
    }
    function schedule(root) {
        pending.add(root);
        if (!frame) frame = view().requestAnimationFrame?.(flush) || setTimeout(flush, 16);
    }
    function onMutations(mutations) {
        for (const mutation of mutations) {
            const target = mutation.target.nodeType === 1 ? mutation.target : mutation.target.parentElement;
            const own = target?.closest?.('.mes_text');
            if (own) { schedule(own); continue; }
            for (const node of mutation.addedNodes) {
                if (node.nodeType !== 1) continue;
                if (node.matches?.('.mes_text')) schedule(node);
                for (const text of node.querySelectorAll?.('.mes_text') || []) schedule(text);
            }
        }
    }
    // 名字、规则、样式变了：整个聊天拿掉重遮。
    function refreshKey() {
        const current = state();
        const terms = current.on ? chatTerms(current.rule, getContext?.()) : [];
        const next = current.on && terms.length ? JSON.stringify([current.rule, terms, current.rule.image ? current.images[current.rule.image.id] || '' : '']) : '';
        if (next === key) return false;
        key = next;
        compiled = next ? compileRedaction(current.rule, terms) : null;
        const chat = chatRoot();
        quietly(() => {
            unmarkAll();
            if (!chat) return;
            for (const name of ['--qm-rd-img', '--qm-rd-art', '--qm-rd-art-v']) chat.style.removeProperty(name);
            if (!compiled) return;
            for (const [name, value] of vars(current.rule, current.images)) chat.style.setProperty(name, value);
            markRoots(chat.querySelectorAll('.mes_text'));
        });
        return true;
    }
    function apply() {
        if (disposed) return;
        const current = state(), chat = chatRoot();
        if (!current.on || !chat) { stop(); return; }
        ensureStyle();
        const MutationObserverClass = view().MutationObserver;
        if (!observer && MutationObserverClass) {
            observer = new MutationObserverClass(onMutations);
            observer.observe(chat, {childList: true, subtree: true, characterData: true});
        }
        refreshKey();
    }
    function stop() {
        if (frame) { view().cancelAnimationFrame?.(frame); clearTimeout(frame); frame = 0; }
        pending.clear();
        observer?.disconnect(); observer = null;
        if (key) {
            key = ''; compiled = null;
            unmarkAll();
            const chat = chatRoot();
            for (const name of ['--qm-rd-img', '--qm-rd-art', '--qm-rd-art-v']) chat?.style.removeProperty(name);
        }
    }

    // ── 聊天工具包里的入口与设置页 ──
    const toggleMarkup = () => `<label class="qm-cr-check"><input type="checkbox" data-chat-redact-toggle ${state().on ? 'checked' : ''}><span>打码</span>`
        + '<button type="button" class="qm-cr-open" data-chat-redact-open aria-label="打码设置" title="打码设置"><i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button></label>';
    function attach(section) {
        if (!section) return;
        ensureStyle();
        const toggle = section.querySelector('[data-chat-redact-toggle]'), entry = section.querySelector('[data-chat-redact-open]');
        toggle?.addEventListener('change', () => commit(value => { value.on = !!toggle.checked; }));
        entry?.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); openPage(section); });
    }
    function openPage(section) {
        const panel = section.closest('.sd-floor-panel');
        const height = panel?.getBoundingClientRect?.().height;
        if (height > 0) panel.style.setProperty('--qm-cr-lock-h', `${Math.round(height)}px`);
        panel?.classList.add('qm-cr-open-page');
        const page = document.createElement('div');
        page.className = 'qm-cr-page';
        section.append(page);
        const back = () => {
            page.remove();
            panel?.classList.remove('qm-cr-open-page'); panel?.style.removeProperty('--qm-cr-lock-h');
            const toggle = section.querySelector('[data-chat-redact-toggle]');
            if (toggle) toggle.checked = state().on;
        };
        renderPage(page, back);
    }
    function renderPage(page, back) {
        const current = state(), rule = current.rule;
        const el = (tag, className, text) => {
            const node = document.createElement(tag);
            if (className) node.className = className;
            if (text !== undefined) node.textContent = text;
            return node;
        };
        const icon = name => { const i = el('i', `fa-solid ${name}`); i.setAttribute('aria-hidden', 'true'); return i; };
        const run = async action => { try { await action(); } catch (error) { notify(error?.message || '操作未完成，请重试。', 'warning'); } };
        const button = (label, action, className = 'qm-cr-btn') => { const node = el('button', className, label); node.type = 'button'; node.addEventListener('click', () => run(action)); return node; };
        const iconButton = (name, title, action) => { const node = el('button', 'qm-ring-iconbtn'); node.type = 'button'; node.title = title; node.setAttribute('aria-label', title); node.append(icon(name)); node.addEventListener('click', () => run(action)); return node; };
        const pressed = (node, on) => { node.setAttribute('aria-pressed', String(!!on)); return node; };
        const row = (label, ...children) => { const node = el('div', 'qm-cr-row'); if (label) node.append(el('span', 'qm-cr-label', label)); node.append(...children); return node; };
        const card = (...children) => { const node = el('div', 'qm-cr-card'); node.append(...children.filter(Boolean)); return node; };
        const change = mutate => { commit(value => mutate(value)); renderPage(page, back); };
        const setRule = patch => change(value => { value.rule = normalizeChatRule({...value.rule, ...patch}) || value.rule; });
        page.replaceChildren();

        const head = el('div', 'qm-ring-subhead');
        const on = el('label', 'qm-ring-cap');
        const box = el('input', 'qm-ring-cap-input'); box.type = 'checkbox'; box.checked = current.on; box.setAttribute('aria-label', '启用打码');
        const track = el('span', 'qm-ring-cap-track'); track.append(el('span', 'qm-ring-cap-knob'));
        on.append(box, track);
        box.addEventListener('change', () => change(value => { value.on = box.checked; }));
        head.append(iconButton('fa-arrow-left', '返回', back), el('h4', '', '打码'), on);

        // 遮哪些
        const words = el('input'); words.type = 'text'; words.maxLength = 400; words.placeholder = '自定义词'; words.setAttribute('aria-label', '自定义要遮的词');
        const addWords = () => {
            const list = String(words.value || '').split(/[,，、\n]/).map(word => word.trim()).filter(Boolean);
            if (list.length) setRule({words: [...rule.words, ...list].slice(0, REDACT_WORD_LIMIT)});
        };
        words.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); addWords(); } });
        const who = card(
            row('', pressed(button('角色名', () => setRule({char: !rule.char})), rule.char), pressed(button('用户名', () => setRule({user: !rule.user})), rule.user)),
            row('', words, button('添加', addWords)),
            rule.words.length ? row('', ...rule.words.map(word => {
                const chip = el('span', 'qm-cr-chip', word);
                const remove = el('button'); remove.type = 'button'; remove.setAttribute('aria-label', `不再遮「${word}」`); remove.append(icon('fa-xmark'));
                remove.addEventListener('click', () => setRule({words: rule.words.filter(item => item !== word)}));
                chip.append(remove); return chip;
            })) : null);

        // 样式
        const looks = el('select'); looks.setAttribute('aria-label', '打码样式');
        for (const [value, label] of REDACT_LOOKS) { const option = el('option', '', label); option.value = value; looks.append(option); }
        looks.value = rule.look;
        looks.addEventListener('change', () => setRule({look: looks.value, variant: undefined}));
        const variants = redactVariants(rule.look), chosen = rule.variant || variants[0]?.[0];
        let kinds = null;
        if (variants.length && usesArt(rule.look)) {
            kinds = el('div', 'qm-cr-art');
            for (const [value, label] of variants) {
                const pick = pressed(el('button'), value === chosen); pick.type = 'button'; pick.title = label; pick.setAttribute('aria-label', label);
                const img = el('img'); img.src = redactArtUrl(value); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
                pick.append(img); pick.addEventListener('click', () => setRule({variant: value}));
                kinds.append(pick);
            }
        } else if (variants.length) {
            kinds = el('div', 'qm-cr-seg');
            for (const [value, label] of variants) kinds.append(pressed(button(label, () => setRule({variant: value}), ''), value === chosen));
        }
        let picture = null;
        if (rule.look === 'image') {
            const link = el('input'); link.type = 'url'; link.placeholder = 'https://'; link.setAttribute('aria-label', '图片链接');
            const useLink = () => {
                const url = link.value.trim();
                if (!/^https?:\/\/[^\s"'()\\]+$/i.test(url)) { notify('请填一个 http 或 https 开头的图片地址。', 'warning'); return; }
                const id = newId('rimg');
                change(value => { value.images[id] = url; value.rule = normalizeChatRule({...value.rule, image: {id}}) || value.rule; });
            };
            link.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); useLink(); } });
            picture = row('图片', button('本地', () => pickLocal(src => { const id = newId('rimg'); change(value => { value.images[id] = src; value.rule = normalizeChatRule({...value.rule, image: {id}}) || value.rule; }); })), link, button('用这个', useLink));
        }
        const style = card(row('样式', looks), kinds ? row('', kinds) : null, picture);

        // 预览：用这个聊天里的名字
        const context = getContext?.() || {};
        const sample = el('div', 'qm-cr-preview');
        const entries = [
            ...(rule.char ? [{term: context.name2 || 'Char', label: REDACT_LABELS.char}] : []),
            ...(rule.user ? [{term: context.name1 || 'User', label: REDACT_LABELS.user}] : []),
            ...rule.words.slice(0, 2).map(term => ({term, label: REDACT_LABELS.word})),
        ];
        sample.textContent = entries.length ? entries.map(item => item.term).join('，') : '—';
        const preview = compileRedaction(rule, sortTerms(entries));
        if (preview) {
            for (const [name, value] of vars(rule, current.images)) sample.style.setProperty(name, value);
            markRedaction(document, sample, preview);
        }

        // 方案
        const list = el('div', 'qm-cr-schemes');
        for (const scheme of current.schemes) {
            const item = el('div', `qm-cr-scheme${sameRule(scheme.rule, rule) ? ' is-current' : ''}`);
            const use = button(scheme.name, () => change(value => { value.rule = structuredClone(scheme.rule); }), '');
            use.title = '套用';
            const rename = () => {
                const input = el('input'); input.type = 'text'; input.value = scheme.name; input.maxLength = NAME_MAX; input.setAttribute('aria-label', '方案名');
                use.replaceWith(input); input.focus(); input.select();
                let done = false;
                const finish = keep => {
                    if (done) return; done = true;
                    const name = input.value.trim();
                    if (keep && name && name !== scheme.name) change(value => { const hit = value.schemes.find(item => item.id === scheme.id); if (hit) hit.name = name; });
                    else renderPage(page, back);
                };
                input.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) finish(true); if (event.key === 'Escape') { event.stopPropagation(); finish(false); } });
                input.addEventListener('blur', () => finish(true));
            };
            item.append(use,
                iconButton('fa-floppy-disk', '用现在的样式覆盖', () => change(value => { const hit = value.schemes.find(entry => entry.id === scheme.id); if (hit) hit.rule = structuredClone(value.rule); })),
                iconButton('fa-pen', '改名', rename),
                iconButton('fa-trash-can', '删除', () => change(value => { value.schemes = value.schemes.filter(entry => entry.id !== scheme.id); })));
            list.append(item);
        }
        const name = el('input'); name.type = 'text'; name.maxLength = NAME_MAX; name.placeholder = '方案名'; name.setAttribute('aria-label', '方案名');
        const saveScheme = () => {
            const label = name.value.trim() || `打码 ${current.schemes.length + 1}`;
            if (current.schemes.length >= SCHEME_LIMIT) { notify(`打码方案最多 ${SCHEME_LIMIT} 个。`, 'warning'); return; }
            change(value => { value.schemes.push({id: newId('rs'), name: label, rule: structuredClone(value.rule)}); });
        };
        name.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); saveScheme(); } });
        const schemes = card(current.schemes.length ? list : null, row('方案', name, button('存为方案', saveScheme)));

        page.append(head, who, style, card(sample), schemes);
    }
    // 本地选图：压到长边 480 以内存成 data: 地址（随设置走，各设备都有）。
    function pickLocal(done) {
        const input = document.createElement('input');
        input.type = 'file'; input.accept = 'image/png,image/jpeg,image/webp,image/gif';
        input.addEventListener('change', async () => {
            const file = input.files?.[0];
            if (!file) return;
            try {
                const bitmap = await view().createImageBitmap(file);
                const scale = Math.min(1, IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
                const canvas = document.createElement('canvas');
                canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
                canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
                bitmap.close?.();
                let src = canvas.toDataURL('image/webp', .85);
                if (!src.startsWith('data:image/webp')) src = canvas.toDataURL('image/png');
                canvas.width = canvas.height = 0;
                if (!isImageSrc(src)) throw new Error('这张图太大了，换一张小一点的。');
                done(src);
            } catch (error) { notify(error?.message || '这张图读不出来。', 'warning'); }
        });
        input.click();
    }
    function dispose() {
        disposed = true; stop();
        document?.getElementById?.(STYLE_ID)?.remove();
    }
    return {apply, stop, dispose, toggleMarkup, attach, get active() { return !!compiled; }};
}
