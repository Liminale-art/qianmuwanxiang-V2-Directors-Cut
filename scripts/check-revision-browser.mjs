// Offline ST-shaped fixture. Never opens a user's chat or sends an HTTP request.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.QIANMU_PLAYWRIGHT_MODULE || 'playwright');
const out = process.env.QIANMU_REVISION_SHOTS;
const host = process.env.QIANMU_REVISION_ST_PUBLIC;
const template = host ? await readFile(path.join(host, 'index.html'), 'utf8') : '';
const read = file => readFile(new URL('../' + file, import.meta.url), 'utf8');
const browser = await chromium.launch({ channel: process.env.QIANMU_BROWSER_CHANNEL || undefined, headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'reduce' });
const errors = [];
const readFailures = [];
page.on('pageerror', e => errors.push(e.message));
page.setDefaultTimeout(5000);
await page.route('**/*', async route => {
    const url = new URL(route.request().url()), file = url.pathname.slice(1);
    if (url.origin !== 'https://revision.test') return route.abort();
    const reply = (body, contentType = 'text/javascript') => route.fulfill({ body, contentType });
    if (host && /^css\/[\w-]+\.css$/.test(file)) {
        try { return reply(await readFile(path.join(host, file), 'utf8'), 'text/css'); }
        catch { return route.abort(); }
    }
    if (!file) return reply('<!doctype html><meta charset=utf-8><meta name="viewport" content="width=device-width,initial-scale=1">' + (host ? '<link rel="stylesheet" href="/host.css">' : '') + '<link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/features/appearance/qianmu-theme-skins.css"><div id="chat"><article class="mes" mesid="1"><div class="mes_buttons"><button class="mes_edit">原生编辑</button></div><div class="mes_text"></div></article></div>', 'text/html');
    if (host && file === 'host.css') return reply(await readFile(path.join(host, 'style.css'), 'utf8'), 'text/css');
    if (file === 'script.js') return reply('export const isGenerating = () => false; export const substituteParams = s => s.replace(/\\{\\{user\\}\\}/g, "阿纨");');
    if (file === 'scripts/extensions/regex/engine.js') return reply('export const getRegexScripts = () => [];');
    if (file === 'api/chats/get') {
        if (readFailures.length) return route.fulfill({ status: readFailures.shift(), body: '' });
        return reply(JSON.stringify(await page.evaluate(() => window.disk)), 'application/json');
    }
    if (/^(features\/[\w/-]+|qianmu-current-chat-source|qianmu-icon-renderer|style)\.(js|css)$/.test(file))
        return reply(await read(file), file.endsWith('.css') ? 'text/css' : 'text/javascript');
    return route.abort();
});
const press = name => page.getByRole('button', { name, exact: true }).click();
const tab = name => page.getByRole('tab', { name, exact: true }).click();
const textbox = page.getByLabel('原文', { exact: true });
const selected = () => textbox.evaluate(e => e.value.slice(e.selectionStart, e.selectionEnd));
const status = () => page.locator('.qm-revision .rev-status').textContent();
// Select inside the rendered floor, as the reader would, then use the chip.
const choose = (from, to = from) => page.evaluate(([a, b]) => {
    const node = ([p, i, n]) => [[...document.querySelectorAll('.mes_text p')][p].childNodes[i], n];
    const [x, m] = node(a), [y, n] = node(b);
    window.getSelection().setBaseAndExtent(x.nodeType === 3 ? x : x.firstChild, m, y.nodeType === 3 ? y : y.firstChild, n);
}, [from, to]);
const chip = page.locator('.qm-revision-chip');
const chipRevise = chip.getByRole('button', { name: '修订所选文字', exact: true });
const viaChip = async (from, to) => { await choose(from, to); await chipRevise.click(); await textbox.waitFor(); };
const dialog = page.locator('dialog.qm-revision');
const undoBar = page.locator('.qm-revision-undo');
const confirmed = () => page.locator('.qm-revision-undo:not([aria-busy])').waitFor();
const dismissed = () => undoBar.waitFor({state: 'detached'});
const saved = () => dialog.waitFor({ state: 'detached' });
const reset = () => page.evaluate(() => window.reset());
const snap = async (name, selector = 'dialog.qm-revision') => {
    if (out) await page.locator(selector).screenshot({ path: path.join(out, name + '.png') });
};
try {
    await page.goto('https://revision.test/', { timeout: 12000 });
    if (host) {
        await page.evaluate(html => {
            const original = new DOMParser().parseFromString(html, 'text/html').querySelector('#message_template .mes');
            const clone = document.importNode(original, true);
            clone.setAttribute('mesid', '1');
            clone.querySelector('.name_text').textContent = '青禾';
            document.querySelector('#chat').replaceChildren(clone);
        }, template);
        await page.addStyleTag({ content: '.mes .ch_name { display: flex; justify-content: space-between; }' });
    }
    await page.addStyleTag({ content: '#chat { width: 100%; height: 90vh; overflow: auto; }' });
    await page.evaluate(async () => {
        const { createRevisionFloor } = await import('/features/prose/qianmu-revision-floor.js');
        const { createQianmuThemeSurfaceController } = await import('/features/appearance/qianmu-theme-surfaces.js');
        const { prepareQianmuPortalBaseline } = await import('/features/appearance/qianmu-appearance-portals.js');
        const themes = createQianmuThemeSurfaceController();
        let mode = 'light';
        window.paint = (theme, tone) => {
            mode = tone;
            themes.setTheme(theme === 'classic' ? null : { theme, mode });
        };
        window.raw = '城外的风停了。\r\n**南枝**收好信，南枝站在檐下。\n<!--南枝-->\n远处传来一声呼唤，南枝回了头。';
        const row = { mes: window.raw, swipe_id: 1, swipes: ['另一页', window.raw] };
        const show = (_floor, display = row) => {
            window.draws = (window.draws || 0) + 1;
            const box = document.querySelector('.mes_text');
            box.innerHTML = '<p>城外的风停了。</p><p><strong>南枝</strong>收好信，南枝站在檐下。</p><span hidden>南枝</span><p>远处传来一声呼唤，南枝回了头。</p><button>摘录</button>';
            if (display.mes !== window.raw) box.innerHTML = display.mes.split(/\r?\n/).map(line => '<p>' + line.replace(/</g, '&lt;') + '</p>').join('');
        };
        show();
        // The collection heart arrives after the revision icon and after another
        // extension's button, as it can in ST; the next refresh moves the icon up.
        window.addHeart = () => {
            const bar = document.querySelector('.mes_buttons'), other = document.createElement('button'), heart = document.createElement('button');
            other.className = 'mes_button';
            other.textContent = '别的';
            heart.className = 'mes_button qm-collection-star';
            heart.textContent = '收藏';
            bar.append(other, heart);
        };
        window.events = [];
        window.collected = [];
        window.settings = { proseLayout: { selectionRevision: true } };
        window.reset = () => {
            row.mes = window.raw;
            row.swipes[1] = window.raw;
            window.disk = structuredClone([{ chat_metadata: {} }, ...window.ctx.chat]);
            window.events.length = 0;
            show();
        };
        window.ctx = { chat: [{ mes: '起始' }, row], characters: [{ name: '甲', avatar: 'x.png', chat: 'one' }],
            characterId: 0, chatId: 'one', chatMetadata: {}, getRequestHeaders: () => ({}),
            eventSource: { emit: async type => {
                window.events.push(type);
                if (type === 'edited' && window.holdDraw) await new Promise(resolve => { window.draw = resolve; });
            } },
            eventTypes: { MESSAGE_EDITED: 'edited', MESSAGE_UPDATED: 'updated' },
            updateMessageBlock: show,
            saveChat: async () => {
                window.events.push('save');
                if (window.fail === 'skip') return;
                if (window.fail === 'throw') throw new Error('offline');
                if (window.hold) await new Promise(resolve => { window.finish = resolve; });
                window.disk = structuredClone([{ chat_metadata: {} }, ...window.ctx.chat]);
            } };
        window.disk = structuredClone([{ chat_metadata: {} }, ...window.ctx.chat]);
        window.tools = createRevisionFloor({ getContext: () => window.ctx, isCurrent: () => true,
            resolveNamespace: async () => 'st-user:demo', notify: text => window.events.push(text),
            assistantSettings: () => window.settings,
            collection: { can: () => !window.collectOff, excerpt: async (_, text) => { window.excerpt = text; }, save: async (element, text) => { window.collected.push(text); return true; } },
            mountPortal: root => {
                prepareQianmuPortalBaseline(root, mode, { inheritTheme: true });
                return themes.register(root);
            } });
        window.tools.refresh(document.querySelector('#chat'));
        window.addHeart();
        window.tools.refresh(document.querySelector('#chat'), 1);
    });
    const entry = page.locator('.qm-revision-entry');
    if (host) {
        const avatar = page.locator('#chat > .mes > .mesAvatarWrapper > .avatar');
        assert.equal(await avatar.count(), 1);
        const displays = await page.evaluate(() => {
            const wrap = document.querySelector('.mesAvatarWrapper'), image = wrap.querySelector('.avatar');
            const inner = image.cloneNode(true), outside = image.cloneNode(true);
            document.querySelector('.mes_text').append(inner);
            document.body.append(outside);
            const nodes = [image, wrap, wrap.querySelector('.mesIDDisplay'), wrap.querySelector('.mes_timer'), wrap.querySelector('.tokenCounterDisplay'), inner, outside];
            const read = () => nodes.map(e => getComputedStyle(e).display);
            const before = read();
            document.body.classList.add('sd-minimal-reading');
            const minimal = read();
            document.body.classList.remove('sd-minimal-reading');
            const after = read();
            inner.remove(); outside.remove();
            return {before, minimal, after};
        });
        assert.notEqual(displays.before[0], 'none');
        assert.deepEqual(displays.minimal, ['none', ...displays.before.slice(1)]);
        assert.deepEqual(displays.after, displays.before);
    }
    assert.equal(await entry.count(), 1);
    assert.equal(await entry.locator('svg').count(), 1, 'the floor entry is an icon');
    assert.equal(await page.locator('.qm-revision-entry[aria-label]').count(), 1);
    assert.equal(await entry.evaluate(e => e.nextElementSibling?.matches('.qm-collection-star')), true, 'the entry sits right before the heart');
    await snap('entry', '.mes_buttons');

    // Layout inserts two empty nodes after a soft break. Touch handles
    // can include either edge, even with an inline quote in the paragraph.
    for (const reverse of [false, true]) {
        await page.evaluate(reverse => {
            const text = '守门人只答了句「请进」，才侧身让客。';
            const row = ctx.chat[1];
            row.mes = row.swipes[1] = '开头。\n' + text + '\n末尾。';
            window.disk = structuredClone([{chat_metadata:{}}, ...ctx.chat]);
            const gap = '<br data-sd-prose-break="1"><span data-sd-prose-gap="1" aria-hidden="true"></span><span data-sd-prose-indent="1" aria-hidden="true"></span>';
            const box = document.querySelector('.mes_text');
            box.innerHTML = '<p>开头。' + gap + '\n守门人只答了句<q>「请进」</q>，才侧身让客。' + gap + '\n末尾。</p>';
            const p = box.firstChild, start = 2, end = p.childNodes.length - 1;
            getSelection().setBaseAndExtent(p, reverse ? end : start, p, reverse ? start : end);
        }, reverse);
        await chip.locator('[data-action="delete"]').click();
        await confirmed();
        assert.equal(await dialog.count(), 0);
        assert.deepEqual(await page.evaluate(() => disk[2].swipes), ['另一页', '开头。\n末尾。']);
        await press('撤回本次修订');
        await dismissed();
        await reset();
    }

    // The chip holds 修订 and 收藏; 收藏 keeps the selected words at once.
    await choose([0, 0, 0], [0, 0, 3]);
    await chip.waitFor();
    assert.deepEqual(await chip.getByRole('button').evaluateAll(list => list.map(b => b.getAttribute('aria-label'))), ['删除所选文字', '修订所选文字', '收藏所选文字', '书摘成图']);
    assert.equal(await chip.locator('svg').count(), 4);
    await snap('chip-pair', '#chat');
    await chip.getByRole('button', { name: '收藏所选文字', exact: true }).click();
    await page.waitForFunction(() => window.events.includes('已收藏'));
    assert.deepEqual(await page.evaluate(() => window.collected), ['城外的']);
    assert.equal(await chip.count(), 0);
    assert.equal(await page.evaluate(() => window.getSelection().isCollapsed), true);
    await reset();

    await choose([0, 0, 0], [0, 0, 3]);
    await press('书摘成图', chip);
    assert.equal(await page.evaluate(() => window.excerpt), '城外的');
    assert.deepEqual(await page.evaluate(() => window.collected), ['城外的']);
    await choose([0, 0, 0], [0, 0, 3]);
    await chip.getByRole('button', { name: '删除所选文字' }).click();
    await page.waitForFunction(() => window.disk[2].mes.startsWith('风停了'));
    assert.equal(await dialog.isVisible(), false);
    await press('撤回本次修订');
    await dismissed();
    assert.deepEqual(await page.evaluate(() => window.events), ['edited','updated','save','edited','updated','save']);
    assert.equal(await page.evaluate(() => window.disk[2].mes === window.raw), true);
    await reset();

    // An ordered Markdown item has no selectable digits. Its continuation
    // begins after a BR and may include several inline quotation elements.
    const item = '5. **夜里的街道**\r\n天黑了。“明天见。”她说，“路上小心。”';
    for (const width of [390, 1280]) {
        await page.setViewportSize({width, height: 844});
        const raw = '4. 上一项\r\n' + item + '\r\n6. 下一项';
        await page.evaluate(raw => {
            const row = ctx.chat[1];
            row.mes = row.swipes[1] = raw;
            window.disk = structuredClone([{chat_metadata: {}}, ...ctx.chat]);
            document.querySelector('.mes_text').innerHTML = '<ol start="4"><li>上一项</li><li><strong>夜里的街道</strong><br>\n天黑了。<q>“明天见。”</q>她说，<q>“路上小心。”</q></li><li>下一项</li></ol>';
            const li = document.querySelector('.mes_text li:nth-child(2)');
            const a = li.querySelector('strong').firstChild, b = li.lastChild.firstChild;
            if (innerWidth < 500) getSelection().setBaseAndExtent(b, b.length, a, 0);
            else getSelection().setBaseAndExtent(a, 0, b, b.length);
        }, raw);
        const remove = chip.getByRole('button', {name: '删除所选文字'});
        if (width === 390) await remove.tap(); else await remove.click();
        await page.waitForFunction(() => window.disk[2].mes === '4. 上一项\r\n6. 下一项');
        assert.equal(await dialog.isVisible(), false);
        assert.deepEqual(await page.evaluate(() => disk[2].swipes), ['另一页', '4. 上一项\r\n6. 下一项']);
        await press('撤回本次修订');
        await dismissed();
        assert.deepEqual(await page.evaluate(() => disk[2].swipes), ['另一页', raw]);
        await reset();
    }
    await page.setViewportSize({width: 390, height: 844});

    // Consecutive cuts and edits recover from a transient read on the first
    // tap. No hidden editor is mounted for cuts, and no success toast appears.
    const cut = async n => {
        const previous = await undoBar.count() && await undoBar.elementHandle();
        await choose([0, 0, 0], [0, 0, n]);
        await chip.getByRole('button', {name: '删除所选文字'}).tap();
        if (previous) await previous.waitForElementState('hidden');
        await chip.waitFor({state:'detached'});
        assert.equal(await dialog.count(), 0);
    };
    readFailures.push(503);
    await cut(3);
    await confirmed();
    assert.ok(await page.evaluate(() => disk[2].mes.startsWith('风停了')));
    await viaChip([0,0,0], [0,0,1]);
    await textbox.fill('雨');
    readFailures.push(502);
    await press('保存');
    await confirmed();
    assert.ok(await page.evaluate(() => disk[2].mes.startsWith('雨停了')));
    await cut(1);
    await confirmed();
    assert.equal(await page.evaluate(() => disk[2].mes.split(/\r?\n/)[0]), '停了。');
    assert.deepEqual(await page.evaluate(() => window.events), Array(3).fill(['edited','updated','save']).flat());
    await press('撤回本次修订');
    await dismissed();
    assert.ok(await page.evaluate(() => disk[2].mes.startsWith('雨停了')));
    await reset();

    readFailures.push(503,503);
    await cut(3);
    await page.waitForFunction(() => window.events.some(e => e.includes('未删除')));
    assert.deepEqual(await page.evaluate(() => [disk[2].mes === raw, ctx.chat[1].mes === raw,
        document.querySelector('.mes_text p').textContent, events.length]), [true,true,'城外的风停了。',1]);
    assert.equal(await dialog.count(), 0);
    assert.equal(await undoBar.count(), 0);
    await reset();
    readFailures.push(403);
    await viaChip([0,0,0], [0,0,3]);
    await textbox.fill('城里的');
    await press('保存');
    await page.getByRole('alert').filter({hasText:/未保存.*未能核对聊天/}).waitFor();
    assert.equal(await textbox.inputValue(), '城里的');
    assert.deepEqual(await page.evaluate(() => window.events), []);
    await page.keyboard.press('Escape'); await press('关闭');
    await reset();

    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.evaluate(() => { window.finish = null; window.hold = true; });
    await cut(3);
    await page.waitForFunction(() => window.finish);
    const clock = undoBar.locator('rect');
    const back = undoBar.getByRole('button', { name: /撤回本次修订/ });
    await back.focus(); await back.blur();
    const savingBox = await undoBar.boundingBox();
    assert.equal(await back.getAttribute('aria-label'), '保存中，点击撤回本次修订');
    assert.equal(await undoBar.locator('.rev-saving').textContent(), '保存中');
    assert.equal(await undoBar.locator('.rev-saving span').evaluateAll(nodes => nodes.filter(n => n.getAnimations().length).length), 3);
    assert.equal(await clock.count(), 0, 'no countdown until confirmed');
    await page.evaluate(() => { window.hold = false; window.finish(); });
    await confirmed();
    await clock.waitFor();
    assert.deepEqual(await undoBar.boundingBox(), savingBox);
    assert.equal(await back.getAttribute('aria-label'), '撤回本次修订');
    await page.waitForFunction(() => document.querySelector('.rev-undo-clock rect')?.getAnimations()[0]?.currentTime > 120);
    await back.focus();
    await page.waitForFunction(() => document.querySelector('.rev-undo-clock rect').getAnimations()[0].playState === 'paused');
    const elapsed = () => clock.evaluate(rect => rect.getAnimations()[0].currentTime);
    const paused = await elapsed();
    await page.waitForTimeout(120);
    assert.ok(Math.abs(await elapsed() - paused) < 5);
    await back.blur();
    await page.waitForTimeout(160);
    assert.ok(await elapsed() > paused + 30);
    await dismissed();
    assert.ok(await page.evaluate(() => disk[2].mes.startsWith('风停了')));
    await page.emulateMedia({reducedMotion:'reduce'});
    await reset();

    // Undo while the host still owns a write waits for that receipt. A second
    // tap on the disabled control cannot produce another reverse edit.
    await page.evaluate(() => { window.finish = null; window.hold = true; });
    await cut(3);
    await page.waitForFunction(() => window.finish);
    await back.tap();
    await page.waitForFunction(() => document.querySelector('.rev-undo-action')?.disabled);
    await undoBar.getByRole('button', { name: '撤回中' }).evaluate(button => button.click());
    assert.deepEqual(await page.evaluate(() => window.events), ['edited','updated','save']);
    await page.evaluate(() => { window.hold = false; window.finish(); });
    await dismissed();
    assert.equal(await page.evaluate(() => disk[2].mes === raw), true);
    assert.deepEqual(await page.evaluate(() => window.events), ['edited','updated','save','edited','updated','save']);
    await reset();

    // Part of a paragraph from the chip: exactly those words. The dialog takes
    // focus, not the text field, so no soft keyboard comes up until a tap.
    await viaChip([1, 0, 0], [1, 0, 2]);
    assert.equal(await textbox.inputValue(), '南枝');
    assert.equal(await selected(), '南枝');
    assert.equal(await page.evaluate(() => document.activeElement?.matches('dialog.qm-revision')), true, 'opening does not focus the editor');
    assert.equal(await page.locator('.rev-floor').count(), 0, 'no floor number');
    assert.equal(await page.locator('.rev-mirror').evaluate(m => m.textContent), await textbox.inputValue() + '\u200b');
    assert.equal(await page.locator('.qm-revision-chip').count(), 0, 'the chip leaves when the editor opens');
    // The page behind dims as lightly as the collection panel and stays sharp.
    assert.deepEqual(await dialog.evaluate(d => { const b = getComputedStyle(d, '::backdrop'); return [b.backgroundColor, b.backdropFilter]; }), ['rgba(0, 0, 0, 0.1)', 'none']);
    // The editor uses the floor's own text size and line height.
    const type = await page.evaluate(() => {
        const p = getComputedStyle(document.querySelector('.mes_text p')), area = getComputedStyle(document.querySelector('.rev-input'));
        return { prose: parseFloat(p.fontSize), editor: parseFloat(area.fontSize), proseRatio: parseFloat(p.lineHeight) / parseFloat(p.fontSize), editorRatio: parseFloat(area.lineHeight) / parseFloat(area.fontSize) };
    });
    assert.equal(type.editor, Math.max(11, type.prose), JSON.stringify(type));
    assert.ok(Math.abs(type.editorRatio - type.proseRatio) < 0.02, JSON.stringify(type));
    // Centred in the viewport, not held to the bottom edge.
    const placed = await dialog.boundingBox();
    assert.ok(Math.abs(placed.y - (844 - placed.y - placed.height)) <= 2, JSON.stringify(placed));
    const editHeight = placed.height;
    await snap('edit-one');
    await textbox.focus();
    await textbox.evaluate(e => e.setSelectionRange(0, 2));
    await page.keyboard.press('Delete');
    assert.equal(await textbox.inputValue(), '');
    await press('撤销');
    assert.equal(await textbox.inputValue(), '南枝');

    // 替换 covers the whole floor; the hit inside a comment waits for a pick.
    await textbox.evaluate(e => e.setSelectionRange(0, 2));
    await tab('替换');
    assert.equal(await page.getByLabel('查找').inputValue(), '南枝');
    await page.getByLabel('替换为').fill('青禾');
    assert.equal(await page.locator('[data-hit]').count(), 4);
    assert.equal(await page.locator('.rev-count').textContent(), '3 / 4');
    assert.equal(await page.locator('[data-hit="2"]').getAttribute('aria-pressed'), 'false');
    await press('全选');
    await press('全不选');
    await press('全选');
    await page.locator('[data-hit="1"]').tap();
    await page.locator('[data-hit="2"]').tap();
    await page.getByLabel('替换为').fill('白露');
    assert.match(await page.locator('[data-hit="0"]').textContent(), /收好信/);
    // The found words sit on a tint; the replacement follows them.
    assert.deepEqual(await page.locator('[data-hit="0"] mark').allTextContents(), ['南枝', '白露']);
    assert.notEqual(await page.locator('[data-hit="0"] mark.is-old').evaluate(m => getComputedStyle(m).backgroundColor), 'rgba(0, 0, 0, 0)');
    await snap('replace');
    await press('替换 2 处');
    assert.equal(await status(), '已替换 2 处');
    assert.deepEqual(await page.evaluate(() => window.events), []);
    // Back on 改写 the panel shrinks to the editor again, and the replaced words
    // inside this window carry a tint until the next keystroke.
    await tab('改写');
    assert.ok(Math.abs((await dialog.boundingBox()).height - editHeight) <= 1, 'the panel fits its pane');
    assert.deepEqual(await page.locator('.rev-mirror .rev-done').allTextContents(), ['白露']);
    assert.notEqual(await page.locator('.rev-mirror .rev-done').evaluate(m => getComputedStyle(m).backgroundColor), 'rgba(0, 0, 0, 0)');
    await snap('replaced');
    await page.evaluate(() => { window.hold = true; });
    await press('保存');
    await page.waitForFunction(() => window.finish);
    assert.equal(await dialog.isVisible(), false);
    assert.equal(await undoBar.locator('.rev-saving').textContent(), '保存中');
    assert.equal(await undoBar.locator('.rev-saving span').evaluateAll(nodes => nodes.some(n => n.getAnimations().length)), false);
    assert.equal(await undoBar.getAttribute('aria-busy'), 'true');
    assert.equal(await undoBar.locator('svg').count(), 0);
    await snap('busy', 'body');
    await choose([0, 0, 3], [0, 0, 6]);
    await chip.waitFor();
    assert.equal(await chipRevise.isDisabled(), true);
    assert.equal(await chip.locator('[data-action="delete"]').isDisabled(), true);
    await chip.locator('[data-action="collect"]').tap();
    assert.equal(await page.evaluate(() => collected.at(-1)), '风停了');
    await choose([0, 0, 0], [0, 0, 2]);
    await chip.waitFor();
    await snap('save-selection', 'body');
    await page.evaluate(() => { window.hold = false; window.finish(); });
    // A save the host has taken closes the panel.
    await saved();
    assert.equal(await chipRevise.isEnabled(), true);
    assert.equal(await page.evaluate(() => getSelection().toString()), '城外');
    assert.deepEqual(await page.evaluate(() => window.events), ['edited', 'updated', 'save', '已收藏']);
    const result = await page.evaluate(() => disk[2]);
    assert.equal(result.mes, '城外的风停了。\r\n**白露**收好信，南枝站在檐下。\n<!--南枝-->\n远处传来一声呼唤，白露回了头。');
    assert.deepEqual(result.swipes, ['另一页', result.mes]);
    await page.waitForTimeout(50);
    assert.deepEqual(await page.evaluate(() => window.events), ['edited', 'updated', 'save', '已收藏'], 'the read-back confirmed quietly');
    // 保存后的「撤回」：贴着聊天区底部居中，点一下把本层原样写回。
    await confirmed();
    assert.equal(await undoBar.locator('.rev-back-label').textContent(), '撤回');
    assert.equal(await undoBar.locator('.rev-back-label').evaluate(n => getComputedStyle(n).opacity), '1');
    assert.equal(await undoBar.locator('svg').count(), 0, 'reduced motion');
    const placedBar = await undoBar.boundingBox(), chatBox = await page.locator('#chat').boundingBox();
    assert.ok(Math.abs(placedBar.x + placedBar.width / 2 - (chatBox.x + chatBox.width / 2)) <= 2, JSON.stringify([placedBar, chatBox]));
    await snap('undo', 'body');
    await undoBar.getByRole('button', { name: '撤回本次修订', exact: true }).click();
    await dismissed();
    assert.equal(await page.evaluate(() => disk[2].mes), await page.evaluate(() => raw));
    assert.equal(await undoBar.count(), 0);
    await reset();
    // Selection starts during preview, before ST reaches updateMessageBlock.
    // The second draw must preserve the exact occurrence without a second tap.
    await entry.click(); await textbox.fill('这句先改。\n新句重复，新句。');
    await page.evaluate(() => { window.holdDraw = true; });
    await press('保存');
    await page.waitForFunction(() => window.draw);
    await choose([1, 0, 5], [1, 0, 7]);
    await chip.waitFor();
    assert.equal(await chipRevise.isDisabled(), true);
    await page.evaluate(() => { window.holdDraw = false; window.draw(); });
    await saved();
    assert.equal(await page.evaluate(() => getSelection().toString()), '新句');
    await chipRevise.tap();
    assert.equal(await selected(), '新句');
    await textbox.fill('末句');
    await press('保存'); await saved();
    assert.equal(await page.evaluate(() => disk[2].mes), '这句先改。\n新句重复，末句。');
    await reset();
    // Hold both asynchronous boundaries. Scroll once before the host accepts
    // the preview, again before it finishes, and monitor every painted frame.
    await page.evaluate(() => {
        const tail = document.createElement('div');
        tail.id = 'tail'; tail.style.cssText = 'height:3200px;flex:none';
        document.querySelector('#chat').append(tail);
        window.holdDraw = window.hold = true;
        window.draw = window.finish = null;
        window.draws = 0;
    });
    await entry.click(); await textbox.fill('第一行。\n第二行。'); await press('保存');
    await page.waitForFunction(() => window.draw);
    const watchScroll = top => page.evaluate(y => {
        const chat = document.querySelector('#chat');
        chat.scrollTo({top: y, behavior: 'instant'});
        window.positions = [];
        cancelAnimationFrame(window.track);
        const sample = () => { window.positions.push(chat.scrollTop); window.track = requestAnimationFrame(sample); };
        sample();
    }, top);
    const stable = async top => {
        await page.waitForFunction(() => positions.length >= 4);
        const actual = await page.evaluate(() => positions);
        assert.ok(actual.every(y => Math.abs(y - top) <= 1), JSON.stringify(actual.slice(-12)));
    };
    await watchScroll(650);
    await page.evaluate(() => { window.holdDraw = false; window.draw(); });
    await page.waitForFunction(() => window.finish);
    await stable(650);
    await watchScroll(1200);
    await page.evaluate(() => { window.hold = false; window.finish(); });
    await saved(); await confirmed();
    await stable(1200);
    assert.equal(await page.evaluate(() => window.draws), 1, 'same preview is drawn only once');
    await page.evaluate(() => { cancelAnimationFrame(window.track); document.getElementById('tail').remove(); });
    await reset();
    // Opening another revision retires a bar that is still showing.
    await entry.click(); await textbox.fill('换一句。'); await press('保存'); await saved();
    await undoBar.waitFor();
    await entry.click(); await textbox.waitFor();
    assert.equal(await undoBar.count(), 0);
    await press('关闭');
    await reset();

    // Several paragraphs: cut at both ends; the bold pair comes along whole.
    await viaChip([1, 0, 0], [2, 0, 4]);
    assert.equal(await textbox.inputValue(), '**南枝**收好信，南枝站在檐下。\n<!--南枝-->\n远处传来');
    assert.equal(await selected(), '南枝**收好信，南枝站在檐下。\n<!--南枝-->\n远处传来');
    assert.deepEqual(await page.locator('.rev-mirror .rev-mark').allTextContents(), ['**', '**', '<!--南枝-->']);
    await snap('edit-many');
    await textbox.fill('改过了。');
    await page.evaluate(() => paint('editorial', 'dark'));
    assert.equal(await textbox.inputValue(), '改过了。');
    await page.keyboard.press('Escape');
    await page.getByText(/未保存的修订/).waitFor();
    await press('关闭');
    assert.equal(await page.locator('dialog.qm-revision').count(), 0);
    await page.evaluate(() => paint('classic', 'light'));

    // The floor icon with nothing selected opens the whole floor. Macros are
    // filled in on save; clearing a window deletes those lines.
    await entry.click();
    assert.equal(await textbox.inputValue(), (await page.evaluate(() => raw)).replace(/\r/g, ''));
    assert.equal(await selected(), '');
    await textbox.fill('新开头，{{user}}。\n**南枝**收好信。');
    await page.keyboard.press('Control+s');
    await saved();
    assert.equal(await page.evaluate(() => disk[2].mes), '新开头，阿纨。\n**南枝**收好信。');
    await reset();
    // A whole paragraph as seen opens that raw line; clearing it deletes the line.
    await viaChip([2, 0, 0], [2, 0, 15]);
    assert.equal(await textbox.inputValue(), '远处传来一声呼唤，南枝回了头。');
    await textbox.fill('');
    await press('保存');
    await saved();
    assert.equal(await page.evaluate(() => disk[2].mes), '城外的风停了。\r\n**南枝**收好信，南枝站在檐下。\n<!--南枝-->');
    await reset();

    // A long floor: the editor grows, then scrolls as one piece; typing keeps the caret in view.
    await entry.click();
    await textbox.fill(Array.from({ length: 60 }, (_, i) => '第' + i + '行，足够长的一句话用来测试换行与滚动。').join('\n'));
    await textbox.press('Control+End');
    await page.keyboard.type('尾');
    const metrics = await page.evaluate(() => {
        const frame = document.querySelector('.rev-editor'), area = document.querySelector('.rev-input'), mirror = document.querySelector('.rev-mirror');
        return { inner: area.scrollHeight - area.clientHeight, same: Math.abs(area.offsetHeight - mirror.offsetHeight), scrolled: frame.scrollTop, room: frame.scrollHeight - frame.clientHeight };
    });
    assert.ok(metrics.inner <= 1 && metrics.same <= 1, JSON.stringify(metrics));
    assert.ok(metrics.room > 0 && metrics.scrolled >= metrics.room - 2, JSON.stringify(metrics));
    await page.keyboard.press('Escape');
    await press('关闭');

    // A failed save keeps the draft and offers a copy.
    await page.evaluate(() => { window.fail = 'throw'; });
    await viaChip([1, 1, 0], [1, 1, 3]);
    await tab('替换');
    assert.equal(await page.getByLabel('查找').inputValue(), '收好信');
    await page.getByLabel('查找').fill('无此词');
    await snap('empty');
    await page.getByLabel('查找').fill('南枝');
    await page.getByLabel('替换为').fill('青禾');
    await press('替换 3 处');
    await press('保存');
    await page.getByText(/保存未确认/).waitFor();
    await snap('unknown');
    assert.equal(await textbox.isVisible(), true);
    const locked = page.getByRole('tab', { name: '替换', exact: true });
    assert.equal(await locked.isDisabled(), true);
    await page.getByRole('tab', { name: '改写', exact: true }).press('ArrowRight');
    assert.equal(await textbox.isVisible(), true);
    const whole = '城外的风停了。\n**青禾**收好信，青禾站在檐下。\n<!--南枝-->\n远处传来一声呼唤，青禾回了头。';
    assert.equal(await textbox.inputValue(), whole);
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {configurable: true, value: undefined}));
    await press('复制草稿');
    assert.equal(await selected(), whole);
    await page.evaluate(() => { delete navigator.clipboard; });
    assert.equal(await textbox.evaluate(e => e.readOnly), true);
    assert.equal(await page.getByRole('button', { name: '复制草稿', exact: true }).count(), 1);
    await press('关闭');
    await press('关闭');
    await reset();
    // ST may swallow a failed request. Only read-back releases the draft.
    await page.evaluate(() => { window.fail = 'skip'; });
    await viaChip([1, 1, 0], [1, 1, 3]);
    await textbox.fill('收起信');
    await press('保存');
    await page.getByRole('alert').filter({hasText:/保存未确认/}).waitFor();
    assert.equal(await textbox.inputValue(), (await page.evaluate(() => raw)).replace(/\r/g, '').replace('收好信', '收起信'));
    assert.equal(await textbox.evaluate(e => e.readOnly), true);
    assert.equal(await undoBar.count(), 0);
    assert.equal(await page.evaluate(() => events.filter(x => x === 'save').length), 1);
    await press('关闭');
    await press('关闭');
    await page.evaluate(() => { window.fail = false; });
    await reset();

    // 「正文修订」关掉只收走楼层图标和浮钮的修订；收藏跟「正文收藏」自己的开关。
    await page.evaluate(() => { window.settings.proseLayout.selectionRevision = false; tools.refresh(document.querySelector('#chat')); });
    assert.equal(await entry.count(), 0);
    await choose([0, 0, 0], [0, 0, 3]);
    await chip.waitFor();
    assert.deepEqual(await chip.getByRole('button').evaluateAll(list => list.map(b => b.getAttribute('aria-label'))), ['收藏所选文字', '书摘成图']);
    await snap('chip-collect-only', '#chat');
    await page.evaluate(() => { window.collectOff = true; window.getSelection().removeAllRanges(); });
    await chip.waitFor({ state: 'detached' });
    await choose([0, 0, 0], [0, 0, 3]);
    await page.waitForTimeout(600);
    assert.equal(await chip.count(), 0, 'both switches off: no chip');
    await page.evaluate(() => { window.collectOff = false; window.settings.proseLayout.selectionRevision = true; window.getSelection().removeAllRanges(); tools.refresh(document.querySelector('#chat')); });
    await choose([0, 0, 0], [0, 0, 3]);
    await chip.waitFor();
    assert.equal(await chip.getByRole('button').count(), 4);
    await page.evaluate(() => window.getSelection().removeAllRanges());
    await chip.waitFor({ state: 'detached' });
    assert.equal(await entry.count(), 1);
    assert.equal(await entry.evaluate(e => e.nextElementSibling?.matches('.qm-collection-star')), true);

    if (out) {
        await mkdir(out, { recursive: true });
        // Same DOM checks as the project design audit, applied to this independent
        // portal instead of a main-panel tab. The skill is local and optional.
        const measure = process.env.QIANMU_AUDIT_SCRIPT;
        const source = measure ? await readFile(measure, 'utf8') : '';
        const audit = measure && source.slice(source.indexOf('const AUDIT = ') + 14, source.indexOf('\n};', source.indexOf('const AUDIT = ')) + 2);
        const results = [];
        for (const theme of ['classic', 'editorial', 'glass']) for (const mode of ['light', 'dark']) {
            await page.evaluate(([t, m]) => paint(t, m), [theme, mode]);
            await page.setViewportSize({ width: 390, height: 844 });
            await choose([1, 0, 0], [2, 0, 4]);
            await chip.waitFor();
            await snap([theme, mode, 'chip'].join('-'), '#chat');
            await chipRevise.click();
            await textbox.waitFor();
            for (const screen of ['edit', 'replace', 'failure']) {
                if (screen === 'failure') {
                    await tab('改写');
                    await textbox.fill('修订草稿');
                    readFailures.push(403);
                    await press('保存');
                    await page.getByRole('alert').filter({hasText:/未保存/}).waitFor();
                }
                if (screen === 'replace') {
                    await tab('替换');
                    await page.getByLabel('查找').fill('南枝');
                    await page.getByLabel('替换为').fill('青禾');
                    await page.locator('[data-hit="1"]').click();
                }
                for (const width of [320, 390, 768, 1280, 1440, 740]) {
                    const name = [theme, mode, screen, width].join('-');
                    const height = width === 740 ? 310 : width === 320 ? 568 : 844;
                    await page.setViewportSize({ width, height });
                    await page.waitForFunction(() => Math.abs(parseFloat(document.querySelector('dialog').style.getPropertyValue('--rev-height')) - innerHeight) < 2);
                    const box = await page.locator('dialog').boundingBox();
                    assert.ok(box.y >= 0 && box.y + box.height <= height + 1, name);
                    if ([390, 1280].includes(width) || mode === 'light' && theme === 'classic') await snap(name);
                    if (measure) results.push({ name, ...await page.evaluate('(' + audit + ')("dialog.qm-revision")') });
                }
            }
            await press('关闭');
            await press('关闭');
            await page.emulateMedia({reducedMotion:'no-preference'});
            await page.evaluate(() => { window.finish = null; window.hold = true; });
            await cut(3);
            await page.waitForFunction(() => window.finish);
            for (const width of [390,1280]) {
                const name = [theme, mode, 'saving', width].join('-');
                await page.setViewportSize({width, height:844});
                await page.waitForTimeout(200);
                await snap(name, '.qm-revision-undo');
                if (measure) results.push({ name, ...await page.evaluate('(' + audit + ')(".qm-revision-undo")') });
            }
            await page.evaluate(() => { window.hold = false; window.finish(); });
            await confirmed();
            await back.focus();
            await clock.waitFor();
            await clock.evaluate(rect => { rect.getAnimations()[0].currentTime = 1300; });
            await undoBar.locator('.rev-saving').waitFor({state:'hidden'});
            for (const width of [320,390,768,1280,1440,740]) {
                const name = [theme, mode, 'undo', width].join('-');
                const height = width === 740 ? 310 : width === 320 ? 568 : 844;
                await page.setViewportSize({ width, height });
                await page.waitForFunction(() => {
                    const r = document.querySelector('.qm-revision-undo').getBoundingClientRect();
                    const chat = document.querySelector('#chat').getBoundingClientRect();
                    return Math.abs(r.left + r.right - chat.left - chat.right) < 4 && r.bottom <= innerHeight;
                });
                const box = await back.boundingBox(), frame = await clock.boundingBox(), outer = await undoBar.boundingBox();
                assert.ok(box.width >= 44 && box.height >= 44 && outer.height <= 32 && ['x','y','width','height'].every(k => Math.abs(outer[k] - frame[k]) < 1), JSON.stringify({name, box, frame, outer}));
                if ([390,1280].includes(width)) await snap(name,'.qm-revision-undo');
                if (measure) results.push({ name, ...await page.evaluate('(' + audit + ')(".qm-revision-undo")') });
            }
            await back.tap(); await dismissed(); await reset();
            await page.emulateMedia({reducedMotion:'reduce'});
        }
        await writeFile(path.join(out, 'report.json'), JSON.stringify(results, null, 2));
        const issues = results.filter(r => r.rootOffscreen || r.pageOverflowX || ['overflow', 'smallText', 'tinyHit', 'smallHit', 'contrast', 'clipped'].some(k => r.counts[k]));
        console.log('render audit', results.length, 'issues', issues.length, issues[0] || '');
        assert.equal(issues.length, 0);
    }
    await page.evaluate(() => tools.dispose());
    assert.equal(await page.locator('.qm-revision-entry, .qm-revision, .qm-revision-chip').count(), 0);
    assert.deepEqual(errors, []);
    console.log('Revision entry order, chip with collect, exact windows, editor type and focus, light backdrop, replace tint, replaced spans, fitting panel, save-and-close, undo after save, macros, line delete, failed and skipped saves, separate switches, disposal passed.');
} finally {
    await page.unrouteAll({behavior:'wait'});
    await browser.close();
}
