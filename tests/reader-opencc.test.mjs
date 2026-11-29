// 繁简（方案 5.8）：生成的数据全部等长；转换前后长度不变；一对多的字靠词组消歧。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseDict, convertStage, zhConverter, ZH_MODES } from '../features/reader/qianmu-reader-opencc.js';

const DIR = new URL('../vendor/opencc-data-1.4.2/', import.meta.url);
const CHUNKS = ['t2s', 's2t', 'tw', 'hk'];

test('every generated entry is key+value of equal UTF-16 length; VENDOR.json says unequal entries were dropped', async () => {
  const vendor = JSON.parse(await readFile(new URL('VENDOR.json', DIR), 'utf8'));
  assert.match(vendor.scope, /Unequal-length entries filtered out/);
  assert.equal(vendor.license, 'Apache-2.0');
  for (const name of CHUNKS) {
    const packed = (await import(new URL(`${name}.js`, DIR))).default;
    const entries = packed.split(' ');
    assert.equal(entries.length, vendor.files[`${name}.js`].entries, name);
    for (const e of entries) assert.ok(e.length >= 2 && e.length % 2 === 0, `${name}: ${e}`);
    // 词条在文件里就是「键+值」等分；任意一条转换后长度不变
    const stage = parseDict(packed);
    for (const [k, v] of stage.map) assert.equal(k.length, v.length, `${name}: ${k}`);
  }
  for (const file of ['LICENSE', 'NOTICE']) assert.ok((await readFile(new URL(file, DIR), 'utf8')).length > 100);
});

test('conversion preserves length on every mode, including astral characters and text with no dictionary hits', async () => {
  const samples = ['', 'abc 123', '头发与发展，以后的皇后。', '發展與頭髮，以後的皇后。', '𠀀𪚥龘后来', '里面的面条，干净的干部。', 'x'.repeat(1000) + '后'];
  for (const mode of ZH_MODES.filter(Boolean)) {
    const zh = await zhConverter(mode);
    for (const s of samples) assert.equal(zh(s).length, s.length, `${mode}: ${s.slice(0, 20)}`);
  }
  assert.equal(await zhConverter(''), null);
  assert.equal(await zhConverter('bogus'), null);
});

test('one-to-many characters are disambiguated by phrases (发→發／髮, 后→後／后)', async () => {
  const s2t = await zhConverter('s2t');
  assert.equal(s2t('头发'), '頭髮');
  assert.equal(s2t('发展'), '發展');
  assert.equal(s2t('以后'), '以後');
  assert.equal(s2t('皇后'), '皇后');
  const t2s = await zhConverter('t2s');
  assert.equal(t2s('發展與頭髮'), '发展与头发');
  assert.equal(t2s('以後的皇后'), '以后的皇后');
  const tw = await zhConverter('s2tw'), hk = await zhConverter('s2hk');
  assert.equal(tw('头发').length, 2);
  assert.equal(hk('以后').length, 2);
});

test('longest forward match within one string; phrases cut across strings fall back to characters', async () => {
  const stage = parseDict('发發 头頭 头发頭髮');
  assert.equal(convertStage(stage, '头发'), '頭髮');
  // 「头」「发」落在两个文本节点里：各自逐字
  assert.equal(convertStage(stage, '头') + convertStage(stage, '发'), '頭發');
  // 没有命中时原样返回同一个串
  const plain = '没有词条';
  assert.equal(convertStage(parseDict('甲乙'), plain), plain);
});
