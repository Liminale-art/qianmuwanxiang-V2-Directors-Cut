import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture as sourceFixture, namespace, chatKey, file, data } from './fixtures/storyboard-bundle.mjs';
import { createStoryboardBundleRestoreSession } from '../features/storyboard/qianmu-storyboard-bundle-restore.js';
import { createStoryboardBundleConfiguration } from '../features/storyboard/qianmu-storyboard-bundle-configuration.js';
import { planComfyLibraryRestore, comfyLibraryBackupDigest as digest } from '../features/comfy/qianmu-comfy-library-backup.js';
import { planComfyPoolRestore } from '../features/comfy/qianmu-comfy-pool-backup.js';
import { planCharacterLibraryRestore } from '../features/character/qianmu-character-library-backup.js';
import { validateResourceRestoreCheckpoint } from '../features/storyboard/qianmu-storyboard-package-journal.js';
import { createStoryboardDefaults } from '../features/storyboard/qianmu-storyboard.js';
import { vibeDigest } from '../features/vibe/qianmu-vibe-file.js';
import { randomUUID, createHash } from 'node:crypto';
import { hashText } from '../qianmu-storyboard-utils.js';
import { captureStoryboardChatEvidence } from '../features/storyboard/qianmu-storyboard-chat-evidence.js';
import { captureStoryboardSubjectEvidence } from '../features/storyboard/qianmu-storyboard-subject-evidence.js';
import {aliasFixture,targetKey as aliasTargetKey} from './fixtures/storyboard-user-aliases.mjs';
import {inspectStoryboardSubjectMapReview} from '../features/storyboard/qianmu-storyboard-subject-map.js';
import {mappingReceiptsFixture} from './fixtures/storyboard-mapping-receipts.mjs';
import {mappingHead,mappingBytes} from '../features/storyboard/qianmu-storyboard-mapping-contract.js';
import {memoryCarrierStore} from './fixtures/bundle-carriers.mjs';
import {characterNativeFixture} from './helpers/character-native-fixture.mjs';
import {mappingLegacyFixture} from './helpers/mapping-legacy-fixture.mjs';
import {createNativeMappingJournal} from '../features/mapping/qianmu-mapping-journal-native.js';
import {createNativeResourceJournal} from '../features/journal/qianmu-resource-journal-native.js';
import {createNativeMutationJournal} from '../features/journal/qianmu-mutation-journal-native.js';
import {carrierLegacyFixture} from './helpers/carrier-legacy-fixture.mjs';
import {createNativeBundleCarrierStore} from '../features/storyboard-bundle/qianmu-bundle-carrier-native-store.js';
import {emptyCharacterSources,characterSourceLibrary} from '../features/character/qianmu-character-source-backup.js';

const clone = structuredClone;
async function fixture({ legacy = false, sourceIdentity = null, chatEvidence = false, subjectEvidence = false, sourceAliases = false, history = false, carriers=false,characterSources=null,nativeCharacters=null,nativeJournal=null, sourceText = 'original text', missingAnchor = false } = {}) {
  const source = await sourceFixture(); source.config.chat.images[0].source = 'novel'; source.config.chat.images[0].floor = 0;
  source.config.chat.images[0].paragraphAnchor = { floor: 0 };
  if (!missingAnchor) source.config.chat.images[0].messageHash = hashText(sourceText);
  if (legacy) {
    source.config.settings.vibeLibrary = [{ id: 'legacy', name: 'Old Vibe', previewUrl: '/user/images/legacy.png', strength: 0, informationExtracted: 0 }];
    source.options.legacyFetch = async () => new Response(Buffer.from(data, 'base64'));
  }
  source.options.source = sourceIdentity;
  if(characterSources)source.options.characterStore.backupSources=async()=>clone(characterSources);
  let subjectRows = [{ category: 'char', subjectKey: 'char:alice.png', state: 'present', profile: { name: 'Alice', description: 'original character' } }];
  if (subjectEvidence) { source.options.subjectEvidence = await captureStoryboardSubjectEvidence(subjectRows); source.sources.characters.bindings[0].archiveId = 'alice'; }
  if(sourceAliases){source.sources.characters={...aliasFixture({extra:26}),namespace};subjectRows=[...new Set(source.sources.characters.bindings.map(row=>row.subjectKey))].map(subjectKey=>({category:'user',subjectKey,state:'present',profile:{name:'Player',description:'source persona'}}));source.options.subjectEvidence=await captureStoryboardSubjectEvidence(subjectRows);}
  if (chatEvidence) source.options.chatEvidence = await captureStoryboardChatEvidence([{ mes: sourceText, is_user: false, swipe_id: 0 }], chatKey);
  const historyRows=history?await mappingReceiptsFixture({namespace}):[];
  if(history)source.options.journal={listMappingHeads:async()=>historyRows.map(row=>row.head),loadMappingReceipt:async(_ns,kind,id)=>historyRows.find(row=>row.kind===kind&&row.head.digest===id).receipt};
  source.options.storyboard = file(source.config); const built = await source.build();
  const e = { active: true, events: [], files: new Map(), records: new Map(), mutation: null, settings: createStoryboardDefaults(), chat: {},
    messages: [{ mes: sourceText, is_user: false, swipe_id: 0 }], subjectRows, locals: clone(source.sources), vibes: false, configChanges: 0, mappings: new Map(), subjectMaps:new Map() };
  e.locals.workflows.workflows = []; e.locals.pools.pools = [];
  e.locals.characters.archives = []; e.locals.characters.bindings = []; e.locals.characters.usage = { count: 0, bytes: 0, bindings: 0 };
  const options = { namespace, chatKey, file: built.file, guard: async () => { if (!e.active) throw Error('inactive'); }, isCurrent: () => e.active,
    ...(sourceIdentity ? { sourceIdentity: { inspect: async () => clone(sourceIdentity) } } : {}),
    locks: { request: async (name, settings, fn) => { e.events.push(`lock:${name}`); return fn(e.lockUnavailable ? null : {}); } } };
  const store = key => ({ backup: async () => clone(e.locals[key]), usage: async () => ({ limit: e.limits?.[key] || (key === 'pools' ? 16 : 64) * 1024 * 1024 }),
    restoreBackup: async (ns, input, approved) => {
      assert.equal(ns, namespace); assert.equal(approved.confirmed, true); assert.equal(await digest(e.locals[key]), approved.expectedDigest);
      if (e.failAt === key) throw Error('synthetic failure');
      if (key === 'characters') e.locals[key] = planCharacterLibraryRestore(e.locals[key], input, approved).value;
      else {
        const plan = (key === 'pools' ? planComfyPoolRestore : planComfyLibraryRestore)(e.locals[key], input), rows = new Map(e.locals[key][key].map(row => [row.head.id, row]));
        for (const row of plan.writes) rows.set(row.head.id, { head: row.head, versions: [...(rows.get(row.head.id)?.versions || []), ...row.versions] });
        e.locals[key][key] = [...rows.values()].sort((a, b) => a.head.id.localeCompare(b.head.id));
      }
      e.events.push(key); if (e.afterStore) await e.afterStore(key); return {};
    } });
  options.workflowStore = store('workflows'); options.poolStore = store('pools'); options.characterStore = nativeCharacters||store('characters');
  options.images = { inspect: async receipt => ({ receipt: clone(receipt), state: receipt.url === e.conflict ? 'conflict' : e.files.has(receipt.url) ? 'present' : 'missing' }),
    restore: async (receipt, encoded, approved) => {
      assert.equal(approved.confirmed, true); assert.equal(encoded, data); assert.equal((await options.journal.loadResource(namespace,'bundle')).phase, 'originals'); assert.equal(e.files.has(receipt.url), false);
      e.files.set(receipt.url, data); e.events.push('image'); if (e.afterImage) await e.afterImage(); return { state: 'created', receipt: clone(receipt) };
    } };
  options.vibeStage = { inspect: async () => ({ fileHash: await vibeDigest(new Uint8Array(await source.options.storyboard.arrayBuffer())), localHash: await digest(e.vibes), fits: !e.vibeFull, missing: e.vibes ? 0 : 1, rows: [], namespace }),
    stage: async (_file, proof, confirmed) => { assert.equal(confirmed, true); assert.equal(proof.localHash, await digest(e.vibes)); if (e.failAt === 'vibes') throw Error('synthetic vibe failure'); e.vibes = true; e.events.push('vibes'); } };
  options.journal = {
    close(){},
    listMappingHeads:async()=>[...[...e.mappings.values()].map(row=>mappingHead('environment',row)),...[...e.subjectMaps.values()].map(row=>mappingHead('subjects',row))],
    loadMappingReceipt:async(_ns,kind,id)=>clone((kind==='environment'?e.mappings:e.subjectMaps).get(id)||null),
    importMappingReceipt:async(row,{head,confirmed})=>{assert.equal(confirmed,true);const store=head.kind==='environment'?e.mappings:e.subjectMaps;
      if(e.failAt==='history'||e.historyFailAfter===e.events.filter(item=>item==='history').length)throw Error('synthetic receipt failure');
      const current=store.get(row.review.digest);if(current)assert.deepEqual(current,row);else{store.set(row.review.digest,clone(row));e.events.push('history');}
      if(e.afterHistory)await e.afterHistory();return clone(row);
    },
    loadSubjectMap:async(_ns,id)=>clone(e.subjectMaps.get(id)||null),
    inspectSubjectMap:async review=>({receipt:clone(e.subjectMaps.get(review.digest)||null),fits:!e.subjectMapFull}),
    prepareSubjectMap:async(review,approved)=>{assert.equal(approved.confirmed,true);if(e.failAt==='subjectMap')throw Error('synthetic subject map failure');const bytes=mappingBytes(review),row=e.subjectMaps.get(review.digest)||{key:JSON.stringify([namespace,review.digest,bytes]),namespace,review:clone(review),bytes,createdAt:1};e.subjectMaps.set(review.digest,row);e.events.push('subjectMap');return clone(row);},
    inspectEnvironmentMap: async review => ({receipt:clone(e.mappings.get(review.digest)||null),fits:!e.mappingFull}),
    prepareEnvironmentMap: async (review,approved) => {assert.equal(approved.confirmed,true);if(e.failAt==='mapping')throw Error('synthetic mapping failure');const row=e.mappings.get(review.digest)||{key:review.digest,namespace,review:clone(review),createdAt:1};e.mappings.set(review.digest,row);e.events.push('mapping');return clone(row);},
    loadResource: async (_ns, kind = 'characters') => clone(e.records.get(kind) || null),
    prepareResource: async (descriptor, approved) => { assert.equal(approved.confirmed, true); assert.deepEqual(approved.previous, e.records.get(descriptor.kind) || null);
      if (e.failAt === 'journal') throw Error('synthetic journal failure');
      const row = validateResourceRestoreCheckpoint({ ...clone(descriptor), key: JSON.stringify([namespace, descriptor.kind]), version: 1, phase: 'prepared', revision: (approved.previous?.revision || 0) + 1, createdAt: 1, updatedAt: 1 });
      e.records.set(row.kind, row); e.events.push('prepared'); return clone(row); },
    updateResource: async (previous, phase) => { assert.deepEqual(previous, e.records.get(previous.kind)); const row = validateResourceRestoreCheckpoint({ ...previous, phase, revision: previous.revision + 1 }); e.records.set(row.kind, row); e.events.push(`phase:${phase}`); return clone(row); },
    loadMutation: async () => clone(e.mutation),
    prepareMutation: async row => { assert.equal(e.mutation, null); if (e.failAt === 'mutation') throw Error('synthetic mutation failure'); e.mutation = clone(row); e.events.push('mutation'); return clone(row); },
    updateMutation: async (previous, phase) => { assert.deepEqual(e.mutation, previous); e.mutation = { ...clone(previous), phase, revision: previous.revision + 1 }; return clone(e.mutation); },
  };
  if(nativeJournal)options.journal=nativeJournal(options.journal);
  options.configuration = createStoryboardBundleConfiguration({ namespace, chatKey, settings: e.settings, chat: e.chat, messages: () => e.messages,
    captureSubjects: async targets => captureStoryboardSubjectEvidence(e.subjectRows.filter(row=>targets.some(target=>target.category===row.category&&target.subjectKey===row.subjectKey))),
    journal: options.journal, guard: options.guard, isCurrent: options.isCurrent, persist: async () => { if (e.failAt === 'persist') throw Error('synthetic persist failure'); e.events.push('configuration'); } });
  if(carriers){e.carriers=memoryCarrierStore();options.carrierStore={...e.carriers.store,saveOriginal:async(...args)=>{const result=await e.carriers.store.saveOriginal(...args);e.events.push('source-raw');return result;},save:async(...args)=>{const result=await e.carriers.store.save(...args);e.events.push('source-proof');return result;}};}
  const reopen = () => createStoryboardBundleRestoreSession(options);
  return { source, built, historyRows,e, options, reopen, session: await reopen() };
}
const consent = { confirmed: true, environmentReviewed: true, bindingsReviewed: true, connectionsReviewed: true, resourcesReviewed: true };

for(const failed of [false,true])test(`full bundle configuration uses native before/after journal: ${failed?'record failure preserves live settings':'applied row readable from independent client'}`,async t=>{
  const native=await characterNativeFixture(t,{account:namespace}),journals=[];
  const wrap=legacy=>{const journal=createNativeMutationJournal({legacy,createStorage:native.createStorage});journals.push(journal);return journal;};
  t.after(()=>journals.forEach(j=>j.close()));const f=await fixture({nativeJournal:wrap});t.after(()=>f.session.close());
  const before=JSON.stringify({settings:f.e.settings,chat:f.e.chat});
  if(failed)native.hook(call=>call.request.method==='POST'?new Response('{}',{status:503}):null);
  const action=f.session.restore(await f.session.preview(),consent),fresh=wrap({loadMutation:async()=>null,close(){}});
  if(failed){await assert.rejects(action,/未全部确认/);assert.equal(JSON.stringify({settings:f.e.settings,chat:f.e.chat}),before);assert.ok(!f.e.events.includes('configuration'));
    native.hook(null);assert.equal(await fresh.loadMutation(namespace),null);
  }else{assert.equal((await action).settingsApplied,true);assert.equal((await fresh.loadMutation(namespace)).phase,'applied');assert.ok(f.e.events.includes('configuration'));}
  assert.equal(f.e.mutation,null);
});

for(const interrupted of [false,true])test(`full bundle restore persists actual native resource checkpoints: ${interrupted?'failed metadata phase stops settings, explicit reopen resumes':'all phases read by another client'}`,async t=>{
  const native=await characterNativeFixture(t,{account:namespace}),journals=[];
  const wrap=legacy=>{const journal=createNativeResourceJournal({legacy,createStorage:native.createStorage});journals.push(journal);return journal;};
  t.after(()=>journals.forEach(j=>j.close()));const f=await fixture({nativeJournal:wrap});t.after(()=>f.session.close());
  const fresh=wrap({loadResource:async()=>null,close(){}});assert.equal(await fresh.loadResource(namespace,'bundle'),null);
  if(interrupted)native.hook(call=>{if(call.request.method==='POST'){const payload=JSON.parse(Buffer.from(JSON.parse(call.request.body).data,'base64').toString());
    if(payload.value?.schema==='qianmu.resource-journal.v1'&&payload.value.row.phase==='metadata')return new Response('{}',{status:503});}});
  const action=f.session.restore(await f.session.preview(),consent);
  if(interrupted){await assert.rejects(action,/未全部确认/);assert.equal(f.e.mutation,null);assert.equal((await fresh.loadResource(namespace,'bundle')).phase,'pools');
    native.hook(null);f.session.close();f.session=await f.reopen();const before=f.e.events.filter(value=>value==='image').length;const preview=await f.session.preview();
    assert.equal(f.e.mutation,null);await f.session.restore(preview,consent);assert.equal(f.e.events.filter(value=>value==='image').length,before);
  }else assert.equal((await action).resourcesVerified,true);
  assert.equal((await fresh.loadResource(namespace,'bundle')).phase,'verified');assert.equal(f.e.mutation.phase,'applied');assert.equal(f.e.records.size,0);
});
const writes = e => e.events.filter(row => !row.startsWith('lock:'));

for(const rejected of [false,true])test(`whole coordinator preserves native old character sources: ${rejected?'failure stops current metadata and configuration':'success keeps independent old records and dependencies'}`,async t=>{
  const sample=await sourceFixture(),row=clone(sample.sources.characters.archives[0]);row.head.id='old-only';row.head.revision='old-revision';
  row.document.imagegen.reference.url='/user/images/old-only.png';row.head.bytes=new TextEncoder().encode(JSON.stringify(row.document)).byteLength;
  const library=characterSourceLibrary(namespace,[row],[]),sources={...emptyCharacterSources(namespace),sources:[{digest:await digest(library),library}]};
  const target=await characterNativeFixture(t,{account:namespace}),store=target.open(),f=await fixture({characterSources:sources,nativeCharacters:store});t.after(()=>f.session.close());
  if(rejected)target.hook(call=>{if(call.request.method==='POST'&&JSON.parse(call.request.body).name.includes('-character-import-'))return new Response('{}',{status:503});});
  const p=await f.session.preview();assert.equal(p.summary.characterSources,1);assert.ok(p.images.some(row=>row.url==='/user/images/old-only.png'));assert.equal(target.uploads,0);
  const action=f.session.restore(p,consent);
  if(rejected){await assert.rejects(action,/未全部确认/);assert.equal((await store.list(namespace)).length,0);assert.equal(f.e.mutation,null);assert.equal(f.e.records.get('bundle').phase,'metadata');
    target.hook(null);f.session.close();f.session=await f.reopen();await f.session.restore(await f.session.preview(),consent);
  }else assert.equal((await action).resourcesVerified,true);
  assert.equal(await store.load(namespace,'old-only'),null);assert.ok(await store.load(namespace,'alice'));assert.deepEqual(await target.open().backupSources(namespace),sources);assert.equal(f.e.mutation.phase,'applied');
});

for(const rejected of [false,true])test(`full resource coordinator uses native carrier storage: ${rejected?'proof failure stops all later resources':'fresh client reads complete exact sources after success'}`,async t=>{
  const f=await fixture({history:true,carriers:true});f.session.close();const storage=await characterNativeFixture(t,{account:namespace});
  const open=()=>{const store=createNativeBundleCarrierStore({legacy:carrierLegacyFixture().open(),createStorage:storage.createStorage});t.after(()=>store.close());return store;};
  f.options.carrierStore=open();const session=await f.reopen();t.after(()=>session.close());
  if(rejected)storage.hook(call=>{if(call.request.method==='POST'){const envelope=JSON.parse(Buffer.from(JSON.parse(call.request.body).data,'base64').toString());if(envelope.slot==='carrier-proof')return new Response('{}',{status:503});}});
  const action=session.restore(await session.preview(),{...consent,historyReviewed:true,carriersReviewed:true});
  if(rejected){await assert.rejects(action,/未全部确认/);assert.equal(f.e.files.size,0);assert.equal(f.e.mutation,null);assert.equal(f.e.records.get('bundle').phase,'prepared');}
  else{assert.equal((await action).resourcesVerified,true);assert.equal(f.e.mutation.phase,'applied');}
  storage.hook(null);const fresh=open(),catalog=await fresh.list(namespace);assert.equal(catalog.originals.length,4);assert.equal(catalog.heads.length,rejected?0:1);
  for(const row of catalog.originals)assert.equal(await vibeDigest(new Uint8Array(await(await fresh.loadOriginal(namespace,row.sha256)).arrayBuffer())),row.sha256);
});

for(const rejectSource of [false,true])test(`actual complete bundle coordinator with native sources ${rejectSource?'stops before images on failed variant save':'preserves existing destination receipts and restores every source'}`,async t=>{
  const f=await fixture({history:true,carriers:true});f.session.close();
  const sourceStorage=await characterNativeFixture(t,{account:namespace}),targetStorage=await characterNativeFixture(t,{account:namespace});
  const sourceJournal=createNativeMappingJournal({legacy:mappingLegacyFixture().open(),createStorage:sourceStorage.createStorage});t.after(()=>sourceJournal.close());
  for(const row of f.historyRows)await sourceJournal.importMappingReceipt(row.receipt,{head:row.head,confirmed:true});
  const source=f.historyRows[0],variant={...source.receipt,createdAt:800},variantHead=mappingHead(source.kind,variant);
  await sourceJournal.importMappingSource(variant,{head:variantHead,confirmed:true});
  f.source.options.journal=sourceJournal;
  await assert.rejects(f.source.build(),/完整来源导出模块/);
  f.source.options.carrierStore=memoryCarrierStore().store;const built=await f.source.build();f.options.file=built.file;
  assert.equal(built.summary.carriers.extraOriginalCount,1);
  const local=mappingLegacyFixture().open(),legacy={...f.options.journal,listMappingHeads:local.listMappingHeads,loadMappingReceipt:local.loadMappingReceipt,createMappingMigrationGuard:local.createMappingMigrationGuard,close:local.close};
  const targetJournal=createNativeMappingJournal({legacy,createStorage:targetStorage.createStorage});t.after(()=>targetJournal.close());f.options.journal=targetJournal;
  const current={...source.receipt,createdAt:9000};await targetJournal.importMappingSource(current,{head:mappingHead(source.kind,current),confirmed:true});
  const session=await f.reopen(),preview=await session.preview();assert.equal(preview.mappingRestore.added,4);assert.equal(preview.carrierRestore.originalCount,5);
  if(rejectSource)targetStorage.hook(call=>{if(call.request.method!=='POST')return;const {data,name}=JSON.parse(call.request.body);if(name.includes('-mapping-record-')&&JSON.parse(Buffer.from(data,'base64').toString()).value?.createdAt===800)return Response.json({}, {status:503});});
  const restore=session.restore(preview,{...consent,historyReviewed:true,carriersReviewed:true});
  if(rejectSource){await assert.rejects(restore,/未全部确认/);assert.equal(f.e.files.size,0);assert.equal(f.e.mutation,null);assert.equal(f.e.locals.workflows.workflows.length,0);assert.equal(f.e.records.get('bundle').phase,'prepared');assert.equal(f.e.carriers.state.originals.length,5);}
  else{const result=await restore;assert.equal(result.resourcesVerified,true);assert.equal(f.e.mutation.phase,'applied');assert.deepEqual(await targetJournal.loadMappingSource(namespace,variantHead),variant);}
  assert.deepEqual(await targetJournal.loadMappingReceipt(namespace,source.kind,source.head.digest),current);
  assert.deepEqual(await targetJournal.loadMappingSource(namespace,source.head),source.receipt);session.close();
});
test('actual restore coordinator saves source and exact originals after journal history and before images',async()=>{
  const f=await fixture({history:true,carriers:true}),p=await f.session.preview();assert.equal(p.carrierRestore.count,1);assert.equal(p.carrierRestore.originalCount,4);
  await assert.rejects(f.session.restore(p,{...consent,historyReviewed:true}),/单独确认保全/);assert.deepEqual(writes(f.e),[]);
  await f.session.restore(p,{...consent,historyReviewed:true,carriersReviewed:true});assert.ok(f.e.events.lastIndexOf('history')<f.e.events.indexOf('source-raw'));assert.ok(f.e.events.lastIndexOf('source-proof')<f.e.events.indexOf('image'));assert.equal(f.e.mutation.phase,'applied');f.session.close();
});
test('source proof interruption leaves prepared checkpoint and preserved raw originals, with no image or configuration writes',async()=>{
  const f=await fixture({history:true,carriers:true}),p=await f.session.preview();f.e.carriers.state.failProofAt=0;
  await assert.rejects(f.session.restore(p,{...consent,historyReviewed:true,carriersReviewed:true}),/未全部确认/);assert.equal(f.e.records.get('bundle').phase,'prepared');assert.equal(f.e.files.size,0);assert.equal(f.e.mutation,null);assert.equal(f.e.carriers.state.originals.length,4);
  f.session.close();delete f.e.carriers.state.failProofAt;f.session=await f.reopen();const next=await f.session.preview();assert.equal(next.carrierRestore.addedOriginals,0);assert.equal(next.carrierRestore.added,1);await assert.rejects(f.session.restore(next,{...consent,historyReviewed:true}),/单独确认保全/);
  await f.session.restore(next,{...consent,historyReviewed:true,carriersReviewed:true});assert.equal(f.e.carriers.state.originals.length,4);assert.equal(f.e.carriers.state.heads.length,1);f.session.close();
});
test('loss of source archive heads between resource stages stops later library/configuration application',async()=>{
  const f=await fixture({history:true,carriers:true}),p=await f.session.preview(),restore=f.options.images.restore;let once=false;
  f.options.images.restore=async(...args)=>{const result=await restore(...args);if(!once){once=true;f.e.carriers.state.originals.pop();}return result;};
  await assert.rejects(f.session.restore(p,{...consent,historyReviewed:true,carriersReviewed:true}),/未全部确认/);assert.equal(f.e.mutation,null);assert.equal(f.e.events.includes('configuration'),false);assert.equal(f.e.events.includes('phase:workflows'),false);f.session.close();
});
test('carried history is separately confirmed and saved before originals and current mapping receipts',async()=>{
  const f=await fixture({history:true,subjectEvidence:true});f.e.subjectRows.push({category:'char',subjectKey:'char:renamed-alice.png',state:'present',profile:{name:'Alice',description:'original character'}});
  const mapping=[{category:'char',sourceKey:'char:alice.png',targetKey:'char:renamed-alice.png'}],p=await f.session.preview({},mapping);assert.equal(p.mappingRestore.added,4);assert.equal(p.mappingRestore.existing,0);
  const approved={...consent,subjectsReviewed:true,subjectsMapped:true};await assert.rejects(f.session.restore(p,approved),/单独确认保存历史/);assert.deepEqual(writes(f.e),[]);
  const page=await f.session.receipts({offset:0});assert.equal(page.total,4);assert.equal(page.rows.length,4);assert.equal(page.indexDigest,p.summary.mappingReceipts.digest);
  await f.session.restore(p,{...approved,historyReviewed:true});assert.equal(f.e.events.filter(row=>row==='history').length,4);
  assert.ok(f.e.events.lastIndexOf('history')<f.e.events.indexOf('subjectMap'));assert.ok(f.e.events.indexOf('subjectMap')<f.e.events.indexOf('image'));
  for(const row of f.historyRows)assert.deepEqual(await f.options.journal.loadMappingReceipt(namespace,row.kind,row.head.digest),row.receipt);
  assert.equal(f.e.subjectMaps.size,4);assert.equal(f.e.mappings.size,1);assert.equal(f.e.mutation.phase,'applied');f.session.close();
});

test('partial receipt failure leaves no originals, and explicit reopen reuses intact originals without renewing timestamps',async()=>{
  const f=await fixture({history:true}),p=await f.session.preview();f.e.historyFailAfter=2;
  await assert.rejects(f.session.restore(p,{...consent,historyReviewed:true}),/未全部确认/);assert.equal(f.e.files.size,0);assert.equal(f.e.mutation,null);assert.equal(f.e.records.get('bundle').phase,'prepared');assert.equal(f.e.events.filter(x=>x==='history').length,2);
  f.session.close();f.session=await f.reopen();const next=await f.session.preview();assert.equal(next.mappingRestore.existing,2);assert.equal(next.mappingRestore.added,2);
  await assert.rejects(f.session.restore(next,consent),/单独确认保存历史/);f.e.historyFailAfter=undefined;
  await f.session.restore(await f.session.preview(),{...consent,historyReviewed:true});assert.equal(f.e.events.filter(x=>x==='history').length,4);
  for(const row of f.historyRows)assert.deepEqual(await f.options.journal.loadMappingReceipt(namespace,row.kind,row.head.digest),row.receipt);f.session.close();
});

test('conflicting first receipt and changed target census cannot pass restore approval',async()=>{
  const f=await fixture({history:true}),p=await f.session.preview(),row=f.historyRows[0];f.e.mappings.set(row.head.digest,{...clone(row.receipt),createdAt:99});
  await assert.rejects(f.session.restore(p,{...consent,historyReviewed:true}),/首次记录不同/);assert.equal(f.e.files.size,0);assert.equal(f.e.records.size,0);f.session.close();
  const g=await fixture({history:true}),gp=await g.session.preview(),original=g.historyRows[0];g.e.mappings.set(original.head.digest,clone(original.receipt));
  await assert.rejects(g.session.restore(gp,{...consent,historyReviewed:true}),/确认后资源/);assert.equal(g.e.records.size,0);g.session.close();
});

test('lost receipt readback and removed carried history halt later resource or configuration writes',async()=>{
  const f=await fixture({history:true}),p=await f.session.preview();f.e.afterHistory=async()=>f.e.mappings.clear();
  await assert.rejects(f.session.restore(p,{...consent,historyReviewed:true}),/未全部确认/);assert.equal(f.e.files.size,0);assert.equal(f.e.mutation,null);f.session.close();
  const g=await fixture({history:true}),gp=await g.session.preview();g.e.afterImage=async()=>g.e.subjectMaps.clear();
  await assert.rejects(g.session.restore(gp,{...consent,historyReviewed:true}),/未全部确认/);assert.ok(g.e.files.size);assert.equal(g.e.mutation,null);assert.equal(g.e.locals.characters.archives.length,0);g.session.close();
});
const subjectMappings=[{category:'char',sourceKey:'char:alice.png',targetKey:'char:renamed-alice.png'}];
async function remappedSubjectsFixture(){
  const f=await fixture({subjectEvidence:true,chatEvidence:true});f.e.subjectRows=[{category:'char',subjectKey:'char:alice.png',state:'missing'},
    {category:'char',subjectKey:subjectMappings[0].targetKey,state:'present',profile:{name:'Alice',description:'original character'}}];return f;
}
const subjectConsent={...consent,subjectsReviewed:true,subjectsMapped:true};
const aliasConsent={...subjectConsent,sourceAliasesReviewed:true},renamedUser='user:/User Avatars/new%20persona.png';
async function aliasSelection(f){
  const initial=await f.session.preview();assert.equal(initial.ready,false);assert.equal(initial.sourceAliases.unresolved,1);
  const page=await f.session.aliases({choices:{},offset:24}),selected=page.rows.find(row=>row.conflict&&row.archiveId==='bob');
  assert.ok(selected);const choices={[selected.groupId]:selected.candidateId};return choices;
}

test('source USER aliases are paged read-only, separately consented and saved with canonical-to-new-target provenance before originals',async()=>{
  const f=await fixture({sourceAliases:true,chatEvidence:true}),before=clone(f.source.sources),choices=await aliasSelection(f);
  assert.equal((await f.session.aliases({choices:{},offset:0})).rows.length,24);assert.equal((await f.session.aliases({choices:{},offset:24})).rows.length,5);assert.equal(writes(f.e).length,0);
  f.e.subjectRows.push({category:'user',subjectKey:renamedUser,state:'present',profile:{name:'Player',description:'source persona'}});
  const mappings=[{category:'user',sourceKey:aliasTargetKey,targetKey:renamedUser}],p=await f.session.preview({},mappings,choices);assert.equal(p.ready,true);assert.equal(p.sourceAliases.targetsReady,true);
  await assert.rejects(f.session.restore(p,{...aliasConsent,sourceAliasesReviewed:false}),/单独确认原包USER/);assert.equal(writes(f.e).length,0);
  await f.session.restore(p,aliasConsent);assert.ok(f.e.events.indexOf('subjectMap')<f.e.events.indexOf('image'));assert.equal(f.e.subjectMaps.size,1);
  const review=[...f.e.subjectMaps.values()][0].review;await inspectStoryboardSubjectMapReview(review);assert.equal(review.schema,'qianmu.storyboard.subject-map.v3');
  assert.equal(review.projection.sourceBindings.length,30);assert.equal(review.mappings[0].targetKey,renamedUser);assert.equal(f.e.locals.characters.bindings.length,29);
  assert.equal(f.e.locals.characters.bindings.find(row=>row.scope==='default').archiveId,'bob');assert.equal(f.e.locals.characters.bindings.find(row=>row.chatKey==='chat-one').archiveId,'');
  assert.ok(f.e.locals.characters.bindings.every(row=>row.subjectKey===renamedUser));assert.deepEqual(f.e.locals.characters.archives,before.characters.archives);assert.deepEqual(f.source.sources,before);f.session.close();
});

test('canonical-only source alias restoration also preserves a v3 receipt and cannot bypass a missing or unavailable target',async()=>{
  const f=await fixture({sourceAliases:true}),choices=await aliasSelection(f);const canonical=f.e.subjectRows.find(row=>row.subjectKey===aliasTargetKey);
  for(const state of ['missing','unavailable']){canonical.state=state;const p=await f.session.preview({},[],choices);assert.equal(p.ready,false);assert.equal(p.sourceAliases.targetsReady,false);assert.equal(writes(f.e).length,0);}
  canonical.state='present';const p=await f.session.preview({},[],choices);assert.equal(p.subjectMappings.length,0);assert.equal(p.ready,true);
  await f.session.restore(p,{...aliasConsent,subjectsMapped:false});const review=[...f.e.subjectMaps.values()][0].review;assert.equal(review.mappings.length,0);await inspectStoryboardSubjectMapReview(review);f.session.close();
});

test('interrupted source resolution reopens both drafts, rejects changed source choices and needs new consent before resuming',async()=>{
  const f=await fixture({sourceAliases:true}),choices=await aliasSelection(f);f.e.subjectRows.push({category:'user',subjectKey:renamedUser,state:'present',profile:{name:'Player',description:'source persona'}});
  const mappings=[{category:'user',sourceKey:aliasTargetKey,targetKey:renamedUser}],p=await f.session.preview({},mappings,choices);f.e.failAt='vibes';
  await assert.rejects(f.session.restore(p,aliasConsent),/未全部确认/);assert.equal(f.e.subjectMaps.size,1);const uploads=f.e.events.filter(row=>row==='image').length;f.session.close();
  f.session=await f.reopen();const resumed=await f.session.preview();assert.deepEqual(resumed.subjectMappings,mappings);assert.equal(resumed.ready,true);
  await assert.rejects(f.session.restore(resumed,{...aliasConsent,sourceAliasesReviewed:false}),/单独确认原包USER/);
  const page=await f.session.aliases({choices:resumed.sourceAliasChoices,offset:24}),other=page.rows.find(row=>row.conflict&&row.archiveId==='alice');
  const changed=await f.session.preview({},mappings,{...resumed.sourceAliasChoices,[other.groupId]:other.candidateId});assert.equal(changed.ready,false);assert.equal(changed.subjectMappingConflict,true);
  f.e.failAt='';await f.session.restore(await f.session.preview({},mappings,resumed.sourceAliasChoices),aliasConsent);assert.equal(f.e.subjectMaps.size,1);assert.equal(f.e.events.filter(row=>row==='image').length,uploads);assert.equal(f.e.mutation.phase,'applied');f.session.close();
});

test('source alias receipt failure leaves no originals and explicit reconstruction after reopen keeps the pending checkpoint',async()=>{
  const f=await fixture({sourceAliases:true}),choices=await aliasSelection(f),p=await f.session.preview({},[],choices);f.e.failAt='subjectMap';
  await assert.rejects(f.session.restore(p,aliasConsent),/未全部确认/);assert.equal(f.e.files.size,0);assert.equal(f.e.subjectMaps.size,0);f.session.close();
  f.session=await f.reopen();const reopened=await f.session.preview();assert.equal(reopened.sourceAliases.unresolved,1);assert.equal(reopened.ready,false);
  f.e.failAt='';await f.session.restore(await f.session.preview({},[],choices),aliasConsent);assert.equal(f.e.subjectMaps.size,1);f.session.close();
});

test('source alias target drift or vanished combined receipt stops before later resource/configuration writes',async()=>{
  for(const reason of ['target','receipt']){
    const f=await fixture({sourceAliases:true}),choices=await aliasSelection(f),p=await f.session.preview({},[],choices);
    f.e.afterImage=async()=>{if(reason==='target')f.e.subjectRows.find(row=>row.subjectKey===aliasTargetKey).profile.description='changed after approval';else f.e.subjectMaps.clear();};
    await assert.rejects(f.session.restore(p,aliasConsent),/未全部确认/);assert.ok(f.e.files.size);assert.equal(f.e.locals.characters.bindings.length,0);assert.equal(f.e.mutation,null);f.session.close();
  }
});

test('source alias receipt capacity, unknown selections and a local alternate address cannot start a write',async()=>{
  const f=await fixture({sourceAliases:true}),choices=await aliasSelection(f);f.e.subjectMapFull=true;
  await assert.rejects(f.session.preview({},[],choices),/空间不足/);assert.equal(writes(f.e).length,0);f.e.subjectMapFull=false;
  await assert.rejects(f.session.preview({},[],{['f'.repeat(64)]:'a'.repeat(64)}),/过期/);
  f.e.locals.characters=clone(f.source.sources.characters);await assert.rejects(f.session.preview({},[],choices),/核对USER地址/);assert.equal(writes(f.e).length,0);f.session.close();
});
test('subject mapping restores a real target binding with new revision and retains original archive and historical recipes',async()=>{
  const f=await remappedSubjectsFixture(),before=clone(f.source.sources),original=(await f.session.preview());assert.equal(original.ready,false);assert.equal(f.e.files.size,0);
  const p=await f.session.preview({},subjectMappings);assert.equal(p.ready,true);assert.equal(p.subjectReview[0].state,'matched');assert.equal(p.bindingReview[0].subjectKey,subjectMappings[0].targetKey);
  await assert.rejects(f.session.restore(p,{...subjectConsent,subjectsMapped:false}),/单独确认/);assert.equal(writes(f.e).length,0);
  await f.session.restore(p,subjectConsent);assert.equal(f.e.subjectMaps.size,1);assert.ok(f.e.events.indexOf('subjectMap')<f.e.events.indexOf('image'));
  assert.match(f.e.locals.characters.bindings[0].revision,/^mapped-/);assert.equal(f.e.locals.characters.bindings[0].subjectKey,subjectMappings[0].targetKey);
  assert.deepEqual(f.e.locals.characters.archives,before.characters.archives);assert.deepEqual(f.source.sources,before);assert.deepEqual(f.e.locals.workflows,before.workflows);assert.equal(f.e.mutation.phase,'applied');
  const receipt=[...f.e.subjectMaps.values()][0].review;assert.equal(receipt.lineage[0].source.subjectKey,'char:alice.png');assert.equal(receipt.lineage[0].target.subjectKey,subjectMappings[0].targetKey);
});
test('partial subject restore reopens with an unapproved mapping draft and rejects switching targets before completion',async()=>{
  const f=await remappedSubjectsFixture(),p=await f.session.preview({},subjectMappings);f.e.failAt='vibes';await assert.rejects(f.session.restore(p,subjectConsent),/未全部确认/);assert.equal(f.e.subjectMaps.size,1);f.session.close();
  const resumed=await f.reopen(),next=await resumed.preview();assert.deepEqual(next.subjectMappings,subjectMappings);
  await assert.rejects(resumed.restore(next,{...subjectConsent,subjectsMapped:false}),/单独确认/);
  f.e.subjectRows.push({category:'char',subjectKey:'char:third.png',state:'present',profile:{name:'Third',description:'different'}});
  const changed=await resumed.preview({},[{...subjectMappings[0],targetKey:'char:third.png'}]);assert.equal(changed.ready,false);assert.equal(changed.subjectMappingConflict,true);
  f.e.failAt='';await resumed.restore(await resumed.preview({},subjectMappings),subjectConsent);assert.equal(f.e.subjectMaps.size,1);assert.equal(f.e.mutation.phase,'applied');
});
test('failed subject receipt write can be explicitly reconstructed after reopen without deleting its pending checkpoint',async()=>{
  const f=await remappedSubjectsFixture(),p=await f.session.preview({},subjectMappings);f.e.failAt='subjectMap';await assert.rejects(f.session.restore(p,subjectConsent),/未全部确认/);assert.equal(f.e.files.size,0);assert.equal(f.e.subjectMaps.size,0);f.session.close();
  const resumed=await f.reopen(),next=await resumed.preview();assert.equal(next.ready,false);assert.equal(next.subjectMappingConflict,true);assert.deepEqual(next.subjectMappings,[]);
  f.e.failAt='';await resumed.restore(await resumed.preview({},subjectMappings),subjectConsent);assert.equal(f.e.subjectMaps.size,1);assert.equal(f.e.mutation.phase,'applied');
});
test('subject target changes or missing durable lineage after original upload stop before applying archives/configuration',async()=>{
  const f=await remappedSubjectsFixture(),p=await f.session.preview({},subjectMappings);f.e.afterImage=async()=>{f.e.subjectRows[1].profile.description='changed';};
  await assert.rejects(f.session.restore(p,subjectConsent),/角色或人设来源已变化/);assert.ok(f.e.files.size);assert.equal(f.e.locals.characters.bindings.length,0);assert.equal(f.e.mutation,null);
  const g=await remappedSubjectsFixture(),gp=await g.session.preview({},subjectMappings);g.e.afterImage=async()=>g.e.subjectMaps.clear();
  await assert.rejects(g.session.restore(gp,subjectConsent),/角色映射凭据未确认/);assert.equal(g.e.mutation,null);
});
test('target binding conflicts retain local identity unless incoming is independently selected, without dropping original source mapping lineage',async()=>{
  const f=await remappedSubjectsFixture();f.e.locals.characters=clone(f.source.sources.characters);f.e.locals.characters.bindings[0]={...f.e.locals.characters.bindings[0],subjectKey:subjectMappings[0].targetKey,archiveId:'',revision:'local-revision'};
  const p=await f.session.preview({},subjectMappings),key=p.conflicts.find(row=>row.kind==='binding').key;assert.equal(p.ready,false);
  const keep=await f.session.preview({[key]:'local'},subjectMappings);assert.equal(keep.ready,true);assert.equal(keep.bindingReview.length,0);
  await f.session.restore(keep,subjectConsent);assert.equal(f.e.locals.characters.bindings[0].archiveId,'');assert.equal(f.e.locals.characters.bindings[0].revision,'local-revision');assert.equal(f.e.subjectMaps.size,1);
});
async function mappedFixture() {
  const identity={ok:true,version:1,state:'ready',expectedAccount:'st-user:'+createHash('sha256').update(namespace.slice(8)).digest('hex'),instanceId:randomUUID(),accountId:randomUUID(),proof:'installation-labels',automaticRebinding:false};
  const f=await fixture({sourceIdentity:identity,chatEvidence:true,subjectEvidence:true});f.session.close();
  f.e.target={...identity,instanceId:randomUUID(),accountId:randomUUID()};f.options.sourceIdentity.inspect=async()=>clone(f.e.target);
  f.session=await f.reopen();return f;
}
const mappedConsent={...consent,subjectsReviewed:true,environmentMapped:true};
test('different installation labels need independent consent and durable receipt before any original, with unchanged historical libraries',async()=>{
  const f=await mappedFixture(),preview=await f.session.preview(),sourceBefore=await digest(f.source.sources),fileBefore=f.built.fingerprint;
  assert.equal(preview.sourceLabelsMatched,false);assert.equal(preview.environmentReview.state,'mapping-required');assert.equal(preview.identityVerified,false);
  assert.equal(f.e.mappings.size,0);await assert.rejects(f.session.restore(preview,{...mappedConsent,environmentMapped:false}),/单独确认/);
  assert.equal(f.e.records.size,0);assert.equal(writes(f.e).length,0);
  await f.session.restore(preview,mappedConsent);assert.equal(f.e.mappings.size,1);assert.equal(f.e.mutation.phase,'applied');
  assert.ok(f.e.events.indexOf('mapping')<f.e.events.indexOf('image'));
  assert.equal(f.e.records.get('bundle').environmentDigest,preview.environmentReview.digest);
  assert.equal(await digest(f.e.locals.workflows),await digest(f.source.sources.workflows));assert.equal(await digest(f.e.locals.pools),await digest(f.source.sources.pools));
  assert.equal(await digest(f.e.locals.characters),await digest(f.source.sources.characters));assert.equal(await digest(f.source.sources),sourceBefore);assert.equal(f.built.fingerprint,fileBefore);
});
test('mapping capacity and failed receipt persistence stop before originals; saved receipt is read back before any phase',async()=>{
  const f=await mappedFixture();f.e.mappingFull=true;await assert.rejects(f.session.preview(),/空间不足/);assert.equal(writes(f.e).length,0);
  f.e.mappingFull=false;const p=await f.session.preview();f.e.failAt='mapping';await assert.rejects(f.session.restore(p,mappedConsent),/未全部确认/);
  assert.equal(f.e.files.size,0);assert.equal(f.e.mappings.size,0);assert.equal(f.e.records.get('bundle').phase,'prepared');
  f.e.failAt='';f.options.journal.prepareEnvironmentMap=async()=>({});const next=await f.session.preview();
  await assert.rejects(f.session.restore(next,mappedConsent),/凭据写入尚未确认/);assert.equal(f.e.files.size,0);
});
test('partial mapped restores require fresh consent on reopen, retain one receipt and cannot switch the destination',async()=>{
  const f=await mappedFixture();f.e.failAt='workflows';const p=await f.session.preview();await assert.rejects(f.session.restore(p,mappedConsent),/未全部确认/);
  assert.ok(f.e.files.size);assert.equal(f.e.mappings.size,1);f.session.close();const oldTarget=clone(f.e.target);f.e.target.accountId=randomUUID();
  const wrong=await f.reopen();await assert.rejects(wrong.preview(),/目标环境已变化/);wrong.close();f.e.target=oldTarget;f.e.failAt='';
  const resumed=await f.reopen(),next=await resumed.preview(),before=writes(f.e).length;
  await assert.rejects(resumed.restore(next,{...mappedConsent,environmentMapped:false}),/单独确认/);assert.equal(writes(f.e).length,before);
  await resumed.restore(next,mappedConsent);assert.equal(f.e.mappings.size,1);assert.equal(f.e.mutation.phase,'applied');
});
test('mapping target drift, missing required subjects and changed receipt all stop before configuration',async()=>{
  const f=await mappedFixture();f.e.subjectRows[0]={category:'char',subjectKey:'char:alice.png',state:'missing'};const missing=await f.session.preview();assert.equal(missing.ready,false);
  await assert.rejects(f.session.restore(missing,mappedConsent),/角色/);assert.equal(writes(f.e).length,0);
  const g=await mappedFixture(),p=await g.session.preview();g.e.afterImage=async()=>{g.e.target.instanceId=randomUUID();};
  await assert.rejects(g.session.restore(p,mappedConsent),/来源标识不同/);assert.ok(g.e.files.size);assert.equal(g.e.mutation,null);
  const h=await mappedFixture(),hp=await h.session.preview();h.e.afterImage=async()=>h.e.mappings.clear();
  await assert.rejects(h.session.restore(hp,mappedConsent),/凭据写入尚未确认/);assert.equal(h.e.mutation,null);
});

test('file-use pages are read-only and the external-dependency acknowledgement is enforced before any restore journal', async () => {
  const f=await fixture(),prepared=await f.session.preview(),before=structuredClone(f.e.locals),beforeWrites=writes(f.e);
  const page=await f.session.resources({filter:'all',offset:0});assert.equal(page.digest,prepared.summary.resourceOrigins.digest);assert.ok(page.rows.length<=24);
  assert.ok(page.rows.some(row=>row.kind==='workflow-review'));assert.deepEqual(f.e.locals,before);assert.deepEqual(writes(f.e),beforeWrites);
  await assert.rejects(f.session.restore(prepared,{...consent,resourcesReviewed:false}),/外部依赖/);assert.equal(f.e.records.size,0);assert.equal(f.e.files.size,0);
  await f.session.restore(prepared,consent);assert.equal(f.e.mutation.phase,'applied');
  f.session.close();await assert.rejects(f.session.resources({offset:0}),/页面已变化/);
});

test('bundle connection review has separate consent and never starts a resource write when omitted', async () => {
  const f = await fixture(), prepared = await f.session.preview();
  assert.equal(prepared.configuration.connections.length, 1);
  assert.equal(prepared.configuration.connections[0].state, 'added');
  assert.equal(prepared.configuration.connections[0].credential, 'required');
  await assert.rejects(f.session.restore(prepared, { ...consent, connectionsReviewed: false }), /连接差异/);
  assert.deepEqual(writes(f.e), []); assert.equal(f.e.mutation, null); assert.equal(f.e.records.size, 0);
  await f.session.restore(prepared, consent); assert.equal(f.e.settings.connections.comfy.presets[0].credentialId, '');
});

test('a transport edit after connection review invalidates the plan without overwriting credentials or writing files', async () => {
  const f = await fixture(); f.e.settings.connections.comfy.presets = [{id:'connection',name:'Local',providerId:'comfy',baseUrl:'',credentialId:'local-grant',headers:{},options:{}}];
  const prepared = await f.session.preview(); assert.equal(prepared.configuration.connections[0].credential, 'retained');
  f.e.settings.connections.comfy.presets[0].options.comfyTransport = 'browser';
  await assert.rejects(f.session.restore(prepared, consent), /确认后资源、配置/);
  assert.deepEqual(writes(f.e), []); assert.equal(f.e.settings.connections.comfy.presets[0].credentialId, 'local-grant');
});

test('same-name changed roles are displayed and require separate subject confirmation before restoring bindings', async () => {
  const f = await fixture({ subjectEvidence: true }); f.e.subjectRows[0].profile.description = 'new character with the same name';
  const prepared = await f.session.preview(); assert.equal(prepared.subjectReview[0].state, 'changed'); assert.equal(prepared.ready, true);
  await assert.rejects(f.session.restore(prepared, consent), /角色卡及人设/); assert.equal(writes(f.e).length, 0);
  await f.session.restore(prepared, { ...consent, subjectsReviewed: true }); assert.equal(f.e.locals.characters.bindings[0].archiveId, 'alice');
  assert.equal(f.source.sources.characters.bindings[0].revision, 'bind1');
});
test('missing required ST subject cannot inherit a same-name archive or start a partial restore', async () => {
  const f = await fixture({ subjectEvidence: true }); f.e.subjectRows[0] = { ...f.e.subjectRows[0], state: 'missing', profile: null };
  const prepared = await f.session.preview(); assert.equal(prepared.subjectReview[0].state, 'missing'); assert.equal(prepared.ready, false);
  await assert.rejects(f.session.restore(prepared, { ...consent, subjectsReviewed: true }), /冲突/); assert.equal(writes(f.e).length, 0);
});
test('changed subject after original upload preserves images and stops before applying role bindings', async () => {
  const f = await fixture({ subjectEvidence: true }), prepared = await f.session.preview();
  assert.equal(prepared.subjectReview[0].state, 'matched');
  f.e.afterImage = async () => { f.e.subjectRows[0].profile.description = 'changed during upload'; };
  await assert.rejects(f.session.restore(prepared, { ...consent, subjectsReviewed: true }), /角色或人设来源已变化/);
  assert.ok(f.e.files.size); assert.equal(f.e.locals.characters.bindings.length, 0); assert.equal(f.e.mutation, null);
});
test('a post-preview subject edit invalidates consent before journal or original writes', async () => {
  const f = await fixture({ subjectEvidence: true }), prepared = await f.session.preview(); f.e.subjectRows[0].profile.description = 'changed after preview';
  await assert.rejects(f.session.restore(prepared, { ...consent, subjectsReviewed: true }), /已变化/); assert.equal(writes(f.e).length, 0);
});

test('an old floor-only image stays in the gallery instead of silently binding to an unverified paragraph', async () => {
  const f = await fixture({ missingAnchor: true }), prepared = await f.session.preview(); assert.equal(prepared.configuration.orphaned, 1);
  await f.session.restore(prepared, consent); const saved = f.e.chat.storyboardImages[0];
  assert.equal(saved.floor, null); assert.equal(saved.lastKnownFloor, 0); assert.equal(saved.linkState, 'orphaned'); assert.ok(saved.url); assert.equal(saved.id, f.source.config.chat.images[0].id);
  assert.equal(saved.restoreLinkReview.sourceFloor, 0); assert.equal(saved.restoreLinkReview.sourceFingerprint, f.built.fingerprint); assert.equal(saved.inline, false);
});

test('chat evidence relocates a uniquely anchored image when earlier floors were inserted without rewriting the backup', async () => {
  const f = await fixture({ chatEvidence: true }); f.e.messages.unshift({ mes: 'earlier paragraph', is_user: true });
  const prepared = await f.session.preview(); assert.equal(prepared.configuration.orphaned, 0); assert.equal(prepared.configuration.chatChanged, true);
  await f.session.restore(prepared, consent); assert.equal(f.e.chat.storyboardImages[0].floor, 1); assert.equal(f.e.chat.storyboardImages[0].linkState, 'active');
  assert.equal(f.e.chat.storyboardImages[0].paragraphAnchor.floor, 1); assert.equal(f.e.chat.storyboardImages[0].lastKnownFloor, 1);
  assert.equal(f.source.config.chat.images[0].floor, 0);
});

test('changed text, speakers, swipe or ambiguous duplicate paragraphs stay detached with originals intact', async () => {
  for (const change of [messages => { messages[0].mes = 'BB'; }, messages => { messages[0].name = 'another'; }, messages => { messages[0].swipe_id = 1; }, messages => { messages.push(clone(messages[0])); }]) {
    const f = await fixture({ chatEvidence: true, sourceText: 'Aa' }); change(f.e.messages);
    const prepared = await f.session.preview(); assert.equal(prepared.configuration.orphaned, 1);
    await f.session.restore(prepared, consent); assert.equal(f.e.chat.storyboardImages[0].floor, null); assert.ok(f.e.files.size);
  }
});

test('weak-hash-colliding edits after configuration journalling cannot apply a stale attachment', async () => {
  const f = await fixture({ chatEvidence: true, sourceText: 'Aa' });
  const prepare = f.options.journal.prepareMutation; f.options.journal.prepareMutation = async value => { const result = await prepare(value); f.e.messages[0].mes = 'BB'; return result; };
  const prepared = await f.session.preview(); await assert.rejects(f.session.restore(prepared, consent), /正文或配置已变化/);
  assert.equal(f.e.events.includes('configuration'), false); assert.equal(f.e.chat.storyboardImages, undefined); assert.ok(f.e.mutation); assert.ok(f.e.files.size);
});

test('source-labelled restores pin live backend labels even for an identical handle/chat; they do not claim full identity verification', async () => {
  const identity = { ok: true, version: 1, state: 'ready', expectedAccount: 'st-user:' + createHash('sha256').update(namespace.slice(8)).digest('hex'),
    instanceId: randomUUID(), accountId: randomUUID(), proof: 'installation-labels', automaticRebinding: false };
  const f = await fixture({ sourceIdentity: identity });
  const prepared = await f.session.preview(); assert.equal(prepared.sourceLabelsMatched, true); assert.equal(prepared.identityVerified, false);
  const changed={...identity,instanceId:randomUUID()};f.options.sourceIdentity.inspect = async () => clone(changed);
  const other=await f.reopen();assert.equal((await other.preview()).environmentReview.state,'mapping-required');other.close();
  await assert.rejects(f.session.restore(prepared, consent), /来源标识不同/);
  assert.deepEqual(writes(f.e), []); assert.equal(f.e.files.size, 0);
  delete f.options.sourceIdentity; await assert.rejects(f.reopen(), /不能降级/); assert.deepEqual(writes(f.e), []);
  f.options.sourceIdentity = { inspect: async () => clone(identity) }; const restored = await f.reopen();
  const preview = await restored.preview(); await restored.restore(preview, consent); assert.ok(f.e.files.size); assert.ok(f.e.events.includes('configuration'));
});

test('source identity changes at a later restore phase preserve completed originals and stop before applying metadata or settings', async () => {
  const identity = { ok: true, version: 1, state: 'ready', expectedAccount: 'st-user:' + createHash('sha256').update(namespace.slice(8)).digest('hex'),
    instanceId: randomUUID(), accountId: randomUUID(), proof: 'installation-labels', automaticRebinding: false };
  const f = await fixture({ sourceIdentity: identity }); let changed = false;
  f.options.sourceIdentity.inspect = async () => changed ? { ...identity, accountId: randomUUID() } : clone(identity);
  f.e.afterStore = async key => { if (key === 'workflows') changed = true; };
  const prepared = await f.session.preview(); await assert.rejects(f.session.restore(prepared, consent), /来源标识不同/);
  assert.ok(f.e.files.size); assert.ok(f.e.events.includes('workflows')); assert.equal(f.e.events.includes('pools'), false); assert.equal(f.e.events.includes('configuration'), false);
});

test('legacy Vibe originals are restored before settings without changing URL recipes, zero parameters or asset type', async () => {
  const { session, e, source } = await fixture({ legacy: true }), preview = await session.preview();
  assert.equal(preview.summary.legacyVibeOriginals, 1); assert.equal(preview.images.length, 6); assert.equal(e.files.size, 0);
  await session.restore(preview, consent);
  assert.equal(e.files.get('/user/images/legacy.png'), data);
  const row = e.settings.vibeLibrary.find(row => row.id === 'legacy');
  assert.equal(row.previewUrl, source.config.settings.vibeLibrary[0].previewUrl);
  assert.equal(row.strength, 0); assert.equal(row.informationExtracted, 0); assert.equal(Object.hasOwn(row, 'assetRef'), false);
  assert.ok(e.events.lastIndexOf('image') < e.events.indexOf('configuration'));
});

test('different existing legacy Vibe bytes stop the whole restore before any resource or configuration writes', async () => {
  const { session, e } = await fixture({ legacy: true }); e.conflict = '/user/images/legacy.png';
  const preview = await session.preview(); assert.equal(preview.ready, false);
  await assert.rejects(session.restore(preview, consent), /冲突/);
  assert.equal(e.files.size, 0); assert.deepEqual(writes(e), []); assert.equal(e.mutation, null);
});

test('one restore preflights all libraries and configuration then applies resources before the journalled live merge', async () => {
  const { e, session, source } = await fixture(), before = clone(e.locals), view = await session.preview();
  assert.equal(view.ready, true); assert.equal(view.images.length, 5); assert.deepEqual(e.locals, before); assert.deepEqual(writes(e), []);
  const result = await session.restore(view, consent);
  assert.deepEqual(e.locals, source.sources); assert.equal(e.files.size, 5); assert.equal(result.resourcesVerified, true); assert.equal(result.settingsVerified, false);
  assert.deepEqual(e.events.filter(row => row.startsWith('phase:')), ['originals','workflows','pools','metadata','vibes','verified'].map(x => `phase:${x}`));
  assert.ok(e.events.indexOf('configuration') > e.events.indexOf('vibes')); assert.ok(e.events.indexOf('configuration') > e.events.indexOf('mutation'));
  assert.equal(e.mutation.phase, 'applied'); assert.match(e.chat.storyboardImages[0].url, /Qianmu-Storyboards\/import-/); assert.equal(e.chat.storyboardImages[0].floor, 0);
  await assert.rejects(session.preview(), /配置有待核对/);
});

test('every capacity or configuration rejection happens before original uploads and journal writes', async () => {
  for (const condition of ['workflowFull', 'poolFull', 'vibeFull', 'configInvalid']) {
    const { e, session, options } = await fixture();
    if (condition === 'workflowFull') e.limits = { workflows: 1 };
    if (condition === 'poolFull') e.limits = { pools: 1 };
    if (condition === 'vibeFull') e.vibeFull = true;
    // Configuration is frozen; use a fresh adapter which explicitly rejects the detached draft.
    if (condition === 'configInvalid') { options.configuration = { preview: async () => { throw Error('invalid configuration'); }, apply: async () => assert.fail('not reached') }; await assert.rejects((await createStoryboardBundleRestoreSession(options)).preview()); }
    else await assert.rejects(session.preview());
    assert.equal(e.files.size, 0); assert.deepEqual(writes(e), []);
  }
});

test('role keep-local choices omit only unused incoming role images, not shared config or pool originals', async () => {
  const { e, session, source } = await fixture(); e.locals.characters = clone(source.sources.characters);
  const role = e.locals.characters.archives[0]; role.document.name = 'local Alice'; role.document.imagegen.reference = null; role.document.imagegen.preview = null;
  role.head.name = role.document.name; role.head.cover = ''; role.head.bytes = file(role.document).size; e.locals.characters.usage.bytes = role.head.bytes;
  const unresolved = await session.preview(); assert.equal(unresolved.ready, false); assert.equal(unresolved.images.length, 0);
  const view = await session.preview({ 'archive:alice': 'local' }); assert.equal(view.images.length, 3);
  await session.restore(view, consent); assert.equal(e.locals.characters.archives[0].document.name, 'local Alice'); assert.equal(e.files.size, 3);
});

test('editing bundle conflict choices uses only the compact snapshot and invalidates every previous resource approval', async () => {
  const { e, session, source, options } = await fixture(); e.locals.characters = clone(source.sources.characters);
  const row = e.locals.characters.archives[0]; row.document.name = 'Local Alice'; row.head.name = row.document.name;
  row.head.bytes = file(row.document).size; e.locals.characters.usage.bytes = row.head.bytes;
  await session.preview(); let reads = 0;
  for (const [target, method] of [[options.workflowStore,'backup'],[options.poolStore,'backup'],[options.characterStore,'backup'],[options.images,'inspect'],[options.configuration,'preview']]) {
    // Configuration is frozen; its calls are not part of a choice snapshot either (covered by worker RPC tests).
    if (Object.isFrozen(target)) continue;
    const original = target[method]; target[method] = async (...args) => { reads++; return original(...args); };
  }
  const chosen = await session.choose({ 'archive:alice': 'local' });
  assert.equal(chosen.characterSummary.kept, 2); assert.equal(chosen.needsRecheck, true); assert.equal(chosen.ready, false);
  assert.equal(chosen.planDigest, ''); assert.deepEqual(chosen.images, []); assert.equal(chosen.vibe, null); assert.equal(chosen.poolSummary, null); assert.equal(reads, 0);
  assert.equal(chosen.summary.workflows.versions, 2);
  const rechecked = await session.preview(chosen.decisions); assert.equal(rechecked.ready, true); assert.ok(reads > 0);
  const changedBack = await session.choose({ 'archive:alice': 'incoming' }); assert.equal(changedBack.ready, false); assert.equal(changedBack.planDigest, '');
});

test('unconfirmed environment, changed configuration, changed image state and missing locks do not start a restore', async () => {
  const { e, session } = await fixture(), view = await session.preview();
  await assert.rejects(session.restore(view, { confirmed: true }), /原环境/); assert.deepEqual(writes(e), []);
  e.settings.profiles.comfy.model = 'local change'; await assert.rejects(session.restore(view, consent), /确认后/); assert.deepEqual(writes(e), []);
  const fresh = await session.preview(); e.files.set(fresh.images[0].url, data);
  await assert.rejects(session.restore(fresh, consent), /确认后/); assert.deepEqual(writes(e), []);
  e.lockUnavailable = true; await assert.rejects(session.restore(await session.preview(), consent), /另一页面/); assert.deepEqual(writes(e), []);
});

test('a different original at the destination is a blocking conflict, never an overwrite', async () => {
  const { e, session } = await fixture(); e.conflict = '/user/images/pool.png'; const view = await session.preview();
  assert.equal(view.ready, false); await assert.rejects(session.restore(view, consent), /冲突/); assert.equal(e.files.size, 0); assert.deepEqual(writes(e), []);
});

test('a lost original acknowledgement is explicitly resumed from receipts without duplicate uploads', async () => {
  const { e, session, reopen } = await fixture(); e.afterImage = () => { throw Error('lost acknowledgement'); };
  await assert.rejects(session.restore(await session.preview(), consent), { code: 'storyboard_bundle_restore_partial' }); assert.equal(e.files.size, 1); assert.equal(e.records.get('bundle').phase, 'originals');
  session.close(); e.afterImage = null; const next = await reopen(); await next.restore(await next.preview(), consent);
  assert.equal(e.files.size, 5); assert.equal(e.events.filter(x => x === 'image').length, 5);
});

test('failure at each later store keeps originals and explicitly resumes without changing fixed versions', async () => {
  for (const phase of ['workflows','pools','characters','vibes','mutation']) {
    const { e, session, reopen } = await fixture(); e.failAt = phase;
    await assert.rejects(session.restore(await session.preview(), consent)); assert.equal(e.files.size, 5); assert.equal(e.chat.storyboardImages, undefined);
    session.close(); e.failAt = ''; const next = await reopen(); await next.restore(await next.preview(), consent);
    assert.equal(e.events.filter(x => x === 'image').length, 5); assert.equal(e.locals.workflows.workflows[0].head.version, 2); assert.equal(e.locals.characters.archives[0].document.comfy.implementations[0].workflow.version, 1);
  }
});

test('an unconfirmed settings save leaves before/after recovery and forbids automatic bundle replay', async () => {
  const { e, session, reopen } = await fixture(); e.failAt = 'persist';
  await assert.rejects(session.restore(await session.preview(), consent)); assert.equal(e.records.get('bundle').phase, 'verified'); assert.equal(e.mutation.phase, 'uncertain');
  assert.equal(e.chat.storyboardImages.length, 1); assert.ok(e.mutation.patch.length); assert.equal(e.files.size, 5);
  await assert.rejects((await reopen()).preview(), /配置有待核对/);
});

test('a narrative edit during resources does not overwrite the live configuration or discard restored originals', async () => {
  const { e, session } = await fixture(); e.afterImage = () => { e.messages[0].mes = 'edited meanwhile'; };
  await assert.rejects(session.restore(await session.preview(), consent), /正文已变化/); assert.equal(e.chat.storyboardImages, undefined); assert.equal(e.mutation, null); assert.equal(e.files.size, 5);
});

test('a concurrently added local role is never overwritten by an earlier bundle approval', async () => {
  const { e, source, session, reopen } = await fixture(); let changed = false;
  e.afterImage = () => {
    if (changed) return; changed = true; const row = clone(source.sources.characters.archives[0]);
    row.head.id = 'local-only'; e.locals.characters.archives = [row]; e.locals.characters.usage = { count: 1, bytes: row.head.bytes, bindings: 0 };
  };
  await assert.rejects(session.restore(await session.preview(), consent), { code: 'storyboard_bundle_restore_partial' });
  assert.equal(e.locals.characters.archives[0].head.id, 'local-only'); assert.equal(e.chat.storyboardImages, undefined); assert.equal(e.records.get('bundle').phase, 'metadata');
  e.afterImage = null; const next = await reopen(); await next.restore(await next.preview(), consent);
  assert.deepEqual(e.locals.characters.archives.map(row => row.head.id), ['alice', 'local-only']); assert.equal(e.events.filter(x => x === 'image').length, 5);
});

test('a bad readback of a restored fixed workflow stops before pool, role or configuration writes', async () => {
  const { e, session } = await fixture(); e.afterStore = key => { if (key === 'workflows') e.locals.workflows.workflows = []; };
  await assert.rejects(session.restore(await session.preview(), consent), /固定工作流/);
  assert.equal(e.locals.pools.pools.length, 0); assert.equal(e.locals.characters.archives.length, 0); assert.equal(e.mutation, null); assert.equal(e.records.get('bundle').phase, 'workflows');
});

test('a closed session stops between image writes without starting any later stage', async () => {
  const { e, session } = await fixture(); e.afterImage = () => session.close();
  await assert.rejects(session.restore(await session.preview(), consent), { code: 'storyboard_bundle_restore_partial' });
  assert.equal(e.files.size, 1); assert.equal(e.locals.workflows.workflows.length, 0); assert.equal(e.mutation, null);
});

test('another source, another chat, stale character recovery and changed account are not inferred to be the same environment', async () => {
  const { e, options, session } = await fixture();
  await assert.rejects(createStoryboardBundleRestoreSession({ ...options, chatKey: 'other-chat' }), /原 ST/);
  await assert.rejects(createStoryboardBundleRestoreSession({ ...options, namespace: 'st-user:someone-else' }), /原 ST/);
  e.records.set('characters', { phase: 'metadata' }); await assert.rejects(session.preview(), /独立角色恢复/); e.records.clear();
  e.records.set('bundle', { phase: 'pools', sourceDigest: 'f'.repeat(64), chatHash: await vibeDigest(chatKey) }); await assert.rejects(session.preview(), /另一份/); e.records.clear();
  e.active = false; await assert.rejects(session.preview(), /页面已变化/); assert.deepEqual(writes(e), []);
});

test('bundle and legacy role checkpoints keep separate legal phases and require the bundle chat identity', () => {
  const base = { namespace, version: 1, sourceDigest: 'a'.repeat(64), planDigest: 'b'.repeat(64), phase: 'pools', revision: 1, createdAt: 1, updatedAt: 1 };
  const bundle = { ...base, key: JSON.stringify([namespace, 'bundle']), kind: 'bundle', chatHash: 'c'.repeat(64) };
  assert.equal(validateResourceRestoreCheckpoint(bundle).phase, 'pools');
  assert.throws(() => validateResourceRestoreCheckpoint({ ...bundle, chatHash: undefined }));
  const role = { ...base, key: JSON.stringify([namespace, 'characters']), kind: 'characters' };
  assert.throws(() => validateResourceRestoreCheckpoint(role)); assert.equal(validateResourceRestoreCheckpoint({ ...role, phase: 'metadata' }).kind, 'characters');
});
