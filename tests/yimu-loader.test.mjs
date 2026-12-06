// 忆幕前端入口：装了千幕、千幕带的那份忆幕前端更新时用它（在 ST 里更新千幕，忆幕前端跟着更新）；否则用装着的这份。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pickYimuFrontend, bootYimu } from '../yimu/loader.mjs';
import { FRONTEND } from '../scripts/build-yimu.mjs';

const OWN = new URL('http://st.test/scripts/extensions/third-party/yimu/');
const QIANMU = 'http://st.test/scripts/extensions/third-party/qianmuwanxiang-V2-Directors-Cut/yimu/';
const reader = versions => async base => versions[base.href] ?? null;

test('the loader prefers the Yimu frontend shipped inside Qianmu only when it is strictly newer', async () => {
    const pick = async versions => { const r = await pickYimuFrontend({ own: OWN, read: reader(versions) }); return [r.base.href, r.version?.join('.')]; };
    assert.deepEqual(await pick({ [OWN.href]: [0, 8, 95], [QIANMU]: [0, 8, 96] }), [QIANMU, '0.8.96'], '千幕带的更新：用它');
    assert.deepEqual(await pick({ [OWN.href]: [0, 8, 95], [QIANMU]: [0, 8, 95] }), [OWN.href, '0.8.95'], '一样新：用装着的');
    assert.deepEqual(await pick({ [OWN.href]: [0, 9, 0], [QIANMU]: [0, 8, 99] }), [OWN.href, '0.9.0'], '装着的更新（单独跑过忆幕安装器）：用装着的');
    assert.deepEqual(await pick({ [OWN.href]: [0, 8, 95] }), [OWN.href, '0.8.95'], '没装千幕，或千幕是不带 yimu/ 的发行包');
    assert.deepEqual(await pick({ [QIANMU]: [0, 8, 96] }), [QIANMU, '0.8.96'], '装着的读不出版本');
});

test('the loader hangs the chosen stylesheet and loads the chosen bundle, both stamped with its version', async () => {
    const head = [], document = { getElementById: () => null, createElement: () => ({}), head: { append: node => head.push(node) } }, loaded = [];
    const result = await bootYimu({ document, own: OWN, read: reader({ [OWN.href]: [0, 8, 95], [QIANMU]: [0, 8, 96] }), load: async url => { loaded.push(url); } });
    assert.equal(result.base, QIANMU);
    assert.deepEqual(head.map(node => [node.id, node.rel, node.href]), [['yimu-style', 'stylesheet', `${QIANMU}style.css?v=0.8.96`]]);
    assert.deepEqual(loaded, [`${QIANMU}index.bundle.mjs?v=0.8.96`]);
    const manifest = JSON.parse(await readFile(new URL('../yimu/manifest.json', import.meta.url), 'utf8'));
    assert.equal(manifest.js, `loader.mjs?v=${manifest.version}`); assert.equal(manifest.css, undefined);
    assert.ok(FRONTEND.includes('loader.mjs'), '入口随忆幕安装器装上');
});
