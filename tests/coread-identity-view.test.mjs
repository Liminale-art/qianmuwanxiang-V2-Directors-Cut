import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import * as identityView from '../features/reader/qianmu-reader-identity-view.js';
import {renderCharacterArchive} from '../qianmu-character-archive-view.js';
import {storyboardFunctionSource as section} from './helpers/storyboard-form-fixture.mjs';

function fixture(){
  const state={},characters=[],personas=[],notices=[],applied=[],popups=[];
  const escape=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
  const host={POPUP_TYPE:{CONFIRM:7}},wrap={innerHTML:'',querySelector:()=>({value:'picked'})};let resolve;
  host.Popup=class{constructor(...args){popups.push(args);}show(){return new Promise(done=>resolve=done);}};
  const c=vm.createContext({...identityView,coreadShowPopup:popup=>popup.show(),coread:()=>state,coreadCompanionChoices:()=>characters,coreadPersonaChoices:()=>personas,htmlEscape:escape,
    ctx:()=>host,readerView:null,settings:{enabled:true},coreadOpenRequestId:0,RUNTIME_LOCK_KEY:'runtimeFixture',runtimeFixture:{},document:{createElement:()=>wrap},toast:(...args)=>notices.push(args),
    coreadApplyIdentityChoice:async(...args)=>applied.push(args)});
  vm.runInContext(['renderCoreadIdentity','renderCoreadIdentityChoices','coreadChooseIdentity'].map(section).join('\n'),c);
  return {c,state,characters,personas,host,wrap,notices,applied,popups,answer:value=>resolve(value)};
}

test('identity avatars retain selectable reader and read-only archive forms without mutating inputs',()=>{
  const {c}=fixture();
  for(const kind of ['', 'char','user']){
    const html=c.renderCoreadIdentity('role<&','name"<&','image"<&','fa-user',kind);
    assert.match(html,/role&lt;&amp;/);assert.match(html,/title="name&quot;&lt;&amp;"/);assert.match(html,/src="image&quot;&lt;&amp;"/);
    if(kind)assert.match(html,new RegExp(`<button type="button"[^>]*data-coread-identity="${kind}"`));
    else {assert.doesNotMatch(html,/<button|data-coread-identity/);assert.match(html,/<span class="sd-reader-identity-avatar"/);}
  }
  assert.doesNotMatch(c.renderCoreadIdentity('role','name','','fa-user'),/<img/);
});

test('the real character archive uses read-only identity avatars while preserving its own binding controls',()=>{
  const {c}=fixture(),view={rows:[],bindings:[],subjects:[
    {category:'char',subjectKey:'char:A',name:'<A>',avatar:'/characters/A.png'},
    {category:'user',subjectKey:'user:U.png',name:'<U>',avatar:'/User%20Avatars/U.png'}
  ],chatKey:'chat',search:'',collapsed:{},shown:{}},before=JSON.stringify(view);
  const html=renderCharacterArchive(view,{identity:c.renderCoreadIdentity});
  assert.equal((html.match(/<span class="sd-reader-identity-avatar"/g)||[]).length,2);
  assert.doesNotMatch(html,/data-coread-identity|<button[^>]*sd-reader-identity-avatar/);
  assert.equal((html.match(/data-archive-action="binding"/g)||[]).length,2);
  assert.match(html,/&lt;A>/);assert.match(html,/&lt;U>/);assert.equal(JSON.stringify(view),before);
});

test('identity choices preserve saved keys, follow mode, fallback names and bounded list height',()=>{
  const e=fixture();
  for(const n of [0,1,2,7,12]){
    e.characters.splice(0,99,...Array.from({length:n},(_,i)=>({data:{avatar:`key${i}`,name:`name${i}`}})));
    assert.match(e.c.renderCoreadIdentityChoices('char'),new RegExp(`size="${Math.min(8,Math.max(3,n+1))}"`));
  }
  e.characters.splice(0,99,{data:{avatar:'key"<&'}},{avatar:'second',name:'<name>'});e.state.companionOverrideAvatar='key"<&';
  e.personas.push({key:'user<&',name:'User<&'});e.state.personaOverrideAvatar='user<&';const before=JSON.stringify(e.state);
  const char=e.c.renderCoreadIdentityChoices('char'),user=e.c.renderCoreadIdentityChoices('user');
  assert.match(char,/>选择书友</);assert.match(char,/value="key&quot;&lt;&amp;" selected>未命名角色/);
  assert.match(user,/>选择人设</);assert.match(user,/value="user&lt;&amp;" selected>User&lt;&amp;/);
  assert.equal(JSON.stringify(e.state),before);e.state.companionOverrideAvatar='';
  assert.match(e.c.renderCoreadIdentityChoices('char'),/value="" selected>跟随当前聊天/);
});

test('identity popup accepts host confirmation variants and applies only to the original reader',async()=>{
  for(const answer of [true,1,'1',false,0,''])for(const replaced of [false,true]){
    const e=fixture(),run=e.c.coreadChooseIdentity('user');
    assert.equal(e.popups[0][0],e.wrap);assert.equal(e.popups[0][1],7);assert.equal(e.popups[0][3].okButton,'选择');
    if(replaced)e.c.readerView={bookId:'new'};e.answer(answer);await run;
    assert.deepEqual(e.applied,!replaced&&[true,1,'1'].includes(answer)?[['user','picked']]:[]);assert.deepEqual(e.notices,[]);
  }
});

test('unavailable or failed popup stays non-mutating and reports a concise warning',async()=>{
  for(const failure of ['missing','throw']){
    const e=fixture();if(failure==='missing')delete e.host.Popup;else e.host.Popup=class{constructor(){throw Error('host failure');}};
    await e.c.coreadChooseIdentity('char');assert.deepEqual(e.applied,[]);assert.equal(e.notices.length,1);assert.equal(e.notices[0][1],'warning');
  }
});

test('stale identity consent cannot mutate a reopened page, disabled plugin, replaced settings or runtime',async()=>{
  for(const change of ['navigation','disabled','settings','stop','restart']){
    const e=fixture(),run=e.c.coreadChooseIdentity('char');
    if(change==='navigation')e.c.coreadOpenRequestId++;
    if(change==='disabled')e.c.settings.enabled=false;
    if(change==='settings')e.c.settings={enabled:true};
    if(change==='stop')delete e.c.runtimeFixture;
    if(change==='restart')e.c.runtimeFixture={};
    e.answer(true);await run;assert.deepEqual(e.applied,[],change);
  }
});
