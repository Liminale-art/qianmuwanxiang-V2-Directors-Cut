import {createRecallBudget, recallWaitSeconds, renderCoreadStoryTraceView, storyTrace} from '../features/reader/qianmu-reader-recall-budget.js';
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
  assert.equal(trace[2][1],1);assert.deepEqual([...trace[2][2]],safe,'recent memories come from the visible fine slices');
  assert.equal(trace[3][1],'one\ntwo');assert.equal(trace[3][2],2);assert.deepEqual(Array.from(trace[3][3]),['recent']);assert.deepEqual([...trace[3][4]],safe);
  assert.equal(JSON.stringify(c.readerDialog),before);
  trace.length=0;c.readerDialog.readBoundary=null;c.renderMemInjectTab(m);
  assert.equal(trace[0][0],'boundary');assert.equal(trace[1][2],inputs.fallback);
});

test('the preview leaves out memories whose words are still in the conversation, as the reply does',()=>{
  const {c,m,inputs,trace}=createCoreadInjectFixture();
  const talk=(id,from,to)=>({id,summary:id,provenance:{source:'dialog',sources:['dialog'],dialogFrom:from,dialogTo:to,dialogMessageIds:[]}});
  inputs.safe=[talk('old',0,1),talk('new',2,3)];inputs.window=2;c.readerDialog.messages=['a','b','c','d'].map((text,i)=>({id:'m'+i,role:'friend',text}));
  c.renderMemInjectTab(m);const seen=k=>[...trace.find(x=>x[0]===k).at(-1)].map(x=>x.id);
  assert.deepEqual(seen('recent'),['old']);assert.deepEqual(seen('recall'),['old']);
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
  c.readerDialog.lastInjected={at:Date.UTC(2026,11,23),flow:{total:30,usable:21,matched:8,ms:1234,vector:true,story:{items:[{id:'s',label:'第1—3层',text:'<车站>',why:'提到了',hits:['车站'],near:.5}],chars:120,reason:'',stale:true,rerankNote:'剩余时间不够'},rerankNote:'HTTP 500 <x>'},
    items:[{id:'a',recent:true,hits:['k']},{id:'b',hits:[],near:.8123,rerank:.5}]};
  const page=c.renderMemInjectTab(m),card=lastCard(page);
  for(const [n,label]of [[30,'全部记忆'],[21,'读到这里可用'],[8,'和话题有关'],[2,'带给书友']])assert.ok(card.includes(`<b>${n}</b><small>${label}</small>`),label);
  assert.match(card,/约 6 字 · 向量已参与 · 准备用了 1\.2 秒/);assert.match(card,/重排没有参与：HTTP 500 &lt;x>/);
  assert.match(card,/最近的记忆，每次都带/);assert.match(card,/内容相近<\/span>/);assert.match(card,/相似 0\.81/);assert.match(card,/重排 0\.50/);
  const own=card,story=page.slice(page.indexOf('sd-reader-inj-story'),page.indexOf('</section>',page.indexOf('sd-reader-inj-story')));
  assert.doesNotMatch(own,/never-mentioned|slice-key on/,'only words really mentioned are lit');
  assert.match(story,/上一轮的故事记忆/);assert.match(story,/1 条 · 约 120 字 · 用的是上次核对过的记忆/);assert.match(story,/重排没有参与：剩余时间不够/);
  assert.match(story,/第1—3层/);assert.match(story,/&lt;车站>/);assert.match(story,/slice-key on">车站/);assert.match(story,/相似 0\.50/);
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
  const c=vm.createContext({AbortController,reader:{RERANK_MIN_MS:800},coreadRecallSlices:(q,n)=>{calls.push(['words',n]);return [{slice:slices[0],hits:['said'],score:3}];},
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

test('a round without story memory says why, and an account without Yimu shows no such section',()=>{
  const esc=text=>String(text).replaceAll('<','&lt;'),view=reason=>renderCoreadStoryTraceView(storyTrace({active:false,text:'',reason}),esc);
  for(const [reason,said]of Object.entries({unlinked:'没有关联到当前的故事聊天',story:'没有打开关联的故事聊天',off:'没有开启忆幕',timeout:'读取超时',changed:'换了聊天或改了记忆'}))assert.match(view(reason),new RegExp(said));
  assert.equal(view('absent'),'');assert.equal(renderCoreadStoryTraceView(undefined,esc),'','an older record has no story part');
  assert.match(renderCoreadStoryTraceView(storyTrace({active:true,text:''}),esc),/没有和话题有关的/);
});

test('one deadline covers vector and rerank: late vectors fall back to keywords, a late rerank is cancelled, too little time skips it',async()=>{
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  let clock=0;const at=(left)=>({left:()=>left,within:async(work,late)=>{let t;try{return await Promise.race([work,new Promise((_,no)=>{t=setTimeout(()=>{no(Object.assign(Error('没在限时内返回'),{code:'RECALL_TIMEOUT'}));late?.();},20);})]);}finally{clearTimeout(t);}}});
  let e=retrieval({vector:async()=>{await wait(80);return [];}}),trace={},hits=await e.c.coreadRetrieveHits('q',2,null,{vectorEnabled:true,rerankEnabled:true},e.slices,trace,at(4000));
  assert.equal(hits[0].slice.id,'a');assert.equal(trace.vectorNote,'没在限时内返回');assert.ok(!e.calls.some(call=>call[0]==='failed'),'running out of time is not reported as a broken service');
  e=retrieval({vector:async()=>[{slice:e.slices[1],vscore:.5}],rerank:async()=>{clock++;return [];}});trace={};
  hits=await e.c.coreadRetrieveHits('q',2,null,{vectorEnabled:true,rerankEnabled:true},e.slices,trace,at(500));
  assert.equal(hits.length,2);assert.equal(clock,0);assert.equal(trace.rerankNote,'剩余时间不够');
  let signal;e=retrieval({vector:async()=>[{slice:e.slices[1],vscore:.5}],rerank:async()=>{await wait(80);return [];}});
  const plain=e.c.coreadRerank;e.c.coreadRerank=(q,cands,m,given)=>{signal=given;return plain(q,cands,m);};trace={};
  hits=await e.c.coreadRetrieveHits('q',2,null,{vectorEnabled:true,rerankEnabled:true},e.slices,trace,at(4000));
  assert.equal(hits.length,2);assert.equal(signal.aborted,true);assert.equal(trace.rerankNote,'没在限时内返回');
});

test('the wait is kept between one and twenty seconds, and an empty box means the default',()=>{
  assert.deepEqual(['',null,'x',0,2.04,99].map(recallWaitSeconds),[4,4,4,1,2,20]);
  let now=1000;const budget=createRecallBudget(4,()=>now);assert.equal(budget.deadline,5000);now=4600;assert.equal(budget.left(),400);assert.equal(budget.spent(),3600);now=9000;assert.equal(budget.left(),0);
});
