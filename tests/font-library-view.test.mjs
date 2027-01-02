import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createFontLibraryView, renderFontLibrary, renderFontLibraryCards, selectFontLibraryPage, sortFontLibraryEntries, collectFontLibraryTags, fontLibraryWeightControl, fontLibraryPreviewSize, FONT_LIBRARY_PAGE_SIZE } from '../features/font/qianmu-font-library-view.js';
const entry = (id = 'one', patch = {}) => ({ id, name: `字体 ${id}`, sourceType: 'web', folder: '', tags: [], weights: ['400', '700'], styles: ['normal', 'italic'], ...patch });
const state = (patch = {}) => ({ entries: [entry()], previewText: '山海相逢 ABC 123', body: { enabled: false, fontId: '' }, st: { enabled: false, fontId: '' }, quote: { enabled: false, fontId: '' }, ...patch });

test('name-row submission is outside the disclosure header and sends one trusted toast on failure', async () => {
    const f = fixture(state(), () => { throw Object.assign(Error('PRIVATE'), { userMessage: '字体链接不可用' }); });
    f.node('[data-font-web-source]', { value: 'https://example.test/invalid.woff2' });
    let prevented = 0; const button = f.node('[data-font-action]', { dataset: { fontAction: 'add-web' } });
    button.closest = selector => selector === '[data-font-action]' ? button : null;
    await f.handlers.get('click')({ target: button, preventDefault() { prevented++; } });
    assert.equal(prevented, 0); assert.equal(f.calls.length, 1); assert.deepEqual(f.notices, [{ text: '字体链接不可用', level: 'warning' }]);
    f.view.setStatus(''); assert.equal(f.notices.length, 1); f.view.setStatus('字体包已导出'); assert.equal(f.notices.at(-1).level, 'info');
    f.view.destroy(); f.view.setStatus('迟到失败', { error: true }); assert.equal(f.notices.length, 2);
});

function fixture(initial = state(), action = () => {}, initialSession = {}, extra = {}) {
    const handlers = new Map(), samples = [], statuses = [], applyPickers = [], queries = new Map(), allQueries = new Map(), calls = [], notices = [], visible = [], attributes = new Map();
    let html = '', current = structuredClone(initial), reads = 0;
    function node(selector, fields = {}) {
        const item = { value: '', checked: false, hidden: false, disabled: false, textContent: '', dataset: {}, style: { setProperty(key, value, priority) { this[key] = value; this[key + ':priority'] = priority; } }, classList: { toggle() {} }, setAttribute(key, value) { this[key] = value; }, getAttribute(key) { return this[key] ?? null; }, removeAttribute(key) { delete this[key]; }, focus() {}, matches: candidate => candidate === selector, closest: candidate => candidate === selector ? item : null, ...fields };
        queries.set(selector, item); return item;
    }
    node('[data-font-selection-count]'); node('.qm-font-bulk-actions'); node('.sd-body', { scrollTop: 0 });
    const root = { get innerHTML() { return html; }, set innerHTML(value) { html = value; samples.length = 0; statuses.length = 0; applyPickers.length = 0; for (const match of value.matchAll(/data-font-sample="([^"]+)"/g)) samples.push(node('[data-font-sample]', { dataset: { fontSample: match[1] } })); for (const match of value.matchAll(/data-font-load-state="([^"]+)"/g)) statuses.push(node('[data-font-load-state]', { dataset: { fontLoadState: match[1] } })); for (const match of value.matchAll(/data-font-apply="([^"]+)"/g)) applyPickers.push(node('[data-font-apply]', { selectedIndex: 0, value: 'body', dataset: { fontApply: match[1] } })); },
        contains: () => true, setAttribute: (key, value) => attributes.set(key, value), querySelector: selector => queries.get(selector) || null,
        querySelectorAll: selector => allQueries.get(selector) || (selector === '[data-font-sample]' ? samples : selector === '[data-font-load-state]' ? statuses : selector === '[data-font-apply]' ? applyPickers : []), addEventListener: (event, handler) => handlers.set(event, handler), removeEventListener: event => handlers.delete(event) };
    const view = createFontLibraryView({ root, getState: () => { reads++; return current; }, initialSession, notify: (text, level) => notices.push({ text, level }), onAction: async payload => { calls.push(payload); return action(payload); }, onVisibleFonts: (ids, choices) => visible.push({ ids, choices }), fontFamily: id => current.families?.[id] || `QianmuFont_${id}`, onBack: () => calls.push({ type: 'back' }), ...extra });
    return { root, view, calls, notices, visible, samples, statuses, applyPickers, attributes, handlers, queries, allQueries, node, get reads() { return reads; }, setState: value => { current = value; }, emit: (event, target) => handlers.get(event)?.({ target }), clickCard: id => handlers.get('click')?.({ target: node('.qm-font-card', { dataset: { fontId: id } }) }), click: (action, fields = {}) => handlers.get('click')?.({ target: node('[data-font-action]', { dataset: { fontAction: action, ...fields } }) }), apply: (target, id = 'one') => handlers.get('click')?.({ target: node('[data-font-scope]', { dataset: { fontScope: id, fontScopeTarget: target } }) }) };
}

test('main panel shell uses real inline theme icons and removes the old mode/settings prose', () => {
    const html = renderFontLibrary(state());
    assert.match(html, /^<header class="sd-header qm-font-header">/); assert.match(html, /<h2>字体库管理<\/h2>/); assert.match(html, /<main class="sd-body">/);
    assert.match(html, /<h2>字体库管理<\/h2>[\s\S]*?data-font-action="back"[^>]*aria-label="返回正文排版"/); assert.doesNotMatch(html, /data-font-action="close"/); assert.match(html, /class="qm-glyph-svg"/); assert.match(html, /data-qm-icon-variant="bold"/);
    assert.doesNotMatch(html, /qm-font-mode|qm-font-application|data-font-assignment|qm-font-note|qm-font-storage-note|文件默认字形|字体在下方列表预览/);
    assert.match(html, /class="sd-card qm-font-card"/);
});
test('one collapsible add card combines Web fields and two plain-text upload actions without export', () => {
    const html = renderFontLibrary(state());
    assert.match(html, /<details class="sd-card qm-font-add"><summary><b>添加字体<\/b><\/summary>/); assert.doesNotMatch(html, /qm-font-status|data-font-local-status/);
    assert.match(html, /<label for="qm-font-web-name">名称<\/label><div class="qm-font-name-input"><input id="qm-font-web-name" data-font-web-name[^>]*><button[^>]*qm-font-field-action[^>]*data-font-action="add-web"[^>]* disabled>/);
    assert.ok(html.indexOf('data-font-web-name') < html.indexOf('data-font-action="add-web"')); assert.ok(html.indexOf('data-font-action="add-web"') < html.indexOf('data-font-web-source'));
    assert.match(html, /data-font-file="local"[^>]*multiple>/); assert.match(html, /data-font-file="import"/); assert.doesNotMatch(html, /data-font-file="(?:local|import)"[^>]*hidden/);
    const uploads = html.match(/<div class="qm-font-imports">[\s\S]*?<\/div>/)?.[0]; assert.doesNotMatch(uploads, /<svg|导出|export/); assert.match(uploads, />上传本地字体<input/); assert.match(uploads, />导入字体包<input/); assert.equal((uploads.match(/class="sd-btn/g) || []).length, 2); assert.doesNotMatch(html, /export-all/);
    assert.ok(html.indexOf('data-font-web-source') < html.indexOf('data-font-web-tags')); assert.ok(html.indexOf('data-font-file="local"') < html.indexOf('</details>')); assert.match(html, /data-font-web-tags type="text" maxlength="2623"/);
    assert.match(renderFontLibrary(state({ entries: [] })), /<details class="sd-card qm-font-add" open>/); assert.match(renderFontLibrary(state(), { addOpen: true }), /<details class="sd-card qm-font-add" open>/);
    assert.match(html, /data-font-preview type="text" maxlength="500"/);
    assert.match(html, /placeholder="如：宋体,黑体，多个标签用逗号分隔"/);
});

test('add confirmation is disabled for blank links and shares a framed field-action class with tags', () => {
    for (const webSource of ['', ' \n\t ']) assert.match(renderFontLibrary(state(), { webSource }), /data-font-action="add-web"[^>]* disabled>/);
    for (const webSource of ['https://example.test/font.woff2', '@import url(https://example.test/font.css);', '@font-face { font-family: Test; src: url(https://example.test/font.ttf); }']) {
        const html = renderFontLibrary(state(), { webSource });
        assert.doesNotMatch(html.match(/<button[^>]*data-font-action="add-web"[^>]*>/)[0], /\bdisabled\b/);
        assert.match(html, /<button[^>]*qm-font-field-action[^>]*data-font-action="tags"/);
    }
});

test('source typing and clearing update confirmation in place without changing the input node or sending requests', async () => {
    const f = fixture(), source = f.node('[data-font-web-source]'), button = f.node('[data-font-action="add-web"]'); f.view.render();
    assert.equal(button.disabled, true); const before = f.root.innerHTML;
    for (const [value, disabled] of [[' ', true], ['https://example.test/font.woff2', false], ['', true], ['\n\t', true], ['@import url(https://example.test/font.css);', false]]) {
        source.value = value; await f.emit('input', source); assert.equal(button.disabled, disabled); assert.equal(f.root.innerHTML, before); assert.strictEqual(f.queries.get('[data-font-web-source]'), source);
    }
    source.value = ''; await f.emit('change', source); assert.equal(button.disabled, true);
    await f.click('add-web'); assert.equal(f.calls.length, 0); assert.equal(f.notices.length, 0); f.view.destroy();
});

test('confirmation remains disabled while adding, becomes disabled after success, and is retryable after failure', async () => {
    let finish; const f = fixture(state(), () => new Promise(resolve => { finish = resolve; }));
    const source = f.node('[data-font-web-source]', { value: 'https://example.test/one.woff2' }), button = f.node('[data-font-action="add-web"]'); f.view.render(); assert.equal(button.disabled, false);
    const pending = f.click('add-web'); assert.equal(button.disabled, true); await f.emit('input', source); assert.equal(button.disabled, true); await f.click('add-web'); assert.equal(f.calls.length, 1);
    finish(); await pending; assert.equal(source.value, ''); assert.equal(button.disabled, true); f.view.destroy();
    const failed = fixture(state(), () => { throw Error('failed'); }); failed.node('[data-font-web-source]', { value: 'https://example.test/retry.woff2' }); const retry = failed.node('[data-font-action="add-web"]');
    await failed.click('add-web'); assert.equal(retry.disabled, false); assert.equal(failed.view.captureSession().webSource, 'https://example.test/retry.woff2'); failed.view.destroy();
});

test('return restores a filled link as enabled but canceling Web edit disables the cleared add action', async () => {
    const f = fixture(state({ entries: [entry('one', { editableSource: 'https://example.test/edit.woff2' })] }), () => {}, { webSource: 'https://example.test/draft.woff2' });
    assert.doesNotMatch(f.root.innerHTML.match(/data-font-action="add-web"[^>]*>/)[0], /\bdisabled\b/);
    const source = f.node('[data-font-web-source]'), button = f.node('[data-font-action="add-web"]'); await f.click('edit', { fontId: 'one' }); assert.equal(button.disabled, false); assert.match(source.value, /edit\.woff2/);
    await f.click('cancel-web'); assert.equal(source.value, ''); assert.equal(button.disabled, true); assert.equal(f.calls.length, 0); f.view.destroy();
});
test('normal list has no checks and management makes whole cards accessible selectable targets', () => {
    const html = renderFontLibrary(state({ entries: [entry('one', { tags: ['阅读'], folder: '中文' })] }));
    assert.match(html, /class="sd-reader-search"/); assert.match(html, /placeholder="搜索字体 \/ 标签"/); assert.doesNotMatch(html, /data-font-folder|qm-font-folder|sd-reader-tags|data-font-tag=|bulk-folder|文件夹/); assert.doesNotMatch(html, /qm-font-tag"|qm-font-meta|qm-font-card-foot/); assert.doesNotMatch(html, /#阅读|>中文<|>阅读</);
    assert.doesNotMatch(html, /data-font-select=|sd-reader-book-check/); assert.match(html, /qm-font-bulk-actions" hidden/); assert.match(html, /data-font-action="manage"[^>]*aria-expanded="false"/);
    const managing = renderFontLibrary(state(), { managing: true, selected: ['one'] }); assert.match(managing, /qm-font-card is-selecting is-selected" data-font-id="one" role="button" tabindex="0" aria-label="选择 字体 one" aria-pressed="true"/); assert.match(managing, /qm-font-card-tools" hidden/); assert.doesNotMatch(managing, /data-font-select=|qm-font-bulk-actions" hidden/);
});

test('font cards no longer display tags, yet tag text still finds the font in search', async () => {
    const tags = ['阅读', '中文', '长'.repeat(80)];
    const input = state({ entries: [entry('tagged', { tags }), entry('plain')] });
    const html = renderFontLibraryCards(input);
    assert.doesNotMatch(html, /qm-font-tag"|qm-font-meta|qm-font-card-foot|字体标签，可横向滚动查看/);
    for (const tag of tags) assert.ok(!html.includes(`>${tag}</span>`));
    assert.deepEqual(selectFontLibraryPage(input, { query: '阅读' }).entries.map(item => item.id), ['tagged']);
    assert.deepEqual(selectFontLibraryPage(input, { query: '中文' }).entries.map(item => item.id), ['tagged']);
    const css = await readFile(new URL('../features/font/qianmu-font-library.css', import.meta.url), 'utf8');
    assert.doesNotMatch(css, /\.qm-font-meta|\.qm-font-card-foot|\.qm-font-tag \{/);
});

test('page buttons wrap first↔last, stay disabled for a single page, and turning a page scrolls back to the cards', async () => {
    const single = renderFontLibraryCards(state());
    assert.match(single.match(/data-font-action="previous"[^>]*>/)[0], /\bdisabled\b/);
    assert.match(single.match(/data-font-action="next"[^>]*>/)[0], /\bdisabled\b/);
    const many = state({ entries: Array.from({ length: 25 }, (_, index) => entry(String(index))) });
    const first = renderFontLibraryCards(many);
    assert.doesNotMatch(first.match(/data-font-action="previous"[^>]*>/)[0], /\bdisabled\b/);
    assert.match(first, /跳到末页/);
    assert.match(renderFontLibraryCards(many, { page: 2 }), /回到首页/);
    const rc = (top, height) => ({ top, bottom: top + height, height });
    const f = fixture(many), body = f.node('.sd-body', { scrollTop: 900, getBoundingClientRect: () => rc(0, 600) });
    f.node('[data-font-cards]', { getBoundingClientRect: () => rc(-860, 400) });
    await f.click('previous'); assert.equal(f.view.captureSession().page, 2); assert.equal(body.scrollTop, 34); f.view.destroy();
    const g = fixture(many); g.node('.sd-body', { scrollTop: 300 }); g.node('[data-font-cards]');
    await g.click('next'); await g.click('next'); assert.equal(g.view.captureSession().page, 2);
    await g.click('next'); assert.equal(g.view.captureSession().page, 0); assert.equal(g.queries.get('.sd-body').scrollTop, 0); g.view.destroy();
});

test('font packs accept ZIP and legacy JSON with hidden progress inside the preview card after its text field', async () => {
    const html = renderFontLibrary(state());
    assert.match(html, /data-font-file="import" accept="\.zip,application\/zip,\.json,application\/json"/);
    const preview = html.match(/<section class="sd-card qm-font-preview-editor">[\s\S]*?<\/section>/)?.[0];
    assert.ok(preview, 'the existing preview card remains the shared surface');
    assert.match(preview, /<input data-font-preview[^>]*>[\s\S]*class="qm-font-progress" data-font-progress role="status" aria-live="polite" hidden/);
    assert.equal((html.match(/data-font-progress(?:\s|>)/g) || []).length, 1, 'progress is not duplicated outside the preview card');
    assert.ok(html.indexOf('data-font-enabled') < html.indexOf('data-font-progress'));
    const css = await readFile(new URL('../features/font/qianmu-font-library.css', import.meta.url), 'utf8');
    const progress = css.match(/\.qm-font-progress \{([^}]+)\}/)?.[1] || '';
    assert.match(progress, /background:transparent/);
    assert.doesNotMatch(progress, /position:\s*(?:sticky|fixed|absolute)|z-index:|top:/, 'progress stays in normal card flow rather than covering scrolled content');
    assert.match(css, /\.qm-font-progress progress \{[^}]*height:4px/);
    assert.match(css, /\.qm-font-library \[hidden\] \{ display:none !important; \}/, 'hidden progress reserves no extra card space');
});

test('active import and export progress share the preview card instead of introducing a separate card background', () => {
    for (const [phase, label] of [['import', '正在导入'], ['export', '正在打包']]) {
        const html = renderFontLibrary(state(), { progress: { phase, processedBytes: 2, totalBytes: 8, stage: 'processing' } });
        const preview = html.match(/<section class="sd-card qm-font-preview-editor">[\s\S]*?<\/section>/)?.[0];
        assert.ok(preview);
        assert.match(preview, /<input data-font-preview[^>]*>[\s\S]*<div class="qm-font-progress" data-font-progress role="status" aria-live="polite">/);
        assert.ok(preview.includes(`${label}字体 25.0%`));
        assert.match(preview, /<progress data-font-progress-bar max="100" value="25"/);
        assert.equal((preview.match(/\bsd-card\b/g) || []).length, 1, 'progress reuses the preview card, not a nested card');
    }
});

test('pack progress updates in place without notifications and survives render until cleared', () => {
    const f = fixture(), host = f.node('[data-font-progress]', { hidden: true }), text = f.node('[data-font-progress-text]'), bar = f.node('[data-font-progress-bar]');
    const before = f.root.innerHTML, reads = f.reads, visible = f.visible.length;
    f.view.setProgress({ phase: 'import', processedBytes: 3, totalBytes: 12, stage: 'processing' });
    assert.equal(host.hidden, false); assert.equal(text.textContent, '正在导入字体 25.0%');
    assert.equal(bar.max, 100); assert.equal(bar.value, 25); assert.equal(bar['aria-label'], text.textContent);
    assert.equal(f.root.innerHTML, before); assert.equal(f.notices.length, 0);
    assert.equal(f.reads, reads); assert.equal(f.visible.length, visible, 'progress updates do not reload font previews');
    f.view.render(); assert.match(f.root.innerHTML, /正在导入字体 25\.0%/);
    f.view.setProgress({ phase: 'export', processedBytes: 6, totalBytes: 12, stage: 'processing' }); assert.equal(text.textContent, '正在打包字体 50.0%');
    f.view.setProgress(null); assert.equal(host.hidden, true); f.view.render(); assert.match(f.root.innerHTML, /data-font-progress role="status" aria-live="polite" hidden/);
    assert.equal(f.notices.length, 0); f.view.destroy();
    f.view.setProgress({ phase: 'import', processedBytes: 12, totalBytes: 12, stage: 'complete' }); assert.equal(host.hidden, true); assert.equal(text.textContent, '正在打包字体 50.0%');
});

test('large-font progress advances by byte chunks and never shows file counts', () => {
    const f = fixture(), host = f.node('[data-font-progress]'), text = f.node('[data-font-progress-text]'), bar = f.node('[data-font-progress-bar]');
    const totalBytes = 512 * 1024 * 1024;
    for (const [processedBytes, percentage] of [[0, 0], [1024 * 1024, .2], [16 * 1024 * 1024, 3.1], [256 * 1024 * 1024, 50], [totalBytes - 1, 99.9], [totalBytes, 99.9]]) {
        f.view.setProgress({ phase: 'export', processedBytes, totalBytes, stage: 'processing' });
        assert.equal(host.hidden, false); assert.equal(text.textContent, `正在打包字体 ${percentage.toFixed(1)}%`);
        assert.equal(bar.max, 100); assert.equal(bar.value, percentage); assert.equal(bar['aria-label'], text.textContent);
        assert.doesNotMatch(text.textContent, /\d\s*\/\s*\d|份|个/);
    }
    assert.equal(f.notices.length, 0); f.view.destroy();
});

test('unknown or zero byte totals show indeterminate preparation and a confirmed zero-byte catalogue can complete', () => {
    for (const [phase, label] of [['export', '正在准备字体包'], ['import', '正在读取字体包']]) {
        for (const totalBytes of [undefined, 0]) {
            const html = renderFontLibrary(state(), { progress: { phase, processedBytes: 0, totalBytes, stage: 'preparing' } });
            const bar = html.match(/<progress data-font-progress-bar[^>]*>/)?.[0];
            assert.match(bar, /max="100"/); assert.doesNotMatch(bar, /\bvalue=/);
            assert.ok(html.includes(`${label}</span>`)); assert.doesNotMatch(bar, /%|0\s*\/\s*0/);
        }
        const complete = renderFontLibrary(state(), { progress: { phase, processedBytes: 0, totalBytes: 0, stage: 'complete' } });
        assert.match(complete, /max="100" value="100"/); assert.match(complete, /100\.0%/);
    }
    const f = fixture(), text = f.node('[data-font-progress-text]'), bar = f.node('[data-font-progress-bar]'); f.node('[data-font-progress]');
    f.view.setProgress({ phase: 'import', processedBytes: 20, totalBytes: 100, stage: 'processing' }); assert.equal(bar.value, 20);
    f.view.setProgress({ phase: 'import', processedBytes: 0, totalBytes: 0, stage: 'preparing' }); assert.equal(bar.getAttribute('value'), null); assert.equal(text.textContent, '正在读取字体包');
    f.view.setProgress({ phase: 'import', processedBytes: 0, totalBytes: 100, stage: 'processing' }); assert.equal(bar.value, 0); assert.equal(text.textContent, '正在导入字体 0.0%');
    f.view.destroy();
});

test('verification, saving and finalization keep byte percentages below completion until explicitly complete', () => {
    const f = fixture(), text = f.node('[data-font-progress-text]'), bar = f.node('[data-font-progress-bar]'); f.node('[data-font-progress]');
    for (const [stage, label] of [['preparing', '正在打包字体'], ['processing', '正在打包字体'], ['verifying', '正在校验字体'], ['saving', '正在保存字体'], ['finalizing', '正在完成打包']]) {
        f.view.setProgress({ phase: 'export', processedBytes: 1, totalBytes: 3, stage }); assert.equal(text.textContent, `${label} 33.3%`);
        f.view.setProgress({ phase: 'export', processedBytes: 3, totalBytes: 3, stage }); assert.equal(text.textContent, `${label} 99.9%`);
        assert.equal(bar.value, 99.9); assert.equal(bar['aria-label'], text.textContent);
    }
    f.view.setProgress({ phase: 'import', processedBytes: 3, totalBytes: 3, stage: 'finalizing' }); assert.equal(text.textContent, '正在完成导入 99.9%');
    f.view.setProgress({ phase: 'import', processedBytes: 3, totalBytes: 3, stage: 'complete' }); assert.equal(text.textContent, '正在导入字体 100.0%'); assert.equal(bar.value, 100);
    assert.equal(f.notices.length, 0); f.view.destroy();
});

test('pack progress normalizes invalid bytes and stages without injecting text or claiming completion', () => {
    const f = fixture(), host = f.node('[data-font-progress]'), text = f.node('[data-font-progress-text]'), bar = f.node('[data-font-progress-bar]');
    for (const processedBytes of [-1, NaN, Infinity, '20', null, {}, Number.MAX_SAFE_INTEGER + 1]) {
        f.view.setProgress({ phase: 'import', processedBytes, totalBytes: 100, stage: 'processing' }); assert.equal(text.textContent, '正在导入字体 0.0%'); assert.equal(bar.value, 0);
    }
    for (const totalBytes of [-1, NaN, Infinity, '100', null, {}, Number.MAX_SAFE_INTEGER + 1]) {
        f.view.setProgress({ phase: 'export', processedBytes: 20, totalBytes, stage: 'saving' }); assert.equal(text.textContent, '正在准备字体包'); assert.equal(bar.getAttribute('value'), null);
    }
    for (const stage of ['<img>', 'COMPLETE', 'complete ', undefined, null]) {
        f.view.setProgress({ phase: 'import', processedBytes: 200, totalBytes: 100, stage }); assert.equal(text.textContent, '正在导入字体 99.9%'); assert.equal(bar.value, 99.9);
    }
    f.view.setProgress({ phase: 'import', processedBytes: 1.9, totalBytes: 3.8, stage: 'processing' }); assert.equal(text.textContent, '正在导入字体 33.3%');
    for (const phase of ['<img>', 'pack', '', undefined]) { f.view.setProgress({ phase, processedBytes: 1, totalBytes: 10, stage: 'processing' }); assert.equal(host.hidden, true); }
    f.view.destroy();
});

test('equal rounded percentage updates do not repeat DOM writes or create fake timer progress', async () => {
    const f = fixture(), text = f.node('[data-font-progress-text]'), bar = f.node('[data-font-progress-bar]'); f.node('[data-font-progress]');
    let label = '', percentage = 0, textWrites = 0, valueWrites = 0, labelWrites = 0, valuePresent = false;
    Object.defineProperty(text, 'textContent', { get: () => label, set: value => { label = value; textWrites++; } });
    Object.defineProperty(bar, 'value', { get: () => percentage, set: value => { percentage = value; valuePresent = true; valueWrites++; } });
    bar.getAttribute = key => key === 'value' ? valuePresent ? String(percentage) : null : bar[key] ?? null;
    bar.setAttribute = (key, value) => { bar[key] = value; labelWrites++; };
    bar.removeAttribute = key => { if (key === 'value') { valuePresent = false; percentage = 0; } else delete bar[key]; };
    f.view.setProgress({ phase: 'export', processedBytes: 0, totalBytes: 0, stage: 'preparing' });
    f.view.setProgress({ phase: 'export', processedBytes: 0, totalBytes: 100000, stage: 'processing' });
    assert.equal(valuePresent, true, 'known zero percent must replace the indeterminate progress state');
    const before = [textWrites, valueWrites, labelWrites];
    for (const processedBytes of [0, 1, 2, 3]) f.view.setProgress({ phase: 'export', processedBytes, totalBytes: 100000, stage: 'processing' });
    assert.deepEqual([textWrites, valueWrites, labelWrites], before); assert.equal(f.notices.length, 0);
    const source = await readFile(new URL('../features/font/qianmu-font-library-view.js', import.meta.url), 'utf8');
    const progressCode = source.slice(source.indexOf('function setProgress('), source.indexOf('function captureWeb('));
    assert.doesNotMatch(progressCode, /setTimeout|setInterval|requestAnimationFrame/);
    f.view.destroy();
});

function progressGeometry({ scrollTop = 0, clientHeight = 300, clientTop = 3, scrollHeight = 1600, cardTop = 600, cardHeight = 100, progressTop = cardTop + cardHeight - 28, progressHeight = 28 } = {}) {
    const f = fixture(), measurements = [], writes = [], forbiddenScroll = () => assert.fail('progress must not use scrollIntoView or page scrolling');
    let scroll = scrollTop;
    const host = f.node('[data-font-progress]', { hidden: true, scrollIntoView: forbiddenScroll });
    const rect = (kind, top, height) => {
        assert.equal(host.hidden, false, 'progress must be shown before its expanded card is measured');
        measurements.push(kind);
        return { top, bottom: top + height, height };
    };
    const body = f.node('.sd-body', { clientHeight, clientTop, getBoundingClientRect: () => rect('body', 100, clientHeight + 60), scrollIntoView: forbiddenScroll, scrollTo: forbiddenScroll, scrollBy: forbiddenScroll });
    if (scrollHeight !== null) body.scrollHeight = scrollHeight;
    Object.defineProperty(body, 'scrollTop', { get: () => scroll, set: value => { writes.push(value); scroll = value; } });
    const card = f.node('.qm-font-preview-editor', { getBoundingClientRect: () => rect('card', 100 + clientTop + cardTop - scroll, cardHeight), scrollIntoView: forbiddenScroll });
    host.getBoundingClientRect = () => rect('progress', 100 + clientTop + progressTop - scroll, progressHeight);
    f.root.scrollIntoView = forbiddenScroll;
    f.root.ownerDocument = { defaultView: { scrollTo: forbiddenScroll, scrollBy: forbiddenScroll }, scrollingElement: { scrollTo: forbiddenScroll, scrollBy: forbiddenScroll, scrollIntoView: forbiddenScroll } };
    return { ...f, host, body, card, measurements, writes };
}

test('starting import or export reveals the entire preview card within the font body with six-pixel insets', () => {
    for (const phase of ['import', 'export']) {
        const below = progressGeometry(); below.view.setProgress({ phase, processedBytes: 0, totalBytes: 1000, stage: 'processing' });
        assert.equal(below.body.scrollTop, 406, 'bottom alignment uses clientHeight, not the outer bounding height');
        assert.equal(below.card.getBoundingClientRect().bottom, 100 + below.body.clientTop + below.body.clientHeight - 6);
        assert.ok(below.card.getBoundingClientRect().top >= 100 + below.body.clientTop + 6);
        below.view.destroy();
        const above = progressGeometry({ scrollTop: 700, cardTop: 300 }); above.view.setProgress({ phase, processedBytes: 0, totalBytes: 1000, stage: 'processing' });
        assert.equal(above.body.scrollTop, 294);
        assert.equal(above.card.getBoundingClientRect().top, 100 + above.body.clientTop + 6);
        assert.ok(above.card.getBoundingClientRect().bottom <= 100 + above.body.clientTop + above.body.clientHeight - 6);
        above.view.destroy();
    }
});

test('starting progress does not scroll a preview card that is already fully visible', () => {
    const f = progressGeometry({ scrollTop: 40, cardTop: 90 });
    f.view.setProgress({ phase: 'import', processedBytes: 0, totalBytes: 1200, stage: 'processing' });
    assert.equal(f.body.scrollTop, 40); assert.equal(f.host.hidden, false);
    f.view.destroy();
});

test('an oversized preview card reveals only its progress region and leaves an already visible progress region alone', () => {
    const f = progressGeometry({ cardTop: 600, cardHeight: 600, progressTop: 1100 });
    f.view.setProgress({ phase: 'export', processedBytes: 0, totalBytes: 1000, stage: 'processing' });
    assert.equal(f.body.scrollTop, 834);
    assert.equal(f.host.getBoundingClientRect().bottom, 397);
    assert.ok(f.host.getBoundingClientRect().top >= 109); f.view.destroy();
    const visible = progressGeometry({ cardTop: 100, cardHeight: 600, progressTop: 250 });
    visible.view.setProgress({ phase: 'import', processedBytes: 0, totalBytes: 1000, stage: 'processing' });
    assert.equal(visible.body.scrollTop, 0); visible.view.destroy();
});

test('progress reveals once per operation, never fights subsequent user scrolling or render, and resets after completion', () => {
    const f = progressGeometry();
    f.view.setProgress({ phase: 'import', processedBytes: 0, totalBytes: 0, stage: 'preparing' }); assert.equal(f.body.scrollTop, 406);
    const measurements = f.measurements.length;
    f.body.scrollTop = 1000;
    for (const [processedBytes, stage] of [[0, 'processing'], [300, 'processing'], [1200, 'verifying'], [1200, 'saving'], [1200, 'complete']]) {
        f.view.setProgress({ phase: 'import', processedBytes, totalBytes: 1200, stage });
        assert.equal(f.body.scrollTop, 1000); assert.equal(f.measurements.length, measurements);
    }
    f.view.render(); assert.equal(f.body.scrollTop, 1000); assert.equal(f.measurements.length, measurements);
    f.view.setProgress(null); assert.equal(f.host.hidden, true); assert.equal(f.body.scrollTop, 1000);
    f.view.setProgress({ phase: 'export', processedBytes: 0, totalBytes: 1200, stage: 'processing' });
    assert.equal(f.body.scrollTop, 594); assert.ok(f.measurements.length > measurements, 'a new operation may locate the card again');
    f.view.setProgress(null); f.view.destroy();
    const finalMeasurements = f.measurements.length, finalWrites = f.writes.length;
    f.view.setProgress({ phase: 'import', processedBytes: 0, totalBytes: 500, stage: 'processing' });
    assert.equal(f.host.hidden, true); assert.equal(f.measurements.length, finalMeasurements); assert.equal(f.writes.length, finalWrites);
});

test('progress reveal clamps to the font body scroll bounds and works when scrollHeight is unavailable', () => {
    for (const [options, expected] of [[{ scrollTop: 20, cardTop: 0 }, 0], [{ cardTop: 1500 }, 1300], [{ scrollHeight: null }, 406]]) {
        const f = progressGeometry(options); f.view.setProgress({ phase: 'export', processedBytes: 0, totalBytes: 800, stage: 'processing' });
        assert.equal(f.body.scrollTop, expected); f.view.destroy();
    }
});

test('font progress never calls browser-wide scroll helpers or scrollIntoView', async () => {
    const source = await readFile(new URL('../features/font/qianmu-font-library-view.js', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /\.scrollIntoView\s*\(|(?:window|globalThis)\.scroll(?:To|By)\s*\(|document\.(?:body|documentElement|scrollingElement)\.scroll/);
});
test('per-card scope chips are independent multi-select checkboxes plus an 全部 shortcut', () => {
    const chip = (html, target) => html.match(new RegExp(`<button[^>]*data-font-scope-target="${target}"[^>]*>`))?.[0] || '';
    const open = { applyId: 'one' }, plain = renderFontLibraryCards(state(), open);
    for (const target of ['body', 'quote', 'st', 'all']) { assert.match(chip(plain, target), /role="menuitemcheckbox" aria-checked="false"/); }
    assert.doesNotMatch(plain, /<select|<option|data-font-apply=|取消全部/); assert.match(plain, /qm-font-apply-pick" data-font-action="apply" data-font-id="one" data-applied="false" title="应用字体"[^>]*aria-expanded="true"/);
    const used = renderFontLibraryCards(state({ body: { enabled: true, fontId: 'one', weight: '700', style: 'normal' } }), open);
    assert.match(used, /data-applied="true" title="正文"/); assert.match(chip(used, 'body'), /aria-checked="true"/); assert.match(chip(used, 'st'), /aria-checked="false"/); assert.match(chip(used, 'all'), /aria-checked="false"/);
    const every = { enabled: true, fontId: 'one' }, all = renderFontLibraryCards(state({ body: every, st: every, quote: every }), open);
    assert.match(all, /data-applied="true" title="全部"/); assert.match(chip(all, 'all'), /aria-checked="true"/);
    const ui = renderFontLibraryCards(state({ st: { enabled: true, fontId: 'one' } }), open); assert.match(ui, /data-applied="true" title="界面"/); assert.doesNotMatch(ui, /ST界面/);
});
test('source tags and default-style explanations are gone; only varying styles have a menu', () => {
    const html = renderFontLibraryCards(state({ entries: [entry('local', { sourceType: 'local', variantKnown: false, styles: ['normal'], weights: ['400'] })] }));
    assert.doesNotMatch(html, /qm-font-source|文件默认字形|>本机<|>Web<|data-font-style=|data-font-action="weight"|固定字重/);
    const expanded = renderFontLibraryCards(state(), { expandedId: 'one' }); assert.match(expanded, /data-font-style="one"/); assert.match(expanded, /<label class="sd-icon-btn qm-font-style-pick qm-font-icon"/); assert.doesNotMatch(expanded, /data-font-apply=/);
});
test('untrusted metadata remains escaped and never becomes executable HTML or styles', () => {
    const evil = '"><img src=x onerror=alert(1)><script>bad</script>';
    const html = renderFontLibrary(state({ entries: [entry(evil, { name: evil, folder: evil, tags: [evil], weights: [evil], styles: [evil], status: evil })], previewText: evil }), { query: evil });
    assert.doesNotMatch(html, /<img|<script|<style|onclick=/); assert.match(html, /&lt;script&gt;/);
});
test('ten visible previews and bounded paging replace the prior six-item page', () => {
    const input = state({ entries: Array.from({ length: 21 }, (_, index) => entry(String(index))) });
    assert.equal(FONT_LIBRARY_PAGE_SIZE, 10); assert.equal(selectFontLibraryPage(input).entries.length, 10); assert.equal(selectFontLibraryPage(input, { page: 500 }).page, 2); assert.equal(selectFontLibraryPage(input, { page: 500 }).entries.length, 1);
    assert.equal((renderFontLibraryCards(input).match(/data-font-sample=/g) || []).length, 10);
});
test('search matches names and tags only and ignores all legacy session filters without writes', () => {
    const input = state({ entries: [entry('one', { folder: '正文', tags: ['阅读', '中文'] }), entry('two', { folder: '正文', tags: ['阅读'] }), entry('three')] }), before = structuredClone(input);
    assert.deepEqual(selectFontLibraryPage(input, { folder: '不存在', tags: ['不存在'], query: 'one' }).entries.map(value => value.id), ['one']); assert.deepEqual(selectFontLibraryPage(input, { query: '阅读' }).entries.map(value => value.id), ['one', 'two']); assert.equal(selectFontLibraryPage(input, { query: '正文' }).entries.length, 0); assert.equal(selectFontLibraryPage(input, { folder: '__none__', tags: ['不存在'] }).entries.length, 3); assert.deepEqual(input, before);
});
test('weight slider preserves continuous variable axes and exact discrete face steps', () => {
    const variable = fontLibraryWeightControl(entry('variable', { weights: ['100 900'] }), { weight: '563' });
    assert.deepEqual([variable.min, variable.max, variable.step, variable.value, variable.weight, variable.continuous], [100, 900, 1, 563, '563', true]);
    const discrete = fontLibraryWeightControl(entry(), { weight: '700' }); assert.deepEqual(discrete.values, [400, 700]); assert.deepEqual([discrete.min, discrete.max, discrete.value, discrete.continuous], [0, 1, 1, false]);
    assert.equal(fontLibraryWeightControl(entry('fixed', { weights: ['400'] })).disabled, true);
});
test('weight choices respect the selected style, not synthetic Cartesian combinations', () => {
    const font = entry('one', { faces: [{ weight: '400', style: 'normal' }, { weight: '700', style: 'italic' }] });
    assert.deepEqual(fontLibraryWeightControl(font, { style: 'normal' }).values, [400]); assert.deepEqual(fontLibraryWeightControl(font, { style: 'italic' }).values, [700]);
});

test('hundreds of duplicate fragment weights preserve the exact deduplicated ranges, styles and fixed aliases', () => {
    const unique = [{ weight: '200 900', style: 'normal' }, { weight: 'normal', style: 'normal' }, { weight: 'bold', style: 'normal' }, { weight: '50 100', style: 'normal' }, { weight: '300 500', style: 'italic' }, { weight: '950', style: 'italic' }];
    const repeated = entry('many', { faces: Array.from({ length: 672 }, (_, index) => ({ ...unique[index % unique.length], unicodeRange: `U+${(0x4e00 + index).toString(16)}` })) }), compact = entry('compact', { faces: unique });
    for (const current of [{ weight: '563' }, { weight: '75' }, { weight: '950', style: 'italic' }, { weight: '450', style: 'italic' }]) assert.deepEqual(fontLibraryWeightControl(repeated, current), fontLibraryWeightControl(compact, current));
    const contiguous = entry('672', { faces: Array.from({ length: 672 }, () => ({ weight: '200 900', style: 'normal' })) });
    assert.equal(fontLibraryWeightControl(contiguous).values.length, 701); assert.equal(fontLibraryWeightControl(contiguous, { weight: '563' }).value, 563);
});

test('render, sorted reveal and paging use one fresh state snapshot each, not one normalization per card', async () => {
    const input = state({ entries: Array.from({ length: 12 }, (_, index) => entry(String(index))), pinnedIds: Array.from({ length: 10 }, (_, index) => String(index)) }), f = fixture(input);
    for (let index = 0; index < 10; index++) attachCard(f, String(index));
    f.node('[data-font-cards]'); let before = f.reads; f.view.render(); assert.equal(f.reads - before, 1); assert.equal(f.visible.at(-1).ids.length, 10);
    before = f.reads; assert.equal(f.view.revealFont('11'), true); assert.equal(f.reads - before, 1); assert.equal(f.view.captureSession().page, 1);
    before = f.reads; await f.click('previous'); assert.equal(f.reads - before, 1);
    f.setState({ ...input, previewText: '新样字', entries: input.entries.map(font => ({ ...font, name: `最新 ${font.id}` })) });
    before = f.reads; f.view.render(); assert.equal(f.reads - before, 1); assert.match(f.root.innerHTML, /最新 0/); assert.match(f.root.innerHTML, /新样字/); f.view.destroy();
});
test('master enable is the first card, add collapses as a unit and search directly precedes multi-select', () => {
    const html = renderFontLibrary(state()); assert.ok(html.indexOf('data-font-enabled') < html.indexOf('qm-font-web-label'));
    assert.match(html, /class="sd-card qm-font-enable"[\s\S]*data-font-enabled aria-label="启用字体库" checked/);
    assert.doesNotMatch(html, /data-font-sync-originals|同步本地字体原件/);
    assert.doesNotMatch(html, /仅在开启后上传到当前 ST 账户/); assert.doesNotMatch(renderFontLibrary(state({ enabled: false })), /data-font-enabled[^>]*checked/);
    assert.match(html, /<details class="sd-card qm-font-add"><summary>/); assert.doesNotMatch(html, /Web 引入|字体链接或样式/); assert.match(html, />字体链接<\/span>/);
    assert.ok(html.indexOf('data-font-search') < html.indexOf('data-font-action="manage"')); assert.doesNotMatch(html, /data-font-action="filter"/);
    assert.match(html, /class="sd-card qm-font-preview-editor"/); assert.match(html, /data-font-preview-size/);
    assert.match(renderFontLibraryCards(state({ previewText: '' })), /一念起幕，万象成诗。 AaBbCc123456/);
});
test('every card collapses edit/delete and variants behind more, regardless of variable axes', async () => {
    const fixed = id => entry(id, { weights: ['400'], styles: ['normal'] }), f = fixture(state({ entries: [fixed('one'), fixed('two')] })), html = f.root.innerHTML;
    assert.equal((html.match(/data-font-action="more"/g) || []).length, 2); assert.doesNotMatch(html, /data-font-action="edit"|data-font-action="delete-one"/);
    assert.equal((html.match(/data-font-action="apply"[^>]*aria-expanded="false"/g) || []).length, 2); assert.doesNotMatch(html, /data-font-scope=/);
    const collapsed = renderFontLibraryCards(state()); assert.match(collapsed, /data-font-action="more"/); assert.doesNotMatch(collapsed, /data-font-action="edit"|data-font-action="delete-one"|data-font-action="pin"/);
    const openFixed = renderFontLibraryCards(state({ entries: [fixed('one')] }), { expandedId: 'one' });
    assert.match(openFixed, /data-font-action="pin"/); assert.match(openFixed, /data-font-action="delete-one"/); assert.doesNotMatch(openFixed, /data-font-style=|data-font-scope=/);
    assert.ok(openFixed.indexOf('data-font-action="delete-one"') < openFixed.indexOf('data-font-action="apply"')); assert.ok(openFixed.indexOf('data-font-action="apply"') < openFixed.indexOf('data-font-action="more"'));
    const linked = attachCard(f, 'two'); await f.emit('click', linked.action('more')); await f.click('delete-one', { fontId: 'two' }); await f.click('delete-one', { fontId: 'missing' }); assert.deepEqual(f.calls, [{ type: 'delete-font', id: 'two' }]); f.view.destroy();
});
test('preview size preserves a non-preset body size and only accepts the five explicit sample sizes', () => {
    assert.deepEqual(fontLibraryPreviewSize({ defaultPreviewSize: 64 }), { values: [12, 14, 16, 18, 20], value: 64 }); assert.equal(fontLibraryPreviewSize().value, 18);
    assert.match(renderFontLibrary(state({ defaultPreviewSize: 19 })), /<option value="19" selected disabled>当前 19px/);
    const f = fixture(state({ defaultPreviewSize: 19 })); assert.equal(f.samples[0].style['font-size'], '19px'); f.setState(state({ defaultPreviewSize: 21 })); f.view.render(); assert.equal(f.samples[0].style['font-size'], '21px');
    const picker = f.node('[data-font-preview-size]', { value: '31' }); f.emit('input', picker); assert.equal(f.samples[0].style['font-size'], '21px'); picker.value = '20'; f.emit('input', picker); assert.equal(f.samples[0].style['font-size'], '20px'); assert.equal(f.samples[0].style['font-size:priority'], 'important'); assert.equal(f.calls.length, 0); assert.equal(f.visible.length, 2);
    const session = f.view.captureSession(); assert.equal(session.previewSizeOverride, 20); f.view.destroy(); const reopened = fixture(state({ defaultPreviewSize: 22 }), () => {}, session); assert.equal(reopened.samples[0].style['font-size'], '20px'); reopened.view.destroy();
});
test('master emits one explicit action, is disabled during save and restores checked state on failure', async () => {
    let resolve; const pending = new Promise(done => { resolve = done; }), f = fixture(state(), () => pending), toggle = f.node('[data-font-enabled]', { checked: false });
    const saving = f.emit('change', toggle); assert.deepEqual(f.calls, [{ type: 'set-enabled', enabled: false }]); assert.equal(toggle.disabled, true); resolve(); await saving; assert.equal(toggle.disabled, false); f.view.destroy();
    const failed = fixture(state(), () => { throw Error('failed'); }), control = failed.node('[data-font-enabled]', { checked: false }); await failed.emit('change', control); assert.equal(control.checked, true); assert.equal(control.disabled, false); failed.view.destroy();
});
test('sample-only inline important beats theme font without host assignment or theme mutation', () => {
    const f = fixture(state({ entries: Array.from({ length: 9 }, (_, index) => entry(String(index))) }));
    assert.deepEqual(f.visible[0].ids, ['0', '1', '2', '3', '4', '5', '6', '7', '8']); assert.equal(f.calls.length, 0);
    assert.equal(f.samples[0].style['font-family'], 'QianmuFont_0'); assert.equal(f.samples[0].style['font-family:priority'], 'important'); assert.equal(f.samples[0].style['font-weight:priority'], 'important'); assert.equal(f.samples[0].style['font-style:priority'], 'important'); f.view.destroy();
});
test('common preview typing retains its node and only changes list text until blur saves the sample', async () => {
    const f = fixture(), before = f.root.innerHTML, control = f.node('[data-font-preview]', { value: '新的预览 ABC' });
    f.emit('input', control); assert.equal(f.samples[0].textContent, '新的预览 ABC'); assert.equal(f.root.innerHTML, before); assert.equal(f.calls.length, 0);
    await f.emit('change', control); assert.deepEqual(f.calls, [{ type: 'set-preview', text: '新的预览 ABC' }]); assert.equal(f.root.innerHTML, before); f.view.destroy();
});
test('preview blur save does not swallow the following explicit application', async () => {
    let resolve; const pending = new Promise(done => { resolve = done; }), f = fixture(state(), payload => payload.type === 'set-preview' ? pending : undefined);
    const saving = f.emit('change', f.node('[data-font-preview]', { value: '预览后应用' })); await f.apply('body');
    assert.deepEqual(f.calls.map(value => value.type), ['set-preview', 'apply-font']); resolve(); await saving; f.view.destroy();
});
test('dragging weight and selecting style only update sample until a scope chip applies them', async () => {
    const f = fixture(state({ entries: [entry('one', { weights: ['100 900'] })] })), slider = f.node('[data-font-weight]', { value: '687', dataset: { fontWeight: 'one' } });
    f.emit('input', slider); assert.equal(f.samples[0].style['font-weight'], '687'); assert.equal(f.calls.length, 0); assert.equal(f.visible.length, 1, 'drag does not repeatedly request preview sources');
    await f.emit('change', slider); await f.emit('change', f.node('[data-font-style]', { value: 'italic', dataset: { fontStyle: 'one' } })); assert.equal(f.samples[0].style['font-style'], 'italic'); assert.equal(f.calls.length, 0);
    await f.apply('body'); assert.deepEqual(f.calls, [{ type: 'apply-font', target: 'body', fontId: 'one', weight: '687', style: 'italic' }]); f.view.destroy();
});
test('clicking a checked chip restores its exact font and target without mutating other choices locally', async () => {
    const f = fixture(state({ st: { enabled: true, fontId: 'one', weight: '400', style: 'normal' } })); await f.apply('st'); assert.deepEqual(f.calls, [{ type: 'restore-font', fontId: 'one', target: 'st' }]); f.view.destroy();
});

test('a checked chip toggles off, but re-applies when the sample variant has changed; 全部 fills the missing scopes', async () => {
    const f = fixture(state({ body: { enabled: true, fontId: 'one', weight: '400', style: 'normal' } })); assert.equal(f.calls.length, 0);
    await f.apply('body'); f.emit('input', f.node('[data-font-weight]', { value: '1', dataset: { fontWeight: 'one' } })); await f.apply('body');
    assert.deepEqual(f.calls.map(call => [call.type, call.target, call.weight]), [['restore-font', 'body', undefined], ['apply-font', 'body', '700']]);
    await f.apply('all'); assert.deepEqual(f.calls.at(-1), { type: 'apply-font', fontId: 'one', target: 'all', weight: '700', style: 'normal' }); f.view.destroy();
    const every = { enabled: true, fontId: 'one', weight: '400', style: 'normal' }, full = fixture(state({ body: every, st: every, quote: every }));
    await full.apply('all'); assert.deepEqual(full.calls, [{ type: 'restore-font', fontId: 'one', target: 'all' }]); full.view.destroy();
});
test('web source drafts survive rejected and unrelated updates with precise trusted errors', async () => {
    const f = fixture(state(), () => { throw Object.assign(Error('PRIVATE RAW'), { userMessage: '未找到可用的字体声明。' }); });
    f.node('[data-font-web-name]', { value: '我的字体' }); f.node('[data-font-web-source]', { value: '@import url(https://example.test/fonts.css);' });
    f.node('[data-font-web-tags]', { value: '阅读， 中文, 阅读' }); const before = f.root.innerHTML; await f.click('add-web'); assert.deepEqual(f.calls[0], { type: 'add-web', name: '我的字体', source: '@import url(https://example.test/fonts.css);', tags: ['阅读', '中文'] });
    assert.equal(f.root.innerHTML, before); assert.equal(f.notices.at(-1)?.text, '未找到可用的字体声明。'); f.view.render(); assert.match(f.root.innerHTML, /value="我的字体"/); assert.equal(f.view.captureSession().webTags, '阅读， 中文, 阅读'); f.view.destroy();
});
test('completed Web request clears only its exact draft and preserves newer input', () => {
    const f = fixture(), name = f.node('[data-font-web-name]', { value: '旧稿' }), source = f.node('[data-font-web-source]', { value: 'https://example.test/old.woff' });
    assert.equal(f.view.clearWebDraft({ name: '旧稿', source: 'https://example.test/old.woff' }), true); assert.equal(name.value, ''); assert.equal(source.value, '');
    name.value = '新稿'; source.value = 'https://example.test/new.woff'; assert.equal(f.view.clearWebDraft({ name: '旧稿', source: 'https://example.test/old.woff' }), false); assert.equal(name.value, '新稿'); assert.equal(source.value, 'https://example.test/new.woff'); f.view.destroy();
});

test('Web draft completion matches normalized tags and preserves a newer tag draft', () => {
    const f = fixture(), name = f.node('[data-font-web-name]', { value: '正文' }), source = f.node('[data-font-web-source]', { value: 'https://example.test/one.woff2' }), tags = f.node('[data-font-web-tags]', { value: '阅读，中文, 阅读' });
    assert.equal(f.view.clearWebDraft({ name: name.value, source: source.value, tags: ['标题'] }), false); assert.equal(tags.value, '阅读，中文, 阅读');
    assert.equal(f.view.clearWebDraft({ name: name.value, source: source.value, tags: ['阅读', '中文'] }), true); assert.equal(tags.value, ''); f.view.destroy();
});

test('collapsed add state survives return while opening Web edit explicitly expands it', async () => {
    const f = fixture(), details = f.node('.qm-font-add', { open: true }); assert.equal(f.view.captureSession().addOpen, true); details.open = false;
    const reopened = fixture(state({ entries: [] }), () => {}, f.view.captureSession()); assert.match(reopened.root.innerHTML, /<details class="sd-card qm-font-add">/); reopened.view.destroy();
    await f.click('edit', { fontId: 'one' }); assert.equal(details.open, true); assert.equal(f.view.captureSession().addOpen, true); f.view.destroy();
});
test('Web edit fills the shared source card, preserves failures and cancel does not write', async () => {
    const f = fixture(state({ entries: [entry('one', { tags: ['阅读', '中文'], editableSource: '@font-face{font-family:one;src:url(https://example.test/one.woff)}' })] }), () => { throw Object.assign(Error('bad'), { userMessage: '字体来源暂不可用。' }); });
    const name = f.node('[data-font-web-name]'), source = f.node('[data-font-web-source]'), tagField = f.node('[data-font-web-tags]'); await f.click('edit', { fontId: 'one' });
    assert.equal(name.value, '字体 one'); assert.match(source.value, /@font-face/); assert.equal(f.view.captureSession().editWebId, 'one'); assert.match(f.root.innerHTML, /data-font-action="cancel-web"/); assert.match(f.root.innerHTML, /aria-label="保存字体修改"/);
    assert.equal(tagField.value, '阅读, 中文'); assert.equal(f.view.captureSession().addOpen, true); assert.match(f.root.innerHTML, /qm-font-add" open/);
    name.value = '修改名称'; source.value = 'https://example.test/retry.woff'; tagField.value = '标题，圆润'; await f.click('add-web'); assert.deepEqual(f.calls[0], { type: 'edit-web', id: 'one', name: '修改名称', source: 'https://example.test/retry.woff', tags: ['标题', '圆润'] });
    assert.equal(f.view.captureSession().editWebId, 'one'); assert.equal(source.value, 'https://example.test/retry.woff');
    const restored = fixture(state(), () => {}, f.view.captureSession()); assert.match(restored.root.innerHTML, /value="修改名称"/); assert.match(restored.root.innerHTML, /aria-label="保存字体修改"/); assert.match(restored.root.innerHTML, /value="标题，圆润"/); restored.view.destroy();
    await f.click('cancel-web'); assert.equal(f.calls.length, 1); assert.equal(f.view.captureSession().editWebId, ''); assert.equal(source.value, ''); assert.equal(tagField.value, ''); f.view.destroy();
});
test('successful Web edit exits only its matching edit session', async () => {
    const f = fixture(state({ entries: [entry('one', { editableSource: 'https://example.test/one.woff' })] }), () => ({ editedFontId: 'one' }));
    f.node('[data-font-web-name]'); f.node('[data-font-web-source]'); await f.click('edit', { fontId: 'one' });
    assert.equal(f.view.clearWebDraft({ id: 'other', name: '字体 one', source: 'https://example.test/one.woff' }), false); await f.click('add-web'); assert.equal(f.view.captureSession().editWebId, ''); assert.doesNotMatch(f.root.innerHTML, /data-font-action="cancel-web"/); f.view.destroy();
});

test('missing historic Web source uses a concise preservation hint that survives return and clears with editing', async () => {
    const f = fixture(state({ entries: [entry('one', { editableSource: '', editableSourceMissing: true })] })); await f.click('edit', { fontId: 'one' }); assert.match(f.root.innerHTML, /placeholder="留空保留当前来源；替换时粘贴新链接"/);
    const captured = f.view.captureSession(); assert.equal(captured.editWebSourceMissing, true); assert.equal(captured.webSource, ''); const reopened = fixture(state(), () => {}, captured); assert.match(reopened.root.innerHTML, /留空保留当前来源/); reopened.view.destroy();
    await f.click('add-web'); assert.deepEqual(f.calls[0], { type: 'edit-web', id: 'one', name: '字体 one', source: '', tags: [] }); assert.equal(f.view.captureSession().editWebSourceMissing, false); assert.doesNotMatch(f.root.innerHTML, /留空保留当前来源/); f.view.destroy();
});
test('local edit preserves name and tag drafts across return and saves only the selected metadata', async () => {
    const f = fixture(state({ entries: [entry('one', { sourceType: 'local', tags: ['原标签'] })] })); await f.click('edit', { fontId: 'one' });
    assert.equal(f.view.captureSession().renameId, 'one'); f.emit('input', f.node('[data-font-rename]', { value: '本地新名称', dataset: { fontRename: 'one' } }));
    f.emit('input', f.node('[data-font-rename-tags]', { value: '衬线， 阅读,衬线', dataset: { fontRenameTags: 'one' } }));
    const restored = fixture(state(), () => {}, f.view.captureSession()); assert.match(restored.root.innerHTML, /value="本地新名称"/); assert.match(restored.root.innerHTML, /value="衬线， 阅读,衬线"/); restored.view.destroy();
    await f.click('rename-save', { fontId: 'one' }); assert.deepEqual(f.calls, [{ type: 'update-fonts', ids: ['one'], name: '本地新名称', tags: ['衬线', '阅读'] }]); assert.equal(f.view.captureSession().renameId, ''); assert.equal(f.view.captureSession().renameTags, '');
    await f.click('edit', { fontId: 'one' }); await f.click('rename-cancel', { fontId: 'one' }); assert.equal(f.calls.length, 1); assert.equal(f.view.captureSession().renameId, ''); f.view.destroy();
});
test('reveal clears blocking filters, selects the new ten-item page and cannot reopen a closed view', () => {
    const initial = state({ entries: Array.from({ length: 11 }, (_, index) => entry(String(index), { folder: index ? '' : '筛选', tags: index ? [] : ['选中'] })) });
    const f = fixture(initial, () => {}, { query: '字体 0', folder: '筛选', tags: ['选中'] }); assert.deepEqual(f.visible[0].ids, ['0']); assert.equal(f.view.revealFont('10'), true);
    assert.deepEqual(f.visible.at(-1).ids, ['10']); const session = f.view.captureSession(); assert.equal(session.page, 1); assert.equal(session.query, ''); assert.equal(session.folder, undefined); assert.equal(session.tags, undefined); assert.equal(f.calls.length, 0); assert.equal(f.view.revealFont('missing'), false);
    f.view.destroy(); assert.equal(f.view.revealFont('0'), false);
});
test('successful add result reveals its own font after commit without another settings write', async () => {
    const before = state({ entries: Array.from({ length: 10 }, (_, index) => entry(String(index))) }); let f;
    f = fixture(before, () => { f.setState({ ...before, entries: [...before.entries, entry('new')] }); return { revealFontId: 'new' }; }); f.node('[data-font-web-source]', { value: 'https://example.test/new.woff2' }); await f.click('add-web'); assert.deepEqual(f.visible.at(-1).ids, ['new']); assert.equal(f.view.captureSession().page, 1); assert.equal(f.calls.length, 1); f.view.destroy();
});

test('revealing a last-page font scrolls as far as the list allows and never pads blank room under the list', async () => {
    const f = fixture(), library = f.node('.qm-font-library'); let scroll = 170;
    const body = f.node('.sd-body', { clientHeight: 600, clientTop: 2, scrollHeight: 1200, getBoundingClientRect: () => ({ top: 100, height: 604 }) });
    Object.defineProperty(body, 'scrollTop', { get: () => scroll, set: value => { scroll = Math.max(0, Math.min(value, body.scrollHeight - body.clientHeight)); } });
    const card = f.node('.qm-font-card', { dataset: { fontId: 'one' }, getBoundingClientRect: () => ({ top: 102 + 1060 - scroll, height: 100 }) }); f.allQueries.set('.qm-font-card', [card]);
    assert.equal(f.view.revealFont('one'), true); assert.equal(card['data-font-revealed'], 'true');
    assert.equal(body.scrollTop, 600, 'stops at the bottom of the list instead of centering');
    assert.ok(!library.style.paddingBottom, 'no trailing blank room'); assert.equal(f.calls.length, 0); f.view.destroy();
});

test('reveal centers a card that has room above and below, and keeps a taller-than-viewport card readable from its top', () => {
    for (const [cardHeight, expectedTop] of [[100, 400], [420, 500]]) {
        const f = fixture(), library = f.node('.qm-font-library'), body = f.node('.sd-body', { scrollTop: 40, clientHeight: 300, scrollHeight: 1200, getBoundingClientRect: () => ({ top: 20, height: 300 }) });
        const card = f.node('.qm-font-card', { dataset: { fontId: 'one' }, getBoundingClientRect: () => ({ top: 20 + 500 - body.scrollTop, height: cardHeight }) }); f.allQueries.set('.qm-font-card', [card]);
        f.view.revealFont('one'); assert.equal(body.scrollTop, expectedTop); assert.ok(!library.style.paddingBottom); f.view.destroy();
    }
});

test('a short library that fits the panel does not scroll or grow when revealing a card', () => {
    const f = fixture(); let scroll = 0;
    const library = f.node('.qm-font-library', { getBoundingClientRect: () => ({ bottom: 20 + 550 - scroll }) });
    const body = f.node('.sd-body', { clientHeight: 600, scrollHeight: 600, getBoundingClientRect: () => ({ top: 20, height: 600 }) });
    Object.defineProperty(body, 'scrollTop', { get: () => scroll, set: value => { scroll = Math.max(0, Math.min(value, body.scrollHeight - body.clientHeight)); } });
    const card = f.node('.qm-font-card', { dataset: { fontId: 'one' }, getBoundingClientRect: () => ({ top: 20 + 430 - scroll, height: 100 }) }); f.allQueries.set('.qm-font-card', [card]);
    f.view.revealFont('one'); assert.equal(body.scrollTop, 0); assert.ok(!library.style.paddingBottom); f.view.destroy();
});
test('runtime readiness updates just the matching sample family without recursion or changing its variant', () => {
    const f = fixture(state({ entries: [entry('one'), entry('two')] })), count = f.visible.length, weight = f.samples[0].style['font-weight'], size = f.samples[0].style['font-size'];
    f.setState(state({ entries: [entry('one'), entry('two')], families: { one: 'QianmuFont_one_new' } })); f.view.setFontStatus('one', ''); assert.equal(f.samples[0].style['font-family'], 'QianmuFont_one_new'); assert.equal(f.samples[1].style['font-family'], 'QianmuFont_two'); assert.equal(f.samples[0].style['font-weight'], weight); assert.equal(f.samples[0].style['font-size'], size); assert.equal(f.visible.length, count); f.view.destroy();
});
test('local multi-upload confirms all names and tags once before dispatch; package import stays separate', async () => {
    const f = fixture(), files = [{ name: 'one.woff2' }, { name: 'two.otf' }];
    const local = f.node('[data-font-file]', { value: 'fake-path', files, dataset: { fontFile: 'local' } }); await f.emit('change', local); assert.equal(f.calls.length, 0); assert.equal(local.value, '');
    assert.match(f.root.innerHTML, /data-font-local-dialog role="dialog" aria-modal="true"/); assert.match(f.root.innerHTML, /class="sd-body" inert/); assert.match(f.root.innerHTML, /data-font-local-name="0" value="one" maxlength="160"/); assert.match(f.root.innerHTML, /data-font-local-name="1" value="two"/);
    assert.match(f.root.innerHTML, /data-font-local-tags="0"[^>]*placeholder="如：宋体,黑体，多个标签用逗号分隔"/);
    f.emit('input', f.node('[data-font-local-name]', { value: '正文字体', dataset: { fontLocalName: '0' } })); f.emit('input', f.node('[data-font-local-tags]', { value: '阅读，中文, 阅读', dataset: { fontLocalTags: '0' } }));
    await f.click('local-confirm'); assert.deepEqual(f.calls[0], { type: 'add-local', files, metadata: [{ name: '正文字体', tags: ['阅读', '中文'] }, { name: 'two', tags: [] }] }); assert.doesNotMatch(f.root.innerHTML, /data-font-local-dialog/);
    await f.emit('change', f.node('[data-font-file]', { files: [{ name: 'fonts.json' }], dataset: { fontFile: 'import' } })); assert.deepEqual(f.calls[1], { type: 'import', file: { name: 'fonts.json' } }); f.view.destroy();
});

test('cancel, backdrop and Escape discard uncommitted local uploads without writes or session files', async () => {
    const f = fixture(), files = [{ name: 'one.woff2' }], local = f.node('[data-font-file]', { files, dataset: { fontFile: 'local' } });
    await f.emit('change', local); assert.equal(JSON.stringify(f.view.captureSession()).includes('one.woff2'), false); assert.equal(f.view.captureSession().localUploads, undefined);
    await f.click('local-cancel'); assert.equal(f.calls.length, 0); assert.doesNotMatch(f.root.innerHTML, /data-font-local-dialog/);
    await f.emit('change', local); await f.emit('click', f.node('[data-font-local-layer]')); assert.equal(f.calls.length, 0); assert.doesNotMatch(f.root.innerHTML, /data-font-local-dialog/);
    await f.emit('change', local); let stopped = false; f.handlers.get('keydown')({ target: local, key: 'Escape', preventDefault() {}, stopPropagation() { stopped = true; } }); assert.equal(stopped, true); assert.equal(f.calls.length, 0); assert.doesNotMatch(f.root.innerHTML, /data-font-local-dialog/);
    await f.emit('change', local); const session = f.view.captureSession(); f.view.destroy(); const reopened = fixture(state(), () => {}, session); assert.doesNotMatch(reopened.root.innerHTML, /data-font-local-dialog/); reopened.view.destroy();
});

test('failed local upload keeps all metadata and shows its trusted error through the shared toast', async () => {
    const f = fixture(state(), () => { throw Object.assign(Error('PRIVATE'), { userMessage: '每个标签最多 80 字。' }); });
    await f.emit('change', f.node('[data-font-file]', { files: [{ name: '<bad>.woff2' }], dataset: { fontFile: 'local' } })); f.emit('input', f.node('[data-font-local-name]', { value: '本地稿', dataset: { fontLocalName: '0' } })); f.emit('input', f.node('[data-font-local-tags]', { value: '长'.repeat(81), dataset: { fontLocalTags: '0' } }));
    await f.click('local-confirm'); assert.deepEqual(f.notices, [{ text: '每个标签最多 80 字。', level: 'warning' }]); assert.equal(f.calls[0].metadata[0].tags[0].length, 81); f.view.render();
    assert.match(f.root.innerHTML, /value="本地稿"/); assert.match(f.root.innerHTML, /&lt;bad&gt;.woff2/); assert.doesNotMatch(f.root.innerHTML, /<bad>/); await f.click('local-cancel'); assert.equal(f.calls.length, 1); f.view.destroy();
});

test('Escape during confirmed local save does not pretend to cancel an in-flight commit', async () => {
    let resolve; const f = fixture(state(), () => new Promise(done => { resolve = done; })), file = f.node('[data-font-file]', { files: [{ name: 'one.woff2' }], dataset: { fontFile: 'local' } }); await f.emit('change', file);
    const saving = f.click('local-confirm'); f.handlers.get('keydown')({ target: file, key: 'Escape', preventDefault() {}, stopPropagation() {} }); assert.match(f.root.innerHTML, /data-font-local-dialog/); await f.click('local-cancel'); assert.match(f.root.innerHTML, /data-font-local-dialog/); assert.equal(f.calls.length, 1);
    resolve(); await saving; assert.doesNotMatch(f.root.innerHTML, /data-font-local-dialog/); f.view.destroy();
});
test('management mode gates selection, exits clear it, and bulk tags preserve exact ids', async () => {
    const f = fixture(state({ entries: [entry('one'), entry('two')] }));
    await f.clickCard('two'); await f.click('delete'); assert.equal(f.calls.length, 0);
    await f.click('manage'); await f.clickCard('two'); f.node('[data-font-bulk-value]');
    await f.click('bulk-tags'); f.queries.get('[data-font-bulk-value]').value = '清楚，中文, 阅读 '; await f.click('bulk-save');
    await f.click('export-selected'); await f.click('delete');
    assert.deepEqual(f.calls, [{ type: 'update-fonts', ids: ['two'], tags: ['清楚', '中文', '阅读'] }, { type: 'export', ids: ['two'] }, { type: 'delete-fonts', ids: ['two'] }]);
    await f.click('manage'); await f.click('delete'); assert.equal(f.calls.length, 3); f.view.destroy();
});
test('a finished export, bulk tag save or removal leaves multi-select; a removal the host declines keeps it', async () => {
    for (const [action, call] of [['export-selected', { type: 'export', ids: ['two'] }], ['bulk-save', { type: 'update-fonts', ids: ['two'], tags: ['正文'] }], ['delete', { type: 'delete-fonts', ids: ['two'] }]]) {
        const f = fixture(state({ entries: [entry('one'), entry('two')] }), () => ({}));
        await f.click('manage'); await f.clickCard('two');
        if (action === 'bulk-save') { f.node('[data-font-bulk-value]'); await f.click('bulk-tags'); f.queries.get('[data-font-bulk-value]').value = '正文'; }
        await f.click(action);
        assert.deepEqual(f.calls, [call], action);
        assert.equal(f.queries.get('.qm-font-bulk-actions').hidden, true, `${action}: bulk bar folds away`);
        assert.equal(f.queries.get('[data-font-selection-count]').textContent, '已选 0', `${action}: selection cleared`);
        await f.click('export-selected'); assert.equal(f.calls.length, 1, `${action}: nothing left selected to act on`);
        f.view.destroy();
    }
    let answer;
    const f = fixture(state({ entries: [entry('one'), entry('two')] }), () => answer);
    await f.click('manage'); await f.clickCard('two'); await f.click('delete');
    assert.equal(f.queries.get('.qm-font-bulk-actions').hidden, false, 'cancelled confirmation: still selecting');
    assert.equal(f.queries.get('[data-font-selection-count]').textContent, '已选 1');
    answer = { exported: 1 }; await f.click('export-selected');
    assert.deepEqual(f.calls.at(-1), { type: 'export', ids: ['two'] }); assert.equal(f.queries.get('.qm-font-bulk-actions').hidden, true); f.view.destroy();
});
test('wide windows page twenty fonts in two columns of ten, filled column by column; narrow ones keep ten in one', async () => {
    const input = state({ entries: Array.from({ length: 25 }, (_, index) => entry(String(index).padStart(2, '0'))) });
    assert.equal(selectFontLibraryPage(input, { columns: 2 }).entries.length, 20); assert.equal(selectFontLibraryPage(input, { columns: 2 }).pages, 2);
    assert.equal(selectFontLibraryPage(input).entries.length, 10); assert.equal(selectFontLibraryPage(input).pages, 3);
    const columns = html => [...html.matchAll(/<div class="qm-font-column">([\s\S]*?)<\/div>(?=<div class="qm-font-column">|<\/div><div class="qm-font-pagination">)/g)].map(match => [...match[1].matchAll(/<article[^>]*data-font-id="(\d+)"/g)].map(card => card[1]));
    const full = renderFontLibraryCards(input, { columns: 2 });
    assert.match(full, /^<div class="qm-font-list qm-font-list-split"><div class="qm-font-column">/);
    assert.deepEqual(columns(full), [Array.from({ length: 10 }, (_, index) => String(index).padStart(2, '0')), Array.from({ length: 10 }, (_, index) => String(index + 10))]);
    assert.deepEqual(columns(renderFontLibraryCards(input, { columns: 2, page: 1 })).map(list => list.length), [3, 2], 'a short page is split evenly');
    assert.doesNotMatch(renderFontLibraryCards(input), /qm-font-column|qm-font-list-split/);
    assert.match(renderFontLibraryCards(state({ entries: [] }), { columns: 2 }), /^<div class="qm-font-list"><p class="sd-muted qm-font-empty">/);
    const css = await readFile(new URL('../features/font/qianmu-font-library.css', import.meta.url), 'utf8');
    assert.match(css, /\.qm-font-list\.qm-font-list-split \{ display:grid; grid-template-columns:repeat\(2,minmax\(0,1fr\)\); align-items:start;/);
});
test('the view follows the wide-window query: two columns, re-paged in place when it flips, listener dropped on destroy', async () => {
    const listeners = new Set(), media = { matches: true, addEventListener: (type, fn) => type === 'change' && listeners.add(fn), removeEventListener: (type, fn) => listeners.delete(fn) };
    const queries = [];
    const host = fixtureWithWindow(media, queries);
    assert.deepEqual(queries, ['(min-width: 761px)']); assert.equal(listeners.size, 1);
    assert.match(host.root.innerHTML, /qm-font-list-split/); assert.equal(host.view.captureSession().page, 1);
    assert.equal((host.root.innerHTML.match(/<article/g) || []).length, 20);
    media.matches = false; for (const fn of listeners) fn();
    assert.equal(host.view.captureSession().page, 2, 'font 20 was first on the wide page; it is on narrow page 3');
    assert.match(host.cards(), /data-font-id="20"/); assert.doesNotMatch(host.cards(), /qm-font-column/);
    media.matches = true; for (const fn of listeners) fn();
    assert.equal(host.view.captureSession().page, 1); assert.match(host.cards(), /qm-font-list-split/);
    host.view.destroy(); assert.equal(listeners.size, 0);
    function fixtureWithWindow(mediaList, seen) {
        let html = '', cards = '';
        const cardHost = { set innerHTML(value) { cards = value; }, get innerHTML() { return cards; } };
        const root = { ownerDocument: { defaultView: { matchMedia: query => { seen.push(query); return mediaList; } } }, get innerHTML() { return html; }, set innerHTML(value) { html = value; cards = value.match(/<div data-font-cards>([\s\S]*)<\/div>\s*<\/div><\/main>/)?.[1] || ''; },
            contains: () => true, setAttribute() {}, querySelector: selector => selector === '[data-font-cards]' ? cardHost : null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {} };
        const view = createFontLibraryView({ root, getState: () => state({ entries: Array.from({ length: 45 }, (_, index) => entry(String(index))) }), initialSession: { page: 1 }, onAction: async () => {} });
        return { root, view, cards: () => cards };
    }
});
test('page select is bounded to ten and management collapse clears all selections', async () => {
    const f = fixture(state({ entries: Array.from({ length: 11 }, (_, index) => entry(String(index))) })); await f.click('manage'); await f.click('select-page'); await f.click('export-selected');
    assert.deepEqual(f.calls[0], { type: 'export', ids: Array.from({ length: 10 }, (_, index) => String(index)) }); await f.click('manage'); await f.click('delete'); assert.equal(f.calls.length, 1); f.view.destroy();
});

test('multiple pages keep checked fonts and export exactly one combined selection', async () => {
    const f = fixture(state({ entries: Array.from({ length: 12 }, (_, index) => entry(String(index))) })); await f.click('manage'); await f.click('select-page'); await f.click('next');
    await f.clickCard('10'); await f.click('export-selected');
    assert.deepEqual(f.calls, [{ type: 'export', ids: Array.from({ length: 11 }, (_, index) => String(index)) }]); assert.equal(f.queries.get('[data-font-selection-count]').textContent, '已选 11');
    await f.click('select-page'); await f.click('select-page'); await f.click('previous'); await f.click('export-selected'); assert.deepEqual(f.calls[1], { type: 'export', ids: Array.from({ length: 10 }, (_, index) => String(index)) });
    await f.click('manage'); await f.click('export-selected'); assert.equal(f.calls.length, 2); f.view.destroy();
});

test('search and reveal clear transient choices, removed fonts are pruned and retired actions are inert', async () => {
    const f = fixture(state({ entries: [entry('one'), entry('two')] })); await f.click('manage'); await f.click('select-page');
    f.setState(state({ entries: [entry('two')] })); f.view.render(); await f.click('export-selected'); assert.deepEqual(f.calls[0], { type: 'export', ids: ['two'] });
    f.emit('input', f.node('[data-font-search]', { value: 'two' })); await f.click('export-selected'); assert.equal(f.calls.length, 1);
    await f.click('select-page'); f.view.revealFont('two'); await f.click('export-selected'); assert.equal(f.calls.length, 1);
    await f.click('export-all'); await f.click('bulk-folder'); await f.click('filter'); assert.equal(f.calls.length, 1); f.view.destroy();
});
test('in-flight mutation is not sent twice and closed views discard late redraw', async () => {
    let resolve; const pending = new Promise(done => { resolve = done; }), f = fixture(state(), () => pending), first = f.apply('body'); await f.apply('st'); assert.equal(f.calls.length, 1); assert.equal(f.attributes.get('aria-busy'), 'true');
    f.view.destroy(); assert.equal(f.handlers.size, 0); resolve(); await first; assert.equal(f.visible.length, 1);
});
test('the sole header back action returns to typography', async () => { const f = fixture(); await f.click('back'); assert.deepEqual(f.calls, [{ type: 'back' }]); f.view.destroy(); });
test('pending Web import does not block back and no late redraw reaches a closed view', async () => {
    let resolve; const pending = new Promise(done => { resolve = done; }), f = fixture(state(), () => pending); f.node('[data-font-web-source]', { value: 'https://example.test/one.woff2' }); const saving = f.click('add-web');
    await f.click('back'); assert.deepEqual(f.calls.map(call => call.type), ['add-web', 'back']);
    f.view.destroy(); resolve(); await saving; assert.equal(f.visible.length, 1);
});
test('same-account session restores browsing, sample choices and scroll but never transient selection', async () => {
    const input = state({ entries: Array.from({ length: 11 }, (_, index) => entry(String(index), { folder: '中文', tags: ['阅读'], weights: ['100 900'] })) });
    const session = { page: 1, query: '字体', folder: '中文', tags: ['阅读'], variants: { '10': { weight: '623', style: 'italic' } }, previewDraft: '未失去的样字', webName: '待加入', webSource: 'https://example.test/font.woff2', scrollTop: 170, managing: true, selected: ['10'] };
    const f = fixture(input, () => {}, session); assert.deepEqual(f.visible[0].ids, ['10']); assert.deepEqual(f.visible[0].choices['10'], { weight: '623', style: 'italic' });
    assert.match(f.root.innerHTML, /value="字体"/); assert.match(f.root.innerHTML, /value="未失去的样字"/); assert.match(f.root.innerHTML, /value="待加入"/); assert.match(f.root.innerHTML, /qm-font-bulk-actions" hidden/);
    assert.equal(f.queries.get('.sd-body').scrollTop, 170); const captured = f.view.captureSession(); assert.equal(captured.page, 1); assert.equal(captured.scrollTop, 170); assert.equal(captured.tags, undefined); assert.equal(captured.folder, undefined); assert.equal(captured.managing, undefined); assert.equal(captured.selected, undefined);
    captured.variants['10'].weight = '100'; assert.equal(f.view.captureSession().variants['10'].weight, '623'); f.view.destroy();
});
test('field keyboard and focus events stop at the library without changing non-field behavior', () => {
    const f = fixture(), target = f.node('input,textarea,select'), stopped = [];
    for (const name of ['keydown', 'keyup', 'keypress', 'focusin']) f.handlers.get(name)({ target, key: 'x', stopPropagation: () => stopped.push(name) });
    assert.deepEqual(stopped, ['keydown', 'keyup', 'keypress', 'focusin']); f.handlers.get('keydown')({ target: f.node('button'), key: 'x', stopPropagation: () => stopped.push('bad') }); assert.equal(stopped.length, 4); f.view.destroy();
});
test('legacy folder and tag filters cannot strand the list behind an invisible filter', () => {
    const f = fixture(state({ entries: [entry('one', { folder: '旧目录', tags: ['旧标签'] }), entry('two')] }), () => {}, { folder: '旧目录', tags: ['旧标签'] });
    assert.deepEqual(f.visible[0].ids, ['one', 'two']); f.setState(state({ entries: [entry('two')] })); f.view.render(); assert.deepEqual(f.visible.at(-1).ids, ['two']); assert.equal(f.view.captureSession().folder, undefined); assert.equal(f.view.captureSession().tags, undefined); f.view.destroy();
});
test('status errors target only matching samples and unknown raw errors remain private', async () => {
    const f = fixture(state({ entries: [entry('one'), entry('two')] }), () => { throw Error('SECRET URL AND TOKEN'); }); f.view.setFontStatus('two', '来源暂不可访问'); assert.equal(f.statuses[0].textContent, ''); assert.equal(f.statuses[1].textContent, '来源暂不可访问');
    await f.click('manage'); await f.click('select-page'); await f.click('export-selected'); assert.equal(f.calls.length, 1); assert.ok(f.notices.at(-1)?.text); assert.doesNotMatch(f.notices.at(-1)?.text, /SECRET/); f.view.destroy();
});
test('pinned sequence is independent of numeric Chinese name sorting and stable equal-name ties', () => {
    const input = state({ entries: [entry('ten', { name: '字体10' }), entry('two', { name: '字体2' }), entry('equal-a', { name: 'a' }), entry('equal-b', { name: 'A' }), entry('pin-z', { name: 'z' }), entry('pin-a', { name: 'a' })], pinnedIds: ['pin-z', 'missing', 'pin-a', 'pin-z'] }), before = structuredClone(input);
    assert.deepEqual(sortFontLibraryEntries(input).map(value => value.id), ['pin-z', 'pin-a', 'two', 'ten', 'equal-a', 'equal-b']);
    assert.deepEqual(sortFontLibraryEntries({ ...input, sortOrder: 'desc' }).map(value => value.id), ['pin-z', 'pin-a', 'equal-a', 'equal-b', 'ten', 'two']);
    assert.deepEqual(input, before); assert.strictEqual(sortFontLibraryEntries(input)[0], input.entries[4]);
});
test('sort control is beside management and pin status stays recognizable without duplicate visible pins', () => {
    const input = state({ entries: [entry('one'), entry('fixed', { weights: ['400'], styles: ['normal'] })], pinnedIds: ['one', 'fixed'], sortOrder: 'desc' }), html = renderFontLibrary(input);
    assert.ok(html.indexOf('data-font-action="manage"') < html.indexOf('data-font-sort-order')); assert.match(html, /data-font-sort-order aria-label="字体排序"><option value="asc">名称正序<\/option><option value="desc" selected>名称倒序<\/option><option value="added-asc">添加时间正序<\/option><option value="added-desc">添加时间倒序/);
    const collapsed = renderFontLibraryCards(state({ pinnedIds: ['one'] })); assert.match(collapsed, /qm-font-pin-mark" aria-label="已置顶" title="已置顶">/); assert.doesNotMatch(collapsed, /data-font-action="pin"/);
    const expanded = renderFontLibraryCards(state({ pinnedIds: ['one'] }), { expandedId: 'one' }); assert.match(expanded, /qm-font-pin-mark"[^>]* hidden>/); assert.match(expanded, /data-font-action="pin"[^>]*aria-pressed="true"/);
    const fixed = renderFontLibraryCards(state({ entries: [entry('one', { weights: ['400'], styles: ['normal'] })], pinnedIds: ['one'] })); assert.match(fixed, /qm-font-pin-mark" aria-label="已置顶" title="已置顶">/); assert.doesNotMatch(fixed, /data-font-action="pin"/);
});
test('sorted reveal locates its actual page, pinning locates the moved font, unpinning stays put, without losing multi-selection', async () => {
    let input = state({ entries: Array.from({ length: 12 }, (_, index) => entry(String(index))), pinnedIds: ['11'], sortOrder: 'desc' }), f;
    f = fixture(input, payload => { if (payload.type === 'set-font-pinned') { input = { ...input, pinnedIds: payload.pinned ? [...input.pinnedIds, payload.id] : input.pinnedIds.filter(id => id !== payload.id) }; f.setState(input); } });
    assert.equal(f.view.revealFont('0'), true); assert.equal(f.view.captureSession().page, 1); assert.deepEqual(f.visible.at(-1).ids, ['1', '0']);
    await f.click('manage'); await f.clickCard('0'); await f.click('pin', { fontId: '0' }); assert.deepEqual(f.calls[0], { type: 'set-font-pinned', id: '0', pinned: true }); assert.equal(f.view.captureSession().page, 0); assert.deepEqual(f.visible.at(-1).ids.slice(0, 2), ['11', '0']);
    await f.click('export-selected'); assert.deepEqual(f.calls[1], { type: 'export', ids: ['0'] }); await f.click('pin', { fontId: '0' }); assert.equal(f.calls[2].pinned, false); assert.equal(f.view.captureSession().page, 0, 'unpinning stays where the user is: no locate, no highlight'); await f.click('export-selected'); assert.deepEqual(f.calls[3], { type: 'export', ids: ['0'] }); f.view.destroy();
});
test('sort success returns to its first page while keeping cross-page selection and failure restores persisted order', async () => {
    let input = state({ entries: Array.from({ length: 12 }, (_, index) => entry(String(index))), pinnedIds: ['5'] }), f;
    f = fixture(input, payload => { if (payload.type === 'set-sort-order') { input = { ...input, sortOrder: payload.order }; f.setState(input); } });
    await f.click('manage'); await f.clickCard('5'); await f.click('next'); await f.clickCard('11');
    await f.emit('change', f.node('[data-font-sort-order]', { value: 'desc' })); assert.equal(f.view.captureSession().page, 0); assert.deepEqual(f.visible.at(-1).ids.slice(0, 3), ['5', '11', '10']);
    await f.click('export-selected'); assert.deepEqual(f.calls.at(-1), { type: 'export', ids: ['5', '11'] }); f.view.destroy();
    const failed = fixture(state({ sortOrder: 'asc' }), () => { throw Error('failure'); }), picker = failed.node('[data-font-sort-order]', { value: 'desc' }); await failed.emit('change', picker); assert.equal(picker.value, 'asc'); assert.equal(failed.notices.at(-1)?.level, 'warning'); failed.view.destroy();
});

test('addition ordering uses preserved insertion sequence, leaves pins fixed and filters before pagination', () => {
    const input = state({ entries: [entry('first', { name: 'Z', tags: ['阅读'] }), entry('second', { name: 'A', tags: ['阅读'] }), entry('pin-a'), entry('last', { name: 'B', tags: ['阅读'] }), entry('pin-b')], pinnedIds: ['pin-b', 'pin-a'], sortBy: 'added' }), before = structuredClone(input);
    assert.deepEqual(sortFontLibraryEntries(input).map(item => item.id), ['pin-b', 'pin-a', 'first', 'second', 'last']);
    assert.deepEqual(sortFontLibraryEntries({ ...input, sortOrder: 'desc' }).map(item => item.id), ['pin-b', 'pin-a', 'last', 'second', 'first']);
    assert.deepEqual(selectFontLibraryPage({ ...input, sortOrder: 'desc' }, { query: '阅读' }).entries.map(item => item.id), ['last', 'second', 'first']);
    assert.deepEqual(input, before);
    const long = state({ entries: Array.from({ length: 12 }, (_, index) => entry(String(index))), pinnedIds: ['5'], sortBy: 'added', sortOrder: 'asc' });
    const asc = fixture(long); asc.view.revealFont('11'); assert.equal(asc.view.captureSession().page, 1); assert.deepEqual(asc.visible.at(-1).ids, ['10', '11']); asc.view.destroy();
    const desc = fixture({ ...long, sortOrder: 'desc' }); desc.view.revealFont('11'); assert.equal(desc.view.captureSession().page, 0); assert.deepEqual(desc.visible.at(-1).ids.slice(0, 3), ['5', '11', '10']); desc.view.destroy();
});

test('all four sort choices dispatch basis and direction, keep selection and restore full choice after failure', async () => {
    let input = state({ entries: [entry('first', { name: 'Z' }), entry('last', { name: 'A' })] }), f;
    f = fixture(input, payload => { if (payload.type === 'set-sort-order') { input = { ...input, sortBy: payload.by, sortOrder: payload.order }; f.setState(input); } });
    await f.click('manage'); await f.clickCard('first');
    for (const [value, by, order, ids] of [['asc', 'name', 'asc', ['last', 'first']], ['added-asc', 'added', 'asc', ['first', 'last']], ['added-desc', 'added', 'desc', ['last', 'first']], ['desc', 'name', 'desc', ['first', 'last']]]) {
        await f.emit('change', f.node('[data-font-sort-order]', { value }));
        assert.deepEqual(f.calls.at(-1), { type: 'set-sort-order', by, order }); assert.deepEqual(f.visible.at(-1).ids, ids);
        assert.match(f.root.innerHTML, new RegExp(`option value="${value}" selected`));
    }
    await f.click('export-selected'); assert.deepEqual(f.calls.at(-1), { type: 'export', ids: ['first'] });
    const count = f.calls.length; for (const value of ['', 'random', 'constructor']) await f.emit('change', f.node('[data-font-sort-order]', { value })); assert.equal(f.calls.length, count); f.view.destroy();
    const failed = fixture(state({ sortBy: 'added', sortOrder: 'desc' }), () => { throw Error('failure'); }), picker = failed.node('[data-font-sort-order]', { value: 'asc' });
    await failed.emit('change', picker); assert.equal(picker.value, 'added-desc'); assert.equal(failed.notices.at(-1)?.level, 'warning'); failed.view.destroy();
});

function attachCard(f, id) {
    const classes = new Set(), tools = { innerHTML: '', hidden: false, querySelectorAll: () => [] }, rename = { hidden: true }, marker = { hidden: true }, card = f.node('.qm-font-card', { dataset: { fontId: id }, classList: { toggle(name, enabled) { enabled ? classes.add(name) : classes.delete(name); } }, removeAttribute(name) { delete this[name]; }, querySelector: selector => selector === '.qm-font-card-tools' ? tools : selector === '[data-font-rename-pop]' ? rename : selector === '.qm-font-pin-mark' ? marker : null });
    f.allQueries.set('.qm-font-card', [...(f.allQueries.get('.qm-font-card') || []), card]);
    const target = (selector, fields = {}, area = '') => { const node = f.node(selector, fields); node.closest = candidate => candidate === selector ? node : candidate === '.qm-font-card' ? card : candidate === area ? tools : null; return node; };
    return { card, tools, rename, marker, classes, target, action: name => target('[data-font-action]', { dataset: { fontAction: name, fontId: id } }, '.qm-font-card-tools') };
}
test('more collapses on same-card text or outside input without rebuilding samples or swallowing another action', async () => {
    const f = fixture(state({ entries: [entry('one'), entry('two')] })), first = attachCard(f, 'one'), second = attachCard(f, 'two'), html = f.root.innerHTML, sample = f.samples[0], visits = f.visible.length;
    await f.emit('click', first.action('more')); assert.match(first.tools.innerHTML, /data-font-action="pin"/);
    const search = f.node('[data-font-search]', { value: '草稿', focus() { throw Error('outside input focus must not be stolen'); } }); await f.emit('click', search);
    assert.doesNotMatch(first.tools.innerHTML, /data-font-action="pin"/); assert.strictEqual(f.samples[0], sample); assert.equal(f.root.innerHTML, html); assert.equal(search.value, '草稿'); assert.equal(f.visible.length, visits);
    await f.emit('click', first.action('more')); await f.emit('click', second.action('more')); assert.doesNotMatch(first.tools.innerHTML, /data-font-action="pin"/); assert.match(second.tools.innerHTML, /data-font-action="pin"/);
    await f.emit('click', second.target('.qm-font-sample')); assert.doesNotMatch(second.tools.innerHTML, /data-font-action="pin"/);
    await f.emit('click', first.action('more')); await f.click('manage'); assert.equal(f.queries.get('.qm-font-bulk-actions').hidden, false); assert.doesNotMatch(first.tools.innerHTML, /data-font-action="pin"/); f.view.destroy();
});
test('应用 and 更多 are two default-collapsed, mutually exclusive disclosures', async () => {
    const f = fixture(state({ entries: [entry('one'), entry('two')] })), first = attachCard(f, 'one'), second = attachCard(f, 'two');
    await f.emit('click', first.action('apply')); assert.match(first.tools.innerHTML, /data-font-scope="one"/); assert.match(first.tools.innerHTML, /data-font-action="apply"[^>]*aria-expanded="true"/); assert.doesNotMatch(first.tools.innerHTML, /data-font-action="pin"/);
    await f.emit('click', first.action('more')); assert.doesNotMatch(first.tools.innerHTML, /data-font-scope=/); assert.match(first.tools.innerHTML, /data-font-action="pin"/); assert.match(first.tools.innerHTML, /data-font-action="apply"[^>]*aria-expanded="false"/);
    await f.emit('click', first.action('apply')); assert.match(first.tools.innerHTML, /data-font-scope="one"/); assert.doesNotMatch(first.tools.innerHTML, /data-font-action="pin"/);
    await f.emit('click', first.action('apply')); assert.doesNotMatch(first.tools.innerHTML, /data-font-scope=|data-font-action="pin"/);
    await f.emit('click', first.action('apply')); await f.emit('click', second.action('apply')); assert.doesNotMatch(first.tools.innerHTML, /data-font-scope=/); assert.match(second.tools.innerHTML, /data-font-scope="two"/);
    await f.emit('click', second.target('[data-font-scope]', { dataset: { fontScope: 'two', fontScopeTarget: 'body' } }, '.qm-font-card-tools')); assert.equal(f.calls.at(-1).type, 'apply-font'); assert.match(second.tools.innerHTML, /data-font-scope="two"/);
    await f.emit('click', first.target('.qm-font-sample')); assert.doesNotMatch(second.tools.innerHTML, /data-font-scope=/);
    await f.emit('click', second.action('apply')); let stopped = 0; f.handlers.get('keydown')({ target: second.tools, key: 'Escape', stopPropagation() { stopped++; }, preventDefault() {} }); assert.equal(stopped, 1); assert.doesNotMatch(second.tools.innerHTML, /data-font-scope=/);
    await f.emit('click', second.action('apply')); await f.click('manage'); assert.doesNotMatch(second.tools.innerHTML, /data-font-scope=/); f.view.destroy();
});
test('local edit popup and weight controls keep more open, while outside and Escape preserve rename drafts', async () => {
    const f = fixture(state({ entries: [entry('one', { sourceType: 'local' })] })), linked = attachCard(f, 'one'); await f.emit('click', linked.action('more')); await f.emit('click', linked.action('edit'));
    const field = linked.target('[data-font-rename]', { value: '尚未提交的名字', dataset: { fontRename: 'one' } }, '[data-font-rename-pop]'); f.emit('input', field); await f.emit('click', field); assert.match(linked.tools.innerHTML, /data-font-action="pin"/);
    await f.emit('click', linked.target('[data-font-weight-pop]')); assert.match(linked.tools.innerHTML, /data-font-action="pin"/);
    await f.emit('click', f.node('[data-font-search]')); assert.equal(linked.rename.hidden, true); assert.equal(f.view.captureSession().renameDraft, '尚未提交的名字');
    await f.emit('click', linked.action('more')); assert.equal(linked.rename.hidden, false); let stopped = 0, prevented = 0; f.handlers.get('keydown')({ target: field, key: 'Escape', stopPropagation() { stopped++; }, preventDefault() { prevented++; } });
    assert.equal(stopped, 1); assert.equal(prevented, 1); assert.equal(linked.rename.hidden, true); assert.equal(f.view.captureSession().renameDraft, '尚未提交的名字'); assert.equal(f.calls.length, 0); f.view.destroy(); assert.equal(f.handlers.size, 0);
});
test('management whole-card keyboard and pointer selection hide actions and restore regular cards on exit', async () => {
    const f = fixture(), linked = attachCard(f, 'one'); await f.click('manage'); assert.equal(linked.card.role, 'button'); assert.equal(linked.card.tabindex, '0'); assert.equal(linked.card['aria-pressed'], 'false'); assert.equal(linked.tools.hidden, true);
    let prevented = 0; f.handlers.get('keydown')({ target: linked.card, key: ' ', preventDefault() { prevented++; } }); assert.equal(linked.card['aria-pressed'], 'true'); assert.ok(linked.classes.has('is-selected'));
    f.handlers.get('keydown')({ target: linked.card, key: 'Enter', preventDefault() { prevented++; } }); assert.equal(linked.card['aria-pressed'], 'false'); assert.equal(prevented, 2);
    await f.emit('click', linked.target('.qm-font-name')); await f.click('export-selected'); assert.deepEqual(f.calls[0], { type: 'export', ids: ['one'] }); await f.click('manage'); assert.equal(linked.card.role, undefined); assert.equal(linked.card['aria-pressed'], undefined); assert.equal(linked.tools.hidden, false); assert.ok(!linked.classes.has('is-selected')); f.view.destroy();
});
test('back-to-top is immediately before next and scrolls only the font body without changing page/query/selection', async () => {
    const html = renderFontLibraryCards(state()); assert.match(html, /qm-font-page-end">[\s\S]*?data-font-action="top"[\s\S]*?data-font-action="next"/);
    const f = fixture(state({ entries: Array.from({ length: 12 }, (_, index) => entry(String(index))) }), () => {}, { page: 1, query: '字体', scrollTop: 180 });
    await f.click('manage'); await f.clickCard('10'); const body = f.queries.get('.sd-body'), calls = []; body.scrollTo = options => { calls.push(options); body.scrollTop = options.top; }; f.root.ownerDocument = { defaultView: { matchMedia: () => ({ matches: true }), scrollTo() { throw Error('host scroll forbidden'); } } };
    await f.click('top'); assert.deepEqual(calls, [{ top: 0, behavior: 'instant' }]); assert.equal(f.view.captureSession().page, 1); assert.equal(f.view.captureSession().query, '字体'); assert.equal(body.scrollTop, 0); await f.click('export-selected'); assert.deepEqual(f.calls[0], { type: 'export', ids: ['10'] });
    f.root.ownerDocument.defaultView.matchMedia = () => ({ matches: false }); await f.click('top'); assert.equal(calls[1].behavior, 'smooth'); f.view.destroy();
});
function attachTagEditor(f, key, value = '') {
    const editor = { dataset: { fontTagEditor: key } }, local = key.startsWith('local-'), rename = key.startsWith('rename-'), index = key.slice(6), renameId = key.slice(7), selector = key === 'web' ? '[data-font-web-tags]' : key === 'bulk' ? '[data-font-bulk-value]' : rename ? `[data-font-rename-tags="${renameId}"]` : `[data-font-local-tags="${index}"]`;
    const input = f.node(selector, { value, dataset: local ? { fontLocalTags: index } : rename ? { fontRenameTags: renameId } : {} }), panel = f.node('[data-font-tag-options]', { dataset: { fontTagOptions: key }, hidden: true, innerHTML: '' });
    if (rename) f.allQueries.set('[data-font-rename-tags]', [...(f.allQueries.get('[data-font-rename-tags]') || []), input]);
    input.matches = candidate => candidate === selector || (local && candidate === '[data-font-local-tags]') || (rename && candidate === '[data-font-rename-tags]');
    const link = node => { node.closest = candidate => candidate === '[data-font-action]' && node.dataset.fontAction ? node : candidate === '[data-font-tag-editor]' ? editor : candidate === '[data-font-local-dialog]' && local ? editor : candidate === '[data-font-rename-pop]' && rename ? editor : candidate === '.qm-font-card' && rename ? { dataset: { fontId: renameId } } : null; return node; };
    link(input); const button = link(f.node('[data-font-action]', { dataset: { fontAction: 'tags', fontTagTarget: key } }));
    f.allQueries.set('[data-font-tag-options]', [...(f.allQueries.get('[data-font-tag-options]') || []), panel]);
    f.allQueries.set('[data-font-action="tags"]', [...(f.allQueries.get('[data-font-action="tags"]') || []), button]);
    const controls = '[data-font-local-dialog] input,[data-font-local-dialog] button,[data-font-tag-editor] input,[data-font-tag-editor] button'; f.allQueries.set(controls, [...(f.allQueries.get(controls) || []), input, button]);
    return { input, panel, button, open: () => f.emit('click', button), toggle: tag => f.emit('click', link(f.node('[data-font-action]', { dataset: { fontAction: 'tag-toggle', fontTagTarget: key, fontTag: tag } }))) };
}
test('existing tag suggestions are account-local deduplicated metadata and render lazily in reusable fields', async () => {
    const input = state({ entries: [entry('one', { tags: ['正文', '标题', '正文'] }), entry('two', { tags: ['标题', '手写'] })], tags: ['not a tag registry'] }), before = structuredClone(input);
    assert.deepEqual(collectFontLibraryTags(input), ['正文', '标题', '手写']); assert.deepEqual(input, before);
    const html = renderFontLibrary(input); assert.match(html, /data-font-tag-editor="web"/); assert.match(html, /data-font-tag-editor="bulk"/); assert.doesNotMatch(html, /data-font-action="tag-toggle"/);
    const addIcon = html.match(/data-font-action="add-web"[\s\S]*?<\/button>/)?.[0]; assert.match(addIcon, /qm-regular-check/); assert.doesNotMatch(addIcon, /qm-regular-plus/);
    const editIcon = renderFontLibrary(input, { editWebId: 'one' }).match(/data-font-action="add-web"[\s\S]*?<\/button>/)?.[0]; assert.match(editIcon, /qm-regular-check/);
    const f = fixture(input), web = attachTagEditor(f, 'web'); await web.open(); assert.equal((web.panel.innerHTML.match(/data-font-action="tag-toggle"/g) || []).length, 3);
    f.setState(state({ entries: [entry('new', { tags: ['另一账户'] })] })); await web.open(); assert.equal(web.panel.innerHTML, ''); await web.open(); assert.match(web.panel.innerHTML, /另一账户/); assert.doesNotMatch(web.panel.innerHTML, /正文|标题|手写/); assert.equal(f.calls.length, 0); f.view.destroy();
});

test('local metadata uses existing tag suggestions only as a draft until explicit save and cancellation writes nothing', async () => {
    const initial = state({ entries: [entry('one', { sourceType: 'local', tags: ['阅读'], weights: ['400'], styles: ['normal'] }), entry('two', { tags: ['衬线'] })] }), f = fixture(initial);
    await f.click('edit', { fontId: 'one' }); const tags = attachTagEditor(f, 'rename-one', '阅读');
    await tags.open(); assert.match(tags.panel.innerHTML, /data-font-tag="衬线"/); await tags.toggle('衬线'); assert.equal(tags.input.value, '阅读, 衬线'); assert.equal(f.view.captureSession().renameTags, '阅读, 衬线'); assert.equal(f.calls.length, 0);
    f.handlers.get('keydown')({ target: tags.input, key: 'Escape', preventDefault() {}, stopPropagation() {} }); assert.equal(tags.panel.hidden, true); assert.equal(f.view.captureSession().renameId, 'one');
    await f.click('rename-cancel', { fontId: 'one' }); assert.equal(f.calls.length, 0); assert.equal(f.view.captureSession().renameTags, '');
    await f.click('edit', { fontId: 'one' }); tags.input.value = ''; f.emit('input', tags.input); await f.click('rename-save', { fontId: 'one' });
    assert.deepEqual(f.calls, [{ type: 'update-fonts', ids: ['one'], name: '字体 one', tags: [] }]); assert.deepEqual(initial.entries[0].tags, ['阅读']); f.view.destroy();
});

test('unchanged local legacy comma tags stay intact and a failed metadata save retains exact raw drafts', async () => {
    const initial = state({ entries: [entry('one', { sourceType: 'local', tags: ['中文,西文', '装饰，标题'] })] }), f = fixture(initial);
    await f.click('edit', { fontId: 'one' }); f.emit('input', f.node('[data-font-rename]', { value: '只改名', dataset: { fontRename: 'one' } }));
    await f.click('rename-save', { fontId: 'one' }); assert.deepEqual(f.calls[0], { type: 'update-fonts', ids: ['one'], name: '只改名', tags: ['中文,西文', '装饰，标题'] }); f.view.destroy();
    const rejected = fixture(initial, () => { throw Error('failed save'); }); await rejected.click('edit', { fontId: 'one' });
    const tags = attachTagEditor(rejected, 'rename-one', ' 手写 ，重复,重复  '); rejected.emit('input', tags.input); rejected.emit('input', rejected.node('[data-font-rename]', { value: ' 未保存名称 ', dataset: { fontRename: 'one' } }));
    await tags.open(); assert.match(tags.panel.innerHTML, /data-font-tag-unavailable="true" disabled/); await rejected.click('rename-save', { fontId: 'one' });
    const savedSession = rejected.view.captureSession(); assert.equal(savedSession.renameDraft, ' 未保存名称 '); assert.equal(savedSession.renameTags, ' 手写 ，重复,重复  '); assert.equal(savedSession.renameId, 'one');
    const restored = fixture(initial, () => {}, savedSession); assert.match(restored.root.innerHTML, /value=" 手写 ，重复,重复  "/); assert.equal(rejected.notices.at(-1)?.level, 'warning'); restored.view.destroy(); rejected.view.destroy();
});

test('opening local metadata and tag collection scrolls only the font body enough for the full editor', async () => {
    const f = fixture(state({ entries: [entry('one', { sourceType: 'local', tags: ['阅读'], weights: ['400'], styles: ['normal'] })] })), body = f.queries.get('.sd-body');
    body.getBoundingClientRect = () => ({ top: 100, bottom: 400 }); let rect = { top: 350, bottom: 470, height: 120 }, focused;
    const panel = f.node('[data-font-rename-pop]', { dataset: { fontRenamePop: 'one' }, hidden: false, getBoundingClientRect: () => rect }); f.allQueries.set('[data-font-rename-pop]', [panel]);
    const name = f.node('[data-font-rename]', { dataset: { fontRename: 'one' }, focus: options => { focused = options; } }); f.allQueries.set('[data-font-rename]', [name]);
    f.root.ownerDocument = { defaultView: { scrollTo() { throw Error('host scroll forbidden'); } } };
    await f.click('edit', { fontId: 'one' }); assert.equal(body.scrollTop, 76); assert.deepEqual(focused, { preventScroll: true });
    const tags = attachTagEditor(f, 'rename-one', '阅读'); rect = { top: 200, bottom: 440, height: 240 }; await tags.open(); assert.equal(body.scrollTop, 122); assert.equal(f.calls.length, 0);
    await tags.open(); rect = { top: 100, bottom: 240, height: 140 }; await tags.open(); assert.equal(body.scrollTop, 116); f.view.destroy();
});

test('pending local metadata saves disable both fields and buttons without consuming newer raw drafts', async () => {
    let finish; const f = fixture(state({ entries: [entry('one', { sourceType: 'local', tags: ['阅读'] })] }), () => new Promise(resolve => { finish = resolve; })); await f.click('edit', { fontId: 'one' });
    const name = f.node('[data-font-rename]', { value: '已提交名称', dataset: { fontRename: 'one' }, closest: selector => selector === '[data-font-rename-pop]' ? {} : null }), tags = attachTagEditor(f, 'rename-one', '阅读'); f.emit('input', name);
    const save = f.node('[save]'), cancel = f.node('[cancel]'); f.allQueries.set('[data-font-rename-pop] input,[data-font-rename-pop] button', [name, tags.input, save, cancel]);
    const pending = f.click('rename-save', { fontId: 'one' }); assert.ok([name, tags.input, save, cancel].every(node => node.disabled));
    f.node('[data-font-cards]', { set innerHTML(_html) { for (const node of [name, tags.input, save, cancel]) node.disabled = false; } }); f.emit('input', f.node('[data-font-search]', { value: '字体' }));
    assert.ok([name, tags.input, save, cancel].every(node => node.disabled), 'search redraw reapplies the pending editor disabled state');
    name.value = '不应覆盖'; tags.input.value = '不应覆盖'; f.emit('input', name); f.emit('input', tags.input); assert.equal(f.view.captureSession().renameDraft, '已提交名称'); assert.equal(f.view.captureSession().renameTags, '阅读');
    finish(); await pending; assert.ok([name, tags.input, save, cancel].every(node => !node.disabled)); assert.deepEqual(f.calls[0], { type: 'update-fonts', ids: ['one'], name: '已提交名称', tags: ['阅读'] }); f.view.destroy();
});
test('opening, outside clicks and Escape preserve raw tag text; only explicit chip toggles normalize a draft', async () => {
    const f = fixture(state({ entries: [entry('one', { tags: ['手写', '重复', '新增'] })] })), raw = ' 手写 ，重复,重复  ', web = attachTagEditor(f, 'web', raw), original = web.input;
    await web.open(); assert.equal(web.input.value, raw); assert.match(web.panel.innerHTML, /data-font-tag="手写" aria-pressed="true"/);
    await f.emit('click', f.node('[data-font-web-name]', { value: '首击继续', focus() { throw Error('input focus stolen'); } })); assert.equal(web.panel.hidden, true); assert.equal(web.panel.innerHTML, ''); assert.strictEqual(web.input, original); assert.equal(web.input.value, raw);
    await web.open(); f.handlers.get('keydown')({ target: web.input, key: 'Escape', preventDefault() {}, stopPropagation() {} }); assert.equal(web.panel.hidden, true); assert.equal(web.input.value, raw); assert.equal(f.calls.length, 0);
    await web.open(); await web.toggle('新增'); assert.equal(web.input.value, '手写, 重复, 新增'); assert.equal(f.calls.length, 0); await web.toggle('重复'); assert.equal(web.input.value, '手写, 新增');
    web.input.value = '重复，新增,重复'; f.emit('input', web.input); assert.match(web.panel.innerHTML, /data-font-tag="重复" aria-pressed="true"/); assert.match(web.panel.innerHTML, /data-font-tag="手写" aria-pressed="false"/); assert.equal(web.input.value, '重复，新增,重复');
    f.node('[data-font-web-source]', { value: 'https://example.test/one.woff2' }); await f.click('add-web'); assert.deepEqual(f.calls[0], { type: 'add-web', name: '首击继续', source: 'https://example.test/one.woff2', tags: ['重复', '新增'] }); f.view.destroy();
});
test('tag picker escapes long metadata, rejects ambiguous comma tags and the thirty-third tag without truncating', async () => {
    const unsafe = '"><img src=x onerror=alert(1)>', long = '很长'.repeat(40), values = Array.from({ length: 33 }, (_, index) => `标签${index}`), f = fixture(state({ entries: [entry('one', { tags: [...values, unsafe, long, '中，文', 'a,b'] })] })), web = attachTagEditor(f, 'web', values.slice(0, 32).join(', '));
    await web.open(); assert.doesNotMatch(web.panel.innerHTML, /<img|<script/); assert.match(web.panel.innerHTML, /&lt;img/); assert.match(web.panel.innerHTML, /data-font-tag="中，文"[^>]*disabled[^>]*title="标签含逗号/); assert.match(web.panel.innerHTML, /data-font-tag="a,b"[^>]*disabled/);
    const before = web.input.value; await web.toggle('标签32'); await web.toggle('中，文'); assert.equal(web.input.value, before); assert.match(f.notices.at(-1)?.text, /最多 32/);
    await web.toggle('标签0'); await web.toggle('标签32'); assert.equal(web.input.value.split(', ').length, 32); assert.ok(!web.input.value.split(', ').includes('标签0')); assert.ok(web.input.value.endsWith('标签32')); assert.equal(f.calls.length, 0); f.view.destroy();
});
test('local upload pickers isolate files and Escape closes the current picker before canceling the uncommitted upload', async () => {
    const f = fixture(state({ entries: [entry('one', { tags: ['正文', '标题'] })] })), files = [{ name: 'first.woff2' }, { name: 'second.ttf' }]; await f.emit('change', f.node('[data-font-file]', { files, dataset: { fontFile: 'local' } }));
    const first = attachTagEditor(f, 'local-0'), second = attachTagEditor(f, 'local-1'); await first.open(); await first.toggle('正文'); await second.open(); assert.equal(first.panel.hidden, true); assert.equal(first.panel.innerHTML, ''); assert.equal(first.input.value, '正文'); await second.toggle('标题'); assert.equal(second.input.value, '标题');
    f.handlers.get('keydown')({ target: second.input, key: 'Escape', preventDefault() {}, stopPropagation() {} }); assert.equal(second.panel.hidden, true); assert.match(f.root.innerHTML, /data-font-local-dialog/); assert.equal(f.calls.length, 0);
    await f.click('local-confirm'); assert.deepEqual(f.calls[0], { type: 'add-local', files, metadata: [{ name: 'first', tags: ['正文'] }, { name: 'second', tags: ['标题'] }] }); f.view.destroy();
    const cancelled = fixture(state({ entries: [entry('one', { tags: ['正文'] })] })); await cancelled.emit('change', cancelled.node('[data-font-file]', { files, dataset: { fontFile: 'local' } })); const tags = attachTagEditor(cancelled, 'local-0'); await tags.open(); await tags.toggle('正文');
    for (let index = 0; index < 2; index++) cancelled.handlers.get('keydown')({ target: tags.input, key: 'Escape', preventDefault() {}, stopPropagation() {} }); assert.doesNotMatch(cancelled.root.innerHTML, /data-font-local-dialog/); assert.equal(cancelled.calls.length, 0); cancelled.view.destroy();
});
test('bulk picker edits only the draft until the existing selected-font save, and switching management cancels it', async () => {
    const f = fixture(state({ entries: [entry('one', { tags: ['正文'] }), entry('two', { tags: ['标题'] })] })); await f.click('manage'); await f.clickCard('two'); await f.click('bulk-tags');
    const bulk = attachTagEditor(f, 'bulk'); await bulk.open(); await bulk.toggle('正文'); assert.equal(f.calls.length, 0); assert.equal(bulk.input.value, '正文'); await f.click('bulk-save'); assert.deepEqual(f.calls[0], { type: 'update-fonts', ids: ['two'], tags: ['正文'] });
    await f.click('bulk-tags'); await bulk.open(); await bulk.toggle('标题'); await f.click('manage'); assert.equal(bulk.panel.hidden, true); assert.equal(f.calls.length, 1); f.view.destroy();
});
test('empty suggestions stay concise and busy mutations disable tag drafts without swallowing modal focus boundaries', async () => {
    let resolve; const f = fixture(state(), () => new Promise(done => { resolve = done; })), web = attachTagEditor(f, 'web', '未保存'); await web.open(); assert.match(web.panel.innerHTML, /暂无已有标签/); assert.equal(web.input.value, '未保存');
    f.setState(state({ entries: [entry('one', { tags: ['已有'] })] })); await web.open(); await web.open(); f.node('[data-font-web-source]', { value: 'https://example.test/one.woff2' }); const pending = f.click('add-web'); assert.equal(web.input.disabled, true); assert.equal(web.button.disabled, true); await web.toggle('已有'); assert.equal(web.input.value, '未保存'); resolve(); await pending; assert.equal(web.input.disabled, false); f.view.destroy();
    const local = fixture(); await local.emit('change', local.node('[data-font-file]', { files: [{ name: 'one.ttf' }], dataset: { fontFile: 'local' } })); let focused = '';
    const first = local.node('[first]', { focus() { focused = 'first'; } }), last = local.node('[last]', { focus() { focused = 'last'; } }), hidden = local.node('[hidden-chip]', { closest: selector => selector === '[hidden]' ? {} : null, focus() { throw Error('hidden chip received focus'); } });
    local.allQueries.set('[data-font-local-dialog] input,[data-font-local-dialog] button', [first, last, hidden]); local.handlers.get('keydown')({ target: last, key: 'Tab', preventDefault() {} }); assert.equal(focused, 'first'); local.handlers.get('keydown')({ target: first, key: 'Tab', shiftKey: true, preventDefault() {} }); assert.equal(focused, 'last'); local.view.destroy();
});
test('local metadata editor occupies card layout only while open rather than overlapping sibling cards', async () => {
    const css = await readFile(new URL('../features/font/qianmu-font-library.css', import.meta.url), 'utf8');
    const editor = css.match(/\.qm-font-library \.qm-font-rename-pop \{[^}]+\}/)?.[0] || '';
    assert.match(editor, /display:flex; flex-direction:column; gap:8px; width:100%/); assert.doesNotMatch(editor, /position:absolute|z-index|top:|right:/);
    assert.doesNotMatch(css, /\.qm-font-library \.qm-font-card \{[^}]*z-index/);
    assert.doesNotMatch(css, /qm-font-card:has\(>\.qm-font-rename-pop/); assert.match(css, /\.qm-font-library \[hidden\] \{ display:none !important; \}/);
});

test('CSS adds layout and sample controls without rewriting theme fonts or old floor shell', async () => {
    const css = await readFile(new URL('../features/font/qianmu-font-library.css', import.meta.url), 'utf8');
    assert.match(css, /\.qm-font-window \.qm-font-header/); assert.match(css, /\.qm-font-weight-pop/); assert.match(css, /\.qm-font-sample \{[^}]*font-size:18px/); assert.match(css, /@media\(max-width:440px\)/);
    assert.doesNotMatch(css, /font-family\s*:|\.mes_text|body\s*\{|html\s*\{/); assert.match(css, /\.qm-font-file-pick>input\[type="file"\]/);
    assert.match(css, /#story-director-floor-nav\.qm-font-library-open \.sd-floor-panel \{ display:none !important; \}/); assert.match(css, /grid-template-columns:minmax\(0,1fr\) auto/);
    assert.match(css, /\.qm-font-library :where\(input:not/); assert.match(css, /\.qm-font-scope-chip\[aria-checked="true"\]/); assert.doesNotMatch(css, /\.qm-font-card-foot|\.qm-font-meta|\.qm-font-tag \{/);
    assert.match(css, /\.qm-font-entry>small \{[^}]*white-space:nowrap;[^}]*text-overflow:ellipsis/); assert.match(css, /\.qm-font-header h2[^}]*font-size:16px !important/);
    assert.match(css, /data-qm-theme="glass"\] \.qm-font-window \.qm-font-header \.qm-font-icon \{ border-radius:50% !important/); assert.match(css, /data-qm-theme="editorial"\][^\n]*border-radius:0 !important/);
    assert.match(css, /input\[data-font-enabled\][^}]*border-radius:999px !important/); assert.doesNotMatch(css, /data-font-sync-originals/); assert.match(css, /qm-font-imports \{[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/); assert.match(css, /input::placeholder,[\s\S]*?font-size:12px !important/);
    assert.doesNotMatch(css, /\.qm-font-folder-menu/);
    assert.match(css, /\.qm-font-preview-editor \.qm-font-field-head \{ justify-content:space-between;/); assert.match(css, /\.qm-font-local-files \{[^}]*overflow:auto/); assert.match(css, /\.qm-font-local-dialog>footer \{[^}]*repeat\(2,minmax\(0,1fr\)\)/);
    assert.match(css, /input\[data-font-enabled\]::before \{ content:none !important; display:none !important/); assert.match(css, /input\[data-font-enabled\]::after \{[^}]*width:16px !important;[^}]*clip-path:none !important;[^}]*transform:none !important/); assert.match(css, /input\[data-font-enabled\]:checked::after \{ transform:translateX\(16px\) !important/);
    assert.match(css, /\.qm-font-add>summary::marker \{ content:""; \}/); assert.match(css, /\.qm-font-add>summary::-webkit-details-marker \{ display:none; \}/); assert.match(css, /\.qm-font-name>strong \{[^}]*font-weight:400 !important/); assert.match(css, /:is\(\.qm-font-card-tools,\.qm-font-rename-pop\) \.qm-font-icon \{ background:none !important; border:0 !important; box-shadow:none !important/);
    assert.match(css, /\.qm-font-local-dialog \{[^}]*background:var\(--qm-raised,var\(--sd-sticky-bg,#f7f3eb\)\) !important/);
    assert.doesNotMatch(css, /\.qm-font-local-dialog \{[^}]*background:[^;]*--sd-folder-head/);
    assert.match(css, /\.qm-font-list \{[^}]*gap:6px/); assert.match(css, /\.sd-reader-lib\.qm-font-library \{ gap:6px; \}/); assert.match(css, /\.qm-font-tag-options \{[^}]*max-height:160px;[^}]*overflow:auto/); assert.match(css, /\.qm-font-tag-choice \{[^}]*max-width:100%;[^}]*overflow-wrap:anywhere/); assert.match(css, /\.qm-font-tag-choice\[aria-pressed="true"\]/);
});

test('field actions have matching frames and disabled opacity; reveal fades out and in exactly three times', async () => {
    const css = await readFile(new URL('../features/font/qianmu-font-library.css', import.meta.url), 'utf8');
    assert.match(css, /:is\(\.qm-font-tag-input,\.qm-font-name-input\) \{[^}]*display:flex/);
    assert.match(css, /\.qm-font-icon\.qm-font-field-action \{[^}]*width:36px;[^}]*height:36px;[^}]*background:var\(--sd-glass-weak\) !important;[^}]*border:1px solid var\(--sd-border\) !important/);
    assert.match(css, /\.qm-font-field-action:disabled \{ opacity:\.4;/);
    assert.doesNotMatch(css, /\.qm-font-tag-input>\.qm-font-icon[^}]*border:0/);
    assert.match(css, /\[data-font-revealed="true"\] \{ animation:qm-font-reveal \.9s ease-in-out 3; \}/);
    assert.match(css, /@keyframes qm-font-reveal \{ 0%,100% \{ opacity:1; \} 50% \{ opacity:\.3; \} \}/);
    assert.match(css, /@media\(prefers-reduced-motion:reduce\)[^\n]*animation:none/);
});

test('entry, font controller, view and styles use the same refreshed UI cache stamp', async () => {
    // 1.59.500 (节点 C-11): 字体卡「应用/更多」双控件改了 library.js/view 与 css；runtime/account-sync/state/sources/package 不动。
    // 1.59.503 (节点 C-15e): 跨端重复导入自动匹配只改 library.js/view；css/runtime/account-sync/state/sources/package 不动仍是旧址。
    // 1.59.750: 宽屏两列加了 css 规则，css 换新戳（样式表不经打包，靠戳让旧缓存失效）；之后随整版换戳。
    const stamp = '1.59.503', lib = '1.59.507', css = '1.59.760', scope = '1.59.499', fix = '1.59.498', read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
    const manifest = JSON.parse(await read('manifest.json'));
    assert.equal(manifest.js, `bundle/index.js?v=1.59.760-toast-15`); assert.equal(manifest.css, `style.css?v=1.59.760-toast-15`);
    assert.ok((await read('index.js')).includes(`'./features/font/qianmu-font-library.js?v=${lib}'`));
    assert.ok((await read('features/font/qianmu-font-library.js')).includes(`'./qianmu-font-library-view.js?v=${stamp}'`));
    const controller = await read('features/font/qianmu-font-library.js');
    assert.ok(controller.includes(`'./qianmu-font-runtime.js?v=${scope}'`) && controller.includes(`'./qianmu-font-account-sync.js?v=${scope}'`));
    assert.ok(controller.includes(`import('./qianmu-font-package.js?v=${fix}')`));
    assert.doesNotMatch(controller, /from ['"].*qianmu-font-package/);
    assert.ok(controller.includes(`'./qianmu-font-library-state.js?v=${scope}'`));
    assert.ok((await read('features/font/qianmu-font-account-sync.js')).includes(`'./qianmu-font-library-state.js?v=${scope}'`));
    for (const path of ['features/font/qianmu-font-library.js', 'features/font/qianmu-font-library-state.js', 'features/font/qianmu-font-package.js']) assert.ok((await read(path)).includes(`'./qianmu-font-sources.js?v=${fix}'`));
    assert.ok((await read('style.css')).includes(`'./features/font/qianmu-font-library.css?v=${css}'`));
});
test('引用 is its own chip and is checked independently of 正文', () => {
    const plain = renderFontLibraryCards(state(), { applyId: 'one' });
    assert.match(plain, /data-font-scope-target="quote" role="menuitemcheckbox" aria-checked="false">引用</);
    const quoted = renderFontLibraryCards(state({ body: { enabled: true, fontId: 'one' }, quote: { enabled: true, fontId: 'one' } }), { applyId: 'one' });
    assert.match(quoted, /data-applied="true" title="正文 · 引用"/); assert.match(quoted, /data-font-scope-target="quote" role="menuitemcheckbox" aria-checked="true"/);
});

test('C-15: local files already in the library are auto-matched; only new ones open the name dialog, pre-filled from a same-name entry', async () => {
    const files = [{ name: 'known.woff2' }, { name: 'renamed.ttf' }, { name: 'fresh.otf' }], asked = [];
    const f = fixture(state(), () => {}, {}, { matchLocal: async picked => { asked.push(picked); return { revealFontId: 'one', matchResult: { matched: [{ index: 0, id: 'one', name: '甲端命名' }], unmatched: [{ index: 1, name: '旧版', tags: ['标题', '衬线'] }, { index: 2 }] } }; } });
    await f.emit('change', f.node('[data-font-file]', { files, dataset: { fontFile: 'local' } }));
    assert.deepEqual(asked, [files]); assert.deepEqual(f.notices, [{ text: '已自动匹配字体库中的 1 款字体：甲端命名', level: 'info' }]);
    assert.match(f.root.innerHTML, /data-font-local-dialog/); assert.doesNotMatch(f.root.innerHTML, /known\.woff2/);
    assert.match(f.root.innerHTML, /data-font-local-name="0" value="旧版"/); assert.match(f.root.innerHTML, /data-font-local-tags="0" value="标题, 衬线"/); assert.match(f.root.innerHTML, /data-font-local-name="1" value="fresh"/);
    await f.click('local-confirm'); assert.deepEqual(f.calls.at(-1), { type: 'add-local', files: [files[1], files[2]], metadata: [{ name: '旧版', tags: ['标题', '衬线'] }, { name: 'fresh', tags: [] }] });
    f.view.destroy();
    const all = fixture(state(), () => {}, {}, { matchLocal: async () => ({ matchResult: { matched: [{ index: 0, id: 'one', name: 'A' }], unmatched: [] } }) });
    await all.emit('change', all.node('[data-font-file]', { files: [files[0]], dataset: { fontFile: 'local' } }));
    assert.doesNotMatch(all.root.innerHTML, /data-font-local-dialog/, 'a fully matched pick skips the dialog'); assert.equal(all.calls.length, 0); all.view.destroy();
    const failed = fixture(state(), () => {}, {}, { matchLocal: async () => { throw new Error('offline'); } });
    await failed.emit('change', failed.node('[data-font-file]', { files: [files[0]], dataset: { fontFile: 'local' } }));
    assert.match(failed.root.innerHTML, /data-font-local-name="0" value="known"/, 'a matching failure falls back to the normal dialog'); failed.view.destroy();
});

test('the upload dialog marks the file that cannot be read, lets any row be removed, and sends only the readable ones', async () => {
    const files = [{ name: 'bad.ttf' }, { name: 'one.ttf' }, { name: 'two.otf' }];
    const f = fixture(state(), () => ({ localFailures: ['two.otf：字体已损坏'] }), {}, { matchLocal: async () => ({ matchResult: { matched: [], unmatched: [{ index: 0, problem: '字体文件不完整' }, { index: 1 }, { index: 2 }] } }) });
    await f.emit('change', f.node('[data-font-file]', { files, dataset: { fontFile: 'local' } }));
    assert.match(f.root.innerHTML, /class="qm-font-local-file is-failed"[^]*?bad\.ttf[^]*?role="alert">字体文件不完整</);
    assert.doesNotMatch(f.root.innerHTML, /data-font-local-name="0"/, 'a failed row has no name field');
    assert.equal((f.root.innerHTML.match(/data-font-action="local-remove"/g) || []).length, 3);
    await f.click('local-remove', { fontLocalIndex: '1' });
    assert.doesNotMatch(f.root.innerHTML, /one\.ttf/); assert.match(f.root.innerHTML, /data-font-local-dialog/);
    await f.click('local-confirm'); assert.deepEqual(f.calls.at(-1), { type: 'add-local', files: [files[2]], metadata: [{ name: 'two', tags: [] }] });
    assert.match(JSON.stringify(f.notices.at(-1)), /有 1 款没有加入：two\.otf：字体已损坏/u);
    f.view.destroy();
    const only = fixture(state(), () => {}, {}, { matchLocal: async () => ({ matchResult: { matched: [], unmatched: [{ index: 0, problem: '坏' }, { index: 1 }] } }) });
    await only.emit('change', only.node('[data-font-file]', { files: files.slice(0, 2), dataset: { fontFile: 'local' } }));
    await only.click('local-remove', { fontLocalIndex: '1' });
    assert.match(only.root.innerHTML, /data-font-action="local-confirm" disabled/, 'nothing readable left: confirm is off');
    await only.click('local-remove', { fontLocalIndex: '0' });
    assert.doesNotMatch(only.root.innerHTML, /data-font-local-dialog/, 'removing the last row closes the dialog'); assert.equal(only.calls.length, 0); only.view.destroy();
});
