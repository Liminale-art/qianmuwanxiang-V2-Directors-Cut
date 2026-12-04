import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {posix} from 'node:path';
import {collectReleaseFiles} from '../scripts/build-release.mjs';

const root=new URL('../',import.meta.url);
// 按引用方所在目录求子模块的相对地址。
const spec=(parent,child)=>{const rel=posix.relative(posix.dirname(parent),child);return rel.startsWith('../')?rel:'./'+rel;};
test('grounding feedback reaches the entry through fresh contract, focused and binder addresses',async()=>{
  for(const [parent,child,version] of [['index.js','features/storyboard/qianmu-storyboard-contract.js','1.59.439'],
    ['features/storyboard/qianmu-storyboard-contract.js','features/storyboard/qianmu-storyboard-focused-extraction.js','1.59.439'],
    ['features/storyboard/qianmu-storyboard-focused-extraction.js','features/storyboard/qianmu-storyboard-continuity-events.js','1.59.428']]) {
    const source=await readFile(new URL(parent,root),'utf8');
    assert.ok(source.includes(`'${spec(parent,child)}?v=${version}'`),`${parent} must use its intended child address`);
  }
  const index=await readFile(new URL('index.js',root),'utf8');
  assert.ok(index.includes("'./qianmu-feature-runtime.js?v=1.59.425'"),'unchanged loader identity stays shared');
  assert.ok(index.includes("'./features/storyboard/qianmu-storyboard-worldbooks.js?v=1.59.427'"),'worldbook controller is unchanged');
  const files=await collectReleaseFiles();
  for(const file of ['features/storyboard/qianmu-storyboard-contract.js','features/storyboard/qianmu-storyboard-focused-extraction.js','features/storyboard/qianmu-storyboard-continuity-events.js'])assert.ok(files.includes(file));
  const runtime=await import('../features/storyboard/qianmu-storyboard-contract.js?v=1.59.439');
  assert.equal(typeof runtime.completeStoryboardFocusedExtraction,'function');
});
