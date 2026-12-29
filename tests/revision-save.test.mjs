import test from 'node:test';
import assert from 'node:assert/strict';
import { openRevisionSession, checkRevisionTransform, substituteRevision } from '../features/prose/qianmu-revision-save.js';

function fixture() {
    const events = [], message = { mes: '原文', swipes: ['备选', '原文'], swipe_id: 1, extra: { bias: '保留' } };
    const context = { chatId: 'chat', characters: [{ chat: 'chat', avatar: 'a.png' }], characterId: 0, chatMetadata: {},
        chat: [{ mes: '第一层' }, message], updateMessageBlock: id => events.push('draw' + id),
        eventTypes: { MESSAGE_EDITED: 'edit', MESSAGE_UPDATED: 'update' },
        eventSource: { emit: async (type, id) => events.push(type + id) },
        saveChat: async () => { events.push('save'); state.disk = structuredClone(context.chat); } };
    const state = { disk: structuredClone(context.chat), account: 'a', live: true, active: false };
    const host = { isGenerating: () => state.active, substituteParams: text => text.replace(/\{\{user\}\}/g, '阿纨') };
    const open = () => openRevisionSession({ getContext: () => context, isCurrent: () => state.live,
        resolveNamespace: async () => state.account }, 1, {
        loadHost: async () => [host, { getRegexScripts: () => [] }], timeout: 70,
        read: async () => structuredClone(state.disk),
    });
    return { context, state, message, host, open, events };
}

test('only current swipe changes, editor lifecycle precedes one save and a checked undo', async () => {
    const { context, message, events, open, state } = fixture();
    const s = open();
    const saved = await s.commit('修订');
    assert.equal(saved.text, '修订');
    await saved.confirmed;
    assert.deepEqual(events, ['edit1', 'draw1', 'update1', 'save']);
    assert.equal(context.chatMetadata.tainted, true);
    assert.deepEqual(message.swipes, ['备选', '修订']);
    assert.equal(message.extra.bias, '保留');
    await s.commit(s.original);
    assert.deepEqual(state.disk[1].swipes, ['备选', '原文']);
    s.close();
    await assert.rejects(s.commit('过期'));
});

for (const [reason, change] of Object.entries({
    account: f => f.state.account = 'b', disabled: f => f.state.live = false,
    group: f => f.context.groupId = '2', chat: f => f.context.chatId = 'other',
    deleted: f => f.context.chat.pop(), swipe: f => f.message.swipe_id = 0,
    body: f => f.message.mes = '变了', replacement: f => f.context.chat[1] = { ...f.message },
    generating: f => f.state.active = true, loading: f => f.host.isChatLoading = true,
    saving: f => f.host.isChatSaving = true, failed: f => f.host.chatLoadFailed = true,
    server: f => f.state.disk[0].mes = '另一设备', variants: f => f.message.swipes[0] = '旧稿',
    translated: f => f.message.extra.display_text = '翻译',
})) test('no write after changed ' + reason, async () => {
    const f = fixture(), s = f.open();
    change(f);
    await assert.rejects(s.commit('稿件'));
    assert.deepEqual(f.events, []);
    s.close();
});

test('a server change before undo cannot be overwritten', async () => {
    const f = fixture(), s = f.open();
    await s.commit('一稿');
    f.state.disk[1].mes = '二稿';
    await assert.rejects(s.commit(s.original));
    assert.equal(f.state.disk[1].mes, '二稿');
    assert.equal(f.message.mes, '一稿');
});
test('an editing listener cannot introduce an unreviewed change or trigger our save', async () => {
    const f = fixture(), s = f.open();
    f.context.eventSource.emit = () => { f.message.mes = '第三方内容'; };
    await assert.rejects(s.commit('修订'));
    assert.equal(f.message.mes, '第三方内容');
    assert.deepEqual(f.events, []);
});
for (const [kind, save] of Object.entries({
    rejected: async () => { throw Error(); }, timeout: () => new Promise(() => {}),
})) test('uncertain ' + kind + ' save retains original and cannot be replayed', async () => {
    const f = fixture(), s = f.open();
    f.context.saveChat = save;
    const pending = s.commit('草稿');
    await assert.rejects(s.commit('重复'));
    await assert.rejects(pending, { code: 'unknown' });
    assert.equal(f.message.mes, s.original);
    assert.deepEqual(f.message.swipes, ['备选', '原文']);
    await assert.rejects(s.commit('重试'));
});
test('a silently skipped save is caught by the read-back after the save returns, and blocks a replay', async () => {
    const f = fixture(), s = f.open();
    f.context.saveChat = async () => { f.events.push('save'); };
    const saved = await s.commit('草稿');
    assert.equal(saved.text, '草稿');
    await assert.rejects(saved.confirmed, { code: 'unknown' });
    assert.equal(f.state.disk[1].mes, '原文');
    await assert.rejects(s.commit('重试'));
});
test('a newer edit of the floor supersedes the read-back', async () => {
    const f = fixture();
    let release;
    const disk = new Promise(done => { release = done; });
    const session = openRevisionSession({ getContext: () => f.context, isCurrent: () => true,
        resolveNamespace: async () => 'a' }, 1, {
        loadHost: async () => [f.host, { getRegexScripts: () => [] }], timeout: 70,
        read: () => f.events.includes('save') ? disk : structuredClone(f.state.disk),
    });
    f.context.saveChat = async () => { f.events.push('save'); };
    const saved = await session.commit('一稿');
    f.message.mes = '别处又改';
    release(structuredClone(f.state.disk));
    await saved.confirmed;
    session.close();
});
test('macros are filled in on save like the host edit; bias and floor-0 macros stay with native editing', async () => {
    const f = fixture(), s = f.open();
    assert.equal((await s.commit('你好，{{user}}')).text, '你好，阿纨');
    assert.equal(f.state.disk[1].mes, '你好，阿纨');
    // Undo writes the original back verbatim, even when it holds a macro.
    assert.equal(substituteRevision(f.host, {}, '{{user}}'), '阿纨');
    await assert.rejects(s.commit('{{bias "轻声"}}就好'), { code: 'native' });
    assert.equal(f.state.disk[1].mes, '你好，阿纨');
    assert.equal((await s.commit(s.original, { verbatim: true })).text, '原文');
    assert.throws(() => checkRevisionTransform({}, {}, 0, '开场', '{{char}}', { getRegexScripts: () => [] }), { code: 'native' });
    assert.throws(() => substituteRevision({}, {}, 'a'), { code: 'native' });
    s.close();
});
test('an empty message and unsafe edit rules require intervention, display rules do not run', () => {
    const rule = { runOnEdit: true, placement: [2], markdownOnly: true };
    const engine = { getRegexScripts: () => [rule], getRegexedString: () => '另一段' };
    const check = (old, text) => checkRevisionTransform({}, {}, 1, old, text, engine);
    assert.throws(() => check('a', ' '));
    check('a', 'b {{unknown}}');
    rule.markdownOnly = false;
    assert.throws(() => check('a', 'b {{unknown}}'), { code: 'native' });
    assert.throws(() => check('a', 'b'), { code: 'native' });
    engine.getRegexedString = s => s;
    check('a', 'b');
    rule.replaceString = '{{random}}';
    assert.throws(() => check('a', 'b'), { code: 'native' });
});

test('group chat without swipes does not create replies and keeps the existing storage shape', async () => {
    const f = fixture();
    Object.assign(f.context, { groupId: '8', groups: [{ id: '8', chat_id: 'chat' }] });
    delete f.message.swipe_id;
    delete f.message.swipes;
    f.state.disk = structuredClone(f.context.chat);
    const s = f.open();
    await s.commit('改过的群聊');
    assert.equal(f.state.disk[1].mes, '改过的群聊');
    assert.equal('swipes' in f.state.disk[1], false);
    s.close();
});
test('a user change during the edit event blocks the host save', async () => {
    const f = fixture(), s = f.open();
    f.context.eventSource.emit = type => { if (type === 'update') f.state.account = 'other'; };
    await assert.rejects(s.commit('稿件'));
    assert.ok(!f.events.includes('save'));
    assert.equal(f.message.mes, s.original);
});
test('a preflight timeout cannot wake up later and submit an expired draft', async () => {
    const f = fixture();
    let release;
    f.state.disk = new Promise(done => { release = done; });
    const context = f.context;
    const session = openRevisionSession({ getContext: () => context, isCurrent: () => true,
        resolveNamespace: async () => 'owner' }, 1, {
        loadHost: async () => [f.host, { getRegexScripts: () => [] }], timeout: 30,
        read: () => f.state.disk,
    });
    await assert.rejects(session.commit('草稿'));
    release(structuredClone(context.chat));
    await new Promise(done => setImmediate(done));
    assert.deepEqual(f.events, []);
    session.close();
});

test('a live preview avoids a second draw while a replaced preview still gets the host render', async () => {
    for (const current of [true, false]) {
        const {open, events} = fixture(), session = open();
        const saved = await session.commit('改后', { onPreview: () => {
            events.push('preview');
            return () => current;
        } });
        await saved.confirmed;
        assert.deepEqual(events, ['preview', 'edit1', ...(current ? [] : ['draw1']), 'update1', 'save']);
        session.close();
    }
});

test('preview is detached and instant cancellation prevents a late write', async () => {
    const f = fixture(), controller = new AbortController();
    let release, paint;
    const wait = new Promise(done => { release = done; });
    const firstPaint = new Promise(done => { paint = done; });
    const s = openRevisionSession({ getContext: () => f.context, isCurrent: () => true, resolveNamespace: async () => 'a' }, 1,
        { loadHost: async () => [f.host, {getRegexScripts: () => []}], read: () => wait });
    const saving = s.commit('预览', { onPreview: paint, signal: controller.signal });
    const seen = await firstPaint;
    assert.equal(seen.mes, '预览');
    assert.equal(seen.swipes[1], '预览');
    assert.equal(f.message.swipes[1], '原文');
    assert.equal(f.message.mes, '原文');
    controller.abort();
    await assert.rejects(saving, {code:'cancelled'});
    release(structuredClone(f.state.disk));
    await new Promise(done => setImmediate(done));
    assert.deepEqual(f.events, ['draw1']);
    s.close();
});
test('a late account mismatch restores the preview without changing the underlying message', async () => {
    const f = fixture(), session = f.open();
    const writing = session.commit('预览', {onPreview: () => { f.state.account = 'b'; }});
    await assert.rejects(writing);
    assert.deepEqual(f.events, ['draw1']);
    assert.equal(f.message.mes, '原文');
    session.close();
});
