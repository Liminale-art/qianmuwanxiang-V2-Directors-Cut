import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {migrateGallerySnapshots} from '../features/gallery/qianmu-gallery-snapshot-migration.js';
import {storyboardRecipeRecordMetadata} from '../features/storyboard/qianmu-storyboard.js';
import {storyboardFunctionSource as section} from './helpers/storyboard-form-fixture.mjs';
import {preserveCapturedSnapshotArchives} from '../qianmu-plan-archive-write.js';
function fixture() {
  const record={id:'image',chatKey:'chat',snapshot:{prompt:'original'}},rows=[record],calls=[];
  const c=vm.createContext({migrateGallerySnapshots,storyboardRecipeRecordMetadata,preserveCapturedSnapshotArchives,getChatKey:()=> 'chat',storyboardSnapshotEpoch:0,
    storyboardGalleryRecords:()=>rows,sanitizeStoryboardSnapshot:structuredClone,clone:structuredClone,console:{warn(){}},
    storyboardSnapshotArchiveBusy:0,storyboardScheduleGalleryPreservation:()=>{},storyboardPackageArchiveAllowed:async()=>true,saveMetadata:async()=>calls.push('metadata'),
    storyboardRecipeArchiveClient:async()=>({preserve:async()=>({reference:{id:'confirmed-test-reference'}}),guard:async()=>true,guardIdentity:async()=>true,close(){}}),
    blobStore:{blobStoreAvailable:()=>true,putStoryboardSnapshots:async(rows,options)=>{assert.equal(options.preserveExisting,true);calls.push('write');return {stored:rows.map(row=>row.key)};},
      deleteStoryboardSnapshots:()=>assert.fail('automatic archival must not delete older originals'),getStoryboardSnapshots:async()=>{calls.push('read');return [];}}});
  vm.runInContext(['storyboardRecordChatKey','storyboardSnapshotKey','storyboardArchiveGallerySnapshots'].map(section).join('\n'),c);
  return {c,record,rows,calls};
}

test('automatic snapshot archival retains full inline content when preservation rejects a collision',async()=>{
  const e=fixture(),original=e.record.snapshot;
  e.c.blobStore.putStoryboardSnapshots=async(_rows,options)=>{assert.equal(options.preserveExisting,true);throw Error('collision');};
  assert.equal(await e.c.storyboardArchiveGallerySnapshots(),0);
  assert.equal(e.record.snapshot,original);assert.equal(e.record.snapshotRef,undefined);assert.deepEqual(e.calls,[]);
});

test('removed or edited records during archival are not stripped and do not authorize original deletion',async()=>{
  for(const change of ['remove','edit','epoch','id']) {
    const e=fixture(),original=e.record.snapshot;
    e.c.blobStore.putStoryboardSnapshots=async(rows)=>{if(change==='remove')e.rows.length=0;else if(change==='edit')original.prompt='new edit';else if(change==='id')e.record.id='new-id';else e.c.storyboardSnapshotEpoch++;return {stored:rows.map(row=>row.key)};};
    assert.equal(await e.c.storyboardArchiveGallerySnapshots([e.record]),0);
    assert.equal(e.record.snapshot,original);assert.deepEqual(e.calls,[]);
  }
});

test('failed metadata save restores inline fallback only if no later user edit replaced it',async()=>{
  for(const edited of [false,true]) {
    const e=fixture(),original=e.record.snapshot,later={prompt:'later edit'};
    e.c.saveMetadata=async()=>{if(edited)e.record.snapshot=later;throw Error('metadata failure');};
    assert.equal(await e.c.storyboardArchiveGallerySnapshots(),0);
    assert.equal(e.record.snapshot,edited?later:original);
  }
  const e=fixture();assert.equal(await e.c.storyboardArchiveGallerySnapshots(),1);
  assert.equal(e.record.snapshot,undefined);assert.equal(e.record.snapshotRef,'chat␟image');assert.deepEqual(e.calls,['write','metadata']);
});

test('archiving referenced-only records neither warms recipes nor rewrites metadata',async()=>{
  const e=fixture();delete e.record.snapshot;e.record.snapshotRef='chat␟image';
  assert.equal(await e.c.storyboardArchiveGallerySnapshots(),0);assert.deepEqual(e.calls,[]);
  assert.equal(e.c.storyboardSnapshotArchiveBusy,0);
});
