import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import * as runtime from '../qianmu-comfy-route.js';
import * as core from '../features/storyboard/qianmu-storyboard.js';
import {createStoryboardCompilerAttempt} from '../features/storyboard/qianmu-storyboard-compiler-diagnostics.js';
import { retainComfyRoutePromptLayer } from '../features/comfy/qianmu-comfy-route-contract.js';
import { renderComfyRoutePicker } from '../features/comfy/qianmu-comfy-route-view.js';
import { renderEnsembleTargetPicker } from '../features/ensemble/qianmu-ensemble-target-picker.js';
import { recipesFixture, routeEnvironment, namespace, graph } from './helpers/comfy-route-fixture.mjs';
import { storyboardFunctionSource as section } from './helpers/storyboard-form-fixture.mjs';
import {installCompilerDiagnosticsFixture} from './helpers/compiler-diagnostics-fixture.mjs';

test('fixed recipes isolate parameters, prompt additions, role activation and references from the workbench',async()=>{
  const f=await recipesFixture(),base={comfyCharacterEnabled:true,comfyCharacterActivation:{invalid:true},comfyReferences:{invalid:true},width:'512'};
  const before=structuredClone(base),a=runtime.applyComfyRouteRecipe(base,f.routes[0],f.recipes[0]),b=runtime.applyComfyRouteRecipe(base,{...f.routes[1],comfyCharacterEnabled:true},f.recipes[1]);
  assert.deepEqual(base,before);assert.equal(a.width,'832');assert.equal(b.width,'1216');assert.equal(a.count,'4');assert.equal(a.comfyCharacterEnabled,false);
  assert.equal(a.comfyCharacterActivation,undefined);assert.equal(a.comfyReferences,null);assert.equal(b.comfyCharacterActivation.workflow.id,'landscape');
  assert.equal(b.comfyCharacterActivation.workflow.hash,f.recipes[1].binding.workflowHash);
  assert.equal(a.comfyRoutePromptLayer.positive,'portrait quality');assert.equal(b.comfyRoutePromptLayer.negative,'landscape exclusions');
});

test('fixed references require matching account and graph; malformed and legacy style combinations fail explicitly',async()=>{
  const f=await recipesFixture(),reference={version:1,enabled:true,namespace,workflowHash:f.recipes[0].binding.workflowHash,
    items:[{url:'/user/images/test/ref.png',name:'ref',mime:'image/png',bytes:8,sha256:'a'.repeat(64)}]};
  const route={...f.routes[0],comfyReferences:reference};
  assert.deepEqual(runtime.applyComfyRouteRecipe({},route,f.recipes[0]).comfyReferences,reference);
  for(const invalid of [{...reference,namespace:'st-user:foreign'},{...reference,workflowHash:'b'.repeat(64)}])assert.throws(()=>runtime.applyComfyRouteRecipe({},{...route,comfyReferences:invalid},f.recipes[0]),{code:'comfy_route_binding'});
  assert.throws(()=>runtime.applyComfyRouteRecipe({},{...route,parameterPresetId:'old-style'},f.recipes[0]),{code:'comfy_route_binding'});
  assert.throws(()=>runtime.applyComfyRouteRecipe({},route,f.recipes[1]),{code:'comfy_route_binding'});
});

test('one preparation reads each exact version once, never opens a global cache or loads another engine',async()=>{
  const f=await recipesFixture();f.calls.length=0;
  const prepared=await runtime.prepareComfyRouteRecipes({routes:[...f.routes,f.routes[0],{providerId:'novel'}],namespace,createStore:f.createStore});
  assert.equal(f.calls.filter(call=>call[0]==='load').length,2);assert.equal(f.calls.filter(call=>call[0]==='close').length,2);
  f.rows[0].document.positivePrompt='new library edit';
  assert.equal(prepared.apply(f.routes[0],{}).comfyRoutePromptLayer.positive,'portrait quality');
  await assert.rejects(runtime.prepareComfyRouteRecipes({routes:f.routes,namespace,createStore:f.createStore}),{code:'comfy_route_binding'});
});

test('actual mixed pipeline freezes two independent Comfy graphs and one NAI job in narrative order, without multiplying count',async()=>{
  const e=await routeEnvironment();e.state.profiles.comfy.comfyCharacterEnabled=true;e.routes.forEach(route=>route.comfyCharacterEnabled=true);
  const globalBefore=structuredClone(e.state.profiles.comfy);
  assert.equal(await e.context.storyboardGenerate(null,{automatic:true}),true);await e.awaitScheduled();assert.deepEqual(e.jobs.map(job=>job.source),['comfy','comfy','novel']);
  for(const [index,job] of e.jobs.entries()){
    assert.equal(job.inlineOrder.shotIndex,index);assert.equal(job.payload.parameters.count,index<2?4:1);
    assert.equal(job.profile.count,index<2?'4':'1');assert.equal(job.automatic,true);assert.equal(job.requestTotal,1);
    if(index<2){assert.equal(job.profile.comfyRouteBinding.id,e.routes[index].comfyWorkflowBinding.id);
      assert.equal(job.profile.comfyWorkflow,e.recipes[index].document.workflow);assert.equal(job.payload.parameters.workflow,e.recipes[index].document.workflow);
      assert.doesNotMatch(job.payload.prompt,new RegExp(e.recipes[index].document.positivePrompt));
      assert.doesNotMatch(job.payload.negative,new RegExp(e.recipes[index].document.negativePrompt));assert.doesNotMatch(job.payload.prompt,/global quality/);
      assert.equal(job.profile.comfyCharacterEnabled,false);
    }
  }
  assert.deepEqual(e.state.profiles.comfy,globalBefore);assert.equal(e.context.storyboardGenerationPreparing.size,0);
  assert.equal(e.calls.includes('comfyCharacters'),false);
});

test('a detached plan stops its visible batch before any frozen mirror enters a reopened queue',async()=>{
  const e=await routeEnvironment(),plan={id:'detached-plan',chatKey:'chat-a',status:'prompt_ready',shots:[]};
  e.state.shotPlans.push(plan);
  for(let index=0;index<100;index++)e.context.storyboardActiveJobs.set(`occupied-${index}`,{});
  try{
    assert.equal(await e.context.storyboardGenerate(null,{plan}),true);
    const [entry]=e.context.storyboardQueueBatches;
    assert.ok(entry);assert.equal(entry.handle.pendingCount,3);assert.equal(e.jobs.length,0);
    e.state.shotPlans.splice(e.state.shotPlans.indexOf(plan),1);
    e.context.storyboardActiveJobs.clear();e.context.storyboardQueueWindow.notify();
    const result=await entry.handle.done;
    assert.equal(result.stopped,true);assert.equal(result.acceptedCount,0);assert.equal(result.pendingCount,3);
    assert.equal(e.jobs.length,0);assert.equal(e.context.storyboardQueuePendingCount(),0);
  }finally{e.context.storyboardQueueWindow.close();}
});

test('manual locked text keeps user text and fixed graph identity without retired extra prompt layers',async()=>{
  const e=await routeEnvironment();e.state.promptDraft.userEditedCompiled=true;
  e.state.promptDraft.shots=e.state.promptDraft.shots.slice(0,1);e.state.generationPolicy.maxImages=1;
  assert.equal(await e.context.storyboardGenerate(null,{automatic:false}),true);
  assert.equal(e.jobs.length,1);const job=e.jobs[0];assert.equal(job.profile.count,'4');assert.equal(job.requestTotal,1);
  assert.equal(job.payload.prompt,'woman reading a letter');
  const restored=core.normalizeStoryboardParameterProfile(job.profile,'comfy');
  assert.deepEqual(restored.comfyRouteBinding,e.recipes[0].binding);assert.deepEqual(restored.comfyRoutePromptLayer,{positive:'',negative:''});
  const clear=e.context.storyboardResolveRoutingProfile(e.state,{providerId:'comfy',modelId:'comfy-workflow'},restored);
  assert.equal(clear.comfyRouteBinding,undefined);assert.equal(clear.comfyRoutePromptLayer,undefined);
  assert.deepEqual(retainComfyRoutePromptLayer({positive:'',negative:'x'.repeat(12001)}),{invalid:true});
});

test('all reachable pinned routes are preflighted before LLM; distinct workflows are not conflated by model name',async()=>{
  const e=await routeEnvironment(),guard=e.context.storyboardCreatePreparationGuard(e.state);
  await e.context.storyboardPrepareComfyRoutes(e.state,guard);
  assert.equal(e.context.storyboardCertainCompilerRoute(e.state,e.state.profiles.novel),null);
  const reports=await e.context.storyboardPreflightComfyForCompiler(e.state,e.state.profiles.novel,null,guard,true);
  assert.equal(reports.length,2);assert.ok(reports.every(report=>report.localConfigurationReady&&!report.remoteExecutionVerified));
  e.styleSelection.enabled=false;
  const clean=e.context.storyboardCreatePreparationGuard(e.state);e.calls.length=0;
  assert.equal(await e.context.storyboardPrepareComfyRoutes(e.state,clean),null);assert.equal(e.calls.length,0);
  guard.dispose();clean.dispose();
});

test('invalid fixed selection stops the real generation with a concise notice and no queued request',async()=>{
  const e=await routeEnvironment();e.rows[1].archived=true;
  assert.equal(await e.context.storyboardGenerate(null),false);assert.equal(e.jobs.length,0);assert.match(e.notices.at(-1),/归档|不存在/);
  assert.equal(e.context.storyboardGenerationPreparing.size,0);
});

test('account epoch changes while resolving identity invalidate prepared routes even if the same account returns',async()=>{
  const e=await routeEnvironment(),guard=e.context.storyboardCreatePreparationGuard(e.state);let count=0;
  const load=e.context.featureRuntime.load;
  e.context.featureRuntime.load=async key=>key==='imageAdmission'?{resolveImageAccountNamespace:async()=>{if(++count===2)e.context.storyboardAdmissionEpoch++;return namespace;}}:load(key);
  await assert.rejects(e.context.storyboardPrepareComfyRoutes(e.state,guard),{code:'storyboard_input_changed'});assert.equal(guard.comfyRoutes,undefined);guard.dispose();
});

test('frozen replay validates original account and graph, without reading a newer or deleted library',async()=>{
  const e=await routeEnvironment();await e.context.storyboardGenerate(null,{automatic:true});await e.awaitScheduled();const job=e.jobs[0];e.rows.length=0;e.calls.length=0;
  await e.context.storyboardVerifyComfyRouteJob(job);assert.deepEqual(e.calls,['comfyRoutes','imageAdmission']);
  e.setAccount('st-user:other');await assert.rejects(e.context.storyboardVerifyComfyRouteJob(job),{code:'comfy_route_binding'});
  e.setAccount(namespace);job.profile.comfyWorkflow=JSON.stringify(graph('tampered'));
  await assert.rejects(e.context.storyboardVerifyComfyRouteJob(job),{code:'comfy_route_binding'});
});

test('route picker markup escapes imported names and keeps selection separate from generation or workbench model choice',async()=>{
  const e=await routeEnvironment();e.state.routing.rules[0].target.comfyWorkflowBinding={...e.routes[0].comfyWorkflowBinding,name:'<script>bad</script>'};
  const target=renderEnsembleTargetPicker({target:e.state.routing.rules[0].target,providers:core.STORYBOARD_PROVIDER_REGISTRY});
  assert.doesNotMatch(target,/<script>|sd-storyboard-route-model|sd-storyboard-route-parameters|sd-storyboard-route-characters/);assert.match(target,/&lt;script&gt;/);
  const picker=renderComfyRoutePicker({heads:[{id:'safe',name:'<img onerror=bad>'}],selectedId:'safe',roles:true});
  assert.doesNotMatch(picker,/<img|data-comfy-route-roles|提示补充|确认不会生成|已保存版本/);assert.match(picker,/&lt;img onerror=bad&gt;/);
  assert.match(target,/data-ensemble-pick-workflow/);
});

test('new binding host returns only a private selection, and cancellation or late page change preserve the prior target',async()=>{
  for(const scenario of ['save','cancel','changed']){
    const e=await routeEnvironment();e.state.view='assets';e.state.assetView='routing';const rule=e.state.routing.rules[0],before=JSON.stringify(rule.target),profile=JSON.stringify(e.state.profiles.comfy);
    Object.assign(e.context,{activeTab:'imagegen',appearanceSession:{mountPortal:()=>()=>{}}});
    vm.runInContext(section('storyboardConfigureEnsembleTarget'),e.context);
    const load=e.context.featureRuntime.load;e.context.featureRuntime.load=async key=>key==='comfyRoutes'?{...runtime,openComfyRoutePicker:async()=>{
      if(scenario==='changed')e.state.assetView='tags';return scenario==='cancel'?null:{recipe:e.recipes[1],roles:true,useReferences:false};
    }}:load(key);
    const picker={openEnsembleTargetPicker:async options=>{await options.guard();const selected=await options.pickWorkflow(structuredClone(options.target));return selected?options.validateTarget(selected):null;}};
    const operation=e.context.storyboardConfigureEnsembleTarget(e.state,picker,{resolveImageAccountNamespace:async()=>namespace},namespace,rule.target);
    if(scenario==='changed')await assert.rejects(operation,/页面或账户已变化/);
    else {
      const result=await operation;
      if(scenario==='save'){assert.equal(result.target.comfyWorkflowBinding.id,'landscape');assert.equal(result.target.comfyCharacterEnabled,false);assert.equal(result.target.parameterPresetId,'');}
      else assert.equal(result,null);
    }
    assert.equal(JSON.stringify(e.state.profiles.comfy),profile);assert.equal(e.jobs.length,0);
    assert.equal(JSON.stringify(rule.target),before,'selecting a target does not save the enclosing style');
  }
});

test('actual compiler prepares fixed routes before LLM and rejects an account change during its response',async()=>{
  for(const scenario of ['valid','missing','account']){
    const e=await routeEnvironment(),chat=[{mes:'A woman reads a letter by a river.'}],plan={id:'plan',status:'screening'};
    if(scenario==='missing')e.rows[0].archived=true;
    let llm=0;
    const load=e.context.featureRuntime.load;
    Object.assign(e.context,{storyboardCompilerBusy:false,ctx:()=>({chat}),storyboardTargetFloor:()=>0,
      storyboardSetPlanStatus:(target,status,extra={})=>Object.assign(target,{status,...extra}),
      storyboardCompilerContext:async()=>({floor:0,paragraphs:[chat[0].mes],messages:[],worldRows:[]}),
      storyboardCompilerRequestConfig:()=>({}),storyboardCompilerResult:async()=>({shouldGenerate:false,skipReason:'none'}),
      storyboardCallCompiler:async()=>{llm++;if(scenario==='account')e.setAccount('st-user:other');return '{}';},
      storyboardSchedulePlanArchive(){},storyboardScheduleInlineRender(){},storyboardScheduleAutomaticCapture(){},MODULE_NAME:'qa',console:{error(){}},
    });
    e.context.featureRuntime.load=async key=>key==='storyboardContract'?{createStoryboardCompilerAttempt,buildStoryboardPlanContractRequest:()=>({messages:[],schema:{},schemaId:'test'})}:load(key);
    vm.runInContext(section('storyboardCompilePrompt'),e.context);
    installCompilerDiagnosticsFixture(e.context);
    await e.context.storyboardCompilePrompt(null,{plan});
    assert.equal(llm,scenario==='missing'?0:1);assert.equal(e.context.storyboardCompilerBusy,false);
    if(scenario==='valid'){assert.equal(plan.status,'skipped');assert.equal(e.state.prompt,'');}
    else {assert.equal(e.state.prompt,'one scene');assert.notEqual(plan.status,'skipped');}
  }
});

test('exact routing provenance survives a saved plan without copying the workflow into each plan shot',async()=>{
  const e=await routeEnvironment(),plan={id:'plan-a',chatKey:'chat-a',floor:0,status:'screening',shots:[]};
  e.state.shotPlans.push(plan);
  assert.equal(await e.context.storyboardGenerate(null,{plan,automatic:true}),true);
  const [entry]=e.context.storyboardQueueBatches;assert.ok(entry);
  const outcome=await entry.handle.done;assert.equal(outcome.acceptedCount,3);assert.equal(outcome.pendingCount,0);
  assert.equal(e.jobs.length,3);assert.ok(e.jobs.every(job=>job.planId===plan.id));
  assert.deepEqual(e.jobs.slice(0,2).map(job=>job.profile.comfyRouteBinding),e.recipes.map(recipe=>recipe.binding));
  assert.deepEqual(plan.shots[0].comfyRouteBinding,e.recipes[0].binding);
  const normalized=core.normalizeStoryboardState({...e.state,shotPlans:[plan]});
  assert.deepEqual(normalized.shotPlans[0].shots[0].comfyRouteBinding,e.recipes[0].binding);
  assert.equal(Object.hasOwn(normalized.shotPlans[0].shots[2],'comfyRouteBinding'),false);
  assert.doesNotMatch(JSON.stringify(normalized.shotPlans[0].shots[0].comfyRouteBinding),/class_type|apiKey|positivePrompt/);
});

test('reselecting a fixed workflow keeps its existing references; choosing a different graph cannot silently discard them',async()=>{
  const e=await routeEnvironment();e.state.view='assets';e.state.assetView='routing';const rule=e.state.routing.rules[0];
  Object.assign(e.context,{activeTab:'imagegen',appearanceSession:{mountPortal:()=>()=>{}}});
  vm.runInContext(section('storyboardConfigureEnsembleTarget'),e.context);
  rule.target.comfyReferences={version:1,enabled:true,namespace,workflowHash:e.recipes[0].binding.workflowHash,
    items:[{url:'/user/images/test/ref.png',name:'ref',mime:'image/png',bytes:8,sha256:'a'.repeat(64)}]};
  const before=structuredClone(rule.target);let selected=e.recipes[0];const load=e.context.featureRuntime.load;
  e.context.featureRuntime.load=async key=>key==='comfyRoutes'?{...runtime,openComfyRoutePicker:async options=>{
    assert.equal(options.defaultUseReferences,true);assert.equal(options.hasReferences,true);
    return {recipe:selected,roles:false,useReferences:true};
  }}:load(key);
  const picker={openEnsembleTargetPicker:async options=>options.pickWorkflow(structuredClone(options.target))};
  const choose=()=>e.context.storyboardConfigureEnsembleTarget(e.state,picker,{resolveImageAccountNamespace:async()=>namespace},namespace,rule.target);
  const result=await choose();assert.deepEqual(result.comfyReferences,before.comfyReferences);
  selected=e.recipes[1];await assert.rejects(choose(),/参考图.*不符/);
  assert.deepEqual(rule.target.comfyWorkflowBinding,before.comfyWorkflowBinding);assert.deepEqual(rule.target.comfyReferences,before.comfyReferences);
  assert.equal(e.jobs.length,0);
});
