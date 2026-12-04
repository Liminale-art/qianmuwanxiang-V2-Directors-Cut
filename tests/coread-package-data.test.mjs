import test from 'node:test';
import assert from 'node:assert/strict';
import {applyCoreadPackageData,createCoreadImportProgress} from '../features/reader/qianmu-reader-package.js';
import {isPlainObject} from '../qianmu-storyboard-utils.js';
// 解出的媒体是真 Blob；图片与封面按文件头认类型，所以带 PNG 文件头（包里写的类型不算数）
const PNG=Uint8Array.of(0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A);
const blobOf=(data,mime='')=>new Blob([PNG,String(data)],{type:mime});
function fixture(fail=''){
  const calls=[],warnings=[],state={books:[{id:'old',title:'before'},{id:'untouched'}]};
  const blobStore=Object.fromEntries(['putBookWithCover','putReaderChat','putReaderImageByKey','putReaderVectors','bulkPutAudio','pushRetLog'].map(name=>[name,async(...args)=>{
    if(name==='bulkPutAudio')args[0]=Array.from(args[0]);
    calls.push([name,...args]);if(name===fail)throw Error('synthetic failure');return name==='bulkPutAudio'?{added:1}:undefined;
  }]));
  const options={blobStore,coread:()=>state,isPlainObject,base64ToBlob:blobOf,warn:(...args)=>warnings.push(args)};
  const data={books:[{meta:{id:'old',title:'updated'},fullText:'new content',coverB64:'cover'},{meta:{id:'new',title:'added'}}],
    chats:[{key:'chat::old',rec:{messages:['fixture']}}],images:[{key:'old::1',b64:'image'}],vectors:[{key:'chat::old',rec:{vecs:{}}}],
    audio:[{key:'audio',b64:'sound',meta:{source:'old'},createdAt:10}],retrievalLogs:[{id:2,at:20},{id:1,at:10}]};
  return {calls,warnings,state,options,data};
}
test('the extracted writer retains store order, overwrite semantics, metadata and counts',async()=>{
  const e=fixture(),result=await applyCoreadPackageData(e.data,e.options);
  assert.deepEqual(result,{ok:2,coverOk:1,chatOk:1,imageOk:1,vectorOk:1,audioOk:1,logOk:2,failed:0,invalid:0,skipped:0,noText:0,prefsUnreadable:0});
  assert.deepEqual(e.calls.map(c=>c[0]),['putBookWithCover','putBookWithCover','putReaderChat','putReaderImageByKey','putReaderVectors','bulkPutAudio','pushRetLog','pushRetLog']);
  assert.deepEqual(e.state.books.map(b=>b.id),['new','old','untouched']);assert.equal(e.state.books[1].title,'updated');assert.equal(e.state.books[1].hasCover,true);
  assert.equal(e.calls[0][2].fullText,'new content');assert.equal(e.calls[0][3].type,'image/png');assert.equal(await e.calls[0][3].slice(8).text(),'cover');assert.equal(e.calls[1][3],null);assert.equal(e.calls[5][1][0].meta.source,'coread');
  assert.deepEqual(e.calls.slice(-2).map(c=>c[1]),[{at:10},{at:20}]);assert.ok(e.calls.slice(-2).every(c=>c[2]===50));
});
test('moving the writer does not change existing independent failure or invalid-row behavior',async()=>{
  const e=fixture('putBookWithCover');e.data.chats.unshift(null);e.data.images.unshift({});
  const result=await applyCoreadPackageData(e.data,e.options);assert.equal(result.ok,0);assert.equal(result.chatOk,1);assert.equal(result.imageOk,1);
  assert.deepEqual(e.state.books,[{id:'old',title:'before'},{id:'untouched'}]);assert.equal(e.warnings.length,2);
  assert.equal(result.failed,2);assert.equal(result.invalid,2);
  assert.equal(result.coverOk,0,'a failed book-cover unit cannot publish a saved cover');
});

test('cover decoding failure occurs before overwriting its book and does not claim saved metadata',async()=>{
  const e=fixture();e.options.base64ToBlob=(data,mime)=>{if(data==='cover')throw Error('decode failed');return blobOf(data,mime);};
  const result=await applyCoreadPackageData(e.data,e.options);
  assert.equal(result.ok,1);assert.equal(result.coverOk,0);assert.equal(result.failed,1);
  assert.equal(e.calls.some(call=>call[0]==='putBookWithCover'&&call[1]==='old'),false);
  assert.equal(e.state.books.find(book=>book.id==='old').title,'before');
  assert.equal(result.chatOk,1,'independent categories keep their existing partial-import behavior');
});

test('a legacy pack keeps an indexed local cover but restores the incoming progress without mutating its source',async()=>{
  for(const hasCover of [true,false,undefined]){
    const e=fixture();Object.assign(e.state.books[0],{hasCover,progress:80});
    const data={books:[{meta:{id:'old',title:'restored',hasCover:false,progress:20,custom:{keep:'legacy'}},fullText:'restored prose'}]},before=structuredClone(data);
    const result=await applyCoreadPackageData(data,e.options),meta=e.state.books.find(book=>book.id==='old');
    assert.equal(meta.hasCover,!!hasCover);assert.equal(meta.progress,20);assert.equal(meta.title,'restored');
    assert.deepEqual(meta.custom,{keep:'legacy'});assert.deepEqual(data,before);assert.notEqual(meta,data.books[0].meta);
    assert.equal(result.ok,1);assert.equal(result.coverOk,0,'retained local covers are not counted as newly restored');
  }
});
test('legacy book-only packs remain supported without calling absent media categories',async()=>{
  const e=fixture();const result=await applyCoreadPackageData({books:[]},e.options);
  assert.equal(Object.values(result).every(n=>n===0),true);assert.deepEqual(e.calls,[]);
});

test('restored originals retain import-time book metadata without changing the incoming package',async()=>{
  const e=fixture(),meta={id:'old',title:'Book',author:'Author',progress:37,lastChapterIndex:3,lastScrollRatio:0.4,custom:{legacy:true}},before=structuredClone(meta);
  await applyCoreadPackageData({books:[{meta,fullText:'prose'}]},e.options);
  const stored=e.calls[0][2].meta;
  assert.deepEqual(stored,{...before,mode:'text'});assert.notEqual(stored,meta);assert.deepEqual(meta,before);
  e.state.books[0].progress=90;
  assert.equal(stored.progress,37,'raw metadata describes the import, not subsequent reading progress');
});

test('metadata survives a committed original when a stale owner prevents publishing its shelf entry',async()=>{
  const e=fixture(),stored=new Map();let current=true,saves=0;
  e.options.progress=createCoreadImportProgress();e.options.check=()=>{if(!current)throw Error('stale');};e.options.onBookIndexed=()=>saves++;
  e.options.blobStore.putBookWithCover=async(id,record)=>{stored.set(id,structuredClone(record));current=false;};
  await assert.rejects(applyCoreadPackageData({books:[{meta:{id:'old',title:'Restored',progress:42,lastChapterIndex:2},fullText:'prose'}]},e.options),/stale/);
  assert.equal(stored.get('old').meta.progress,42);assert.equal(stored.get('old').meta.lastChapterIndex,2);
  assert.equal(e.state.books[0].title,'before');assert.equal(saves,0,'preservation must not write the old import into a new owner');
  assert.equal(e.options.progress.ok,1);assert.equal(e.options.progress.failed,0);
});

for(const method of ['putBookWithCover','putReaderChat','putReaderImageByKey','putReaderVectors','bulkPutAudio','pushRetLog'])test(method+' cannot resume the remaining import after its guard expires',async()=>{
  for(const fail of [false,true]){
    const e=fixture();e.options.progress=createCoreadImportProgress();let release,current=true;
    e.options.check=()=>{if(!current)throw Error('stale import');};
    e.options.blobStore[method]=async(...args)=>{e.calls.push([method,...args]);await new Promise(r=>release=r);if(fail)throw Error('late database failure');return method==='bulkPutAudio'?{added:1}:undefined;};
    const pending=applyCoreadPackageData(e.data,e.options);await new Promise(r=>setImmediate(r));assert.equal(typeof release,'function');
    const before=e.calls.length;current=false;release();await assert.rejects(()=>pending,/stale import/);
    assert.equal(e.calls.length,before,'no subsequent category or record writes');assert.deepEqual(e.warnings,[],'stale state must not be swallowed as an ordinary row failure');
    if(method==='putBookWithCover')assert.equal(e.state.books[0].title,'before','no stale index writeback');
    if(!fail){const key={putBookWithCover:'ok',putReaderChat:'chatOk',putReaderImageByKey:'imageOk',putReaderVectors:'vectorOk',bulkPutAudio:'audioOk',pushRetLog:'logOk'}[method];assert.ok(e.options.progress[key]>0,'completed work remains counted after the guard throws');if(method==='putBookWithCover')assert.equal(e.options.progress.coverOk,1,'both committed originals remain counted');}
  }
});
test('an already stale package cannot start its first write',async()=>{
  const e=fixture();e.options.check=()=>{throw Error('stale import');};
  await assert.rejects(()=>applyCoreadPackageData(e.data,e.options),/stale import/);assert.deepEqual(e.calls,[]);
});

test('each committed shelf entry requests persistence before awaiting the next book or category',async()=>{
  const e=fixture(),events=[];e.options.onBookIndexed=()=>events.push('save:'+e.state.books.filter(b=>b.id!=='untouched').map(b=>b.id).join(','));
  for(const method of ['putBookWithCover','putReaderChat']){const original=e.options.blobStore[method];e.options.blobStore[method]=async(...args)=>{events.push(method+':'+args[0]);return original(...args);};}
  await applyCoreadPackageData(e.data,e.options);
  assert.deepEqual(events,['putBookWithCover:old','save:old','putBookWithCover:new','save:new,old','putReaderChat:chat::old']);
});

test('a shelf-save failure stops later writes without reclassifying or discarding the committed original',async()=>{
  const e=fixture();e.options.progress=createCoreadImportProgress();e.options.onBookIndexed=()=>{throw Error('host save failed');};
  await assert.rejects(applyCoreadPackageData(e.data,e.options),/书目保存请求未确认/);
  assert.equal(e.options.progress.ok,1);assert.equal(e.options.progress.coverOk,1);assert.equal(e.options.progress.failed,0);
  assert.equal(e.calls.length,1);assert.equal(e.state.books[0].title,'updated');assert.deepEqual(e.warnings,[]);
});

test('failed originals and stale completed writes cannot publish a shelf-save request',async()=>{
  const e=fixture('putBookWithCover');let saves=0;e.options.onBookIndexed=()=>saves++;
  await applyCoreadPackageData(e.data,e.options);assert.equal(saves,0);
  let current=true;e.options.check=()=>{if(!current)throw Error('stale');};e.options.blobStore.putBookWithCover=async()=>{current=false;};
  await assert.rejects(applyCoreadPackageData(e.data,e.options),/stale/);assert.equal(saves,0);
});

test('audio batch reports committed rows before interruption without losing previous failures',async()=>{
  const e=fixture('putBookWithCover');e.options.progress=createCoreadImportProgress();let current=true;
  e.options.check=()=>{if(!current)throw Error('stale import');};
  e.options.blobStore.bulkPutAudio=async(entries,{onProgress})=>{
    onProgress({added:2,skipped:1,failed:1});current=false;throw Error('late interruption');
  };
  await assert.rejects(()=>applyCoreadPackageData(e.data,e.options),/stale import/);
  assert.equal(e.options.progress.audioOk,2);assert.equal(e.options.progress.skipped,1);
  assert.equal(e.options.progress.failed,3,'two earlier book failures plus one audio failure');
  assert.equal(e.options.progress.logOk,0);
});

test('audio is decoded only as the writer requests it, not all at once before the first commit',async()=>{
  const e=fixture(),events=[];let release;
  const data={books:[],audio:[{key:'a',b64:'a'},{key:'b',b64:'b'}]};
  e.options.base64ToBlob=data=>{events.push('decode:'+data);return blobOf(data);};
  e.options.blobStore.bulkPutAudio=async(entries,{onProgress})=>{
    assert.equal(Array.isArray(entries),false);let added=0;
    for(const entry of entries){events.push('write:'+entry.key);if(entry.key==='a')await new Promise(r=>release=r);onProgress({added:++added,skipped:0,failed:0});}
    return {added,skipped:0,failed:0};
  };
  const pending=applyCoreadPackageData(data,e.options);await new Promise(r=>setImmediate(r));
  assert.deepEqual(events,['decode:a','write:a']);release();const result=await pending;
  assert.deepEqual(events,['decode:a','write:a','decode:b','write:b']);assert.equal(result.audioOk,2);
});

test('lazy decoder failures remain counted alongside earlier and per-audio write failures',async()=>{
  const e=fixture('putBookWithCover');e.data.audio=[{key:'a',b64:'ok'},{key:'b',b64:'bad'},{key:'c',b64:'ok'}];
  e.options.base64ToBlob=data=>{if(data==='bad')throw Error('decode failed');return blobOf(data);};
  e.options.blobStore.bulkPutAudio=async(entries,{onProgress})=>{
    const result={added:0,failed:0,skipped:0};for(const entry of entries){result[entry.key==='a'?'failed':'added']++;onProgress({...result});}return result;
  };
  const result=await applyCoreadPackageData(e.data,e.options);assert.equal(result.failed,4);assert.equal(result.audioOk,1);assert.equal(result.logOk,2);
});

test('a scope change after one audio commit stops before decoding the next original',async()=>{
  const e=fixture(),decoded=[];let current=true;e.options.progress=createCoreadImportProgress();
  e.options.check=()=>{if(!current)throw Error('stale import');};
  e.options.base64ToBlob=data=>{decoded.push(data);return blobOf(data);};
  e.options.blobStore.bulkPutAudio=async(entries,{onProgress})=>{for(const _ of entries){onProgress({added:1});current=false;}return {added:1};};
  await assert.rejects(applyCoreadPackageData({books:[],audio:[{key:'a',b64:'one'},{key:'b',b64:'two'}]},e.options),/stale import/);
  assert.deepEqual(decoded,['one']);assert.equal(e.options.progress.audioOk,1);
});
