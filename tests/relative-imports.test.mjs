import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
const trackedSet = new Set(tracked);

const resolve = (file, specifier) => path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
const insideRepo = target => !target.startsWith('../') && !target.startsWith('dist/') && !target.endsWith('/') && target !== '.';

// Folder moves (scripts/relayout.mjs) must never leave a reference pointing at a file that is not there.
// Shipped modules: every static/dynamic import specifier. Host imports that leave the repo (../../../script.js) are skipped.
test('every relative import in shipped JS resolves to a tracked file', async () => {
  const release = JSON.parse(await readFile(path.join(root, 'release-files.json'), 'utf8'));
  const broken = [];
  for (const file of release.files.filter(name => name.endsWith('.js') && !name.startsWith('vendor/'))) {
    const source = await readFile(path.join(root, file), 'utf8');
    for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*)(['"])(\.{1,2}\/[^'"?#]+)(?:\?[^'"]*)?\1/g)) {
      const target = resolve(file, match[2]);
      if (insideRepo(target) && !trackedSet.has(target)) broken.push(`${file} -> ${match[2]}`);
    }
  }
  assert.deepEqual(broken, []);
});

// Tests and scripts reach repo modules through `../` imports and new URL(<../ path>, import.meta.url).
// Fixture strings (path-traversal samples) and deliberate "must not exist" checks are not code references.
const ABSENT_BY_DESIGN = new Set(['tests/gallery-narrative.test.mjs -> ../qianmu-gallery-narrative-view.js']);
test('every ../ module reference in tests and scripts resolves to a tracked file', async () => {
  const broken = [];
  for (const file of tracked.filter(name => /^(?:tests|scripts)\/[^/]+\.m?js$/.test(name))) {
    const source = await readFile(path.join(root, file), 'utf8');
    const pattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\bnew URL\(\s*)(['"`])(\.\.\/[^'"`?#${}\s]+)(?:\?[^'"`]*)?\1/g;
    for (const match of source.matchAll(pattern)) {
      const target = resolve(file, match[2]), key = `${file} -> ${match[2]}`;
      if (insideRepo(target) && !trackedSet.has(target) && !ABSENT_BY_DESIGN.has(key)) broken.push(key);
    }
  }
  assert.deepEqual(broken, []);
});

test('relayout dry run reports moved references and refuses renames', async () => {
  const { planRelayout } = await import('../scripts/relayout.mjs');
  const plugin = await readFile(path.join(root, 'server-plugin.js'), 'utf8');
  // 服务端直接引用的前端模块可能已在 features/ 下：探针连目录一起取，移到 relayout-probe/ 下同名文件。
  const name = [...plugin.matchAll(/from '\.\/((?:[\w-]+\/)*qianmu-[\w-]+\.js)/g)].map(match => match[1]).find(file => trackedSet.has(file));
  const base = path.posix.basename(name);
  const plan = await planRelayout([{ from: name, to: `relayout-probe/${base}` }]);
  assert.ok(plan.edits.get('server-plugin.js').next.includes(`'./relayout-probe/${base}`));
  assert.ok(plan.edits.get('release-files.json').next.includes(`"relayout-probe/${base}"`));
  await assert.rejects(planRelayout([{ from: name, to: 'relayout-probe/other.js' }]), /renaming/);
});

test('relayout also rewrites root-served browser imports and release-list assertions', async () => {
  const { planRelayout } = await import('../scripts/relayout.mjs');
  const plan = await planRelayout([{ from: 'qianmu-storyboard-utils.js', to: 'relayout-probe/qianmu-storyboard-utils.js' }]);
  const browser = [...plan.edits].find(([file]) => file.startsWith('scripts/check-') && file.endsWith('-browser.mjs'));
  assert.ok(browser, 'some browser check imports the module from the served root');
  assert.match(browser[1].next, /import\('\/relayout-probe\/qianmu-storyboard-utils\.js'\)/);
  assert.doesNotMatch(browser[1].next, /import\('\/qianmu-storyboard-utils\.js'\)/);
});

test('relayout rewrites escaped source-text regex paths in tests', async () => {
  const { planRelayout } = await import('../scripts/relayout.mjs');
  // 模块会陆续归入 features/，探针取测试里以转义正则写到、且仍在根目录的第一个模块。
  const { readdirSync, existsSync } = await import('node:fs');
  let name = '';
  for (const file of readdirSync(path.join(root, 'tests')).filter(file => file.endsWith('.mjs')).sort()) {
    const text = await readFile(path.join(root, 'tests', file), 'utf8');
    name = [...text.matchAll(/\\\.\\\/(qianmu-[a-z-]+)\\\.js/g)].map(match => match[1]).find(found => existsSync(path.join(root, found + '.js'))) || '';
    if (name) break;
  }
  assert.ok(name, 'some test asserts source text with an escaped ./qianmu-*.js root path');
  const plan = await planRelayout([{ from: `${name}.js`, to: `relayout-probe/${name}.js` }]);
  const rewritten = [...plan.edits].filter(([file, { notes }]) => file.startsWith('tests/') && notes.some(note => note.endsWith('(source-text regex)')));
  assert.ok(rewritten.length, `the escaped ./${name}.js path is rewritten`);
  for (const [, { next }] of rewritten) assert.ok(next.includes(String.raw`\.\/relayout-probe\/` + name + String.raw`\.js`));
  assert.ok(!plan.unresolved.some(line => line.includes(String.raw`\.\/` + name + String.raw`\.js`)));
});

test('relayout rewrites root-served file names in browser check scripts', async () => {
  const { planRelayout } = await import('../scripts/relayout.mjs');
  // Probe: any root module a browser check lists by bare name (picked live, so later folder moves keep this test valid).
  let name;
  for (const file of tracked.filter(file => /^scripts\/check-[\w-]+-browser\.mjs$/.test(file))) {
    if (name) break;
    const source = await readFile(path.join(root, file), 'utf8');
    name = [...source.matchAll(/'(qianmu-[\w-]+\.js)'/g)].map(match => match[1]).find(candidate => trackedSet.has(candidate));
  }
  assert.ok(name, 'some browser check serves a root module by its bare file name');
  const plan = await planRelayout([{ from: name, to: `relayout-probe/${name}` }]);
  const served = [...plan.edits].filter(([file, { notes }]) => file.startsWith('scripts/') && notes.some(note => note.endsWith('(served root)')));
  assert.ok(served.length);
  for (const [, { next }] of served) {
    assert.ok(next.includes(`relayout-probe/${name}`));
    assert.doesNotMatch(next, new RegExp(`['"\`](?:\\.?/)?${name.replace(/\./g, '\\.')}['"\`?]`));
  }
});
