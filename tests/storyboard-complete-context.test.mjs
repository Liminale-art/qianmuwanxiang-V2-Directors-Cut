import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import vm from 'node:vm';
import {buildStoryboardPlanContractRequest,captureStoryboardCompilerSources,openStoryboardCompilerContinuity} from '../features/storyboard/qianmu-storyboard-contract.js';
import {assertStoryboardInputBudget,STORYBOARD_INPUT_MAX_BYTES} from '../features/storyboard/qianmu-storyboard-complete-context.js';
import {storyboardFunctionSource} from './helpers/storyboard-form-fixture.mjs';
import {normalizeStoryboardParagraphSelection} from '../features/storyboard/qianmu-storyboard.js';
import {installWorldbookFixture} from './helpers/storyboard-worldbooks-fixture.mjs';
test('manual paragraph selection keeps every selected paragraph and the real last insertion point',()=>{const selection=normalizeStoryboardParagraphSelection({mode:'manual_supplement',indexes:Array.from({length:281},(_,i)=>i)});assert.equal(selection.indexes.length,281);assert.equal(selection.indexes.at(-1),280);});
test('selected narrative and settings retain their tails, including paragraphs beyond 240',()=>{
 const long='叙事'.repeat(6500)+'最后脱下外套。',paragraphs=Array.from({length:280},(_,i)=>'片段'+i);paragraphs[279]=long;
 const context={messages:[{floor:8,role:'character',text:long}],paragraphs,currentCharacter:long,persona:long,world:long+long};
 const payload=JSON.parse(buildStoryboardPlanContractRequest(context).messages[1].content);
 assert.equal(payload.target_paragraphs.length,280);assert.equal(payload.target_paragraphs[279].text,long);assert.equal(payload.recent_messages[0].text,long);
 assert.equal(payload.character_setting,long);assert.equal(payload.user_persona,long);assert.equal(payload.selected_worldbook,long+long);
});
test('oversize context fails explicitly instead of producing a partial outbound request',()=>{
 const text='a'.repeat(STORYBOARD_INPUT_MAX_BYTES+1);assert.throws(()=>assertStoryboardInputBudget(text),{code:'storyboard_input_capacity'});
 assert.throws(()=>buildStoryboardPlanContractRequest({paragraphs:[text]}),/未发送、未截断/);
});
test('internal world/casting copies do not count twice against the actual outbound budget',()=>{
 const world='w'.repeat(600000);const request=buildStoryboardPlanContractRequest({world,worldRows:[{item:{content:world}}]});assert.equal(JSON.parse(request.messages[1].content).selected_worldbook,world);
});
test('missing selected world entries stop compilation without interpreting a failed directory as deselection',async()=>{
 const state={promptCompiler:{worldBookNames:['book'],worldEntryIds:['book::1','book::2']}};
 const context=vm.createContext({storyboardState:()=>state,listWorldBooks:async()=>[],getWorldBookEntries:async()=>[{uid:1,content:'one'}],resolveMacro:async v=>v,storyboardCleanMessageText:v=>v});
 const runtime=installWorldbookFixture(context),guard={assertCurrent(){this.worldbooks?.assertCurrent();}};
 await runtime.prepare(state,guard);
 vm.runInContext(storyboardFunctionSource('storyboardCompilerWorldText'),context);
 try{await assert.rejects(()=>context.storyboardCompilerWorldText(state,guard),{code:'storyboard_context_unavailable'});}finally{guard.worldbooks.close();}
});
test('runtime compiler keeps selected floor range and complete tail without enlarging the selection',async()=>{
 const tail='甲'.repeat(7000)+'拿起杯子',chat=[{mes:'outside'},{mes:tail},{mes:tail,is_user:true},{mes:tail}];
 const state={promptCompiler:{includeRecentFloors:2,includeCharacterCards:true,includeUserPersona:true},profiles:{},paragraphMode:'auto'};
 const host={chatId:'chat',characterId:0,characters:[{avatar:'Alice.png',chat:'chat'}],chatMetadata:{},chat};
 const guard={isCurrent:()=>true,assertCurrent(){this.compilerSources?.assertCurrent();}};
 const context=vm.createContext({ctx:()=>host,storyboardAdmissionEpoch:0,
  featureRuntime:{load:async key=>key==='storyboardContract'?{captureStoryboardCompilerSources,openStoryboardCompilerContinuity}:{resolveImageAccountNamespace:async()=> 'st-user:test'}},
  storyboardTargetFloor:()=>3,storyboardCleanWithTagRules:x=>x,storyboardCleanMessageText:x=>x,
  cleanContextText:x=>x,resolveMacro:async x=>x,getCharacterDescription:()=>tail,getPersonaDescription:()=>tail,storyboardMessageParagraphs:x=>[x],
  storyboardCompilerWorldText:async()=>({text:tail,rows:[]}),storyboardUsesComfyCharacters:()=>false,storyboardCompilerCharacterCasting:async()=>({prepared:{}})});
 vm.runInContext(storyboardFunctionSource('storyboardCompilerContext'),context);const out=await context.storyboardCompilerContext(state,guard);
 assert.deepEqual(Array.from(out.messages,x=>x.floor),[1,2,3]);assert.equal(out.messages[2].text,tail);assert.equal(out.currentCharacter,tail);assert.equal(out.persona,tail);
 guard.continuityStore.close();guard.compilerSources.close();
 const source=await readFile(new URL('../index.js',import.meta.url),'utf8');const parser=source.slice(source.indexOf('function storyboardMessageParagraphs('),source.indexOf('function storyboardParagraphTokenSet('));assert.doesNotMatch(parser,/slice\(0,\s*240\)/);
});

test('actual compiler context publishes through its guarded ST session and reopens only revalidated event records',async()=>{
 const host={chatId:'chat',characterId:0,characters:[{avatar:'Alice.png',chat:'chat'}],chatMetadata:{story_director_liminale:{}},chat:[{mes:'Alice removed her coat.',name:'Alice',send_date:'one'}]};
 let saved='',writes=0;host.saveMetadata=async()=>{saved=JSON.stringify(host.chatMetadata);writes++;};
 const state={promptCompiler:{includeRecentFloors:0,includeCharacterCards:false,includeUserPersona:false},profiles:{},paragraphMode:'auto'};
 const context=vm.createContext({ctx:()=>host,storyboardAdmissionEpoch:0,
  featureRuntime:{load:async key=>key==='storyboardContract'?{captureStoryboardCompilerSources,openStoryboardCompilerContinuity}:{resolveImageAccountNamespace:async()=> 'st-user:test'}},
  storyboardTargetFloor:()=>0,storyboardCleanWithTagRules:x=>x,storyboardCleanMessageText:x=>x,resolveMacro:async x=>x,
  getCharacterDescription:()=>'',getPersonaDescription:()=>'',storyboardMessageParagraphs:x=>[x],
  storyboardCompilerWorldText:async()=>({text:'',rows:[]}),storyboardUsesComfyCharacters:()=>false,storyboardCompilerCharacterCasting:async()=>({prepared:null,assertCurrent:async()=>{}})});
 vm.runInContext(storyboardFunctionSource('storyboardCompilerContext'),context);
 const makeGuard=()=>({isCurrent:()=>true,assertCurrent(){this.compilerSources?.assertCurrent();},dispose(){this.continuityStore?.close();this.compilerSources?.close();}});
 const first=makeGuard();assert.equal((await context.storyboardCompilerContext(state,first)).continuity.records.length,0);assert.equal(writes,0);
 const proposal={floor:0,roster:{branches:[{id:'now',layer:'present'}],subjectIds:['Alice']},events:[{id:'coat',branchId:'now',paragraphId:'P1',subjectId:'Alice',category:'outfit',key:'coat',value:'removed',persistence:'persistent',evidence:host.chat[0].mes}]};
 assert.equal((await first.continuityStore.publish([proposal])).status,'host_returned');first.dispose();host.chatMetadata=JSON.parse(saved);
 const second=makeGuard(),output=await context.storyboardCompilerContext(state,second);assert.equal(output.continuity.records[0].events[0].value,'removed');assert.equal(writes,1);
 assert.doesNotMatch(JSON.stringify(buildStoryboardPlanContractRequest(output).messages),/st-user:test|continuity-store|paragraphDigest/,'host identity and cache storage headers are never dumped into legacy model messages');second.dispose();
});

test('actual compiler reference preparation follows the current workbench and prepared style, never dormant NAI settings or removed routing flags',async()=>{
 const host={chatId:'chat',characterId:0,characters:[{avatar:'Alice.png',chat:'chat'}],chatMetadata:{story_director_liminale:{}},chat:[{mes:'Alice holds a cup.',name:'Alice',send_date:'one'}]};
 let includeReferences;
 const context=vm.createContext({ctx:()=>host,storyboardAdmissionEpoch:0,
  featureRuntime:{load:async key=>key==='storyboardContract'?{captureStoryboardCompilerSources,openStoryboardCompilerContinuity}:{resolveImageAccountNamespace:async()=> 'st-user:test'}},
  storyboardTargetFloor:()=>0,storyboardCleanWithTagRules:x=>x,storyboardCleanMessageText:x=>x,resolveMacro:async x=>x,
  getCharacterDescription:()=>'',getPersonaDescription:()=>'',storyboardMessageParagraphs:x=>[x],
  storyboardCompilerWorldText:async()=>({text:'',rows:[]}),storyboardUsesComfyCharacters:()=>false,
  storyboardCompilerCharacterCasting:async(_text,_guard,useReferences)=>{includeReferences=useReferences;return {prepared:null,assertCurrent:async()=>{}};}});
 vm.runInContext(storyboardFunctionSource('storyboardCompilerContext'),context);
 for(const [source,workbenchEnabled,styleEnabled,expected] of [['openai',true,false,false],['openai',false,true,true],['novel',true,false,true],['novel',false,false,false]]){
  const state={source,promptCompiler:{includeRecentFloors:0,includeCharacterCards:false,includeUserPersona:false},profiles:{novel:{characterReferenceEnabled:workbenchEnabled}},paragraphMode:'auto',routing:{enabled:true,rules:[{enabled:true,target:{providerId:'novel'}}]}};
  const guard={ensemble:{useReference:styleEnabled},isCurrent:()=>true,assertCurrent(){this.compilerSources?.assertCurrent();}};
  try{await context.storyboardCompilerContext(state,guard);assert.equal(includeReferences,expected,JSON.stringify({source,workbenchEnabled,styleEnabled}));}
  finally{guard.continuityStore?.close();guard.compilerSources?.close();}
 }
});
