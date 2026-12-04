import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import * as storyboard from '../features/storyboard/qianmu-storyboard.js';
import * as comfyView from '../qianmu-comfy-workbench.js';
import {createFeatureRuntime,createLocalChunkLoader} from '../qianmu-feature-runtime.js';
import { createStoryboardFormFixture, storyboardFunctionSource as section } from './helpers/storyboard-form-fixture.mjs';
const graph={node:{class_type:'TestNode',inputs:{text:'%qianmu_prompt%',width:'%qianmu_width%',cfg:'%qianmu_cfg%'}}};

test('Comfy daily UI separates connection/workflow and only exposes real bound controls',()=>{
  const {content}=createStoryboardFormFixture({family:'comfy',workflow:graph});
  assert.match(content,/sd-comfy-workbench/);assert.match(content,/data-storyboard-engine="model"/);assert.match(content,/data-storyboard-engine="comfy"/);
  assert.match(content,/<b>连接<\/b>/);assert.match(content,/data-storyboard-card="comfy-workflow"/);assert.match(content,/sd-comfy-open-library/);
  assert.match(content,/data-storyboard-field="width"/);assert.match(content,/data-storyboard-field="cfg"/);
  assert.doesNotMatch(content,/data-storyboard-field="(?:height|sampler|scheduler|novelSm)"|sd-storyboard-model-picker|sd-storyboard-provider|sd-storyboard-tag-quick|sd-storyboard-open-artist-library|sd-storyboard-param-vibes/);
  assert.equal((content.match(/class="text_pole sd-storyboard-workflow"/g)||[]).length,0,'large JSON lives in dedicated editor, not the daily page');
  assert.equal((content.match(/data-storyboard-field="comfyOutputNodeId"/g)||[]).length,0,'output selection moved with its JSON to the editor');
});

test('workflow settings default collapsed; blank/invalid documents remain repairable and markup is escaped',()=>{
  const base={profile:{comfyWorkflow:JSON.stringify(graph)},capabilities:{},workflowNodes:1};
  const collapsed=comfyView.renderComfyWorkbench(base);assert.doesNotMatch(collapsed, /data-storyboard-card="comfy-workflow" open/);
  for(const variant of [{profile:{comfyWorkflow:''}},{workflowNotice:'bad <script>'},{collapsed:{'comfy-workflow':false}}])assert.match(comfyView.renderComfyWorkbench({...base,...variant}),/data-storyboard-card="comfy-workflow" open/);
  const html=comfyView.renderComfyWorkbench({...base,profile:{comfyWorkflow:'{"value":"</textarea><script>bad()</script>"}'},workflowNotice:'</textarea><script>bad()</script>'});
  assert.doesNotMatch(html,/<script>/);assert.match(html,/&lt;script&gt;/);
});

test('retired Comfy prompt and role controls stay absent even with populated old settings',()=>{
  const html=comfyView.renderComfyWorkbench({profile:{comfyCharacterEnabled:true,comfyWorkflow:JSON.stringify(graph)},capabilities:{supportsNativeNegative:true,width:true},promptLayer:{positive:'legacy prefix',negative:'legacy suffix'}});
  assert.doesNotMatch(html,/data-comfy-character-action|comfy-prompt|sd-storyboard-prompt-textarea|legacy prefix|legacy suffix/);
  assert.match(html,/工作流设置/);assert.match(html,/连续场景/);assert.match(html,/data-storyboard-field="width"/);
});

test('model interface does not list Comfy as another model family but keeps its API controls',()=>{
  const {content}=createStoryboardFormFixture({family:'novel'});
  assert.doesNotMatch(content,/<option value="comfy"/);assert.match(content,/sd-storyboard-provider/);assert.match(content,/sd-model-picker-input-row/);
  assert.doesNotMatch(content,/sd-comfy-workflow-card/);
});

test('both workbenches have exactly one global capture configuration, outside either engine',()=>{
  for(const family of ['novel','banana','comfy']) {
    const fixture=createStoryboardFormFixture({family,workflow:graph});
    const html=fixture.content;
    for(const className of ['sd-storyboard-enabled','sd-storyboard-auto-generate','sd-storyboard-compiler-api','sd-storyboard-prompt-preset']) {
      assert.equal((html.match(new RegExp(`class="[^"]*\\b${className}\\b[^"]*"`,'g'))||[]).length,1,className);
    }
    assert.equal((html.match(/data-generation-field="minImages"/g)||[]).length,1);
    assert.doesNotMatch(html,/sd-storyboard-auto-capture|自动提取生成词/);
    assert.ok(html.indexOf('sd-storyboard-capture-settings')<html.indexOf('sd-storyboard-engine-modes'));
    const own=family==='comfy'?fixture.context.renderStoryboardComfyCreate(fixture.state):fixture.context.renderStoryboardModelCreate(fixture.state);
    assert.doesNotMatch(own,/sd-storyboard-automation-card|sd-storyboard-compiler-api|sd-storyboard-context-depth|sd-storyboard-prompt-preset|data-generation-field|sd-storyboard-composition-mode/);
  }
});

test('global capture remains accessible with a failed lazy Comfy view or invalid model selection',()=>{
  const fixture=createStoryboardFormFixture({family:'comfy',workflow:graph});
  fixture.context.storyboardComfyViewRuntime=null;fixture.context.storyboardComfyViewError='failed';
  let html=fixture.context.renderStoryboardCreate(fixture.state);
  assert.match(html,/sd-storyboard-enabled/);assert.match(html,/sd-comfy-view-retry/);
  fixture.context.storyboardComfyViewError='exhausted';
  html=fixture.context.renderStoryboardCreate(fixture.state);
  assert.match(html,/刷新 ST 页面/);assert.doesNotMatch(html,/sd-comfy-view-retry/);
  fixture.context.storyboardComfyViewRuntime=comfyView;fixture.state.profiles.comfy.model='not-a-workflow';
  html=fixture.context.renderStoryboardCreate(fixture.state);
  assert.match(html,/sd-storyboard-enabled/);assert.match(html,/sd-storyboard-model-card/);
});

test('capture and engine fold state is independent; opening a fresh disabled installation is discoverable',()=>{
  const fixture=createStoryboardFormFixture({family:'comfy',enabled:false,workflow:graph});
  assert.match(fixture.content,/data-storyboard-card="capture-settings" open/);
  fixture.state.collapsedCards['capture-settings']=true;
  fixture.state.collapsedCards['comfy-prompt']=true;fixture.state.collapsedCards['comfy-params']=true;fixture.state.collapsedCards['comfy-connection']=true;
  const html=fixture.context.renderStoryboardCreate(fixture.state);
  for(const key of ['capture-settings','comfy-prompt','comfy-params','comfy-connection'])assert.doesNotMatch(html,new RegExp(`data-storyboard-card="${key}" open`));
  fixture.state.source='novel';const novel=fixture.context.renderStoryboardCreate(fixture.state);
  for(const key of ['model','prompt','params'])assert.match(novel,new RegExp(`data-storyboard-card="${key}" open`));
  const restored=storyboard.normalizeStoryboardState(structuredClone(fixture.state));
  assert.equal(restored.collapsedCards['capture-settings'],true);assert.equal(restored.collapsedCards['comfy-params'],true);
});

test('workflow presentation cannot import global automation or queue by shared fragment injection',()=>{
  const shared=Object.fromEntries(['modes','automation','production','context','worldbook','promptPreset','generation','composition','queue','recent'].map(key=>[key,`GLOBAL_${key}`]));
  const html=comfyView.renderComfyWorkbench({profile:{},capabilities:{}},shared);
  assert.doesNotMatch(html,/GLOBAL_|工作流提示补充/);assert.match(html,/工作流设置/);
});

test('manual variants belong to the bound engine, never the common per-floor budget',()=>{
  const fixture=createStoryboardFormFixture({family:'comfy',workflow:{...graph,latent:{class_type:'TestBatch',inputs:{count:'%qianmu_count%'}}}});
  const common=fixture.context.renderStoryboardCaptureSettings(fixture.state),engine=fixture.context.renderStoryboardComfyCreate(fixture.state);
  assert.doesNotMatch(common,/data-storyboard-field="count"/);assert.match(common,/data-generation-field="concurrency"/);
  assert.match(engine,/data-storyboard-field="count"/);assert.doesNotMatch(engine,/data-generation-field=/);
  const unbound=createStoryboardFormFixture({family:'comfy',workflow:graph});assert.doesNotMatch(unbound.context.renderStoryboardComfyCreate(unbound.state),/data-storyboard-field="count"/);
});

test('VPS with local Comfy explains actual host and does not imply built-in tunnelling',()=>{
  const fixture=createStoryboardFormFixture({family:'comfy',workflow:graph});
  assert.match(fixture.content,/本机地址指运行 ST 的设备，不是打开页面的手机或电脑/);
  assert.match(fixture.content,/跨设备仍需已有安全连接/);
  assert.doesNotMatch(fixture.content,/连接方式说明|自动开通|已配对/);
});

test('engine changes save the old form and restore independent scroll without touching queued snapshots',()=>{
  const state=storyboard.createStoryboardDefaults();state.source='banana';const saved=[],renders=[];let loading=false;
  const root={isConnected:true,querySelector:()=>loading?{}:null};const queued=structuredClone(state.profiles),before=structuredClone(queued);
  const context=vm.createContext({...storyboard,storyboardState:()=>state,storyboardPageScrolls:new Map([['create',71],['create:comfy',192]]),storyboardPendingRestoreScroll:0,
    storyboardCaptureWorkbench:()=>saved.push(state.source),storyboardRememberPageScroll:()=>{},saveSettings:()=>{},renderModal:()=>renders.push(state.source)});
  vm.runInContext(['storyboardPageKey','storyboardChangeWorkbenchEngine'].map(section).join('\n'),context);
  context.storyboardChangeWorkbenchEngine(root,'comfy');assert.equal(state.source,'comfy');assert.equal(state.lastModelSource,'banana');assert.equal(context.storyboardPendingRestoreScroll,192);
  loading=true;context.storyboardChangeWorkbenchEngine(root,'model');assert.equal(state.source,'banana');assert.equal(context.storyboardPendingRestoreScroll,71);
  assert.deepEqual(saved,['banana']);assert.deepEqual(renders,['comfy','banana']);assert.deepEqual(queued,before);
  assert.equal(storyboard.normalizeStoryboardState({...state,source:'comfy',lastModelSource:'banana'}).lastModelSource,'banana');
  assert.equal(storyboard.normalizeStoryboardState({...state,source:'comfy',lastModelSource:'comfy'}).lastModelSource,'novel');
});

test('Comfy never invents provider prompt prefixes but remembers user supplied additions',()=>{
  const state=storyboard.createStoryboardDefaults();let context=vm.createContext({...storyboard,storyboardState:()=>state,STORYBOARD_GENERIC_PROMPT_DEFAULTS:{positive:'generic default',negative:'generic negative'},STORYBOARD_NAI_QUALITY_DEFAULTS:{},STORYBOARD_NAI_NEGATIVE_DEFAULTS:{}});
  vm.runInContext(['storyboardPromptDefaultsKey','storyboardProviderPromptDefaults'].map(section).join('\n'),context);
  assert.equal(context.storyboardProviderPromptDefaults('comfy','comfy-workflow').positive,'');
  state.promptDefaults[context.storyboardPromptDefaultsKey('comfy','comfy-workflow')]={positive:'my workflow words',negative:'my exclusion'};
  assert.equal(context.storyboardProviderPromptDefaults('comfy','comfy-workflow').positive,'my workflow words');
  assert.equal(context.storyboardProviderPromptDefaults('banana','gemini-2.5-flash-image').positive,'generic default');
});

test('lazy Comfy view never loads for another mode, repaints a departed page or retries itself forever',async()=>{
  for(const scenario of ['other','success','departed','error','retry']){
    const state={source:scenario==='other'?'novel':'comfy',view:'create'},page={isConnected:true},root={isConnected:true,querySelector:()=>page};let calls=0,renders=0;
    const context=vm.createContext({storyboardState:()=>state,storyboardComfyViewRuntime:null,storyboardComfyViewError:scenario==='retry'?'load_failed':'',renderModal:()=>renders++,
      featureRuntime:{load:async key=>{calls++;assert.equal(key,'comfyWorkbench');if(scenario==='departed')page.isConnected=false;if(scenario==='error')throw Error('network');return comfyView;}}});
    vm.runInContext(section('storyboardLoadComfyView'),context);
    await context.storyboardLoadComfyView(root,scenario==='retry');
    assert.equal(calls,scenario==='other'?0:1);assert.equal(renders,['success','error','retry'].includes(scenario)?1:0);
    await context.storyboardLoadComfyView(root);assert.equal(calls,scenario==='other'?0:1);
  }
});

test('Comfy loading card retains Retry for transient imports, then refresh guidance without a dead button',async()=>{
  let imports=0,renders=0;const load=createLocalChunkLoader({pause:async()=>{},importer:async()=>{imports++;throw new TypeError('Failed to fetch dynamically imported module');}});
  const runtime=createFeatureRuntime({comfyWorkbench:()=>load('./qianmu-comfy-workbench.js?v=test')});
  const state={source:'comfy',view:'create'},page={isConnected:true},root={isConnected:true,querySelector:()=>page};
  const context=vm.createContext({storyboardState:()=>state,storyboardComfyViewRuntime:null,storyboardComfyViewError:'',featureRuntime:runtime,renderModal:()=>renders++});
  vm.runInContext(['renderStoryboardComfyCreate','storyboardLoadComfyView'].map(section).join('\n'),context);
  for(let attempt=1;attempt<=4;attempt++){
    await context.storyboardLoadComfyView(root,attempt>1);
    assert.equal(imports,attempt*2);
    const html=context.renderStoryboardComfyCreate(state);
    if(attempt<4)assert.match(html,/sd-comfy-view-retry/);
    else{assert.match(html,/刷新 ST 页面/);assert.doesNotMatch(html,/sd-comfy-view-retry/);}
  }
  assert.equal(renders,4);
  await context.storyboardLoadComfyView(root,true);assert.equal(imports,8);
  assert.doesNotMatch(context.renderStoryboardComfyCreate(state),/sd-comfy-view-retry/);
});

test('import is data-only, bounded and cannot overwrite another editor after a delayed file read',async()=>{
  for(const scenario of ['valid','invalid','canvas','empty','large','departed','edited']){
    const state={source:'comfy',view:'create',collapsedCards:{}},field={value:'old',isConnected:true,dataset:{}},root={isConnected:true,querySelector:()=>field};let reads=0,saves=0,renders=0;const notices=[];
    const context=vm.createContext({...storyboard,storyboardState:()=>state,storyboardCaptureWorkbench:()=>saves++,saveSettings:()=>{},renderModal:()=>renders++,toast:text=>notices.push(text)});
    vm.runInContext(section('storyboardImportComfyWorkflow'),context);
    const file={size:scenario==='large'?2*1024*1024+1:50,text:async()=>{reads++;if(scenario==='departed')field.isConnected=false;if(scenario==='edited')field.value='new';return scenario==='invalid'?'{':scenario==='empty'?'{}':scenario==='canvas'?'{"nodes":[]}':JSON.stringify(graph);}};
    assert.equal(await context.storyboardImportComfyWorkflow(root,file),scenario==='valid');assert.equal(saves,scenario==='valid'?1:0);assert.equal(renders,scenario==='valid'?1:0);
    if(scenario==='large')assert.equal(reads,0);if(scenario==='invalid')assert.equal(field.value,'old');if(scenario==='edited')assert.equal(field.value,'new');
  }
});

test('Comfy title and source-scoped position are read-only and preserve existing page routes',()=>{
  const state={view:'create',source:'comfy'},context=vm.createContext({storyboardState:()=>state});
  vm.runInContext(['storyboardPageKey','storyboardPageTitle'].map(section).join('\n'),context);
  assert.equal(context.storyboardPageTitle(state),'COMFY WORKBENCH');assert.equal(context.storyboardPageKey(state),'create:comfy');
  state.source='novel';assert.equal(context.storyboardPageKey(state),'create');assert.equal(context.storyboardPageTitle(state),'STORYBOARD');
  state.view='logs';assert.equal(context.storyboardPageTitle(state),'LOGS');
});

test('independent view is an on-demand shipped module and existing form controls retain their scoped baseline',async()=>{
  const source=await readFile(new URL('../index.js',import.meta.url),'utf8'),css=await readFile(new URL('../style.css',import.meta.url),'utf8'),release=JSON.parse(await readFile(new URL('../release-files.json',import.meta.url),'utf8'));
  assert.match(source,/load: \(\) => loadLocalChunk\('\.\/qianmu-comfy-workbench\.js\?v=/);assert.ok(release.files.includes('qianmu-comfy-workbench.js'));
  assert.match(css,/\.sd-storyboard-engine-modes[^{]*\{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.doesNotMatch(comfyView.renderComfyWorkbench({profile:{},capabilities:{}}),/<script|https?:\/\//);
});
