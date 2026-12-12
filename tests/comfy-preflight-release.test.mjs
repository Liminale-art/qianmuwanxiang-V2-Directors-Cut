import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {posix} from 'node:path';
import {collectReleaseFiles} from '../scripts/build-release.mjs';

const root=new URL('../',import.meta.url);
// 模块分在 features/ 各目录：按引用方所在目录求子模块的相对地址，反过来把引用地址还原成相对扩展根的路径。
const spec=(parent,child)=>{const rel=posix.relative(posix.dirname(parent),child);return rel.startsWith('../')?rel:'./'+rel;};
const fromRoot=(parent,ref)=>posix.normalize(posix.join(posix.dirname(parent),ref));
test('cloud admission loads bounded-candidate validation without refreshing unchanged cloud execution modules',async()=>{
  const entry=await readFile(new URL('index.js',root),'utf8');
  assert.ok(entry.includes("loadLocalChunk('./qianmu-image-admission.js?v=1.59.440')"));
  const files=await collectReleaseFiles();assert.ok(files.includes('qianmu-image-admission.js'));
  const runtime=await import('../qianmu-image-admission.js?v=1.59.440');
  assert.equal(typeof runtime.createImageAdmission,'function');
});
test('manual RunningHub retry loads the workbench with workflow-link confirmation',async()=>{
  const entry=await readFile(new URL('index.js',root),'utf8');
  assert.ok(entry.includes("loadLocalChunk('./qianmu-comfy-workbench.js?v=1.59.435')"));
  const files=await collectReleaseFiles();assert.ok(files.includes('qianmu-comfy-workbench.js'));
  const runtime=await import('../qianmu-comfy-workbench.js?v=1.59.435');
  assert.equal(typeof runtime.confirmRunningHubRetryExecution,'function');
});
test('installed cloud execution remains reachable while the retired inbox has no entry address',async()=>{
  // Original-task reception remains available without the old inbox frontend.
  for(const [parent,child,version] of [['index.js','features/comfy/qianmu-comfy-recovery-client.js','1.59.440'],
    ['features/comfy/qianmu-comfy-recovery-client.js','features/comfy/qianmu-comfy-cloud-execution.js','1.59.429']]) {
    const source=await readFile(new URL(parent,root),'utf8');
    assert.ok(source.includes(`'${spec(parent,child)}?v=${version}'`),`${parent} must use its intended child version`);
  }
  const files=await collectReleaseFiles();
  for(const file of ['server-plugin.js','features/comfy/qianmu-comfy-recovery-client.js','features/comfy/qianmu-comfy-cloud-execution.js'])assert.ok(files.includes(file));
  assert.doesNotMatch(await readFile(new URL('index.js',root),'utf8'),/import\(['"]\.\/qianmu-comfy-inbox-view/);
  assert.ok(!files.includes('scripts/preview-storyboard-logs.mjs'),'synthetic preview stays development-only');
  const runtime=await import('../features/comfy/qianmu-comfy-recovery-client.js?v=1.59.440');
  assert.equal(typeof runtime.createComfyRecoveryClient,'function');
});

test('RunningHub workflow-id consumers have an explicit local cache closure',async()=>{
  for(const [parent,child] of [
    ['index.js','features/comfy/qianmu-comfy-console.js'],
    ['index.js','qianmu-comfy-library-view.js'],
    ['qianmu-comfy-workbench.js','features/comfy/qianmu-comfy-console.js'],
    ['features/comfy/qianmu-comfy-recovery-client.js','features/comfy/qianmu-comfy-cloud-request.js'],
    ['features/comfy/qianmu-comfy-cloud-request.js','features/comfy/qianmu-comfy-console.js'],
  ]) {
    const source=await readFile(new URL(parent,root),'utf8');
    const version=child==='features/comfy/qianmu-comfy-cloud-request.js'?'1.59.440':'1.59.435';
    assert.ok(source.includes(`'${spec(parent,child)}?v=${version}'`),`${parent} must load the intended ${child} contract`);
    assert.ok(!source.includes(`from '${spec(parent,child)}'`),`${parent} must not also use the stale bare contract`);
  }
  const files=await collectReleaseFiles();
  // The whitelist kept growing after this release (691 then); only require that it did not shrink below it.
  assert.ok(files.length>=691&&new Set(files).size===files.length,'four creative runtime modules extend the existing whitelist');
  for(const file of ['features/comfy/qianmu-comfy-console.js','features/comfy/qianmu-comfy-cloud-request.js','qianmu-comfy-library-view.js','server/qianmu-comfy-validation-scope.js'])assert.ok(files.includes(file));
  const helper=await import('../features/comfy/qianmu-comfy-console.js?v=1.59.435');
  assert.equal(helper.runningHubWorkflowId({comfyConsoleUrl:'https://www.runninghub.cn/post/1234567890123456789?source=workspace'},{baseUrl:'https://www.runninghub.cn'}),'1234567890123456789');
});

test('workflow-id release leaves compatible preload and feature-loader addresses unchanged',async()=>{
  // These old consumers use unchanged exports, not the new workflow-id helper.
  const entry=await readFile(new URL('index.js',root),'utf8');
  const preload=await readFile(new URL('qianmu-idle-preload.js',root),'utf8');
  const floorTools=await readFile(new URL('qianmu-prose-floor-tools.js',root),'utf8');
  assert.ok(entry.includes("'./qianmu-feature-runtime.js?v=1.59.425'"));
  // Later releases refreshed floor-tools (v484) and idle-preload (v484); the feature loader is still untouched.
  assert.ok(floorTools.includes("'./qianmu-idle-preload.js?v=1.59.484'"));
  assert.ok(entry.includes("'./qianmu-prose-floor-tools.js?v=1.59.484'"));
  // The idle preload must warm the same library-view instance that index.js loads on click (v435), not a stale copy.
  assert.ok(entry.includes("'./qianmu-comfy-library-view.js?v=1.59.435'"));
  assert.ok(preload.includes("'./qianmu-comfy-library-view.js?v=1.59.435'") && !preload.includes('qianmu-comfy-library-view.js?v=1.59.414'));
});

test('illustration update preserves host node evidence and refreshes original-task recovery actions',async()=>{
  const files=await collectReleaseFiles();
  for(const file of ['server/qianmu-comfy-cloud-response.js','server/qianmu-comfy-cloud-query.js','server/qianmu-runninghub-results.js','server/qianmu-runninghub-download.js','server/qianmu-comfy-cloud-receive.js'])assert.ok(files.includes(file));
  const entry=await readFile(new URL('index.js',root),'utf8');
  assert.ok(entry.includes("const VERSION = '1.59.687';"));
  assert.deepEqual([...entry.matchAll(/'\.\/([^']+\.js)\?v=1\.59\.439'/g)].map(match=>match[1]),
    ['features/storyboard/qianmu-world-shot.js','features/comfy/qianmu-comfy-prompt.js','features/storyboard/qianmu-storyboard-contract.js']);
  assert.ok(entry.includes("'./features/comfy/qianmu-comfy-recovery-action.js?v=1.59.440'"));
  assert.ok(!entry.includes("from './features/comfy/qianmu-comfy-recovery-action.js'"),'manual receipt must not load the stale action');
  const action=await import('../features/comfy/qianmu-comfy-recovery-action.js?v=1.59.440');
  assert.equal(typeof action.receiveComfyImage,'function');
  const {comfyCloudReadFailureDiagnostic}=await import('../server/qianmu-comfy-cloud-response.js');
  assert.deepEqual(comfyCloudReadFailureDiagnostic({code:'runninghub_results_match'},{stage:'outputs'}),
    {stage:'outputs',reason:'output_match',hasKnownTaskId:true});
  const {runningHubNeedsNodeEvidence}=await import('../server/qianmu-runninghub-results.js');
  assert.equal(runningHubNeedsNodeEvidence({results:[{nodeId:'9'}]}),false);
  assert.equal(runningHubNeedsNodeEvidence({results:[{}]}),true);
});

test('authored still guidance and tag projection use only their complete local cache closure',async()=>{
  const edges=[['index.js','features/comfy/qianmu-comfy-prompt.js'],['index.js','features/storyboard/qianmu-world-shot.js'],
    ['index.js','features/storyboard/qianmu-storyboard-contract.js'],['features/storyboard/qianmu-storyboard-contract.js','features/storyboard/qianmu-storyboard-focused-extraction.js'],
    ['features/storyboard/qianmu-storyboard-focused-extraction.js','features/storyboard/qianmu-still-frame-instructions.js'],['features/storyboard/qianmu-world-shot.js','features/storyboard/qianmu-still-frame-instructions.js']];
  const files=await collectReleaseFiles(),actual=[];
  for(const file of files.filter(file=>file.endsWith('.js'))){
    const source=await readFile(new URL(file,root),'utf8');
    for(const match of source.matchAll(/'((?:\.\.?\/)+[^']+\.js)\?v=1\.59\.439'/g))actual.push([file,fromRoot(file,match[1])]);
  }
  assert.deepEqual(actual.sort(),edges.sort(),'unrelated browser dependencies keep their existing identities');
  assert.ok(files.length>=691&&new Set(files).size===files.length);
  const {compileComfyPromptRendering}=await import('../features/comfy/qianmu-comfy-prompt.js?v=1.59.439');
  const rendered=compileComfyPromptRendering({format:'tags',global:'1 person',characters:[{character_id:'a',positive:'short black hair'}]},
    {characters:[{id:'a',name:'Alice'}]});
  assert.equal(rendered.prompt,'1 person, short black hair');
  const instructions=await import('../features/storyboard/qianmu-still-frame-instructions.js?v=1.59.439');
  assert.match(instructions.STORYBOARD_STILL_EXPRESSION_INSTRUCTIONS.join('\n'),/最终生图提示默认使用英文/);
});
