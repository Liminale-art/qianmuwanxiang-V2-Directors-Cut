import vm from 'node:vm';
import * as storyboard from '../../features/storyboard/qianmu-storyboard.js';
import * as runtime from '../../qianmu-comfy-route.js';
import * as preflight from '../../features/comfy/qianmu-comfy-preflight.js';
import {hashText} from '../../qianmu-storyboard-utils.js';
import {projectNewComfyExecution} from '../../features/comfy/qianmu-comfy-new-execution.js';
import {prepareEnsembleStyleBindings} from '../../features/ensemble/qianmu-ensemble-bindings.js';
import {attachEnsembleCompilerResult,sealEnsembleCompilerResult,resolveEnsembleCompiledRoutes} from './ensemble-handoff-runtime.mjs';
import {createStoryboardQueueWindow} from '../../features/storyboard/qianmu-storyboard-queue-window.js';
import {startStoryboardQueueWindowBatch} from '../../features/storyboard/qianmu-storyboard-queue-batch.js';
import {preparedShotSource,recordPreparedJobFailure,createUnsubmittedNovelVariantRecorder,currentVariantBatchOwner,finishStoppedVariantBatch} from '../../features/storyboard/qianmu-storyboard-variant-recovery.js';
import { storyboardFunctionSource as section } from './storyboard-form-fixture.mjs';
export const namespace = 'st-user:route-test';
export const graph = label => ({
  text: { class_type: 'CLIPTextEncode', inputs: { text: `%qianmu_prompt% ${label}` } },
  negative: { class_type: 'CLIPTextEncode', inputs: { text: '%qianmu_negative%' } },
  image: { class_type: 'EmptyImage', inputs: { width: '%qianmu_width%', height: '%qianmu_height%', batch_size: '%qianmu_count%' } },
  save: { class_type: 'SaveImage', inputs: { images: ['image', 0] } },
});
export async function recipesFixture({formats=null,tiers=null,count=4}={}) {
  const rows = ['portrait','landscape'].map((name, index) => ({ namespace, id:name, revision:`revision-${name}`, version:1, name, archived:false,
    document:{ workflow:JSON.stringify(graph(name)), outputNodeId:'save', positivePrompt:`${name} quality`, negativePrompt:`${name} exclusions`,
      ...(tiers?.[index] ? {runninghubInstanceType:tiers[index]} : {}),
      ...(formats?.[index] ? {classification:{version:1,promptFormat:formats[index],contentClasses:['sfw']}} : {}),
      parameters:{width:index ? 1216 : 832,height:index ? 832 : 1216,count,steps:index ? 24 : 16,cfg:5,seed:0,sampler:'euler',scheduler:'normal'} } }));
  const calls=[];
  const createStore=()=>({
    list:async ns=>{calls.push(['list',ns]);return structuredClone(rows.filter(row=>row.namespace===ns).map(({document,...row})=>row));},
    versions:async(ns,id)=>{calls.push(['versions',ns,id]);return structuredClone(rows.filter(row=>row.namespace===ns&&row.id===id).map(({document,...row})=>row));},
    load:async(ns,id,revision)=>{calls.push(['load',ns,id,revision]);return structuredClone(rows.find(row=>row.namespace===ns&&row.id===id&&row.revision===revision)?.document||null);},
    close:()=>calls.push(['close']), save:()=>{throw Error('unexpected storage write');},
  });
  const recipes=await Promise.all(rows.map(selection=>runtime.pinComfyRouteWorkflow({namespace,selection,createStore})));
  const routes=recipes.map(recipe=>({providerId:'comfy',modelId:'comfy-workflow',capabilityModelId:'comfy-workflow',connectionPresetId:'',parameterPresetId:'',comfyWorkflowBinding:recipe.binding,comfyCharacterEnabled:false,comfyReferences:null}));
  return {rows,calls,createStore,recipes,routes};
}
export async function routeEnvironment(options={}) {
  const f=await recipesFixture({formats:['tags','natural_language'],...options}),state=storyboard.createStoryboardDefaults(),jobs=[],notices=[],calls=[]; let account=namespace,sequence=0;
  Object.assign(state,{enabled:true,target:'gallery',source:'novel',prompt:'one scene'});
  Object.assign(state.profiles.comfy,{comfyWorkflow:JSON.stringify(graph('global')),comfyOutputNodeId:'save',count:'3',width:'512',height:'512'});
  state.connections.comfy.draft.options.comfyTransport='browser';
  state.routing.rules=f.routes.map((target,index)=>({id:`rule-${index}`,name:target.comfyWorkflowBinding.name,enabled:true,shotTypes:[index ? 'environment' : 'portrait'],target}));
  state.generationPolicy={version:1,minImages:1,maxImages:3,concurrency:2};
  state.promptDraft.shots=['portrait','environment','object'].map((shotType,index)=>{
    const scene=['woman reading a letter','wide river and mountains','broken cup on the wooden table'][index];
    return {id:`shot-${index}`,prompt:scene,shotType,shotSpec:{sourceParagraphIds:[`p${index}`],scene,location:scene,evidence:{quote:scene},visualDuty:scene,narrativePurpose:scene}};
  });
  // Synthetic, already chosen styles. These are explicit scheme bindings, not
  // the retired shot-type router. Real ST persistence is covered separately by
  // storyboard-stream-compiler's nativeEnsembleFixture.
  const styleLibrary={schema:'qianmu.ensemble.library.v1',namespace,schemes:f.routes.map((_,index)=>({id:`fixture-style-${index}`,revision:'one',name:`Style ${index+1}`,description:'synthetic rendering style',tags:[],binding:{routeId:`rule-${index}`,artistPresetId:''}}))};
  const styleSelection={schema:'qianmu.ensemble.chat-selection.v1',namespace,chatKey:'chat-a',revision:'one',enabled:true,schemeIds:styleLibrary.schemes.map(row=>row.id)};
  const styleAssignments=new Map([['shot-0','fixture-style-0'],['shot-1','fixture-style-1'],['shot-2','current']]);
  state.promptDraft.ensembleRequired=true;
  const context=vm.createContext({...storyboard,projectNewComfyExecution,preparedShotSource,recordPreparedJobFailure,createUnsubmittedNovelVariantRecorder,currentVariantBatchOwner,finishStoppedVariantBatch,STORYBOARD_SHOT_TYPE_LABELS:{portrait:'',group:'',environment:'',object:'',action:'',closeup:'',custom:''},clone:structuredClone,settings:{apiProfiles:[],enabled:true},storyboardState:()=>state,
    getChatKey:()=> 'chat-a',ctx:()=>({chat:[]}),getCharacterDescription:()=>'',getPersonaDescription:()=>'',
    storyboardCompilerBusy:false,storyboardTargetFloor:()=>-1,storyboardCredentialRevision:0,storyboardAdmissionEpoch:1,storyboardDraftApiKeys:new Map(),
    storyboardSelectedArtistPreset:()=>null,storyboardGalleryRecords:()=>[],storyboardFloorTakeReceipts:()=>[],STORYBOARD_NAI_QUALITY_DEFAULTS:{},STORYBOARD_NAI_NEGATIVE_DEFAULTS:{},STORYBOARD_GENERIC_PROMPT_DEFAULTS:{positive:'global quality',negative:'global negative'},
    storyboardProductionDeliveryPolicy:(_shot,policy)=>policy,storyboardProductionContext:()=>({}),storyboardAnchorForMessage:()=>null,
    storyboardCredentialId:()=> 'fixture-key',hashText,sanitizeStoryboardDiagnosticData:value=>value,uid:()=>`id-${++sequence}`,uniqueClean:items=>[...new Set(items.filter(Boolean))],
    resolveImageAccountNamespace:async()=>account,
    saveSettings(){},renderModal(){},toast:message=>{notices.push(message);return false;},
    storyboardGenerationPreparing:new Set(),storyboardQueue:[],storyboardActiveJobs:new Map(),STORYBOARD_QUEUE_LIMIT:100,storyboardQueueSettling:0,
    storyboardQueueBatches:new Set(),startStoryboardQueueWindowBatch,
    storyboardPipelineArchiveCache:new Map(),storyboardPreparationRetries:new Set(),storyboardScheduleInlineRender(){},storyboardPlanIsTerminal:()=>false,
    blobStore:{deleteStoryboardPipelineLogs:async()=>{}},storyboardArchivePipelineLog:async()=>{},storyboardPipelineForLog:log=>state.pipelineLogs.find(row=>row.id===log.pipelineId),
    // This fixture ends at the route/queue seam; ledger-backed admission is
    // exercised by storyboard-user-count-range and storyboard-stream-compiler.
    storyboardPreflightImageBatch:async (jobs,valid)=>{if(!valid())throw Error('preparation changed');for(const job of jobs){job.imageAccountNamespace=account;Object.defineProperty(job,'imageOwnerState',{value:state,configurable:true});const plan=state.shotPlans.find(row=>row.id===job.planId),shot=plan?.shots?.find(row=>row.id===job.planShotId);if(shot){Object.defineProperty(job,'imageOwnerPlan',{value:plan});Object.defineProperty(job,'imageOwnerShot',{value:shot});Object.defineProperty(job,'imageOwnerSource',{value:preparedShotSource(plan,shot)});}}},
    storyboardQueueJob:async job=>{jobs.push(job);return true;},confirmDialog:async()=>true,
    featureRuntime:{load:async key=>{
      calls.push(key);
      if(key==='comfyRoutes')return {...runtime,
        pinComfyRouteWorkflow:options=>runtime.pinComfyRouteWorkflow({...options,createStore:f.createStore}),
        prepareComfyWorkbenchBinding:(profile,options)=>runtime.prepareComfyWorkbenchBinding(profile,{...options,createStore:f.createStore}),
        prepareComfyRouteRecipes:options=>runtime.prepareComfyRouteRecipes({...options,createStore:f.createStore})};
      if(key==='imageAdmission')return {resolveImageAccountNamespace:async()=>account};
      if(key==='comfyPreflight')return preflight;
      if(key==='storyboardContract')return {
        resolveStoryboardEnsembleDraftPlan:()=>{let plan=state.shotPlans.find(row=>row.id==='fixture-style-plan');if(!plan){plan={id:'fixture-style-plan',chatKey:'chat-a',status:'prompt_ready',shots:[],origin:'manual'};state.shotPlans.push(plan);}return plan;},
        restoreStoryboardEnsemblePlan:async(_state,_plan,planned,guard)=>{
          const binding=await prepareStyles(guard),receipt=binding.session.resolve(planned.map((shot,index)=>({shot_id:`S${index+1}`,scheme_id:styleSelection.enabled?styleAssignments.get(shot.id)||'current':'current',reason:'synthetic selected style'})),planned.map((_,i)=>`S${i+1}`));
          const result={shouldGenerate:true,shots:planned};attachEnsembleCompilerResult(result,{session:binding.session,receipt});await sealEnsembleCompilerResult(result,async()=>{guard.assertCurrent();return true;});
          const resolved=await resolveEnsembleCompiledRoutes(result,planned,{guard:async()=>{guard.assertCurrent();return true;}});return {...resolved,close:()=>binding.close()};
        },
      };
      throw Error(`Unexpected external feature: ${key}`);
    }},
    htmlEscape:value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;'),
  });
  context.storyboardQueueWindow=createStoryboardQueueWindow({limit:100,occupied:()=>context.storyboardQueue.length+context.storyboardActiveJobs.size+context.storyboardQueueSettling});
  context.storyboardQueuePendingCount=()=>[...context.storyboardQueueBatches].reduce((count,entry)=>count+entry.handle.pendingCount,0);
  const names=['storyboardConnectionState','storyboardProviderProfile','storyboardProfileSnapshot','storyboardParameterPresets',
    'storyboardPromptDefaultsKey','storyboardProviderPromptDefaults','storyboardPromptLayerForArtist','storyboardPromptsForArtist','storyboardJoinPrompt',
    'storyboardCaptureWorkbench','storyboardResolveRoutingProfile','storyboardCreatePreparationGuard','storyboardPrepareComfyRoutes','storyboardCompilerRoutes','storyboardCertainCompilerRoute',
    'storyboardUsesComfyCharacters','storyboardPreflightComfyForCompiler','storyboardComfyReferenceMetadata','storyboardWorkflowIssue',
    'storyboardGenerationPayload','storyboardCreateJob','storyboardShotSpecForSelection','storyboardAdaptShotForModel','storyboardPlanHasGeneration','storyboardPrepareDraftGroup','storyboardComfyPlanScopes','storyboardGenerate','storyboardEnqueuePreparedBatch','storyboardVerifyComfyRouteJob',
    'storyboardComfySelectionMessage','storyboardComfyPreparationDraft','storyboardRecordComfyPreparationFailure','storyboardReprepareComfyLog','storyboardStoreLog','storyboardRecordPreparedJobFailure','storyboardPlanForJob','storyboardSyncTaskState','storyboardSetPlanStatus','storyboardEnsembleHost'];
  vm.runInContext(names.map(section).join('\n'),context);
  const compilerRoutes=context.storyboardCompilerRoutes,prepareRoutes=context.storyboardPrepareComfyRoutes;
  const selectedRoutes=()=>styleSelection.enabled?styleSelection.schemeIds.map(id=>styleLibrary.schemes.find(row=>row.id===id)).filter(Boolean).map(row=>state.routing.rules.find(rule=>rule.id===row.binding.routeId)?.target).filter(Boolean):[];
  context.storyboardCompilerRoutes=(...args)=>{const routes=selectedRoutes();return routes.length?[...compilerRoutes(...args),...routes]:compilerRoutes(...args);};
  context.storyboardPrepareComfyRoutes=(current,guard,requested)=>prepareRoutes(current,guard,requested||context.storyboardCompilerRoutes(current,context.storyboardProviderProfile(current)));
  async function prepareStyles(guard,{prepared=false}={}){
    if(!prepared)await context.storyboardPrepareComfyRoutes(state,guard);guard.assertCurrent();
    return prepareEnsembleStyleBindings({library:styleLibrary,selection:{...styleSelection,enabled:styleSelection.enabled},namespace,chatKey:'chat-a',preparationId:'fixture-selected-styles',readState:()=>state,
      assertCurrent:()=>{guard.assertCurrent();return true;},guard:async()=>{guard.assertCurrent();return account===namespace;},
      resolveProfile:({route})=>context.storyboardResolveRoutingProfile(state,route,null,guard.comfyRoutes),
      verifyTarget:async descriptor=>{if(descriptor.route.comfyWorkflowBinding)await runtime.assertComfyRouteProfile(descriptor.profile,{namespace,guard:async()=>{guard.assertCurrent();return account===namespace;}});return {ready:true,promptFormats:descriptor.route.providerId==='comfy'?(descriptor.profile.comfyRoutePromptFormat?[descriptor.profile.comfyRoutePromptFormat]:guard.comfyRoutes?.promptFormats||[]):['tags']};}});
  }
  return {...f,state,context,jobs,notices,calls,styleLibrary,styleSelection,styleAssignments,prepareStyles,setAccount:value=>account=value,
    awaitScheduled:async()=>{await Promise.all([...context.storyboardQueueBatches].map(entry=>entry.handle.done));}};
}
