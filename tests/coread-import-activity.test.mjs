import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {storyboardFunctionSource as source} from './helpers/storyboard-form-fixture.mjs';
import {createStorageCleanupSession} from '../features/storage/qianmu-storage-cleanup-session.js';
import {configRestoreGuard} from '../features/config/qianmu-config-connections.js';
import {createCoreadImportProgress,coreadImportProgressText,coreadPackageRestoreMessage,finishCoreadPackageImport} from '../features/reader/qianmu-reader-package.js';
function fixture(){
  const notices=[],calls=[],levels=[];const c=vm.createContext({configRestoreGuard,createCoreadImportProgress,coreadImportProgressText,coreadPackageRestoreMessage,finishCoreadPackageImport,settings:{coread:{}},storyboardAdmissionEpoch:1,toast:(m,level)=>{notices.push(m);levels.push(level);},
    readCoreadPackageFile:async()=>({books:[]}),confirmDialog:async()=>true,blobStore:{blobStoreAvailable:()=>true},isPlainObject:()=>false,
    coverRequests:[],readerCoverSync:{request(...args){c.coverRequests.push(args);}},readerChatSync:{request(){}},readerLogSync:null,
    base64ToBlob(){},MODULE_NAME:'fixture',saveSettings(){calls.push('save');},renderModal(){calls.push('render');},rerenderMoreIfOpen(){},
    applyCoreadPackageData:async()=>{calls.push('write');return {ok:0,chatOk:0,imageOk:0,vectorOk:0,audioOk:0,logOk:0};}});
  c.coread=()=>c.settings.coread;c.configRestoreActivity=(includeCleanup=true,ownTransfer=null)=>({transfer:(ownTransfer!==c.coreadImportDataFile&&c.coreadImportDataFile.busy)||(includeCleanup&&c.storageCleanupSession.busy),...c.competingActivity});
  c.createCoreadImportViewGuard=()=>({check(){if(c.pageChanged)throw Error('page changed');},release(){c.viewReleased=true;}});
  vm.runInContext(source('coreadImportDataFile'),c);
  c.blobStore.createReaderPackageWriter=({check})=>{assert.equal(typeof check,'function');return c.blobStore;};
  c.storageCleanupSession=createStorageCleanupSession({owner:()=>c.settings,scope:()=>1,epoch:()=>c.storyboardAdmissionEpoch,activity:()=>({transfer:c.coreadImportDataFile.busy})});
  return {c,calls,notices,levels,run:()=>c.coreadImportDataFile({})};
}
for(const phase of ['read','confirm'])test('reader '+phase+' holds cleanup lock and rejects old-owner confirmations',async()=>{
  for(const change of ['owner','reader','epoch']){
    const e=fixture();let release;e.c[phase==='read'?'readCoreadPackageFile':'confirmDialog']=()=>new Promise(r=>release=r);
    const pending=e.run();await new Promise(r=>setImmediate(r));assert.equal(e.c.coreadImportDataFile.busy,true);
    assert.equal(e.c.storageCleanupSession.begin({isConnected:true}),null);await e.run();
    if(change==='owner')e.c.settings={coread:{}};if(change==='reader')e.c.settings.coread={};if(change==='epoch')e.c.storyboardAdmissionEpoch++;
    release(phase==='read'?{books:[]}:true);await pending;assert.deepEqual(e.calls,[]);assert.equal(e.c.coreadImportDataFile.busy,false);assert.match(e.notices.at(-1),/状态已变化/);
  }
});
test('cancellation and invalid input release reader activity, while an existing cleanup is preserved',async()=>{
  const e=fixture(),token=e.c.storageCleanupSession.begin({isConnected:true});await e.run();assert.deepEqual(e.calls,[]);assert.equal(e.c.storageCleanupSession.busy,true);token.release();
  e.c.readCoreadPackageFile=async()=>{throw Error('bad file');};await e.run();assert.equal(e.c.coreadImportDataFile.busy,false);
  e.c.readCoreadPackageFile=async()=>({books:[]});e.c.confirmDialog=async()=>false;await e.run();assert.deepEqual(e.calls,[]);assert.equal(e.c.coreadImportDataFile.busy,false);
});

for(const phase of ['read','confirm'])test('reader '+phase+' rejects in-place reading changes before any original write',async()=>{
  for(const edit of [reader=>reader.books[0].progress=40,reader=>reader.fontSize=22,reader=>reader.books.push({id:'another'})]){
    const e=fixture();e.c.settings.coread={books:[{id:'book',progress:20}],fontSize:16};const reader=e.c.settings.coread;
    let release;e.c[phase==='read'?'readCoreadPackageFile':'confirmDialog']=()=>new Promise(resolve=>release=resolve);
    const pending=e.run();await new Promise(resolve=>setImmediate(resolve));edit(reader);
    const edited=JSON.stringify(reader);release(phase==='read'?{books:[]}:true);await pending;
    assert.deepEqual(e.calls,[]);assert.equal(JSON.stringify(reader),edited,'the new local reading state must survive the rejected restore');
    assert.match(e.notices.at(-1),/书目、读位或阅读设置已变化，未写入原件/);
    assert.equal(e.c.coreadImportDataFile.busy,false);assert.equal(e.c.viewReleased,true);
  }
});

test('reader baseline compares only admission and does not reject its own successful shelf writes',async()=>{
  const e=fixture();let checks=0;e.c.settings.coread={books:[]};
  e.c.configRestoreGuard=reader=>{const unchanged=configRestoreGuard(reader);return current=>{checks++;return unchanged(current);};};
  e.c.applyCoreadPackageData=async(data,{coread,check,progress,onBookIndexed})=>{
    check();coread().books.push({id:'new',progress:12});progress.ok++;onBookIndexed();
    for(let i=0;i<20;i++)check();
  };
  await e.run();assert.equal(checks,2,'do not serialize the shelf for every transaction or written original');
  assert.deepEqual(e.calls,['save','save','render']);assert.equal(e.c.settings.coread.books[0].progress,12);
  assert.deepEqual(e.c.coverRequests,[[]],'covers that came with the package are sent to the account in one full round');
  assert.equal(e.levels.at(-1),'success');
});

test('actual reader entry requires explicit approval of complete scope before creating its storage writer',async()=>{
  for(const answer of [false,undefined,null,'cancel',-1,true]){
    const e=fixture();let asked=0,writers=0;
    e.c.readCoreadPackageFile=async()=>({books:[],audio:[{}],retrievalLogs:[{}],prefs:{fontSize:18}});
    e.c.confirmDialog=async(title,text)=>{
      asked++;assert.equal(title,'恢复伴读数据');assert.match(text,/^将恢复 0 本书及其对话、插图、语音，同编号内容会被覆盖。$/);
      assert.equal(writers,0);assert.deepEqual(e.calls,[]);return answer;
    };
    e.c.blobStore.createReaderPackageWriter=()=>{writers++;return {};};
    await e.run();assert.equal(asked,1);assert.equal(writers,answer===true?1:0);
    assert.deepEqual(e.calls,answer===true?['write','save','render']:[]);
    assert.equal(e.c.coreadImportDataFile.busy,false);assert.equal(e.c.viewReleased,true);
  }
});
test('a completed writer cannot merge preferences or repaint a different reader owner',async()=>{
  const e=fixture();let release,captured;e.c.applyCoreadPackageData=async(data,options)=>{assert.equal(typeof options.check,'function');options.check();captured=options.coread();await new Promise(r=>release=r);return {ok:1};};
  const old=e.c.settings.coread,pending=e.run();await new Promise(r=>setImmediate(r));e.c.settings={coread:{newer:true}};
  release();await pending;assert.equal(captured,old);assert.deepEqual(e.calls,[]);assert.equal(e.c.coreadImportDataFile.busy,false);assert.match(e.notices.at(-1),/已写入内容保留/);
});

test('failed and invalid items never end with a success notice, and interrupted progress survives',async()=>{
  const e=fixture();e.c.applyCoreadPackageData=async(data,{progress})=>{progress.failed=2;progress.invalid=1;};await e.run();
  assert.equal(e.levels.at(-1),'warning');assert.match(e.notices.at(-1),/失败 2 项，格式无效 1 项/);
  e.c.applyCoreadPackageData=async(data,{progress})=>{progress.ok=1;throw Error('stopped');};await e.run();
  assert.equal(e.levels.at(-1),'error');assert.match(e.notices.at(-1),/未完成：已导入 1 本书原件/);assert.equal(e.c.coreadImportDataFile.busy,false);
});

for(const phase of ['read','confirm','write'])test('reader '+phase+' stops on a closed page and releases its listener',async()=>{
  const e=fixture();let release;
  const fn={read:'readCoreadPackageFile',confirm:'confirmDialog',write:'applyCoreadPackageData'}[phase];
  e.c[fn]=()=>new Promise(r=>release=r);
  const pending=e.run();await new Promise(r=>setImmediate(r));e.c.pageChanged=true;
  release(phase==='read'?{books:[]}:true);await pending;
  assert.deepEqual(e.calls,[]);assert.equal(e.c.viewReleased,true);assert.equal(e.c.coreadImportDataFile.busy,false);assert.match(e.notices.at(-1),/page changed/);
});

for(const phase of ['read','confirm','write'])test('reader '+phase+' stops when another operation begins without treating itself as a conflict',async()=>{
  for(const lane of ['voice','reader','focus','director','image','transfer']){
    const e=fixture();let release;
    const fn={read:'readCoreadPackageFile',confirm:'confirmDialog',write:'applyCoreadPackageData'}[phase];
    e.c[fn]=()=>new Promise(r=>release=r);
    const pending=e.run();await new Promise(r=>setImmediate(r));assert.equal(typeof release,'function','own busy flag cannot stop the import');
    e.c.competingActivity={[lane]:true};release(phase==='read'?{books:[]}:true);await pending;
    assert.deepEqual(e.calls,[]);assert.equal(e.c.coreadImportDataFile.busy,false);assert.equal(e.c.viewReleased,true);
    assert.match(e.notices.at(-1),/其他任务已开始/);
  }
});
