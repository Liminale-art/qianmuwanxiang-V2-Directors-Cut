// Offline fixture for 正文收藏: list, rules, read, edit and the floor's capture
// box in all appearances. A fake store stands in for the account file; no ST
// chat is opened and no HTTP request leaves the page.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.QIANMU_PLAYWRIGHT_MODULE || 'playwright');
const out = process.env.QIANMU_COLLECTION_SHOTS;
const host = process.env.QIANMU_COLLECTION_ST_PUBLIC;
const before = process.env.QIANMU_COLLECTION_BEFORE === '1';
const read = file => readFile(new URL('../' + file, import.meta.url), 'utf8');
const browser = await chromium.launch({ channel: process.env.QIANMU_BROWSER_CHANNEL || undefined, headless: true });
// A fine pointer, so the desktop scrollbar shows; phone widths hide it by width alone.
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
const errors = [];
page.on('requestfailed', req => { if (req.resourceType() === 'script') console.error('script', req.url(),req.failure()); });
page.on('pageerror', e => errors.push(e.message));
page.setDefaultTimeout(5000);
await page.route('**/*', async route => {
    const url = new URL(route.request().url()), file = url.pathname.slice(1);
    if (url.origin !== 'https://collection.test') return route.abort();
    const reply = (body, contentType = 'text/javascript') => route.fulfill({ body, contentType });
    if (host && /^css\/[\w-]+\.css$/.test(file)) {
        try { return reply(await readFile(path.join(host, file), 'utf8'), 'text/css'); }
        catch { return route.abort(); }
    }
    if (!file) return reply('<!doctype html><meta charset=utf-8><meta name="viewport" content="width=device-width,initial-scale=1">'
        + (host ? '<link rel="stylesheet" href="/host.css">' : '')
        + '<link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/features/appearance/qianmu-theme-skins.css">'
        + '<div id="chat"><article class="mes" mesid="3"><div class="mes_text"><p>城外的风停了。南枝收好信，站在檐下看了很久。</p><p>远处传来一声呼唤，她回了头，雨就落下来了。</p></div></article></div>', 'text/html');
    if (host && file === 'host.css') return reply(await readFile(path.join(host, 'style.css'), 'utf8'), 'text/css');
    if (/^(features\/[\w/-]+|vendor\/noble-hashes-2\.4\.0\/[\w-]+|qianmu-[\w-]+|style)\.(js|css)$/.test(file))
        return reply(await read(file), file.endsWith('.css') ? 'text/css' : 'text/javascript');
    return route.abort();
});
const snap = async (name, selector) => {
    if (out) await page.locator(selector).first().screenshot({ path: path.join(out, name + '.png') });
};
const panel = page.locator('dialog.qm-collection-panel');
const capture = page.locator('dialog.qm-collection-capture');
const press = (name, scope = page) => scope.getByRole('button', { name, exact: true }).click();
try {
    await page.goto('https://collection.test/', { timeout: 12000 });
    await page.addStyleTag({ content: '#chat { padding: 24px; font-size: 15px; line-height: 1.7; }' });
    await page.evaluate(async () => {
        const { createDocumentSession } = await import('/qianmu-document-session.js');
        const { createTextCollection } = await import('/qianmu-text-collection.js');
        const panelModule = await import('/features/text-collection/qianmu-text-collection-panel.js');
        const captureModule = await import('/features/text-collection/qianmu-text-collection-capture.js');
        const { createQianmuThemeSurfaceController } = await import('/features/appearance/qianmu-theme-surfaces.js');
        const { prepareQianmuPortalBaseline } = await import('/features/appearance/qianmu-appearance-portals.js');
        for (const url of [panelModule.TEXT_COLLECTION_STYLESHEET, captureModule.TEXT_COLLECTION_CAPTURE_STYLESHEET]) {
            const link = document.createElement('link');
            link.rel = 'stylesheet'; link.href = url.href;
            await new Promise(resolve => { link.onload = resolve; document.head.append(link); });
        }
        const day = n => new Date(Date.UTC(2026, 11, n, 8, 30)).toISOString();
        const here = '["character","st-user:demo","青禾 - 2026-12-01","k1"]', there = '["character","st-user:demo","南枝 - 2026-11-02","k2"]';
        const texts = [
            '城外的风停了。南枝收好信，站在檐下看了很久，直到灯一盏一盏亮起来。',
            '“你若是怕，就把手给我。”她说这话时没有看他，只看着河面上碎开的月亮。',
            '雨落了一夜，檐角的铜铃也响了一夜。天亮时院子里全是青色的落叶。',
            '他把那封信折成四折，又展开，再折回去。纸上的字已经被摸得发毛。',
            '长街尽头有人在唱旧曲，调子拖得很长，像是唱给很多年前的自己听。',
            '她说，等这场雪停了，我们就去山那边看看。可是雪一直没有停。',
            '书页翻到最后一章，灯芯噼啪一声，屋里忽然安静下来。',
            '“明天见。”“嗯，明天见。”两个人都知道，明天不会再见了。',
            '码头的船一条接一条离开，只剩下她站在潮湿的木板上，数着远去的帆。',
        ];
        const items = texts.map((text, i) => ({ id: 'item-' + i, text, charName: i % 3 === 2 ? '南枝' : '青禾', userName: '阿纨',
            createdAt: day(i + 1), updatedAt: day(i + 1), source: { chatId: i % 2 ? here : there, messageId: JSON.stringify(['assistant', 'm' + i]) } }));
        let remote = { exists: true, fingerprint: '1'.padStart(64, '0'), value: { version: 2, items,
            organization: { folders: [{ id: 'folder-1', name: '雨夜' }], entries: [
                { itemId: 'item-2', folderId: 'folder-1', tags: ['雨', '院子'] },
                { itemId: 'item-5', folderId: null, tags: ['雪'] },
            ] } } };
        let revision = 1;
        const store = {
            async read(_slot, options) { options.guard(); return structuredClone(remote); },
            async write(_slot, value, options) {
                options.guard();
                if (options.expectedFingerprint !== remote.fingerprint) throw Object.assign(Error('conflict'), { code: 'st_account_storage_conflict' });
                remote = { exists: true, fingerprint: String(++revision).padStart(64, '0'), value: structuredClone(value) };
                return structuredClone(remote);
            },
        };
        const session = createDocumentSession({ store, slot: 'collection-browser', isCurrent: () => true });
        const collection = createTextCollection({ session });
        const themes = createQianmuThemeSurfaceController();
        const parent = document.createElement('section');
        parent.className = 'qm-collection-portal';
        for (const [name, value] of [['--qm-prose-size', '15px'], ['--qm-prose-line-height', '1.7'], ['--qm-prose-letter-spacing', 'normal']]) parent.style.setProperty(name, value);
        document.body.append(parent);
        let release = null;
        window.paint = (theme, tone) => {
            release?.();
            prepareQianmuPortalBaseline(parent, tone, { inheritTheme: true });
            themes.setTheme(theme === 'classic' ? null : { theme, mode: tone });
            release = themes.register(parent);
        };
        window.paint('classic', 'light');
        const floors = new Map(items.filter(item => item.source.chatId === here).map((item, i) => [item.source.messageId, 3 + i * 4]));
        window.jumps = [];
        window.collection = collection;
        window.chatHere = here;
        window.view = panelModule.createTextCollectionPanel({ parent, collection, isCurrent: () => true,
            copyText: async () => {}, onExportImage: async () => {},
            locateFloor: () => source => source?.chatId === here ? floors.get(source.messageId) ?? null : null,
            onJumpFloor: floor => window.jumps.push(floor),
            currentChat: () => here,
            enabled: { read: () => true, write: () => {} },
            tagRules: { read: () => [{ name: 'thinking', action: 'remove' }], write: () => {} } });
        window.capture = captureModule.createTextCollectionCapture({ parent, isCurrent: () => true,
            onSelect: (input, selection) => window.view.collect(input, selection),
            onBrowse: () => window.view.open(),
            ...captureModule.textCollectionCaptureEntries(collection) });
        window.floorInput = { text: '城外的风停了。南枝收好信，站在檐下看了很久。\n\n远处传来一声呼唤，她回了头，雨就落下来了。',
            charName: '青禾', userName: '阿纨', source: items[1].source };
    });

    // Newest first; this chat's collections ahead of the rest.
    await page.evaluate(() => view.open());
    await panel.locator('.qm-collection-row').first().waitFor();
    if (!before) {
        assert.match(await panel.locator('.qm-collection-date').first().textContent(), /^\d{4}-\d{2}-\d{2}$/);
        const order = await panel.locator('.qm-collection-entry').evaluateAll(list => list.map(e => e.dataset.itemId));
        assert.deepEqual(order, ['item-7', 'item-5', 'item-3', 'item-1', 'item-8', 'item-6', 'item-4', 'item-2', 'item-0'], 'this chat first, newest first');
        const rules = panel.getByRole('button', { name: '标签规则', exact: true });
        assert.equal(await rules.locator('svg').getAttribute('data-qm-glyph'), 'qm-regular-code', 'the rules icon is the code brackets, not a funnel');
        // Rows share one height; the floor column keeps the dates in a line.
        const rows = await panel.locator('.qm-collection-row').evaluateAll(list => list.map(row => [Math.round(row.getBoundingClientRect().height), Math.round(row.querySelector('.qm-collection-date').getBoundingClientRect().right)]));
        assert.equal(new Set(rows.map(([h]) => h)).size, 1, JSON.stringify(rows));
        assert.ok(rows[0][0] <= 60, JSON.stringify(rows));
        assert.equal(new Set(rows.map(([, right]) => right)).size, 1, JSON.stringify(rows));
        // The capture box goes straight to the library.
        await page.evaluate(() => { view.close(); return window.collection.open(); });
        await page.evaluate(() => capture.open(floorInput));
        await press('全部收藏', capture);
        await panel.locator('.qm-collection-row').first().waitFor();
        assert.equal(await capture.count(), 0);
        // Scrollbars: a thin 6px gutter with a fine pointer, none at phone width.
        await page.setViewportSize({ width: 1280, height: 844 });
        assert.equal(await panel.locator('.qm-collection-list').evaluate(l => l.offsetWidth - l.clientWidth), 6);
        await page.setViewportSize({ width: 390, height: 844 });
        assert.equal(await panel.locator('.qm-collection-list').evaluate(l => l.offsetWidth - l.clientWidth), 0);
    }

    if (!before) {
        await page.evaluate(() => { view.close(); capture.close(); capture.open(floorInput); });
        await press('选段收藏', capture);
        await press('选择第 1 段', capture);
        await press('确认选段', capture);
        await capture.waitFor({ state: 'detached' });
        const id = await page.evaluate(() => collection.state().items.at(-1).id);
        assert.equal(await page.evaluate(() => collection.state().items.at(-1).text), '城外的风停了。南枝收好信，站在檐下看了很久。');
        await page.evaluate(() => capture.open(floorInput));
        await press('删除收藏：' + id, capture);
        await page.waitForFunction(key => !collection.state().items.some(item => item.id === key), id);
        await page.evaluate(() => { capture.close(); return view.open(); });
        await press('管理文件夹', panel);
        await page.getByLabel('新文件夹名称').fill('春天');
        await press('新建文件夹');
        await page.waitForFunction(() => collection.state().organization.folders.some(f => f.name === '春天'));
        await page.keyboard.press('Escape');
        await page.evaluate(() => view.close());
        // Open the same transient workspace as the selection shortcut. A
        // custom ratio must be undone by switching templates, including on touch.
        await page.evaluate(async () => {
            const { createExcerptStudio, collectionExcerptSource } = await import('/qianmu-excerpt-studio.js');
            const parent = document.querySelector('.qm-collection-portal');
            let settings = {};
            window.studio = createExcerptStudio({ parent, settings: { read: () => settings, write: v => { settings = v; } },
                download: () => {}, verifyAccount: async () => 'st-user:demo', namespace: 'st-user:demo' });
            const source = collectionExcerptSource({ read: () => ({state: collection.state()}) });
            window.openStudio = (extra = {}) => studio.open({key: '', transient: true, body: floorInput.text, sources: [source], ...extra});
            await openStudio();
        });
        const tools = page.locator('.qm-xs-tools'), ratio = page.getByLabel('比例', { exact: true });
        await tools.waitFor();
        await page.setViewportSize({width: 1280, height: 844});
        if (!await ratio.isVisible()) await page.getByText('属性', {exact: true}).first().click();
        await ratio.selectOption('custom');
        await page.getByLabel('比例宽').fill('13');
        await page.getByLabel('比例宽').press('Tab');
        await page.waitForFunction(() => document.querySelector('select[aria-label="比例"]')?.value === 'custom');
        await press('模板');
        await page.locator('.qm-xs-menu-head').first().click();
        await page.locator('.qm-xs-menu-main').filter({hasText: '杂志'}).first().click();
        await page.waitForFunction(() => document.querySelector('select[aria-label="比例"]')?.value === 'tpl');
        await press('撤销');
        await page.waitForFunction(() => document.querySelector('select[aria-label="比例"]')?.value === 'custom');
        await press('重做');
        await page.waitForFunction(() => document.querySelector('select[aria-label="比例"]')?.value === 'tpl');
        if (out) {
            await mkdir(out, {recursive: true});
            for (const theme of ['classic', 'editorial', 'glass']) for (const mode of ['light', 'dark']) {
                await page.evaluate(pair => paint(...pair), [theme, mode]);
                for (const width of [320, 390, 768, 1280, 1440, 740]) {
                    await page.setViewportSize({width, height: width === 740 ? 390 : 844});
                    const geometry = await tools.evaluate(rail => [...rail.querySelectorAll('button:not([hidden])')].map(b => {
                        const box = b.getBoundingClientRect(), glyph = b.querySelector('svg').getBoundingClientRect();
                        return [box.x, box.y, box.width, box.height, glyph.width, glyph.height];
                    }));
                    assert.equal(geometry.length, 11);
                    const axis = width > 760 ? 1 : 0, step = geometry[1][axis] - geometry[0][axis];
                    for (const [i, g] of geometry.entries()) {
                        assert.ok(g[2] >= 32 && g[3] >= 32 && g[4] === 20 && g[5] === 20, JSON.stringify(g));
                        if (i && i !== 5) assert.ok(Math.abs(g[axis] - geometry[i-1][axis] - step) < 1, JSON.stringify(geometry));
                    }
                    if ([390, 1280].includes(width)) await snap([theme, mode, 'tools', width].join('-'), '.qm-xs-tools');
                }
            }
        }
        const studio = page.locator('dialog.qm-xs'), props = studio.locator('[data-tab="props"]'), layers = studio.locator('[data-tab="layers"]');
        const canvas = studio.locator('.qm-xs-canvas'), ink = canvas.locator('.qm-el.qm-ink');
        const active = async (name, title) => {
            assert.deepEqual(await tools.locator('button[aria-pressed="true"]:not(.qm-xs-toggle)').evaluateAll(list => list.map(b => b.getAttribute('aria-label'))), [name]);
            assert.deepEqual(await studio.evaluate(node => ['brush', 'hand', 'multi'].filter(key => node.classList.contains('is-' + key))),
                ({画笔: ['brush'], 抓手: ['hand'], 多选: ['multi']})[name] || []);
            if (title) {
                assert.equal(await props.getAttribute('aria-selected'), 'true');
                assert.equal(await studio.locator('.qm-xs-props-title').textContent(), title);
            }
        };
        const drag = async (node, dx, dy) => {
            const {x, y, width, height} = await node.boundingBox();
            const across = x + width / 2, down = y + height / 2;
            await page.mouse.move(across, down);
            await page.mouse.down();
            await page.mouse.move(across + dx, down + dy, {steps: 6});
            await page.mouse.up();
        };
        for (const width of [1280, 390]) {
            await page.setViewportSize({width, height: 844});
            await page.evaluate(() => openStudio({dialogue: {messages: [{text: '书友'}]}, annotations: [{id: '1', note: '批注'}]}));
            await active('选择');
            await press('画笔', tools);
            await active('画笔', '画笔');
            await drag(canvas, 26, 16);
            assert.equal(await ink.count(), 1);
            const first = await ink.boundingBox();
            await drag(canvas, -32, -15);
            assert.ok((await ink.boundingBox()).width > first.width);
            assert.equal(await ink.count(), 1);
            await press('橡皮', studio);
            await drag(canvas, 20, 14);
            await active('画笔', '画笔');
            assert.equal(await ink.count(), 1);
            await press('画笔', studio.locator('.qm-xs-panel'));
            await press('形状', tools);
            await page.keyboard.press('Escape');
            await active('画笔', '画笔');
            await layers.click();
            await studio.locator('.qm-xs-layer-main').filter({hasText: '笔迹'}).first().click();
            await active('画笔');
            for (const name of ['文本框', '线条', '头像框', '图片框', '形状', '书友对话', '批注']) {
                if (name !== '文本框') await press('画笔', tools);
                await press(name, tools);
                if (name === '形状') await press('矩形', studio.locator('.qm-xs-shapes'));
                await active(name, name === '形状' ? '矩形' : name);
                assert.ok(await studio.locator('.qm-xs-props-title').isVisible());
                if (name === '文本框') {
                    await page.keyboard.insertText('甲乙');
                    await page.keyboard.press('ArrowLeft');
                    await press('插入摘录', tools);
                    await studio.locator('.qm-xs-source-row').first().click();
                    const para = studio.locator('.qm-xs-source-para').first();
                    const words = await para.textContent();
                    await para.click(); await press('插入', studio);
                    await active('文本框', '文本框');
                    assert.equal(await canvas.locator('.qm-el.qm-text').last().textContent(), '甲' + words + '乙');
                }
                if (name === '头像框') {
                    const avatar = canvas.locator('.qm-el.qm-image').last(), before = await avatar.boundingBox();
                    await drag(avatar, 37, 23);
                    assert.ok((await avatar.boundingBox()).x > before.x + 10, 'drag moves the new frame');
                    await active('头像框', '头像框');
                    await snap('avatar-' + width, 'dialog.qm-xs');
                }
                assert.equal(await ink.count(), 1, name);
            }
            await press('抓手', tools); await active('抓手');
            await press('线条', tools); await active('线条', '线条');
            await press('多选', tools); await active('多选');
            await press('图片框', tools); await active('图片框', '图片框');
            await press('画笔', tools); await layers.click();
            await studio.locator('.qm-xs-layer-main').filter({hasText: '图片框'}).first().click();
            await active('选择');
            await props.click(); await active('选择', '图片框');
            if (width === 390) {
                await props.click();
                await press('画笔', tools); await press('线条', tools);
                await active('线条', '线条');
                await props.click();
                assert.ok(await studio.locator('.qm-xs-props-title').isVisible());
            }
            await press('画笔', tools);
            await page.evaluate(() => { studio.close(); return openStudio(); });
            await active('选择');
        }
        await page.evaluate(() => studio.dispose());
    }

    const views = ['list', 'rules', 'read', 'edit', 'capture', 'paragraphs'];
    async function show(screen) {
        // Leave no draft behind, or every later list shows 「继续未保存的编辑」.
        if (await panel.getByRole('button', { name: '取消编辑', exact: true }).isVisible().catch(() => false)) await press('取消编辑', panel);
        await page.evaluate(() => { view.close(); capture.close(); });
        if (screen === 'capture' || screen === 'paragraphs') {
            await page.evaluate(() => window.collection.open());
            await page.evaluate(() => capture.open(floorInput));
            if (screen === 'paragraphs') await press('选段收藏', capture);
            return capture;
        }
        await page.evaluate(() => view.open());
        await panel.locator('.qm-collection-row').first().waitFor();
        if (screen === 'rules') await press('标签规则', panel);
        if (screen === 'read' || screen === 'edit') await panel.locator('.qm-collection-entry').nth(1).click();
        if (screen === 'edit') await press('编辑收藏', panel);
        return panel;
    }
    if (out) {
        await mkdir(out, { recursive: true });
        const measure = process.env.QIANMU_AUDIT_SCRIPT;
        const source = measure ? await readFile(measure, 'utf8') : '';
        const audit = measure && source.slice(source.indexOf('const AUDIT = ') + 14, source.indexOf('\n};', source.indexOf('const AUDIT = ')) + 2);
        const results = [];
        for (const theme of ['classic', 'editorial', 'glass']) for (const mode of ['light', 'dark']) {
            await page.evaluate(([t, m]) => paint(t, m), [theme, mode]);
            for (const width of [320, 390, 768, 1280, 1440, 740]) {
                const height = width === 740 ? 390 : width === 320 ? 568 : 844;
                await page.setViewportSize({ width, height });
                for (const screen of views) {
                    const dialog = await show(screen);
                    const name = [theme, mode, screen, width].join('-');
                    const box = await dialog.boundingBox();
                    assert.ok(box && box.y >= 0 && box.y + box.height <= height + 1, name);
                    if ([390, 1280].includes(width)) await page.screenshot({ path: path.join(out, name + '.png') });
                    if (measure && !before) {
                        const selector = screen === 'capture' || screen === 'paragraphs' ? 'dialog.qm-collection-capture' : 'dialog.qm-collection-panel';
                        results.push({ name, ...await page.evaluate('(' + audit + ')(' + JSON.stringify(selector) + ')') });
                    }
                }
            }
        }
        await page.evaluate(() => { view.close(); capture.close(); });
        if (results.length) {
            await writeFile(path.join(out, 'report.json'), JSON.stringify(results, null, 2));
            const issues = results.filter(r => r.rootOffscreen || r.pageOverflowX || ['overflow', 'smallText', 'tinyHit', 'smallHit', 'contrast', 'clipped'].some(k => r.counts[k]));
            console.log('render audit', results.length, 'issues', issues.length, issues[0] ? JSON.stringify(issues[0]).slice(0, 1600) : '');
            assert.equal(issues.length, 0);
        }
    }
    assert.deepEqual(errors, []);
    console.log(before ? 'Collection screenshots taken.' : 'Collection order, rules icon, row rhythm, capture-to-library, scrollbars, three appearances passed.');
} finally {
    await browser.close();
}
