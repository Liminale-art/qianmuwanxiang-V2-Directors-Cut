import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {buildComfyCloudRequest} from '../features/comfy/qianmu-comfy-cloud-request.js';
import {prepareComfyCloudSubmission} from '../server/qianmu-comfy-cloud-prepare.js';
import {comfyWorkflowReferenceHash} from '../features/comfy/qianmu-comfy-references.js';
import {createComfyRecoveryClient} from '../features/comfy/qianmu-comfy-recovery-client.js';
import {bindComfyCloudProtocol} from '../features/comfy/qianmu-comfy-cloud-protocol.js';
import {bindComfyCloudTask} from '../features/comfy/qianmu-comfy-cloud-protocol.js';
import {imageChannelKey} from '../features/gallery/qianmu-image-channel.js';
import {executeComfyCloudJob} from '../features/comfy/qianmu-comfy-cloud-execution.js';
import {auditComfyWorkflow,requireComfyExecution} from '../features/comfy/qianmu-comfy-audit.js';
import {prepareComfyWorkflow} from '../features/comfy/qianmu-comfy-workflow.js';
import {resolveStoryboardJobModelIdentity,resolveStoryboardConnectionBinding} from '../features/storyboard/qianmu-storyboard.js';
import {storyboardFunctionSource} from './helpers/storyboard-form-fixture.mjs';
import {createComfyCloudService} from '../server/qianmu-comfy-cloud-service.js';
import {imageGatewayErrorPayload} from '../server/qianmu-image-gateway.js';
const connection=bindComfyCloudProtocol('https://cloud.comfy.org','comfy-cloud-v2');
const workflow=()=>({model:{class_type:'CheckpointLoaderSimple',inputs:{ckpt_name:'fixed.safetensors'}},
  pos:{class_type:'CLIPTextEncode',inputs:{text:'fixed style, %qianmu_prompt%',clip:['model',1]}},
  neg:{class_type:'CLIPTextEncode',inputs:{text:'fixed negative',clip:['model',1]}},
  latent:{class_type:'EmptyLatentImage',inputs:{width:512,height:512,batch_size:1}},
  sample:{class_type:'KSampler',inputs:{model:['model',0],positive:['pos',0],negative:['neg',0],latent_image:['latent',0],seed:1,steps:20,cfg:6,sampler_name:'euler',scheduler:'normal',denoise:1}},
  decode:{class_type:'VAEDecode',inputs:{samples:['sample',0],vae:['model',2]}},save:{class_type:'SaveImage',inputs:{images:['decode',0]}}});
function fixture(){
  const graph=workflow(),policy={version:1,automatic:false,maxImages:8,outputNodeIds:['save'],allowUnverified:false};
  const job={id:'original',source:'comfy',chatKey:'original-chat',logId:'log',automatic:false,profile:{model:'comfy-workflow'},
    imageAdmission:{version:1,namespace:'st-user:alice',attemptId:'original'},connection:{baseUrl:connection.origin,credentialId:'original-key',options:{comfyTransport:'gateway'}},
    payload:{prompt:'a quiet garden',negative:'dynamic negative',parameters:{workflow:graph,width:512,height:512,count:1}}};
  job.comfyExecution=requireComfyExecution(auditComfyWorkflow(prepareComfyWorkflow(graph,{prompt:job.payload.prompt}).bind([]),policy),policy);
  const context=vm.createContext({resolveStoryboardJobModelIdentity,resolveStoryboardConnectionBinding,clone:structuredClone,storyboardParseWorkflow:value=>typeof value==='string'?JSON.parse(value):structuredClone(value)});
  vm.runInContext(storyboardFunctionSource('storyboardGatewayRequest'),context);
  return {job,gateway:context.storyboardGatewayRequest(job,'synthetic-key',{references:[],vibes:[]})};
}

test('the actual gateway and frozen RH profile reach the prepared provider body without affecting another cloud family',()=>{
  const rh=bindComfyCloudProtocol('https://www.runninghub.cn','runninghub-workflow-v1');
  for(const tier of ['default','plus','ultra']){
    const {job,gateway}=fixture();job.connection.baseUrl=gateway.baseUrl=rh.origin;job.profile.comfyInstanceType=tier;
    job.profile.comfyConsoleUrl='https://www.runninghub.cn/workflow/2105524436618268674';
    const request=buildComfyCloudRequest(job,gateway,rh);job.profile.comfyInstanceType='changed';
    job.profile.comfyConsoleUrl='https://www.runninghub.cn/workflow/999';
    const prepared=prepareComfyCloudSubmission(request);
    assert.equal(prepared.body.instanceType,tier);assert.equal(prepared.body.workflowId,'2105524436618268674');
    assert.equal(typeof prepared.body.workflow,'string');
    assert.deepEqual(JSON.parse(prepared.body.workflow),prepareComfyWorkflow(gateway.parameters.workflow,{...request,referenceCount:0}).bind([]));
    assert.equal(request.connection.origin,rh.origin);assert.doesNotMatch(JSON.stringify(request),/consoleUrl|synthetic-key/);
    assert.ok(Object.isFrozen(request.runninghub));
  }
  const {job,gateway}=fixture();job.profile.comfyInstanceType='ultra';assert.equal(buildComfyCloudRequest(job,gateway,connection).runninghub,undefined);
  job.connection.baseUrl=gateway.baseUrl=rh.origin;job.profile.comfyConsoleUrl='https://www.runninghub.cn/workflow/2105524436618268674';job.profile.comfyInstanceType='[invalid]';
  assert.throws(()=>buildComfyCloudRequest(job,gateway,rh),{code:'comfy_cloud_request',submissionState:'not_submitted'});
});

test('RH missing, invalid or cross-region original links stop before preparation and never inherit another profile',()=>{
  const rh=bindComfyCloudProtocol('https://www.runninghub.cn','runninghub-workflow-v1');
  for(const url of [undefined,'',null,'[invalid]','https://www.runninghub.ai/workflow/2105524436618268674',
    'https://www.runninghub.cn/workflow/2105524436618268674?apiKey=synthetic-private']){
    const {job,gateway}=fixture();job.connection.baseUrl=gateway.baseUrl=rh.origin;job.profile.comfyConsoleUrl=url;
    const before=structuredClone({job,gateway});
    assert.throws(()=>buildComfyCloudRequest(job,gateway,rh),error=>{
      assert.equal(error.code,'comfy_cloud_request');assert.equal(error.submissionState,'not_submitted');
      assert.equal(error.retryable,false);assert.doesNotMatch(error.message,/synthetic-private/);return true;
    });
    assert.deepEqual(structuredClone({job,gateway}),before);
  }
  const {job,gateway}=fixture();job.connection.baseUrl=gateway.baseUrl=rh.origin;
  job.profile.comfyConsoleUrl='https://www.runninghub.cn/post/2105524436618268674?source=workspace';
  const request=buildComfyCloudRequest(job,gateway,rh),prepared=prepareComfyCloudSubmission(request);
  assert.deepEqual(request.runninghub,{workflowId:'2105524436618268674'});
  assert.equal(Object.hasOwn(prepared.body,'instanceType'),false,'supplying an ID never invents a paid tier');
});

test('an RH preparation without its own platform link stops before any account, journal or network IO',async()=>{
  const rh=bindComfyCloudProtocol('https://www.runninghub.cn','runninghub-workflow-v1');
  const {job,gateway}=fixture();job.connection.baseUrl=gateway.baseUrl=rh.origin;
  const calls=[],client=createComfyRecoveryClient({origin:'https://st.test',
    account:async()=>{calls.push('account');return 'st-user:alice';},
    store:{get:async()=>{calls.push('read');return null;},put:async()=>calls.push('write'),close(){}},
    locks:{request:async(_name,_options,work)=>{calls.push('lock');return work({});}},
    fetchImpl:async()=>{calls.push('network');assert.fail('No cloud request is permitted');}});
  try{
    await assert.rejects(client.prepareCloudSubmission(job,gateway,rh),{code:'comfy_cloud_request',submissionState:'not_submitted'});
    assert.deepEqual(calls,[]);
  }finally{client.close();}
});
test('actual storyboard gateway projection is accepted by the server without rewriting fixed workflow content',()=>{
  const {job,gateway}=fixture(),original=structuredClone(gateway.parameters.workflow);
  assert.equal(gateway.comfyExecution.expectedImages,1);
  const request=buildComfyCloudRequest(job,gateway,connection),prepared=prepareComfyCloudSubmission(request);
  assert.equal(request.execution.expectedImages,undefined,'computed output evidence is rechecked, not smuggled into the closed input policy');
  assert.equal(prepared.intent.stillOutput.execution.expectedImages,1);
  assert.equal(prepared.body.workflow.pos.inputs.text,'fixed style, a quiet garden');
  assert.equal(prepared.body.workflow.neg.inputs.text,'fixed negative');assert.equal(prepared.body.workflow.model.inputs.ckpt_name,'fixed.safetensors');
  assert.deepEqual(gateway.parameters.workflow,original);assert.equal(request.workflow.pos.inputs.text,'fixed style, %qianmu_prompt%');
  assert.doesNotMatch(JSON.stringify(request),/synthetic-key|credentialId|original-chat/);
  assert.ok(Object.isFrozen(request)&&Object.isFrozen(request.workflow.sample.inputs));
});
test('cloud projection rejects cross-connection, hidden reference loss, changed output count and weaker automatic policy',()=>{
  for(const mutate of [f=>{f.gateway.baseUrl='https://www.runninghub.cn';},f=>{f.gateway.referenceImages=[{url:'private.png'}];},
    f=>{f.gateway.vibes=[{id:'private'}];},f=>{f.gateway.comfyExecution={...f.gateway.comfyExecution,expectedImages:2};},
    f=>{f.job.automatic=true;},f=>{f.job.source='novel';}]){
    const f=fixture();mutate(f);assert.throws(()=>buildComfyCloudRequest(f.job,f.gateway,connection));
  }
});
test('program-selected strict output policy remains distinct from whether the user clicked manually',()=>{
  const f=fixture();f.job.comfyAutoSelected=true;
  f.gateway.comfyExecution={...f.gateway.comfyExecution,automatic:true,maxImages:1};
  const request=buildComfyCloudRequest(f.job,f.gateway,connection);
  assert.equal(request.execution.automatic,true);assert.equal(f.job.automatic,false);
  assert.equal(prepareComfyCloudSubmission(request).intent.stillOutput.execution.automatic,true);
});
test('request freezes before asynchronous preparation and never persists its workflow or Key in the journal',async()=>{
  const f=fixture(),rows=new Map();let release,entered;
  const wait=new Promise(resolve=>{release=resolve;}),arrived=new Promise(resolve=>{entered=resolve;});
  const client=createComfyRecoveryClient({origin:'https://st.test',account:async()=>{entered();await wait;return 'st-user:alice';},
    store:{get:async()=>rows.get('row')||null,put:async row=>rows.set('row',structuredClone(row)),close(){}},
    locks:{request:async(_name,_options,work)=>work({})},fetchImpl:()=>assert.fail('preflight must not call a provider')});
  const work=client.prepareCloudSubmission(f.job,f.gateway,connection);await arrived;
  f.gateway.prompt='changed after await';f.gateway.parameters.workflow.model.inputs.ckpt_name='different.safetensors';release();
  const ready=await work;assert.equal(ready.created,true);assert.equal(ready.request.prompt,'a quiet garden');
  assert.equal(ready.request.workflow.model.inputs.ckpt_name,'fixed.safetensors');assert.doesNotMatch(JSON.stringify(rows.get('row')),/safetensors|synthetic-key|garden/);
  client.close();
});

async function submissionFixture({capabilities={},capabilityReply,reply,resultReply,readinessReply,prepare=true}={}){
  const f=fixture(),rows=new Map(),calls=[];let namespace='st-user:alice',writeFails=false,readFails=false,reads=0,writes=0;
  const expectedAccount=`st-user:${await imageChannelKey('alice')}`;
  const packet={ok:true,version:1,status:'accepted',task:bindComfyCloudTask(connection,'accepted',{self:'/api/v2/jobs/accepted',cancel:'/api/v2/jobs/accepted/cancel'}),
    locator:{version:1,attemptId:f.job.id,channelKey:'a'.repeat(64)}};
  const client=createComfyRecoveryClient({origin:'https://st.test',account:async()=>namespace,
    store:{get:async()=>{reads++;if(readFails)throw Error('synthetic read failure');return structuredClone(rows.get('row')||null);},put:async row=>{writes++;if(writeFails)throw Error('synthetic storage failure');rows.set('row',structuredClone(row));},close(){}},
    locks:{request:async(_name,_options,work)=>work({})},fetchImpl:async(url,init)=>{
      calls.push({url,...init,body:init.body?JSON.parse(init.body):undefined});
      if(url.endsWith('/capabilities'))return capabilityReply?capabilityReply():Response.json({ok:true,version:1,expectedAccount,accountBindingVersion:1,catalogVersion:1,
        submission:true,resultRetrieval:true,archiveConfirmation:true,cancellation:false,referenceUpload:false,automaticReplay:false,
        queryProviders:['comfy-cloud','runninghub'],resultProviders:['comfy-cloud'],...capabilities});
      if(resultReply&&(/\/(?:result|acknowledge)$/.test(url)))return resultReply(url,JSON.parse(init.body),packet);
      if(readinessReply&&url.endsWith('/readiness'))return readinessReply(JSON.parse(init.body));
      assert.ok(url.endsWith('/cloud/tasks/submit'));
      return reply?reply(packet,()=>{writeFails=true;}):Response.json(packet);
    }});
  return {...f,client,rows,calls,packet,prepared:prepare?await client.prepareCloudSubmission(f.job,f.gateway,connection):null,setAccount:value=>{namespace=value;},
    setReadFailure:value=>{readFails=value;},setCapabilityReply:value=>{capabilityReply=value;},storageCounts:()=>({reads,writes})};
}

function missingHostRootReply(){
  let payload;
  try{createComfyCloudService({dataRoot:'./data'});}catch(error){payload=imageGatewayErrorPayload(error);}
  assert.equal(payload.body.submissionState,'not_submitted');
  return Response.json(payload.body,{status:payload.status});
}
const noDelivery=async()=>assert.fail('preflight failure cannot deliver an image');

for(const [label,capabilityReply] of [
  ['host relative-root rejection',missingHostRootReply],
  ['missing endpoint',()=>new Response('',{status:404})],
  ['lost capability reply',()=>{throw Error('synthetic capability network loss');}],
  ['invalid capability JSON',()=>new Response('not JSON')],
])test(`actual cloud execution classifies ${label} as unsent only after an identity-bound empty journal read`,async()=>{
  const f=await submissionFixture({prepare:false,capabilityReply}),before=structuredClone(f.job);let submissions=0;
  try{
    await assert.rejects(f.client.runCloudJob(f.job,f.gateway,connection,{apiKey:'synthetic-key',beforeSubmit:async()=>{submissions++;},deliver:noDelivery}),{submissionState:'not_submitted'});
    assert.equal(submissions,0);assert.equal(f.calls.length,1);assert.equal(f.calls[0].method,'GET');
    assert.match(f.calls[0].url,/\/cloud\/capabilities$/);assert.deepEqual(f.storageCounts(),{reads:1,writes:0});
    assert.equal(f.rows.size,0);assert.deepEqual(f.job,before);
  }finally{f.client.close();}
});

for(const accepted of [false,true])test(`failed initial capability read preserves an existing ${accepted?'accepted':'uncertain prepared'} record even without a source submission state`,async()=>{
  const f=await submissionFixture({capabilityReply:missingHostRootReply});
  if(accepted)await f.client.bindCloudAcceptance(f.prepared.record,f.packet);
  const before=structuredClone(f.rows.get('row')),counts=f.storageCounts();
  try{
    assert.equal(f.job.submissionState,undefined);
    await assert.rejects(f.client.runCloudJob(f.job,f.gateway,connection,{apiKey:'synthetic-key',deliver:noDelivery}),{submissionState:accepted?'accepted':'unknown'});
    assert.deepEqual(f.rows.get('row'),before);assert.equal(f.storageCounts().writes,counts.writes);
    assert.equal(f.storageCounts().reads,counts.reads+1);assert.equal(f.calls.length,1);assert.equal(f.calls[0].method,'GET');
  }finally{f.client.close();}
});

for(const state of ['accepted','unknown'])test(`a saved ${state} source never becomes unsent when the local journal is absent`,async()=>{
  const f=await submissionFixture({prepare:false,capabilityReply:missingHostRootReply});f.job.submissionState=state;
  try{await assert.rejects(f.client.runCloudJob(f.job,f.gateway,connection,{deliver:noDelivery}),{submissionState:state});
    assert.equal(f.calls.length,1);assert.equal(f.storageCounts().writes,0);
  }finally{f.client.close();}
});

for(const mode of ['unreadable','invalid-record','wrong-attempt','account-during-response','account-during-read'])test(`unproven ${mode} preflight ownership remains uncertain with no submission or journal rewrite`,async()=>{
  const f=await submissionFixture({prepare:false,capabilityReply:missingHostRootReply});
  if(mode==='unreadable')f.setReadFailure(true);
  if(mode==='invalid-record')f.rows.set('row',{version:99});
  if(mode==='wrong-attempt')f.job.imageAdmission.attemptId='foreign';
  if(mode==='account-during-response')f.setCapabilityReply(()=>{f.setAccount('st-user:bob');return missingHostRootReply();});
  if(mode==='account-during-read'){
    const get=f.rows.get.bind(f.rows);f.rows.get=key=>{f.setAccount('st-user:bob');return get(key);};
  }
  try{await assert.rejects(f.client.runCloudJob(f.job,f.gateway,connection,{deliver:noDelivery}),{submissionState:'unknown'});
    assert.equal(f.calls.filter(row=>row.method==='POST').length,0);assert.equal(f.storageCounts().writes,0);
  }finally{f.client.close();}
});

test('ordinary capability/collection errors retain the original conservative delivery classification',async()=>{
  const f=await submissionFixture({prepare:false,capabilityReply:missingHostRootReply});
  try{await assert.rejects(f.client.cloudCapabilities(),{submissionState:'accepted'});assert.deepEqual(f.storageCounts(),{reads:0,writes:0});}
  finally{f.client.close();}
});

for(const accepted of [false,true])test(`a ${accepted?'received acceptance followed by result failure':'lost submit response'} stays ${accepted?'accepted':'unknown'} across a later capability failure and cannot submit twice`,async()=>{
  const f=await submissionFixture({prepare:false,reply:accepted?undefined:()=>{throw Error('synthetic submit network loss');},
    resultReply:()=>Response.json({ok:false,message:'synthetic result storage failure',submissionState:'not_submitted'},{status:500})});
  const options={apiKey:'synthetic-key',deliver:noDelivery},state=accepted?'accepted':'unknown';
  try{
    await assert.rejects(f.client.runCloudJob(f.job,f.gateway,connection,options),{submissionState:state});
    assert.equal(f.calls.filter(row=>row.url.endsWith('/submit')).length,1);
    const original=structuredClone(f.rows.get('row')),counts=f.storageCounts();f.setCapabilityReply(missingHostRootReply);
    await assert.rejects(f.client.runCloudJob(f.job,f.gateway,connection,options),{submissionState:state});
    assert.equal(f.calls.filter(row=>row.url.endsWith('/submit')).length,1);
    assert.deepEqual(f.rows.get('row'),original);assert.equal(f.storageCounts().writes,counts.writes);
  }finally{f.client.close();}
});

const readinessReport=()=>({ok:true,version:1,schemaVersion:1,definitionsChecked:true,executionAuthorized:false,actualGenerationVerified:false,
  errors:0,warnings:0,ready:true,nodeCount:7,issues:[],message:'节点与模型清单相符'});
test('cloud inspection reuses account-bound requests, freezes inputs, and creates no task journal or submission ticket',async()=>{
  const f=await submissionFixture({prepare:false,capabilities:{readinessProviders:['comfy-cloud']},readinessReply:()=>Response.json(readinessReport())});
  const input={baseUrl:connection.origin,apiKey:'synthetic-key',workflow:f.gateway.parameters.workflow};
  const work=f.client.inspectCloudWorkflow(input);input.workflow.model.inputs.ckpt_name='changed-after-start';
  const result=await work;assert.equal(result.executionAuthorized,false);assert.equal(f.rows.size,0);
  const posts=f.calls.filter(call=>call.method==='POST');assert.equal(posts.length,1);assert.ok(posts[0].url.endsWith('/cloud/tasks/readiness'));
  assert.equal(posts[0].body.request.workflow.model.inputs.ckpt_name,'fixed.safetensors');assert.equal(posts[0].body.attemptId,undefined);
  assert.doesNotMatch(JSON.stringify(result),/synthetic-key|safetensors/);f.client.close();
});
test('old backend, unsupported provider, changed account and executable-looking inspection replies cannot bypass the check boundary',async()=>{
  for(const mode of ['old','rh','account','bad-report']){
    const f=await submissionFixture({prepare:false,capabilities:mode==='old'?{}:{readinessProviders:['comfy-cloud']},
      readinessReply:()=>{if(mode==='account')f.setAccount('st-user:bob');return Response.json({...readinessReport(),executionAuthorized:mode==='bad-report'});}});
    await assert.rejects(f.client.inspectCloudWorkflow({baseUrl:mode==='rh'?'https://www.runninghub.cn':connection.origin,apiKey:'synthetic-key',workflow:f.gateway.parameters.workflow}),{submissionState:'not_submitted'});
    assert.equal(f.calls.filter(call=>call.method==='POST').length,['account','bad-report'].includes(mode)?1:0);assert.equal(f.rows.size,0);f.client.close();
  }
});

async function addReference(f) {
  const graph=f.gateway.parameters.workflow;
  graph.reference={class_type:'LoadImage',inputs:{image:'%qianmu_reference%'}};
  graph.save.inputs.images=['reference',0];
  f.job.payload.parameters.workflow=structuredClone(graph);
  f.job.profile.comfyReferences={version:1,enabled:true,namespace:f.job.imageAdmission.namespace,
    workflowHash:await comfyWorkflowReferenceHash(graph),items:[{url:'/user/images/source.png',name:'selected reference',mime:'image/png',bytes:123,sha256:'a'.repeat(64)}]};
}

test('RH client distinguishes prior delivery evidence from a node catalog and snapshots runtime tier',async()=>{
  for(const verified of [false,true]){
    const f=await submissionFixture({prepare:false,capabilities:{readinessProviders:['runninghub'],automaticProviders:['runninghub'],submissionProviders:['runninghub']},
      readinessReply:()=>Response.json({...readinessReport(),definitionsChecked:false,verificationBasis:'prior_still_delivery',
        priorGenerationVerified:verified,ready:verified,warnings:verified?0:1})});
    const input={baseUrl:'https://www.runninghub.cn',apiKey:'synthetic-key',workflow:workflow(),runninghub:{instanceType:'plus'}};
    const pending=f.client.inspectCloudWorkflow(input,{automatic:true});input.runninghub.instanceType='ultra';
    const report=await pending;assert.equal(report.priorGenerationVerified,verified);assert.equal(report.definitionsChecked,false);
    assert.equal(f.calls.find(call=>call.url.endsWith('/readiness')).body.request.runninghub.instanceType,'plus');
    assert.equal(f.rows.size,0);f.client.close();
  }
});

test('RH client rejects catalog-shaped, contradictory or executable-looking verification reports',async()=>{
  for(const change of [{definitionsChecked:true},{priorGenerationVerified:false},{verificationBasis:'unknown'},{actualGenerationVerified:true},{executionAuthorized:true}]){
    const f=await submissionFixture({prepare:false,capabilities:{readinessProviders:['runninghub']},
      readinessReply:()=>Response.json({...readinessReport(),definitionsChecked:false,verificationBasis:'prior_still_delivery',priorGenerationVerified:true,...change})});
    await assert.rejects(f.client.inspectCloudWorkflow({baseUrl:'https://www.runninghub.cn',apiKey:'synthetic-key',workflow:workflow()}),{submissionState:'not_submitted'});
    assert.equal(f.rows.size,0);f.client.close();
  }
});

test('automatic candidate checks cannot use a manual-only backend even when readonly inspection exists',async()=>{
  for(const supported of [false,true]){
    const f=await submissionFixture({prepare:false,capabilities:{readinessProviders:['comfy-cloud'],...(supported?{automaticProviders:['comfy-cloud']}:{})},
      readinessReply:()=>Response.json(readinessReport())});
    const task=f.client.inspectCloudWorkflow({baseUrl:connection.origin,apiKey:'synthetic-key',workflow:workflow()},{automatic:true});
    if(supported){assert.equal((await task).ready,true);assert.equal(f.calls.filter(c=>c.method==='POST').length,1);}
    else {await assert.rejects(task,{code:'comfy_delivery_capabilities',submissionState:'not_submitted'});assert.equal(f.calls.filter(c=>c.method==='POST').length,0);}
    assert.equal(f.rows.size,0);f.client.close();
  }
});

test('automatic submission consumes new host capability, never an old cached or missing capability',async()=>{
  for(const supported of [false,true]){
    const f=await submissionFixture({prepare:false,capabilities:supported?{automaticProviders:['comfy-cloud']}:{}});
    f.job.automatic=true;Object.assign(f.gateway.comfyExecution,{automatic:true,maxImages:1});
    const prepared=await f.client.prepareCloudSubmission(f.job,f.gateway,connection);
    const task=f.client.submitCloudPrepared(prepared,'synthetic-key');
    if(supported){await task;const sent=f.calls.filter(c=>c.method==='POST');assert.equal(sent.length,1);assert.equal(sent[0].body.request.execution.automatic,true);}
    else {await assert.rejects(task,{code:'comfy_delivery_capabilities',submissionState:'not_submitted'});assert.equal(f.calls.filter(c=>c.method==='POST').length,0);}
    f.client.close();
  }
});

test('cloud references travel as frozen ST metadata, not downloaded bytes or browser-supplied cloud assets',async()=>{
  const f=await submissionFixture({prepare:false,capabilities:{referenceUpload:true}});await addReference(f);
  const prepared=await f.client.prepareCloudSubmission(f.job,f.gateway,connection);
  f.job.profile.comfyReferences.items[0].url='/user/images/changed-after-confirmation.png';
  await f.client.submitCloudPrepared(prepared,'synthetic-key');
  const posts=f.calls.filter(call=>call.method==='POST');assert.equal(posts.length,1);
  assert.deepEqual(posts[0].body.request.references,[{url:'/user/images/source.png',name:'selected reference',mime:'image/png',bytes:123,sha256:'a'.repeat(64)}]);
  assert.ok(f.calls.every(call=>!call.url.includes('/user/images/')),'browser must not fetch/base64-expand reference bytes');
  assert.doesNotMatch(JSON.stringify(posts[0].body.request),/core\/ASSET|qianmu-preview|base64/);f.client.close();
});

test('old cloud backends explicitly block selected references instead of silently generating without them',async()=>{
  const f=await submissionFixture({prepare:false});await addReference(f);
  const prepared=await f.client.prepareCloudSubmission(f.job,f.gateway,connection);
  await assert.rejects(f.client.submitCloudPrepared(prepared,'synthetic-key'),{code:'comfy_delivery_capabilities',submissionState:'not_submitted'});
  assert.equal(f.calls.filter(call=>call.method==='POST').length,0);f.client.close();
});

test('changing a selection during asynchronous hash checking cannot bind a preparation to a different current job',async()=>{
  const f=await submissionFixture({prepare:false});await addReference(f);
  const work=f.client.prepareCloudSubmission(f.job,f.gateway,connection);
  f.job.profile.comfyReferences.items[0].url='/user/images/changed-during-check.png';
  await assert.rejects(work,{code:'comfy_delivery_identity',submissionState:'not_submitted'});
  assert.equal(f.rows.size,0);assert.equal(f.calls.length,0);f.client.close();
});

test('changed workflow, foreign selection and retired character implementations cannot create a cloud preparation record',async()=>{
  for(const mode of ['workflow','account','retired']){
    const f=await submissionFixture({prepare:false});await addReference(f);
    if(mode==='workflow')f.job.profile.comfyReferences.workflowHash='b'.repeat(64);
    if(mode==='account')f.job.profile.comfyReferences.namespace='st-user:bob';
    if(mode==='retired')f.job.profile.comfyCharacterEnabled=true;
    await assert.rejects(f.client.prepareCloudSubmission(f.job,f.gateway,connection));
    assert.equal(f.rows.size,0);assert.equal(f.calls.length,0);f.client.close();
  }
});

test('switching from private native Comfy to an official cloud discards only the obsolete private-network flag',async()=>{
  const f=await submissionFixture({prepare:false});
  f.job.connection.options.allowPrivateNetwork=true;
  const prepared=await f.client.prepareCloudSubmission(f.job,f.gateway,connection);
  assert.equal(prepared.record.allowPrivateNetwork,false);
  assert.equal(prepared.record.cloudConnection.origin,connection.origin);
  assert.equal(f.job.connection.options.allowPrivateNetwork,true);
  assert.equal(f.calls.length,0);f.client.close();
});

test('an issued ticket submits once despite overlapping clicks and caller mutation, then binds the original record',async()=>{
  const f=await submissionFixture();
  const duplicate=await f.client.prepareCloudSubmission(f.job,f.gateway,connection);
  assert.equal(duplicate.created,false);
  for(const invalid of [duplicate,{...f.prepared},null])await assert.rejects(f.client.submitCloudPrepared(invalid,'synthetic-key'),{submissionState:'not_submitted'});
  f.prepared.binding.attemptId='foreign';f.prepared.record.chatKey='foreign';f.prepared.request={prompt:'foreign'};
  const first=f.client.submitCloudPrepared(f.prepared,'synthetic-key');
  await assert.rejects(f.client.submitCloudPrepared(f.prepared,'synthetic-key'),{submissionState:'not_submitted'});
  const accepted=await first;assert.equal(accepted.record.chatKey,'original-chat');assert.equal(accepted.binding.attemptId,'original');
  assert.equal(accepted.record.cloudTask.taskId,'accepted');assert.equal(f.calls.filter(c=>c.method==='POST').length,1);
  const body=f.calls.find(c=>c.method==='POST').body;assert.equal(body.request.prompt,'a quiet garden');assert.equal(body.attemptId,'original');
  assert.doesNotMatch(JSON.stringify(f.rows.get('row')),/synthetic-key|safetensors|garden/);f.client.close();
});

test('unavailable collection, closed capability, changed account or changed preparation stops before any POST',async()=>{
  for(const mode of ['capability','results','provider','account','record']){
    const f=await submissionFixture({capabilities:mode==='capability'?{submission:false}:mode==='results'?{resultRetrieval:false}:mode==='provider'?{resultProviders:[]}: {}});
    if(mode==='account')f.setAccount('st-user:bob');if(mode==='record')f.rows.clear();
    await assert.rejects(f.client.submitCloudPrepared(f.prepared,'synthetic-key'),{submissionState:'not_submitted'});
    assert.equal(f.calls.filter(c=>c.method==='POST').length,0);f.client.close();
  }
});

test('lost, malformed or oversized submit replies remain unknown and cannot trigger automatic resubmission',async()=>{
  for(const reply of [()=>{throw Error('network failure');},()=>new Response('not JSON'),()=>new Response('x'.repeat(17000)),
    packet=>Response.json({...packet,task:null}),()=>Response.json({ok:false,message:'ambiguous'})]){
    const f=await submissionFixture({reply});
    await assert.rejects(f.client.submitCloudPrepared(f.prepared,'synthetic-key'),{submissionState:'unknown'});
    await assert.rejects(f.client.submitCloudPrepared(f.prepared,'synthetic-key'),{submissionState:'not_submitted'});
    assert.equal(f.calls.filter(c=>c.method==='POST').length,1);assert.equal(f.rows.get('row').cloudTask,null);f.client.close();
  }
});

test('explicit server submission state is retained and local storage failure after acceptance never becomes unsent',async()=>{
  for(const state of ['not_submitted','unknown','accepted']){
    const f=await submissionFixture({reply:()=>Response.json({ok:false,message:'retained original state',submissionState:state},{status:409})});
    await assert.rejects(f.client.submitCloudPrepared(f.prepared,'synthetic-key'),{submissionState:state});f.client.close();
  }
  const f=await submissionFixture({reply:(packet,failWrite)=>{failWrite();return Response.json(packet);}});
  await assert.rejects(f.client.submitCloudPrepared(f.prepared,'synthetic-key'),{submissionState:'accepted'});
  assert.equal(f.calls.filter(c=>c.method==='POST').length,1);assert.equal(f.rows.get('row').cloudTask,null);f.client.close();
});

test('last-moment admission cancellation cannot reach the cloud POST',async()=>{
  const f=await submissionFixture();let active=true;
  await assert.rejects(f.client.submitCloudPrepared(f.prepared,'synthetic-key',{valid:()=>active,beforeSubmit:async()=>{active=false;}}),{submissionState:'not_submitted'});
  assert.equal(f.calls.filter(c=>c.method==='POST').length,0);f.client.close();
});

test('execution controller composes with the real client from original preparation through pending receipt and recipe-preserving archive',async()=>{
  let reads=0,time=0,delivered;
  const receipt='b'.repeat(64),delivery={state:'stored',cacheReceipt:receipt,imageCount:1};
  const f=await submissionFixture({prepare:false,resultReply:(url,body,packet)=>{
    assert.equal(body.attemptId,'original');
    if(url.endsWith('/acknowledge')){assert.equal(body.apiKey,undefined);return Response.json({ok:true,version:1,status:'archived',task:packet.task,delivery:{...delivery,state:'archived'},cleanup:'complete'});}
    reads++;return Response.json(reads===1?{ok:true,version:1,status:'running',task:packet.task}:
      {...packet,status:'ready',provider:'comfy-cloud',upstreamId:packet.task.taskId,receipt,delivery,images:[{data:'synthetic-image',mime:'image/png'}]});
  }});
  const result=await executeComfyCloudJob(f.client,f.job,f.gateway,connection,{apiKey:'synthetic-key',now:()=>time,wait:async ms=>{time+=ms;},
    deliver:async(job,_data,files,checkpoint,guard)=>{await guard();assert.equal(files.length,0);delivered=job;await checkpoint([{url:'/user/images/original.png'}]);return true;}});
  assert.equal(result.archived,true);assert.equal(delivered.payload.prompt,'a quiet garden');assert.equal(delivered.chatKey,'original-chat');
  assert.equal(f.rows.get('row').status,'confirmed');assert.equal(f.calls.filter(c=>c.url.endsWith('/submit')).length,1);assert.equal(reads,2);f.client.close();
});
