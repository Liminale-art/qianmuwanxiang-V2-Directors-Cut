// 书摘成图 12-03 一批：打码规则（角色名、用户名、自定义词）、绑定下拉只列有值的字段、线条波浪线。
import test from 'node:test';
import assert from 'node:assert/strict';
import {excerptFields} from '../features/excerpt/qianmu-excerpt-template.js';
import {createBlankDoc, createDocFromScheme, normalizeDoc, normalizeElement, normalizeScheme, schemeFromDoc} from '../features/excerpt/qianmu-excerpt-doc.js';
import {normalizeOrigin, bindFieldOptions} from '../features/excerpt/qianmu-excerpt-bind.js';
import {normalizeRedact, redactTerms, redactRule, redactRanges, REDACT_CSS} from '../features/excerpt/qianmu-excerpt-redact.js';
import {remapSchemeImages} from '../features/excerpt/qianmu-excerpt-library.js';
import {imageIdsOf} from '../features/excerpt/qianmu-excerpt-store.js';
import {wavePath, WAVE_DENSITY, DASH_STYLES} from '../features/excerpt/qianmu-excerpt-paint.js';
import {contentSignature} from '../features/excerpt/qianmu-excerpt-raster.js';
import {BASE_CSS} from '../features/excerpt/qianmu-excerpt-render.js';

const fields = excerptFields({charName: '沈砚', userName: 'Al', floor: 42, sentAt: '2023-5-20 @21h 05m 10s 1ms'});
const docWith = (redact, extra = []) => {
    const doc = createBlankDoc({body: '沈砚看着Al。Also 沈砚。', fields});
    doc.pages[0].elements.push(...extra);
    if (redact) doc.redact = normalizeRedact(redact);
    return doc;
};

test('打码规则：校验、默认两样都遮、词去重限长限数、坏的样式退回模糊', () => {
    assert.equal(normalizeRedact(null), null);
    assert.equal(normalizeRedact('x'), null);
    assert.deepEqual(normalizeRedact({}), {char: true, user: true, words: [], look: 'blur'});
    const rule = normalizeRedact({char: false, user: true, words: [' 城南 ', '城南', '', 7, 'x'.repeat(60), ...Array.from({length: 30}, (_, i) => `w${i}`)],
        look: 'nope', variant: 'grid', image: {id: 'img_ok'}});
    assert.equal(rule.char, false);
    assert.equal(rule.look, 'blur');
    assert.equal(rule.variant, undefined, '模糊没有几种，别的样式的种类不记');
    assert.equal(normalizeRedact({look: 'tape', variant: 't06'}).variant, 't06');
    assert.equal(normalizeRedact({look: 'tape', variant: 's03'}).variant, undefined, '贴纸不是胶带的一种');
    assert.equal(normalizeRedact({look: 'sticker', variant: 's03'}).variant, 's03');
    assert.equal(normalizeRedact({look: 'ink', variant: 't06'}).variant, undefined);
    assert.deepEqual(rule.image, {id: 'img_ok'});
    assert.equal(rule.words[0], '城南');
    assert.equal(rule.words[1].length, 40);
    assert.equal(rule.words.length, 20);
    assert.equal(normalizeRedact({image: {id: '../x'}}).image, undefined);
});

test('要遮的词：本稿与插入摘录的角色名、用户名按开关收，长的先认；英文整词、大小写不论', () => {
    const inserted = normalizeOrigin({id: 'item-2', kind: 'collection', char: '林舟', user: '阿遥'});
    const text = normalizeElement({kind: 'text', text: 'x', x: 0, y: 0, w: 100, h: 40, origins: [inserted]});
    const doc = docWith({char: true, user: false, words: ['沈砚看']}, [text]);
    assert.deepEqual(redactTerms(doc).map(item => item.term), ['沈砚看', '沈砚', '林舟']);
    doc.redact = normalizeRedact({char: false, user: true});
    assert.deepEqual(redactTerms(doc).map(item => [item.term, item.label]), [['Al', 'User'], ['阿遥', 'User']]);
    const rule = redactRule(doc);
    assert.deepEqual(redactRanges('Al 与 al，Also、pal、AL。', rule).map(range => [range.s, range.e]), [[0, 2], [5, 7], [17, 19]]);
    doc.redact = normalizeRedact({user: false, char: true, words: ['城南']});
    assert.deepEqual(redactRanges('城南的沈砚', redactRule(doc)).map(range => range.label), ['***', 'Char']);
    doc.redact = normalizeRedact({char: false, user: false});
    assert.equal(redactRule(doc), null, '什么都不遮时没有规则');
});

test('打码规则跟着稿、方案、模板走；打码用的图算进本机成图图片，导入时没带上图就退回模糊', () => {
    const doc = docWith({char: true, user: true, look: 'image', image: {id: 'img_cover'}});
    const back = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    assert.deepEqual(back.redact, doc.redact);
    const scheme = normalizeScheme(schemeFromDoc(doc));
    assert.deepEqual(scheme.redact, doc.redact);
    assert.deepEqual(createDocFromScheme(scheme, {body: '另一段', fields}).redact, doc.redact);
    assert.ok(imageIdsOf(doc).includes('img_cover'));
    assert.deepEqual(remapSchemeImages(scheme, new Map([['img_cover', 'img_new']])).redact.image, {id: 'img_new'});
    const lost = remapSchemeImages(scheme, new Map()).redact;
    assert.equal(lost.image, undefined);
    assert.equal(lost.look, 'blur');
    assert.equal(normalizeDoc({...JSON.parse(JSON.stringify(doc)), redact: 'bad'}).redact, undefined);
});

test('打码改了，带字图层的效果图要重画', () => {
    const doc = docWith({char: true, user: false});
    const text = normalizeElement({kind: 'text', text: '沈砚', x: 0, y: 0, w: 100, h: 40});
    const before = contentSignature(text, doc, null);
    doc.redact = normalizeRedact({char: true, user: false, look: 'tape'});
    assert.notEqual(contentSignature(text, doc, null), before);
    const line = normalizeElement({kind: 'line', x: 0, y: 0, w: 100, h: 0});
    const lineBefore = contentSignature(line, doc, null);
    doc.redact = normalizeRedact({char: false, user: true});
    assert.equal(contentSignature(line, doc, null), lineBefore, '线条不受打码影响');
    assert.ok(BASE_CSS.includes(REDACT_CSS.trim().split('\n')[0]), '打码样式在编辑页、测量与导出共用的样式里');
});

test('绑定下拉只列取得到值的字段：正文收藏没有书名章节，楼层对不上不列；现在绑着的总列着', () => {
    const keys = (doc, bind) => bindFieldOptions(doc, bind).map(([key]) => key);
    const collection = createBlankDoc({body: '正文', fields});
    assert.deepEqual(keys(collection, null), ['char', 'user', 'floor', 'date']);
    const noFloor = createBlankDoc({body: '正文', fields: excerptFields({charName: '沈砚', userName: '阿遥'})});
    assert.deepEqual(keys(noFloor, null), ['char', 'user']);
    assert.deepEqual(keys(noFloor, {field: 'book'}), ['char', 'user', 'book'], '旧模板绑着书名照样列出');
    const reader = normalizeOrigin({id: 'note_1', kind: 'reader', char: '书友', user: '阿遥', book: '某书', chapter: '第三章'});
    const element = normalizeElement({kind: 'text', text: 'x', x: 0, y: 0, w: 100, h: 40, origins: [reader]});
    noFloor.pages[0].elements.push(element);
    assert.deepEqual(keys(noFloor, null), ['char', 'user', 'book', 'chapter'], '没绑时插入的伴读摘录有书名章节也列');
    assert.deepEqual(keys(noFloor, {field: 'char'}), ['char', 'user'], '绑着原摘录时只看原摘录');
    assert.deepEqual(keys(noFloor, {field: 'char', from: 'note_1'}), ['char', 'user', 'book', 'chapter']);
});

test('波浪线：密度定波长、两端落在线上、校验进样式', () => {
    assert.ok(DASH_STYLES.includes('wave'));
    const path = wavePath(0, 0, 100, 0, 2, 5);
    assert.equal((path.match(/Q/g) || []).length, 10, '每 100px 五个波＝十个半波');
    assert.ok(path.startsWith('M0 0'));
    assert.ok(path.endsWith(' 100 0'));
    assert.ok(path.includes(' -8.8'), '波高跟粗细走（2＋1.2×粗细，控制点两倍）');
    const steep = wavePath(0, 0, 0, 100, 1, 1);
    assert.ok(steep.endsWith(' 0 100'), '竖线也成波');
    assert.equal(wavePath(5, 5, 5, 5), 'M5 5');
    assert.equal(normalizeElement({kind: 'line', x: 0, y: 0, w: 100, h: 0, props: {dashStyle: 'wave', wave: 99}}).props.wave, WAVE_DENSITY.max);
    assert.equal(normalizeElement({kind: 'line', x: 0, y: 0, w: 100, h: 0, props: {dashStyle: 'wave'}}).props.dashStyle, 'wave');
});

test('胶带与贴纸：每样素材都在、宽对得上、进了发行清单与样式；遮罩的图挂在框上', async () => {
    const {REDACT_ART, redactArtUrl, redactVars, REDACT_LOOKS: looks} = await import('../features/redact/qianmu-redact-core.js');
    const {readFileSync} = await import('node:fs');
    const {fileURLToPath} = await import('node:url');
    const release = JSON.parse(readFileSync(new URL('../release-files.json', import.meta.url), 'utf8'));
    assert.equal(REDACT_ART.length, 20);
    assert.ok(release.directories.includes('assets'), '素材随 assets 整个目录发行');
    assert.ok(release.files.includes('features/redact/qianmu-redact-core.js'));
    for (const art of REDACT_ART) {
        const bytes = readFileSync(fileURLToPath(redactArtUrl(art.key)));
        assert.equal(bytes.toString('latin1', 8, 12), 'WEBP', art.key);
        // VP8X 头里的画布宽（24 位，减一）
        if (bytes.toString('latin1', 12, 16) === 'VP8X') assert.equal(bytes.readUIntLE(24, 3) + 1, art.w, `${art.key} 宽`);
        assert.ok(REDACT_CSS.includes(`.qm-rd.is-${art.key}{`), `${art.key} 有样式`);
        if (art.mode === 'slice') assert.ok(art.cap[0] + art.cap[1] < art.w);
    }
    const kinds = Object.fromEntries(looks.map(([key, , variants]) => [key, variants.length]));
    assert.equal(kinds.tape, 14); assert.equal(kinds.sticker, 6);
    assert.deepEqual(redactVars({look: 'tape'}, {art: 'data:a', artV: 'data:b'}), [['--qm-rd-art', 'url("data:a")'], ['--qm-rd-art-v', 'url("data:b")']]);
    assert.deepEqual(redactVars({look: 'image'}, {img: 'data:"x'}), [['--qm-rd-img', 'url("data:x")']]);
    assert.deepEqual(redactVars({look: 'blur'}, {art: 'data:a'}), []);
});
