// 聊天工具包 · 排版 · 打码：设置校验、这个聊天里要遮的名字、方案与图片、排版不因打码重排。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalizeChatRedact, chatTerms} from '../features/chat/qianmu-chat-redact.js';
import {changedProseRoots} from '../qianmu-prose-rich-compat.js';

test('打码设置：默认关着、两样都遮、模糊；坏的方案与图片不收', () => {
    assert.deepEqual(normalizeChatRedact(null), {on: false, rule: {char: true, user: true, words: [], look: 'blur'}, schemes: [], images: {}});
    const value = normalizeChatRedact({on: true, rule: {char: false, look: 'sticker', variant: 's05', image: {id: 'img_x'}},
        schemes: [{id: 'rs_a', name: '  夜读  ', rule: {look: 'stamp', variant: 'blue'}}, {id: 'rs_a', name: '重复', rule: {}}, {id: 'bad', name: 'x', rule: {}}, {id: 'rs_b', name: '', rule: {}}],
        images: {rimg_a: 'https://example.com/a.png', rimg_b: 'javascript:alert(1)', rimg_c: 'data:image/png;base64,AAAA', img_d: 'https://example.com/d.png', rimg_e: 'https://example.com/a b.png'}});
    assert.equal(value.on, true);
    assert.deepEqual(value.rule, {char: false, user: true, words: [], look: 'sticker', variant: 's05'}, '书摘成图的图片编号不认');
    assert.deepEqual(value.schemes, [{id: 'rs_a', name: '夜读', rule: {char: true, user: true, words: [], look: 'stamp', variant: 'blue'}}]);
    assert.deepEqual(Object.keys(value.images), ['rimg_a', 'rimg_c']);
    assert.equal(normalizeChatRedact({rule: {look: 'image', image: {id: 'rimg_a'}}}).rule.image.id, 'rimg_a');
});

test('要遮的名字：当前角色与各角色楼层的名字、当前人设与用户楼层的名字；系统楼层不算', () => {
    const context = {name1: '阿遥', name2: '沈砚', chat: [{name: '林舟'}, {name: '阿遥', is_user: true}, {name: '旧名', is_user: true}, {name: '旁白', is_system: true}, {name: '沈砚'}]};
    assert.deepEqual(chatTerms({char: true, user: true, words: ['城南']}, context).map(item => [item.term, item.label]),
        [['沈砚', 'Char'], ['林舟', 'Char'], ['阿遥', 'User'], ['旧名', 'User'], ['城南', '***']]);
    assert.deepEqual(chatTerms({char: false, user: true, words: []}, context).map(item => item.term), ['阿遥', '旧名']);
    assert.deepEqual(chatTerms({char: true, user: false, words: []}, {chat: null}), []);
    const own = normalizeChatRedact({rule: {words: ['城南'], look: 'blur', styles: {user: {look: 'stamp'}, words: {城南: {look: 'tape', variant: 't09'}}}}}).rule;
    assert.deepEqual(chatTerms(own, context).map(item => [item.term, item.style.look]),
        [['沈砚', 'blur'], ['林舟', 'blur'], ['阿遥', 'stamp'], ['旧名', 'stamp'], ['城南', 'tape']], '角色名、用户名、各个词各用各的效果');
});

test('打码设置页：各项单设效果里用着的图留着；用这个改成对号；标题大两档；入口居中；纸间主题直角', () => {
    const value = normalizeChatRedact({rule: {words: ['城南'], styles: {words: {城南: {look: 'image', image: {id: 'rimg_a'}}}}},
        images: {rimg_a: 'https://example.com/a.png'}});
    assert.deepEqual(value.rule.styles.words.城南, {look: 'image', image: {id: 'rimg_a'}});
    const source = readFileSync(new URL('../features/chat/qianmu-chat-redact.js', import.meta.url), 'utf8');
    assert.match(source, /\.flatMap\(ruleStyles\)\.map\(style => style\.image\?\.id\)/);
    assert.match(source, /iconButton\('fa-check', '用这个链接', useLink\)/);
    assert.match(source, /\.qm-cr-page>\.qm-ring-subhead h4\{font-size:var\(--qm-type-card-title,14px\)\}/);
    assert.match(source, /\.qm-cr-open\{position:absolute;/);
    assert.match(source, /\[data-qm-theme="editorial"\] :is\(\.qm-cr-seg,/);
});

test('排版不因打码重排：只是包进／拆出遮罩的变动跳过，别的照旧', () => {
    const owner = {}, p = {closest: selector => selector === '.mes_text' ? owner : null};
    const text = {nodeType: 3}, mask = {nodeType: 1, classList: {contains: name => name === 'qm-rd'}};
    const other = {nodeType: 1, classList: {contains: () => false}, matches: () => false, querySelector: () => null, dataset: {}};
    const layout = {dropCap: true};
    assert.equal(changedProseRoots([{target: p, addedNodes: [text, mask, text], removedNodes: [text]}], layout).size, 0, '包进遮罩');
    assert.equal(changedProseRoots([{target: p, addedNodes: [text], removedNodes: [mask]}], layout).size, 0, '拆出遮罩');
    assert.equal(changedProseRoots([{target: p, addedNodes: [other], removedNodes: [text]}], layout).size, 1, '别的变动照旧重排');
    assert.equal(changedProseRoots([{target: p, addedNodes: [], removedNodes: [text]}], layout).size, 1, '只动文字也照旧');
});

test('入口与工具包：打码开关和换行整理同一排，全宽下也是三列', () => {
    const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
    assert.match(index, /<span>换行整理为段落<\/span><\/label>\n\s*\$\{chatRedact\.toggleMarkup\(\)\}/);
    assert.match(index, /function applyProseLayout\(refreshBreaks = true\) \{\n {2}chatRedact\.apply\(\);/);
    const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
    assert.match(css, /#story-director-floor-nav \.sd-prose-checks \{ display: grid; grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/);
    assert.match(css, /\.sd-prose-checks \.sd-prose-check-wide \{ grid-column: span 2; \}/);
});
