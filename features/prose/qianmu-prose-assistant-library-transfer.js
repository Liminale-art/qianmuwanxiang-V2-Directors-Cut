// Whole-library backup of 场外特助 conversations through the ST account files only: no backend plugin.
// Export reads the conversation index and each listed history; import adds what is absent and never overwrites.
import {createConfiguredStAccountStorage} from '../../qianmu-st-account-storage.js';
import {parseBoundedJson} from '../../qianmu-json-input.js';
import {proseAssistantAccountForNamespace} from './qianmu-prose-assistant-source.js';
import {PROSE_ASSISTANT_HISTORY_LIMITS,validateProseAssistantHistory} from './qianmu-prose-assistant-history-contract.js';
import {openProseAssistantConversations,validateProseAssistantConversationIndex,PROSE_ASSISTANT_CONVERSATIONS_LIMITS} from '../../qianmu-prose-assistant-conversations.js';

export const PROSE_ASSISTANT_LIBRARY_LIMITS=Object.freeze({bytes:64*1024*1024,nodes:4000000,parallel:4});
const TYPE='qianmu-assistant-library',LIMIT=PROSE_ASSISTANT_LIBRARY_LIMITS;
const exact=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const fail=message=>{throw Object.assign(new Error(message),{code:'prose_assistant_library'});};
const stampOf=at=>{const d=new Date(at),p=n=>String(n).padStart(2,'0');return `${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;};
async function each(items,work){
 let next=0;const run=async()=>{while(next<items.length){const index=next++;await work(items[index],index);}};
 await Promise.all(Array.from({length:Math.min(LIMIT.parallel,items.length)},run));
}

export function createProseAssistantLibraryTransfer({resolveNamespace,isCurrent,download,confirm,notify,storageFactory=createConfiguredStAccountStorage,cryptoImpl=globalThis.crypto,now=Date.now}={}){
 if([resolveNamespace,isCurrent,download,confirm].some(callback=>typeof callback!=='function'))throw TypeError('特助备份环境不可用');
 const slotOf=async key=>'assistant-'+Array.from(new Uint8Array(await cryptoImpl.subtle.digest('SHA-256',new TextEncoder().encode(key))),byte=>byte.toString(16).padStart(2,'0')).join('');
 // One account for the whole operation: the index, every history and the file must agree on it.
 async function session(){
  const live=()=>isCurrent()===true;if(!live())fail('页面已变化，请重试。');
  const namespace=await resolveNamespace(),account=await proseAssistantAccountForNamespace(namespace,{cryptoImpl});
  const guard=async()=>{if(!live()||await resolveNamespace()!==namespace||!live())fail('账户或页面已变化，未继续。');return true;};
  const source={scope:{namespace:account},key:JSON.stringify(['qianmu-prose-assistant-offstage-v1',account]),assertCurrent:live,guard};
  await guard();let catalogue=null,store=null;const close=()=>{catalogue?.close();store?.close();};
  try{
   catalogue=await openProseAssistantConversations({source,isCurrent:live,storageFactory,cryptoImpl,now});
   store=await storageFactory({maxBytes:PROSE_ASSISTANT_HISTORY_LIMITS.bytes+2048,isCurrent:live});
   if(await proseAssistantAccountForNamespace(store.namespace,{cryptoImpl})!==account)fail('账户已变化，未继续。');
   const options=storageFactory===createConfiguredStAccountStorage?{guard:()=>live()}:{guard};
   return {account,catalogue,guard,close,read:async key=>store.read(await slotOf(key),options),
    write:async(key,value)=>store.write(await slotOf(key),value,{expectedFingerprint:null,...options})};
  }catch(cause){close();throw cause;}
 }

 // 数据管理里的「清理」：把目录里所有对话（含已归档）标为已删除。历史内容由调用方随后逐份清空。
 async function clearLibrary(){
  const opened=await session();
  try{
   const keys=opened.catalogue.view().entries.filter(entry=>!entry.deleted).map(entry=>entry.key);
   if(keys.length)await opened.catalogue.delete(keys);
   await opened.guard();return {status:'cleared',deleted:keys.length};
  }finally{opened.close();}
 }

 async function exportLibrary(){
  const opened=await session();
  try{
   const index=opened.catalogue.view(),listed=index.entries.filter(entry=>!entry.deleted),found=new Map();
   // A listed conversation with no saved document has no messages yet; it is not part of a backup.
   await each(listed,async entry=>{const record=await opened.read(entry.key);if(record.exists)found.set(entry.key,structuredClone(validateProseAssistantHistory(record.value,entry.key)));});
   await opened.guard();const entries=listed.filter(entry=>found.has(entry.key));
   if(!entries.length){notify?.('没有可导出的特助对话。','info');return {status:'empty',exported:0};}
   const at=now(),payload={type:TYPE,version:1,exportedAt:new Date(at).toISOString(),account:opened.account,
    index:{entries,defaults:index.defaults.filter(item=>found.has(item.key))},histories:entries.map(entry=>({key:entry.key,history:found.get(entry.key)}))};
   const blob=new Blob([JSON.stringify(payload)],{type:'application/json'});
   if(blob.size>LIMIT.bytes)fail('对话总量超过 64 MB，无法整库导出。');
   await download(blob,`qianmu-assistant-library-${stampOf(at)}.json`);
   notify?.(`已导出 ${entries.length} 个特助对话。`,'success');return {status:'exported',exported:entries.length};
  }finally{opened.close();}
 }

 function parse(text,account){
  let payload;try{payload=parseBoundedJson(text,{maxBytes:LIMIT.bytes,maxDepth:16,maxNodes:LIMIT.nodes,label:'特助备份'});}catch{fail('备份文件无法读取或过大，未导入。');}
  if(payload?.type!==TYPE||payload.version!==1)fail('这不是场外特助的整库备份，未导入。');
  if(payload.account!==account)fail('这份备份属于其他账户，未导入。');
  const invalid=()=>fail('备份内容不完整，未导入。');
  if(!exact(payload,['type','version','exportedAt','account','index','histories'])||typeof payload.exportedAt!=='string'||!exact(payload.index,['entries','defaults'])
   ||!Array.isArray(payload.index.entries)||!Array.isArray(payload.histories)||payload.histories.length!==payload.index.entries.length)invalid();
  try{
   if(payload.index.entries.some(entry=>entry?.deleted!==false))invalid();
   if(payload.index.entries.length)validateProseAssistantConversationIndex({version:3,account,revision:1,entries:payload.index.entries,defaults:payload.index.defaults},account);
   else if(payload.index.defaults?.length!==0)invalid();
   payload.histories.forEach((item,index)=>{if(!exact(item,['key','history'])||item.key!==payload.index.entries[index].key)invalid();validateProseAssistantHistory(item.history,item.key);});
  }catch{invalid();}
  return payload;
 }

 async function importLibrary(file){
  if(!file||typeof file.text!=='function')fail('请选择备份文件。');if(file.size>LIMIT.bytes)fail('备份文件无法读取或过大，未导入。');
  const text=await file.text(),opened=await session();
  try{
   const payload=parse(text,opened.account),local=new Set(opened.catalogue.view().entries.map(entry=>entry.key)),histories=new Map(payload.histories.map(item=>[item.key,item.history]));
   const wanted=payload.index.entries.filter(entry=>!local.has(entry.key)),write=[],adopt=[];
   // Absent documents are written. An identical one is the trace of an earlier interrupted import and is only listed again.
   await each(wanted,async entry=>{const record=await opened.read(entry.key);if(!record.exists)write.push(entry);else if(same(record.value,histories.get(entry.key)))adopt.push(entry);});
   await opened.guard();const total=payload.index.entries.length,planned=write.length+adopt.length;
   if(!planned){notify?.(`已导入 0 个特助对话，${total} 个已存在。`,'info');return {status:'imported',imported:0,skipped:total};}
   if(local.size+planned>PROSE_ASSISTANT_CONVERSATIONS_LIMITS.entries)fail('最近对话目录已满，未导入。');
   if(await confirm('导入场外特助',`将导入 ${planned} 个对话，已有的不覆盖。`)!==true)return {status:'cancelled',imported:0,skipped:0};
   await opened.guard();
   await each(write,async entry=>{
    const history=histories.get(entry.key);
    try{const saved=await opened.write(entry.key,history);if(!same(saved.value,history))fail('保存结果不一致，未继续。');adopt.push(entry);}
    catch(cause){if(cause?.code!=='st_account_storage_conflict')throw cause;}
   });
   const keys=new Set(adopt.map(entry=>entry.key)),ordered=payload.index.entries.filter(entry=>keys.has(entry.key));
   const result=ordered.length?await opened.catalogue.adopt(ordered,{defaults:payload.index.defaults}):{adopted:[]};
   const imported=result.adopted.length,skipped=total-imported;
   notify?.(`已导入 ${imported} 个特助对话，${skipped} 个已存在。`,'success');return {status:'imported',imported,skipped};
  }finally{opened.close();}
 }
 return Object.freeze({exportLibrary,importLibrary,clearLibrary});
}
