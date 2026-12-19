import test from 'node:test';
import assert from 'node:assert/strict';
import {
    FONT_SOURCE_LIMITS, normalizeFontUrl, parseFontStylesheet, resolveWebFontSource,
    validateLocalFontBytes, createLocalFontRecord, repairLocalFontBytes, repairLocalFontBlob, rebuildLocalFontBytes, validateFontRecord, exportFontPack, importFontPack,
} from '../features/font/qianmu-font-sources.js';

const css = (src = './font.woff2', extra = '') => `@font-face {font-family: "春日字体"; src: local('Old'),url('${src}') format('woff2'); ${extra}}`;

test('empty links have the concise user-facing error without attempting a request', async () => {
    for (const input of ['', '  \n\t']) await assert.rejects(() => resolveWebFontSource(input, { fetch: () => assert.fail('Empty sources must not request the network') }), /^Error: 链接不可为空$/);
});
const response = (text, url = 'https://fonts.example/style.css', headers = {}) => ({ ok: true, url,
    headers: { get: (key) => headers[key] || null }, text: async () => text });
const webRecord = () => ({ id: 'web-1', name: '网络字体', source: { kind: 'web', input: 'https://fonts.example/a.woff2', url: 'https://fonts.example/a.woff2' },
    faces: [{ urls: [{ url: 'https://fonts.example/a.woff2', format: 'woff2' }], weight: '400', style: 'normal' }], folder: '阅读', tags: ['中文', '正文'] });
const subsetCss = count => Array.from({ length: count }, (_, index) => `@font-face{font-family:"大字集";src:url("https://fonts.example/subset-${index}.woff2") format("woff2");font-weight:200 900;font-style:normal;unicode-range:U+${(0x4e00 + index).toString(16)};}`).join('\n');
function makeFont(format = 'truetype') {
    const size = format === 'woff' ? 68 : format === 'woff2' ? 52 : 32;
    const bytes = new Uint8Array(size);
    const view = new DataView(bytes.buffer);
    if (format === 'woff' || format === 'woff2') {
        bytes.set(new TextEncoder().encode(format === 'woff' ? 'wOFF' : 'wOF2'));
        view.setUint32(4, 0x00010000); view.setUint32(8, size); view.setUint16(12, 1);
        if (format === 'woff') { view.setUint32(48, 64); view.setUint32(52, 4); }
    } else {
        if (format === 'opentype') bytes.set(new TextEncoder().encode('OTTO'));
        else view.setUint32(0, 0x00010000);
        view.setUint16(4, 1); view.setUint32(20, 28); view.setUint32(24, 4);
    }
    return bytes;
}
const file = (bytes, name = '春日.ttf') => ({ size: bytes.length, name, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });

test('direct web files resolve without fetching and keep query strings', async () => {
    for (const [extension, format] of [['woff2', 'woff2'], ['woff', 'woff'], ['ttf', 'truetype'], ['otf', 'opentype']]) {
        const records = await resolveWebFontSource(`https://fonts.example/春日.${extension}?v=3`, { fetchImpl: () => assert.fail('direct font should not prefetch') });
        assert.equal(records[0].name, '春日'); assert.equal(records[0].faces[0].urls[0].format, format);
        assert.match(records[0].faces[0].urls[0].url, /\?v=3$/u);
    }
});

test('long Web references have one consistent 8192-character metadata limit', async () => {
    const url = `https://fonts.example/a.woff2?signature=${'a'.repeat(3000)}`;
    const [font] = await resolveWebFontSource(url); font.id = 'long-url';
    assert.equal(validateFontRecord(font).source.input, url);
    assert.equal(importFontPack(exportFontPack([font])).records[0].faces[0].urls[0].url, url);
    assert.throws(() => normalizeFontUrl(`https://fonts.example/${'字'.repeat(3000)}.woff2`), /过长/u);
});

test('only font faces survive extraction; arbitrary CSS and URLs never reach returned records', () => {
    const parsed = parseFontStylesheet(`body{display:none;background:url(https://evil.example/tracker)} .mes_text{font-size:999px} ${css()}`, { baseUrl: 'https://fonts.example/css/styles.css' });
    assert.deepEqual(parsed, { imports: [], faces: [{ name: '春日字体', face: { urls: [{ url: 'https://fonts.example/css/font.woff2', format: 'woff2' }], weight: '400', style: 'normal' } }] });
    assert.doesNotMatch(JSON.stringify(parsed), /evil|display|font-size/u);
});

test('Chinese subsets and variable descriptors are preserved, same-family faces remain one record', async () => {
    const input = `${css('/latin.woff2', 'font-weight: 100 900; unicode-range: U+0000-00ff; font-style: oblique -10deg 10deg; font-stretch: 80% 120%;')}
        ${css('/cjk.woff2', 'font-weight: 100 900; unicode-range: U+4E00-9FFF, U+3000-303f;')}`;
    const records = await resolveWebFontSource(input, { baseUrl: 'https://fonts.example/' });
    assert.equal(records.length, 1); assert.equal(records[0].faces.length, 2);
    assert.equal(records[0].faces[0].weight, '100 900'); assert.equal(records[0].faces[0].style, 'oblique -10deg 10deg');
    assert.equal(records[0].faces[0].stretch, '80% 120%'); assert.equal(records[0].faces[1].unicodeRange, 'U+4E00-9FFF, U+3000-303f');
    assert.equal(records[0].source.input, input);
});

test('a 672-subset variable CJK font preserves all faces and round trips alongside Web and local originals', async () => {
    const source = 'https://fonts.example/cjk.css', stylesheet = subsetCss(672);
    const [large] = await resolveWebFontSource(source, { fetchImpl: async () => response(stylesheet, source) });
    Object.assign(large, { id: 'cjk-large', folder: '正文', tags: ['中日韩', '可变字重'] });
    assert.equal(large.faces.length, 672); assert.equal(large.source.url, source);
    assert.deepEqual(large.faces, parseFontStylesheet(stylesheet).faces.map(value => value.face));
    assert.ok(large.faces.every(face => face.weight === '200 900' && face.style === 'normal'));
    const local = await createLocalFontRecord(file(makeFont())); Object.assign(local.record, { id: 'local-cjk-pack', tags: ['原件'] });
    const records = [large, webRecord(), local.record], original = structuredClone(records);
    const packed = exportFontPack(records, { localFiles: { [local.record.id]: local.bytes }, folders: ['正文', '阅读'], previewText: '一蝶振翅，万象入幕。' });
    const decoded = importFontPack(packed);
    assert.equal(JSON.parse(packed).version, 1); assert.deepEqual(decoded.records, records);
    assert.deepEqual(decoded.localFiles[local.record.id], local.bytes); assert.deepEqual(records, original);
    assert.equal(decoded.records[0].faces.at(-1).unicodeRange, 'U+509f');
});

test('per-family limit accepts 2048 unique faces, rejects 2049 and does not confuse parser declarations with stored faces', async () => {
    assert.equal(FONT_SOURCE_LIMITS.faces, 2048); assert.equal(FONT_SOURCE_LIMITS.sourceDeclarations, 8192);
    const allowed = subsetCss(2048), [font] = await resolveWebFontSource(allowed);
    assert.equal(font.faces.length, 2048); assert.deepEqual(validateFontRecord(font).faces, font.faces);
    const oversized = subsetCss(2049);
    assert.equal(parseFontStylesheet(oversized).faces.length, 2049);
    await assert.rejects(resolveWebFontSource(oversized), /单款字体分片过多/u);
    const invalid = { ...font, faces: parseFontStylesheet(oversized).faces.map(value => value.face) }, before = structuredClone(invalid);
    assert.throws(() => validateFontRecord(invalid), /字体分片数量不正确/u); assert.deepEqual(invalid, before);
});

test('repeated source declarations deduplicate before the per-family limit but remain bounded at 8192 raw declarations', async () => {
    const one = '@font-face{font-family:a;src:url(https://f.example/a.woff2)}';
    const [font] = await resolveWebFontSource(one.repeat(8192));
    assert.equal(font.faces.length, 1); assert.equal(font.faces[0].urls[0].url, 'https://f.example/a.woff2');
    await assert.rejects(resolveWebFontSource(one.repeat(8193)), /字体来源声明过多/u);
    const urls = ['https://fonts.example/first.css', 'https://fonts.example/second.css'], calls = [];
    await assert.rejects(resolveWebFontSource(urls.map(url => `@import "${url}";`).join('\n'), { fetchImpl: async url => {
        calls.push(url); return response(one.repeat(url === urls[0] ? 4096 : 4097), url);
    } }), /字体来源声明过多/u);
    assert.deepEqual(calls, urls);
});

test('font grouping preserves each family and distinct variants while deduplicating equivalent declarations in first-seen order', async () => {
    const first = '@font-face{font-family:"First";src:url(https://fonts.example/a.woff2);font-weight:400;unicode-range:U+4e00;}';
    const italic = first.replace('font-weight:400;', 'font-weight:400;font-style:italic;');
    const bold = first.replace('font-weight:400;', 'font-weight:700;');
    const other = first.replace('"First"', '"Other"');
    const result = await resolveWebFontSource(first + italic + first + bold + other + other + italic);
    assert.deepEqual(result.map(font => font.name), ['First', 'Other']);
    assert.deepEqual(result[0].faces.map(face => [face.weight, face.style]), [['400', 'normal'], ['400', 'italic'], ['700', 'normal']]);
    assert.equal(result[1].faces.length, 1); assert.deepEqual(result[1].faces[0], result[0].faces[0]);
});

test('quoted CSS braces/semicolons, comments and CSS escapes do not break parsing', () => {
    const parsed = parseFontStylesheet(`/* prefix */ @font-face {font-family:'A\\20 B';src:url("https://fonts.example/a;b{c}.woff2") format("woff2-variations");font-weight: bold}`);
    assert.equal(parsed.faces[0].name, 'A B'); assert.equal(parsed.faces[0].face.weight, '700');
    assert.equal(parsed.faces[0].face.urls[0].format, 'woff2');
    assert.match(decodeURIComponent(parsed.faces[0].face.urls[0].url), /a;b\{c\}/u);
});

test('stylesheet import resolves relative paths, credentials omitted, cycles terminate', async () => {
    const calls = [];
    const sources = new Map([
        ['https://fonts.example/a.css', '@import "./b.css"; ' + css('./a.woff2')],
        ['https://fonts.example/b.css', '@import url("./a.css"); ' + css('./b.woff2')],
    ]);
    const records = await resolveWebFontSource('@import url("https://fonts.example/a.css");', { fetchImpl: async (url, options) => {
        calls.push(url); assert.equal(options.credentials, 'omit'); assert.equal(options.referrerPolicy, 'no-referrer');
        return response(sources.get(url), url);
    } });
    assert.deepEqual(calls, [...sources.keys()]); assert.equal(records[0].faces.length, 2);
});

test('stylesheet redirects provide the base for relative font files', async () => {
    const result = await resolveWebFontSource('https://fonts.example/start', { fetchImpl: async () => response(css('../final.woff2'), 'https://cdn.example/css/a.css') });
    assert.equal(result[0].faces[0].urls[0].url, 'https://cdn.example/final.woff2');
    assert.deepEqual(result[0].source, { kind: 'web', input: 'https://fonts.example/start', url: 'https://fonts.example/start' });
});

test('link/style snippets retain inert original edit text but extract only font faces and decode URL entities', async () => {
    const calls = [];
    const input = `<link rel="preconnect" href="https://ignored.example"><link rel='stylesheet' href='https://fonts.example/css?family=A&amp;display=swap'><script>alert(1)</script>
        <style>body{color:red}${css('https://fonts.example/local.woff2')}</style>`;
    const result = await resolveWebFontSource(input, { fetchImpl: async (url) => { calls.push(url); return response(css('/remote.woff2'), url); } });
    assert.deepEqual(calls, ['https://fonts.example/css?family=A&display=swap']); assert.equal(result[0].faces.length, 2);
    assert.equal(result[0].source.input, input);
    assert.doesNotMatch(JSON.stringify(result[0].faces), /alert|color:red|ignored/u);
    assert.deepEqual(result[0].faces.map(face => face.urls[0].url), ['https://fonts.example/local.woff2', 'https://fonts.example/remote.woff2']);
});

test('short import plus body input stays concise through validation and packs without losing remote subsets', async () => {
    const input = '@import url("https://fonts.example/578/main/result.css");\nbody { font-family: "春日字体"; font-weight: normal; }';
    const remote = Array.from({ length: 200 }, (_, index) => css(`./${index}.woff2`, `font-weight: 100 900; font-style: ${index % 2 ? 'italic' : 'normal'}; unicode-range: U+${(0x4e00 + index).toString(16)};`)).join('\n');
    const [font] = await resolveWebFontSource(input, { fetchImpl: async () => response(remote, 'https://fonts.example/578/main/result.css') });
    assert.equal(font.source.input, input); assert.equal(font.faces.length, 200);
    assert.equal(font.faces[0].urls[0].url, 'https://fonts.example/578/main/0.woff2');
    assert.equal(font.faces.at(-1).unicodeRange, 'U+4ec7'); assert.equal(font.faces.at(-1).style, 'italic');
    assert.ok(font.faces.every(face => face.weight === '100 900'));
    font.id = 'imported-subsets';
    assert.deepEqual(validateFontRecord(font), font);
    assert.deepEqual(importFontPack(exportFontPack([font])).records[0], font);
    assert.doesNotMatch(JSON.stringify(font.faces), /body|font-family/u);
});

test('overlong original CSS retains full validated faces without overfilling source metadata or guessing an origin', async () => {
    const declarations = css('https://fonts.example/a.woff2', 'unicode-range: U+4e00;') + css('https://fonts.example/b.woff2', 'font-weight: 700; unicode-range: U+4e01;');
    const input = '/*' + 'x'.repeat(8192) + '*/' + declarations;
    const [font] = await resolveWebFontSource(input);
    assert.deepEqual(font.source, { kind: 'web', input: '内嵌字体样式' });
    assert.deepEqual(font.faces, parseFontStylesheet(declarations).faces.map(item => item.face));
    assert.equal(validateFontRecord(font).faces.length, 2);
    for (const invalid of ['', ' ', null, {}, declarations + '\u0001', '@font-face {font-family:"unclosed']) {
        await assert.rejects(resolveWebFontSource(invalid));
    }
});

test('nested media/supports/layer font faces are supported without applying conditional page CSS', () => {
    const result = parseFontStylesheet(`@media screen { @supports (font-tech: variations) { @layer fonts { ${css('https://fonts.example/a.woff2')} } } }`);
    assert.equal(result.faces.length, 1);
});

test('all unsafe URL forms and credential URLs are rejected, including inside CSS/imports', async () => {
    for (const url of ['javascript:alert(1)', 'data:font/woff2;base64,aA==', 'file:///C:/a.ttf', 'https://a:b@fonts.example/a.woff2']) {
        assert.throws(() => normalizeFontUrl(url));
        assert.throws(() => parseFontStylesheet(css(url)));
    }
    await assert.rejects(resolveWebFontSource('@import "https://a:b@fonts.example/style.css";'));
    await assert.rejects(resolveWebFontSource('https://fonts.example/a.css', { fetchImpl: async () => response(css('/a.woff2'), 'file:///C:/a.css') }));
});

test('missing cross-origin permission and HTTP failures are honest failures', async () => {
    await assert.rejects(resolveWebFontSource('https://fonts.example/css', { fetchImpl: async () => { throw new TypeError('Failed to fetch'); } }), /跨域权限/u);
    await assert.rejects(resolveWebFontSource('https://fonts.example/css', { fetchImpl: async () => ({ ok: false, status: 403 }) }), /403/u);
    await assert.rejects(resolveWebFontSource('https://fonts.example/css', { fetchImpl: async () => response('<html>login</html>') }), /未找到/u);
});

test('abort signal is forwarded and cancellation is not disguised as a CORS error', async () => {
    const controller = new AbortController(); controller.abort();
    await assert.rejects(resolveWebFontSource('https://fonts.example/css', { signal: controller.signal, fetchImpl: async (_url, options) => {
        assert.equal(options.signal, controller.signal); throw new DOMException('Aborted', 'AbortError');
    } }), { name: 'AbortError' });
});

test('resolver timeout covers a stalled fetch and cancels the supplied fetch signal', async () => {
    let forwarded;
    await assert.rejects(resolveWebFontSource('https://fonts.example/css', { timeoutMs: 5, fetchImpl: async (_url, options) => {
        forwarded = options.signal; return new Promise(() => {});
    } }), /读取超时/u);
    assert.equal(forwarded.aborted, true);
});

test('caller cancellation aborts a stalled body and preserves AbortError', async () => {
    let cancelled = false;
    const controller = new AbortController();
    const stream = new ReadableStream({ cancel() { cancelled = true; } });
    const pending = resolveWebFontSource('https://fonts.example/css', { signal: controller.signal,
        fetchImpl: async () => ({ ok: true, body: stream, headers: { get: () => null } }) });
    await Promise.resolve(); await Promise.resolve(); controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(cancelled, true);
});

test('CSS fetch and parse are bounded by bytes, imports and nesting', async () => {
    assert.throws(() => parseFontStylesheet(' '.repeat(FONT_SOURCE_LIMITS.cssBytes + 1)), /过大/u);
    await assert.rejects(resolveWebFontSource('https://fonts.example/css', { fetchImpl: async () => response('', undefined, { 'content-length': FONT_SOURCE_LIMITS.cssBytes + 1 }) }), /过大/u);
    await assert.rejects(resolveWebFontSource('https://fonts.example/0.css', { fetchImpl: async (url) => {
        const index = Number(new URL(url).pathname.match(/\d+/u)[0]); return response(`@import './${index + 1}.css';`, url);
    } }), /层级过深/u);
    assert.throws(() => parseFontStylesheet('@media a{'.repeat(10) + css('/a.woff2') + '}'.repeat(10), { baseUrl: 'https://fonts.example' }), /嵌套过深/u);
});

test('streamed CSS bytes are bounded and oversized stream is cancelled', async () => {
    let cancelled = false;
    const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(FONT_SOURCE_LIMITS.cssBytes + 1)); }, cancel() { cancelled = true; } });
    await assert.rejects(resolveWebFontSource('https://fonts.example/css', { fetchImpl: async () => ({ ok: true, body: stream, headers: { get: () => null } }) }), /过大/u);
    assert.equal(cancelled, true);
});

test('descriptor injection and malformed ranges are rejected instead of being installed', () => {
    for (const extra of ['font-weight: 900 100', 'font-style: italic !important', 'font-stretch: expression(alert(1))', 'unicode-range: U+110000', 'unicode-range: U+FFFF-0000']) {
        assert.throws(() => parseFontStylesheet(css('https://fonts.example/a.woff2', extra)));
    }
    assert.throws(() => parseFontStylesheet('@font-face {font-family:"broken;src:url(a)'));
});

test('all four local font formats are accepted, bytes remain separate from record metadata', async () => {
    for (const format of ['truetype', 'opentype', 'woff', 'woff2']) {
        const bytes = makeFont(format); const created = await createLocalFontRecord(file(bytes), { name: '选择的名称' });
        assert.equal(created.record.source.format, format); assert.equal(created.record.name, '选择的名称');
        assert.deepEqual(created.bytes, bytes); assert.deepEqual(created.record.faces[0].urls, []);
        assert.doesNotMatch(JSON.stringify(created.record), /base64|data:|blob:/u);
    }
});

test('an injected FontFace decode probe rejects a header-valid file the browser sanitizer refuses, with one plain hint', async () => {
    const bytes = makeFont('truetype');
    // No FontFace injected: pure validation path stays decode-free and accepts.
    const plain = await createLocalFontRecord(file(bytes));
    assert.equal(plain.record.source.format, 'truetype');
    // Constructor throws (malformed per the browser) → the plain hint (the browser's own text says nothing about which table).
    class ThrowingFace { constructor() { throw new DOMException('A network error occurred.', 'NetworkError'); } }
    await assert.rejects(() => createLocalFontRecord(file(bytes), { FontFace: ThrowingFace }), /浏览器解码不了这个字体，自动修复后仍不行/u);
    // load() rejects (OTS decode failure) → same hint.
    class RejectingFace { load() { return Promise.reject(new Error('OTS parsing error: invalid sfntVersion')); } }
    await assert.rejects(() => createLocalFontRecord(file(bytes), { FontFace: RejectingFace }), /浏览器解码不了这个字体，自动修复后仍不行/u);
    // A FontFace that decodes cleanly is accepted unchanged.
    let loaded = false;
    class GoodFace { load() { loaded = true; return Promise.resolve(this); } }
    const ok = await createLocalFontRecord(file(bytes), { FontFace: GoodFace });
    assert.equal(loaded, true); assert.equal(ok.record.source.format, 'truetype'); assert.deepEqual(ok.bytes, bytes);
});

test('local SFNT OS/2 and fvar metadata supplies actual weight/style instead of filename guesses', async () => {
    const bytes = new Uint8Array(160), view = new DataView(bytes.buffer);
    view.setUint32(0, 0x00010000); view.setUint16(4, 2);
    bytes.set(new TextEncoder().encode('OS/2'), 12); view.setUint32(20, 44); view.setUint32(24, 64);
    bytes.set(new TextEncoder().encode('fvar'), 28); view.setUint32(36, 108); view.setUint32(40, 36);
    view.setUint16(48, 600); view.setUint16(106, 1);
    view.setUint16(112, 16); view.setUint16(116, 1); view.setUint16(118, 20);
    bytes.set(new TextEncoder().encode('wght'), 124); view.setInt32(128, 100 * 65536); view.setInt32(136, 900 * 65536);
    const created = await createLocalFontRecord(file(bytes, 'misleading-normal.ttf'));
    assert.equal(created.record.source.variantKnown, true);
    assert.equal(created.record.faces[0].weight, '100 900'); assert.equal(created.record.faces[0].style, 'italic');
    view.setUint16(118, 1000); // Invalid optional fvar cannot escape its table; retain trustworthy OS/2.
    const staticOnly = await createLocalFontRecord(file(bytes));
    assert.equal(staticOnly.record.faces[0].weight, '600');
});

test('compressed local files do not invent a variable family from their filename', async () => {
    const created = await createLocalFontRecord(file(makeFont('woff2'), 'bold-italic-variable.woff2'));
    assert.equal(created.record.source.variantKnown, false);
    assert.equal(created.record.faces[0].weight, '400'); assert.equal(created.record.faces[0].style, 'normal');
});

test('local upload does not impose a product file-size cap and still rejects disguised files/truncated tables', async () => {
    let read = false;
    const created = await createLocalFontRecord({ size: Number.MAX_SAFE_INTEGER, name: 'large.ttf', arrayBuffer: () => { read = true; return makeFont('truetype').buffer; } });
    assert.equal(read, true); assert.equal(created.record.source.format, 'truetype');
    assert.throws(() => validateLocalFontBytes(new TextEncoder().encode('<svg><script>alert(1)</script></svg>')), /仅支持/u);
    assert.throws(() => validateLocalFontBytes(makeFont('truetype').subarray(0, 12)), /表不完整/u);
    const escaped = makeFont(); new DataView(escaped.buffer).setUint32(20, 999); assert.throws(() => validateLocalFontBytes(escaped), /超出边界/u);
    const wrongLength = makeFont('woff'); new DataView(wrongLength.buffer).setUint32(8, 500); assert.throws(() => validateLocalFontBytes(wrongLength), /文件头/u);
});

test('record validation allows expected fields only and preserves classifications', () => {
    const value = { ...webRecord(), arbitraryPageStyle: 'body{display:none}', tags: ['中文', '中文', '正文'] };
    assert.deepEqual(validateFontRecord(value), webRecord());
    assert.throws(() => validateFontRecord(JSON.parse('{"name":"x","__proto__":{"polluted":true}}')), /不安全/u);
    assert.equal({}.polluted, undefined);
    const invalid = webRecord(); invalid.faces[0].urls[0].url = 'blob:local'; assert.throws(() => validateFontRecord(invalid));
});

test('built-in font sources use a bounded code-owned key and carry no user URL', () => {
    const font = { name: '内置示例', source: { kind: 'builtin', key: 'system-sans', format: 'woff2' }, faces: [{ urls: [], weight: '400', style: 'normal' }] };
    assert.deepEqual(validateFontRecord(font), font);
    assert.throws(() => validateFontRecord({ ...font, source: { ...font.source, key: 'https://evil.invalid/font.woff2' } }), /字体标识/u);
    assert.throws(() => validateFontRecord({ ...font, source: { ...font.source, format: 'bad' } }), /格式/u);
});

test('portable font pack round trips local bytes, web references, folders/tags and preview text', async () => {
    const local = await createLocalFontRecord(file(makeFont())); local.record.id = 'local-1'; local.record.folder = '本地';
    const original = [webRecord(), local.record];
    const encoded = exportFontPack(original, { localFiles: { 'local-1': local.bytes }, previewText: '山有木兮木有枝 ABC 0123', folders: ['阅读', '本地'] });
    const pack = importFontPack(encoded);
    assert.deepEqual(pack.records, original); assert.deepEqual(pack.localFiles['local-1'], local.bytes);
    assert.equal(pack.previewText, '山有木兮木有枝 ABC 0123'); assert.deepEqual(pack.folders, ['阅读', '本地']);
    assert.equal(Object.getPrototypeOf(pack.localFiles), null);
    assert.deepEqual(JSON.parse(encoded).fonts[1].faces[0].urls, []);
});

test('Web-only packs need no local storage or embedded files', () => {
    const encoded = exportFontPack([webRecord()]); const decoded = importFontPack(encoded);
    assert.deepEqual(decoded.records, [webRecord()]); assert.deepEqual(Object.keys(decoded.localFiles), []);
});

test('a single v1 JSON pack carries multiple Web families and distinct local originals with legacy metadata intact', async () => {
    const first = await createLocalFontRecord(file(makeFont('truetype'), '本地常规.ttf'), { name: '本地常规' });
    const second = await createLocalFontRecord(file(makeFont('opentype'), '本地艺术.otf'), { name: '本地艺术' });
    Object.assign(first.record, { id: 'local-first', folder: '旧版目录', tags: ['中文', '正文'] });
    Object.assign(second.record, { id: 'local-second', folder: '', tags: ['艺术'] });
    const otherWeb = { ...webRecord(), id: 'web-2', name: '另一款网络字体', source: { kind: 'web', input: 'https://fonts.example/second.css', url: 'https://fonts.example/second.css' },
        faces: [{ urls: [{ url: 'https://fonts.example/second.woff2', format: 'woff2' }], weight: '100 900', style: 'normal', unicodeRange: 'U+4E00-9FFF' }], tags: ['可变字重'] };
    const records = [webRecord(), first.record, otherWeb, second.record], localFiles = new Map([[first.record.id, first.bytes], [second.record.id, second.bytes]]);
    const encoded = exportFontPack(records, { localFiles, folders: ['阅读', '旧版目录', '旧版空目录'], previewText: '一包多款，不含应用偏好' });
    const wire = JSON.parse(encoded), decoded = importFontPack(encoded);
    assert.equal(wire.type, 'qianmu-font-library'); assert.equal(wire.version, 1);
    assert.equal(wire.fonts.length, 4); assert.deepEqual(Object.keys(wire.localFiles), [first.record.id, second.record.id]);
    assert.deepEqual(decoded.records, records); assert.deepEqual(decoded.localFiles[first.record.id], first.bytes); assert.deepEqual(decoded.localFiles[second.record.id], second.bytes);
    assert.notDeepEqual(decoded.localFiles[first.record.id], decoded.localFiles[second.record.id]);
    assert.deepEqual(decoded.folders, ['阅读', '旧版目录', '旧版空目录']); assert.equal(decoded.previewText, '一包多款，不含应用偏好');
    assert.throws(() => exportFontPack(records, { localFiles: { [first.record.id]: first.bytes } }), /文件数据/u);
    const incomplete = structuredClone(wire); delete incomplete.localFiles[second.record.id];
    assert.throws(() => importFontPack(JSON.stringify(incomplete)), /不一致/u);
    const wrongSecond = structuredClone(wire); wrongSecond.localFiles[second.record.id] = wrongSecond.localFiles[first.record.id];
    assert.throws(() => importFontPack(JSON.stringify(wrongSecond)), /不匹配/u);
});

test('pack rejects missing/unreferenced files, duplicate ids, invalid bytes and prototype fields', async () => {
    const local = await createLocalFontRecord(file(makeFont())); local.record.id = 'local-1';
    assert.throws(() => exportFontPack([local.record]), /文件数据/u);
    assert.throws(() => exportFontPack([webRecord(), webRecord()]), /重复/u);
    const base = JSON.parse(exportFontPack([local.record], { localFiles: { 'local-1': local.bytes } }));
    const missing = structuredClone(base); missing.localFiles = {}; assert.throws(() => importFontPack(JSON.stringify(missing)), /不一致/u);
    const unknown = structuredClone(base); unknown.localFiles.other = unknown.localFiles['local-1']; assert.throws(() => importFontPack(JSON.stringify(unknown)), /不一致/u);
    const invalid = structuredClone(base); invalid.localFiles['local-1'] = 'aA==not-base64'; assert.throws(() => importFontPack(JSON.stringify(invalid)), /编码/u);
    assert.throws(() => importFontPack('{"type":"qianmu-font-library","version":1,"fonts":[],"localFiles":{},"__proto__":{}}'), /不安全/u);
    const mismatch = structuredClone(base); mismatch.fonts[0].source.format = 'opentype'; assert.throws(() => importFontPack(JSON.stringify(mismatch)), /不匹配/u);
});

test('font count, preview text, malformed metadata and ranges are bounded on pack import', () => {
    assert.throws(() => exportFontPack([webRecord()], { previewText: '字'.repeat(FONT_SOURCE_LIMITS.previewLength + 1) }), /预览文案/u);
    assert.throws(() => exportFontPack(Array.from({ length: FONT_SOURCE_LIMITS.records + 1 }, (_, i) => ({ ...webRecord(), id: `f-${i}` }))), /字体数量/u);
    assert.throws(() => importFontPack('not json'), /格式/u);
    const metadata = JSON.parse(exportFontPack([webRecord()])); metadata.fonts[0].faces[0].weight = '400; color:red'; assert.throws(() => importFontPack(JSON.stringify(metadata)), /粗细/u);
});

test('multi-megabyte local exports round trip without regex or argument-stack overflow', async () => {
    const bytes = new Uint8Array(2 * 1024 * 1024); bytes.set(makeFont());
    new DataView(bytes.buffer).setUint32(24, bytes.length - 28);
    const local = await createLocalFontRecord(file(bytes)); local.record.id = 'large';
    const pack = importFontPack(exportFontPack([local.record], { localFiles: { large: bytes } }));
    assert.deepEqual(pack.localFiles.large, bytes);
});

test('multiple Chinese subset families do not exhaust the per-source face allowance on export', () => {
    const fonts = Array.from({ length: 3 }, (_, index) => ({ ...webRecord(), id: `font-${index}`,
        faces: Array.from({ length: 200 }, (_, sub) => ({ urls: [{ url: `https://fonts.example/${index}/${sub}.woff2` }], weight: '400', style: 'normal', unicodeRange: 'U+4E00-9FFF' })) }));
    assert.equal(importFontPack(exportFontPack(fonts)).records.length, 3);
});

test('font packs keep the 8192-face aggregate limit, preserve every allowed face and reject excess without truncating', () => {
    const fonts = Array.from({ length: 4 }, (_, index) => ({ ...webRecord(), id: `large-family-${index}`,
        faces: Array.from({ length: 2048 }, (_, sub) => ({ urls: [{ url: `https://fonts.example/${index}/${sub}.woff2` }], weight: '200 900', style: 'normal', unicodeRange: `U+${(0x4e00 + sub).toString(16)}` })) }));
    assert.equal(FONT_SOURCE_LIMITS.totalFaces, 8192);
    const original = structuredClone(fonts), packed = exportFontPack(fonts), decoded = importFontPack(packed);
    assert.deepEqual(decoded.records, original); assert.deepEqual(fonts, original);
    const excessive = [...fonts, { ...webRecord(), id: 'one-extra-face' }], excessiveBefore = structuredClone(excessive);
    assert.throws(() => exportFontPack(excessive), /分片总量过多.*请分批导出/u);
    assert.throws(() => importFontPack(JSON.stringify({ type: 'qianmu-font-library', version: 1, fonts: excessive, localFiles: {} })), /分片总量过多/u);
    assert.deepEqual(excessive, excessiveBefore);
});

// 华康古籍木兰 等字体的 vhea 版本写成 0x00010001（应为 1.1 = 0x00011000），Chrome OTS 因此整份拒收
// （"vhea: Unsupported table version: 0x10001"）。1.0/1.1 布局相同，改版本号 + 重算校验和即可无损修复。
function vheaFont(version) {
    const bytes = new Uint8Array(12 + 16 + 36), view = new DataView(bytes.buffer);
    view.setUint32(0, 0x00010000); view.setUint16(4, 1);
    bytes.set(new TextEncoder().encode('vhea'), 12); view.setUint32(20, 28); view.setUint32(24, 36);
    view.setUint32(28, version); view.setInt16(32, 500); view.setUint16(62, 7);
    return bytes;
}
const tableSum = (bytes, offset, length) => { let sum = 0; for (let at = offset; at < offset + length; at += 4) { let w = 0; for (let k = 0; k < 4; k++) w = w * 256 + (at + k < offset + length ? bytes[at + k] : 0); sum = (sum + w) >>> 0; } return sum; };

test('a vhea mis-versioned 0x00010001 is rewritten to 1.1 with a matching checksum; other bytes untouched', () => {
    const bytes = vheaFont(0x00010001), before = bytes.slice();
    const { bytes: out, repaired } = repairLocalFontBytes(bytes);
    const view = new DataView(out.buffer);
    assert.deepEqual(repaired, ['vhea']);
    assert.equal(view.getUint32(28), 0x00011000);
    assert.equal(view.getUint32(16), tableSum(out, 28, 36));
    for (let i = 0; i < out.length; i++) if (i < 16 || i >= 20) if (i < 28 || i >= 32) assert.equal(out[i], before[i], `byte ${i}`);
});

test('valid vhea versions, non-SFNT and truncated input are left exactly as they were', () => {
    for (const version of [0x00010000, 0x00011000]) {
        const bytes = vheaFont(version), before = bytes.slice();
        assert.deepEqual(repairLocalFontBytes(bytes).repaired, []); assert.deepEqual(bytes, before);
    }
    const woff2 = makeFont('woff2'), w2 = woff2.slice();
    assert.deepEqual(repairLocalFontBytes(woff2).repaired, []); assert.deepEqual(woff2, w2);
    const cut = vheaFont(0x00010001).slice(0, 40);
    assert.deepEqual(repairLocalFontBytes(cut).repaired, []);
});

test('createLocalFontRecord repairs vhea before the decode probe so the browser sees the fixed bytes', async () => {
    let probed;
    class SeeingFace { constructor(_family, source) { probed = new DataView(source).getUint32(28); } load() { return Promise.resolve(this); } }
    const created = await createLocalFontRecord(file(vheaFont(0x00010001), '华康古籍木兰.ttf'), { FontFace: SeeingFace });
    assert.equal(probed, 0x00011000);
    assert.equal(new DataView(created.bytes.buffer, created.bytes.byteOffset).getUint32(28), 0x00011000);
});

test('an already-stored mis-versioned font Blob is repaired at read time; healthy Blobs are returned as the same object', async () => {
    const bad = new Blob([vheaFont(0x00010001)]);
    const fixed = await repairLocalFontBlob(bad);
    assert.notEqual(fixed, bad);
    assert.equal(new DataView(await fixed.arrayBuffer()).getUint32(28), 0x00011000);
    const good = new Blob([vheaFont(0x00010000)]);
    assert.equal(await repairLocalFontBlob(good), good);
    assert.equal(await repairLocalFontBlob(null), null);
    const odd = { size: 5, slice() { throw new Error('boom'); } };
    assert.equal(await repairLocalFontBlob(odd), odd);
});

// 2026-12-19 在真实 Chrome 里把一款正常字体逐项改坏：下面这些字段写错会让浏览器整款拒收，导入时就地改正。
function sfnt(tables) {
    const tags = Object.keys(tables).sort(), header = 12 + tags.length * 16;
    const size = tags.reduce((n, tag) => n + Math.ceil(tables[tag].length / 4) * 4, header);
    const bytes = new Uint8Array(size), view = new DataView(bytes.buffer);
    view.setUint32(0, 0x00010000); view.setUint16(4, tags.length);
    let at = header;
    tags.forEach((tag, index) => {
        const entry = 12 + index * 16; bytes.set(new TextEncoder().encode(tag), entry);
        bytes.set(tables[tag], at); view.setUint32(entry + 8, at); view.setUint32(entry + 12, tables[tag].length);
        at += Math.ceil(tables[tag].length / 4) * 4;
    });
    return bytes;
}
const table = (length, fill) => { const bytes = new Uint8Array(length); fill?.(new DataView(bytes.buffer)); return bytes; };
const tableAt = (bytes, tag) => { const view = new DataView(bytes.buffer, bytes.byteOffset); for (let i = 0; i < view.getUint16(4); i++) { const e = 12 + i * 16; if (String.fromCharCode(...bytes.subarray(e, e + 4)) === tag) return { entry: e, offset: view.getUint32(e + 8), length: view.getUint32(e + 12) }; } return null; };
const goodTables = () => ({
    head: table(54, v => { v.setUint32(0, 0x00010000); v.setUint32(12, 0x5f0f3cf5); v.setInt16(50, 0); }),
    hhea: table(36, v => v.setUint32(0, 0x00010000)), maxp: table(6, v => { v.setUint32(0, 0x00005000); v.setUint16(4, 3); }),
    loca: table(8), name: table(6), post: table(32, v => v.setUint32(0, 0x00030000)), 'OS/2': table(96, v => v.setUint16(0, 4)),
});

test('broken version and flag fields that make Chrome refuse the whole font are corrected in place with fresh checksums', () => {
    const tables = goodTables();
    new DataView(tables.head.buffer).setUint32(12, 0x12345678); new DataView(tables.head.buffer).setInt16(50, 5);
    new DataView(tables.hhea.buffer).setUint32(0, 0x00050000); new DataView(tables.name.buffer).setUint16(0, 7);
    new DataView(tables.post.buffer).setUint32(0, 0x00040000); new DataView(tables['OS/2'].buffer).setUint16(0, 9);
    const { bytes, repaired } = repairLocalFontBytes(sfnt(tables)), view = new DataView(bytes.buffer);
    assert.deepEqual([...repaired].sort(), ['OS/2', 'head', 'hhea', 'name', 'post']);
    const head = tableAt(bytes, 'head');
    assert.equal(view.getUint32(head.offset + 12), 0x5f0f3cf5);
    assert.equal(view.getInt16(head.offset + 50), 0, 'loca of (3 + 1) × 2 bytes means the short format');
    assert.equal(view.getUint32(tableAt(bytes, 'hhea').offset), 0x00010000);
    assert.equal(view.getUint16(tableAt(bytes, 'name').offset), 0);
    assert.equal(view.getUint32(tableAt(bytes, 'post').offset), 0x00030000);
    assert.equal(view.getUint16(tableAt(bytes, 'OS/2').offset), 4, 'the highest version a 96-byte OS/2 can hold');
    for (const tag of ['head', 'hhea', 'name', 'post', 'OS/2']) { const t = tableAt(bytes, tag); assert.equal(view.getUint32(t.entry + 4), tableSum(bytes, t.offset, t.length), tag); }
});

test('a healthy font keeps every byte', () => {
    const bytes = sfnt(goodTables()), before = bytes.slice();
    assert.deepEqual(repairLocalFontBytes(bytes).repaired, []); assert.deepEqual(bytes, before);
});

test('when the browser still refuses, the font is repacked without vertical metrics, old kerning and device tables, and that copy is kept', async () => {
    const tables = { ...goodTables(), vhea: table(36), vmtx: table(12), kern: table(8), DSIG: table(8), glyf: table(10, v => v.setUint32(0, 0xabcdef01)) };
    new DataView(tables.post.buffer).setUint32(0, 0x00020000);
    const original = sfnt({ ...tables, post: Uint8Array.from([...tables.post, ...new Uint8Array(20)]) });
    const rebuilt = rebuildLocalFontBytes(original);
    const tags = Array.from({ length: new DataView(rebuilt.buffer).getUint16(4) }, (_, i) => String.fromCharCode(...rebuilt.subarray(12 + i * 16, 16 + i * 16)));
    assert.deepEqual(tags, ['OS/2', 'glyf', 'head', 'hhea', 'loca', 'maxp', 'name', 'post']);
    const post = tableAt(rebuilt, 'post'), glyf = tableAt(rebuilt, 'glyf'), view = new DataView(rebuilt.buffer);
    assert.equal(post.length, 32); assert.equal(view.getUint32(post.offset), 0x00030000);
    assert.equal(view.getUint32(glyf.offset), 0xabcdef01, 'glyph data is copied unchanged');
    for (const tag of tags) { const t = tableAt(rebuilt, tag); assert.equal(t.offset % 4, 0); assert.equal(view.getUint32(t.entry + 4), tableSum(rebuilt, t.offset, t.length)); }
    assert.equal(rebuildLocalFontBytes(sfnt(goodTables())), null, 'nothing to drop: no rebuild');
    assert.equal(rebuildLocalFontBytes(makeFont('woff2')), null);

    const seen = [];
    class PickyFace { constructor(_f, source) { this.vertical = tableAt(new Uint8Array(source), 'vhea'); seen.push(Boolean(this.vertical)); } load() { return this.vertical ? Promise.reject(new Error('Invalid font data')) : Promise.resolve(this); } }
    const created = await createLocalFontRecord(file(original, '竖排坏了.ttf'), { FontFace: PickyFace });
    assert.deepEqual(seen, [true, false], 'the original is tried first, the repacked copy second');
    assert.equal(tableAt(created.bytes, 'vhea'), null);
    class NeverFace { load() { return Promise.reject(new Error('Invalid font data')); } }
    await assert.rejects(() => createLocalFontRecord(file(original), { FontFace: NeverFace }), /自动修复后仍不行/u);
});

test('TrueType collections are accepted as one font', async () => {
    const bytes = new Uint8Array(12 + 4 + 12), view = new DataView(bytes.buffer);
    bytes.set(new TextEncoder().encode('ttcf')); view.setUint32(4, 0x00010000); view.setUint32(8, 1); view.setUint32(12, 16); view.setUint32(16, 0x00010000);
    const created = await createLocalFontRecord(file(bytes, '雅黑.ttc'));
    assert.equal(created.record.source.format, 'collection'); assert.equal(created.record.name, '雅黑');
    assert.equal(validateFontRecord(created.record).source.format, 'collection');
    const broken = bytes.slice(); new DataView(broken.buffer).setUint32(12, 9999);
    assert.throws(() => validateLocalFontBytes(broken), /超出边界/);
});
