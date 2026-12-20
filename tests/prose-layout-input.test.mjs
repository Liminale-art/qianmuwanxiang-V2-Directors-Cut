import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {storyboardFunctionSource as section} from './helpers/storyboard-form-fixture.mjs';
import {proseThinPlan} from '../features/prose/qianmu-prose-thin.js';
const source=await readFile(new URL('../index.js',import.meta.url),'utf8');
// 排版默认值在 qianmu-default-settings.js，滑杆定义仍在 index.js
const defaultsSource=await readFile(new URL('../qianmu-default-settings.js',import.meta.url),'utf8');
const constants=defaultsSource.slice(defaultsSource.indexOf('export const PROSE_LAYOUT_DEFAULTS ='),defaultsSource.indexOf('export const DEFAULT_SETTINGS =')).replace('export const','const')
  +source.slice(source.indexOf('const PROSE_LAYOUT_CONTROLS ='),source.indexOf('const PROSE_LAYOUT_STORAGE_KEY ='));
function fixture(key,initial){
  const layout={[key]:initial};let applied=0,persisted=0,previewed=0,ended=0;
  const field=type=>{let value=String(initial),writes=0;const listeners=new Map();return {
    type,dataset:{proseKey:key},style:{setProperty(){},removeProperty(){}},classList:{add(){},remove(){}},get value(){return value;},set value(next){value=next;writes++;},get writes(){return writes;},
    draft(next){value=next;},addEventListener(name,listener){listeners.set(name,listener);},emit(name,event={}){listeners.get(name)?.(event);},blur(){this.emit('blur');}
  };};
  const range=field('range'),number=field('number'),root={querySelectorAll:()=>[range,number],closest:()=>null,classList:{toggle(){}}};
  const context=vm.createContext({proseLayoutSettings:()=>layout,applyProseLayout:()=>applied++,persistProseLayout:()=>persisted++,proseLayoutPreview:()=>previewed++,proseLayoutEndPreview:()=>ended++});
  vm.runInContext(constants+section('proseLayoutFormatValue')+section('bindFloorProseNumberControls'),context);context.bindFloorProseNumberControls(root);
  return {layout,range,number,applied:()=>applied,persisted:()=>persisted,previewed:()=>previewed,ended:()=>ended,type(value){number.draft(value);number.emit('input');}};
}
test('width drafts can be cleared and typed from 1 through 16 to 160 without clamping or caret-buffer replacement',()=>{
  const e=fixture('contentWidth',80);
  for(const text of ['','1','16']){e.type(text);assert.equal(e.number.value,text);assert.equal(e.layout.contentWidth,80);assert.equal(e.number.writes,0);}
  e.type('160');assert.equal(e.number.value,'160');assert.equal(e.layout.contentWidth,160);assert.equal(e.range.value,'160');
  assert.equal(e.number.writes,0);assert.equal(e.applied(),1);assert.equal(e.persisted(),1);
});
test('middle-digit deletion and insertion never assign back to the active numeric input',()=>{
  const e=fixture('contentWidth',120);e.type('12');assert.equal(e.layout.contentWidth,120);e.type('128');assert.equal(e.layout.contentWidth,128);
  assert.equal(e.number.value,'128');assert.equal(e.number.writes,0);assert.equal(e.persisted(),1);
});
test('decimal and negative drafts stay intact until commit, including trailing zeros and zero itself',()=>{
  const e=fixture('horizontalOffset',2.5);
  for(const text of ['','-','-.']){e.type(text);assert.equal(e.layout.horizontalOffset,2.5);assert.equal(e.number.writes,0);}
  e.type('-0.');assert.equal(e.number.value,'-0.');e.type('-0.50');assert.equal(e.number.value,'-0.50');assert.equal(e.layout.horizontalOffset,-.5);assert.equal(e.number.writes,0);
  e.number.emit('change');assert.equal(e.number.value,'-0.5');assert.equal(e.number.writes,1);e.number.emit('blur');assert.equal(e.number.writes,1);
  e.type('0');assert.equal(e.layout.horizontalOffset,0);
});
test('commit clamps out-of-range drafts and restores the last valid value for empty or nonfinite text without default resets',()=>{
  const e=fixture('contentWidth',120);e.type('3');assert.equal(e.number.value,'3');assert.equal(e.layout.contentWidth,120);
  e.number.emit('blur');assert.equal(e.layout.contentWidth,36);assert.equal(e.number.value,'36');
  e.type('999');assert.equal(e.layout.contentWidth,36);e.number.emit('change');assert.equal(e.layout.contentWidth,160);
  for(const invalid of ['','-','1e999','invalid']){e.type(invalid);e.number.emit('blur');assert.equal(e.number.value,'160');assert.equal(e.layout.contentWidth,160);}
});
test('formatting is delayed until finishing the field and identical live values cause no layout or save churn',()=>{
  const e=fixture('lineHeight',1.8);e.type('1.8000');assert.equal(e.number.value,'1.8000');assert.equal(e.applied(),0);assert.equal(e.persisted(),0);
  e.number.emit('blur');assert.equal(e.number.value,'1.8');assert.equal(e.applied(),0);
  e.type('1.835');assert.equal(e.number.value,'1.835');assert.equal(e.layout.lineHeight,1.835);
  e.number.emit('blur');assert.equal(e.number.value,'1.83');assert.equal(e.layout.lineHeight,1.83);
});
test('IME composition is not interrupted and Enter commits only after composition has finished',()=>{
  const e=fixture('fontSize',18);e.number.emit('compositionstart');e.type('24');e.number.emit('change');
  e.number.emit('keydown',{key:'Enter',preventDefault:()=>assert.fail('composition must not close keyboard')});assert.equal(e.layout.fontSize,18);
  e.number.emit('compositionend');assert.equal(e.layout.fontSize,24);assert.equal(e.number.writes,0);
  e.number.draft('99');let prevented=false;e.number.emit('keydown',{key:'Enter',preventDefault:()=>prevented=true});
  assert.equal(prevented,true);assert.equal(e.layout.fontSize,32);assert.equal(e.number.value,'32');
  e.number.draft('20');e.number.emit('input',{isComposing:true});assert.equal(e.layout.fontSize,32);
});
test('dragging only previews; release applies and saves once, with the paired input kept in step',()=>{
  const e=fixture('contentWidth',80);e.range.emit('pointerdown');
  for(const value of ['100','120','142']){e.range.draft(value);e.range.emit('input');}
  assert.equal(e.layout.contentWidth,142);assert.equal(e.number.value,'142');
  assert.equal(e.previewed(),3);assert.equal(e.applied(),0);assert.equal(e.persisted(),0);
  e.range.emit('pointerup');assert.equal(e.applied(),1);assert.equal(e.persisted(),1);assert.equal(e.ended(),1);
  e.range.emit('change');assert.equal(e.applied(),1,'松手已落定，change 不再重做');assert.equal(e.persisted(),1);
});
test('a release that only fires change (no pointerup) still applies and saves once',()=>{
  const e=fixture('fontWeight',0);e.range.draft('37');e.range.emit('input');assert.equal(e.applied(),0);
  e.range.emit('change');assert.equal(e.layout.fontWeight,37);assert.equal(e.applied(),1);assert.equal(e.persisted(),1);
  e.range.emit('pointerup');assert.equal(e.applied(),1);
});

test('letter spacing accepts hundredth-em values and clamps both directions at 2em on commit',()=>{
  const e=fixture('letterSpacing',0);
  for(const value of ['-2','-0.25','0','0.01','1.99','2']){e.type(value);assert.equal(e.layout.letterSpacing,Number(value));assert.equal(e.number.value,value);}
  e.type('10');assert.equal(e.layout.letterSpacing,2);e.number.emit('blur');assert.equal(e.number.value,'2');
  e.type('-10');assert.equal(e.layout.letterSpacing,2);e.number.emit('change');assert.equal(e.layout.letterSpacing,-2);assert.equal(e.number.value,'-2');
  e.range.draft('0.37');e.range.emit('input');assert.equal(e.layout.letterSpacing,.37);assert.equal(e.number.value,'0.37');
});

test('previously saved wide spacing is normalized into the new 2em bounds without changing other preferences',()=>{
  for(const [value,expected] of [[-10,-2],[10,2],[-.37,-.37],[.37,.37],[0,0]]){
    const settings={proseLayout:{letterSpacing:value,fontSize:24}},context=vm.createContext({settings,isPlainObject:value=>!!value&&typeof value==='object',clone:value=>JSON.parse(JSON.stringify(value)),mergeDefaults:(value,defaults)=>{for(const [key,fallback] of Object.entries(defaults)) if(!(key in value)) value[key]=fallback;}});
    vm.runInContext(constants+section('proseLayoutSettings'),context); const layout=context.proseLayoutSettings();
    assert.equal(layout.letterSpacing,expected);assert.equal(layout.fontSize,24);
  }
});
test('the actual floor navigator uses this single binding path, with no old per-keystroke numeric setter',()=>{
  const open=section('openFloorNavigator');assert.match(open,/bindFloorProseNumberControls\(root\)/);assert.doesNotMatch(open,/setProseNumber|control\.addEventListener\('input'/);
});

test('weight -100..100: stroke above zero, the thinning filter below zero, nothing at zero; quote stays independent',()=>{
  const helpers=source.slice(source.indexOf('function proseLayoutMobileContentWidth'),source.indexOf('let proseLayoutPreviewNodes'));
  const context=vm.createContext({proseThinPlan});vm.runInContext(helpers+';globalThis.run=(l,dpr)=>Object.fromEntries(proseLayoutCssValues(l,proseThinPlan(l,dpr)));globalThis.flags=(l)=>proseThinFlags(proseThinPlan(l,2));',context);
  const base={fontSize:16,quoteFontSize:16,letterSpacing:0,lineHeight:1.8,paragraphGap:.45,indent:2,contentWidth:80,horizontalOffset:0};
  const v=(fontWeight,quoteFontWeight,dpr=2)=>context.run({...base,fontWeight,quoteFontWeight},dpr);
  for(const name of ['--sd-prose-stroke-width','--sd-prose-quote-stroke-width'])assert.equal(name in v(0,0),false,name);
  assert.doesNotMatch(Object.keys(v(-100,-100)).join(' '),/font-weight/,'变细不再写 font-weight');
  assert.equal(v(1,0)['--sd-prose-stroke-width'],'0.00030em');assert.equal(v(100,0)['--sd-prose-stroke-width'],'0.03000em');
  assert.equal('--sd-prose-stroke-width' in v(-50,0),false,'变细不描边');
  // 引用与正文各管各的：0 就是不改，不跟正文加粗也不跟正文变细。
  assert.equal(v(60,0)['--sd-prose-quote-stroke-width'],'0px','正文加粗、引用为 0：引用不描边');
  assert.equal(v(60,-50)['--sd-prose-quote-stroke-width'],'0px','引用变细不接正文描边');
  assert.equal(v(60,20)['--sd-prose-quote-stroke-width'],'0.00600em');
  // 正文收边会连带引用：引用收得少就用描边补回，补多少跟少收的量成正比；设备像素比 1 时少补一些。
  assert.equal(v(-100,0)['--sd-prose-quote-stroke-width'],'0.285px');
  assert.equal(v(-50,0)['--sd-prose-quote-stroke-width'],'0.142px');
  assert.equal(v(-100,-50)['--sd-prose-quote-stroke-width'],'0.142px');
  assert.equal(v(-100,0,1)['--sd-prose-quote-stroke-width'],'0.48px');
  assert.equal(v(-80,40)['--sd-prose-quote-stroke-width'],'calc(0.01200em + 0.228px)','正文变细、引用加粗：加粗的描边上再补回');
  assert.equal('--sd-prose-quote-stroke-width' in v(-30,-80),false,'引用收得比正文多：不补描边');
  assert.equal('--sd-prose-quote-stroke-width' in v(-40,-40),false);
  assert.deepEqual({...context.flags({fontWeight:-10,quoteFontWeight:0})},{body:true,quote:false},'正文变细、引用为 0：引用不另挂滤镜');
  assert.deepEqual({...context.flags({fontWeight:-10,quoteFontWeight:-40})},{body:true,quote:true},'引用比正文细：引用上再收差额');
  assert.deepEqual({...context.flags({fontWeight:-40,quoteFontWeight:-40})},{body:true,quote:false});
  assert.deepEqual({...context.flags({fontWeight:30,quoteFontWeight:-1})},{body:false,quote:true});
  assert.deepEqual({...context.flags({fontWeight:30,quoteFontWeight:0})},{body:false,quote:false});
});
