import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import * as core from '../features/storyboard/qianmu-storyboard.js';
import { createStoryboardFormFixture, storyboardFunctionSource } from './helpers/storyboard-form-fixture.mjs';

test('fresh Comfy connections select ST; existing connections and historical snapshots without a route keep legacy behavior', () => {
  assert.equal(core.getStoryboardComfyTransport(core.createStoryboardDefaults().connections.comfy.draft), 'gateway');
  assert.equal(core.getStoryboardComfyTransport(core.normalizeStoryboardState({}).connections.comfy.draft), 'gateway');
  const state = core.createStoryboardDefaults(); state.connections.comfy.draft = { baseUrl: 'http://127.0.0.1:8188' };
  assert.equal(core.getStoryboardComfyTransport(core.normalizeStoryboardState(state).connections.comfy.draft), 'legacy-auto');
  assert.equal(core.getStoryboardComfyTransport({ baseUrl: 'old' }), 'legacy-auto');
});

test('connection presets preserve explicit routes; invalid future/conflicting values never become a different target', () => {
  for (const mode of ['browser', 'gateway', 'legacy-auto']) {
    const row = core.normalizeStoryboardConnectionProfile({ options: { comfyTransport: mode } }, 'comfy');
    assert.equal(core.requireStoryboardComfyTransport(row), mode); assert.equal(core.requireStoryboardComfyTransport({ comfyTransport: mode }), mode);
  }
  for (const connection of [{ comfyTransport: 'future' }, { options: { comfyTransport: null } }, { comfyTransport: 'browser', options: { comfyTransport: 'gateway' } }]) {
    assert.equal(core.getStoryboardComfyTransport(connection), 'invalid'); assert.throws(() => core.requireStoryboardComfyTransport(connection), { code: 'comfy_transport_invalid', submissionState: 'not_submitted' });
  }
});

test('native connection management is collapsed without erasing old routes or silently granting local access', () => {
  const fresh = createStoryboardFormFixture({ family: 'comfy' }).content;
  assert.match(fresh, /sd-comfy-transport/); assert.match(fresh, /value="gateway" selected/); assert.doesNotMatch(fresh, /value="legacy-auto"/);
  assert.match(fresh, /<details class="sd-comfy-connection-options"><summary>连接管理/);
  assert.doesNotMatch(fresh, /sd-comfy-deployment-guide|连接方式说明|ST 可信连接/);
  assert.match(fresh, /本机地址指运行 ST 的设备/);
  assert.doesNotMatch(fresh, /sd-storyboard-private-network"[^>]*checked/);
  const permitted = createStoryboardFormFixture({family:'comfy',connection:{options:{comfyTransport:'gateway',allowPrivateNetwork:true}}}).content;
  assert.match(permitted, /sd-storyboard-private-network"[^>]*checked/);
  const old = createStoryboardFormFixture({ family: 'comfy', connection: { options: {} } }).content;
  assert.match(old, /value="legacy-auto" selected/);
  const browser = createStoryboardFormFixture({ family: 'comfy', connection: { options: { comfyTransport: 'browser' } } }).content;
  assert.match(browser, /sd-storyboard-private-network"[^>]*disabled/);
  assert.match(browser, /本机地址指当前浏览器所在设备/);
  assert.doesNotMatch(browser, /sd-comfy-targets/);
  assert.doesNotMatch(createStoryboardFormFixture({ family: 'novel' }).content, /sd-comfy-transport|sd-comfy-deployment-guide/);
});

// Run the production nested transport block, not a duplicate route-selection implementation.
const runJob = storyboardFunctionSource('storyboardRunJob');
const block = runJob.slice(runJob.indexOf('    const generateTransport = async () => {'), runJob.indexOf('    let response;', runJob.indexOf('    const generateTransport = async () => {')));
assert.ok(block.includes('generateDirectImage') && block.includes('/image/generate'));
function transport(mode, { error, provider = 'comfy', currentMode = 'gateway' } = {}) {
  const calls = [], accountNamespace='st-user:comfy-transport',
    state = { enabled: true, connections: { comfy: { draft: { options: { comfyTransport: currentMode } } } } },
    job = { source: provider, profile: {}, connection: mode === undefined ? {} : { comfyTransport: mode },
      imageAccountNamespace:accountNamespace,imageAdmission:{version:1,namespace:accountNamespace,attemptId:'fixed'},imageOwnerState:state };
  const context = vm.createContext({ ...core, job, log: {}, beforeSubmit: async () => calls.push('beforeSubmit'),
    storyboardState: () => state, resolveImageAccountNamespace:async()=>accountNamespace,
    storyboardPrepareGatewayAssets: async () => { calls.push('assets'); return {}; }, storyboardGatewayRequest: () => ({}),
    storyboardPipelineStage() {}, storyboardRequestHeaders: () => ({}), apiKey: 'secret',
    storyboardComfyRecoveryRuntime: async () => ({ prepare: async value => { assert.equal(value, job); return { version: 1, attemptId: 'fixed' }; } }),
    directImageRuntime: async () => { calls.push('loadBrowser'); return { isDirectImageTransportError: value => value.code === 'direct_transport',
      generateDirectImage: async () => { calls.push('browser'); if (error) throw error; return { ok: true }; } }; },
    storyboardConfirmGatewayModelBinding: async () => { calls.push('gatewayBinding'); return 0; },
    fetch: async (url, options) => { calls.push(url); assert.equal(options.method, 'POST');
      if (provider === 'comfy') assert.equal(JSON.parse(options.body).comfyQueue.attemptId, 'fixed');
      return new Response(JSON.stringify({ ok: true })); },
  });
  vm.runInContext(`${storyboardFunctionSource('storyboardResultOwned')}\n${storyboardFunctionSource('storyboardAssertResultOwner')}\nasync function runTransport() {${block}\nreturn generateTransport();}`, context);
  return { calls, job, context, run: () => context.runTransport() };
}

test('known cloud platforms bind exact official roots; invalid cloud URLs never become native fallbacks',()=>{
  for(const url of ['https://cloud.comfy.org/api/v2','https://my-worker.run.comfy.app'])assert.equal(core.resolveStoryboardComfyCloud({baseUrl:url}).provider,'comfy-cloud');
  for(const url of ['https://www.runninghub.cn','https://www.runninghub.ai/openapi/v2'])assert.equal(core.resolveStoryboardComfyCloud({baseUrl:url}).provider,'runninghub');
  for(const url of ['http://localhost:8188','https://private-comfy.test/api','https://cloud.comfy.org.attacker.test'])assert.equal(core.resolveStoryboardComfyCloud({baseUrl:url}),null);
  for(const url of ['http://cloud.comfy.org','https://cloud.comfy.org/api/v2/jobs/id','https://www.runninghub.cn?key=secret','https://secret@cloud.comfy.org'])assert.throws(()=>core.resolveStoryboardComfyCloud({baseUrl:url}));
});

test('actual cloud generation bypasses native asset expansion and transport, retaining accepted identity and archive outcome',async()=>{
  for(const pending of [false,true]){
    const h=transport('browser');h.job.connection.baseUrl='https://cloud.comfy.org';h.job.id='original';h.context.log.snapshot={};
    const row={attemptId:'original',cloudTask:{taskId:'platform-original'}};
    Object.assign(h.context,{storyboardAdmissionEpoch:0,admissionOutcome:'not_submitted',plan:{},saveSettings(){},toast:message=>h.calls.push(message),
      storyboardSetPlanStatus(){},storyboardSettleImageAdmission:async()=>h.calls.push('accepted'),
      storyboardDeliverGatewayResult:async(original,_log,_data,options)=>{assert.equal(original.id,'original');assert.equal(options.service,true);h.calls.push('archive');return true;},
      storyboardComfyRecoveryRuntime:async()=>({runCloudJob:async(job,request,binding,options)=>{
        assert.equal(job,h.job);assert.equal(binding.provider,'comfy-cloud');assert.equal(options.valid(),true);
        await options.onPrepared(row);await options.beforeSubmit();await options.onAccepted(row);await options.onStatus('running');
        if(!pending)await options.deliver(job,{images:['synthetic']},[],async()=>{},async()=>{});
        return {archived:!pending,pending,warning:pending?'原云任务仍保留':''};
      }}),
    });
    assert.equal((await h.run()).serviceDelivered,true);assert.equal(h.context.admissionOutcome,pending?'accepted':'succeeded');
    assert.equal(h.context.log.snapshot.comfyServiceTask.version,3);assert.equal(h.context.log.submissionState,'accepted');
    assert.ok(!h.calls.some(call=>['assets','browser','gatewayBinding','/api/plugins/qianmu-tts/image/generate'].includes(call)));
    assert.equal(h.calls.includes('archive'),!pending);if(pending)assert.equal(h.context.log.error,'原云任务仍保留');
  }
});

test('actual cloud execution failure cannot fall back to native Comfy or browser generation',async()=>{
  const h=transport('legacy-auto');h.job.connection.baseUrl='https://www.runninghub.cn';
  Object.assign(h.context,{storyboardAdmissionEpoch:0,storyboardComfyRecoveryRuntime:async()=>({runCloudJob:async()=>{throw Object.assign(new Error('cloud unavailable'),{submissionState:'unknown'});}})});
  await assert.rejects(h.run(),{submissionState:'unknown'});assert.deepEqual(h.calls,[]);
});

test('actual explicit ST generation uses only the frozen gateway route, including when today workbench says browser', async () => {
  const h = transport('gateway', { currentMode: 'browser' }); const result = await h.run();
  assert.equal(result.transport, 'same_origin_gateway'); assert.deepEqual(h.calls, ['assets', 'gatewayBinding', 'beforeSubmit', '/api/plugins/qianmu-tts/image/generate']);
});

test('actual explicit browser generation never forwards after transport/unsupported/unknown-acceptance failures', async () => {
  for (const error of [Object.assign(new Error(), { code: 'direct_transport', submissionState: 'not_submitted' }),
    Object.assign(new Error(), { code: 'direct_transport', submissionState: 'unknown' }), Object.assign(new Error(), { code: 'direct_unsupported' })]) {
    const h = transport('browser', { error }); await assert.rejects(h.run(), error);
    assert.deepEqual(h.calls, ['assets', 'loadBrowser', 'browser']);
  }
});

test('legacy auto may fall back only when proven not submitted; uncertainty still prevents resubmission', async () => {
  const preflight = Object.assign(new Error(), { code: 'direct_transport', submissionState: 'not_submitted' });
  const h = transport(undefined, { error: preflight }); assert.equal((await h.run()).transport, 'same_origin_gateway');
  assert.equal(h.calls.filter(value => value === '/api/plugins/qianmu-tts/image/generate').length, 1);
  const ambiguous = transport('legacy-auto', { error: Object.assign(new Error(), { code: 'direct_transport', submissionState: 'unknown' }) });
  await assert.rejects(ambiguous.run()); assert.ok(!ambiguous.calls.includes('gatewayBinding'));
});

test('invalid snapshot route cannot reach either provider and NAI/Banana routing is unaffected by Comfy fields', async () => {
  const invalid = transport('future'); await assert.rejects(invalid.run(), { code: 'comfy_transport_invalid' });
  assert.ok(!invalid.calls.includes('browser') && !invalid.calls.includes('gatewayBinding'));
  for (const provider of ['novel', 'banana']) { const h = transport('gateway', { provider }); assert.equal((await h.run()).transport, 'browser_direct'); }
});
