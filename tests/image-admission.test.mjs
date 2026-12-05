import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import * as floorTakes from '../features/storyboard/qianmu-storyboard-floor-take.js';
import {storyboardAutomaticJobEnabled} from '../features/storyboard/qianmu-storyboard.js';
import { runningHubUsageFields } from '../features/comfy/qianmu-runninghub-usage.js';
import { readFile } from 'node:fs/promises';
import { generateDirectImage, isDirectImageTransportError } from '../features/gallery/qianmu-image-direct.js';
import { createImageAdmission, createImageAdmissionIdentity, createImageHistorySeeds, resolveImageAccountNamespace } from '../qianmu-image-admission.js';
import { beginImageAttempt, continueImageAttempt, claimImageAttempt, preflightImageAttempts, importImageAttempts, settleImageAttempt, imageAttemptScopeKey, summarizeImageAttempts, IMAGE_RESERVATION_TTL_MS } from '../features/gallery/qianmu-image-attempts.js';
import { inspectComfyImageExecution, requireComfyExecution } from '../features/comfy/qianmu-comfy-audit.js';

const NOW = 1_780_000_000_000;
const job = (extra = {}) => ({ id: 'job-a', chatKey: 'chat-a', messageRef: { messageKey: 'floor-a', revisionId: 'rev-a' },
  prompt: 'garden', target: 'floor', automatic: true, profile: { count: '1' }, shotType: 'environment',
  paragraphAnchor: { paragraphIndex: 1 }, ...extra });
function storage(rows = new Map()) {
  let time = NOW, closed = false;
  const run = (scope, fn) => {
    if (closed) throw new Error('closed store');
    const key = imageAttemptScopeKey(scope), result = fn(rows.get(key));
    rows.set(key, structuredClone(result.ledger)); return result;
  };
  return {
    rows, advance: ms => { time += ms; }, close: () => { closed = true; },
    preflight:async groups=>{for(const group of groups){const result=preflightImageAttempts(rows.get(imageAttemptScopeKey(group.scope)),group.scope,group.inputs,group.history,time);if(!result.ok)return result;}return {ok:true};},
    claim: async (scope, input, seeds = []) => run(scope, value => claimImageAttempt(importImageAttempts(value, scope, seeds, time), scope, input, time)),
    begin: async (scope, input) => run(scope, value => beginImageAttempt(value, scope, input, time)),
    continue: async (scope, input) => run(scope, value => continueImageAttempt(value, scope, input, time)),
    settle: async (scope, input) => run(scope, value => settleImageAttempt(value, scope, input, time)),
    inspect: scope => summarizeImageAttempts(rows.get(imageAttemptScopeKey(scope)), scope, time),
  };
}
const setup = (options = {}) => {
  const store = options.store || storage();
  return { store, runtime: createImageAdmission({ store, account: async () => 'account-a', ownerId: 'page-a', ...options }) };
};
const admit = (runtime, value, extra = {}) => runtime.admit(value, { maxAutomatic: 3, ...extra });
const scopeOf = value => ({ namespace: 'account-a', chatKey: value.chatKey, messageKey: value.messageRef.messageKey, revisionId: value.messageRef.revisionId });

function candidateJob(batch=3,count=1) {
  return job({source:'comfy',profile:{model:'comfy-workflow',count:String(count),comfyOutputNodeId:'save'},payload:{prompt:'scene',parameters:{count,
    workflow:{prompt:{class_type:'CLIPTextEncode',inputs:{text:'%qianmu_prompt%'}},image:{class_type:'EmptyImage',inputs:{width:512,height:512,batch_size:batch}},save:{class_type:'SaveImage',inputs:{images:['image',0]}}}}}});
}
function freezeCandidates(value) {
  const policy={version:2,automatic:true,maxImages:8,outputNodeIds:['save'],allowUnverified:false};
  value.comfyExecution=requireComfyExecution(inspectComfyImageExecution({prompt:value.payload.prompt,model:value.profile.model,parameters:value.payload.parameters,comfyExecution:policy}),policy);
}
test('real admission budgets one narrative shot for a verified three/eight-candidate graph, never payload count',async()=>{
  for(const [batch,count] of [[3,1],[8,1],[3,8]]){
    const e=setup(),value=candidateJob(batch,count);
    assert.equal(await e.runtime.preflight([value],{maxAutomatic:1}),true);assert.equal(e.store.rows.size,0);
    freezeCandidates(value);assert.equal(await e.runtime.admit(value,{maxAutomatic:1}),true);
    await e.runtime.beforeSubmit(value);await e.runtime.settle(value,'succeeded');
    assert.equal(e.store.inspect(scopeOf(value)).automaticUsed,1);
    await assert.rejects(e.runtime.admit({...candidateJob(batch,count),id:'repeat'},{maxAutomatic:1}),{code:'image_attempt_already_generated'});
  }
});
test('actual admission rejects unknown/over-limit candidate graphs, changed receipts and v1 batch expansion without writing',async()=>{
  for(const make of [()=>candidateJob(9),()=>candidateJob('3'),()=>{const value=candidateJob();freezeCandidates(value);value.payload.parameters.workflow.image.inputs.batch_size=2;return value;},
    ()=>{const value=candidateJob();value.comfyExecution={version:1,automatic:true,maxImages:1,outputNodeIds:['save'],expectedImages:1,allowUnverified:false};return value;}]){
    const e=setup(),value=make();await assert.rejects(e.runtime.preflight([value],{maxAutomatic:1}));
    await assert.rejects(e.runtime.admit(value,{maxAutomatic:1}));assert.equal(e.store.rows.size,0);
  }
  const e=setup();await assert.rejects(e.runtime.preflight([job({source:'novel',profile:{count:'3'}})],{maxAutomatic:1}),{code:'image_attempt_count'});
});

for(const count of [7,13,21])test(`read-only ${count}-job preflight preserves capacity but is not a dispatch receipt`,async()=>{
  const e=setup(),jobs=Array.from({length:count},(_,index)=>job({id:`job-${index}`,prompt:`scene-${index}`}));
  assert.equal(await e.runtime.preflight(jobs,{maxAutomatic:count}),true);assert.equal(e.store.rows.size,0);
  await assert.rejects(e.runtime.beforeSubmit(jobs[0]),{code:'image_attempt_missing_reservation'});
  assert.ok(jobs.every(value=>!value.imageAdmission&&value.imageAccountNamespace==='account-a'));
  for(const value of jobs)await e.runtime.admit(value,{maxAutomatic:count});
  assert.equal(e.store.inspect(scopeOf(jobs[0])).attempts,count);
  await assert.rejects(e.runtime.preflight([job({id:'extra',prompt:'extra'})],{maxAutomatic:count}),{code:'image_attempt_budget_exhausted'});
});

test('batch preflight rejects a known full ledger, foreign account, modified jobs and missing storage support without claiming',async()=>{
  const e=setup(),first=job(),scope=scopeOf(first);
  e.store.rows.set(imageAttemptScopeKey(scope),importImageAttempts(null,scope,Array.from({length:250},(_,index)=>({attemptId:`old-${index}`,logicalShotId:`old-${index}`,operationKey:`old-${index}`,automaticSlot:false,status:'unknown'})),NOW));
  const before=JSON.stringify([...e.store.rows]),jobs=Array.from({length:7},(_,i)=>job({id:`next${i}`,prompt:`scene${i}`}));
  await assert.rejects(e.runtime.preflight(jobs,{maxAutomatic:7}),{code:'image_attempt_ledger_full'});assert.equal(JSON.stringify([...e.store.rows]),before);
  let accountCalls=0;const other=setup({account:async()=>++accountCalls===1?'account-a':'account-b'});
  await assert.rejects(other.runtime.preflight([job()],{maxAutomatic:3}),{code:'image_attempt_account_changed'});assert.equal(other.store.rows.size,0);
  const mutable=job(),modified=setup({account:async()=>{mutable.prompt+=' changed';return 'account-a';}});
  await assert.rejects(modified.runtime.preflight([mutable],{maxAutomatic:3}),{code:'image_attempt_identity'});assert.equal(modified.store.rows.size,0);
  const unsupported=setup();delete unsupported.store.preflight;
  await assert.rejects(unsupported.runtime.preflight([job()],{maxAutomatic:3}),{code:'image_attempt_storage'});
});

test('an account-pinned image never claims under a different account or ambiguous stored provenance',async()=>{
  const foreign=job({imageAccountNamespace:'account-a'}),other=setup({account:async()=> 'account-b'});
  await assert.rejects(other.runtime.preflight([foreign],{maxAutomatic:3}),{code:'image_attempt_account_changed'});
  await assert.rejects(admit(other.runtime,foreign),{code:'image_attempt_account_changed'});
  assert.equal(other.store.rows.size,0);
  await assert.rejects(createImageAdmissionIdentity(job({imageAccountNamespace:'account-a',imageAdmission:{namespace:'account-b'}}),'account-a'),{code:'image_attempt_identity'});
});

test('service-mode manual retries route to original review before fee consent or a fresh reservation',async()=>{
  let prompts=0;const e=setup({confirm:async()=>{prompts++;return true;}}),old=job();
  await admit(e.runtime,old);await e.runtime.beforeSubmit(old);await e.runtime.settle(old,'unknown');
  const next=job({id:'manual-service',automatic:false,source:'novel',connection:{imageTransport:'service'}});
  await assert.rejects(admit(e.runtime,next),{code:'image_attempt_service_review_required'});
  assert.equal(prompts,0);assert.equal(e.store.inspect(scopeOf(old)).attempts,1);
});

test('account scope uses the real ST account, not an unresolved helper fallback or persona', async () => {
  const resolve = (module, fetchImpl = () => assert.fail('unnecessary account network')) => resolveImageAccountNamespace({ loadUser: async () => module, fetchImpl });
  assert.equal(await resolve({ currentUser: { handle: 'alice' }, accountsEnabled: true }), 'st-user:alice');
  assert.equal(await resolve({ currentUser: null, accountsEnabled: false }, async () => new Response(JSON.stringify({ handle: 'default-user' }))), 'st-user:default-user');
  let calls = 0;
  const namespace = await resolve({ accountsEnabled: true, getCurrentUserHandle: () => 'default-user' }, async (url, init) => {
    calls++; assert.equal(url, '/api/users/me'); assert.equal(init.cache, 'no-store');
    return new Response(JSON.stringify({ handle: 'bob' }));
  });
  assert.equal(namespace, 'st-user:bob'); assert.equal(calls, 1);
});

test('missing or unauthorized account identity blocks instead of sharing a default budget', async () => {
  for (const response of [new Response('{}', { status: 401 }), new Response('{}'), new Response('{')]) {
    await assert.rejects(resolveImageAccountNamespace({ loadUser: async () => { throw new Error('older ST'); }, fetchImpl: async () => response }), { code: 'image_attempt_account' });
  }
});

test('uninitialized account flags and stalled module loading cannot invent a shared account or block forever', async () => {
  await assert.rejects(resolveImageAccountNamespace({ loadUser: async () => ({ accountsEnabled: false }), fetchImpl: async () => new Response('{}', { status: 403 }) }), { code: 'image_attempt_account' });
  await assert.rejects(resolveImageAccountNamespace({ timeoutMs: 100, loadUser: () => new Promise(() => {}), fetchImpl: () => assert.fail('expired import must not continue') }), { code: 'image_attempt_account' });
});

test('logical shots ignore model, artist and seed but separate source paragraphs and explicit variants', async () => {
  const original = await createImageAdmissionIdentity(job(), 'account-a');
  const restyled = await createImageAdmissionIdentity(job({ source: 'other', artistString: 'another artist', profile: { seed: '25' } }), 'account-a');
  assert.deepEqual(original, restyled);
  for (const patch of [{ paragraphAnchor: { paragraphIndex: 2 } }, { requestIndex: 2 }, { shotType: 'closeup' }]) {
    assert.notEqual((await createImageAdmissionIdentity(job(patch), 'account-a')).logicalShotId, original.logicalShotId);
  }
  await assert.rejects(createImageAdmissionIdentity(job({ target: 'gallery', messageRef: null }), 'account-a'), { code: 'image_attempt_identity' });
  assert.equal((await createImageAdmissionIdentity(job({ target: 'gallery', messageRef: null, automatic: false }), 'account-a')).scope.messageKey, 'gallery-only');
});

test('two pages cannot reserve the same scene through different UI entry points', async () => {
  const rows = new Map(), a = setup({ store: storage(rows) }), b = setup({ store: storage(rows), ownerId: 'page-b' });
  const results = await Promise.allSettled([admit(a.runtime, job()), admit(b.runtime, job({ id: 'job-b', automatic: false, attempt: 2 }))]);
  assert.equal(results.filter(value => value.status === 'fulfilled').length, 1);
  assert.equal(results.find(value => value.status === 'rejected').reason.code, 'image_attempt_busy');
});

test('duplicate clicks on the same in-memory job fail while account resolution is still pending', async () => {
  let ready,calls=0; const { runtime } = setup({ account: () => ++calls===1
    ? new Promise(resolve => { ready = resolve; }) : Promise.resolve('account-a') });
  const value = job(), pending = admit(runtime, value);
  await assert.rejects(admit(runtime, value), { code: 'image_attempt_busy' });
  ready('account-a'); assert.equal(await pending, true);
});

test('success and uncertain outcomes persist across refreshed runtimes and exhaust automatic slots', async () => {
  const { runtime, store } = setup();
  const a = job(); await admit(runtime, a, { maxAutomatic: 1 }); await runtime.beforeSubmit(a); await runtime.settle(a, 'unknown');
  const refreshed = setup({ store: storage(store.rows), ownerId: 'new-page' });
  await assert.rejects(admit(refreshed.runtime, job({ id: 'next', prompt: 'different garden' }), { maxAutomatic: 1 }), { code: 'image_attempt_budget_exhausted' });
  await assert.rejects(admit(refreshed.runtime, job({ id: 'same' })), { code: 'image_attempt_confirmation_required' });
});

test('expired dispatch is uncertain, not permanently busy and not free after a crash', async () => {
  const { runtime, store } = setup(), original = job();
  await admit(runtime, original); await runtime.beforeSubmit(original); store.advance(IMAGE_RESERVATION_TTL_MS + 1);
  const copied = storage(store.rows); copied.advance(IMAGE_RESERVATION_TTL_MS + 1);
  let confirmations = 0;
  const next = setup({ store: copied, ownerId: 'new-page', confirm: async () => { confirmations++; return true; } });
  await admit(next.runtime, job({ id: 'retry', automatic: false, imageAdmission: original.imageAdmission }));
  assert.equal(confirmations, 1); assert.equal(copied.inspect(scopeOf(original)).automaticUsed, 1);
});

test('all manual entry types share uncertain-result confirmation; declining sends nothing', async () => {
  for (const kind of ['log', 'inline', 'gallery']) {
    let confirmations = 0; const { runtime } = setup({ confirm: async () => { confirmations++; return false; } });
    const original = job(); await admit(runtime, original); await runtime.beforeSubmit(original); await runtime.settle(original, 'unknown');
    await assert.rejects(admit(runtime, job({ id: `retry-${kind}`, automatic: false, imageAdmission: original.imageAdmission })), { code: 'image_attempt_confirmation_required' });
    assert.equal(confirmations, 1);
  }
});

test('ambiguous manual retry consent cannot reserve a new image or alter the original fee history',async()=>{
  for(const consent of [undefined,null,0,1,'true','1',{}]){
    const {runtime,store}=setup({confirm:async(_title,message)=>{assert.match(message,/确认已结束/);return consent;}}),original=job();
    await admit(runtime,original);await runtime.beforeSubmit(original);await runtime.settle(original,'unknown');const before=JSON.stringify([...store.rows]);
    await assert.rejects(()=>admit(runtime,job({id:'retry',automatic:false,imageAdmission:original.imageAdmission})),{code:'image_attempt_confirmation_required'});
    assert.equal(JSON.stringify([...store.rows]),before);
  }
});

test('manual cloud retry consent accepts explicit unknown-fee risk without claiming the platform ended',async()=>{
  for(const baseUrl of ['https://www.runninghub.cn','https://www.runninghub.ai/task/openapi','https://cloud.comfy.org','https://example.run.comfy.app']){
    let prompts=0;const {runtime,store}=setup({confirm:async(_title,message)=>{
      prompts++;assert.match(message,/先核对平台任务和账单/);assert.match(message,/仍在运行时请取消/);
      assert.match(message,/无法确认.*明确接受可能重复计费/);assert.match(message,/一次新的生图请求/);assert.doesNotMatch(message,/确认已结束|无法判断时请取消/);return true;
    }}),original=job();
    await admit(runtime,original);await runtime.beforeSubmit(original);await runtime.settle(original,'unknown');
    const next=job({id:'cloud-retry',automatic:false,source:'comfy',connection:{baseUrl},imageAdmission:original.imageAdmission});
    assert.equal(await admit(runtime,next),true);assert.equal(prompts,1);assert.equal(store.inspect(scopeOf(original)).attempts,2);
    assert.equal(Object.hasOwn(next,'ended'),false);assert.deepEqual(next.confirmedImageAttempts,['job-a']);
  }
});

test('non-cloud, NAI and invalid cloud roots retain the exact existing uncertain-result warning',async()=>{
  const previous='原请求可能已受理或扣费。请先核对渠道任务和账单并确认已结束；无法判断时请取消。原结果及费用仍可能未知，继续会发起一次新的生图请求。';
  for(const patch of [{source:'comfy',connection:{baseUrl:'https://my-comfy.test'}},{source:'novel',connection:{baseUrl:'https://www.runninghub.cn'}},
    {source:'comfy',connection:{baseUrl:'https://www.runninghub.cn/not-an-api-root'}}]){
    const {runtime}=setup({confirm:async(_title,message)=>{assert.equal(message,previous);return false;}}),original=job();
    await admit(runtime,original);await runtime.beforeSubmit(original);await runtime.settle(original,'unknown');
    await assert.rejects(admit(runtime,job({id:'retry',automatic:false,imageAdmission:original.imageAdmission,...patch})),{code:'image_attempt_confirmation_required'});
  }
});

test('declining cloud fee-risk confirmation leaves reservations and provider dispatch unchanged',async()=>{
  const {runtime,store}=setup({confirm:async()=>false}),original=job();let dispatched=0;
  await admit(runtime,original);await runtime.beforeSubmit(original);await runtime.settle(original,'unknown');const before=JSON.stringify([...store.rows]);
  const next=job({id:'declined-cloud',automatic:false,source:'comfy',connection:{baseUrl:'https://www.runninghub.cn'},imageAdmission:original.imageAdmission});
  await assert.rejects(async()=>{await admit(runtime,next);await runtime.beforeSubmit(next);dispatched++;},{code:'image_attempt_confirmation_required'});
  assert.equal(dispatched,0);assert.equal(JSON.stringify([...store.rows]),before);
  await assert.rejects(runtime.beforeSubmit(next),{code:'image_attempt_missing_reservation'});
});

test('a confirmation becomes invalid if a previously unseen uncertain attempt appears', async () => {
  const store = storage(), original = job(); let confirmations = 0;
  const { runtime } = setup({ store, confirm: async () => {
    confirmations++;
    const ledger = store.rows.get(imageAttemptScopeKey(scopeOf(original)));
    ledger.entries.push({ ...ledger.entries[0], attemptId: 'other-uncertain' });
    return true;
  } });
  await admit(runtime, original); await runtime.beforeSubmit(original); await runtime.settle(original, 'unknown');
  await assert.rejects(admit(runtime, job({ id: 'retry', automatic: false, imageAdmission: original.imageAdmission })), { code: 'image_attempt_confirmation_required' });
  assert.equal(confirmations, 1);
});

test('a known upstream rejection releases a slot while manual redraw stays in the existing automatic group', async () => {
  const { runtime, store } = setup(), original = job();
  await admit(runtime, original, { maxAutomatic: 1 }); await runtime.beforeSubmit(original); await runtime.settle(original, 'rejected');
  const replacement = job({ id: 'replacement' }); await admit(runtime, replacement, { maxAutomatic: 1 });
  await runtime.beforeSubmit(replacement); await runtime.settle(replacement, 'succeeded');
  const redraw = job({ id: 'redraw', automatic: false, imageAdmission: replacement.imageAdmission });
  await admit(runtime, redraw, { maxAutomatic: 1 });
  assert.equal(store.inspect(scopeOf(original)).automaticUsed, 1);
  await admit(runtime, job({ id: 'supplement', automatic: false, manualSupplement: true, paragraphAnchor: { paragraphIndex: 3 } }), { maxAutomatic: 1 });
  assert.equal(store.inspect(scopeOf(original)).automaticUsed, 1);
});

test('only a live receipt can continue a known 429 retry; clearing its ledger stops further POSTs', async () => {
  const { runtime, store } = setup(), original = job(); await admit(runtime, original);
  await runtime.beforeSubmit(original); await runtime.beforeSubmit(original);
  assert.equal(store.inspect(scopeOf(original)).attempts, 1);
  store.rows.clear();
  await assert.rejects(runtime.beforeSubmit(original), { code: 'image_attempt_missing_dispatch' });
  const refreshed = setup({ store: storage(store.rows) });
  await assert.rejects(refreshed.runtime.beforeSubmit(original), { code: 'image_attempt_missing_reservation' });
});

test('changed account and disabled authorization stop a reserved job before dispatch', async () => {
  let account = 'account-a'; const { runtime, store } = setup({ account: async () => account }), original = job();
  await admit(runtime, original); account = 'account-b';
  await assert.rejects(runtime.beforeSubmit(original), { code: 'image_attempt_account_changed' });
  account = 'account-a'; await assert.rejects(runtime.beforeSubmit(original, () => false), { code: 'image_attempt_cancelled' });
  await runtime.settle(original, 'not_submitted'); assert.equal(store.inspect(scopeOf(original)).automaticUsed, 0);
});

test('account change during the durable begin step blocks the next provider write',async()=>{
  let account='account-a';const store=storage(),begin=store.begin;
  store.begin=async(...args)=>{const result=await begin(...args);account='account-b';return result;};
  const {runtime}=setup({store,account:async()=>account}),value=job();
  await admit(runtime,value);
  await assert.rejects(runtime.beforeSubmit(value),{code:'image_attempt_account_changed'});
  await runtime.settle(value,'not_submitted');
  assert.equal(store.inspect(scopeOf(value)).automaticUsed,0);
});

test('account change after a durable claim releases the original reservation before dispatch',async()=>{
  let account='account-a',begins=0;const store=storage(),claim=store.claim,begin=store.begin;
  store.claim=async(...args)=>{const result=await claim(...args);account='account-b';return result;};
  store.begin=async(...args)=>{begins++;return begin(...args);};
  const {runtime}=setup({store,account:async()=>account}),value=job();
  await assert.rejects(admit(runtime,value),{code:'image_attempt_account_changed'});
  assert.equal(value.imageAdmission,undefined);
  assert.equal(begins,0);
  assert.equal(store.inspect(scopeOf(value)).automaticUsed,0);
});

test('late admission after a context change releases its reservation and never enters dispatch', async () => {
  const store = storage(), claim = store.claim; let valid = true;
  store.claim = async (...args) => { const result = await claim(...args); valid = false; return result; };
  const { runtime } = setup({ store }), original = job();
  await assert.rejects(admit(runtime, original, { valid: () => valid }), { code: 'image_attempt_cancelled' });
  assert.equal(store.inspect(scopeOf(original)).automaticUsed, 0); assert.equal(original.imageAdmission, undefined);
});

test('legacy results are conservatively imported without carrying prompts, keys or media', async () => {
  const { runtime } = setup(), original = job(), identity = await createImageAdmissionIdentity(original, 'account-a');
  const rows = [{ id: 'old-log', status: 'success', snapshot: { ...original, connection: { apiKey: 'secret' } } },
    { id: 'old-image', logId: 'old-log', url: 'data:image/png;base64,large', ...original }];
  const seeds = await createImageHistorySeeds(rows, identity);
  assert.equal(seeds.length, 1); assert.equal(seeds[0].automaticSlot, true);
  assert.doesNotMatch(JSON.stringify(seeds), /secret|garden|base64|connection/);
  await assert.rejects(admit(runtime, job({ id: 'next', prompt: 'other' }), { history: rows, maxAutomatic: 1 }), { code: 'image_attempt_budget_exhausted' });
});

test('legacy uncertain requests prompt once through common admission, not only the log button', async () => {
  let confirmations = 0; const { runtime } = setup({ confirm: async () => { confirmations++; return true; } });
  const original = job();
  await admit(runtime, job({ id: 'retry', automatic: false, attempt: 2 }), { history: [{ id: 'old', status: 'failed', submissionState: 'unknown', snapshot: original }] });
  assert.equal(confirmations, 1);
});

test('legacy log and its gallery images count once; a compact manual archive keeps its explicit budget provenance', async () => {
  const original = job(), identity = await createImageAdmissionIdentity(original, 'account-a');
  const seeds = await createImageHistorySeeds([
    { id: 'old-log', status: 'success', recordIds: ['image-a', 'image-b'], snapshot: original },
    { ...original, id: 'image-a', url: 'a.png', groupId: 'old-job' },
    { ...original, id: 'image-b', url: 'b.png', groupId: 'old-job' },
  ], identity);
  assert.equal(seeds.length, 1);
  const { runtime } = setup(), manual = job({ automatic: false }); await admit(runtime, manual);
  const compact = { ...manual, id: 'compact-image', url: 'c.png', snapshotRef: 'local-only', snapshot: undefined };
  const restored = await createImageHistorySeeds([compact], identity);
  assert.equal(restored[0].attemptId, manual.id); assert.equal(restored[0].automaticSlot, false);
});

test('legacy interrupted requests with a start time are uncertain even without newer submission-state fields', async () => {
  const original = job(), identity = await createImageAdmissionIdentity(original, 'account-a');
  const seeds = await createImageHistorySeeds([
    { id: 'cancelled-after-start', status: 'cancelled', startedAt: 123, snapshot: original },
    { id: 'never-started', status: 'cancelled', startedAt: 0, snapshot: original },
  ], identity);
  assert.equal(seeds.length, 1); assert.equal(seeds[0].status, 'unknown');
});

test('closing the plugin releases waiting requests, retains submitted uncertainty and blocks new work', async () => {
  const rows = new Map(), { runtime } = setup({ store: storage(rows) }), first = job(), second = job({ id: 'second', prompt: 'lake' });
  await admit(runtime, first); await admit(runtime, second); await runtime.beforeSubmit(first); await runtime.close();
  const summary = storage(rows).inspect(scopeOf(first));
  assert.equal(summary.automaticUsed, 1); assert.equal(summary.uncertain, 1); assert.equal(summary.pending, 0);
  await assert.rejects(admit(runtime, job({ id: 'later' })), { code: 'image_attempt_cancelled' });
});

test('storage refusal never creates a usable in-memory receipt', async () => {
  const { runtime } = setup({ store: { claim: async () => { throw Object.assign(new Error('full disk'), { code: 'image_attempt_storage' }); } } });
  const original = job(); await assert.rejects(admit(runtime, original), { code: 'image_attempt_storage' });
  await assert.rejects(runtime.beforeSubmit(original), { code: 'image_attempt_missing_reservation' });
});

const source = await readFile(new URL('../index.js', import.meta.url), 'utf8');
function section(name) {
  const found = new RegExp(`^(?:async )?function ${name}\\(`, 'm').exec(source);
  assert.ok(found, name); const tail = source.slice(found.index), next = tail.slice(1).search(/^(?:async )?function /m);
  return next < 0 ? tail : tail.slice(0, next + 1);
}
function liveHarness({ failure = '', confirm = async () => true } = {}) {
  const { store, runtime } = setup({ confirm }), state = { enabled: true, logs: [], automation: { autoCapture: true, autoGenerate: true } };
  const gallery = [], waiting = [], notices = [], writes = [];
  const context = vm.createContext({ ...floorTakes, runningHubUsageFields,storyboardAutomaticJobEnabled,
    clone: structuredClone, storyboardAdmission: runtime, storyboardImageAdmissionRuntime: async () => runtime, storyboardState: () => state,
    getChatKey: () => 'chat-a', storyboardValidatedAnchor: () => ({ valid: true, floor: 0 }),
    STORYBOARD_QUEUE_LIMIT: 8, storyboardQueue: waiting, storyboardActiveJobs: new Map(), storyboardQueueSettling: 0,
    storyboardQueueWindow: { reservedCount: 0, has: () => false, notify: () => {} },
    storyboardStopQueueBatches: () => {},
    getStoryboardGenerationPolicy: () => ({ maxImages: 1 }), storyboardGalleryRecords: () => gallery,storyboardFloorTakeReceipts:(()=>{const receipts=[];return()=>receipts;})(),
    resolveStoryboardJobModelIdentity: () => ({ modelFamily: 'openai' }),
    storyboardStartLog: value => { const log = { id: `log-${state.logs.length}`, status: 'queued', snapshot: structuredClone(value) }; state.logs.push(log); return log; },
    storyboardSetPlanStatus: () => {}, storyboardPlanForJob: () => null, storyboardPumpQueue: () => {},
    resolveImageAccountNamespace: async()=> 'account-a',
    saveSettings: () => {}, renderModal: () => {}, MODULE_NAME: 'isolated-test', console: { error: () => {}, warn: () => {} },
    storyboardMarkLogGenerating: value => { value.status = 'generating'; }, storyboardPipelineStage: () => {}, storyboardPipelineForLog: () => null,
    storyboardPrepareGatewayAssets: async () => ({}), storyboardResolveApiKey: async () => 'mock',
    storyboardGatewayRequest: value => ({ provider: 'openai', model: 'gpt-image-1', baseUrl: 'https://images.invalid', apiKey: 'mock', prompt: value.prompt, parameters: { count: 1 } }),
    directImageRuntime: async () => ({ isDirectImageTransportError, generateDirectImage: (input, options) => generateDirectImage(input, {
      ...options, fetchImpl: async (_url, init) => {
        if (init.method === 'GET') return new Response('{}');
        writes.push(init.method);
        if (failure === 'unknown') throw new TypeError('response lost');
        if (failure === 'rejected') return new Response('denied', { status: 401 });
        return new Response(JSON.stringify({ data: [{ b64_json: 'aW1hZ2U=' }] }));
      },
    }) }),
    storyboardConfirmGatewayModelBinding: () => assert.fail('post failures must not fall back'),
    storyboardPersistGatewayImage: async () => 'https://images.invalid/result.png',
    storyboardCreateRecord: (value, log, url) => ({ id: 'record', logId: log.id, snapshot: log.snapshot, url }),
    saveMetadata: async () => {}, storyboardArchiveGallerySnapshots: async () => {},
    storyboardFinishLog: (log, status, detail) => Object.assign(log, { status }, detail),
    toast: message => { notices.push(message); return false; },
  });
  vm.runInContext(['storyboardResultOwned', 'storyboardAssertResultOwner', 'storyboardSettleImageAdmission', 'storyboardQueueJob', 'storyboardDeliverGatewayResult', 'storyboardRunJob', 'storyboardReleaseWaitingJob', 'storyboardClearWaitingQueue', 'storyboardRetryLog'].map(section).join('\n'), context);
  return { context, state, gallery, waiting, notices, writes, store, runtime };
}
const liveJob = extra => job({ source: 'openai', profile: { count: '1', model: 'gpt-image-1' },
  payload: { prompt: 'garden', parameters: { count: 1 } }, connection: { baseUrl: 'https://images.invalid', credentialId: 'mock' }, ...extra });

test('real queue and runner reserve before POST, persist success and reject automatic duplicate after logs are cleared', async () => {
  const h = liveHarness(), original = liveJob();
  assert.equal(await h.context.storyboardQueueJob(original), true);
  assert.equal(h.store.inspect(scopeOf(original)).pending, 1); assert.equal(h.writes.length, 0);
  await h.context.storyboardRunJob(original, h.state.logs[0]);
  assert.equal(h.writes.length, 1); assert.equal(h.state.logs[0].status, 'success'); assert.equal(h.gallery.length, 1);
  assert.equal(h.store.inspect(scopeOf(original)).ledger.entries[0].status, 'succeeded');
  h.state.logs = []; h.gallery.length = 0;
  assert.equal(await h.context.storyboardQueueJob(liveJob({ id: 'duplicate' })), false);
  assert.equal(h.writes.length, 1);
});

test('real runner keeps an unknown POST occupied and a log retry uses the same confirmation layer', async () => {
  let confirmations = 0;
  const h = liveHarness({ failure: 'unknown', confirm: async () => { confirmations++; return false; } }), original = liveJob();
  await h.context.storyboardQueueJob(original); await h.context.storyboardRunJob(original, h.state.logs[0]);
  assert.equal(h.writes.length, 1); assert.equal(h.state.logs[0].submissionState, 'unknown');
  h.context.storyboardJobFromLog = log => ({ ...structuredClone(log.snapshot), id: 'retry', automatic: false, attempt: 2 });
  assert.equal(await h.context.storyboardRetryLog(h.state.logs[0]), false);
  assert.equal(confirmations, 1); assert.equal(h.writes.length, 1); assert.equal(h.store.inspect(scopeOf(original)).automaticUsed, 1);
});

test('real runner releases known rejection and queued cancellation, but never manufactures a paid success', async () => {
  const h = liveHarness({ failure: 'rejected' }), original = liveJob();
  await h.context.storyboardQueueJob(original); await h.context.storyboardRunJob(original, h.state.logs[0]);
  assert.equal(h.state.logs[0].status, 'failed'); assert.equal(h.store.inspect(scopeOf(original)).automaticUsed, 0);
  h.context.storyboardQueue = []; h.waiting.length = 0;
  const next = liveJob({ id: 'waiting' }); await h.context.storyboardQueueJob(next);
  h.context.storyboardClearWaitingQueue();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.store.inspect(scopeOf(original)).automaticUsed, 0); assert.equal(h.writes.length, 1); assert.equal(h.gallery.length, 0);
});

test('manual supplement provider retry uses the frozen log and never invokes LLM extraction again', async () => {
  let retried = 0;
  const plan = { id: 'supplement', origin: 'manual_supplement', floor: 0, status: 'failed' }, log = { id: 'log', snapshot: { planId: plan.id } };
  const context = vm.createContext({ storyboardState: () => ({ enabled: true, logs: [log] }), ctx: () => ({ chat: [{ mes: 'garden' }] }), getChatKey: () => 'chat',
    storyboardPlanRetries: new WeakSet(), storyboardRetryLog: async current => { assert.equal(current, log); retried++; return true; },
    storyboardCompilePrompt: () => assert.fail('must reuse provider snapshot'), toast: () => false,
  });
  vm.runInContext(section('storyboardRetryPlan'), context);
  assert.equal(await context.storyboardRetryPlan(plan), true); assert.equal(retried, 1);
});

test('supplement archive loading cannot overwrite another chat or start late LLM work', async () => {
  let chatKey = 'original', finish;
  const message = { mes: 'garden' }, state = { enabled: true, logs: [], target: 'unchanged' };
  const plan = { id: 'plan', floor: 0, origin: 'manual_supplement', status: 'failed', archiveRef: 'archive' };
  const context = vm.createContext({ storyboardState: () => state, ctx: () => ({ chat: [message] }), getChatKey: () => chatKey,
    storyboardPlanRetries: new WeakSet(), storyboardReleasePlanArchive: () => new Promise(resolve => { finish = resolve; }),
    storyboardCompilePrompt: () => assert.fail('stale archive must stop'), toast: () => false,
  });
  vm.runInContext(section('storyboardRetryPlan'), context);
  const pending = context.storyboardRetryPlan(plan); chatKey = 'another'; finish();
  assert.equal(await pending, false); assert.equal(state.target, 'unchanged');
});
