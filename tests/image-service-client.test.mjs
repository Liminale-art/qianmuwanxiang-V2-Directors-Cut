import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import * as floorTakes from '../features/storyboard/qianmu-storyboard-floor-take.js';
import { runningHubUsageFields } from '../features/comfy/qianmu-runninghub-usage.js';
import { createImageServiceClient, createImageServiceClientStore } from '../features/gallery/qianmu-image-service-client.js';
import { receiveServiceImage } from '../qianmu-service-recovery-action.js';
import { normalizeStoryboardState, sanitizeStoryboardSnapshot, storyboardAutomaticJobEnabled } from '../features/storyboard/qianmu-storyboard.js';
import { confirmImageAttemptResult, claimImageAttempt, beginImageAttempt } from '../features/gallery/qianmu-image-attempts.js';
import { captureForeignAccountOriginals } from '../features/storyboard/qianmu-storyboard-result-inbox.js';

const capability = { ok: true, schemaVersion: 1, taskLocatorVersion: 1, accountBindingVersion: 1, nativeReviewVersion: 1, scope: 'coordinated-endpoints-only', providers: ['novel'], protocols: ['novelai'], resultRetrieval: true, resultAcknowledgement: true };
const request = { provider: 'novel', protocol: 'novelai', apiKey: 'mock-only-key', model: 'nai-diffusion-5-full', prompt: 'garden' };
const job = (extra = {}) => ({ id: 'job-a', source: 'novel', logId: 'log-a', prompt: 'garden', target: 'gallery', chatKey: 'chat-a', automatic: false,
  profile: { model: request.model }, payload: { prompt: 'garden', parameters: { count: 1 } }, connection: { credentialId: 'mock-credential', baseUrl: 'https://image.invalid', imageTransport: 'service' },
  imageAdmission: { namespace: 'st-user:alice' }, ...extra });
const image = attemptId => ({ ok: true, images: [{ data: 'aW1hZ2U=', mime: 'image/png' }], serviceTask: { attemptId, resultStored: true, receipt: 'a'.repeat(64) } });
const response = (body, status = 200) => new Response(JSON.stringify(body), { status });
const deferred = () => { let resolve; return { promise: new Promise(yes => { resolve = yes; }), resolve: value => resolve(value) }; };
function setup(options = {}) {
  const rows = new Map(), calls = [], held = new Map(); let namespace = 'st-user:alice';
  const key = (ns, attempt) => `${ns}/${attempt}`;
  const store = {
    async get(ns, attempt) { return structuredClone(rows.get(key(ns, attempt)) || null); },
    async list(ns) { return [...rows.values()].filter(row => row.namespace === ns).map(row => structuredClone(row)); },
    async put(row) { rows.set(key(row.namespace, row.attemptId), structuredClone(row)); },
    async review(row, feeReview, valid) {
      assert.equal(valid(), true); assert.deepEqual(await this.get(row.namespace,row.attemptId),row);
      await this.put({...row,status:'reviewed',feeReview});
    },
    async remove(ns, attempt, { expected, valid = () => true } = {}) {
      if (!valid() || expected !== undefined && JSON.stringify(await this.get(ns, attempt)) !== expected) throw Error('record changed');
      rows.delete(key(ns, attempt));
    }, close() {},
  };
  const locks = { async request(name, options, work) {
    const current = held.get(name);
    if (current && (current.mode !== 'shared' || options.mode !== 'shared')) return work(null);
    const entry = current || {mode:options.mode,count:0}; entry.count++; held.set(name,entry);
    try { return await work({name}); } finally { if (--entry.count === 0) held.delete(name); }
  } };
  const account = async () => namespace;
  const fetchImpl = async (url, init) => {
    const action = url.split('/').at(-1), body = init.body ? JSON.parse(init.body) : null;
    calls.push({ action, body, init });
    if (options.fetch) return options.fetch(action, body, init);
    return response(action === 'capabilities' ? capability : action === 'submit' || action === 'result' ? image(body.attemptId)
      : action === 'query' ? { ok: true, task: { resultAvailable: true } } : { ok: true });
  };
  const client = createImageServiceClient({ store, locks, account, fetchImpl, headers: () => ({ 'X-CSRF-Token': 'test', 'Content-Type': 'application/json' }), confirm: options.confirm });
  return { client, rows, calls, store, locks, account, fetchImpl, changeAccount: value => { namespace = value; } };
}
const submit = (s, extra = {}) => s.client.submit(job(), request, { beforeSubmit: async () => {}, deliver: async () => true, ...extra });

test('service activity covers completed network requests through delivery and final acknowledgement',async()=>{
  const entered=deferred(),release=deferred(),s=setup();
  const running=submit(s,{deliver:async()=>{entered.resolve();await release.promise;return true;}});
  assert.equal(s.client.busy,true);await entered.promise;assert.equal(s.client.busy,true);
  await s.client.list();assert.equal(s.client.busy,true,'parallel list completion must not release the original receipt');
  release.resolve();await running;assert.equal(s.client.busy,false);
});

test('closing a service preserves busy state until the old receipt rejects without replay',async()=>{
  const entered=deferred(),release=deferred(),s=setup();
  const running=submit(s,{deliver:async()=>{entered.resolve();await release.promise;return true;}});
  await entered.promise;s.client.close();assert.equal(s.client.busy,true);
  release.resolve();await assert.rejects(running);assert.equal(s.client.busy,false);
  assert.equal(s.calls.filter(item=>item.action==='submit').length,1);
  assert.equal(s.calls.some(item=>item.action==='acknowledge'),false);
});

async function reviewSetup(options = {}) {
  let confirmed = false, prompts = 0, synced = 0;
  const s = setup({ confirm: async () => { prompts++; return options.confirm ? options.confirm(s) : true; }, fetch: async (action, body) => {
    if (action === 'submit') throw Error('synthetic lost response');
    if (action === 'capabilities') return response({...capability,...options.capability});
    if (action === 'confirmReview') { confirmed = true; if (options.loseReply) { options.loseReply = false; throw Error('synthetic lost review response'); } }
    const view = {ok:true,version:1,kind:'image',attemptId:'job-a',requestDigest:'b'.repeat(64),status:confirmed?'acknowledged':'uncertain',
      updatedAt:1234,resultAvailable:false,canReview:!confirmed,reviewed:confirmed,confirmation:'c'.repeat(64),message:'fixture'};
    return response({...view,...options.view?.(action,body)});
  }});
  await assert.rejects(submit(s));
  const row=(await s.client.list())[0];
  return {...s,row,review:(extra={})=>s.client.reviewOriginal(row,{namespace:row.namespace,onReviewed:async()=>{synced++;if(options.sync)await options.sync();},...extra}),
    prompts:()=>prompts,synced:()=>synced};
}

test('original manual review coordinates service and local work without replaying or losing unknown fees', async()=>{
  const s=await reviewSetup();assert.equal((await s.review()).reviewed,true);
  const row=(await s.client.list())[0];assert.equal(row.status,'reviewed');assert.equal(row.feeReview.previousStatus,'uncertain');
  assert.equal(s.prompts(),1);assert.equal(s.synced(),1);assert.equal(s.calls.filter(c=>c.action==='submit').length,1);
  const body=s.calls.find(c=>c.action==='confirmReview').body;
  assert.equal(body.ended,true);assert.equal(body.possibleCharge,true);assert.equal(body.apiKey,undefined);assert.equal(body.request,undefined);
  await s.review();assert.equal(s.prompts(),1);assert.equal(s.calls.filter(c=>c.action==='confirmReview').length,1);
});
test('cancelled original review and live maintenance never change local or server state',async()=>{
  const s=await reviewSetup({confirm:async()=>false}),old=await s.client.list();
  assert.deepEqual(await s.review(),{cancelled:true});assert.deepEqual(await s.client.list(),old);assert.equal(s.synced(),0);
  assert.equal(s.calls.some(c=>c.action==='confirmReview'),false);
  await s.locks.request('qianmu:nai-maintenance',{mode:'shared'},async()=>{await assert.rejects(s.review(),/仍有等待/);});
});
test('lost service confirmation and partial local sync resume without asking consent or sending a new image again',async()=>{
  let localFails=true;
  const s=await reviewSetup({loseReply:true,sync:async()=>{if(localFails){localFails=false;throw Error('synthetic local failure');}}});
  await assert.rejects(s.review(),/连接中断/);assert.equal(s.synced(),0);
  await assert.rejects(s.review(),/local failure/);assert.equal((await s.client.list())[0].status,'submitted');
  assert.equal((await s.review()).reviewed,true);assert.equal(s.prompts(),1);assert.equal(s.synced(),2);
  assert.equal(s.calls.filter(c=>c.action==='confirmReview').length,1);assert.equal(s.calls.filter(c=>c.action==='submit').length,1);
});
test('pending, cached, old backend, foreign receipt and oversized review responses cannot reach local acknowledgement',async()=>{
  for(const options of [
    {view:()=>({status:'submitting',canReview:false,confirmation:''})},
    {view:()=>({resultAvailable:true,canReview:false,confirmation:''})},
    {capability:{nativeReviewVersion:undefined}},
    {view:()=>({attemptId:'other'})},
    {view:()=>({serviceDelivery:{version:1,kind:'image',channelKey:'0'.repeat(64)}})},
    {view:()=>({padding:'x'.repeat(32768)})},
  ]){const s=await reviewSetup(options);await assert.rejects(s.review());assert.equal(s.synced(),0);assert.equal(s.calls.some(c=>c.action==='confirmReview'),false);}
});
test('account or receipt changes while consent is open refuse the old review before confirmation writes',async()=>{
  for(const change of [async s=>s.changeAccount('st-user:bob'),async s=>{const row=(await s.client.list())[0];await s.store.put({...row,status:'available'});}]){
    const s=await reviewSetup({confirm:async s=>{await change(s);return true;}});
    await assert.rejects(s.review());assert.equal(s.synced(),0);assert.equal(s.calls.some(c=>c.action==='confirmReview'),false);
  }
});
test('server-history review works without inventing a local recipe or narrative budget',async()=>{
  const s=await reviewSetup();await s.store.remove(s.row.namespace,s.row.attemptId);
  let original;
  assert.equal((await s.review({onReviewed:async row=>{original=row;}})).reviewed,true);
  assert.equal(original.snapshot,null);assert.equal((await s.client.list()).length,0);assert.equal(original.attemptId,s.row.attemptId);
});
test('confirmation returns for a changed request digest or confirmation never sync local protection',async()=>{
  for(const field of ['requestDigest','confirmation']){
    const s=await reviewSetup({view:action=>action==='confirmReview'?{[field]:'d'.repeat(64)}:{}});
    await assert.rejects(s.review(),/已变化/);assert.equal(s.synced(),0);assert.equal((await s.client.list())[0].status,'submitted');
  }
});
test('history reimport reads existing local review proof without networking and only for exact original narrative provenance',async()=>{
  const s=await reviewSetup();await s.review();
  const scope={namespace:'st-user:alice',chatKey:'chat-a',messageKey:'floor-a',revisionId:'rev-a'};
  const seed={attemptId:'job-a',logicalShotId:'d'.repeat(64),operationKey:'d'.repeat(64),status:'unknown',automaticSlot:true,serviceBacked:true};
  const row=(await s.client.list())[0];row.snapshot.imageAdmission={version:1,...scope,attemptId:seed.attemptId,logicalShotId:seed.logicalShotId,automaticSlot:true};await s.store.put(row);
  let reads=0;const get=s.store.get;s.store.get=async(...args)=>{reads++;return get(...args);};
  s.store.list=()=>assert.fail('must not scan unrelated receipt snapshots');
  const calls=s.calls.length,original=structuredClone(seed),matched=await s.client.historyReviews(scope,[seed,seed]);
  assert.equal(reads,1);
  assert.equal(matched[0].feeReview.confirmation,row.feeReview.confirmation);assert.equal(matched[0].feeReview.previousStatus,'unknown');
  assert.deepEqual(seed,original);assert.equal(s.calls.length,calls);
  for(const patch of [{messageKey:'other'},{revisionId:'other'},{chatKey:'other'}])assert.equal((await s.client.historyReviews({...scope,...patch},[seed]))[0].feeReview,undefined);
  for(const patch of [{logicalShotId:'other'},{operationKey:'other'},{automaticSlot:false},{serviceBacked:false}])assert.equal((await s.client.historyReviews(scope,[{...seed,...patch}]))[0].feeReview,undefined);
  await assert.rejects(s.client.historyReviews({...scope,namespace:'st-user:bob'},[seed]));
  await s.store.remove(scope.namespace,seed.attemptId);assert.equal((await s.client.historyReviews(scope,[seed]))[0].feeReview,undefined);
});
test('local available or archived progress cannot be downgraded to a reviewed unknown receipt when server cache is absent',async()=>{
  for(const status of ['available','archived']){
    const s=await reviewSetup(),row=(await s.client.list())[0];await s.store.put({...row,status});
    await assert.rejects(s.review(),/先继续领取原图/);assert.equal(s.synced(),0);assert.equal(s.prompts(),0);
    assert.equal((await s.client.list())[0].status,status);assert.equal(s.calls.some(call=>call.action==='review'),false);
  }
});

test('client is lazy; capability probe is read-only and sends no provider key', async () => {
  let opened = 0;
  createImageServiceClientStore({ indexedDB: { open() { opened++; } } });
  const s = setup(); assert.equal(opened, 0); assert.equal(s.calls.length, 0);
  await s.client.probe(); assert.equal(s.calls.length, 1); assert.equal(s.calls[0].init.method, 'GET'); assert.equal(s.calls[0].body, null);
});
test('unsupported backend fails before local dispatch and generation', async () => {
  for (const body of [{ ok: false }, { ...capability, taskLocatorVersion: 0 }, { ...capability, resultAcknowledgement: false }]) {
    const s = setup({ fetch: () => response(body) });
    await assert.rejects(submit(s), /增强服务/); assert.equal(s.calls.length, 1); assert.equal(s.rows.size, 0);
  }
});
test('request is persisted before authorization and ACK follows confirmed local archive', async () => {
  const s = setup(), order = [];
  const result = await submit(s, { beforeSubmit: async () => { order.push('authorized'); assert.equal((await s.client.list())[0].status, 'prepared'); },
    deliver: async (_data, row, checkpoint) => { assert.equal(s.calls.some(call => call.action === 'acknowledge'), false); order.push('archive'); await checkpoint([{ id: 'image-a', url: '/user/images/a.png' }]); return true; } });
  assert.deepEqual(order, ['authorized', 'archive']); assert.equal(result.archived, true); assert.equal(s.rows.size, 0);
  assert.deepEqual(s.calls.map(call => call.action), ['capabilities', 'submit', 'acknowledge']);
  assert.equal(s.calls[2].body.apiKey, undefined); assert.match(s.calls[2].body.taskLocator.channelKey, /^[a-f0-9]{64}$/);
});
test('storage refusal occurs before generation and never triggers alternate transport', async () => {
  const s = setup(); s.store.put = async () => { throw new Error('quota'); };
  await assert.rejects(submit(s), /quota/); assert.equal(s.calls.some(call => call.action === 'submit'), false);
});
test('lost submit response is kept for retrieval and never replayed', async () => {
  const s = setup({ fetch: (action, body) => { if (action === 'submit') throw new TypeError('lost'); return response(action === 'capabilities' ? capability : action === 'query' ? { ok: true, task: { resultAvailable: true } } : action === 'result' ? image(body.attemptId) : { ok: true }); } });
  await assert.rejects(submit(s), { submissionState: 'unknown' });
  await assert.rejects(submit(s), /原服务请求已存在/);
  const next = createImageServiceClient({ ...s, fetchImpl: s.fetchImpl });
  assert.equal((await next.retrieve('job-a', async () => true)).archived, true);
  assert.equal(s.calls.filter(call => call.action === 'submit').length, 1);
});
test('saving failure after a paid response preserves accepted state and original cache', async () => {
  const s = setup();
  await assert.rejects(submit(s, { deliver: async () => { throw new Error('disk full'); } }), { submissionState: 'accepted' });
  assert.equal(s.calls.some(call => call.action === 'acknowledge'), false); assert.equal(s.rows.size, 1);
  assert.equal((await s.client.list())[0].status, 'available');
});
test('partial or foreign delivery retains service image without ACK', async () => {
  const s = setup(); const result = await submit(s, { deliver: async (_data, _row, checkpoint) => { await checkpoint([{ id: 'saved', url: '/user/images/a.png' }]); return false; } });
  assert.equal(result.archived, false); assert.equal(s.rows.size, 1); assert.equal(s.calls.some(call => call.action === 'acknowledge'), false);
  let count = 0;
  await s.client.retrieve('job-a', async (_data, row) => { assert.equal(row.archiveRecords[0].id, 'saved'); count++; return true; });
  assert.equal(count, 1); assert.equal(s.calls.filter(call => call.action === 'submit').length, 1);
});
test('account switch before a service checkpoint keeps the accepted receipt for A without another submission',async()=>{
  const s=setup();
  await assert.rejects(submit(s,{deliver:async(_data,_row,checkpoint)=>{
    s.changeAccount('st-user:bob');await checkpoint([{id:'should-not-write'}]);
  }}),{submissionState:'accepted'});
  assert.equal(s.calls.some(call=>call.action==='acknowledge'),false);
  s.changeAccount('st-user:alice');
  const pending=(await s.client.list())[0];assert.equal(pending.status,'available');assert.equal(pending.archiveRecords.length,0);
  assert.equal((await s.client.retrieve('job-a',async()=>true)).archived,true);
  assert.equal(s.calls.filter(call=>call.action==='submit').length,1);
});
test('failed ACK retries only ACK and does not rearchive or regenerate', async () => {
  let acknowledgements = 0;
  const s = setup({ fetch: (action, body) => { if (action === 'acknowledge' && ++acknowledgements === 1) throw Error('lost ack'); return response(action === 'capabilities' ? capability : action === 'submit' ? image(body.attemptId) : { ok: true }); } });
  assert.equal((await submit(s)).archived, true); assert.equal((await s.client.list())[0].status, 'archived');
  await s.client.retrieve('job-a', () => assert.fail('already archived'));
  assert.deepEqual(s.calls.map(call => call.action), ['capabilities','submit','acknowledge','acknowledge']); assert.equal(s.rows.size, 0);
});
test('account switch after result cannot deliver or clean another account', async () => {
  const s = setup({ fetch: (action, body) => { if (action === 'submit') s.changeAccount('st-user:bob'); return response(action === 'capabilities' ? capability : image(body.attemptId)); } });
  await assert.rejects(submit(s, { deliver: () => assert.fail('account changed') }), /账户/);
  assert.equal((await s.client.list()).length, 0);
  await assert.rejects(s.client.retrieve('job-a', () => true), /未找到/);
  assert.equal(s.calls.some(call => call.action === 'acknowledge'), false);
});
test('second page cannot retrieve while the original service task is live', async t => {
  const gate = deferred(), begun = deferred();
  t.after(gate.resolve);
  const s = setup({ fetch: async (action, body) => { if (action === 'submit') { begun.resolve(); await gate.promise; } return response(action === 'capabilities' ? capability : image(body.attemptId)); } });
  const pending = submit(s, { deliver: async () => false }); await begun.promise;
  const other = createImageServiceClient({ ...s });
  await assert.rejects(other.retrieve('job-a', () => true), /正在处理/); gate.resolve(); await pending;
});
test('pending query cannot turn into another generation request', async () => {
  const s = setup({ fetch: (action, body) => response(action === 'capabilities' ? capability : action === 'submit' ? image(body.attemptId) : { ok: true, task: { live: true, resultAvailable: false } }) });
  await submit(s, { deliver: async () => false }); await assert.rejects(s.client.retrieve('job-a', () => true), /仍在生成/);
  assert.equal(s.calls.filter(call => call.action === 'submit').length, 1); assert.equal(s.calls.some(call => call.action === 'result'), false);
});
test('old fee-queue refusal never resends inline, even if a confirmation callback would approve', async () => {
  for (const approved of [false, true]) {
    let count = 0;
    const s = setup({ confirm: async () => approved, fetch: (action, body) => {
      if (action === 'submit' && ++count === 1) return response({ ok: false, code: 'image_service_confirmation_required', confirmation: 'a'.repeat(64), submissionState: 'not_submitted' }, 409);
      return response(action === 'capabilities' ? capability : action === 'submit' ? image(body.attemptId) : { ok: true });
    } });
    await assert.rejects(submit(s), /NAI 收片/);
    assert.equal(count, 1);
    assert.equal((await s.client.list())[0].status, 'rejected');
  }
});
test('request snapshot is frozen across asynchronous preparation and excludes credentials', async () => {
  const s = setup(), value = job(), input = structuredClone(request);
  await s.client.submit(value, input, { beforeSubmit: async () => { input.prompt = 'changed'; value.payload.prompt = 'changed'; }, deliver: async (_data, row) => {
    assert.equal(row.snapshot.payload.prompt, 'garden'); assert.equal(JSON.stringify(row).includes('mock-only-key'), false); return false;
  } });
  assert.equal(s.calls.find(call => call.action === 'submit').body.request.prompt, 'garden');
});
test('connection mode and recovery locator persist in normalized snapshots', () => {
  const state = normalizeStoryboardState({ logs: [{ id: 'log-a', snapshot: { ...job(), serviceTask: { version: 1, attemptId: 'job-a' } } }],
    connections: { novel: { presets: [{ id: 'preset-a', options: { imageTransport: 'service' } }], draft: { options: { imageTransport: 'service' } } } } });
  assert.equal(state.connections.novel.draft.options.imageTransport, 'service');
  assert.equal(state.logs[0].snapshot.connection.imageTransport, 'service');
  assert.equal(state.logs[0].snapshot.serviceTask.attemptId, 'job-a');
});
test('exact recovered result settles old admission without granting a new dispatch', () => {
  const scope = { namespace: 'alice', chatKey: 'chat', messageKey: 'message', revisionId: 'rev' };
  let value = claimImageAttempt(null, scope, { attemptId: 'job', logicalShotId: 'shot', operationKey: 'shot', ownerId: 'old-page', kind: 'automatic', maxAutomatic: 1, imageCount: 1 }, 100).ledger;
  value = beginImageAttempt(value, scope, { attemptId: 'job', ownerId: 'old-page' }, 101).ledger;
  assert.equal(confirmImageAttemptResult(value, scope, { attemptId: 'job', logicalShotId: 'other' }, 102).ok, false);
  const result = confirmImageAttemptResult(value, scope, { attemptId: 'job', logicalShotId: 'shot' }, 102);
  assert.equal(result.ledger.entries[0].status, 'succeeded'); assert.equal(result.automaticUsed, 1);
});

const source = await readFile(new URL('../index.js', import.meta.url), 'utf8');
function section(name) { const found = new RegExp(`^(?:async )?function ${name}\\(`, 'm').exec(source); assert.ok(found, name); const tail = source.slice(found.index), next = tail.slice(1).search(/^(?:async )?function /m); return next < 0 ? tail : tail.slice(0,next+1); }
function deliverySetup({ foreign = false, failSave = false } = {}) {
  const gallery = [], rows = [], log = {}, notices = [], pendingOriginals = [], state = {shotPlans:[]}; let writes = 0, saved = 0, stages = 0, plans = 0, account = 'st-user:alice';
  const context = vm.createContext({ ...floorTakes, runningHubUsageFields, clone: structuredClone, sanitizeStoryboardSnapshot, storyboardPlanForJob: () => null, storyboardValidatedAnchor: () => ({ valid: !foreign, floor: foreign ? null : 2, linkState: foreign ? 'foreign' : 'active' }),
    storyboardSetPlanStatus() { plans++; }, storyboardPipelineStage() { stages++; }, storyboardFinishLog: (_log, status) => { log.status = status; },
    storyboardPersistGatewayImage: async () => { writes++; return '/user/images/a.png'; }, storyboardCreateRecord: (job, _log, url, index) => ({ id: 'new', taskId: job.id, imageIndex: index, url }),
    getChatKey: () => foreign ? 'other' : 'chat-a', ctx: () => ({ saveMetadata() {} }), storyboardGalleryRecords: () => gallery,storyboardFloorTakeReceipts:(()=>{const receipts=[];return()=>receipts;})(),storyboardState:()=>state,
    resolveImageAccountNamespace: async () => account,
    saveMetadata: async () => { saved++; if (failSave && saved === 1) throw Error('metadata failed'); }, storyboardArchiveGallerySnapshots: async () => {},
    storyboardStoreDeferredDelivery: async (_job, records) => { rows.push(...records); return 'pending_chat'; }, toast: message => notices.push(message),
    captureForeignAccountOriginals, blobStore:{putStoryboardPendingOriginals:async(_id,metadata,blobs)=>{pendingOriginals.push({metadata,blobs});}},
    storyboardVolatileDeliveries:new Map(), Blob,
  });
  vm.runInContext(['storyboardResultOwned','storyboardAssertResultOwner','storyboardStoreForeignAccountResult','storyboardDeliverGatewayResult'].map(section).join('\n'), context);
  return { context, gallery, rows, log, notices, pendingOriginals, state, changeAccount: value => { account = value; },
    get writes() { return writes; }, get saved(){return saved;},get stages(){return stages;},get plans(){return plans;} };
}
test('accepted A result in unchanged state but ST account B stores original-only under A without B file, gallery, log or task writes', async () => {
  const s=deliverySetup(),value=job({imageAccountNamespace:'st-user:alice'});value.imageOwnerState=s.state;
  s.changeAccount('st-user:bob');
  assert.equal(await s.context.storyboardDeliverGatewayResult(value,{},image(value.id)),false);
  assert.equal(s.writes,0);assert.equal(s.saved,0);assert.equal(s.stages,0);assert.equal(s.plans,0);
  assert.equal(s.gallery.length,0);assert.equal(s.log.status,undefined);assert.equal(s.pendingOriginals.length,1);
  const {metadata,blobs}=s.pendingOriginals[0];assert.equal(metadata.namespace,'st-user:alice');assert.equal(metadata.originalOnly,true);
  assert.equal(blobs.length,1);assert.equal(blobs[0].type,'image/png');
  for(const key of ['prompt','negative','connection','apiKey','snapshot','payload','records'])assert.equal(metadata[key],undefined,key);
});
test('account switch during ST file-save await still captures A original and never completes B gallery or log',async()=>{
  const s=deliverySetup(),value=job({imageAccountNamespace:'st-user:alice'});value.imageOwnerState=s.state;
  s.context.storyboardPersistGatewayImage=async()=>{s.changeAccount('st-user:bob');throw Error('ST account changed');};
  assert.equal(await s.context.storyboardDeliverGatewayResult(value,{},image(value.id)),false);
  assert.equal(s.gallery.length,0);assert.equal(s.log.status,undefined);assert.equal(s.saved,0);
  assert.equal(s.pendingOriginals.length,1);assert.equal(s.pendingOriginals[0].metadata.namespace,'st-user:alice');
});
test('A-to-B switch while resolving API Key stops before asset preparation or another provider request',async()=>{
  const s=deliverySetup(),value=job({imageAccountNamespace:'st-user:alice'});value.imageOwnerState=s.state;s.state.enabled=true;
  const entered=deferred(),release=deferred();let prepared=0,submitted=0,settled=0;
  Object.assign(s.context,{storyboardAutomaticJobEnabled:()=>true,resolveStoryboardJobModelIdentity:()=>({modelFamily:'novel'}),
    storyboardMarkLogGenerating(){},storyboardResolveApiKey:async()=>{entered.resolve();await release.promise;return 'secret';},
    storyboardPrepareGatewayAssets:async()=>{prepared++;return {};},storyboardImageChannelRuntime:async()=>{submitted++;throw Error('must not submit');},
    storyboardSettleImageAdmission:async()=>{settled++;},MODULE_NAME:'test',console:{error(){},warn(){}}});
  vm.runInContext(section('storyboardRunJob'),s.context);
  const running=s.context.storyboardRunJob(value,{snapshot:value});await entered.promise;
  const previous={stages:s.stages,plans:s.plans};s.changeAccount('st-user:bob');release.resolve();await running;
  assert.equal(prepared,0);assert.equal(submitted,0);assert.equal(settled,1);
  assert.equal(s.stages,previous.stages);assert.equal(s.plans,previous.plans);assert.equal(s.gallery.length,0);
});
test('shared archival helper retries checkpointed records without duplicate images', async () => {
  const s = deliverySetup({ failSave: true }); let records = [];
  const options = () => ({ service: true, archiveRecords: records, checkpoint: async value => { records = structuredClone(value); } });
  await assert.rejects(s.context.storyboardDeliverGatewayResult(job(), {}, image('job-a'), options()), /metadata failed/);
  await s.context.storyboardDeliverGatewayResult(job(), {}, image('job-a'), options());
  assert.equal(s.writes, 1); assert.equal(s.gallery.length, 1); assert.equal(s.gallery[0].id, 'service-job-a-0');
});
test('shared archival helper defers a foreign chat and does not authorize ACK', async () => {
  const s = deliverySetup({ foreign: true });
  assert.equal(await s.context.storyboardDeliverGatewayResult(job(), {}, image('job-a'), { service: true }), false);
  assert.equal(s.gallery.length, 0); assert.equal(s.rows.length, 1);
});
test('Comfy lightweight file checkpoints restore full records without re-uploading saved files', async () => {
  const s = deliverySetup(); let checkpoint;
  const data = { ...image('job-a'), images: [image('job-a').images[0], image('job-a').images[0]] };
  await s.context.storyboardDeliverGatewayResult(job({ source: 'comfy' }), {}, data, { service: true,
    archiveFiles: [{ imageIndex: 0, url: '/user/images/already-saved.png' }], checkpoint: async rows => { checkpoint = rows; } });
  assert.equal(s.writes, 1); assert.equal(s.gallery.length, 2); assert.equal(s.gallery[0].url, '/user/images/already-saved.png');
  assert.equal(s.gallery[0].id, 'service-job-a-0'); assert.equal(checkpoint.length, 2); assert.equal(checkpoint[0].snapshot, undefined);
});
test('multi-image recovery checkpoints each file and resumes only the unfinished image', async () => {
  const s=deliverySetup();let records=[],calls=0;
  s.context.storyboardPersistGatewayImage=async(_image,_job,index)=>{calls++;if(calls===2)throw Error('second save failed');return `/user/images/${index}.png`;};
  const data={...image('job-a'),images:[...image('job-a').images,...image('job-a').images]};
  const options=()=>({service:true,archiveRecords:records,checkpoint:async value=>{records=structuredClone(value);}});
  await assert.rejects(s.context.storyboardDeliverGatewayResult(job(),{},data,options()),/second save failed/);
  assert.equal(records.length,1);assert.equal(records[0].snapshot,undefined);
  await s.context.storyboardDeliverGatewayResult(job(),{},data,options());
  assert.equal(calls,3);assert.equal(s.gallery.length,2);assert.equal(s.gallery[0].snapshot.payload.prompt,'garden');
});
test('generation and silent original retrieval remain separate while the service inbox UI is retired', () => {
  assert.match(section('renderStoryboardModelCard'), /sd-storyboard-service-mode[\s\S]*浏览器优先[\s\S]*增强服务协调/);
  assert.match(section('storyboardRunJob'), /service\.submit/); assert.match(section('storyboardReceiveServiceImage'), /receiveServiceImage\(/);
  assert.match(receiveServiceImage.toString(), /service\.retrieve/);
  assert.doesNotMatch(section('storyboardReceiveServiceImage')+receiveServiceImage.toString(), /storyboardQueueJob|storyboardGenerate|generateDirectImage/);
  assert.doesNotMatch(section('renderStoryboardLogs'), /sd-storyboard-open-service-inbox|sd-storyboard-receive-log/);
  assert.match(section('storyboardRecoverOriginalTasks'), /storyboardReceiveServiceImage\(snapshot.serviceTask.attemptId,null,snapshot.imageAdmission.namespace,\{silent:true,valid\}\)/);
});

test('actual workbench job uses service transport and the shared archival helper exclusively', async () => {
  const s = setup(), d = deliverySetup(); let authorized = 0, acquired = 0;
  Object.assign(d.context, {
    storyboardAutomaticJobEnabled,
    storyboardState: () => ({enabled:true,automation:{autoCapture:true,autoGenerate:true}}),
    storyboardAdmission:{beforeSubmit:async()=>{authorized++;}}, storyboardSettleImageAdmission:async()=>{},
    storyboardResolveApiKey:async()=>request.apiKey, resolveStoryboardJobModelIdentity:()=>({modelFamily:'novel',protocol:'novelai'}),
    storyboardImageServiceRuntime:async()=>s.client, storyboardImageChannelRuntime:async()=>({run:async(_input,work)=>work({beforeSubmit:async()=>{acquired++;}})}),
    storyboardPrepareGatewayAssets:async()=>({}), storyboardGatewayRequest:()=>structuredClone(request),
    storyboardMarkLogGenerating(){}, saveSettings(){}, confirmDialog:async()=>false, MODULE_NAME:'test', console:{error(){},warn(){}},
    storyboardPipelineForLog:()=>null, directImageRuntime:()=>assert.fail('service mode must not call direct transport'),
  });
  vm.runInContext(section('storyboardRunJob'),d.context);
  const log={snapshot:job()}; await d.context.storyboardRunJob(job(),log);
  assert.equal(authorized,1,JSON.stringify(d.notices)); assert.equal(acquired,1); assert.equal(d.writes,1);
  assert.equal(d.gallery.length,1); assert.equal(d.log.status,'success'); assert.equal(log.snapshot.serviceTask.attemptId,'job-a');
  assert.deepEqual(s.calls.map(call=>call.action),['capabilities','submit','acknowledge']);
});
test('closed service client never completes a late archive or sends ACK', async () => {
  const s=setup();
  await assert.rejects(submit(s,{deliver:async(_data,_row,_checkpoint,guard)=>{s.client.close();await guard();assert.fail('closed');}}),{submissionState:'accepted'});
  assert.equal(s.calls.some(call=>call.action==='acknowledge'),false);
});
test('automatic work does not display or accept service uncertainty confirmation', async () => {
  const s=setup({confirm:()=>assert.fail('automatic consent'),fetch:action=>response(action==='capabilities'?capability:{ok:false,code:'image_service_confirmation_required',submissionState:'not_submitted',confirmation:'a'.repeat(64)},action==='capabilities'?200:409)});
  await assert.rejects(s.client.submit(job({automatic:true}),request,{beforeSubmit:async()=>{},deliver:()=>true}));
  assert.equal(s.calls.filter(call=>call.action==='submit').length,1);
});
test('UI mutations during capability probing do not alter stored or sent request', async () => {
  const gate=deferred(),begun=deferred();
  const s=setup({fetch:async(action,body)=>{if(action==='capabilities'){begun.resolve();await gate.promise;}return response(action==='capabilities'?capability:action==='submit'?image(body.attemptId):{ok:true});}});
  const value=job(),input=structuredClone(request);
  const running=s.client.submit(value,input,{beforeSubmit:async()=>{},deliver:async(_data,row)=>{assert.equal(row.snapshot.payload.prompt,'garden');return true;}});
  await begun.promise; input.prompt='different';value.payload.prompt='different';gate.resolve();await running;
  assert.equal(s.calls.find(call=>call.action==='submit').body.request.prompt,'garden');
});
test('removing a local receipt requires explicit consent and never clears server data', async () => {
  for(const accepted of [false,true]){
    const s=setup({confirm:async()=>accepted});await submit(s,{deliver:async()=>false});const count=s.calls.length;
    await s.client.dismiss('job-a');assert.equal(s.rows.size,accepted?0:1);assert.equal(s.calls.length,count);
  }
});
test('checkpoint retains exact redraw snapshot even after log pruning', async () => {
  const s=setup();
  const nested={...job(),profile:{model:request.model,steps:'28'},payload:{prompt:'garden',parameters:{sampler:'k_euler_ancestral',v4_prompt:{caption:{base_caption:'exact'}}}}};
  await submit(s,{deliver:async(_data,_row,checkpoint)=>{await checkpoint([{id:'saved',url:'/user/images/a.png',snapshot:nested}]);return false;}});
  await s.client.retrieve('job-a',async(_data,row)=>{assert.equal(row.archiveRecords[0].snapshot.payload.parameters.v4_prompt.caption.base_caption,'exact');return true;});
});
test('bulk local receipt cleanup cannot interleave with a live generation', async t => {
  const gate=deferred(),begun=deferred();t.after(gate.resolve);
  const s=setup({fetch:async(action,body)=>{if(action==='submit'){begun.resolve();await gate.promise;}return response(action==='capabilities'?capability:image(body.attemptId));}});
  const pending=submit(s,{deliver:async()=>false});await begun.promise;
  await assert.rejects(s.client.manage({remove:true,expectedNamespace:'st-user:alice'}),/仍有生成或领取/);assert.equal(s.rows.size,1);
  gate.resolve();await pending;
  const count=s.calls.length;const stats=await s.client.manage({remove:true,expectedNamespace:'st-user:alice'});
  assert.equal(stats.count,1);assert.ok(stats.bytes>0);assert.equal(s.rows.size,0);assert.equal(s.calls.length,count);
});

test('cleanup binds the selected inventory account and rejects missing or changed selection without IO',async()=>{
  for(const expectedNamespace of [undefined,'st-user:bob']){
    const s=setup();let listed=false;s.store.list=async()=>{listed=true;return [];};
    assert.equal((await s.client.manage()).namespace,'st-user:alice');listed=false;
    await assert.rejects(s.client.manage({remove:true,expectedNamespace}),{code:'image_service_client_account'});
    assert.equal(listed,false);assert.equal(s.calls.length,0);
  }
});

test('receipt cleanup guards the actual write and reports committed deletions without claiming rollback',async()=>{
  for(const phase of ['list','write','after-first','changed-row']){
    const s=setup();for(const attemptId of ['a','b'])await s.store.put({namespace:'st-user:alice',attemptId,status:'submitted'});
    let live=true;const list=s.store.list.bind(s.store),remove=s.store.remove.bind(s.store);
    s.store.list=async ns=>{const rows=await list(ns);if(phase==='list')live=false;return rows;};
    s.store.remove=async(ns,id,options)=>{
      if(phase==='write')live=false;
      if(phase==='changed-row')await s.store.put({namespace:ns,attemptId:id,status:'available'});
      await remove(ns,id,options);if(phase==='after-first')live=false;
    };
    await assert.rejects(s.client.manage({remove:true,expectedNamespace:'st-user:alice',check(){if(!live)throw Error('stale scope');}}),e=>{
      if(phase==='after-first'){assert.equal(e.clearedCount,1);assert.match(e.message,/已清理 1 条/);}return true;
    });
    assert.equal(s.rows.size,phase==='after-first'?1:2);assert.equal(s.calls.length,0);
  }
});

test('maintenance can exclude itself from the activity gate without hiding concurrent receipt work',async()=>{
  const s=setup(),gate=deferred(),entered=deferred(),get=s.store.get.bind(s.store);
  const options={remove:true,expectedNamespace:'st-user:alice',check(){assert.equal(s.client.busy,true);if(s.client.busyExcept('manage'))throw Error('other work');}};
  await s.client.manage(options);assert.equal(s.client.busy,false);
  s.store.get=async(...args)=>{entered.resolve();await gate.promise;return get(...args);};
  const pending=s.client.dismiss('missing');await entered.promise;
  await assert.rejects(s.client.manage(options),/other work/);assert.equal(s.client.busy,true);
  gate.resolve();await pending;assert.equal(s.client.busy,false);assert.equal(s.client.busyExcept('manage'),false);
});

test('original-only recovery archives an image without invented recipe, prompt or paragraph binding',async()=>{
  const s=deliverySetup();let records=[];
  const original={...job(),originalOnly:true,target:'gallery',inlineByDefault:false};
  assert.equal(await s.context.storyboardDeliverGatewayResult(original,null,image(original.id),{service:true,checkpoint:async value=>{records=structuredClone(value);}}),true);
  const record=s.gallery[0];assert.equal(record.recipeUnavailable,true);assert.equal(record.origin,'service_recovered');assert.equal(record.inline,false);assert.equal(record.floor,null);
  for(const key of ['prompt','finalPrompt','snapshot','snapshotRef','sampler','steps','seed','connection','imageAdmission'])assert.equal(record[key],undefined,key);
  assert.equal(records[0].recipeUnavailable,true);assert.equal(s.writes,1);
});
test('original-only records cannot masquerade as precise-redraw recipes in any common entry',async()=>{
  const notices=[],context=vm.createContext({toast:message=>{notices.push(message);}});
  for(const name of ['storyboardSnapshotForRecord','storyboardReadSnapshotForRecord','storyboardLoadRecordToWorkbench','storyboardRedrawRecord','storyboardEditPrompt'])vm.runInContext(section(name),context);
  const record={recipeUnavailable:true,snapshot:{profile:{model:'invented'}}};
  assert.equal(context.storyboardSnapshotForRecord(record),null);assert.equal(await context.storyboardReadSnapshotForRecord(record),null);
  await context.storyboardLoadRecordToWorkbench(record);await context.storyboardRedrawRecord(record);await context.storyboardEditPrompt({record});
  assert.equal(notices.length,3);assert.ok(notices.every(item=>item.includes('未保留')));
});
test('old server without catalog gives an actionable update message and never submits',async()=>{
  const s=setup({fetch:()=>new Response('Not found',{status:404})});
  await assert.rejects(s.client.catalog(),/服务目录未就绪，请更新后端并重启 ST/);assert.deepEqual(s.calls.map(item=>item.action),['catalog']);
});

test('receipt reader separates original-only version from ordinary generation receipts without mutating input',async()=>{
  const source=await readFile(new URL('../features/gallery/qianmu-image-service-client.js',import.meta.url),'utf8');
  const context=vm.createContext({TextEncoder,sanitizeStoryboardSnapshot,sanitizeStoryboardDiagnosticData:value=>value});
  vm.runInContext(source.slice(source.indexOf('const BASE ='),source.indexOf('export function createImageServiceClientStore')),context);
  const ordinary={version:1,namespace:'st-user:alice',attemptId:'old-receipt',channelKey:'a'.repeat(64),status:'submitted',snapshot:job()};
  assert.equal(context.checkedRow(ordinary,ordinary.namespace).version,1);
  const original={...ordinary,originalOnly:true,snapshot:{}};
  const promoted=context.checkedRow(original,original.namespace);assert.equal(promoted.version,2);assert.equal(promoted.originalOnly,true);assert.equal(original.version,1);
  assert.equal(context.checkedRow({...original,version:2},original.namespace).version,2);
  for(const version of [0,2,3])assert.throws(()=>context.checkedRow({...ordinary,version},ordinary.namespace),{code:'image_service_client_record'});
});
