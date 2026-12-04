import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {migrateGallerySnapshots} from '../features/gallery/qianmu-gallery-snapshot-migration.js';
import {createGalleryShotReader} from '../features/gallery/qianmu-gallery-shot-reader.js';
import * as fs from 'node:fs/promises';
import {recipeClientFixture,recipe} from './helpers/recipe-client-fixture.mjs';
import {storyboardFunctionSource as section} from './helpers/storyboard-form-fixture.mjs';
import {preserveCapturedSnapshotArchives} from '../qianmu-plan-archive-write.js';
import {RECIPE_ARCHIVE_LIMITS} from '../features/recipe/qianmu-recipe-archive-contract.js';
import {projectChatGalleryDetails} from '../features/chat/qianmu-chat-gallery-details.js';
import {createStoryboardBundleConfiguration} from '../features/storyboard/qianmu-storyboard-bundle-configuration.js';
import {createStoryboardDefaults,storyboardProductionContext,storyboardDirectorDecisionSnapshot,storyboardProductionDeliveryPolicy,storyboardRecipeRecordMetadata} from '../features/storyboard/qianmu-storyboard.js';
import {createSelectedRecipeArchiveClient} from '../features/recipe/qianmu-recipe-archive-client.js';
import {chatGalleryDigest,galleryDigestRecord} from '../features/chat/qianmu-chat-gallery-digest.js';

test('legacy current recipe preservation also handles a saved gallery above 2 MiB without fallback',async t=>{
  const e=await recipeClientFixture(t);e.rows=[e.rows[0],...Array.from({length:5},(_,i)=>({id:'pad-'+i,createdAt:i+2,unknown:'x'.repeat(450000)}))];await e.save();
  const client=e.client();t.after(()=>client.close());assert.equal((await client.preserve(e.rows[0])).proof,'durable-recipe');
  assert.deepEqual((await client.read(e.rows[0])).snapshot,e.rows[0].snapshot);
});

test('selected recipe reader is read-only, rejects record edits and cannot use a forged saved digest',async t=>{
  const e=await recipeClientFixture(t),summary=chatGalleryDigest(e.rows),raw=structuredClone(e.rows[0]),fingerprint=galleryDigestRecord(raw).sha256;
  let allowed=true;const options={namespace:e.account,target:{kind:'character',avatar:'Alice.png',chatId:'chat'},summary,
    guard:async()=>{if(!allowed)throw Error('account changed');},verifyRecord:record=>galleryDigestRecord(record).sha256===fingerprint,fetchImpl:e.fetch};
  const client=createSelectedRecipeArchiveClient(options);t.after(()=>client.close());assert.equal(client.preserve,undefined);assert.equal(client.preserveBatch,undefined);assert.equal(client.supportsBatch,undefined);
  assert.deepEqual((await client.read(raw)).snapshot,raw.snapshot);
  const before=e.calls.length;await assert.rejects(client.read({...raw,future:'edit'}));assert.equal(e.calls.length,before);
  const forged=createSelectedRecipeArchiveClient({...options,summary:{...summary,sha256:'a'.repeat(64)}});t.after(()=>forged.close());await assert.rejects(forged.read(raw));
  allowed=false;await assert.rejects(client.read(raw),/account changed/);
});

test('real saved source -> immutable server reference -> fresh device recipe, with no recipe upload or local cache',async t=>{
  const e=await recipeClientFixture(t),client=e.client(),before=await fs.readFile(e.file);
  const saved=await client.preserve(e.rows[0]);client.close();assert.deepEqual(await fs.readFile(e.file),before);
  const request=e.calls[0];assert.equal(request.credentials,'same-origin');assert.equal(request.cache,'no-store');assert.equal(request.redirect,'error');
  assert.deepEqual(Object.keys(request.body).sort(),['expectedAccount','selection','target','version']);assert.doesNotMatch(JSON.stringify(request.body),/original|workflow|snapshot|private body/);
  assert.equal(request.headers['X-CSRF-Token'],'fixture-only');assert.equal(request.headers.Authorization,undefined);
  e.rows[0].snapshotServerRef=saved.reference;delete e.rows[0].snapshot;await e.save();
  const fresh=e.client();const read=await fresh.read(structuredClone(e.rows[0]));fresh.close();
  assert.deepEqual(read.snapshot,recipe());assert.equal(read.origin,'server-archive');assert.equal(read.snapshot.payload.parameters.workflow.nodes.length,120);
  assert.equal((await fs.readdir(e.archive)).length,1);
});

test('unsaved changes, duplicate ids, same-name other characters and wrong accounts do not read or preserve guessed sources',async t=>{
  const e=await recipeClientFixture(t);
  for(const mode of ['unsaved','duplicate','character','account']){
    const original=structuredClone(e.rows);const client=e.client();
    if(mode==='unsaved')e.rows[0].snapshot.prompt='unsaved';
    if(mode==='duplicate')e.rows.push({...e.rows[0]});
    if(mode==='character')e.context.characters[0].avatar='Other.png';
    if(mode==='account')e.account='st-user:bob';
    await assert.rejects(client.preserve(e.rows[0]));client.close();
    e.rows=original;e.context.characters[0].avatar='Alice.png';e.account='st-user:alice';
  }
  await assert.rejects(fs.stat(e.archive),{code:'ENOENT'});
  e.rows[0].snapshot.prompt='not yet saved';const client=e.client();await assert.rejects(client.preserve(e.rows[0]));client.close();
});

test('response from a different record, revision, account, target or operation is refused',async t=>{
  const e=await recipeClientFixture(t);
  for(const change of [v=>{v.expectedAccount='st-user:'+'0'.repeat(64);},v=>{v.target.chatId='other';},v=>{v.selection.createdAt++;},
    v=>{v.selection.gallerySha256='0'.repeat(64);},v=>{v.selection.recordId='other';},v=>{v.proof='read-only-recipe';v.origin='saved-inline';v.snapshot=recipe();v.reference=null;}]){
    const client=e.client({fetchImpl:async(url,options)=>{const response=await e.fetch(url,options),value=await response.json();change(value);return Response.json(value);}});
    await assert.rejects(client.preserve(e.rows[0]));client.close();
  }
  const writer=e.client(),ref=(await writer.preserve(e.rows[0])).reference;writer.close();e.rows[0].snapshotServerRef=ref;delete e.rows[0].snapshot;await e.save();
  const client=e.client({fetchImpl:async(url,options)=>{const value=await (await e.fetch(url,options)).json();value.reference={...ref,id:ref.sha256+'-00000000-0000-4000-8000-000000000000'};return Response.json(value);}});
  await assert.rejects(client.read(e.rows[0]),/保存的版本/);client.close();
});

test('close, abort, account, gallery, source epoch and record replacement during response invalidate late receipts',async t=>{
  const e=await recipeClientFixture(t);
  for(const mode of ['close','abort','account','gallery','epoch','replace']){
    const original=structuredClone(e.rows),controller=new AbortController();let release,reached;
    const ready=new Promise(done=>{reached=done;});
    const client=e.client({fetchImpl:async(url,options)=>{const response=await e.fetch(url,options);reached();await new Promise(done=>{release=done;});return response;}});
    const pending=client.preserve(e.rows[0],{signal:controller.signal});const rejected=assert.rejects(pending);await ready;
    if(mode==='close')client.close();if(mode==='abort')controller.abort();if(mode==='account')e.account='st-user:bob';
    if(mode==='gallery')e.rows[0].snapshot.prompt='changed';if(mode==='epoch')e.epoch++;if(mode==='replace')e.rows=structuredClone(e.rows);
    release();await rejected;client.close();e.rows=original;e.account='st-user:alice';
  }
});

test('timeout covers unresolved identity, headers, fetch and response body; late headers do not dispatch',async t=>{
  const e=await recipeClientFixture(t);let release;
  for(const mode of ['account','headers','fetch','body']){
    let calls=0;const never=()=>new Promise(done=>{release=done;});
    const client=e.client({timeoutMs:100,...(mode==='account'?{account:never}:{}),...(mode==='headers'?{headers:never}:{}),
      fetchImpl:async()=>{calls++;return mode==='fetch'?never():new Response(new ReadableStream({start(){}}),{headers:{'Content-Type':'application/json'}});}});
    await assert.rejects(client.preserve(e.rows[0]),/取消|超时/);
    if(mode==='account'||mode==='headers'){release(mode==='account'?'st-user:alice':{});await new Promise(done=>setTimeout(done,10));assert.equal(calls,0);}
    if(mode==='fetch')release(Response.json({ok:false}));client.close();
  }
});

test('old backend, HTML, broken JSON, oversized and invalid UTF8 response bodies fail without returning partial recipes',async t=>{
  const e=await recipeClientFixture(t);
  for(const make of [()=>new Response('old',{status:404}),()=>new Response('old',{status:405}),()=>new Response('<html>',{headers:{'Content-Type':'text/html'}}),
    ()=>new Response('{',{headers:{'Content-Type':'application/json'}}),()=>new Response('x',{headers:{'Content-Type':'application/json','Content-Length':String(RECIPE_ARCHIVE_LIMITS.fileBytes+1)}}),
    ()=>new Response('x'.repeat(RECIPE_ARCHIVE_LIMITS.fileBytes+1),{headers:{'Content-Type':'application/json'}}),
    ()=>new Response(new Uint8Array([0xc3,0x28]),{headers:{'Content-Type':'application/json'}})]){
    const client=e.client({fetchImpl:async()=>make()});await assert.rejects(client.preserve(e.rows[0]));client.close();
  }
  assert.deepEqual(e.rows[0].snapshot,recipe());
});

function entry(e,options={}){
  const local=new Map();let writes=0,saves=0;
  const globals={console:{warn(){}},Date,JSON,Map,Error,clone:structuredClone,sanitizeStoryboardSnapshot:structuredClone,preserveCapturedSnapshotArchives,
    getChatKey:()=>e.context.chatId,storyboardSnapshotEpoch:e.epoch,storyboardGalleryRecords:()=>e.rows,storyboardState:()=>({shotPlans:[]}),
    storyboardSnapshotArchiveBusy:0,storyboardScheduleGalleryPreservation:()=>{},storyboardPackageArchiveAllowed:async()=>true,ctx:()=>e.context,toast:()=>{},
    featureRuntime:{load:async()=>({openCurrentRecipeArchiveClient:host=>e.open({...host,...options})})},
    saveMetadata:async()=>{saves++;await e.save();},blobStore:{blobStoreAvailable:()=>true,
      putStoryboardSnapshots:async rows=>{writes++;for(const row of rows)local.set(row.key,structuredClone(row));return {stored:rows.map(row=>row.key)};},
      getStoryboardSnapshots:async keys=>keys.map(key=>local.get(key)).filter(Boolean)}};
  const c=vm.createContext({migrateGallerySnapshots,createGalleryShotReader,storyboardRecipeRecordMetadata,...globals});vm.runInContext(['storyboardRecordChatKey','storyboardSnapshotKey','storyboardSnapshotForRecord','storyboardReadSnapshotForRecord',
    'storyboardVideoDraftSourceRecord','storyboardVideoDraftShotReader',
    'storyboardStoreSnapshotForRecord','storyboardRecipeArchiveClient','storyboardArchiveGallerySnapshots'].map(section).join('\n'),c);
  return {c,local,get writes(){return writes;},get saves(){return saves;}};
}

test('actual automatic archive writes the durable ref into saved metadata and a fresh device bypasses wrong legacy caches',async t=>{
  const e=await recipeClientFixture(t),a=entry(e);
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),1);assert.ok(e.rows[0].snapshotServerRef);assert.equal(e.rows[0].snapshot,undefined);
  const saved=JSON.parse((await fs.readFile(e.file,'utf8')).split('\n')[0]).chat_metadata.story_director_liminale.storyboardImages[0];
  assert.deepEqual(saved,e.rows[0]);assert.equal(a.saves,1);
  const b=entry(e);b.local.set(e.rows[0].snapshotRef,{snapshot:{prompt:'WRONG OTHER ACCOUNT'}});b.c.blobStore.blobStoreAvailable=()=>false;
  b.c.blobStore.getStoryboardSnapshots=()=>assert.fail('server recipe must not read the device cache');
  assert.equal(b.c.storyboardSnapshotForRecord(e.rows[0]),null);
  assert.deepEqual(await b.c.storyboardReadSnapshotForRecord(e.rows[0]),recipe());assert.equal(b.writes,0);
  assert.equal(b.saves,0);
});

test('actual explicit edit saves inline first and publishes a separate server recipe without changing the old file',async t=>{
  const e=await recipeClientFixture(t),a=entry(e);await a.c.storyboardArchiveGallerySnapshots();
  const ref=e.rows[0].snapshotServerRef,old=await fs.readFile(e.archive+'/'+ref.id+'.json');
  assert.equal(await a.c.storyboardStoreSnapshotForRecord(e.rows[0],recipe('edited')),true);
  assert.equal(e.rows[0].snapshotServerRef,undefined);assert.equal(e.rows[0].snapshot.prompt,'edited');
  await e.save();assert.equal(await a.c.storyboardArchiveGallerySnapshots([e.rows[0]]),1);
  assert.notEqual(e.rows[0].snapshotServerRef.id,ref.id);assert.deepEqual(await fs.readFile(e.archive+'/'+ref.id+'.json'),old);
  assert.equal((await entry(e).c.storyboardReadSnapshotForRecord(e.rows[0])).prompt,'edited');
});

test('actual old-backend failure retains the full ST recipe; metadata failure restores inline and its original reference',async t=>{
  const e=await recipeClientFixture(t),a=entry(e,{fetchImpl:async()=>new Response('old',{status:404})});
  const before=await fs.readFile(e.file);assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);
  assert.equal(e.rows[0].snapshotServerRef,undefined);assert.equal(e.rows[0].snapshotRef,undefined);assert.equal(a.writes,0);assert.equal(a.saves,0);
  assert.deepEqual(await fs.readFile(e.file),before);const saved=JSON.parse(before.toString().split('\n')[0]).chat_metadata.story_director_liminale.storyboardImages[0];
  const fresh=entry(e,{fetchImpl:async()=>assert.fail('inline read needs neither network nor the old device')});fresh.c.blobStore.blobStoreAvailable=()=>false;
  assert.deepEqual(await fresh.c.storyboardReadSnapshotForRecord(saved),recipe());
  e.rows[0].snapshot=recipe('retry');await e.save();const b=entry(e);b.c.saveMetadata=async()=>{throw Error('save failed');};
  assert.equal(await b.c.storyboardArchiveGallerySnapshots(),0);assert.equal(e.rows[0].snapshot.prompt,'retry');assert.equal(e.rows[0].snapshotServerRef,undefined);
  const c=entry(e);assert.equal(await c.c.storyboardArchiveGallerySnapshots(),1);assert.ok(e.rows[0].snapshotServerRef);
});

test('server outage, timeout, malformed response and oversized-source setup never replace ST inline data with local-only pointers',async t=>{
  for(const mode of ['offline','timeout','malformed','source-limit']){
    const e=await recipeClientFixture(t),original=structuredClone(e.rows[0]),before=await fs.readFile(e.file);
    const a=entry(e,{timeoutMs:100,fetchImpl:async()=>{
      if(mode==='timeout')return new Promise(()=>{});if(mode==='offline')throw Error('offline');return Response.json({ok:true,reference:{id:'forged'}});
    }});
    if(mode==='source-limit')a.c.storyboardRecipeArchiveClient=async()=>{throw Error('source exceeds aggregate budget');};
    assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0,mode);assert.deepEqual(e.rows[0],original);assert.deepEqual(await fs.readFile(e.file),before);
    assert.equal(a.writes,0);assert.equal(a.saves,0);assert.equal(a.c.storyboardSnapshotArchiveBusy,0);
  }
});

test('legacy backend partial server success strips only confirmed rows and retries the remaining inline rows without touching the first recipe',async t=>{
  const e=await recipeClientFixture(t),base=e.rows[0];e.rows=[base,...[2,3].map(i=>({...structuredClone(base),id:'image-'+i,createdAt:i,snapshot:recipe('recipe-'+i)}))];await e.save();
  const originals=structuredClone(e.rows);let calls=0;const a=entry(e,{fetchImpl:async(url,options)=>url.endsWith('/batch-capabilities')?new Response('old',{status:404}):++calls===1?e.fetch(url,options):new Response('offline',{status:503})});
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),1);assert.equal(a.local.size,1);assert.equal(a.saves,1);assert.equal(e.rows[0].snapshot,undefined);
  assert.deepEqual(e.rows.slice(1),originals.slice(1));const reference=e.rows[0].snapshotServerRef,first=await fs.readFile(e.archive+'/'+reference.id+'.json');
  const b=entry(e);assert.equal(await b.c.storyboardArchiveGallerySnapshots(),2);assert.equal(b.local.size,2);assert.deepEqual(e.rows[0].snapshotServerRef,reference);
  assert.deepEqual(await fs.readFile(e.archive+'/'+reference.id+'.json'),first);
  assert.ok(e.rows.every(row=>!row.snapshot&&row.snapshotServerRef));assert.equal((await fs.readdir(e.archive)).filter(name=>name.endsWith('.json')).length,3);
});

test('actual two-batch migration refreshes the saved-gallery proof and a fresh client reads every durable recipe',async t=>{
  let headerReads=0;const io={...fs,async open(file,...args){if(String(file).endsWith('chat.jsonl'))headerReads++;return fs.open(file,...args);}};
  const e=await recipeClientFixture(t,{io}),base=e.rows[0];e.rows=Array.from({length:10},(_,i)=>({...structuredClone(base),id:'batch-image-'+i,createdAt:i,snapshot:recipe('batch-'+i)}));
  const expected=e.rows.map(row=>structuredClone(row.snapshot));await e.save();const a=entry(e);
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),10);assert.equal(a.writes,2);assert.equal(a.saves,2);assert.equal(a.local.size,10);
  assert.equal(headerReads,4);assert.equal(e.calls.filter(call=>call.url.endsWith('/preserve')).length,0);
  assert.deepEqual(e.calls.filter(call=>call.url.endsWith('/preserve-batch')).map(call=>call.body.selections.length),[8,2]);
  assert.equal(e.calls.filter(call=>call.url.endsWith('/batch-capabilities')).length,2);
  assert.ok(e.rows.every(row=>!row.snapshot&&row.snapshotServerRef));const client=e.client();t.after(()=>client.close());
  for(let i=0;i<e.rows.length;i++)assert.deepEqual((await client.read(e.rows[i])).snapshot,expected[i]);
  const saved=JSON.parse((await fs.readFile(e.file,'utf8')).split('\n')[0]);assert.equal(saved.chat_metadata.story_director_liminale.storyboardImages.length,10);
});

test('legacy backend deadline retains not-yet-confirmed recipes inline instead of caching and stripping them',async t=>{
  const e=await recipeClientFixture(t);e.rows.push({...structuredClone(e.rows[0]),id:'second',createdAt:2});await e.save();let now=0;
  const second=structuredClone(e.rows[1]),a=entry(e,{fetchImpl:async(url,options)=>{if(url.endsWith('/batch-capabilities'))return new Response('old',{status:404});const result=await e.fetch(url,options);now=16000;return result;}});a.c.Date={now:()=>now};
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),1);assert.deepEqual(e.rows[1],second);assert.equal(a.local.size,1);
});

test('failed ST metadata save restores all previous reference fields, including absent properties',async t=>{
  for(const existing of [false,true]){
    const e=await recipeClientFixture(t);
    if(existing){const client=e.client();e.rows[0].snapshotServerRef=(await client.preserve(e.rows[0])).reference;client.close();e.rows[0].snapshotRef='old-local';e.rows[0].snapshotVersion=0;}
    else delete e.rows[0].chatKey;
    e.rows[0].snapshot=recipe('new inline');await e.save();const before=await fs.readFile(e.file),original=structuredClone(e.rows[0]),a=entry(e);
    a.c.saveMetadata=async()=>{throw Error('ST save failed');};assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);
    assert.deepEqual(e.rows[0],original);assert.deepEqual(await fs.readFile(e.file),before);
    const retry=entry(e);assert.equal(await retry.c.storyboardArchiveGallerySnapshots(),1);assert.ok(e.rows[0].snapshotServerRef);
  }
});

test('account and epoch changes during ST save cannot report successful archival or mutate the new session',async t=>{
  for(const mode of ['account','epoch']){
    const e=await recipeClientFixture(t),original=structuredClone(e.rows[0]),a=entry(e);
    a.c.saveMetadata=async()=>{await e.save();if(mode==='account')e.account='st-user:bob';else a.c.storyboardSnapshotEpoch++;};
    assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);assert.deepEqual(e.rows[0],original);assert.equal(a.c.storyboardSnapshotArchiveBusy,0);
  }
});

test('a newer inline edit or new reference during failed save is never overwritten by archival rollback',async t=>{
  for(const mode of ['inline','reference']){
    const e=await recipeClientFixture(t),a=entry(e),newer=recipe('newer edit'),newRef={id:'newer-operation'};
    a.c.saveMetadata=async()=>{if(mode==='inline')e.rows[0].snapshot=newer;else e.rows[0].snapshotServerRef=newRef;throw Error('late failed save');};
    assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);
    if(mode==='inline')assert.equal(e.rows[0].snapshot,newer);else {assert.equal(e.rows[0].snapshotServerRef,newRef);assert.equal(e.rows[0].snapshot,undefined);}
  }
});

test('identity-only post-install guard is not content proof and still rejects account changes',async t=>{
  const e=await recipeClientFixture(t),client=e.client();t.after(()=>client.close());e.rows[0].snapshot.prompt='changed by caller';
  assert.equal(await client.guardIdentity(),true);await assert.rejects(client.guard(),/已变化/);assert.equal(e.calls.length,0);
  e.account='st-user:bob';await assert.rejects(client.guardIdentity(),/账户已切换/);
});

test('actual late local writes after account/source changes cannot publish refs or discard inline',async t=>{
  const e=await recipeClientFixture(t),a=entry(e);
  const put=a.c.blobStore.putStoryboardSnapshots;a.c.blobStore.putStoryboardSnapshots=async rows=>{const result=await put(rows);e.account='st-user:bob';return result;};
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);assert.ok(e.rows[0].snapshot);assert.equal(e.rows[0].snapshotServerRef,undefined);assert.equal(a.saves,0);
});

test('actual server read failures cannot silently fall back to legacy cache, logs or current settings',async t=>{
  const e=await recipeClientFixture(t),a=entry(e);await a.c.storyboardArchiveGallerySnapshots();
  const b=entry(e,{fetchImpl:async()=>new Response('offline',{status:503})});b.local.set(e.rows[0].snapshotRef,{snapshot:recipe('wrong')});
  b.c.blobStore.getStoryboardSnapshots=()=>assert.fail('server failure must not borrow a local original');
  await assert.rejects(b.c.storyboardReadSnapshotForRecord(e.rows[0]));assert.equal(b.c.storyboardSnapshotForRecord(e.rows[0]),null);
});

test('generation details distinguish saved server references without claiming readability',()=>{
  const projected=projectChatGalleryDetails({id:'a',createdAt:0,snapshotServerRef:{version:1}});
  assert.equal(projected.generation.recipeState,'server-reference');
  assert.equal(projectChatGalleryDetails({id:'a',createdAt:0,snapshotServerRef:{},recipeUnavailable:true}).generation.recipeState,'unavailable');
  assert.equal(projectChatGalleryDetails({id:'a',createdAt:0,snapshotServerRef:{},snapshot:{}}).generation.recipeState,'inline');
});

test('bundle configuration refuses pointer-only imports and discards source-server pointers when full recipes travel',async()=>{
  const settings=createStoryboardDefaults(),chat={storyboardImages:[]},configuration=createStoryboardBundleConfiguration({namespace:'st-user:alice',chatKey:'chat',settings,chat,
    messages:()=>[],guard:async()=>{},isCurrent:()=>true,persist:async()=>{},journal:{prepareMutation:async row=>row,updateMutation:async()=>{}}});
  const id='imported',raw={id,source:'novel',snapshotServerRef:{id:'OTHER-SERVER'},snapshotRef:'OTHER-DEVICE'},
    input={fingerprint:'a'.repeat(64),settings:{},chat:{images:[raw],collections:[]},imageUrls:{[id]:'/user/images/Qianmu-Storyboards/import-'+'a'.repeat(64)+'.png'}};
  await assert.rejects(configuration.preview(input),/缺少原始配置/);assert.deepEqual(chat.storyboardImages,[]);
  raw.snapshot={...recipe(),source:'novel'};
  const preview=await configuration.preview(input);
  await configuration.apply({...input,expectedDigest:preview.digest});
  assert.equal(chat.storyboardImages[0].snapshotServerRef,undefined);assert.equal(chat.storyboardImages[0].snapshotRef,undefined);
  assert.ok(chat.storyboardImages[0].snapshot);assert.equal(raw.snapshotServerRef.id,'OTHER-SERVER');
});

test('batch client negotiates read-only capabilities and sends only exact selectors with same-origin credentials',async t=>{
  const e=await recipeClientFixture(t),client=e.client();t.after(()=>client.close());
  assert.equal(e.calls.length,0);assert.equal(await client.supportsBatch(),true);const result=await client.preserveBatch(e.rows);
  assert.equal(result.proof,'durable-recipe-batch');assert.equal(result.canPrune,false);
  assert.deepEqual(Object.keys(e.calls[0].body).sort(),['expectedAccount','version']);
  const call=e.calls[1];assert.equal(call.credentials,'same-origin');assert.equal(call.redirect,'error');assert.equal(call.cache,'no-store');
  assert.deepEqual(Object.keys(call.body).sort(),['expectedAccount','gallerySha256','selections','target','version']);
  assert.equal(call.headers['X-CSRF-Token'],'fixture-only');assert.equal(call.headers.Authorization,undefined);
  assert.doesNotMatch(JSON.stringify(call.body),/snapshot|original|workflow|parameters/);assert.deepEqual(e.rows[0].snapshot,recipe());
});
test('only capability 404/405 means unsupported; auth, server, shape, account and redirect failures never downgrade',async t=>{
  const e=await recipeClientFixture(t);
  for(const status of [404,405]){const client=e.client({fetchImpl:async()=>new Response('old',{status})});assert.equal(await client.supportsBatch(),false);client.close();}
  const valid=await e.service.batchCapabilities(e.req,{version:1,expectedAccount:'st-user:'+Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('alice'))).toString('hex')});
  const cases=[...[401,403,409,429,500,503].map(status=>()=>Response.json({ok:false},{status})),
    ()=>new Response('<html>',{headers:{'Content-Type':'text/html'}}),()=>Response.json({...valid,maxRecords:9}),
    ()=>Response.json({...valid,expectedAccount:'st-user:'+'0'.repeat(64)}),()=>Response.json({...valid,canPrune:true}),
    ()=>{const response=Response.json(valid);Object.defineProperty(response,'redirected',{value:true});return response;}];
  for(const make of cases){let calls=0;const client=e.client({fetchImpl:async()=>{calls++;return make();}});await assert.rejects(client.supportsBatch());assert.equal(calls,1);client.close();}
  const client=e.client({fetchImpl:async()=>{e.account='st-user:bob';return new Response('old',{status:404});}});await assert.rejects(client.supportsBatch(),/账户/);client.close();
});
test('batch invalid or non-source selections reject before any network request',async t=>{
  const e=await recipeClientFixture(t),client=e.client();t.after(()=>client.close());
  const getter={...e.rows[0]};let invoked=0;Object.defineProperty(getter,'future',{enumerable:true,get(){invoked++;return 1;}});
  for(const rows of [[],new Array(2),Array(9).fill(e.rows[0]),[e.rows[0],e.rows[0]],[{...e.rows[0],createdAt:99}],
    [{...e.rows[0],id:'missing'}],[getter],Object.assign([e.rows[0]],{extra:true})])await assert.rejects(client.preserveBatch(rows));
  assert.equal(e.calls.length,0);assert.equal(invoked,0);
});
test('batch rejects partial/reordered/wrong-source receipts without retrying another route or changing originals',async t=>{
  const e=await recipeClientFixture(t);e.rows.push({...structuredClone(e.rows[0]),id:'second',createdAt:2});await e.save();const before=structuredClone(e.rows);
  for(const change of [value=>value.records.pop(),value=>value.records.reverse(),value=>{value.canPrune=true;},
    value=>{value.expectedAccount='st-user:'+'0'.repeat(64);},value=>{value.target.chatId='other';},
    value=>{value.selections[0].createdAt++;},value=>{value.gallerySha256='0'.repeat(64);}]){
    const previous=e.calls.length,client=e.client({fetchImpl:async(url,options)=>{const value=await (await e.fetch(url,options)).json();change(value);return Response.json(value);}});
    await assert.rejects(client.preserveBatch(e.rows));client.close();assert.equal(e.calls.length,previous+1);assert.ok(e.calls.at(-1).url.endsWith('/preserve-batch'));assert.deepEqual(e.rows,before);
  }
});
test('batch full-source checks include unselected changes before dispatch and while a response is delayed',async t=>{
  const e=await recipeClientFixture(t);e.rows.push({id:'unselected',createdAt:2,unknown:{future:'keep'}});await e.save();
  const before=structuredClone(e.rows),client=e.client();e.rows[1].unknown.future='edit';await assert.rejects(client.preserveBatch([e.rows[0]]),/变化/);assert.equal(e.calls.length,0);client.close();e.rows=structuredClone(before);
  let entered,release;const ready=new Promise(done=>entered=done),late=e.client({fetchImpl:async(url,options)=>{const response=await e.fetch(url,options);entered();await new Promise(done=>release=done);return response;}});
  const pending=late.preserveBatch([e.rows[0]]),rejected=assert.rejects(pending,/变化/);await ready;e.rows[1].unknown.future='changed behind selection';release();await rejected;late.close();
  assert.deepEqual(e.rows[0],before[0]);assert.equal(e.calls.length,1);
});
test('close, abort, account, epoch or gallery replacement invalidates delayed batch receipts',async t=>{
  const e=await recipeClientFixture(t),original=structuredClone(e.rows);
  for(const mode of ['close','abort','account','epoch','gallery']){
    let entered,release;const ready=new Promise(done=>entered=done),controller=new AbortController();
    const client=e.client({fetchImpl:async(url,options)=>{const response=await e.fetch(url,options);entered();await new Promise(done=>release=done);return response;}});
    const pending=client.preserveBatch(e.rows,{signal:controller.signal}),rejected=assert.rejects(pending);await ready;
    if(mode==='close')client.close();if(mode==='abort')controller.abort();if(mode==='account')e.account='st-user:bob';if(mode==='epoch')e.epoch++;if(mode==='gallery')e.rows=structuredClone(e.rows);
    release();await rejected;client.close();assert.ok(e.rows[0].snapshot);e.account='st-user:alice';e.rows=structuredClone(original);
  }
});
test('batch timeout covers late headers and response streams and lower response bounds fail closed',async t=>{
  const e=await recipeClientFixture(t);let release,calls=0;
  const late=e.client({timeoutMs:100,headers:()=>new Promise(done=>release=done),fetchImpl:async()=>{calls++;return Response.json({ok:false});}});
  await assert.rejects(late.preserveBatch(e.rows),/取消|超时/);release({});await new Promise(done=>setTimeout(done,10));assert.equal(calls,0);late.close();
  for(const make of [()=>new Response(new ReadableStream({start(){}}),{headers:{'Content-Type':'application/json'}}),
    ()=>new Response('x',{headers:{'Content-Type':'application/json','Content-Length':String(65537)}}),
    ()=>new Response('x'.repeat(65537),{headers:{'Content-Type':'application/json'}}),
    ()=>new Response(new Uint8Array([0xc3,0x28]),{headers:{'Content-Type':'application/json'}})]){
    const client=e.client({timeoutMs:100,fetchImpl:async()=>make()});await assert.rejects(client.preserveBatch(e.rows));client.close();
  }
});
test('actual supported backend failure on a later batch keeps the confirmed first batch and never uses single fallback',async t=>{
  const e=await recipeClientFixture(t),base=e.rows[0];e.rows=Array.from({length:10},(_,i)=>({...structuredClone(base),id:'item-'+i,createdAt:i}));await e.save();
  const before=structuredClone(e.rows);let batches=0,singles=0;const a=entry(e,{fetchImpl:async(url,options)=>{
    if(url.endsWith('/preserve'))singles++;if(url.endsWith('/preserve-batch')&&++batches===2)return new Response('offline',{status:503});return e.fetch(url,options);
  }});
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),8);assert.equal(a.saves,1);assert.equal(a.writes,1);assert.equal(singles,0);assert.equal(batches,2);
  assert.ok(e.rows.slice(0,8).every(row=>!row.snapshot&&row.snapshotServerRef));assert.deepEqual(e.rows.slice(8),before.slice(8));
  const retry=entry(e);assert.equal(await retry.c.storyboardArchiveGallerySnapshots(),2);assert.ok(e.rows.every(row=>!row.snapshot));
});
test('actual capability failure leaves every inline original and does not become a legacy backend',async t=>{
  for(const status of [401,403,503]){
    const e=await recipeClientFixture(t),before=structuredClone(e.rows);let calls=0;
    const a=entry(e,{fetchImpl:async(url)=>{calls++;assert.ok(url.endsWith('/batch-capabilities'));return Response.json({ok:false},{status});}});
    assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);assert.equal(calls,1);assert.deepEqual(e.rows,before);assert.equal(a.writes,0);assert.equal(a.saves,0);
  }
});
test('actual advertised batch route missing or failing is not silently retried as individual writes',async t=>{
  for(const status of [404,405,503]){
    const e=await recipeClientFixture(t),before=structuredClone(e.rows);let singles=0;
    const a=entry(e,{fetchImpl:async(url,options)=>{if(url.endsWith('/preserve'))singles++;return url.endsWith('/preserve-batch')?new Response('failed',{status}):e.fetch(url,options);}});
    assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);assert.equal(singles,0);assert.deepEqual(e.rows,before);assert.equal(a.writes,0);assert.equal(a.saves,0);
  }
});
test('actual batch preflight preserves a valid prefix before an invalid recipe without uploading or deleting the bad item',async t=>{
  const e=await recipeClientFixture(t),base=e.rows[0];e.rows=Array.from({length:3},(_,i)=>({...structuredClone(base),id:'item-'+i,createdAt:i}));
  e.rows[2].snapshot.payload.apiKey='SYNTHETIC_NEVER_UPLOADED';await e.save();const last=structuredClone(e.rows[2]),a=entry(e);
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),2);assert.deepEqual(e.rows[2],last);assert.equal(a.saves,1);
  assert.deepEqual(e.calls.filter(call=>call.url.endsWith('/preserve-batch')).map(call=>call.body.selections.length),[2]);
  assert.doesNotMatch(JSON.stringify(e.calls.map(call=>call.body)),/SYNTHETIC_NEVER_UPLOADED/);
});
test('actual modern batches include metadata overhead in the UTF8 budget and preserve every large recipe',async t=>{
  const e=await recipeClientFixture(t),base=e.rows[0];e.rows=Array.from({length:3},(_,i)=>({...structuredClone(base),id:'item-'+i,createdAt:i,snapshot:{...recipe(),extra:'汉'.repeat(300000)}}));await e.save();
  const a=entry(e);assert.equal(await a.c.storyboardArchiveGallerySnapshots(),3);assert.equal(a.saves,2);assert.ok(e.rows.every(row=>!row.snapshot));
  assert.deepEqual(e.calls.filter(call=>call.url.endsWith('/preserve-batch')).map(call=>call.body.selections.length),[2,1]);
});
test('actual modern deadline elapsed during capabilities cannot start a batch or normalize/strip pending recipes',async t=>{
  const e=await recipeClientFixture(t),before=structuredClone(e.rows);let now=0;
  const a=entry(e,{fetchImpl:async(url,options)=>{const result=await e.fetch(url,options);now=16000;return result;}});a.c.Date={now:()=>now};
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);assert.deepEqual(e.rows,before);assert.equal(e.calls.length,1);
  assert.ok(e.calls[0].url.endsWith('/batch-capabilities'));assert.equal(a.writes,0);assert.equal(a.saves,0);
});
test('actual new and legacy backend paths preserve the same ten complete originals with four versus twenty source reads',async t=>{
  for(const modern of [true,false]){
    let reads=0,singles=0,batches=0;const io={...fs,async open(file,...args){if(String(file).endsWith('chat.jsonl'))reads++;return fs.open(file,...args);}};
    const e=await recipeClientFixture(t,{io}),base=e.rows[0];e.rows=Array.from({length:10},(_,i)=>({...structuredClone(base),id:'compare-'+i,createdAt:i,snapshot:recipe('original-'+i)}));
    const original=e.rows.map(row=>structuredClone(row.snapshot));await e.save();
    const a=entry(e,{fetchImpl:async(url,options)=>{
      if(url.endsWith('/preserve'))singles++;if(url.endsWith('/preserve-batch'))batches++;
      return !modern&&url.endsWith('/batch-capabilities')?new Response('old',{status:405}):e.fetch(url,options);
    }});
    assert.equal(await a.c.storyboardArchiveGallerySnapshots(),10);assert.equal(reads,modern?4:20);
    assert.equal(singles,modern?0:10);assert.equal(batches,modern?2:0);assert.equal(a.saves,2);assert.equal(a.writes,2);
    assert.deepEqual([...a.local.values()].map(row=>row.snapshot),original);assert.equal(e.rows.length,10);assert.ok(e.rows.every(row=>!row.snapshot&&row.snapshotServerRef));
  }
});

function repeatedRecipeFields(record){
  record.snapshot.compiledPrompt={prompt:'原词',future:{large:'x'.repeat(60000),keep:['',0,false,null]}};
  record.snapshot.compositionDecision={ratioId:'3:2',future:{unknown:'keep'}};
  record.compiledPrompt=structuredClone(record.snapshot.compiledPrompt);record.compositionDecision=structuredClone(record.snapshot.compositionDecision);
  record.shotSpec={id:'legacy-shot',characters:[],unknown:'do not remove'};
}
test('actual new and legacy archives remove only complete repeated fields and a fresh client reads every original byte',async t=>{
  for(const modern of [true,false]){
    const e=await recipeClientFixture(t);repeatedRecipeFields(e.rows[0]);await e.save();const original=structuredClone(e.rows[0]),hotBefore={...original};delete hotBefore.snapshot;
    const a=entry(e,{fetchImpl:(url,options)=>!modern&&url.endsWith('/batch-capabilities')?Promise.resolve(new Response('old',{status:404})):e.fetch(url,options)});
    assert.equal(await a.c.storyboardArchiveGallerySnapshots(),1);const record=e.rows[0];assert.equal(record.compiledPrompt,undefined);assert.equal(record.compositionDecision,undefined);
    assert.deepEqual(record.shotSpec,original.shotSpec);assert.ok(Buffer.byteLength(JSON.stringify(hotBefore))-Buffer.byteLength(JSON.stringify(record))>58000);
    const reader=await e.open();assert.deepEqual((await reader.read(record)).snapshot,original.snapshot);reader.close();
    const saved=JSON.parse((await fs.readFile(e.file,'utf8')).split('\n')[0]).chat_metadata.story_director_liminale.storyboardImages[0];assert.deepEqual(saved,record);
  }
});
test('actual archival preserves world provenance that previously existed only inside the inline recipe',async t=>{
  const e=await recipeClientFixture(t);repeatedRecipeFields(e.rows[0]);delete e.rows[0].shotSpec;
  e.rows[0].snapshot.productionContext={packetId:'world',eventId:'event',track:'second_camera',truthMode:'speculative',decisionId:'d',decisionStatus:'approved'};
  e.rows[0].snapshot.shotSpec={directorDecision:{decisionId:'d',status:'approved',owner:{chatKey:'chat'},source:{packetId:'world'},approval:{mode:'explicit',approvedAt:1}}};
  await e.save();const before=storyboardProductionDeliveryPolicy(e.rows[0],{target:'latest'}),decision=storyboardDirectorDecisionSnapshot(e.rows[0]);
  assert.equal(await entry(e).c.storyboardArchiveGallerySnapshots(),1);assert.equal(e.rows[0].snapshot,undefined);
  assert.deepEqual(storyboardProductionDeliveryPolicy(e.rows[0],{target:'latest'}),before);assert.deepEqual(storyboardDirectorDecisionSnapshot(e.rows[0]),decision);
  assert.equal(before.target,'gallery');assert.equal(e.rows[0].productionContext.packetId,'world');
});
test('actual failed host save restores duplicate fields and provenance additions exactly',async t=>{
  const e=await recipeClientFixture(t);repeatedRecipeFields(e.rows[0]);e.rows[0].snapshot.productionContext={packetId:'world',track:'second_camera'};await e.save();
  const before=structuredClone(e.rows),a=entry(e);a.c.saveMetadata=async()=>{throw Error('host save failed');};
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);assert.deepEqual(e.rows,before);assert.equal(Object.hasOwn(e.rows[0],'productionContext'),false);
  assert.equal((await fs.readdir(e.archive)).length,1);assert.equal(await entry(e).c.storyboardArchiveGallerySnapshots(),1);
});
test('actual failed save never overwrites a newer compiled edit while restoring its other unpublished fields',async t=>{
  const e=await recipeClientFixture(t);repeatedRecipeFields(e.rows[0]);await e.save();const original=structuredClone(e.rows[0]),a=entry(e);
  a.c.saveMetadata=async()=>{e.rows[0].compiledPrompt={newer:true};throw Error('failed');};
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);assert.deepEqual(e.rows[0].compiledPrompt,{newer:true});
  assert.deepEqual(e.rows[0].snapshot,original.snapshot);assert.deepEqual(e.rows[0].compositionDecision,original.compositionDecision);
});
test('actual unrepresentable provenance retains every original even after independent copies have been saved',async t=>{
  const e=await recipeClientFixture(t);repeatedRecipeFields(e.rows[0]);e.rows[0].productionContext={packetId:'world'};
  e.rows[0].snapshot.productionContext={packetId:'world',narrativeContext:{invalid:true}};await e.save();const before=structuredClone(e.rows),a=entry(e);
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);assert.deepEqual(e.rows,before);assert.equal(a.saves,0);assert.equal((await fs.readdir(e.archive)).length,1);
});
test('actual changed duplicate or missing original remains resident without silently borrowing payload fields',async t=>{
  const e=await recipeClientFixture(t);repeatedRecipeFields(e.rows[0]);e.rows[0].compiledPrompt.future.onlyCopy='keep';
  delete e.rows[0].snapshot.compositionDecision;await e.save();const before=structuredClone(e.rows[0]);assert.equal(await entry(e).c.storyboardArchiveGallerySnapshots(),1);
  assert.deepEqual(e.rows[0].compiledPrompt,before.compiledPrompt);assert.deepEqual(e.rows[0].compositionDecision,before.compositionDecision);
});

async function externalRecipeRows(e,count=1,size=60000){
  e.rows=Array.from({length:count},(_,i)=>({id:'external-'+i,createdAt:i+1,chatKey:'chat',source:'comfy',snapshot:recipe()}));
  for(const record of e.rows){repeatedRecipeFields(record);record.snapshot.compiledPrompt.future.large='x'.repeat(size);
    delete record.compiledPrompt;delete record.compositionDecision;}
  await e.save();const originals=e.rows.map(row=>structuredClone(row.snapshot)),refs=[],writer=e.client();
  try{for(const record of e.rows)refs.push((await writer.preserve(record)).reference);}finally{writer.close();}
  e.rows.forEach((record,i)=>{record.snapshotServerRef=refs[i];delete record.snapshot;
    record.compiledPrompt=structuredClone(originals[i].compiledPrompt);record.compositionDecision=structuredClone(originals[i].compositionDecision);});
  await e.save();e.calls.length=0;return originals;
}
async function duplicateShotRow(e,externalMode){
  const shot={id:'shot',characters:[{id:'a',name:'Original'}],future:{whole:'x'.repeat(26000),values:['',0,false,null]}};
  e.rows[0].snapshot.shotSpec=structuredClone(shot);e.rows[0].shotSpec=structuredClone(shot);await e.save();
  if(externalMode){const writer=e.client();try{e.rows[0].snapshotServerRef=(await writer.preserve(e.rows[0])).reference;}finally{writer.close();}
    delete e.rows[0].snapshot;await e.save();e.calls.length=0;}
  return shot;
}
for(const externalMode of [false,true])test(`shot-only duplicate release external=${externalMode} retains the complete original for the actual legacy consumer`,async t=>{
  const e=await recipeClientFixture(t),shot=await duplicateShotRow(e,externalMode),a=entry(e);
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),1);assert.equal(Object.hasOwn(e.rows[0],'shotSpec'),false);assert.equal(Object.hasOwn(e.rows[0],'snapshot'),false);
  const before=structuredClone(e.rows),reader=a.c.storyboardVideoDraftShotReader({source:{recordId:e.rows[0].id}});
  assert.deepEqual(await reader.read(),shot);assert.deepEqual(e.rows,before);assert.equal(a.saves,1);assert.equal(a.writes,1);
  const calls=e.calls.length;assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);assert.equal(e.calls.length,calls);
});
for(const externalMode of [false,true])test(`failed host save restores the complete shot duplicate external=${externalMode}, then retries`,async t=>{
  const e=await recipeClientFixture(t);await duplicateShotRow(e,externalMode);const before=structuredClone(e.rows),a=entry(e);
  a.c.saveMetadata=async()=>{throw Error('save failed');};assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);assert.deepEqual(e.rows,before);
  a.c.saveMetadata=()=>e.save();assert.equal(await a.c.storyboardArchiveGallerySnapshots(),1);assert.equal(e.rows[0].shotSpec,undefined);
});
test('unchanged unique remaining fields are inspected once without repeated server reads or host writes',async t=>{
  const e=await recipeClientFixture(t);await externalRecipeRows(e);e.rows[0].compiledPrompt.onlyCopy=true;e.rows[0].compositionDecision.onlyCopy=true;await e.save();
  const a=entry(e),before=structuredClone(e.rows);for(let i=0;i<3;i++)assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);
  assert.equal(e.calls.length,1);assert.equal(a.saves,0);assert.equal(a.writes,0);assert.deepEqual(e.rows,before);
});
for(const mode of ['edit','replacement','epoch','reference'])test(`housekeeping memo rechecks changed ${mode} and never suppresses actual original reads`,async t=>{
  const e=await recipeClientFixture(t);await externalRecipeRows(e);const a=entry(e);
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),1);assert.equal(e.calls.length,1);
  if(mode==='edit')e.rows[0].shotSpec.onlyCopy='new';
  if(mode==='replacement')e.rows[0]=structuredClone(e.rows[0]);
  if(mode==='epoch')a.c.storyboardSnapshotEpoch++;
  if(mode==='reference'){const writer=e.client(),old=await writer.read(e.rows[0]);old.snapshot.prompt='new original revision';e.rows[0].snapshot=old.snapshot;await e.save();writer.close();
    const next=e.client();e.rows[0].snapshotServerRef=(await next.preserve(e.rows[0])).reference;next.close();delete e.rows[0].snapshot;}
  await e.save();const calls=e.calls.length;assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);assert.equal(e.calls.length,calls+1);
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);assert.equal(e.calls.length,calls+1);
  const reader=await e.open();await reader.read(e.rows[0]);reader.close();assert.equal(e.calls.length,calls+2);
});
test('edits made during a successful host save are not marked inspected',async t=>{
  const e=await recipeClientFixture(t),originals=await externalRecipeRows(e),a=entry(e);let saves=0;
  a.c.saveMetadata=async()=>{if(++saves===1)e.rows[0].compiledPrompt=structuredClone(originals[0].compiledPrompt);await e.save();};
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),1);assert.ok(e.rows[0].compiledPrompt);
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),1);assert.equal(e.rows[0].compiledPrompt,undefined);assert.equal(e.calls.length,2);
});
test('a failed server inspection is retried instead of entering the housekeeping memo',async t=>{
  const e=await recipeClientFixture(t);await externalRecipeRows(e);let fail=true,reads=0;
  const a=entry(e,{fetchImpl:(url,options)=>{if(url.endsWith('/read')){reads++;if(fail)return Promise.resolve(new Response('offline',{status:503}));}return e.fetch(url,options);}});
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);fail=false;assert.equal(await a.c.storyboardArchiveGallerySnapshots(),1);assert.equal(reads,2);
});
test('actual external cleanup reads only selected server recipes in bounded batches and never rewrites original files',async t=>{
  const e=await recipeClientFixture(t),originals=await externalRecipeRows(e,10),refs=e.rows.map(row=>structuredClone(row.snapshotServerRef));
  const files=await Promise.all(refs.map(ref=>fs.readFile(e.archive+'/'+ref.id+'.json'))),a=entry(e);
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),10);assert.equal(a.saves,2);assert.equal(a.writes,2);
  assert.ok(e.calls.every(call=>call.url.endsWith('/read')));assert.equal(e.calls.length,10);
  assert.ok(e.rows.every(row=>!Object.hasOwn(row,'snapshot')&&!row.compiledPrompt&&!row.compositionDecision&&row.shotSpec));
  assert.deepEqual(e.rows.map(row=>row.snapshotServerRef),refs);assert.deepEqual([...a.local.values()].map(row=>row.snapshot),originals);
  const fresh=await e.open();for(let i=0;i<10;i++)assert.deepEqual((await fresh.read(e.rows[i])).snapshot,originals[i]);fresh.close();
  assert.deepEqual(await Promise.all(refs.map(ref=>fs.readFile(e.archive+'/'+ref.id+'.json'))),files);assert.equal((await fs.readdir(e.archive)).length,10);
  const calls=e.calls.length;assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);assert.equal(e.calls.length,calls);
});
test('external recipe batches obey immutable envelope byte sizes before fetching their bodies',async t=>{
  const e=await recipeClientFixture(t);await externalRecipeRows(e,3,800000);const a=entry(e),counts=[],put=a.c.blobStore.putStoryboardSnapshots;
  a.c.blobStore.putStoryboardSnapshots=async(records,options)=>{counts.push(records.length);return put(records,options);};
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),3);assert.deepEqual(counts,[2,1]);assert.equal(a.saves,2);assert.equal(e.calls.length,3);
});
test('external cleanup skips local-only, unavailable, explicit null inline and already light records without networking',async t=>{
  const e=await recipeClientFixture(t);await externalRecipeRows(e,4);
  delete e.rows[0].snapshotServerRef;e.rows[0].snapshotRef='unscoped-old-cache';e.rows[1].recipeUnavailable=true;e.rows[2].snapshot=null;
  delete e.rows[3].compiledPrompt;delete e.rows[3].compositionDecision;delete e.rows[3].shotSpec;await e.save();const before=structuredClone(e.rows),a=entry(e);
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);assert.deepEqual(e.rows,before);assert.equal(e.calls.length,0);assert.equal(a.writes,0);assert.equal(a.saves,0);
});
test('differing external copies are not silently discarded and do not cause no-op host writes',async t=>{
  const e=await recipeClientFixture(t);await externalRecipeRows(e);e.rows[0].compiledPrompt.onlyCopy='keep';e.rows[0].compositionDecision.onlyCopy='keep';await e.save();
  const before=structuredClone(e.rows),a=entry(e);assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);assert.deepEqual(e.rows,before);
  assert.equal(a.writes,0);assert.equal(a.saves,0);assert.equal(e.calls.length,1);
});
test('old external world recipes restore equivalent missing light metadata while originals stay external',async t=>{
  const e=await recipeClientFixture(t);repeatedRecipeFields(e.rows[0]);delete e.rows[0].shotSpec;
  e.rows[0].snapshot.productionContext={packetId:'world',track:'second_camera',truthMode:'speculative'};
  e.rows[0].snapshot.shotSpec={directorDecision:{decisionId:'d',status:'approved',owner:{chatKey:'chat'},source:{packetId:'world'},approval:{mode:'explicit',approvedAt:1}}};
  const policy=storyboardProductionDeliveryPolicy(e.rows[0],{target:'latest'}),decision=storyboardDirectorDecisionSnapshot(e.rows[0]);await e.save();
  const writer=e.client(),ref=(await writer.preserve(e.rows[0])).reference;writer.close();e.rows[0].snapshotServerRef=ref;delete e.rows[0].snapshot;await e.save();
  const a=entry(e);assert.equal(await a.c.storyboardArchiveGallerySnapshots(),1);assert.equal(Object.hasOwn(e.rows[0],'snapshot'),false);
  assert.deepEqual(storyboardProductionDeliveryPolicy(e.rows[0],{target:'latest'}),policy);assert.deepEqual(storyboardDirectorDecisionSnapshot(e.rows[0]),decision);
  assert.equal(e.rows[0].productionContext.packetId,'world');assert.deepEqual(e.rows[0].snapshotServerRef,ref);
});
test('external host save failure restores exact absent metadata state without hydrating the complete recipe',async t=>{
  const e=await recipeClientFixture(t);await externalRecipeRows(e);const before=structuredClone(e.rows),a=entry(e);
  a.c.saveMetadata=async()=>{throw Error('save failed');};assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);assert.deepEqual(e.rows,before);
  assert.equal(Object.hasOwn(e.rows[0],'snapshot'),false);assert.equal(Object.hasOwn(e.rows[0],'snapshotRef'),false);
  assert.equal(await entry(e).c.storyboardArchiveGallerySnapshots(),1);assert.equal((await fs.readdir(e.archive)).length,1);
});
test('external rollback preserves a new field edit or a newer inline recipe written during failed save',async t=>{
  for(const inline of [false,true]){
    const e=await recipeClientFixture(t);await externalRecipeRows(e);const a=entry(e),before=structuredClone(e.rows[0]);
    a.c.saveMetadata=async()=>{e.rows[0].compiledPrompt={newer:true};if(inline){e.rows[0].snapshot=recipe('newer');delete e.rows[0].snapshotServerRef;}throw Error('failed');};
    assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);assert.deepEqual(e.rows[0].compiledPrompt,{newer:true});
    if(inline){assert.equal(e.rows[0].snapshot.prompt,'newer');assert.equal(e.rows[0].snapshotServerRef,undefined);}
    else{assert.deepEqual(e.rows[0].compositionDecision,before.compositionDecision);assert.equal(e.rows[0].snapshot,undefined);}
  }
});
test('changed accounts, records and host scopes invalidate external read or local-write results before host mutation',async t=>{
  for(const stage of ['read','local'])for(const mode of ['account','epoch','record']){
    const e=await recipeClientFixture(t);await externalRecipeRows(e);const original=e.rows[0],before=structuredClone(original);let changed=false;
    const mutate=()=>{if(changed)return;changed=true;if(mode==='account')e.account='st-user:bob';if(mode==='epoch'){e.epoch++;a.c.storyboardSnapshotEpoch++;}if(mode==='record')e.rows=[structuredClone(original)];};
    const a=entry(e,stage==='read'?{fetchImpl:async(url,options)=>{const result=await e.fetch(url,options);mutate();return result;}}:{});
    if(stage==='local'){const put=a.c.blobStore.putStoryboardSnapshots;a.c.blobStore.putStoryboardSnapshots=async(...args)=>{const result=await put(...args);mutate();return result;};}
    assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0,stage+':'+mode);assert.deepEqual(original,before);assert.equal(a.saves,0);
  }
});
test('missing backend or corrupted external originals do not release fields or borrow local fallback',async t=>{
  for(const mode of ['backend','corrupt']){
    const e=await recipeClientFixture(t);await externalRecipeRows(e);const before=structuredClone(e.rows);
    if(mode==='corrupt')await fs.writeFile(e.archive+'/'+e.rows[0].snapshotServerRef.id+'.json','corrupt fixture');
    const a=entry(e,mode==='backend'?{fetchImpl:async()=>new Response('old',{status:404})}:{});
    a.c.blobStore.getStoryboardSnapshots=()=>assert.fail('not a server proof');assert.equal(await a.c.storyboardArchiveGallerySnapshots(),0);
    assert.deepEqual(e.rows,before);assert.equal(a.saves,0);assert.equal(a.writes,0);
  }
});
test('same-gallery external passes serialize and do not re-read already released records',async t=>{
  const e=await recipeClientFixture(t);await externalRecipeRows(e,2);const a=entry(e);
  assert.deepEqual(await Promise.all([a.c.storyboardArchiveGallerySnapshots(),a.c.storyboardArchiveGallerySnapshots()]),[2,0]);
  assert.equal(e.calls.length,2);assert.equal(a.saves,1);assert.equal(a.writes,1);
});
test('mixed inline and external recipes share the original lane and commit independently without overwriting server references',async t=>{
  const e=await recipeClientFixture(t),original=await externalRecipeRows(e),ref=structuredClone(e.rows[0].snapshotServerRef);
  e.rows.push({id:'new-inline',createdAt:2,chatKey:'chat',snapshot:recipe('new')});await e.save();const a=entry(e);
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),2);assert.equal(a.saves,2);assert.deepEqual(e.rows[0].snapshotServerRef,ref);
  const fresh=await e.open();assert.deepEqual((await fresh.read(e.rows[0])).snapshot,original[0]);assert.equal((await fresh.read(e.rows[1])).snapshot.prompt,'new');fresh.close();
});
test('external failure does not roll back an already confirmed inline batch',async t=>{
  const e=await recipeClientFixture(t);await externalRecipeRows(e);const before=structuredClone(e.rows[0]);
  e.rows.push({id:'new-inline',createdAt:2,chatKey:'chat',snapshot:recipe('new')});await e.save();
  const a=entry(e,{fetchImpl:(url,options)=>url.endsWith('/read')?Promise.resolve(new Response('offline',{status:503})):e.fetch(url,options)});
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),1);assert.equal(e.rows[1].snapshot,undefined);assert.ok(e.rows[1].snapshotServerRef);assert.deepEqual(e.rows[0],before);
});
test('external cleanup shares the 15-second pass deadline and leaves unread originals for a later event',async t=>{
  const e=await recipeClientFixture(t);await externalRecipeRows(e,3);let now=0;const before=structuredClone(e.rows);
  const a=entry(e,{fetchImpl:async(url,options)=>{const result=await e.fetch(url,options);now+=16000;return result;}});a.c.Date={now:()=>now};
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),1);assert.equal(e.calls.length,1);assert.deepEqual(e.rows.slice(1),before.slice(1));
  assert.equal(await entry(e).c.storyboardArchiveGallerySnapshots(),2);assert.ok(e.rows.every(row=>!row.compiledPrompt));
});
test('a failed later external host save retains the committed prefix and restores only its own batch',async t=>{
  const e=await recipeClientFixture(t);await externalRecipeRows(e,10);const before=structuredClone(e.rows),a=entry(e);let saves=0;
  a.c.saveMetadata=async()=>{if(++saves===2)throw Error('second host save failed');await e.save();};
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),8);assert.ok(e.rows.slice(0,8).every(row=>!row.compiledPrompt));assert.deepEqual(e.rows.slice(8),before.slice(8));
  assert.equal(await entry(e).c.storyboardArchiveGallerySnapshots(),2);assert.ok(e.rows.every(row=>!row.compiledPrompt));
});
test('admission cancellation after a confirmed external batch reports the preserved prefix accurately',async t=>{
  const e=await recipeClientFixture(t);await externalRecipeRows(e,10);const before=structuredClone(e.rows),a=entry(e);let checks=0;
  a.c.storyboardPackageArchiveAllowed=async()=>{if(++checks===3)throw Error('new host activity');return true;};
  assert.equal(await a.c.storyboardArchiveGallerySnapshots(),8);assert.equal(e.calls.length,8);assert.ok(e.rows.slice(0,8).every(row=>!row.compiledPrompt));
  assert.deepEqual(e.rows.slice(8),before.slice(8));assert.equal(a.saves,1);
});
test('actual legacy shot consumer reads a complete archived shot on demand without rehydrating gallery records',async t=>{
  const e=await recipeClientFixture(t),shot={id:'shot',characters:[{id:'a',name:'Original'}],future:{whole:'x'.repeat(26000),keep:['',0,false,null]}};
  e.rows[0].snapshot.shotSpec=shot;await e.save();const a=entry(e);assert.equal(await a.c.storyboardArchiveGallerySnapshots(),1);
  const before=structuredClone(e.rows),calls=e.calls.length,reader=a.c.storyboardVideoDraftShotReader({source:{recordId:e.rows[0].id}});
  assert.equal(e.calls.length,calls);assert.deepEqual(await reader.read(),shot);assert.equal(e.calls.length,calls+1);assert.equal(e.calls.at(-1).url.endsWith('/read'),true);
  assert.deepEqual(e.rows,before);assert.equal(e.rows[0].shotSpec,undefined);assert.equal(e.rows[0].snapshot,undefined);assert.equal(a.saves,1);
});
test('actual archived shot read failure does not borrow a newer plan or mutate the old image',async t=>{
  const e=await recipeClientFixture(t);e.rows[0].snapshot.shotSpec={id:'original'};await e.save();await entry(e).c.storyboardArchiveGallerySnapshots();
  const before=structuredClone(e.rows),a=entry(e,{fetchImpl:async()=>new Response('offline',{status:503})});
  a.c.storyboardState=()=>assert.fail('must not borrow the current plan');
  await assert.rejects(a.c.storyboardVideoDraftShotReader({source:{recordId:e.rows[0].id}}).read());assert.deepEqual(e.rows,before);assert.equal(a.saves,0);
});
