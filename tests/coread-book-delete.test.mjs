import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {storyboardFunctionSource as section} from './helpers/storyboard-form-fixture.mjs';
import {readerBookTraces,readerDeletePrompt} from '../features/reader/qianmu-reader-delete.js';

function fixture() {
  const data={books:[{id:'a',title:'Alpha',progress:45},{id:'b',title:'Beta'}],collections:[{id:'folder',name:'Folder',bookIds:['a','b'],createdAt:1,updatedAt:1}]};
  const page={isConnected:true,hidden:false},modal={classList:{contains:()=>true},querySelector:()=>page},calls=[],notices=[],account=[],drafts=[];
  // The account side of a deletion: what the reader asked the two mirrors to do, and what the chat mirror answers.
  const answer={registered:true,pending:[]};
  let saveAnswer;
  const c=vm.createContext({settings:{enabled:true,coread:data},MODAL_ID:'modal',RUNTIME_LOCK_KEY:'runtime',runtime:{},coreadOpenRequestId:0,
    document:{getElementById:()=>modal},readerDialog:{bookId:'a',bucket:'chat::a',loaded:true,slices:['unsaved']},readerView:null,coreadEchoTtl:new Map(),
    coreadMemoryWrites:0,coreadIdentitySwitchBusy:false,coreadDistilling:false,coreadAutoTextInFlight:false,dialogBusy:false,readerAssistantBusy:false,coreadComicVisionBusy:false,
    coreadSaveDialog:()=>new Promise(resolve=>{calls.push('save-dialog');saveAnswer=resolve;}),unmountReaderPortal:()=>calls.push('unmount'),saveSettings:()=>calls.push('save-settings'),
    
    reader:{COREAD_SLICE_SCHEMA_VERSION:3},readerContentCache:null,readerAssistant:null,readerAssistantSessions:new Map(),dialogGenToken:0,dialogAbort:null,
    focusClockActiveLock:()=>null,coreadArchiveDialogSlices:s=>s,readerLog:null,coreadDropExcerptDrafts:options=>drafts.push(options),
    readerChatSync:{remove:async keys=>{account.push(['chat-remove',[...keys]]);return {registered:answer.registered,synced:answer.registered?keys.filter(key=>!answer.pending.includes(key)):[],pending:answer.registered?answer.pending.filter(key=>keys.includes(key)):[...keys]};},
      request:(...args)=>account.push(['chat-request',...args])},
    readerCoverSync:{remove:async ids=>{account.push(['cover-remove',[...ids]]);return {registered:true,synced:[...ids],pending:[]};}},
    readerNotesSync:{remove:async ids=>{account.push(['notes-remove',[...ids]]);return {registered:true,synced:[...ids],pending:[]};}},
    readerBookTraces,readerDeletePrompt,
    blobStore:{listReaderChatKeys:async()=>['chat::a','chat::b'],getReaderChat:async()=>({messages:[{}],slices:[{}]}),getReaderNotes:async()=>null,getReaderAi:async()=>null,deleteReaderBookData:async(id,options)=>{calls.push('delete-body');return {status:'committed',chatKeys:options.deleteMemory?[`chat::${id}`,`other::${id}`,`comic::${id}`]:[]};}},toast:(...args)=>notices.push(args),console:{warn:()=>{}},MODULE_NAME:'fixture'});
  c.coread=()=>c.settings.coread;
  const names=['coreadBookMeta','coreadCollections','coreadCaptureCollectionMutation','coreadReportAccountRemoval','coreadDeleteBook','coreadCanDeleteBooks','coreadRequestDeleteBooks'];
  vm.runInContext(names.map(section).join('\n'),c);
  return {c,data,page,calls,notices,account,answer,drafts,answerSave:value=>saveAnswer(value)};
}

test('failed dialogue preservation stops before removing any book, cache or in-memory slices',async()=>{
  const f=fixture(),before=JSON.stringify(f.data),dialog=f.c.readerDialog,pending=f.c.coreadDeleteBook('a');
  f.answerSave(false);const result=await pending;assert.equal(JSON.stringify(f.data),before);assert.equal(f.c.readerDialog,dialog);
  assert.deepEqual(f.calls,['save-dialog']);assert.equal(result,false);assert.match(f.notices.at(-1)[0],/未.*保存|保存.*失败/);
});

const tick=async()=>{for(let i=0;i<40;i++)await Promise.resolve();};
function requestFixture(){
  const f=fixture();let answer;const prompts=[];
  f.c.coreadConfirmDelete=(title,detail,keep)=>{prompts.push([title,detail,keep]);return new Promise(r=>answer=r);};
  // confirm(true) 删全部；confirm(true,true) 勾了保留；confirm(false) 取消
  return Object.assign(f,{prompts,confirm:(ok,keep=false)=>answer(ok?{deleteMemory:!keep}:null)});
}

test('the one confirmation retains the original owner and complete selected-book set',async()=>{
  for(const stage of ['preview','confirm'])for(const change of ['owner','page','runtime','title','replacement','removed','moved','busy']){
    const f=requestFixture();let release;
    if(stage==='preview')f.c.blobStore.listReaderChatKeys=()=>new Promise(r=>release=()=>r(['chat::a']));
    const pending=f.c.coreadRequestDeleteBooks(['a','b']);await tick();
    if(change==='owner')f.c.settings={enabled:true,coread:structuredClone(f.data)};
    if(change==='page')f.page.isConnected=false;if(change==='runtime')f.c.runtime={};
    if(change==='title')f.data.books[1].title='Changed';if(change==='replacement')f.data.books[1]={...f.data.books[1]};
    if(change==='removed')f.data.books.pop();if(change==='moved')f.data.collections[0].bookIds=['a'];if(change==='busy')f.c.coreadMemoryWrites=1;
    const before=JSON.stringify([f.data,f.c.settings]);if(stage==='preview')release();else f.confirm(true);
    assert.equal(await pending,false,stage+change);assert.equal(JSON.stringify([f.data,f.c.settings]),before,stage+change);
    assert.deepEqual(f.calls,[],stage+change);assert.equal(f.prompts.length,stage==='preview'?0:1,stage+change);
  }
});

test('one prompt lists what goes; ticking keep keeps the memory, not ticking deletes it',async()=>{
  for(const keep of [false,true]){
    const f=requestFixture();let choice;f.c.blobStore.deleteReaderBookData=async(id,options)=>{choice=options.deleteMemory;return {status:'committed',chatKeys:[]};};
    f.c.readerDialog={bookId:'',loaded:false};const pending=f.c.coreadRequestDeleteBooks(['a']);await tick();
    assert.deepEqual(f.prompts,[['删除《Alpha》？','1 句对话 · 1 条记忆','保留记忆']]);f.confirm(true,keep);
    assert.equal(await pending,true);assert.equal(choice,!keep);assert.equal(f.data.retainedMemoryBooks.length,keep?1:0);
  }
});

test('a book with nothing to its name is deleted without asking; unreadable data still asks',async()=>{
  const f=requestFixture();f.c.readerDialog={bookId:'',loaded:false};f.c.blobStore.listReaderChatKeys=async()=>['chat::b'];
  assert.equal(await f.c.coreadRequestDeleteBooks(['a']),true);assert.equal(f.prompts.length,0);assert.deepEqual(Array.from(f.data.books,b=>b.id),['b']);
  const g=requestFixture();g.c.readerDialog={bookId:'',loaded:false};g.c.blobStore.listReaderChatKeys=async()=>{throw Error('synthetic');};
  const pending=g.c.coreadRequestDeleteBooks(['a']);await tick();assert.deepEqual(g.prompts,[['删除《Alpha》？','对话 · 记忆 · 笔记','保留记忆']]);
  g.confirm(false);assert.equal(await pending,false);assert.equal(g.data.books.length,2);
});

test('the preview counts unsaved dialogue, notes, comic pages and outlines',async()=>{
  const store={listReaderChatKeys:async()=>['x::a','y::a','comic::a','x::ab'],getReaderChat:async key=>({'x::a':{messages:[1]},'y::a':{messages:[1,2],assistantMessages:[1],stages:[1]},'comic::a':{pages:{1:'',2:''}}})[key]??assert.fail(key),
    getReaderNotes:async()=>({notes:[1,2]}),getReaderAi:async()=>({outlines:{0:{}},people:{list:[]}})};
  const traces=await readerBookTraces([{id:'a',noteCount:1}],{store,dialog:{loaded:true,bookId:'a',bucket:'x::a',messages:[1,2,3],slices:[1]}});
  assert.deepEqual(traces,{talks:6,memories:2,notes:2,pages:2,outlines:true,unknown:false});
  assert.deepEqual(readerDeletePrompt(traces),{ask:true,text:'6 句对话 · 2 条记忆 · 2 条笔记 · 2 页识图 · 大纲与人物',keep:'保留记忆与识图'});
  assert.deepEqual(readerDeletePrompt({talks:0,memories:0,notes:0,pages:0,outlines:false,unknown:false}),{ask:false,text:'',keep:''});
});

test('batch consent is consumed per book rather than invalidated by its own first deletion',async()=>{
  const f=requestFixture(),pending=f.c.coreadRequestDeleteBooks(['a','b','a']);await tick();f.confirm(true,true);await tick();f.answerSave(true);
  assert.equal(await pending,true);assert.equal(f.data.books.length,0);assert.equal(f.calls.filter(c=>c==='delete-body').length,2);
  assert.match(f.prompts[0][0],/Alpha.*等 2 本书/);assert.doesNotMatch(f.prompts[0][0],/Beta/);
  assert.match(f.notices.at(-1)[0],/移除 2 本/);assert.doesNotMatch(f.notices.at(-1)[0],/记忆.*已.*删除/);
});

test('a batch stops before a changed next book and reports only the already removed count',async()=>{
  for(const change of ['book','owner']){
    const f=requestFixture();let release;f.c.blobStore.deleteReaderBookData=()=>{f.calls.push('delete-body');return new Promise(r=>release=r);};
    const pending=f.c.coreadRequestDeleteBooks(['a','b']);await tick();f.confirm(true,true);await tick();f.answerSave(true);await tick();
    assert.equal(f.data.books.length,2);if(change==='book')f.data.books[1].title='New consent required';else f.c.settings={enabled:true,coread:structuredClone(f.data)};
    release({status:'committed'});const result=await pending;assert.equal(result,change==='book');assert.equal(f.data.books.length,change==='book'?1:2);assert.equal(f.c.settings.coread.books.length,change==='book'?1:2);
    assert.equal(f.calls.filter(c=>c==='delete-body').length,1);assert.match(f.notices.at(-1)[0],change==='book'?/1\/2.*停止/:/书架已变化/);assert.equal(f.notices.at(-1)[1],'warning');
  }
});

test('cancel, unavailable targets and all busy writers cause zero deletion work',async()=>{
  const f=requestFixture(),pending=f.c.coreadRequestDeleteBooks(['a']);await tick();f.confirm(false);assert.equal(await pending,false);assert.deepEqual(f.calls,[]);assert.equal(f.prompts.length,1);
  for(const flag of ['coreadMemoryWrites','coreadIdentitySwitchBusy','coreadDistilling','coreadAutoTextInFlight','dialogBusy','readerAssistantBusy','coreadComicVisionBusy']){
    const b=requestFixture();b.c[flag]=true;assert.equal(await b.c.coreadRequestDeleteBooks(['a']),false,flag);assert.deepEqual(b.calls,[],flag);assert.equal(b.prompts.length,0,flag);
  }
  const missing=requestFixture();assert.equal(await missing.c.coreadRequestDeleteBooks(['a','missing']),false);assert.equal(missing.prompts.length,0);
});

test('rejected saves and interrupted cleanup fail visibly instead of continuing the batch',async()=>{
  const f=fixture();f.c.coreadSaveDialog=async()=>{throw Error('synthetic');};assert.equal(await f.c.coreadDeleteBook('a'),false);assert.equal(f.data.books.length,2);
  const g=requestFixture();g.c.blobStore.deleteReaderBookData=async()=>{throw Error('synthetic cleanup interruption');};
  const pending=g.c.coreadRequestDeleteBooks(['a','b']);await tick();g.confirm(true,true);await tick();g.answerSave(true);
  assert.equal(await pending,false,'failed transaction keeps the original shelf unchanged');assert.equal(g.data.books.length,2);assert.equal(g.data.books[0].id,'a');
  assert.match(g.notices.at(-1)[0],/失败.*保留/);assert.equal(g.notices.at(-1)[1],'warning');
});

test('a changed owner, page, book or dialogue after preservation cannot inherit old deletion consent',async()=>{
  for(const change of ['owner','page','book','dialogue','memory-busy']) {
    const f=fixture(),pending=f.c.coreadDeleteBook('a');
    if(change==='owner')f.c.settings={enabled:true,coread:structuredClone(f.data)};
    if(change==='page')f.page.isConnected=false;
    if(change==='book')f.data.books[0]={...f.data.books[0]};
    if(change==='dialogue')f.c.readerDialog={bookId:'b',loaded:true};
    if(change==='memory-busy')f.c.coreadMemoryWrites++;
    const before=JSON.stringify([f.data,f.c.settings]);f.answerSave(true);
    assert.equal(await pending,false,change);assert.equal(JSON.stringify([f.data,f.c.settings]),before,change);assert.deepEqual(f.calls,['save-dialog'],change);
  }
});

test('preserving dialogue participates in the existing memory-write guard and excludes a second deletion',async()=>{
  const f=fixture(),first=f.c.coreadDeleteBook('a');
  assert.equal(f.c.coreadMemoryWrites,1);assert.equal(await f.c.coreadDeleteBook('a'),false);assert.deepEqual(f.calls,['save-dialog']);
  f.answerSave(true);assert.equal(await first,true);assert.equal(f.c.coreadMemoryWrites,0);assert.equal(f.calls.filter(c=>c==='delete-body').length,1);
  const failed=fixture();failed.c.coreadSaveDialog=async()=>{throw Error('synthetic');};
  assert.equal(await failed.c.coreadDeleteBook('a'),false);assert.equal(failed.c.coreadMemoryWrites,0,'a rejected save must release its own guard');
});

test('admitted deletion preserves other books and applies the memory choice to the local archive',async()=>{
  for(const deleteMemory of [false,true]){const f=fixture();let choice;
    f.c.blobStore.deleteReaderBookData=async(id,options)=>{f.calls.push('delete-body');choice=options.deleteMemory;return {status:'committed',chatKeys:options.deleteMemory?['chat::a','comic::a']:[]};};
    const pending=f.c.coreadDeleteBook('a',{deleteMemory});f.answerSave(true);
    assert.equal(await pending,true);assert.equal(f.data.books.length,1);assert.equal(f.data.books[0].id,'b');
    assert.equal(choice,deleteMemory);assert.deepEqual(f.calls,['save-dialog','delete-body','save-settings'],'no world-book write happens');
    assert.equal(f.data.retainedMemoryBooks.length,deleteMemory?0:1);
  }
});

test('cleanup keeps its writer guard until commit and detaches only the removed reader',async()=>{
  const f=fixture();f.c.readerView={bookId:'a'};f.c.readerContentCache={bookId:'a',fullText:'large body'};
  f.c.readerAssistant={bookId:'a'};f.c.readerAssistantToken=0;f.c.readerAssistantAbort=null;
  for(const name of ['focusClockCancelEntry','focusClockPauseForReadingExit','coreadClearPendingChatImages'])f.c[name]=()=>f.calls.push(name);
  f.c.readerAssistantSessions.set('char::a',{});f.c.readerAssistantSessions.set('char::b',{});
  let release;f.c.blobStore.deleteReaderBookData=()=>new Promise(r=>release=r);
  const pending=f.c.coreadDeleteBook('a');f.answerSave(true);await tick();
  assert.equal(f.c.coreadMemoryWrites,1);assert.equal(f.data.books.length,2);assert.ok(f.c.readerContentCache);
  assert.equal(await f.c.coreadDeleteBook('b'),false);
  release({status:'committed'});assert.equal(await pending,true);assert.equal(f.c.coreadMemoryWrites,0);
  assert.equal(f.c.readerView,null);assert.equal(f.c.readerContentCache,null);assert.equal(f.c.readerAssistant.bookId,'');
  assert.equal(f.c.readerAssistantSessions.has('char::a'),false);assert.equal(f.c.readerAssistantSessions.has('char::b'),true);
});
test('failed memory deletion keeps the shelf for retry and no longer mentions a world book',async()=>{
  const f=fixture();f.c.blobStore.deleteReaderBookData=async()=>{throw Error('local failure');};
  const pending=f.c.coreadDeleteBook('a',{deleteMemory:true});f.answerSave(true);
  assert.equal(await pending,false);assert.equal(f.data.books.length,2);assert.equal(f.c.coreadMemoryWrites,0);
  assert.match(f.notices.at(-1)[0],/本机清理失败.*保留/);assert.doesNotMatch(f.notices.at(-1)[0],/世界书/);
});

test('collection-only deletion preserves all books and uses the existing confirmation without a memory prompt',async()=>{
  const f=requestFixture(),books=JSON.stringify(f.data.books),pending=f.c.coreadRequestDeleteBooks([],['folder','folder']);
  await tick();assert.deepEqual(f.prompts[0],['删除合集「Folder」？','合集里没勾选的书留在书架','']);f.confirm(true);
  assert.equal(await pending,true);assert.equal(f.data.collections.length,0);assert.equal(JSON.stringify(f.data.books),books);
  assert.deepEqual(f.calls,['save-settings']);assert.equal(f.prompts.length,1);
});

test('collection deletion refuses canceled, missing or changed targets and stale owners without writes',async()=>{
  for(const change of ['cancel','owner','page','runtime','name','membership','removed']){
    const f=requestFixture(),pending=f.c.coreadRequestDeleteBooks([],['folder']);
    if(change==='owner')f.c.settings={enabled:true,coread:structuredClone(f.data)};
    if(change==='page')f.page.isConnected=false;
    if(change==='runtime')f.c.runtime={};
    if(change==='name')f.data.collections[0].name='Changed';
    if(change==='membership')f.data.collections[0].bookIds=['a'];
    if(change==='removed')f.data.collections=[];
    await tick();const before=JSON.stringify([f.data,f.c.settings]);if(f.prompts.length)f.confirm(change!=='cancel');
    assert.equal(await pending,false,change);assert.equal(JSON.stringify([f.data,f.c.settings]),before,change);assert.deepEqual(f.calls,[],change);
  }
  const missing=requestFixture();assert.equal(await missing.c.coreadRequestDeleteBooks([],['missing']),false);assert.equal(missing.prompts.length,0);
});

test('mixed consent deletes only explicitly selected books, tolerating its own membership update',async()=>{
  const f=requestFixture(),pending=f.c.coreadRequestDeleteBooks(['a'],['folder']);
  await tick();assert.match(f.prompts[0][0],/Alpha.*合集「Folder」/);f.confirm(true,true);await tick();f.answerSave(true);
  assert.equal(await pending,true);assert.equal(f.data.collections.length,0);assert.deepEqual(Array.from(f.data.books,b=>b.id),['b']);
  assert.equal(f.calls.filter(c=>c==='delete-body').length,1);assert.equal(f.calls.filter(c=>c==='save-settings').length,2);
});

test('a changed collection during the confirmation cancels the entire mixed batch before cleanup',async()=>{
  const f=requestFixture(),pending=f.c.coreadRequestDeleteBooks(['a'],['folder']);await tick();
  f.data.collections[0].name='New name';const before=JSON.stringify(f.data);f.confirm(true);
  assert.equal(await pending,false);assert.equal(JSON.stringify(f.data),before);assert.deepEqual(f.calls,[]);
});

test('deleting memory asks the account to drop exactly the archives the local transaction removed; keeping it uploads the rewritten ones',async()=>{
  const gone=fixture(),first=gone.c.coreadDeleteBook('a',{deleteMemory:true});gone.answerSave(true);assert.equal(await first,true);
  assert.deepEqual(gone.account,[['chat-remove',['chat::a','other::a','comic::a']],['cover-remove',['a']],['notes-remove',['a']]]);
  assert.equal(gone.notices.some(notice=>/账户/.test(notice[0])),false,'a deletion that reached the account needs no extra notice');
  const kept=fixture(),second=kept.c.coreadDeleteBook('a',{deleteMemory:false});kept.answerSave(true);assert.equal(await second,true);
  assert.deepEqual(kept.account,[['chat-request'],['cover-remove',['a']],['notes-remove',['a']]],'the cover and the notes go with the book either way');
  const failed=fixture();failed.c.blobStore.deleteReaderBookData=async()=>{throw Error('local failure');};
  const third=failed.c.coreadDeleteBook('a',{deleteMemory:true});failed.answerSave(true);assert.equal(await third,false);
  assert.deepEqual(failed.account,[],'nothing is asked of the account when the local transaction did not commit');
});

test('an account copy that is deleted later stays silent; one that could not be registered is reported',async()=>{
  const offline=requestFixture();offline.answer.pending=['chat::a','chat::b'];
  const pending=offline.c.coreadRequestDeleteBooks(['a','b']);await tick();offline.confirm(true);await tick();offline.answerSave(true);
  assert.equal(await pending,true);assert.equal(offline.data.books.length,0);
  assert.deepEqual(offline.account.filter(call=>call[0]==='chat-remove').map(call=>call[1][0]),['chat::a','chat::b']);
  assert.equal(offline.notices.some(notice=>/账户|补删/.test(notice[0])),false,'后台补删，不打扰');

  const unnoted=requestFixture();unnoted.answer.registered=false;
  const second=unnoted.c.coreadRequestDeleteBooks(['a']);await tick();unnoted.confirm(true);await tick();unnoted.answerSave(true);
  assert.equal(await second,true);
  assert.deepEqual(unnoted.notices.at(-1),['本机已删除，但没能登记账户端删除，其他设备上的副本不会被删','warning']);

  const alone=fixture();alone.answer.registered=false;
  const third=alone.c.coreadDeleteBook('a',{deleteMemory:true});alone.answerSave(true);assert.equal(await third,true);
  assert.match(alone.notices.at(-1)[0],/没能登记/,'a single deletion outside a batch reports for itself');
});

test('a committed deletion also drops the book’s excerpt drafts; a stopped one leaves them',async()=>{
  const f=fixture();f.c.readerDialog={bookId:'',loaded:false};
  assert.equal(await f.c.coreadDeleteBook('a',{deleteMemory:true}),true);
  assert.equal(JSON.stringify(f.drafts),JSON.stringify([{startsWith:'reader:a:'}]));
  const g=fixture();g.c.readerDialog={bookId:'',loaded:false};g.c.blobStore.deleteReaderBookData=async()=>({status:'stale'});
  assert.equal(await g.c.coreadDeleteBook('a',{deleteMemory:true}),false);assert.equal(g.drafts.length,0);
});

test('deleting one note drops only that note’s excerpt draft after the notes are committed',()=>{
  const events=[],view={bookId:'a',notes:{v:1,notes:[{id:'n1'},{id:'n2'}],updatedAt:1}};
  const c=vm.createContext({readerView:view,coreadNotesCommit:v=>events.push(['commit',v.notes.notes.map(n=>n.id)]),coreadDropExcerptDrafts:options=>events.push(JSON.stringify(options))});
  vm.runInContext(section('coreadDeleteNote'),c);
  c.coreadDeleteNote('n1');
  assert.deepEqual(view.notes.notes.map(n=>n.id),['n2']);
  assert.deepEqual(events,[['commit',['n2']],JSON.stringify({keys:['reader:a:n1']})]);
});
