import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { collectReleaseFiles } from '../scripts/build-release.mjs';

const root = new URL('../', import.meta.url);
// Creative prompts/runtime changed in f1b7c99e (identity anchor); their literal consumers moved to v484.
const version = '1.59.484';
// 1.59.497 (节点 C-9 a-d): font library/state/view/runtime/sources/css changed, so their stamps moved together.
const releaseVersion = '1.59.497';
// 1.59.498: vhea 版本修复只改 sources；其导入链 state/package/account-sync/library 一并换址，view/runtime/css 不动。
const fontFixVersion = '1.59.498';
// 1.59.499 (节点 C-10): 三范围独立多选改了 state/view/runtime/library 与 css；sources/package 不动仍是 498。
const fontScopeVersion = '1.59.499';
// 1.59.500 (节点 C-11): 字体卡「应用/更多」双控件改了 library.js/view 与 css；runtime/state/sources/package 不动。
const fontUiVersion = '1.59.760';
// 1.59.503 (节点 C-15e): 跨端重复导入自动匹配只改 library.js/view；css/runtime/state/sources/package 不动。
const fontMatchVersion = '1.59.503';
// 1.59.501 (节点 C-12): 预设快切只改 chat-regex/view/index/style，字体链不动。
// 1.59.504 (节点 C-16): 快切/备份页只改 chat-regex/view、chat-recovery-view，字体链与 appearance-session 不动。
const manifestVersion = '1.59.760';
const refreshed = new Set([
  'features/creative/qianmu-creative-prompts.js', 'features/creative/qianmu-creative-contract.js',
  'features/creative/qianmu-creative-runtime.js',
]);
const retained = new Map([
  ['features/font/qianmu-font-library-view.js', fontMatchVersion], ['features/font/qianmu-font-library.js', '1.59.507'],
  ...['features/font/qianmu-font-runtime.js', 'features/font/qianmu-font-library-state.js'].map(file => [file, fontScopeVersion]),
  ['features/font/qianmu-font-sources.js', fontFixVersion],
  ['features/creative/qianmu-creative-social.js', '1.59.460'],
  ['features/director/qianmu-director-leave-guard.js', '1.59.463'],
  ['features/director/qianmu-director-live.js', '1.59.458'],
  ['features/appearance/qianmu-theme-menu.js', '1.59.476'],
  ...['features/model/qianmu-model-response.js', 'features/model/qianmu-model-host.js', 'features/model/qianmu-model-external.js',
    'features/prose/qianmu-prose-assistant-request.js', 'features/prose/qianmu-prose-assistant-preferences.js', 'qianmu-prose-assistant-panel.js',
    'qianmu-prose-assistant-floor.js'].map(file => [file, '1.59.452']),
  // idle-preload now warms the v435 comfy-library-view that index.js loads.
  ['qianmu-prose-floor-tools.js', '1.59.484'], ['qianmu-idle-preload.js', '1.59.484'],
  // index.js consumes the renamed floor label (b9c4b65b); prose-hive only reads the unchanged assistant command.
  // 2026-11-08 stamp unification: every importer of a module now shares its newest address.
  ['features/quick-wheel/qianmu-hive-commands.js', '1.59.477'], ['features/prose/qianmu-prose-hive.js', '1.59.507'],
  ['features/appearance/qianmu-appearance-session.js', '1.59.503'],
  ['qianmu-st-context-sources.js', '1.59.450'],
]);
const files = await collectReleaseFiles();
const sources = new Map(await Promise.all(files.filter(file => file.endsWith('.js'))
  .map(async file => [file, await readFile(new URL(file, root), 'utf8')])));

test('creative release refreshes every literal consumer and remains reachable from the entry', () => {
  const graph = new Map();
  for (const [file, source] of sources) {
    const references = [...source.matchAll(/(['"])((?:\.\.?\/)+[^'"\r\n]+\.js(?:\?[^'"\r\n]*)?)\1/g)].map(match => {
      const url = new URL(match[2], new URL(file, root));
      const target = decodeURIComponent(url.pathname.slice(root.pathname.length));
      if (refreshed.has(target) || retained.has(target)) {
        assert.equal(url.search, `?v=${refreshed.has(target) ? version : retained.get(`${file}>${target}`) || retained.get(target)}`, `${file} -> ${target}`);
        assert.equal(url.hash, '');
      }
      return target;
    });
    graph.set(file, references);
  }
  const reached = new Set();
  function visit(file) {
    if (reached.has(file)) return;
    reached.add(file);
    for (const next of graph.get(file) || []) visit(next);
  }
  visit('index.js');
  for (const file of [...refreshed, ...[...retained.keys()].filter(key => !key.includes('>')), 'features/font/qianmu-font-library.js', 'features/font/qianmu-font-library-state.js', 'features/font/qianmu-font-library-view.js', 'features/font/qianmu-font-sources.js', 'features/font/qianmu-font-runtime.js', 'features/font/qianmu-font-local-store.js']) {
    assert.ok(files.includes(file), `${file} is included in the release`);
    assert.ok(reached.has(file), `${file} is reachable from the installed entry`);
  }
});

test('creative publication ships runtime only and retains unrelated shared module identities', async () => {
  assert.ok(files.every(file => !/(?:^|\/)(?:tests|scripts|Omniscene)\//i.test(file)));
  assert.ok(!files.some(file => /(?:审稿|开发大纲|进度清单|实测流程)/.test(file)));
  assert.ok(sources.get('features/creative/qianmu-creative-runtime.js').includes("from '../../qianmu-storyboard-utils.js?v=1.59.456'"));
  const manifest = JSON.parse(await readFile(new URL('manifest.json', root), 'utf8'));
  const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
  assert.equal(pkg.version, manifestVersion);
  assert.equal(manifest.version, manifestVersion);
  // Same-release hotfixes append a cache suffix (e.g. -tts-font-1) after the release stamp.
  assert.ok(manifest.js.startsWith(`bundle/index.js?v=${manifestVersion}`) && /^(?:-[a-z0-9-]+)?$/.test(manifest.js.slice(`bundle/index.js?v=${manifestVersion}`.length)));
  assert.ok(manifest.css.startsWith(`style.css?v=${manifestVersion}`) && /^(?:-[a-z0-9-]+)?$/.test(manifest.css.slice(`style.css?v=${manifestVersion}`.length)));
  assert.ok(files.includes('features/creative/qianmu-creative-social.css'));
  assert.ok(files.includes('features/font/qianmu-font-library.css'));
  assert.ok((await readFile(new URL('style.css', root), 'utf8')).includes(`@import url('./features/font/qianmu-font-library.css?v=${fontUiVersion}')`));
  assert.ok(sources.get('features/font/qianmu-font-library.js').includes(`from './qianmu-font-sources.js?v=${fontFixVersion}'`));
  assert.ok(sources.get('features/font/qianmu-font-library-view.js').includes("from '../../qianmu-icon-renderer.js?v=1.59.478'"));
  assert.ok(sources.get('features/font/qianmu-font-library-state.js').includes(`from './qianmu-font-sources.js?v=${fontFixVersion}'`), 'source and validator consumers share the compatible fragment limit');
  assert.match(sources.get('index.js'), /fontLibrary\.activate\(\);\s*void fontLibrary\.sync\(\)/);
  // b9c4b65b disposes the chat write guard/recovery first; the font library is still released by runtime cleanup.
  assert.match(sources.get('index.js'), /initialized = false;[^}]*?\n\s*fontLibrary\.dispose\(\)/);
  for (const file of ['features/director/qianmu-director-leave-guard.js', 'features/director/qianmu-director-navigation.js', 'features/director/qianmu-director-save-confirmation.js', 'features/director/qianmu-director-host-state.js', 'features/director/qianmu-director-auto-refresh.js']) {
    assert.ok(files.includes(file), `${file} must ship with the frontend`);
    const query=file==='features/director/qianmu-director-leave-guard.js'?`?v=${retained.get(file)}`:'';
    assert.ok(sources.get('index.js').includes(`from './${file}${query}'`), `${file} is used by the real entry with a refreshed identity when updated`);
  }
  // 1.59.703 起社交卡样式带上自建拾趣卡的内嵌页；之后随整版换戳（现为 1.59.760），旧缓存失效
  assert.ok((await readFile(new URL('style.css', root), 'utf8')).includes(`@import url('./features/creative/qianmu-creative-social.css?v=${manifestVersion}')`));
  assert.ok(sources.get('index.js').includes(`const VERSION = '${manifestVersion}';`));
});

test('world display helpers share one storyboard-utils identity across every importer', () => {
  const utility = 'qianmu-storyboard-utils.js';
  const queries = new Set(), names = new Set();
  for (const [, source] of sources) {
    for (const match of source.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"](?:\.\/|(?:\.\.\/)+)qianmu-storyboard-utils\.js([^'"]*)['"]/g)) {
      queries.add(match[2]);
      for (const name of match[1].split(',').map(name => name.trim()).filter(Boolean)) names.add(name);
    }
  }
  // 2026-11-08: bare and versioned imports used to create two module instances; all now share the v456 address.
  assert.deepEqual([...queries], ['?v=1.59.456']);
  for (const name of ['heatTier', 'geoRelationLabel', 'uid']) assert.ok(names.has(name), name);
  assert.ok(files.includes(utility));
});
