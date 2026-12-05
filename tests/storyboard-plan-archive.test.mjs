import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { STORYBOARD_SCHEMA_VERSION, normalizeStoryboardState } from '../features/storyboard/qianmu-storyboard.js';
import { prepareConfigRestore } from '../features/config/qianmu-config-connections.js';
import { clone, mergeDefaults } from '../qianmu-storyboard-utils.js';

const source = await readFile(new URL('../index.js', import.meta.url), 'utf8');
const store = await readFile(new URL('../qianmu-blobstore.js', import.meta.url), 'utf8');

test('terminal storyboard plans use an additive private archive store', () => {
  assert.equal(STORYBOARD_SCHEMA_VERSION, 24);
assert.match(store, /const DB_VERSION = 16/);
  assert.match(store, /STORE_STORYBOARD_PLAN_ARCHIVES = 'storyboard_plan_archives'/);
  assert.match(store, /onupgradeneeded[\s\S]*createObjectStore\(STORE_STORYBOARD_PLAN_ARCHIVES\)/);
  assert.match(store, /STORE_STORYBOARD_PLAN_ARCHIVES\]: \{[^}]*recoverable: false/);
  assert.match(store, /CHAT_SCOPED_CLEARABLE_STORES[\s\S]*STORE_STORYBOARD_PLAN_ARCHIVES/);
});

test('plan archive writes commit as one transaction and reads stay bounded', () => {
  const write = store.slice(store.indexOf('export async function putStoryboardPlanArchives'), store.indexOf('export async function getStoryboardPlanArchives'));
  assert.match(write, /db\.transaction\(STORE_STORYBOARD_PLAN_ARCHIVES, 'readwrite'\)/);
  assert.match(write, /transaction\.oncomplete/);
  assert.match(write, /transaction\.onabort/);
  assert.match(write, /transaction\.abort\(\)/);
  assert.match(store, /export async function getStoryboardPlanArchives[\s\S]*?\.slice\(0, 300\)/);
});

test('archived summaries preserve UI identity without recreating heavy defaults', () => {
  const normalized = normalizeStoryboardState({
    shotPlans: [{
      id: 'plan-a', chatKey: 'chat-a', status: 'completed', archiveRef: 'chat-a␟plan-a', archiveVersion: 1,
      hasContinuityLedger: true, createdAt: 1, updatedAt: 2,
      shots: [{ id: 'shot-a', status: 'completed', hasPrompt: true, resultIds: ['image-a'] }],
    }],
  });
  const plan = normalized.shotPlans[0];
  assert.equal(plan.archiveRef, 'chat-a␟plan-a');
  assert.equal(plan.continuityLedger, null);
  assert.equal(plan.hasContinuityLedger, true);
  assert.equal(plan.shots[0].hasPrompt, true);
  assert.equal(plan.shots[0].shotSpec, null);
  assert.deepEqual(plan.shots[0].resultIds, ['image-a']);

  const active = normalizeStoryboardState({
    shotPlans: [{ id: 'plan-b', status: 'generating', shots: [{ id: 'shot-b', status: 'generating', prompt: 'portrait' }] }],
  }).shotPlans[0];
  assert.equal(active.archiveRef, '');
  assert.equal(active.shots[0].hasPrompt, true);
  assert.ok(active.shots[0].shotSpec, 'working plans keep the complete normalized shot contract');
});

test('heavy settings shrink only after durable storage and terminal revalidation', () => {
  const archive = source.slice(source.indexOf('async function storyboardArchiveShotPlans'), source.indexOf('function storyboardSchedulePlanArchive'));
  const writeAt=archive.indexOf('await preserveCapturedPlanArchives(captures, blobStore.putStoryboardPlanArchives)');
  assert.ok(writeAt>=0&&writeAt<archive.indexOf('state.shotPlans[index] = storyboardPlanLightweightSummary'));
  assert.match(archive,/for \(const item of stored\)/,'summaries must reference the actual committed key, not the original colliding key');
  assert.match(archive, /epoch !== storyboardPlanArchiveEpoch/);
  assert.match(archive, /Number\(current\.updatedAt \|\| 0\) !== item\.updatedAt/);
  assert.match(archive, /storyboardPlanIsTerminal\(current\)/);
  assert.match(source, /function storyboardPlanHasHeavyPayload[\s\S]*storyboardPlanIsTerminal\(plan\)/);
});

test('longest normalized plan identities retain both legacy and immutable variant references losslessly',()=>{
  const chatKey='c'.repeat(512),id='p'.repeat(200),base=`${chatKey}␟${id}`;
  for(const archiveRef of [base,base+'␟revision:'+'f'.repeat(64)]){
    const plan=normalizeStoryboardState({shotPlans:[{id,chatKey,status:'completed',archiveRef,shots:[{id:'s',hasPrompt:true}]}]}).shotPlans[0];
    assert.equal(plan.id,id);assert.equal(plan.chatKey,chatKey);assert.equal(plan.archiveRef,archiveRef);assert.ok(archiveRef.length<900);
    assert.equal(plan.shots[0].shotSpec,null,'normalization must not invent a new heavy payload for an archived variant');
  }
});

test('retry releases its own machine-local archive; a new full take leaves the previous archive intact', async () => {
  assert.match(source, /async function storyboardRetryPlan[\s\S]*if \(plan\.archiveRef\) await storyboardReleasePlanArchive\(plan\)[\s\S]*plan\.status = 'screening'/);
  const capture=await readFile(new URL('../features/storyboard/qianmu-storyboard-floor-capture.js',import.meta.url),'utf8');
  assert.match(capture,/ensurePlan[\s\S]*forceNew:true/);
  assert.doesNotMatch(capture,/storyboardReleasePlanArchive|deletePlanArchives/);
  assert.match(source, /async function storyboardHandleAutomaticCapture[\s\S]*if \(plan\.archiveRef\) await storyboardReleasePlanArchive\(plan\)/);
  assert.match(source, /shot\.hasPrompt \|\| String\(shot\.prompt \|\| ''\)\.trim\(\)/);
});

test('portable exports hydrate full plans while imports discard local references', async () => {
  assert.match(source, /async function exportConfig[\s\S]*plans:storyboardPlansForPortableExport/);
  const exporter=await readFile(new URL('../features/config/qianmu-config-export.js',import.meta.url),'utf8');
  assert.match(exporter,/await plans\(snapshot\.imagegen\.shotPlans,\{strict:true\}\)/);
  assert.match(source, /async function storyboardExportPackage[\s\S]*await storyboardPlansForPortableExport/);
  assert.match(source, /type: 'qianmu-storyboard', version: 6/);
  assert.match(source, /async function importConfig[\s\S]*prepareConfigRestore\(incoming, owner, DEFAULT_SETTINGS, preserveConnections/);
  const prepared=prepareConfigRestore({imagegen:{shotPlans:[{id:'portable-plan',status:'completed',archiveRef:'other-device',archiveVersion:1,archivedAt:12,shots:[{id:'shot',prompt:'kept'}]}]}},{},{},true,{clone,mergeDefaults,normalizeStoryboardState});
  for(const field of ['archiveRef','archiveVersion','archivedAt'])assert.equal(Object.hasOwn(prepared.imagegen.shotPlans[0],field),false,'portable configuration cannot reference another device archive');
  assert.equal(prepared.imagegen.shotPlans[0].shots[0].prompt,'kept');
  assert.doesNotMatch(source.slice(source.indexOf('async function importConfig('),source.indexOf('function exportTemplates(')), /clearStoryboardPlanArchives/, 'configuration replacement must not erase historical originals before committing settings');
  const importer=source.slice(source.indexOf('async function storyboardImportPackage'),source.indexOf('function storyboardRelinkRedrawSnapshot'));
  assert.match(importer, /prepareMutation[\s\S]*storyboardApplyPackageMutation/);
  assert.doesNotMatch(importer, /storyboardDeletePlanArchives|storyboardDeleteRecordSnapshots|storyboardSchedulePlanArchive|storyboardArchiveGallerySnapshots/,'pending import must keep old archives available for recovery');
});

test('storage cleanup invalidates references and lifecycle performs idle migration only', () => {
  assert.match(source, /const storageStoreHidden = \(name\) => [^\n]*\/\^\(storyboard\|video\)_\/\.test\(name\)/, 'data management does not offer storyboard plan archives for cleanup; they stay with their own module');
  assert.doesNotMatch(source.match(/const STORAGE_CHAT_CLEARABLE = [^\n]*/)[0], /video_|storyboard_/);
  assert.match(source, /cleared\.has\('storyboard_plan_archives'\)[\s\S]*delete plan\.archiveRef/);
  assert.match(source, /const appReadyHandler[\s\S]*storyboardSchedulePlanArchive\(1200\)/);
  const appReady = source.slice(source.indexOf('const appReadyHandler'), source.indexOf('const personaChangedHandler'));
  assert.doesNotMatch(appReady, /getStoryboardPlanArchives/, 'startup migration must not scan archived plan details');
  assert.match(source, /clean\('storyboard queue'[\s\S]*storyboardPlanArchiveEpoch\+\+[\s\S]*storyboardPlanArchiveCache\.clear/);
});
