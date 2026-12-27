import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import * as reader from '../qianmu-reader.js';
import * as identityView from '../features/reader/qianmu-reader-identity-view.js';
import {readFile} from 'node:fs/promises';
import {storyboardFunctionSource as section} from './helpers/storyboard-form-fixture.mjs';

function fixture(){
  const host={chatId:'old-chat',characterId:0,characters:[{name:'同名',avatar:'a.png',description:'A {{char}}'},{name:'同名',avatar:'b.png',description:'B {{char}}'}]};
  const books=[{id:'book',title:'Book',lastChapterIndex:1,lastScrollRatio:.2},{id:'other',title:'Other'}],state={books};
  const legacy={coreadCompanionWb:{worldBooks:['A world'],worldItems:{}}},notices=[],writes=[],frames=[];
  const context=vm.createContext({...identityView,coreadLinkMark:()=>'',coreadLinkMemoriesSaved(){},coreadLinkQueue(){},coreadPrepareStory(){},coreadShowRecap(){},coreadSeriesVolumes(){},coreadSeriesCache:null,coreadCaptureLink:()=>null,coreadScheduleStage:()=>{},ctx:()=>host,coread:()=>state,getChatKey:()=>host.chatId||String(host.characterId??'default'),getChatStore:()=>legacy,
    clone:structuredClone,isPlainObject:x=>!!x&&typeof x==='object'&&!Array.isArray(x),coreadBookMeta:id=>books.find(b=>b.id===id),
    getPersonaName:()=>host.name1 || 'User',getPersonaDescription:()=>host.persona_description || 'User desc',coreadPersonaAvatarRaw:'',URL,
    htmlEscape:x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),
    coreadDistilling:false,coreadAutoTextInFlight:false,coreadMemoryWrites:0,coreadIdentitySwitchBusy:false,readerView:null,readerContentCache:null,coreadOpenRequestId:0,activeTab:'coread',readerAssistant:{},readerDialog:{bucket:'',loaded:false},readerAssistantSessions:new Map(),
    reader,coreadVectorStates:new Map(),coreadVecCache:null,MODULE_NAME:'fixture',coreadMaybeAutoDistillText:()=>{},coreadComicLoad:()=>{},coreadComicStop:()=>{},coreadComicAuto:()=>{},
    focusClockActiveLock:()=>null,focusClockBlockExit:()=>false,readerLog:null,coreadNoteTalk:()=>{},focusClockRememberLockedReader:()=>{},focusClockResumeReading:()=>{},focusClockPauseForReadingExit:()=>{},
    toast:text=>notices.push(text),saveSettings:()=>{},renderModal:()=>{},refreshReaderPortal:()=>{},nowMs:()=>1,
    coreadStopDialog:()=>{},coreadStartProactive:()=>{},readerProactive:null,coreadStopAssistant:()=>{},ttsStopPlayback:()=>{},coreadPendingChatImages:()=>[],coreadSaveProgress:()=>{},coreadShowRefillChooser:id=>notices.push('refill:'+id),
    coreadLoadDialog:()=>{},coreadLoadReaderNotes:()=>{},document:{querySelector:()=>null},applyQianmuIcons:()=>{},scrollDialogToBottom:()=>{},coreadRefreshAssistantPanel:()=>{},coreadSyncDialogButtons:()=>{},
    coreadCurrentReadBoundarySync:bookId=>({bookId,readTo:100,chapterIndex:1,progress:10}),coreadAssistantConfig:()=>({historyMode:'session'}),repairLegacyCoreadDialogMessages:messages=>({messages,changed:false}),
    coreadNormalizeSlices:rows=>rows,coreadSummaryProgressFromRecord:()=>({cursor:0,summaryFloor:0,migrated:false}),
    blobStore:{getBook:async()=>({chapters:[{content:'one'},{content:'two'},{content:'three'}]}),getReaderChat:async()=>null,putReaderChat:async(...args)=>writes.push(args)},
    requestAnimationFrame:cb=>frames.push(cb),console,
  });
  const names=['coreadPersonaChoices','coreadHostPersona','coreadPersona','coreadUserName','coreadApplyIdentityChoice','renderCoreadIdentityChoices',
    'coreadCompanionChoices','coreadCompanionCharacter','coreadCompanionSession','coreadEnsureCompanionSession','coreadSelectCompanion',
    'coreadCompanionMatchesChat','coreadResolveCompanionMacro','companionCharName','coreadDialogBucket','coreadOpenBook','coreadSaveProgress','coreadSaveDialog',
    'coreadProjectionOf','coreadReadAt'];
  context.coreadQueueSave=context.coreadFlushSave=()=>{};
  // The reader reaches its conversations through the sync layer; here it passes straight to whatever the test put on blobStore.
  context.readerChatSync={get:key=>context.blobStore.getReaderChat(key),put:(key,record)=>context.blobStore.putReaderChat(key,record)};
  vm.runInContext(names.map(section).join('\n'),context);
  return {context,host,state,books,legacy,notices,writes,dialog:()=>vm.runInContext('readerDialog',context)};
}

test('reader entry announces its actual selected companion after the portal is mounted',async()=>{
  for(const selected of ['', 'b.png']) {
    const e=fixture(),trace=[];e.host.characters[0].name='当前聊天';e.host.characters[1].name='手选书友';
    e.state.companionOverrideAvatar=selected;e.state.lastReading={avatar:'gone.png'};
    e.context.refreshReaderPortal=()=>trace.push('portal');e.context.toast=text=>{trace.push(text);e.notices.push(text);};
    await e.context.coreadOpenBook('book');
    const message=`当前伴读书友：${selected?'手选书友':'当前聊天'}`;
    assert.equal(e.notices.at(-1),message);assert.ok(trace.indexOf('portal')<trace.indexOf(message));
    assert.equal(e.context.readerView.companionAvatar,selected||'a.png');
    assert.equal(e.books[0].lastChapterIndex,1);assert.equal(e.books[0].lastScrollRatio,.2);
    assert.equal(e.state.lastReading.avatar,'gone.png','obsolete last-reading data must not route the companion');
  }
});

test('entry notice follows the locked reading identity and escapes card names',async()=>{
  const e=fixture();e.host.characters[1].name='<img src=x onerror=alert(1)>';
  const session=e.context.coreadEnsureCompanionSession('b.png');
  e.context.focusClockActiveLock=()=>({activity:'reading',bookId:'book',reader:{avatar:'b.png',scope:session.scope,persona:e.context.coreadHostPersona()}});
  await e.context.coreadOpenBook('book');
  assert.equal(e.context.readerView.companionAvatar,'b.png');
  assert.equal(e.notices.at(-1),'当前伴读书友：&lt;img src=x onerror=alert(1)>');
});

test('unassigned reading is explicit, while refill and superseded entries do not announce a companion',async()=>{
  const e=fixture();e.host.characterId=undefined;e.host.chatId='';await e.context.coreadOpenBook('book');
  assert.equal(e.notices.at(-1),'当前伴读书友：未选择');
  const f=fixture(),reads=new Map();f.host.characters[0].name='唯一书友';
  f.context.blobStore.getBook=id=>new Promise(resolve=>reads.set(id,resolve));
  const old=f.context.coreadOpenBook('book'),current=f.context.coreadOpenBook('other');
  reads.get('other')({chapters:[{}]});await current;reads.get('book')({chapters:[{}]});await old;
  assert.deepEqual(f.notices,['当前伴读书友：唯一书友']);
  f.context.readerView=null;f.context.blobStore.getBook=async()=>null;f.notices.length=0;
  await f.context.coreadOpenBook('book');assert.deepEqual(f.notices,['refill:book']);
});

test('first current companion preserves the exact legacy bucket without renaming or merging records',()=>{
  const e=fixture();const session=e.context.coreadEnsureCompanionSession('a.png');
  assert.equal(session.scope,'old-chat');assert.equal(e.context.coreadDialogBucket('book'),'old-chat::book');
  assert.deepEqual(session.worldBooks,['A world']);session.worldBooks.push('extra');assert.deepEqual(e.legacy.coreadCompanionWb.worldBooks,['A world']);
});

test('independent companions use stable avatars, not matching display names or active chat',()=>{
  const e=fixture();e.context.coreadSelectCompanion('b.png');const bucket=e.context.coreadDialogBucket('book');
  assert.equal(e.host.characterId,0);assert.equal(e.host.chatId,'old-chat');assert.notEqual(bucket,'old-chat::book');
  e.host.chatId='another-chat';assert.equal(e.context.coreadDialogBucket('book'),bucket);e.host.characterId=undefined;e.host.chatId='';
  assert.equal(e.context.coreadDialogBucket('book'),bucket);assert.equal(e.context.coreadCompanionCharacter().description,'B {{char}}');
  assert.equal(e.context.coreadCompanionMatchesChat(),false);
});

test('missing saved companion cannot silently fall back to another current character',async()=>{
  const e=fixture();e.context.coreadSelectCompanion('b.png');e.state.lastReading={bookId:'book',avatar:'b.png'};e.host.characters.pop();
  assert.equal(e.context.coreadCompanionCharacter(),null);await e.context.coreadOpenBook('book');assert.equal(e.context.readerView,null);assert.match(e.notices.at(-1),/书友已不存在/);
  assert.equal(e.state.lastReading.avatar,'b.png','legacy snapshots remain untouched');
});

test('memory work in progress keeps its original companion and book until stopped or finished',async()=>{
  const e=fixture();e.context.coreadSelectCompanion('a.png');e.context.coreadDistilling=true;
  assert.equal(e.context.coreadSelectCompanion('b.png'),false);await e.context.coreadOpenBook('other');
  assert.equal(e.state.companionOverrideAvatar,'a.png');assert.equal(e.context.readerView,null);
});

test('ordinary opening preserves shared book position with a selected companion and no ST chat open',async()=>{
  const e=fixture();e.context.coreadSelectCompanion('a.png');await e.context.coreadOpenBook('book');
  e.context.readerView.chapterIndex=2;e.context.readerView.offset=3;e.context.coreadSaveProgress();e.context.readerView=null;
  e.context.coreadSelectCompanion('b.png');e.host.characterId=undefined;e.host.chatId='';await e.context.coreadOpenBook('book');
  assert.equal(e.context.readerView.companionAvatar,'b.png');assert.equal(e.context.readerView.chapterIndex,2);assert.equal(e.context.readerView.offset,3);
  assert.notEqual(e.context.coreadDialogBucket('book'),'old-chat::book');assert.equal(e.host.characterId,undefined);
});

test('one book has one reading position regardless of obsolete companion progress snapshots',async()=>{
  const e=fixture();e.books[0].companionProgress=[{scope:'old-chat',chapterIndex:0,scrollRatio:0}];
  e.context.coreadSelectCompanion('a.png');await e.context.coreadOpenBook('book');e.context.readerView.chapterIndex=2;e.context.readerView.offset=2;e.context.coreadSaveProgress();e.context.readerView=null;
  e.context.coreadSelectCompanion('b.png');await e.context.coreadOpenBook('book');assert.equal(e.context.readerView.chapterIndex,2);assert.equal(e.context.readerView.offset,2);
  e.context.readerView.offset=4;e.context.coreadSaveProgress();e.context.readerView=null;
  e.context.coreadSelectCompanion('a.png');await e.context.coreadOpenBook('book');assert.equal(e.context.readerView.chapterIndex,2);assert.equal(e.context.readerView.offset,4);
  assert.equal(e.books[0].companionProgress[0].chapterIndex,0,'legacy snapshots are retained, not rewritten');
});

test('a slower book read cannot reopen the previous book or navigate back from another tab',async()=>{
  const e=fixture(),reads=new Map();e.context.blobStore.getBook=id=>new Promise(resolve=>reads.set(id,resolve));
  const first=e.context.coreadOpenBook('book'),second=e.context.coreadOpenBook('other');reads.get('other')({chapters:[{}]});await second;
  reads.get('book')({chapters:[{}]});await first;assert.equal(e.context.readerView.bookId,'other');
  e.context.readerView=null;const third=e.context.coreadOpenBook('book');e.context.activeTab='plug';reads.get('book')({chapters:[{}]});await third;assert.equal(e.context.readerView,null);
});

test('missing local book content preserves position and enters the existing refill flow',async()=>{
  const e=fixture();e.state.lastReading={bookId:'book',avatar:'a.png',chapterIndex:2,scrollRatio:.5};e.context.blobStore.getBook=async()=>null;
  await e.context.coreadOpenBook('book');assert.equal(e.context.readerView,null);assert.equal(e.books[0].lastScrollRatio,.2);assert.equal(e.state.lastReading.scrollRatio,.5);assert.equal(e.notices.at(-1),'refill:book');
});

test('cancelled caller admission cannot paint or refill a book after its asynchronous read',async()=>{
  for(const content of [null,{chapters:[{content:'old'}]}]) {
    const e=fixture(),trace=[];let current=true,resolve,reads=0;
    e.context.blobStore.getBook=()=>{reads++;return new Promise(done=>resolve=done);};
    e.context.renderModal=()=>trace.push('render');e.context.focusClockResumeReading=()=>trace.push('resume');
    const before=JSON.stringify(e.books),run=e.context.coreadOpenBook('book',{isCurrent:()=>current});
    const replacement={bookId:'replacement'};e.context.readerView=replacement;current=false;resolve(content);await run;
    assert.equal(e.context.readerView,replacement);assert.equal(JSON.stringify(e.books),before);
    assert.deepEqual(trace,[]);assert.deepEqual(e.notices,[]);
    await e.context.coreadOpenBook('book',{isCurrent:()=>false});assert.equal(reads,1,'already cancelled calls must not read');
  }
});

test('character macros receive the selected card overrides, not the host current role',async()=>{
  const e=fixture();e.context.coreadSelectCompanion('b.png');let argumentsUsed;
  e.host.substituteParams=(...args)=>{argumentsUsed=args;return args[0].replace('{{char}}',args[2]);};
  assert.equal(await e.context.coreadResolveCompanionMacro('Talk {{char}}'),'Talk 同名');
  assert.equal(argumentsUsed[5],false);assert.equal(argumentsUsed[6].description,'B {{char}}');
  assert.match(section('buildCompanionContext'),/cp.chatCtxEnabled && coreadCompanionMatchesChat\(\)/);
  assert.doesNotMatch(section('buildCompanionContext'),/resolveMacro\(getCharacter/);
});

test('out-of-order archive reads cannot overwrite the newly opened companion dialogue',async()=>{
  const e=fixture(),pending=new Map();vm.runInContext(section('coreadLoadDialog'),e.context);
  e.context.blobStore.getReaderChat=key=>new Promise(resolve=>pending.set(key,resolve));
  e.context.coreadSelectCompanion('a.png');e.context.readerView={bookId:'book',companionAvatar:'a.png',companionScope:'old-chat'};
  const first=e.context.coreadLoadDialog('book');e.context.readerView=null;e.context.coreadSelectCompanion('b.png');
  const scope=e.context.coreadCompanionSession().scope;e.context.readerView={bookId:'book',companionAvatar:'b.png',companionScope:scope};const second=e.context.coreadLoadDialog('book');
  pending.get(scope+'::book')({messages:[{text:'B'}],sliceSchemaVersion:3,slices:[]});await second;
  pending.get('old-chat::book')({messages:[{text:'A'}],sliceSchemaVersion:3,slices:[]});await first;
  assert.equal(e.dialog().messages[0].text,'B');assert.equal(e.dialog().bucket,scope+'::book');assert.equal(e.writes.length,0);
});

test('failed or unfinished archive reads cannot save an empty replacement over history',async()=>{
  const e=fixture();vm.runInContext(section('coreadLoadDialog'),e.context);e.context.blobStore.getReaderChat=async()=>{throw Error('offline');};
  await e.context.coreadLoadDialog('book');await e.context.coreadSaveDialog();assert.equal(e.writes.length,0);assert.equal(e.dialog().loaded,false);
});

test('continue is removed instead of retaining a competing navigation or progress path',async()=>{
  const source=await readFile(new URL('../index.js',import.meta.url),'utf8');
  assert.doesNotMatch(source,/coreadContinueLast|coreadRememberReading|renderCoreadSessionBar|sd-reader-continue-last/);
  assert.doesNotMatch(section('coreadOpenBook'),/companionProgress|lastReading|resume/);
});

test('opening in follow mode does not pin the current role, and v108 implicit selection is only historical',async()=>{
  const e=fixture();e.state.companionAvatar='b.png';await e.context.coreadOpenBook('book');assert.equal(e.context.readerView.companionAvatar,'a.png');
  e.context.readerView=null;e.host.characterId=1;e.host.chatId='b-chat';await e.context.coreadOpenBook('book');
  assert.equal(e.context.readerView.companionAvatar,'b.png');assert.equal(e.state.companionOverrideAvatar,undefined);
  e.context.readerView=null;e.context.coreadSelectCompanion('a.png');e.context.coreadSelectCompanion('');assert.equal(e.context.coreadCompanionCharacter().avatar,'b.png');
});

test('a book can be read before choosing a companion when no chat is open',async()=>{
  const e=fixture();e.host.characterId=undefined;e.host.chatId='';await e.context.coreadOpenBook('book');
  assert.equal(e.context.readerView.bookId,'book');assert.equal(e.context.coreadCompanionCharacter(),null);assert.equal(e.state.lastReading,undefined);
  e.context.readerView=null;e.host.characterId=1;await e.context.coreadOpenBook('book');assert.equal(e.context.coreadCompanionCharacter().avatar,'b.png');
});

test('CHAR and USER avatar choices expose a follow option and escaped ST names',()=>{
  const e=fixture();e.host.powerUserSettings={personas:{'u.png':'<user>'}};
  assert.match(e.context.renderCoreadIdentityChoices('user'),/&lt;user>/);assert.match(e.context.renderCoreadIdentityChoices('char'),/跟随当前聊天/);
  assert.match(e.context.renderCoreadIdentityChoices('char'),/>选择书友</);assert.match(e.context.renderCoreadIdentityChoices('user'),/>选择人设</);
  assert.match(section('renderCompanionSetupBody'),/renderCoreadIdentity\('我', stUser, userAvatar, 'fa-circle-user', 'user'\)/);
  assert.match(identityView.renderCoreadIdentityView.toString(),/data-coread-identity/);
});

test('USER selection changes persona macros and session scope, not the ST persona or the companion',async()=>{
  const e=fixture();e.host.powerUserSettings={personas:{'u2.png':'Second user'},persona_descriptions:{'u2.png':{description:'Second description'}}};
  await e.context.coreadOpenBook('book');Object.assign(e.dialog(),{loaded:true,bucket:e.context.coreadDialogBucket('book')});const originalScope=e.context.readerView.companionScope;
  assert.equal(await e.context.coreadApplyIdentityChoice('user','u2.png'),true);
  assert.equal(e.context.coreadUserName(),'Second user');assert.equal(e.host.name1,undefined);assert.equal(e.context.coreadCompanionCharacter().avatar,'a.png');
  assert.notEqual(e.context.readerView.companionScope,originalScope);assert.equal(e.context.coreadCompanionMatchesChat(),false);
  let args;e.host.substituteParams=(...values)=>{args=values;return 'resolved';};await e.context.coreadResolveCompanionMacro('{{user}} {{persona}}');
  assert.equal(args[1],'Second user');assert.equal(args[6].persona,'Second description');
  e.context.readerView=null;e.host.characterId=undefined;e.host.chatId='';await e.context.coreadOpenBook('book');
  assert.equal(e.context.coreadUserName(),'Second user');assert.equal(e.state.personaOverrideAvatar,'u2.png');
});

test('in-reader switching preserves position, isolates identities, and protects unsubmitted text',async()=>{
  const e=fixture();await e.context.coreadOpenBook('book');Object.assign(e.dialog(),{loaded:true,bucket:e.context.coreadDialogBucket('book')});e.context.readerView.offset=1;
  const changes=[];e.context.coreadReadPos=()=>123;e.context.readerLog={open:(id,options)=>changes.push([id,options.pal.key,options.pos])};
  e.context.document.querySelector=()=>({value:'unfinished'});assert.equal(await e.context.coreadApplyIdentityChoice('char','b.png'),false);
  assert.equal(e.context.readerView.companionAvatar,'a.png');e.context.document.querySelector=()=>null;
  assert.equal(await e.context.coreadApplyIdentityChoice('char','b.png'),true);assert.equal(e.context.readerView.offset,1);assert.equal(e.host.characterId,0);
  assert.deepEqual(changes,[['book','b.png',123]]);
});

test('a deleted explicit USER is not replaced by the host default',async()=>{
  const e=fixture();e.state.personaOverrideAvatar='gone.png';
  await e.context.coreadOpenBook('book');assert.equal(e.context.readerView,null);assert.match(e.notices.at(-1),/USER 人设已不存在/);
});

test('a removed explicit companion is not converted into an anonymous reader on normal open',async()=>{
  const e=fixture();e.state.companionOverrideAvatar='gone.png';await e.context.coreadOpenBook('book');
  assert.equal(e.context.readerView,null);assert.match(e.notices.at(-1),/指定的书友已不存在/);
});

test('failed archive save blocks identity switching without discarding the old dialogue',async()=>{
  const e=fixture();await e.context.coreadOpenBook('book');
  Object.assign(e.dialog(),{loaded:true,bucket:e.context.coreadDialogBucket('book'),messages:[{text:'unsaved'}]});
  e.context.blobStore.putReaderChat=async()=>{throw Error('storage unavailable');};
  assert.equal(await e.context.coreadApplyIdentityChoice('char','b.png'),false);
  assert.equal(e.context.readerView.companionAvatar,'a.png');assert.equal(e.dialog().messages[0].text,'unsaved');
  assert.equal(e.context.coreadIdentitySwitchBusy,false);assert.equal(e.state.companionOverrideAvatar,undefined);
});

test('every asynchronous memory mutation blocks identity changes while its owner is being saved',async()=>{
  for(const flag of ['coreadMemoryWrites','coreadIdentitySwitchBusy','coreadAutoTextInFlight']){
    const e=fixture();vm.runInContext(`${flag}=1`,e.context);
    assert.equal(e.context.coreadSelectCompanion('b.png'),false,flag);
    assert.equal(await e.context.coreadApplyIdentityChoice('user',''),false,flag);
    await e.context.coreadOpenBook('book');assert.equal(e.context.readerView,null,flag);
  }
  for(const name of ['coreadRegenSlice','coreadSaveSliceEdit','coreadDeleteSlice','coreadClearAllSlices','coreadMigrateFromChat']){
    assert.match(section(name),/coreadMemoryWrites\+\+;\s*try\s*\{/);
    assert.match(section(name),/finally\s*\{ coreadMemoryWrites--; \}/);
  }
});

test('reloading an old conversation then saving its memories never counts its lines again or steals the latest talk',async()=>{
  const e=fixture(), calls=[];
  vm.runInContext([section('coreadLoadDialog'),section('coreadNoteTalk')].join('\n'), e.context);
  await e.context.coreadOpenBook('book');
  const history = [{id:'1', role:'user',text:'旧消息',ts:20}];
  e.context.blobStore.getReaderChat=async()=>({messages:structuredClone(history),sliceSchemaVersion:reader.COREAD_SLICE_SCHEMA_VERSION});
  e.context.readerLog={data:{talk:{bookId:'other',at:30,pal:{key:'b.png'}}},talk:value=>calls.push(value)};
  await e.context.coreadLoadDialog('book',true);
  await e.context.coreadSaveDialog();
  assert.equal(calls.length,0);
  e.dialog().messages.push({id:'2',role:'friend',text:'第一句',ts:40},{id:'3',role:'friend',text:'第二句',ts:40});
  await e.context.coreadSaveDialog();await e.context.coreadSaveDialog();
  assert.deepEqual(calls.map(c=>c.said),[2]);
  assert.equal(calls[0].pal.key,'a.png');
});

test('same-book companion archives round-trip separately while the reading position remains shared',async()=>{
  const e=fixture(),records=new Map();
  vm.runInContext(section('coreadLoadDialog'),e.context);
  e.context.blobStore.getReaderChat=async key=>structuredClone(records.get(key));
  e.context.blobStore.putReaderChat=async(key,value)=>records.set(key,structuredClone(value));
  e.context.coreadNormalizeSlices=(rows,bookId,bucket,boundary)=>rows.map(s=>reader.normalizeCoreadSlice(s,{bookId,bucket,boundary}));
  await e.context.coreadOpenBook('book');await e.context.coreadLoadDialog('book');
  const aBucket=e.dialog().bucket;
  e.dialog().messages=[{text:'A chapter one'}];e.dialog().slices=[reader.normalizeCoreadSlice({id:'same-id',summary:'A only',src:'text',coveredTo:100},{bookId:'book',bucket:aBucket,boundary:{readTo:100,chapterIndex:0,progress:10}})];
  e.dialog().readBoundary={bookId:'book',readTo:100,chapterIndex:0,progress:10};await e.context.coreadSaveDialog();
  assert.equal(records.get(aBucket).readBoundary.readTo,100);
  await e.context.coreadApplyIdentityChoice('char','b.png');await e.context.coreadLoadDialog('book');
  assert.equal(e.dialog().slices.length,0);assert.equal(e.dialog().messages.length,0);const bBucket=e.dialog().bucket;
  e.context.readerView.chapterIndex=2;e.context.readerView.offset=4;e.context.coreadSaveProgress({summarize:false});
  e.dialog().messages=[{text:'B chapter three'}];e.dialog().slices=[reader.normalizeCoreadSlice({id:'same-id',summary:'B only',src:'text',coveredTo:800},{bookId:'book',bucket:bBucket,boundary:{readTo:800,chapterIndex:2,progress:80}})];
  await e.context.coreadApplyIdentityChoice('char','a.png');await e.context.coreadLoadDialog('book');
  assert.equal(e.context.readerView.chapterIndex,2);assert.equal(e.context.readerView.offset,4);
  assert.equal(e.dialog().messages[0].text,'A chapter one');assert.equal(e.dialog().slices[0].summary,'A only');
  assert.equal(e.dialog().slices[0].provenance.readTo,100);assert.equal(e.dialog().slices[0].provenance.bucket,aBucket);
  assert.equal(records.get(bBucket).slices[0].provenance.readTo,800);
  assert.equal(reader.filterCoreadSlicesAtBoundary(records.get(bBucket).slices,{bookId:'book',readTo:200,chapterIndex:0},true).length,0,'future-stage memory must stay hidden when reading backwards');
});

test('legacy slices use the archived boundary instead of another companion latest book progress',async()=>{
  const e=fixture();vm.runInContext(section('coreadLoadDialog'),e.context);
  e.context.coreadCurrentReadBoundarySync=()=>({bookId:'book',readTo:900,chapterIndex:2,progress:90});
  e.context.coreadNormalizeSlices=(rows,bookId,bucket,boundary)=>rows.map(s=>reader.normalizeCoreadSlice(s,{bookId,bucket,boundary}));
  e.context.blobStore.getReaderChat=async()=>({messages:[{text:'old'}],slices:[{id:'legacy',summary:'at 10%',src:'dialog'}],readBoundary:{bookId:'book',readTo:100,chapterIndex:0,progress:10}});
  await e.context.coreadLoadDialog('book');
  assert.equal(e.dialog().slices[0].provenance.readTo,100);assert.equal(e.dialog().readBoundary.readTo,900);
});

test('a memory operation starting during archive save cancels the pending identity switch',async()=>{
  const e=fixture();await e.context.coreadOpenBook('book');Object.assign(e.dialog(),{loaded:true,bucket:e.context.coreadDialogBucket('book')});
  e.context.blobStore.putReaderChat=async()=>{e.context.coreadMemoryWrites=1;};
  assert.equal(await e.context.coreadApplyIdentityChoice('char','b.png'),false);assert.equal(e.context.readerView.companionAvatar,'a.png');
});

test('a memory operation starting during content retrieval keeps the original book open',async()=>{
  const e=fixture();await e.context.coreadOpenBook('book');
  e.context.blobStore.getBook=async()=>{e.context.coreadMemoryWrites=1;return {chapters:[{}]};};
  await e.context.coreadOpenBook('other');assert.equal(e.context.readerView.bookId,'book');
});

test('restoring a reading lock preserves its companion identity without reviving continue-last progress',async()=>{
  const e=fixture();const session=e.context.coreadEnsureCompanionSession('a.png');
  e.books[0].lastChapterIndex=2;e.books[0].lastOffset=4;
  e.context.focusClockActiveLock=()=>({activity:'reading',bookId:'book',reader:{avatar:'a.png',scope:session.scope,persona:{key:'',name:'User',description:'User desc'}}});
  e.host.characterId=1;e.host.chatId='another';await e.context.coreadOpenBook('book');
  assert.equal(e.context.readerView.companionAvatar,'a.png');assert.equal(e.context.readerView.companionScope,session.scope);
  assert.equal(e.context.readerView.chapterIndex,2);assert.equal(e.context.readerView.offset,4);assert.equal(e.host.characterId,1);
  assert.equal(e.state.companionOverrideAvatar,undefined);
});

test('an active reading lock cannot open another book or silently replace a missing companion',async()=>{
  const e=fixture();e.context.focusClockActiveLock=()=>({activity:'reading',bookId:'book',reader:{avatar:'gone',scope:'old-chat',persona:{key:'',name:'User'}}});
  await e.context.coreadOpenBook('other');assert.equal(e.context.readerView,null);
  await e.context.coreadOpenBook('book');assert.equal(e.context.readerView,null);assert.match(e.notices.at(-1),/书友已不存在/);
});

test('dictionary binding is saved in the archive: it survives reopening, differs per companion, and ignores the ST chat',async()=>{
  const e=fixture(),records=new Map();let failing=false;
  e.context.COREAD_DEFAULT_DICT='dict-default';
  vm.runInContext(['coreadLoadDialog','coreadBoundDicts','coreadSetBoundDicts'].map(section).join('\n'),e.context);
  e.context.blobStore.getReaderChat=async key=>structuredClone(records.get(key));
  e.context.blobStore.putReaderChat=async(key,value)=>{if(failing)throw Error('disk full');records.set(key,structuredClone(value));};
  const bound=()=>Array.from(e.context.coreadBoundDicts());
  await e.context.coreadOpenBook('book');await e.context.coreadLoadDialog('book');
  const aBucket=e.dialog().bucket;
  assert.deepEqual(bound(),['dict-default'],'a new archive uses the default dictionary only');
  assert.equal(await e.context.coreadSetBoundDicts(['dict-default','places']),true);
  assert.deepEqual(records.get(aBucket).dictBound,['dict-default','places'],'the choice is written into the archive record');

  await e.context.coreadApplyIdentityChoice('char','b.png');await e.context.coreadLoadDialog('book');
  const bBucket=e.dialog().bucket;assert.notEqual(bBucket,aBucket);
  assert.deepEqual(bound(),['dict-default'],'another companion reading the same book starts from its own default');
  assert.equal(await e.context.coreadSetBoundDicts([]),true);
  assert.deepEqual(records.get(bBucket).dictBound,[]);assert.deepEqual(records.get(aBucket).dictBound,['dict-default','places'],'and does not change the first archive');

  e.host.chatId='another-st-chat';
  await e.context.coreadApplyIdentityChoice('char','a.png');await e.context.coreadLoadDialog('book');
  assert.equal(e.dialog().bucket,aBucket);assert.deepEqual(bound(),['dict-default','places'],'reopened under another ST chat: same archive, same dictionaries');
  await e.context.coreadApplyIdentityChoice('char','b.png');await e.context.coreadLoadDialog('book');
  assert.deepEqual(bound(),[],'released on purpose stays empty after reopening');

  failing=true;
  assert.equal(await e.context.coreadSetBoundDicts(['places']),false,'a save that failed is reported as failed');
  assert.deepEqual(bound(),[],'and the list in memory is put back');assert.deepEqual(records.get(bBucket).dictBound,[]);
  assert.equal(e.context.coreadMemoryWrites,0);failing=false;

  // A record saved before the field existed, and one whose field is damaged: both read as the default, neither crashes.
  await e.context.coreadApplyIdentityChoice('char','a.png');
  const old={...records.get(aBucket)};delete old.dictBound;records.set(aBucket,old);
  await e.context.coreadLoadDialog('book');assert.deepEqual(bound(),['dict-default']);
  await e.context.coreadSaveDialog();assert.equal('dictBound' in records.get(aBucket),false,'saving does not invent a choice');
  records.set(aBucket,{...old,dictBound:'places'});await e.context.coreadLoadDialog('book');assert.deepEqual(bound(),['dict-default']);
  records.set(aBucket,{...old,dictBound:['places',null,3]});await e.context.coreadLoadDialog('book');assert.deepEqual(bound(),['places']);
});
