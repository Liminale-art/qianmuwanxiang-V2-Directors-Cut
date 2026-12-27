import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createTextCollectionHost} from '../features/text-collection/qianmu-text-collection-host.js';
import {createTextCollectionPanel} from '../features/text-collection/qianmu-text-collection-panel.js';
import {createTextCollectionCapture, textCollectionCaptureEntries} from '../features/text-collection/qianmu-text-collection-capture.js';
import {textCollectionDom} from './helpers/text-collection-dom.mjs';
import {QIANMU_HIVE_COMMANDS, upgradeProseHiveCommands} from '../features/quick-wheel/qianmu-hive-commands.js';

const turn = () => new Promise(resolve => setImmediate(resolve));
function fixture(t, extra = {}) {
    const dom = textCollectionDom(), root = dom.parent, window = new EventTarget();
    let live = true, reads = 0, writes = 0, stores = 0, view, context;
    const jumps = [];
    let remote = {exists: false, fingerprint: null, value: null};
    const css = {fontFamily: 'serif', fontSize: '18px', lineHeight: '30px', getPropertyValue: () => ''};
    dom.doc.defaultView.getComputedStyle = () => css;
    const makeContext = () => ({chatId: 'test-chat', characterId: 0, groupId: null,
        characters: [{avatar: 'actor.png', chat: 'test-chat'}], chatMetadata: {integrity: 'chat-integrity'},
        chat: [{mes: '第一段\n\n第二段', is_user: false, send_date: '2026-09-28T00:00:00.000Z'}]});
    context = makeContext();
    function renderFloor() {
        root.replaceChildren();
        const element = dom.doc.createElement('div'); element.className = 'mes'; element.setAttribute('mesid', '0');
        const toolbar = dom.doc.createElement('div'); toolbar.className = 'mes_buttons';
        const prose = dom.doc.createElement('div'); prose.className = 'mes_text'; prose.textContent = context.chat[0].mes;
        prose.cloneNode = () => ({querySelectorAll: () => [], textContent: prose.textContent});
        element.append(toolbar, prose); root.append(element);
    }
    renderFloor();
    const host = createTextCollectionHost({getContext: () => context, names: () => ({charName: '角色', userName: '用户'}),
        document: dom.doc, window, isCurrent: () => live, resolveNamespace: async () => 'st-user:test', headers: () => ({}),
        jumpToFloor: floor => { jumps.push(floor); return true; }, ...extra,
        async storeFactory() {
            stores++; return {
                async read(_slot, {guard}) { reads++; guard(); return structuredClone(remote); },
                async write(_slot, value, {guard, expectedFingerprint}) {
                    writes++; guard(); assert.equal(expectedFingerprint, remote.fingerprint);
                    remote = {exists: true, fingerprint: String(writes).repeat(64), value: structuredClone(value)};
                    return structuredClone(remote);
                }, close() {},
            };
        },
        async viewFactory({collection, isCurrent, typography, locateFloor, jumpToFloor, collectionEnabled, collectionTagRules, formatRaw}) {
            const parent = dom.doc.createElement('section'); dom.doc.body.append(parent);
            parent.style.setProperty = (key, value) => { parent.style[key] = value; };
            parent.style.removeProperty = key => { delete parent.style[key]; };
            typography(parent);
            const panel = createTextCollectionPanel({parent, collection, isCurrent, locateFloor, onJumpFloor: jumpToFloor,
                enabled: collectionEnabled, tagRules: collectionTagRules, formatRaw});
            const capture = createTextCollectionCapture({parent, isCurrent, onSelect: (input, scope) => panel.collect(input, scope),
                ...textCollectionCaptureEntries(collection)});
            view = {parent, collection, panel, capture, dispose() { capture.dispose(); panel.dispose(); parent.remove(); }};
            return view;
        },
    });
    t.after(() => host.dispose());
    const star = () => root.querySelector('.qm-collection-star');
    const click = () => host.handleClick({target: star(), preventDefault() {}, stopPropagation() {}});
    const action = label => { const node = dom.get(label); assert.ok(node, label); node.click(); };
    return {host, dom, root, window, star, click, action, renderFloor,
        get context() { return context; }, set context(value) { context = value; },
        get view() { return view; }, jumps, get reads() { return reads; }, get writes() { return writes; }, get stores() { return stores; },
        inactive() { live = false; },
    };
}

test('floor choice, editor save, confirmed star, read/back/reopen and chooser removal share one real session', async t => {
    const f = fixture(t); f.host.refresh(f.root); await turn();
    assert.equal(f.reads, 1); const star = f.star(); assert.equal(f.click(), true);
    await f.dom.wait(() => f.dom.get('全文收藏')); f.action('全文收藏');
    await f.dom.wait(() => f.dom.visible(f.dom.byClass('qm-collection-editor')));
    assert.equal(f.dom.get('保存收藏').disabled, false);
    f.action('保存收藏'); await turn();
    assert.equal(f.view.collection.state().items.length, 1, JSON.stringify({state: f.view.collection.state(), status: f.dom.status()?.textContent}));
    await f.dom.wait(() => star.getAttribute('aria-pressed') === 'true');
    assert.equal(f.writes, 1); assert.equal(f.view.collection.state().items[0].text, '第一段\n\n第二段');
    f.action('返回收藏列表'); f.action('关闭收藏'); await f.host.open();
    assert.equal(f.reads, 1); assert.equal(f.stores, 1); assert.equal(f.star(), star);
    assert.equal(f.view.parent.style['--qm-prose-size'], '18px');
    f.action('关闭收藏'); f.click();
    const id = f.view.collection.state().items[0].id;
    await f.dom.wait(() => f.dom.get(`删除收藏：${id}`), 'the filled heart opens the chooser with this floor listed');
    assert.equal(f.writes, 1, 'opening the chooser never removes');
    f.action(`删除收藏：${id}`); await f.dom.wait(() => star.getAttribute('aria-pressed') === 'false');
    assert.equal(f.writes, 2); assert.equal(f.view.collection.state().items.length, 0);
    await f.dom.wait(() => !f.dom.get(`删除收藏：${id}`)); assert.ok(f.dom.visible(f.dom.get('全文收藏')), 'the chooser stays open');
    assert.equal(f.reads, 1);
});

test('chat switch closes only capture; an existing saved passage remains available without rereading', async t => {
    const f = fixture(t); f.host.refresh(f.root); f.click();
    await f.dom.wait(() => f.dom.get('全文收藏')); f.action('全文收藏');
    await f.dom.wait(() => f.dom.visible(f.dom.byClass('qm-collection-editor'))); f.action('保存收藏');
    await f.dom.wait(() => f.star().getAttribute('aria-pressed') === 'true'); f.action('关闭收藏');
    f.context = {...f.context, chatId: 'different-chat', characters: [{avatar: 'actor.png', chat: 'different-chat'}],
        chat: [{...f.context.chat[0]}], chatMetadata: {integrity: 'different'}};
    f.renderFloor(); f.host.refresh(f.root); assert.equal(f.star().getAttribute('aria-pressed'), 'false');
    await f.host.open(); assert.equal(f.view.collection.state().items.length, 1); assert.equal(f.reads, 1);
});

test('prompt-excluded first floor can be saved, linked through hide changes, then cancelled without changing the chat', async t => {
    const f = fixture(t), message = f.context.chat[0]; message.is_system = true;
    f.host.refresh(f.root); await turn(); const star = f.star();
    assert.equal(f.click(), true); await f.dom.wait(() => f.dom.get('全文收藏')); f.action('全文收藏');
    await f.dom.wait(() => f.dom.visible(f.dom.byClass('qm-collection-editor')));
    // Excluding/inserting the message in prompts does not mutate the captured prose.
    message.is_system = false;
    f.action('保存收藏'); await f.dom.wait(() => star.getAttribute('aria-pressed') === 'true');
    assert.equal(f.view.collection.state().items[0].text, message.mes);
    assert.ok(f.view.collection.state().items[0].source); assert.equal(f.writes, 1);
    f.action('关闭收藏'); message.is_system = true; f.host.refresh(f.root);
    assert.equal(f.star(), star); assert.equal(star.getAttribute('aria-pressed'), 'true');
    f.click(); const id = f.view.collection.state().items[0].id;
    await f.dom.wait(() => f.dom.get(`删除收藏：${id}`)); f.action(`删除收藏：${id}`);
    await f.dom.wait(() => star.getAttribute('aria-pressed') === 'false');
    assert.equal(f.writes, 2); assert.equal(f.reads, 1);
    assert.equal(message.is_system, true); assert.equal(message.mes, '第一段\n\n第二段');
});

test('refresh and unrelated clicks do not reread or touch host controls; disabled host adds nothing', async t => {
    const f = fixture(t); const hostControl = f.dom.doc.createElement('button'); f.dom.doc.body.append(hostControl);
    f.host.refresh(f.root); await turn(); const star = f.star(), glyph = star.firstChild;
    for (let n = 0; n < 25; n++) f.host.refresh(f.root);
    await turn(); assert.equal(f.star(), star); assert.equal(star.firstChild, glyph); assert.equal(f.reads, 1);
    assert.equal(f.host.handleClick({target: hostControl}), false); assert.equal(hostControl.isConnected, true);
    f.host.dispose(); assert.equal(f.star(), null); assert.equal(hostControl.isConnected, true);
    f.host.refresh(f.root); assert.equal(f.star(), null);
});

test('first open and warm reopen sample current prose font without reading collection files again', async t => {
    const f = fixture(t); let size = '18px';
    f.dom.doc.defaultView.getComputedStyle = node => ({fontFamily: 'ST serif', fontSize: node.className === 'mes_text' ? size : '12px',
        lineHeight: '29px', getPropertyValue: () => ''});
    f.host.refresh(f.root); await f.host.open();
    assert.equal(f.view.parent.style['--qm-prose-size'], '18px');
    assert.equal(f.view.parent.style['--qm-prose-font'], 'ST serif');
    f.action('关闭收藏'); size = '22px'; await f.host.open();
    assert.equal(f.view.parent.style['--qm-prose-size'], '22px'); assert.equal(f.reads, 1);
});

test('mixed prose picks the plain-text run and configured pixel size rather than a decorated card', async t => {
    const f = fixture(t), prose = f.root.querySelector('.mes_text');
    const card = f.dom.doc.createElement('div'); card.className = 'card';
    const run = f.dom.doc.createElement('div'); run.className = 'sd-prose-run';
    prose.append(card, run); f.dom.doc.body.classList.add('sd-prose-layout');
    f.dom.doc.defaultView.getComputedStyle = node => ({fontFamily: node === run ? 'Prose serif' : 'Decorative card',
        fontSize: node === run ? '21px' : '44px', lineHeight: '31px',
        getPropertyValue: name => name === '--sd-prose-font-size' ? '21px' : ''});
    f.host.refresh(f.root); await f.host.open();
    assert.equal(f.view.parent.style['--qm-prose-size'], '21px');
    assert.equal(f.view.parent.style['--qm-prose-font'], 'Prose serif');
});

test('pagehide retires the document; an explicit later action can create a fresh owner', async t => {
    const f = fixture(t); f.host.refresh(f.root); await turn();
    f.window.dispatchEvent(new Event('pagehide')); await f.host.open();
    assert.equal(f.stores, 2); assert.equal(f.reads, 2);
});

test('pageshow restores floor actions even when no hive or unrelated host event opens first', async t => {
    const f = fixture(t); f.host.refresh(f.root); await turn();
    f.window.dispatchEvent(new Event('pagehide')); f.window.dispatchEvent(new Event('pageshow')); await turn();
    assert.equal(f.stores, 2); assert.equal(f.reads, 2); assert.equal(f.click(), true);
    await f.dom.wait(() => f.dom.visible(f.dom.get('全文收藏')));
});

test('hive upgrade adds the new command only once and respects a later user removal', () => {
    assert.equal(QIANMU_HIVE_COMMANDS.filter(item => item.id === 'text-collection').length, 1);
    const settings = {proseHiveVersion: 2, quickWheelCustomOrder: ['collections', 'notes'], quickWheelCustomEnabled: ['assistant']};
    upgradeProseHiveCommands(settings);
    assert.deepEqual(settings.quickWheelCustomOrder, ['notes', 'text-collection', 'usage']);
    assert.deepEqual(settings.quickWheelCustomEnabled, ['assistant', 'text-collection', 'usage']);
    settings.quickWheelCustomEnabled = []; upgradeProseHiveCommands(settings);
    assert.deepEqual(settings.quickWheelCustomEnabled, []);
});

test('host wiring is before storyboard gating and user-render callback performs no generation', async () => {
    const entry = await readFile(new URL('../index.js', import.meta.url), 'utf8');
    assert.match(entry, /if \(proseFloorTools\.collectionClick\(event\)\) return;/);
    assert.match(entry, /if \(id === 'text-collection'\) return proseFloorTools\.openCollection\(\);/);
    assert.match(entry, /const collectionRenderedHandler = id => proseFloorTools\.refreshCollection\(document\.getElementById\('chat'\), id\);/);
    assert.match(entry, /types\.USER_MESSAGE_RENDERED[^\n]+collectionRenderedHandler/);
    assert.match(entry, /mountPortal\(root,\{inheritTheme:true\}\)/);
});

test('a saved passage shows its floor only while its own chat is open and the floor still exists; the tag jumps there', async t => {
    const f = fixture(t); f.host.refresh(f.root); f.click();
    await f.dom.wait(() => f.dom.get('全文收藏')); f.action('全文收藏');
    await f.dom.wait(() => f.dom.visible(f.dom.byClass('qm-collection-editor')));
    assert.notEqual(f.dom.doc.activeElement, f.dom.byClass('qm-collection-editor'), 'full text opens without grabbing focus');
    f.action('保存收藏');
    await f.dom.wait(() => f.star().getAttribute('aria-pressed') === 'true');
    const visibleTags = () => f.dom.all().filter(node => node.classList.contains('qm-collection-floor') && f.dom.visible(node)).map(node => node.textContent);
    assert.deepEqual(visibleTags(), ['#0'], 'the reading page right after saving');
    f.action('返回收藏列表'); assert.deepEqual(visibleTags(), ['#0']);
    // An earlier floor inserted before it: the same passage is now floor 1.
    const original = f.context.chat[0];
    f.context = {...f.context, chat: [{mes: '新的一层', is_user: true, send_date: '2026-09-27T00:00:00.000Z'}, original]};
    f.action('关闭收藏'); await f.host.open(); assert.deepEqual(visibleTags(), ['#1']);
    f.action('跳到第 1 层'); await turn(); assert.deepEqual(f.jumps, [1]);
    // Same chat, floor deleted.
    f.context = {...f.context, chat: [f.context.chat[0]]};
    await f.host.open(); assert.deepEqual(visibleTags(), [], 'deleted floor: no tag');
    // Another chat with an identical-looking floor.
    f.context = {...f.context, chatId: 'different-chat', characters: [{avatar: 'actor.png', chat: 'different-chat'}],
        chat: [{...original}], chatMetadata: {integrity: 'different'}};
    f.action('关闭收藏'); await f.host.open(); assert.deepEqual(visibleTags(), [], 'another chat: no tag');
    // Outside any chat.
    f.context = {characters: [], chat: [], chatMetadata: {}};
    f.action('关闭收藏'); await f.host.open(); assert.deepEqual(visibleTags(), [], 'no chat open: no tag');
    assert.deepEqual(f.jumps, [1]);
});

test('collection switch off: no floor stars or pre-read; the panel switch turns stars back on and saves the choice', async t => {
    let enabled = false; const saved = [];
    const f = fixture(t, {collectionEnabled: {read: () => enabled, write: value => { enabled = value; saved.push(value); }}});
    f.host.refresh(f.root); await turn();
    assert.equal(f.star(), null); assert.equal(f.reads, 0);
    assert.equal(f.click(), false);
    await f.host.open();
    const toggle = f.dom.get('启用正文收藏');
    assert.ok(toggle); assert.equal(toggle.checked, false);
    toggle.click();
    assert.deepEqual(saved, [true]);
    assert.ok(f.star(), 'stars return on the current chat');
    toggle.click();
    assert.deepEqual(saved, [true, false]); assert.equal(f.star(), null);
});

test('全文 stores the current swipe source after tag rules and reads it back through ST formatting', async t => {
    let rules; const formatting = [];
    const f = fixture(t, {collectionTagRules: {read: () => rules, write: value => { rules = value; }}});
    const message = f.context.chat[0];
    message.mes = '<thinking>想法</thinking>\n<status>HP 10</status>\n\n*她笑了*';
    f.context.messageFormatting = (...args) => {
        formatting.push(args);
        return args[0].replace(/<status>(.*?)<\/status>/, '<div class="bar"><b>$1</b></div>').replace(/\*(.+?)\*/g, '<p><em>$1</em></p>');
    };
    f.renderFloor(); f.host.refresh(f.root); f.click();
    await f.dom.wait(() => f.dom.get('全文收藏')); f.action('全文收藏');
    await f.dom.wait(() => f.dom.visible(f.dom.byClass('qm-collection-editor')));
    f.action('保存收藏'); await f.dom.wait(() => f.star().getAttribute('aria-pressed') === 'true');
    const saved = f.view.collection.state().items[0];
    assert.equal(saved.raw, '<status>HP 10</status>\n\n*她笑了*', 'default rule removes thinking, the rest keeps its markup');
    assert.equal(saved.text, 'HP 10\n\n她笑了', 'plain text comes from the formatted markup');
    assert.deepEqual(formatting[0], [saved.raw, '角色', false, false, undefined], 'floor 0 is never passed to ST formatting');
    const body = f.dom.byClass('qm-collection-raw');
    assert.ok(f.dom.visible(body)); assert.ok(body.classList.contains('mes_text'));
    assert.equal(body.innerHTML, '<div class="bar"><b>HP 10</b></div>\n\n<p><em>她笑了</em></p>');
    // 选段 keeps working on the rendered floor's plain paragraphs, never the raw source.
    f.action('关闭收藏'); f.click(); await f.dom.wait(() => f.dom.get('选段收藏')); f.action('选段收藏');
    assert.equal(f.dom.get('选择第 1 段').textContent, message.mes.split('\n\n')[0]);
    rules = [{name: 'status', action: 'extract'}];
    f.dom.get('关闭收藏范围').click(); f.click(); await f.dom.wait(() => f.dom.get('全文收藏')); f.action('全文收藏');
    await f.dom.wait(() => f.dom.visible(f.dom.byClass('qm-collection-editor')));
    assert.equal(f.dom.byClass('qm-collection-editor').textContent, 'HP 10', 'extract keeps only that tag content');
});

test('a floor later in the chat passes its own index to ST formatting; no formatter keeps plain reading', async t => {
    const f = fixture(t), first = f.context.chat[0];
    f.context = {...f.context, chat: [{mes: '开场', is_user: false, send_date: '2026-09-27T00:00:00.000Z'}, first]};
    f.renderFloor(); f.root.querySelector('.mes').setAttribute('mesid', '1'); f.host.refresh(f.root); f.click();
    await f.dom.wait(() => f.dom.get('全文收藏')); f.action('全文收藏');
    await f.dom.wait(() => f.dom.visible(f.dom.byClass('qm-collection-editor')));
    f.action('保存收藏'); await f.dom.wait(() => f.star().getAttribute('aria-pressed') === 'true');
    assert.equal(f.view.collection.state().items[0].raw, '第一段\n\n第二段');
    assert.equal(f.dom.byClass('qm-collection-raw'), undefined, 'without ST formatting the reader shows plain paragraphs');
    const calls = [];
    f.context.messageFormatting = (...args) => { calls.push(args); return `<p>${args[0]}</p>`; };
    f.action('返回收藏列表'); f.action(`阅读收藏：${f.view.collection.state().items[0].id}`);
    assert.equal(calls.at(-1)[4], 1, 'the located floor index drives ST regex depth');
});
