import vm from 'node:vm';
import * as centerView from '../../features/reader/qianmu-reader-center-view.js';
import * as promptsView from '../../features/reader/qianmu-reader-prompts-view.js';
import {defaultChapterRange} from '../../features/reader/qianmu-reader-scope.js';
import {spokenWindow,withoutSpoken,normalizeCoreadSource,coreadUncoveredTextRanges,COREAD_PROMPT_KINDS,COREAD_PROMPT_LABELS} from '../../qianmu-reader.js';
import {uniqueClean} from '../../qianmu-storyboard-utils.js';
import {storyboardFunctionSource as section} from './storyboard-form-fixture.mjs';

export const coreadCenterFunctions=['renderMemSwitch','renderCoreadCenterStatus',
  'coreadGuideSteps','coreadGuideCurrent','coreadGuideTargetClass','renderCoreadGuide','renderCoreadPackBar'].map(section).join('\n');

export function createCoreadCenterFixture(){
  const trace=[],inputs={meta:{title:'Book<&',progress:60},fallback:{progress:40},safe:[{id:1}]};
  const c=vm.createContext({...centerView,...promptsView,readerContentCache:null,COREAD_MEMORY_ENABLED:true,coreadGuideStep:null,
    readerDialog:{bookId:'book',readBoundary:{progress:12.5},slices:[{id:1},{id:2},{id:3}]},
    coreadBookMeta:id=>{trace.push(['meta',id]);return inputs.meta;},
    coreadCurrentReadBoundarySync:id=>{trace.push(['boundary',id]);return inputs.fallback;},
    coreadSafeSlices:(rows,boundary,memory)=>{trace.push(['safe',rows,boundary,memory]);return inputs.safe;},
    htmlEscape:value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')});
  vm.runInContext(coreadCenterFunctions,c);return {c,trace,inputs};
}

export const coreadRecordsFunctions=['renderMemRecordsTab'].map(section).join('\n');
export function createCoreadRecordsFixture(){
  const f=createCoreadCenterFixture(),{c,trace,inputs}=f;
  inputs.linkAvailable=false;inputs.linked=false;c.yimuCompanionBridge={linkAvailable:()=>inputs.linkAvailable};c.coreadLinkLinked=()=>inputs.linked;c.coreadLinkSync={state:()=>inputs.linkState||''};
  c.reader={normalizeCoreadSource,coreadUncoveredTextRanges,defaultChapterRange,COREAD_PROMPT_KINDS,COREAD_PROMPT_LABELS};c.coreadComicRecord=()=>null;
  c.coreadPromptTab='dialog';c.coreadOpenCards=new Set();
  Object.assign(c.readerDialog,{messages:Array.from({length:8},()=>({text:'fixture'})),cursor:3});
  c.coreadGuideTargetClass=target=>{trace.push(['guide',target]);return target==='records'?' sd-reader-tour-target':'';};
  const m={summaryPrompts:{dialog:[],book:[],comic:[],stage:[]},promptPresets:[]};
  vm.runInContext(coreadRecordsFunctions,c);return {...f,m};
}

export const coreadApiFunctions=['renderMemModelRow','renderMemProfileRow','renderMemApiActions','renderSummaryApiCard'].map(section).join('\n');
export function createCoreadApiFixture(){
  const f=createCoreadCenterFixture();vm.runInContext(coreadApiFunctions,f.c);return f;
}

export const coreadInjectFunctions=['coreadSliceSourceLabel','coreadSliceSourceClass','renderMemInjectTab'].map(section).join('\n');
export function createCoreadInjectFixture(){
  const f=createCoreadCenterFixture(),{c,trace,inputs}=f;
  c.reader={normalizeCoreadSource,spokenWindow,withoutSpoken};c.coreadCompanion=()=>({recentDialogueCount:inputs.window||200});c.coreadComicRecord=()=>null;c.uniqueClean=uniqueClean;c.COREAD_DEFAULT_DICT='default';c.coreadCurrentDictId='';c.coreadOpenCards=new Set();
  Object.assign(inputs,{recent:[],recall:[],dict:{},bound:[]});
  // 检索池（阶段顶替细切片）的组装在 qianmu-reader.js 另有测试；这里只记调用顺序，池默认等于可见切片。
  c.coreadRecallPoolFor=(boundary,memory)=>{trace.push(['pool',boundary,memory]);return inputs.pool||inputs.safe;};
  c.coreadRecentSlices=(n,pool)=>{trace.push(['recent',n,pool]);return inputs.recent;};
  c.coreadRecallSlices=(query,n,exclude,pool)=>{trace.push(['recall',query,n,exclude,pool]);return inputs.recall;};
  c.coreadActiveDict=pool=>{trace.push(['dict',pool]);return inputs.dict;};
  c.coreadBoundDicts=()=>{trace.push(['bound']);return inputs.bound;};
  c.readerDialog.messages=[];
  const m={recallScanMessages:2,recentInject:1,recallCount:3,dictBooks:[{id:'default',name:'默认词册',pairs:{}}]};
  vm.runInContext(coreadInjectFunctions,c);return {...f,m};
}
