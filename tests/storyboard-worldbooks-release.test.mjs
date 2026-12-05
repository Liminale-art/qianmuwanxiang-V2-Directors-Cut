import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {posix} from 'node:path';
import {collectReleaseFiles} from '../scripts/build-release.mjs';

const root = new URL('../',import.meta.url), version = '1.59.427';
const files = await collectReleaseFiles();
const sources = new Map(await Promise.all(files.filter(file => file.endsWith('.js'))
  .map(async file => [file,await readFile(new URL(file,root),'utf8')])));
// 模块分在 features/ 各目录：每条相对引用按引用方所在目录还原成相对扩展根的路径（保留 ?v= 查询）。
const refs = file => [...sources.get(file).matchAll(/(['"])((?:\.\.?\/)+[^'"\r\n?]+\.js)(\?[^'"\r\n]*)?\1/g)]
  .map(match => posix.normalize(posix.join(posix.dirname(file),match[2])) + (match[3] || ''));
const SB = name => `features/storyboard/${name}`;

test('changed host, guard and import paths have fresh literal addresses through their actual reverse closure',() => {
  const changed = new Set(['qianmu-st-context-sources.js',SB('qianmu-storyboard-preparation-guard.js'),
    SB('qianmu-storyboard-package-draft.js'),SB('qianmu-storyboard-bundle-configuration.js')]);
  const inbound = new Map([...changed].map(file => [file,[]]));
  for (const file of sources.keys()) for (const ref of refs(file)) {
    const target = ref.split('?')[0];
    if (!changed.has(target)) continue;
    // st-context-sources changed again in 3ada2075 and its only importer (index.js) moved to v450.
    assert.equal(ref,`${target}?v=${target === 'qianmu-st-context-sources.js' ? '1.59.450' : version}`,`${file} cannot retain a stale child URL`);
    inbound.get(target).push(file);
  }
  // 聊天的正则与世界书视图归入 features/chat/ 后同样直接引用它，地址与入口一致。
  assert.deepEqual(inbound.get('qianmu-st-context-sources.js').sort(),['features/chat/qianmu-chat-regex-view.js','features/chat/qianmu-chat-world-view.js','index.js']);
  assert.deepEqual(inbound.get(SB('qianmu-storyboard-preparation-guard.js')),['index.js']);
  assert.deepEqual(inbound.get(SB('qianmu-storyboard-package-draft.js')).sort(),[SB('qianmu-storyboard-bundle-configuration.js'),'index.js']);
  assert.deepEqual(inbound.get(SB('qianmu-storyboard-bundle-configuration.js')),['index.js']);
});

test('every actual state-normalizer import uses the current core while injected and unchanged consumers remain narrow',async () => {
  const consumers = [];
  for (const [file,source] of sources) {
    if (!source.includes('normalizeStoryboardState')) continue;
    const ref = refs(file).find(ref => ref.split('?')[0] === SB('qianmu-storyboard.js'));
    if (!ref || !new RegExp(`from\\s*['"][^'"]*qianmu-storyboard\\.js`).test(source)) continue;
    consumers.push(file);
    // 2026-11-08 stamp unification: every state-normalizer consumer shares the newest v440 core.
    const consumerVersion='1.59.440';
    assert.equal(ref,`${SB('qianmu-storyboard.js')}?v=${consumerVersion}`,`${file}: old normalization must not discard confirmed selections`);
  }
  assert.deepEqual(consumers.sort(),[SB('qianmu-storyboard-package-draft.js'),'index.js']);
  assert.match(sources.get('features/config/qianmu-config-connections.js'),/\{clone, mergeDefaults, normalizeStoryboardState,/,'full-config restore receives the fresh function from the entry');
  assert.ok(refs('index.js').includes('qianmu-feature-runtime.js?v=1.59.425'),'unchanged local-loader identity stays shared');
  assert.ok(refs('index.js').includes(`${SB('qianmu-storyboard-floor-capture.js')}?v=1.59.414`),'unrelated capture runtime is not version-bumped');
  const {createStoryboardDefaults} = await import(new URL(`${SB('qianmu-storyboard.js')}?v=${version}`,root));
  const {prepareStoryboardPackageDraft} = await import(new URL(`${SB('qianmu-storyboard-package-draft.js')}?v=${version}`,root));
  const local = createStoryboardDefaults(), incoming = createStoryboardDefaults();
  incoming.promptCompiler.personaWorldSelections = [{kind:'user',owner:'synthetic.png',book:'Synthetic',enabled:true,
    entryIds:Array.from({length:125},(_,index) => `Synthetic::${index}`)}];
  const prepared = prepareStoryboardPackageDraft({settings:local,chat:{},incoming,images:[],collections:[],chatKey:'synthetic'});
  assert.equal(prepared.settings.promptCompiler.personaWorldSelections[0].entryIds.length,125);
  assert.deepEqual(local.promptCompiler.personaWorldSelections,[]);
});

test('all three new worldbook modules ship through the real static entry path, without developer previews',() => {
  for (const file of ['qianmu-storyboard-persona-world.js','qianmu-storyboard-worldbooks.js','qianmu-storyboard-worldbook-view.js']) assert.ok(files.includes(SB(file)),file);
  assert.ok(refs('index.js').includes(`${SB('qianmu-storyboard-worldbooks.js')}?v=${version}`));
  for (const target of ['qianmu-storyboard-persona-world.js','qianmu-storyboard-worldbook-view.js']) {
    assert.ok(refs(SB('qianmu-storyboard-worldbooks.js')).some(ref => ref.split('?')[0] === SB(target)));
  }
  assert.ok(refs(SB('qianmu-storyboard.js')).some(ref => ref.split('?')[0] === SB('qianmu-storyboard-persona-world.js')));
  assert.ok(!files.includes('scripts/preview-persona-worldbooks.mjs'));
});
