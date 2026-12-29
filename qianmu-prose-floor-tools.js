import {createRevisionFloor} from './features/prose/qianmu-revision-floor.js';
import {createProseAssistantFloorTools} from './qianmu-prose-assistant-floor.js?v=1.59.452';
import {createProseHive} from './features/prose/qianmu-prose-hive.js?v=1.59.507';
import {configureStAccountStorage} from './qianmu-st-account-storage.js';
import {scheduleQianmuIdlePreload} from './qianmu-idle-preload.js?v=1.59.484';
import {createProseAssistantRenameCoordinator} from './features/prose/qianmu-prose-assistant-rename.js';
import {loadLocalChunk} from './qianmu-feature-runtime.js?v=1.59.425';
import {createTextCollectionHost} from './features/text-collection/qianmu-text-collection-host.js?v=1.59.484';
export {injectStoryboardMessageButtons,isCharacterFloor} from './features/prose/qianmu-prose-floor-entries.js?v=1.59.440';

// One host refresh/cleanup path for the assistant and detached hive.
export function createProseFloorTools(options){
  configureStAccountStorage({resolveNamespace:options.resolveNamespace,isCurrent:options.isCurrent,headers:options.headers||(()=>({}))});
  let renames=null;const bindRenames=()=>{renames??=createProseAssistantRenameCoordinator(options);renames.refresh();};
  const assistant=createProseAssistantFloorTools({...options,assistantHistoryFactory:async input=>{await renames?.settled(input.source);return options.assistantHistoryFactory?options.assistantHistoryFactory(input):(await loadLocalChunk('./qianmu-prose-assistant-native.js?v=1.59.414')).openNativeProseAssistantHistory(input);},assistantConversationFactory:async input=>{await renames?.settled(input.source);return options.assistantConversationFactory?options.assistantConversationFactory(input):(await loadLocalChunk('./qianmu-prose-assistant-conversations.js')).openProseAssistantConversations(input);}});
  let hive=null,disposed=false,stopPreload=null,collection=null;
  const collectionHost=()=>collection??=createTextCollectionHost(options);
  // The selection chip offers 收藏 wherever the floor itself shows the heart.
  const revision=createRevisionFloor({...options,collection:{can:element=>collectionHost().canCollect(element),save:(element,text)=>collectionHost().collectSelection(element,text),excerpt:(element,text)=>collectionHost().collectSelection(element,text,true)}});
  return Object.freeze({openAssistant:()=>assistant.openAssistant(),
    openCollection:()=>{const opening=collectionHost().open();options.pending?.('正文收藏','正在读取收藏…',opening);return opening;},
    exportCollection:button=>collectionHost().exportBackup(button),
    importCollection:(file,input)=>collectionHost().importBackup(file,input),
    clearCollection:config=>collectionHost().clear(config),
    collectionStorageSummary:async valid=>{try{return await collectionHost().summary(valid)??{status:'unavailable'};}catch{return {status:'unavailable'};}},
    collectionClick:event=>collection?.handleClick(event)===true,
    excerptCollection:()=>collectionHost().excerptCollection(),
    refreshCollection:(root,id)=>{revision.refresh(root,id);collectionHost().refresh(root);},
    refresh(root){revision.refresh(root);bindRenames();assistant.bindRoot(root);collectionHost().refresh(root);},
    get assistantBusy(){return assistant.busy;},
    assistantStorageSummary:valid=>assistant.storageSummary(valid),
    cleanupAssistant:(...args)=>assistant.cleanupStorage(...args),
    exportAssistantLibrary:button=>assistant.exportAssistantLibrary(button),
    importAssistantLibrary:(file,input)=>assistant.importAssistantLibrary(file,input),
    get assistantDetached(){return hive?.detached===true;},
    configureHive(config){disposed=false;bindRenames();hive?.dispose();hive=createProseHive({...config,open:()=>assistant.openAssistant(),applyIcons:options.applyIcons});stopPreload?.();stopPreload=scheduleQianmuIdlePreload({...options,isBusy:()=>{const stream=options.getContext?.().streamingProcessor;return stream&&!stream.isStopped&&!stream.isFinished;}});},
    renderHive(){hive?.render();},bindHive(...args){hive?.bind(...args);},
    dispose(){revision.dispose();disposed=true;renames?.close();renames=null;stopPreload?.();stopPreload=null;hive?.dispose();hive=null;assistant.disposeFloor();collection?.dispose();collection=null;}});
}
