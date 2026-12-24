// 正文里印着的目录 → 分章点。
import test from 'node:test';
import assert from 'node:assert/strict';
import { printedContents } from '../features/reader/qianmu-reader-printed-toc.js';
import { buildEpub, parseFixture, xhtml, ncxOf } from './helpers/epub-fixture.mjs';

const item = (id, href, type = 'application/xhtml+xml', props) => ({ id, href, type, props });
const para = n => Array.from({ length: n }, (_, k) => `这是第${k}段占位的正文，说的是一件平常的小事，没有别的意思。`);
const contents = ['第一章', '晨雾/005', '旧“码头”/009', '', '第二章 归途/015', '晨雾/021 灯火/027', '', '第三章', '长堤/033', '渡船/039'];
const story = ['晨雾', ...para(30), '第一章 007', '旧 “码头”', ...para(30), '归途', ...para(30), '晨雾', ...para(30), '灯 火', ...para(30), '长堤', ...para(30), '渡船', ...para(30)];

test('entries are matched to standalone lines after the contents, in order, several per line and repeated names included', () => {
  const lines = ['书名', ...contents, ...story], cuts = printedContents(lines);
  assert.deepEqual(cuts.map(c => [c.title, c.depth]), [['第一章', 0], ['晨雾', 1], ['旧“码头”', 1], ['第二章 归途', 0], ['晨雾', 1], ['灯火', 1], ['第三章', 0], ['长堤', 1], ['渡船', 1]]);
  assert.deepEqual(cuts.map(c => lines[c.index]), ['晨雾', '晨雾', '旧 “码头”', '归途', '晨雾', '灯 火', '长堤', '长堤', '渡船']);
  assert.ok(cuts[4].index > cuts[3].index);
});

test('no contents, too few entries, or titles that are not in the body: nothing is guessed', () => {
  assert.equal(printedContents(['第一章', ...para(40)]), null);
  assert.equal(printedContents(['甲/1', '乙/2', '丙/3', '甲', ...para(9), '乙', ...para(9), '丙', ...para(9)]), null);
  assert.equal(printedContents([...contents, ...para(80)]), null);
  assert.equal(printedContents(['比分是 3/4，后来又是 5/6。', ...para(40)]), null);
});

test('a one-entry navigation over a long book gives way to the printed contents; a short book keeps its own', async () => {
  const make = async repeat => {
    const lines = ['书名', ...contents, ...story.flatMap(l => (l.startsWith('这是') ? Array(repeat).fill(l) : [l]))];
    return parseFixture(await buildEpub({
      files: { 'OEBPS/a.html': xhtml(lines.map(l => `<p>${l}</p>`).join(''), { title: '' }) },
      manifest: [item('a', 'a.html')], spine: [{ idref: 'a' }], ncx: ncxOf([{ label: 'Start', src: 'a.html' }]),
    }));
  };
  const long = await make(12);
  assert.equal(long.tocSource, 'printed');
  assert.deepEqual(long.toc.map(n => [n.label, n.children.length]), [['第一章', 2], ['第二章 归途', 2], ['第三章', 2]]);
  assert.deepEqual(long.units.map(u => u.title), ['扉页', '晨雾', '旧“码头”', '第二章 归途', '晨雾', '灯火', '长堤', '渡船']);
  const short = await make(1);
  assert.equal(short.tocSource, 'ncx');
  assert.equal(short.toc[0].label, 'Start');
});
