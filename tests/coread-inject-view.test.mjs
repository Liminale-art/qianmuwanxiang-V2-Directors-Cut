import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createCoreadInjectFixture} from './helpers/coread-center-fixture.mjs';
import {storyboardFunctionSource as section} from './helpers/storyboard-form-fixture.mjs';

const lastCard=html=>html.slice(html.indexOf('sd-reader-inj-last'),html.indexOf('</section>'));
const preview=html=>html.slice(html.indexOf('data-keep-open="inj-preview"'),html.indexOf('</details>'));

test('the preview keeps safety filtering before recent exclusion and never rewrites history',()=>{
  const {c,m,inputs,trace}=createCoreadInjectFixture();
  const safe=[{id:'recent'},{id:'match'}];inputs.safe=safe;inputs.recent=[{slice:safe[0]}];
  c.readerDialog.messages=[{text:'old'},{text:'one'},{text:'two'}];
  const before=JSON.stringify(c.readerDialog);c.renderMemInjectTab(m);
  assert.deepEqual(trace.map(x=>x[0]),['safe','pool','recent','recall','dict','bound']);
  assert.equal(trace[0][1],c.readerDialog.slices);assert.equal(trace[0][2],c.readerDialog.readBoundary);assert.equal(trace[0][3],m);
  assert.equal(trace[1][2],m,'the same recall pool as generation');
  assert.equal(trace[2][1],1);assert.equal(trace[2][2],safe,'recent memories come from the visible fine slices');
  assert.equal(trace[3][1],'one\ntwo');assert.equal(trace[3][2],2);assert.deepEqual(Array.from(trace[3][3]),['recent']);assert.equal(trace[3][4],safe);
  assert.equal(JSON.stringify(c.readerDialog),before);
  trace.length=0;c.readerDialog.readBoundary=null;c.renderMemInjectTab(m);
  assert.equal(trace[0][0],'boundary');assert.equal(trace[1][2],inputs.fallback);
});

test('without any dialogue nothing is searched, so placeholder words can never match a memory',()=>{
  const {c,m,trace}=createCoreadInjectFixture();
  const html=c.renderMemInjectTab(m);
  assert.ok(!trace.some(x=>x[0]==='recall'));assert.match(preview(html),/没有会想起的记忆/);
});

test('the last round replays recorded IDs only, omits deleted or progress-blocked rows, and shows the latest safe text',()=>{
  const {c,m,inputs}=createCoreadInjectFixture();
  const keep={id:'keep"',summary:'edited <safe>',src:'book',keywords:['hit']},candidate={id:'candidate',summary:'candidate-only',keywords:['other']};
  inputs.safe=[keep,candidate];inputs.recall=[{slice:candidate,hits:['other'],score:2}];c.readerDialog.messages=[{text:'x'}];
  c.readerDialog.lastInjected={channel:'mainline',items:[{id:'keep"',hits:['hit']},{id:'deleted'},{id:'blocked'}]};
  const before=JSON.stringify(c.readerDialog.lastInjected),html=c.renderMemInjectTab(m),card=lastCard(html);
  assert.match(card,/edited &lt;safe>/);assert.match(card,/书中内容/);assert.match(card,/data-id="keep&quot;"/);assert.match(card,/提到了<\/span><span class="sd-reader-slice-key on">hit/);
  assert.equal((card.match(/sd-reader-injslice inj/g)||[]).length,1);assert.doesNotMatch(card,/candidate|deleted|blocked/);
  assert.doesNotMatch(card,/全部记忆|undefined|NaN/,'records made before the counts existed stay readable');
  assert.match(preview(html),/candidate-only/);assert.equal(JSON.stringify(c.readerDialog.lastInjected),before);
});

test('counts, scores and fallback reasons of the last round are shown as recorded and escaped',()=>{
  const {c,m,inputs}=createCoreadInjectFixture();
  const a={id:'a',summary:'aaaa',keywords:['k']},b={id:'b',summary:'bb',keywords:['never-mentioned']};inputs.safe=[a,b];
  c.readerDialog.lastInjected={at:Date.UTC(2026,11,23),flow:{total:30,usable:21,matched:8,linked:120,vector:true,rerankNote:'HTTP 500 <x>'},
    items:[{id:'a',recent:true,hits:['k']},{id:'b',hits:[],near:.8123,rerank:.5}]};
  const card=lastCard(c.renderMemInjectTab(m));
  for(const [n,label]of [[30,'全部记忆'],[21,'读到这里可用'],[8,'和话题有关'],[2,'带给书友']])assert.ok(card.includes(`<b>${n}</b><small>${label}</small>`),label);
  assert.match(card,/约 6 字 · 另带忆幕故事记忆约 120 字 · 向量已参与/);assert.match(card,/重排没有参与：HTTP 500 &lt;x>/);
  assert.match(card,/最近的记忆，每次都带/);assert.match(card,/内容相近<\/span>/);assert.match(card,/相似 0\.81/);assert.match(card,/重排 0\.50/);
  assert.doesNotMatch(card,/never-mentioned|slice-key on/,'only words really mentioned are lit');
});

test('empty history is distinguished from a round that carried nothing',()=>{
  const {c,m}=createCoreadInjectFixture();
  assert.match(lastCard(c.renderMemInjectTab(m)),/尚无注入记录/);
  c.readerDialog.lastInjected={channel:'companion',items:[]};
  assert.match(lastCard(c.renderMemInjectTab(m)),/这一轮没有带记忆/);
});

test('the preview ticks exactly what would be carried and folds the long tail',()=>{
  const {c,m,inputs}=createCoreadInjectFixture();
  const slices=Array.from({length:15},(_,i)=>({id:'s'+i,summary:'text'+i}));inputs.safe=slices;inputs.recent=[{slice:slices[0]}];
  inputs.recall=slices.slice(1).map((slice,i)=>({slice,hits:i?['共同']:['共同','<b>'],score:14-i}));m.recallCount=2;c.readerDialog.messages=[{text:'x'}];
  const card=preview(c.renderMemInjectTab(m));
  assert.match(card,/会带 3 条/);assert.equal((card.match(/sd-reader-injrow is-on/g)||[]).length,3);assert.equal((card.match(/class="sd-reader-injrow/g)||[]).filter(x=>x).length>=13,true);
  assert.match(card,/还有 2 条不太相关/);assert.equal((card.match(/>共同<\/span>/g)||[]).length,1);assert.match(card,/&lt;b>/);assert.match(card,/width:100%/);
});

test('dictionary selection fallback and default protection remain owned by the caller',()=>{
  const {c,m,inputs}=createCoreadInjectFixture();
  m.dictBooks.push({id:'custom"',name:'Custom<&',pairs:{'canon<&':['alias<&']}});inputs.bound=['custom"'];inputs.dict={a:[],b:[]};
  c.coreadCurrentDictId='missing';let html=c.renderMemInjectTab(m);
  assert.equal(c.coreadCurrentDictId,'default');assert.doesNotMatch(html,/sd-reader-dictbook-delbtn/);
  c.coreadCurrentDictId='custom"';const before=JSON.stringify(m);html=c.renderMemInjectTab(m);
  assert.match(html,/value="custom&quot;" selected/);assert.match(html,/Custom&lt;&amp; ✓/);
  assert.match(html,/data-canon="canon&lt;&amp;"/);assert.match(html,/解除绑定/);assert.match(html,/sd-reader-dictbook-delbtn/);
  assert.match(html,/检索词典 <span class="sd-reader-inj-tag">2<\/span>/);assert.equal(JSON.stringify(m),before);
});

function retrieval({vector,rerank}){
  const calls=[],slices=['a','b','c'].map(id=>({id,summary:id,keywords:['all-'+id]}));
  const c=vm.createContext({coreadRecallSlices:(q,n)=>{calls.push(['words',n]);return [{slice:slices[0],hits:['said'],score:3}];},
    coreadWithRetry:(stage,run)=>run(),coreadVectorRecall:vector,coreadRerank:async(q,cands,m)=>{calls.push(['rerank',cands.length]);return rerank(cands);},
    coreadSetPipelineStatus(){},coreadPipelineFailed:(stage)=>calls.push(['failed',stage])});
  vm.runInContext('const COREAD_RECALL_CANDIDATES=20;\n'+['coreadRRF','coreadRetrieveHits'].map(section).join('\n'),c);
  return {c,calls,slices};
}
test('a memory found by meaning is reranked and never claims keywords nobody mentioned',async()=>{
  const e=retrieval({vector:async()=>e.slices.map((slice,i)=>({slice,vscore:.9-i/10})),rerank:async cands=>cands.slice().reverse().map((h,i)=>({...h,rerank:.9-i/10}))});
  const trace={},hits=await e.c.coreadRetrieveHits('q',3,null,{vectorEnabled:true,rerankEnabled:true},e.slices,trace);
  assert.equal(hits.length,3);assert.deepEqual(e.calls,[['words',20],['rerank',3]]);
  assert.deepEqual(Array.from(hits,h=>[h.slice.id,Array.from(h.hits).join()]),[['c',''],['b',''],['a','said']]);
  assert.deepEqual(JSON.parse(JSON.stringify(trace)),{matched:3,vector:true,rerank:true});
});
test('a failed vector or rerank keeps the reply going and records why',async()=>{
  let e=retrieval({vector:async()=>{throw Error('HTTP 401');}}),trace={};
  let hits=await e.c.coreadRetrieveHits('q',2,null,{vectorEnabled:true},e.slices,trace);
  assert.equal(hits[0].slice.id,'a');assert.equal(trace.vectorNote,'HTTP 401');assert.equal(trace.vector,undefined);
  e=retrieval({vector:async()=>[{slice:e.slices[1],vscore:.5}],rerank:async()=>{throw Error('timeout');}});trace={};
  hits=await e.c.coreadRetrieveHits('q',2,null,{vectorEnabled:true,rerankEnabled:true},e.slices,trace);
  assert.equal(hits.length,2);assert.equal(trace.rerankNote,'timeout');assert.equal(trace.vector,true);
});

function visionConn(profile,memory,main={}){
  const settings={apiProfiles:[{id:'p',apiUrl:'https://p.invalid',apiKey:'pk',model:'pm'}],...main};
  const c=vm.createContext({settings,COREAD_VISION_CUSTOM:'custom',normalizeUrl:x=>x,coreadComicConfig:()=>({visionApiProfileId:profile}),coreadMemory:()=>memory,assistantApiConn:()=>({model:'assistant'}),dialogApiConn:()=>null});
  vm.runInContext(section('qianmuMainApiConn')+'\n'+section('coreadVisionApiConn'),c);return c.coreadVisionApiConn();
}
test('the custom vision connection is used as filled in and never silently replaced',()=>{
  const full={visionApiUrl:'https://v.invalid',visionApiKey:'vk',visionModel:'vm'};
  assert.deepEqual({...visionConn('custom',full)},{apiUrl:'https://v.invalid',apiKey:'vk',model:'vm'});
  assert.equal(visionConn('custom',{...full,visionModel:''}),null);
  assert.equal(visionConn('p',full).model,'pm');
  const main={providerMode:'external',apiUrl:'https://m.invalid',apiKey:'mk',model:'main'};
  assert.equal(visionConn('',full,main).model,'main','following means the current Qianmu API, not the assistant');
  assert.equal(visionConn('',full,{...main,providerMode:'sillytavern'}),null);
});

test('following the current Qianmu API means the same connection for dialogue, assistant and vision',async()=>{
  const calls=[],settings={providerMode:'external',apiUrl:'https://m.invalid',apiKey:'mk',model:'main',apiProfiles:[]},m={dialogProvider:'external',dialogApiProfileId:''};
  const c=vm.createContext({settings,normalizeUrl:x=>x,AbortController,coreadMemory:()=>m,coreadAssistantConfig:()=>({apiProfileId:''}),
    generateViaSTProxy:async(url,key,model)=>{calls.push(model);return 'direct';},callSillyTavernModel:async()=>{calls.push('st');return 'st';},callExternalApi:async()=>{throw Error('unexpected');}});
  vm.runInContext(['qianmuMainApiConn','dialogApiConn','assistantApiConn','callCoreadAssistantModel'].map(section).join('\n'),c);
  assert.equal(c.dialogApiConn().model,'main');assert.equal(c.assistantApiConn().model,'main');
  await c.callCoreadAssistantModel('s','u');
  settings.providerMode='sillytavern';await c.callCoreadAssistantModel('s','u');
  m.dialogProvider='sillytavern';settings.providerMode='external';assert.equal(c.dialogApiConn(),null);
  assert.deepEqual(calls,['main','st']);
});
