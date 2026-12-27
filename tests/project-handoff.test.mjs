import test from 'node:test';
import assert from 'node:assert/strict';
import { checkProjectHandoff as check, checkVersions, recordStatus, pushRecordedHead, HANDOFF_DOCUMENTS } from '../scripts/check-project-handoff.mjs';
const head = 'a'.repeat(40), branch = 'refactor/storyboard-modularization';
const versions = { q:'1.2.3', f:'0.8.1', s:'0.8.2' }, subject = '本地提交 $&', checkedAt = '2026-12-27T05:00:00.000Z';
const opts = {head,branch,versions,subject,checkedAt};
const plan = '# 进度\n<!-- qianmu:status -->\n旧版本\n<!-- /qianmu:status -->\n## ★ 任务总表\n当前任务\n没有部署或真实验收证据\n## 已交付\n旧版本 v0.0.1';
function fixture() {
  const documents = Object.fromEntries(HANDOFF_DOCUMENTS.map(file => [file,'产品边界或实测记录，不复制版本和任务']));
  documents[HANDOFF_DOCUMENTS[0]] = recordStatus(plan,opts);
  documents[HANDOFF_DOCUMENTS[1]] = '## 五、易混淆点\n## 九、收工状态';
  return {...opts,documents};
}

test('only the node block changes, tasks, deployment and historical evidence remain manual', () => {
  const result = recordStatus(plan,opts);
  assert.equal(result.split('## ★')[1],plan.split('## ★')[1]);
  assert.match(result,/未核验/); assert.ok(result.includes(subject));
  assert.equal(recordStatus(result,opts),result);
  assert.equal(check(fixture()).status,'consistent');
  assert.equal(check(fixture()).remote,'not-queried');
  assert.equal(recordStatus(plan.replaceAll('\n','\r\n'),opts).replaceAll('\r\n','\n'), result);
});

test('fresh remote evidence must match the actual head and stale push claims cannot be reused', () => {
  const f = fixture(), name = HANDOFF_DOCUMENTS[0];
  f.documents[name] = recordStatus(plan,{...opts,remote:head});
  assert.equal(check({...f,remote:head}).remote,'verified');
  assert.throws(()=>check({...f,remote:'c'.repeat(40)}),{code:'snapshot_stale'});
  f.documents[name] = recordStatus(plan,{...opts,remote:'b'.repeat(40)});
  assert.match(f.documents[name],/与本地不同/);
  assert.throws(()=>check({...f,remote:'b'.repeat(40)}),{code:'remote_head_differs'});
  assert.ok(!recordStatus(f.documents[name],opts).includes('b'.repeat(40)));
});

test('explicit delivery requires a matching local record, only pushes the checked SHA and reports a failed push', () => {
  const calls = [];
  const git = args => { calls.push(args); return args[0] === 'rev-parse' ? head : branch; };
  assert.throws(()=>pushRecordedHead({...fixture(),branch:'other'},git),{code:'wrong_delivery_branch'});
  assert.throws(()=>pushRecordedHead({...fixture(),head:'b'.repeat(40)},git),{code:'snapshot_stale'});
  assert.throws(()=>pushRecordedHead({...fixture(),trackedPaths:['忆幕后续设计备忘.md']},git),{code:'private_document_tracked'});
  assert.throws(()=>pushRecordedHead(fixture(),()=>''),{code:'changed_during_check'});
  assert.equal(calls.length,0);
  assert.equal(pushRecordedHead(fixture(),git),true);
  assert.deepEqual(calls.at(-1),['push','origin',head+':refs/heads/'+branch]);
  assert.equal(pushRecordedHead(fixture(),args=>{ if(args[0]==='push') throw Error('offline'); return git(args); }),false);
});

test('missing, duplicate or misplaced live sections never overwrite a task list', () => {
  for (const source of [plan+plan,plan.replace('<!-- qianmu:status -->',''),plan.replace('## ★ 任务总表','无'),plan+'\n## ★ 任务总表', '## ★ 任务总表\n'+plan.replace('## ★ 任务总表','')])
    assert.throws(()=>recordStatus(source,opts));
  assert.throws(()=>recordStatus(plan,{...opts,remote:'invalid'}),{code:'remote_invalid'});
  assert.throws(()=>recordStatus(plan,{...opts,subject:'<!-- qianmu:status -->'}),{code:'node_invalid'});
  const f = fixture(); f.documents[HANDOFF_DOCUMENTS[1]] = 'private';
  assert.throws(()=>check(f),{code:'handoff_sections_missing'});
});

test('version, branch, commit and node are checked as complete values', () => {
  for (const diff of [{versions:{...versions,q:'1.2.30'}},{versions:{...versions,s:'0.8.9'}},{versions:{...versions,f:'0.8.9'}},
    {head:'b'.repeat(40)},{branch:'other'},{subject:'other'}]) assert.throws(()=>check({...fixture(),...diff}),{code:'snapshot_stale'});
  assert.throws(()=>check({...fixture(),head:'aaaaaaa'}),{code:'head_invalid'});
});

test('private data cannot be tracked or shipped, even on a public checkout', () => {
  const f = fixture(); delete f.documents[HANDOFF_DOCUMENTS[2]];
  assert.throws(()=>check(f),{code:'private_documents_incomplete'});
  f.documents = {};
  assert.equal(check(f).status,'private-documents-unavailable');
  assert.throws(()=>check({...f,requireDocuments:true}),{code:'private_documents_incomplete'});
  for (const file of [...HANDOFF_DOCUMENTS,'AGENTS.md','DESIGN.md','千幕V2创作层提示词.txt','千幕V2新方案.md','竞品：侧边工具栏.json','忆幕-样本.json']) {
    assert.throws(()=>check({...f,trackedPaths:[file]}),{code:'private_document_tracked'});
    assert.throws(()=>check({...f,releasePaths:['./'+file]}),{code:'private_document_released'});
  }
});

test('package, entry, both Yimu manifests, cache suffixes and contract versions agree independently', () => {
  const v = {manifest:{version:'1.2.3'},pkg:{version:'1.2.3'},entry:"const VERSION = '1.2.3';",
    front:{version:'0.8.1',js:'loader.mjs?v=0.8.1'},service:{version:'0.8.2'},
    contract:"export const FRONTEND_VERSION = '0.8.1';\nexport const SERVICE_VERSION = '0.8.2';"};
  assert.deepEqual(checkVersions(v),versions);
  for(const diff of [{pkg:{}},{entry:''},{manifest:{version:'1.2.4'}}]) assert.throws(()=>checkVersions({...v,...diff}),{code:'runtime_version_mismatch'});
  for(const diff of [{contract:''},{service:{}},{front:{...v.front,css:'style.css?v=0.8.0'}},{front:{...v.front,js:'old'}}])
    assert.throws(()=>checkVersions({...v,...diff}),{code:'yimu_version_mismatch'});
});
