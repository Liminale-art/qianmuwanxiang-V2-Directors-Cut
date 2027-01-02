import { hasRevisionBody } from './qianmu-revision-source.js';
import { captureCurrentChatSource } from '../../qianmu-current-chat-source.js';

const stop = (message, code = 'blocked') => { throw Object.assign(new Error(message), { code }); };
const changed = () => stop('聊天或回复已变化，请核对原文');
const native = () => stop('本层需要原生编辑，请核对原文', 'native');
const macros = text => JSON.stringify(text.match(/\{\{[\s\S]*?(?:\}\}|$)|<(?:USER|BOT|CHAR|GROUP)>/gi) || []);
function sameReplies(a, b) {
    if (!a || !b || a.mes !== b.mes || (a.swipe_id ?? 0) !== (b.swipe_id ?? 0)) return false;
    if (a.swipes == null && b.swipes == null) return true;
    const left = a.swipes ?? [a.mes], right = b.swipes ?? [b.mes];
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
        && left.every((reply, i) => reply === right[i]);
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
// Only transport failures on reads get one more attempt. Never replay edit
// events, the host write, a denial, a malformed file or an ownership conflict.
async function checkedRead(request, guard) {
    try { return await request(); }
    catch (error) {
        if (!error?.retryable && error?.name !== 'TypeError' && error?.name !== 'TimeoutError') throw error;
        await delay(60);
        guard();
        return request();
    }
}

// Macros are substituted before saving, as the host's own edit does. What is
// left is checked here. Floor 0 re-substitutes at display time and the bias
// macro needs the host's bias bookkeeping, so both stay with native editing.
export function substituteRevision(host, context, text) {
    if (/\{\{\s*bias\b/i.test(text)) native();
    const substitute = host?.substituteParams ?? context.substituteParams;
    if (typeof substitute !== 'function') native();
    const value = substitute(text);
    if (typeof value !== 'string') native();
    return value;
}

// Only probe edit regexes when neither the text nor the rules could evaluate macros.
export function checkRevisionTransform(context, message, floor, before, next, regex) {
    if (!hasRevisionBody(next)) stop('请至少保留一段正文');
    if (message.extra?.display_text != null || floor === 0 && macros(next) !== '[]') native();
    if (context.extensionSettings?.disabledExtensions?.includes('regex')) return;
    const placement = message.is_user ? 1 : message.extra?.type === 'narrator' ? 3 : 2;
    const active = regex.getRegexScripts({ allowedOnly: true }).filter(r => !r.disabled && r.runOnEdit
        && !r.markdownOnly && !r.promptOnly && r.placement?.includes(placement));
    if (!active.length) return;
    if (macros(next) !== '[]' || active.some(r => /\{\{|<(?:USER|BOT|CHAR|GROUP)>/i.test(
        [r.findRegex, r.replaceString?.replace(/\{\{match\}\}/gi, ''), ...(r.trimStrings || [])].join(' ')))) native();
    if (regex.getRegexedString(next, placement, { isEdit: true, characterOverride: placement === 3 ? undefined : message.name }) !== next) native();
}

async function readChat({ target, integrity }, context) {
    const group = target.kind === 'group';
    // The name is looked up by avatar: the confirming read can run after the
    // reader has moved to another character.
    const name = context.characters?.find(c => c?.avatar === target.avatar)?.name;
    const response = await fetch(group ? '/api/chats/group/get' : '/api/chats/get', {
        method: 'POST', headers: context.getRequestHeaders(), cache: 'no-store',
        body: JSON.stringify(group ? { id: target.chatId } : { file_name: target.chatId,
            avatar_url: target.avatar, ch_name: name }),
        signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw Object.assign(Error(), { retryable: [408, 500, 502, 503, 504].includes(response.status) });
    const data = await response.json();
    if (!Array.isArray(data)) throw Error();
    const header = data[0]?.chat_metadata;
    if ((!header && !group) || integrity && header?.integrity !== integrity) changed();
    return header ? data.slice(1) : data;
}

export function openRevisionSession(options, floor, {
    loadHost = () => Promise.all([import('/script.js'), import('/scripts/extensions/regex/engine.js')]),
    read = readChat, timeout = 30000,
} = {}) {
    const { getContext, isCurrent, resolveNamespace } = options;
    const context = getContext(), message = context.chat[floor], original = message.mes;
    const renderMessage = options.renderMessage ?? (value => context.updateMessageBlock(floor, value));
    const scope = captureCurrentChatSource({ getContext, epoch: () => Number(!isCurrent()) });
    const swipe = message.swipe_id, replies = message.swipes, initial = replies?.slice();
    // The host modules are already loaded by ST; asking for them while the
    // reader edits keeps that lookup out of the save.
    let hosting = null;
    const hostModules = () => hosting ??= Promise.resolve().then(loadHost).catch(error => { hosting = null; throw error; });
    hostModules().catch(() => {});
    let current = original, busy = false, closed = false, uncertain = false;
    const account = checkedRead(() => resolveNamespace(), () => check(original)).catch(() => null);

    function check(expected, host, writing = false) {
        const c = getContext();
        if (closed || !isCurrent() || !scope.isCurrent() || c.chat[floor] !== message || message.mes !== expected
            || message.swipe_id !== swipe || message.swipes !== replies || (replies && (!Number.isInteger(swipe)
                || replies[swipe] !== expected || replies.length !== initial.length
                || replies.some((v, i) => i !== swipe && v !== initial[i]))) || (!replies && swipe != null)) changed();
        if (!host) return;
        if (typeof c.updateMessageBlock !== 'function' || typeof c.saveChat !== 'function'
            || !c.eventSource?.emit || typeof host.isGenerating !== 'function') native();
        if (host.isGenerating() || host.isChatLoading || host.chatLoadFailed || writing && host.isChatSaving
            || globalThis.document?.querySelector('#chat .edit_textarea, #chat .reasoning_edit_textarea'))
            stop('请等生成、加载或原生编辑结束');
    }
    async function owner(guard) {
        const known = await account;
        // Force an authenticated read even when this tab still has a cached
        // multi-account user object from before a login in another tab.
        if (!known) stop('未能确认当前账户，请重新打开修订');
        guard();
        if (await checkedRead(() => resolveNamespace({ verifyOnly: true }), guard) !== known) changed();
    }
    function setText(value) {
        message.mes = value;
        if (replies) replies[swipe] = value;
    }
    // Resolves once the host has taken the save: { text } is what was saved,
    // after macro substitution; undo writes the original back verbatim.
    // `confirmed` settles after the saved file has been read back. It rejects
    // with code 'unknown' when that floor isn't on the server as sent.
    async function commit(draft, { verbatim = false, onPreview, signal } = {}) {
        if (busy || uncertain) stop('请先核对上次保存结果');
        if (draft === current) return { text: current, confirmed: Promise.resolve() };
        check(current);
        busy = true;
        let next = draft, confirmed = Promise.resolve();
        const before = current, tainted = context.chatMetadata.tainted;
        const rows = context.chat.slice();
        const types = context.eventTypes || context.event_types;
        let timer, expired = false, applied = false, sent = false, previewed = false, previewCurrent;
        const ensure = (expected, host, writing) => {
            if (expired || context.chat.length !== rows.length || rows.some((row, i) => row !== context.chat[i])) changed();
            check(expected, host, writing);
        };
        let cancelPending;
        async function run() {
            const [host, regex] = await hostModules();
            ensure(before, host);
            if (!types?.MESSAGE_EDITED || !types.MESSAGE_UPDATED) native();
            if (!verbatim) next = substituteRevision(host, context, draft);
            if (next === before) return;
            checkRevisionTransform(context, message, floor, before, next, regex);
            // Preview a copy through the host renderer only. Do not put an unchecked
            // edit in chat, where an unrelated autosave might pick it up.
            if (onPreview) {
                previewed = true;
                const copy = { ...message, mes: next };
                if (replies) {
                    copy.swipes = replies.slice();
                    copy.swipes[swipe] = next;
                }
                previewCurrent = onPreview(copy);
            }
            // An unrelated host save may still be draining. Read a fresh
            // snapshot after it releases the lock, never reuse one across it.
            const guard = () => ensure(before, host);
            const deadline = Date.now() + 3000;
            let disk;
            do {
                while (host.isChatSaving) {
                    guard();
                    if (Date.now() >= deadline) stop('聊天仍在保存，请稍后重试');
                    await delay(30);
                }
                guard();
                [, disk] = await Promise.all([owner(guard), checkedRead(() => read(scope, context), guard)]);
            } while (host.isChatSaving);
            ensure(before, host, true);
            // ST saves the chat as a unit. Refuse a stale tab even when only a
            // different floor changed on the server.
            if (disk.length !== context.chat.length || disk.some((row, i) => !sameReplies(row, context.chat[i]))) changed();
            if (signal?.aborted) stop('已撤回本次修订', 'cancelled');
            setText(next);
            applied = true;
            context.chatMetadata.tainted = true;
            await context.eventSource.emit(types.MESSAGE_EDITED, floor);
            ensure(next, host);
            // A second identical ST render drops ranges and reloads attachments.
            if (message.extra?.display_text != null || typeof previewCurrent !== 'function' || !previewCurrent()) renderMessage(message);
            ensure(next, host);
            await context.eventSource.emit(types.MESSAGE_UPDATED, floor);
            ensure(next, host);
            await owner(() => ensure(next, host, true));
            ensure(next, host, true);
            if (disk.some((row, i) => i !== floor && !sameReplies(row, context.chat[i]))) changed();
            const expected = { mes: message.mes, swipe_id: message.swipe_id, swipes: message.swipes?.slice() };
            sent = true;
            await context.saveChat();
            ensure(next, host);
            current = next;
            // ST reports its own save failures and can skip a save silently;
            // reading the file back catches the silent case without making
            // the reader wait for it. Later saves may add floors, so only
            // this floor is compared, and a newer edit of it supersedes ours.
            confirmed = checkedRead(() => read(scope, context), () => {
                if (!isCurrent() || !scope.isCurrent()) changed();
            }).then(saved => {
                if (!sameReplies(saved[floor], expected) && sameReplies(message, expected)) throw Error();
            }).catch(() => { uncertain = true; stop('保存未确认，请复制本层正文后重新打开聊天核对', 'unknown'); });
            confirmed.catch(() => {});
        }
        try {
            await Promise.race([run(), new Promise((_, reject) => {
                cancelPending = () => {
                    if (applied) return;
                    expired = true;
                    reject(Object.assign(Error('已撤回本次修订'), { code: 'cancelled' }));
                };
                if (signal?.aborted) cancelPending();
                else signal?.addEventListener('abort', cancelPending, { once: true });
                timer = setTimeout(() => { expired = true; reject(Error()); }, timeout);
            })]);
            return { text: current, confirmed };
        } catch (error) {
            // Never overwrite a competing edit or replay a save with no receipt.
            // Keep both versions in the editor even if the host call timed out.
            if (previewed && !applied && isCurrent() && scope.isCurrent()
                && getContext().chat?.[floor] === message && message.swipe_id === swipe && message.mes === before
                && !globalThis.document?.querySelector('#chat .mes[mesid="' + floor + '"] .edit_textarea')) {
                try { renderMessage(message); } catch { /* The draft remains available. */ }
            }
            if (applied) {
                uncertain = sent;
                try {
                    check(next);
                    setText(before);
                    if (tainted === undefined) delete context.chatMetadata.tainted;
                    else context.chatMetadata.tainted = tainted;
                    renderMessage(message);
                } catch { uncertain = true; }
            }
            if (uncertain) stop('保存未确认，请保留草稿并重新打开聊天核对', 'unknown');
            if (['native', 'blocked', 'cancelled'].includes(error?.code)) throw error;
            if (applied) stop('修订未能提交，草稿已保留', 'unsubmitted');
            stop('未能核对聊天，草稿已保留', 'unverified');
        } finally {
            // A failed parallel check must also retire its sibling's delayed retry.
            expired = true;
            signal?.removeEventListener('abort', cancelPending);
            clearTimeout(timer);
            busy = false;
        }
    }
    return { original, commit, check: () => check(current), close() { closed = true; scope.close(); } };
}
