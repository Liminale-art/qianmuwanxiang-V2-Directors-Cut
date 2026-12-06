import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {posix} from 'node:path';
import {collectReleaseFiles,buildRelease} from '../scripts/build-release.mjs';

const root=new URL('../',import.meta.url),version='1.59.663',viewVersion='1.59.441';
const edge=(parent,...children)=>children.map(child=>[parent,`features/gallery/qianmu-${child}.js`]);
const affectedEdges=[
  ...edge('index.js','image-info-view','gallery-collections-view','gallery-taxonomy','gallery-summary'),
];
const source=file=>readFile(new URL(file,root),'utf8');
const key=pair=>pair.join(' -> ');

test('illustration entry, stylesheet and host package advertise one local version',async()=>{
  const result=await buildRelease({dryRun:true});
  assert.equal(result.dryRun,true);
  assert.equal(result.manifest.version,version);assert.equal(result.packageJson.version,version);
  // Same-release hotfixes append a cache suffix (e.g. -tts-font-1) after the release stamp.
  for(const [field,entry] of [['js','bundle/index.js'],['css','style.css']]){
    const address=result.manifest[field],prefix=`${entry}?v=${version}`;
    assert.ok(address.startsWith(prefix)&&/^(?:-[a-z0-9-]+)?$/.test(address.slice(prefix.length)),`${field}: ${address}`);
  }
  assert.ok((await source('index.js')).includes(`const VERSION = '${version}';`));
  assert.match(await source('server-plugin.js'),/async function pluginVersion\(\)[\s\S]*?import\('\.\/package\.json'[\s\S]*?module.default\?\.version/,
    'the service reports the shared package version rather than a second hard-coded value');
  for(const file of ['features/gallery/qianmu-image-info-view.js','features/gallery/qianmu-image-zoom.js','features/storyboard/qianmu-storyboard-inline-reading.js','features/storyboard/qianmu-storyboard-original-recovery.js'])
    assert.ok(result.files.includes(file),`${file} must be available offline in the installed extension`);
});

test('gallery toolbar CSS release preserves existing view and metadata module URLs',async()=>{
  const files=await collectReleaseFiles(),sources=new Map(await Promise.all(files.filter(file=>file.endsWith('.js')).map(async file=>[file,await source(file)])));
  const actual=new Set();
  for(const [parent,content] of sources)for(const match of content.matchAll(/['"]\.\/([^'"\r\n]+\.js)\?v=1\.59\.441['"]/g))actual.add(key([parent,match[1]]));
  assert.deepEqual([...actual].sort(),affectedEdges.map(key).sort(),'do not expand a focused release into a repository-wide cache change');
  for(const [parent,child] of affectedEdges){
    assert.ok(files.includes(child));
    assert.ok(sources.get(parent).includes(`'./${child}?v=${viewVersion}'`),`${parent} must retain the unchanged child address`);
    assert.ok(!sources.get(parent).includes(`'./${child}'`),`${parent} cannot also consume the stale bare export`);
  }
  for(const content of sources.values())assert.doesNotMatch(content,/['"]\.\/[^'"\r\n]+\.js\?v=1\.59\.442['"]/,'a CSS-only fix must not refresh unchanged module URLs');
  const unchanged=[
    // 2026-11-08 stamp unification: all floor-entry importers share the newest v440 address.
    ['qianmu-prose-assistant-floor.js','features/prose/qianmu-prose-floor-entries.js?v=1.59.440'],
    ['features/text-collection/qianmu-text-collection-floor.js','features/prose/qianmu-prose-floor-entries.js?v=1.59.440'],
    // idle-preload changed again (6218463e v452, then the comfy-library-view preload URL fix); floor-tools follows that later address.
    ['qianmu-prose-floor-tools.js','qianmu-idle-preload.js?v=1.59.484'],
    ['features/comfy/qianmu-comfy-recovery-client.js','features/comfy/qianmu-comfy-cloud-execution.js?v=1.59.429'],
    ['features/comfy/qianmu-comfy-library.js','features/comfy/qianmu-comfy-workflow.js?v=1.59.440'],
    ['features/comfy/qianmu-comfy-references.js','features/comfy/qianmu-comfy-results.js?v=1.59.440'],
    ['index.js','qianmu-feature-runtime.js?v=1.59.425'],
    ['index.js','features/storyboard/qianmu-storyboard-contract.js?v=1.59.439'],
  ];
  // 文件夹里的模块用 ../../ 引用根目录模块
  const specifier=(parent,child)=>{const rel=posix.relative(posix.dirname(parent),child);return rel.startsWith('../')?rel:'./'+rel;};
  for(const [parent,child] of unchanged)assert.ok(sources.get(parent).includes(`'${specifier(parent,child)}'`),`${parent} uses unchanged behavior from ${child}`);
  for(const file of ['scripts/preview-storyboard-logs.mjs','tests/storyboard-inline-reading.test.mjs','tests/illustration-release.test.mjs'])
    assert.ok(!files.includes(file),'developer verification code must remain outside the public release');
});
