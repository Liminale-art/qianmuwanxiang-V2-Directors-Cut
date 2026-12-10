// 书摘成图 12-03 一批：打码规则（角色名、用户名、自定义词）、绑定下拉只列有值的字段、线条波浪线。
import test from 'node:test';
import assert from 'node:assert/strict';
import {excerptFields} from '../features/excerpt/qianmu-excerpt-template.js';
import {createBlankDoc, createDocFromScheme, normalizeDoc, normalizeElement, normalizeScheme, schemeFromDoc} from '../features/excerpt/qianmu-excerpt-doc.js';
import {normalizeOrigin, bindFieldOptions} from '../features/excerpt/qianmu-excerpt-bind.js';
import {normalizeRedact, redactTerms, redactRule, redactRanges, redactImageIds, styleOf, withStyle, REDACT_CSS} from '../features/excerpt/qianmu-excerpt-redact.js';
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
    assert.equal(normalizeRedact({look: 'stroke', variant: 't06'}).variant, undefined);
    assert.equal(normalizeRedact({look: 'stroke', variant: 'b39'}).variant, 'b39');
    assert.equal(normalizeRedact({look: 'ink', variant: 'blot'}).look, 'blur', '墨迹已去掉');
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

test('书摘成图的角色名、用户名、各个词各按自己的效果遮；各项的图算进本机成图图片，导入没带上的那一项退回模糊', () => {
    const doc = docWith({char: true, user: true, words: ['城南', '旧事'], look: 'tape', variant: 't06',
        styles: {char: {look: 'stamp', variant: 'blue'}, words: {城南: {look: 'image', image: {id: 'img_word'}}}}});
    assert.deepEqual(redactTerms(doc).map(item => [item.term, item.style.look]), [['沈砚', 'stamp'], ['Al', 'tape'], ['城南', 'image'], ['旧事', 'tape']]);
    assert.deepEqual(redactRanges('城南的沈砚说旧事', redactRule(doc)).map(range => [range.label, range.style.look, range.style.variant]),
        [['***', 'image', undefined], ['Char', 'stamp', 'blue'], ['***', 'tape', 't06']]);
    assert.deepEqual(redactImageIds(doc.redact), ['img_word']);
    assert.ok(imageIdsOf(doc).includes('img_word'), '单设给词的图也留着');
    const scheme = normalizeScheme(schemeFromDoc(doc));
    assert.deepEqual(normalizeDoc(JSON.parse(JSON.stringify(doc))).redact, doc.redact);
    assert.deepEqual(scheme.redact.styles, doc.redact.styles, '各项的效果跟方案走');
    assert.deepEqual(remapSchemeImages(scheme, new Map([['img_word', 'img_new']])).redact.styles.words.城南, {look: 'image', image: {id: 'img_new'}});
    assert.deepEqual(remapSchemeImages(scheme, new Map()).redact.styles.words.城南, {look: 'blur'});
    const lighter = normalizeRedact(withStyle(doc.redact, 'user', '', {look: 'text'}));
    assert.deepEqual(styleOf(lighter, 'user'), {look: 'text'});
    assert.deepEqual(styleOf(lighter, 'word', '旧事'), {look: 'tape', variant: 't06'}, '别的项不动');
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
    assert.equal(REDACT_ART.length, 42);
    assert.ok(release.directories.includes('assets'), '素材随 assets 整个目录发行');
    assert.ok(release.files.includes('features/redact/qianmu-redact-core.js'));
    for (const art of REDACT_ART) {
        const bytes = readFileSync(fileURLToPath(redactArtUrl(art.key)));
        assert.equal(bytes.toString('latin1', 8, 12), 'WEBP', art.key);
        // VP8X 头里的画布宽（24 位，减一）
        if (bytes.toString('latin1', 12, 16) === 'VP8X') assert.equal(bytes.readUIntLE(24, 3) + 1, art.w, `${art.key} 宽`);
        assert.ok(REDACT_CSS.includes(`.qm-rd.is-${art.key}::before{`), `${art.key} 有样式`);
    }
    const kinds = Object.fromEntries(looks.map(([key, , variants]) => [key, variants.length]));
    assert.equal(kinds.tape, 14); assert.equal(kinds.sticker, 18); assert.equal(kinds.stroke, 10);
    assert.ok(!('ink' in kinds), '墨迹已去掉，笔触单独一组');
    assert.ok(!('placeholder' in kinds) && !/is-(?:placeholder|skeleton|redacted|expunged|recalled)/.test(REDACT_CSS), '占位一类已去掉');
    const art = key => ({art: `data:${key}`, artV: `data:${key}v`});
    assert.deepEqual(redactVars([{look: 'tape'}, {look: 'sticker', variant: 's05'}], {art}),
        [['--qm-rd-art-t01', 'url("data:t01")'], ['--qm-rd-art-v-t01', 'url("data:t01v")'], ['--qm-rd-art-s05', 'url("data:s05")']], '每张素材一个变量；贴纸不转，没有竖排那份');
    assert.deepEqual(redactVars([{look: 'image', image: {id: 'img_a'}}, {look: 'image', image: {id: 'img_b'}}], {img: id => id === 'img_a' ? 'data:"x' : ''}), [['--qm-rd-img-img_a', 'url("data:x")']]);
    assert.deepEqual(redactVars([{look: 'blur'}], {art}), []);
    assert.deepEqual(redactVars([{look: 'stroke', variant: 'b40'}], {art}), [['--qm-rd-art-b40', 'url("data:b40")'], ['--qm-rd-art-v-b40', 'url("data:b40v")']], '笔触竖排用转过的那份');
    assert.equal(kinds.barcode, 0, '条码不再分几种');
});

test('打码样子：图样类（胶带、贴纸、笔触、修正带、条码、印章）整个按原比例换掉名字、不盖在字上；图片等比放进去；模糊类不跟首行缩进', async () => {
    const {REDACT_ART, compileRedaction, markRedaction} = await import('../features/redact/qianmu-redact-core.js');
    for (const art of REDACT_ART) {
        assert.equal(art.mode, {t: 'tape', s: 'pic', b: 'stroke'}[art.key[0]], art.key);
        if (art.mode !== 'pic') {
            const w = Number((1.4 * art.w / art.h).toFixed(3));
            assert.ok(REDACT_CSS.includes(`.qm-rd.is-${art.key}::before{width:${w}em;`), `${art.key} 宽按比例`);
            assert.ok(REDACT_CSS.includes(`.qm-v .qm-rd.is-${art.key}::before{width:1.4em;height:${w}em;background-image:var(--qm-rd-art-v-${art.key})}`), `${art.key} 竖排转过来`);
        } else assert.ok(REDACT_CSS.includes(`.qm-rd.is-${art.key}::before{width:${Number((1.4 * art.w / art.h).toFixed(3))}em`), `${art.key} 宽按比例`);
    }
    assert.ok(!/border-image|stretch/.test(REDACT_CSS), '素材不再拉伸');
    assert.match(REDACT_CSS, /\.qm-rd:is\(\.is-tape,\.is-sticker,\.is-stroke,\.is-whiteout,\.is-barcode,\.is-stamp,\.is-image\)>\.qm-rd-o\{display:none\}/, '图样类（连同图片）都整个换掉名字');
    assert.ok(!/repeat-x|repeat-y|margin-inline:-/.test(REDACT_CSS), '胶带不再按字宽铺，图样不往前后的字上压');
    assert.ok(!/is-stamp::after|position:absolute;left:50%/.test(REDACT_CSS), '印章不再盖在字上');
    assert.ok(!/background-size:100% 100%/.test(REDACT_CSS), '笔触不再按词拉伸');
    assert.ok(REDACT_CSS.includes('.qm-rd.is-image::before{width:calc(1.4em * var(--qm-rd-ir,1));background-image:var(--qm-rd-i,'), '图片按量过的比例换掉名字');
    assert.ok(REDACT_CSS.includes('.qm-v .qm-rd.is-image::before{width:1.4em;height:calc(1.4em / var(--qm-rd-ir,1))}'), '竖排图片正着放');
    assert.ok(!/\.qm-rd\.is-image\{/.test(REDACT_CSS), '图片不再盖在字上');
    assert.match(REDACT_CSS, /\.qm-rd:is\(\.is-blur,\.is-frost\)>\.qm-rd-o\{display:inline-block;text-indent:0\}/);
    assert.match(REDACT_CSS, /\.is-blur>\.qm-rd-o\{filter:blur\(\.18em\)\}/);
    assert.match(REDACT_CSS, /\.is-frost>\.qm-rd-o\{filter:blur\(\.13em\);/);
    assert.ok(!REDACT_CSS.includes('is-serial') && !REDACT_CSS.includes('is-bars'));
    // 各词各自的效果：图片的那一截认自己那张图
    const terms = [{term: '沈砚', label: 'Char', style: {look: 'image', image: {id: 'img_a', r: 2.5}}}, {term: '城南', label: '***', style: {look: 'sticker', variant: 's03'}}];
    const rule = compileRedaction({look: 'blur'}, terms);
    assert.deepEqual(rule.styles.map(style => style.look), ['image', 'sticker']);
    assert.deepEqual(redactRanges('城南的沈砚', rule).map(range => range.style.look), ['sticker', 'image']);
    const spans = [];
    const node = {nodeValue: '城南的沈砚', parentNode: {closest: () => null}, replaceWith: fragment => spans.push(...fragment.items)};
    const document = {
        createTreeWalker: () => { let done = false; return {nextNode: () => done ? null : (done = true, node)}; },
        createDocumentFragment: () => ({items: [], append(...items) { this.items.push(...items); }}),
        createElement: () => ({className: '', dataset: {}, children: [], classList: {add() {}}, style: {props: {}, setProperty(name, value) { this.props[name] = value; }}, append(child) { this.children.push(child); }}),
    };
    assert.equal(markRedaction(document, {}, rule), 2);
    const masks = spans.filter(item => typeof item === 'object');
    assert.deepEqual(masks.map(span => span.className), ['qm-rd is-sticker is-s03', 'qm-rd is-image']);
    assert.equal(masks[1].style.props['--qm-rd-i'], 'var(--qm-rd-img-img_a)');
    assert.equal(masks[1].style.props['--qm-rd-ir'], '2.5', '这张图的宽高比挂在这一截上');
});

test('打码图片的宽高比：收合理的、夹在 1/8 到 8 之间，坏的不留', async () => {
    const {redactImageRatio} = await import('../features/redact/qianmu-redact-core.js');
    assert.equal(redactImageRatio(480, 192), 2.5);
    assert.equal(redactImageRatio(1000, 10), 8);
    assert.equal(redactImageRatio(0, 0), 0);
    assert.deepEqual(normalizeRedact({look: 'image', image: {id: 'img_a', r: 1.23456}}).image, {id: 'img_a', r: 1.235});
    assert.deepEqual(normalizeRedact({look: 'image', image: {id: 'img_a', r: 'x'}}).image, {id: 'img_a'});
    assert.deepEqual(normalizeRedact({look: 'image', image: {id: 'img_a', r: -2}}).image, {id: 'img_a'});
});

test('每项单设效果：书摘成图与聊天都收 styles；没单设的用规则本身的；词删了它的效果也不留', async () => {
    const {normalizeRedactRule, styleOf, withStyle, ruleStyles} = await import('../features/redact/qianmu-redact-core.js');
    const raw = {words: ['城南', '旧事'], look: 'tape', variant: 't06', styles: {char: {look: 'stamp', variant: 'blue'}, user: {look: 'nope'}, words: {城南: {look: 'image', image: {id: 'img_a'}}, 别的: {look: 'blur'}}}};
    assert.deepEqual(normalizeRedact(raw).styles, {char: {look: 'stamp', variant: 'blue'}, user: {look: 'blur'}, words: {城南: {look: 'image', image: {id: 'img_a'}}}},
        '书摘成图也收各项的效果（图片只认本机成图图片的编号）');
    const rule = normalizeRedactRule(raw, {imageId: /^img_\w+$/, styles: true});
    assert.deepEqual(rule.styles, {char: {look: 'stamp', variant: 'blue'}, user: {look: 'blur'}, words: {城南: {look: 'image', image: {id: 'img_a'}}}});
    assert.deepEqual(styleOf(rule, 'word', '旧事'), {look: 'tape', variant: 't06'}, '没单设的用规则的');
    assert.deepEqual(styleOf(rule, 'char'), {look: 'stamp', variant: 'blue'});
    assert.deepEqual(ruleStyles(rule).map(style => style.look), ['tape', 'stamp', 'blur', 'image']);
    const changed = normalizeRedactRule(withStyle(rule, 'word', '旧事', {look: 'stroke', variant: 'b39'}), {styles: true});
    assert.deepEqual(changed.styles.words.旧事, {look: 'stroke', variant: 'b39'});
    assert.equal(changed.styles.words.城南.image, undefined, '不认的图片编号不收');
    const dropped = normalizeRedactRule({...changed, words: ['城南']}, {styles: true});
    assert.deepEqual(Object.keys(dropped.styles.words), ['城南']);
});

test('自定义词各自勾选、改词时效果与勾选跟着走', async () => {
    const {normalizeRedactRule, activeWords, renameWord} = await import('../features/redact/qianmu-redact-core.js');
    const norm = raw => normalizeRedactRule(raw, {styles: true});
    const rule = norm({words: ['城南', '旧事', '夜航'], off: ['旧事', '不在列表', '旧事'], styles: {words: {旧事: {look: 'stamp'}}}});
    assert.deepEqual(rule.off, ['旧事'], '只收列表里的词');
    assert.deepEqual(activeWords(rule), ['城南', '夜航']);
    assert.equal(norm({words: ['城南'], off: []}).off, undefined, '都开着时不记');
    assert.equal(norm({words: ['城南'], off: ['旧事']}).off, undefined, '删掉的词不留');
    const renamed = norm(renameWord(rule, '旧事', ' 往事 '));
    assert.deepEqual(renamed.words, ['城南', '往事', '夜航']);
    assert.deepEqual(renamed.off, ['往事']);
    assert.deepEqual(renamed.styles.words, {往事: {look: 'stamp'}});
    assert.equal(renameWord(rule, '旧事', '城南'), rule, '改成已有的词不动');
    assert.equal(renameWord(rule, '旧事', '  '), rule);
    const doc = docWith({char: false, user: false, words: ['城南', '旧事'], off: ['旧事']}, []);
    assert.deepEqual(redactTerms(doc).map(item => item.term), ['城南'], '书摘成图也不遮勾掉的词');
});
