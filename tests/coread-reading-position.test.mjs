import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {storyboardFunctionSource as section} from './helpers/storyboard-form-fixture.mjs';

// S3：读位由书视图报来（页首那个字、看到的最后一个字），不再是滚动比例。lastOffset 是真源，
// S6 起不再写派生的 lastScrollRatio，旧书留着的比例由收尾清理折进 lastOffset。
import * as model from '../features/reader/qianmu-reader-model.js';
import * as scope from '../features/reader/qianmu-reader-scope.js';
import {finishedChapter} from '../features/reader/qianmu-reader-proactive.js';
function fixture({meta={id:'b',lastChapterIndex:1,lastOffset:0}}={}){
  const timers=new Map(),saved=[],painted=[];let id=0;const pagesEl={textContent:''};
  const chapters=[{content:'a'.repeat(100)},{content:'b'.repeat(200)},{content:'c'.repeat(50)}];
  const projection=model.createProjection(chapters);
  const context=vm.createContext({readerView:{bookId:'b',chapterIndex:1,offset:40,seenTo:null},readerLocationTimer:null,readerContentCache:{bookId:'b',chapters,projection},
    reader:{...model,...scope,finishedChapter},readerProactive:null,coreadBookMeta:()=>meta,coread:()=>({}),readerLog:null,readerDialog:{loaded:false},nowMs:()=>1,Date,
    clearTimeout:key=>timers.delete(key),setTimeout:cb=>{timers.set(++id,cb);return id;},
    coreadQueueSave:()=>saved.push('queue'),coreadFlushSave:()=>saved.push('flush'),coreadMaybeAutoDistillText:()=>{},coreadComicAuto:async()=>{},
    coreadPaintReaderShell:()=>painted.push(context.readerView.chapterIndex),document:{querySelector:sel=>(sel.endsWith('.sd-reader-prog-pages')?pagesEl:null)}});
  vm.runInContext(['coreadReaderLocated','coreadSaveProgress','coreadReadAt','coreadReadPos','coreadProjectionOf'].map(section).join('\n'),context);
  return {context,timers,saved,meta,projection,painted,pagesEl};
}

test('the view reports the first visible and the last seen character; the save waits until the position settles', () => {
  const e=fixture();
  e.context.coreadReaderLocated({start:{ch:1,off:60},end:{ch:1,off:120}});
  e.context.coreadReaderLocated({start:{ch:1,off:70},end:{ch:1,off:130}});
  assert.equal(e.context.readerView.offset,70);assert.equal(e.context.readerView.seenTo,130);
  assert.equal(e.timers.size,1,'one pending save for a burst of positions');
  [...e.timers.values()][0]();
  assert.equal(e.meta.lastOffset,70,'lastOffset is the first visible character');
  assert.equal('lastScrollRatio' in e.meta,false,'no derived ratio is written any more (S6)');
  assert.equal(e.meta.progress,Math.round((100+130)/350*100),'progress follows the last seen character, the spoiler waterline');
  assert.deepEqual(e.saved,['queue']);
});
// S4：翻页跨进相邻单元、滚动接上下一章时，书视图报来的 start.ch 就是新的一章（晚到的旧位置由书视图自己压住，见 reader-paginator）。
test('a position in the next unit moves the chapter in place; the waterline may already sit in the unit after it', () => {
  const e=fixture();
  e.context.coreadReaderLocated({start:{ch:2,off:5},end:{ch:2,off:30},page:1,pages:4});
  assert.equal(e.context.readerView.chapterIndex,2);assert.deepEqual(e.painted,[2],'the shell repaints title and TOC in place');
  assert.equal(e.context.readerView.offset,5);assert.equal(e.pagesEl.textContent,'2 / 4','page indicator in the progress drawer');
  e.context.coreadReaderLocated({start:{ch:0,off:90},end:{ch:1,off:20}});
  assert.equal(e.context.readerView.chapterIndex,0);assert.equal(e.pagesEl.textContent,'','scroll mode: no page indicator');
  assert.equal(e.context.coreadReadAt('b',e.projection),120,'the last seen character in the next unit is the waterline');
  e.context.coreadReaderLocated({start:{ch:0,off:95},end:{ch:0,off:99}});
  assert.deepEqual(e.painted,[2,0],'same chapter: no repaint');
});
test('read position: open book uses what is on screen, a closed book its stored offset, no offset the chapter start', () => {
  const e=fixture();
  assert.equal(e.context.coreadReadAt('b',e.projection),140,'before the view reports: the page start');
  e.context.readerView.seenTo=180;assert.equal(e.context.coreadReadAt('b',e.projection),280);
  e.context.readerView=null;e.meta.lastOffset=33;assert.equal(e.context.coreadReadAt('b',e.projection),133);
  delete e.meta.lastOffset;e.meta.lastScrollRatio=.5;assert.equal(e.context.coreadReadAt('b',e.projection),100,'an old ratio is not read (the S6 cleanup folds it into lastOffset)');
});
test('offsets beyond the chapter are clamped before they are stored', () => {
  const e=fixture();e.context.readerView.offset=999;e.context.coreadSaveProgress({summarize:false});
  assert.equal(e.meta.lastOffset,200);
});

// 阅读中写设置节流：每次 saveSettings 都会把整份 ST 设置传上去。滚动 30 秒最多 6 次；页面藏起时攒着的那次立刻写。
function saveFixture(){
  let now=1_000_000,id=0;const timers=new Map(),saves=[],listeners=new Map();
  const document={visibilityState:'visible',addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:(name,fn)=>{if(listeners.get(name)===fn)listeners.delete(name);}};
  const context=vm.createContext({document,nowMs:()=>now,saveSettings:()=>saves.push(now),COREAD_SAVE_EVERY_MS:5000,coreadSaveTimer:null,coreadSaveAt:0,
    setTimeout:(fn,ms)=>{timers.set(++id,{fn,at:now+ms});return id;},clearTimeout:key=>timers.delete(key)});
  vm.runInContext(`${section('coreadQueueSave')}\n${section('coreadFlushSave')}\nvar coreadSaveOnHide = () => { if (document.visibilityState === 'hidden') coreadFlushSave(); };`,context);
  const advance=ms=>{const end=now+ms;for(;;){const due=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!due)break;now=due[1].at;timers.delete(due[0]);due[1].fn();}now=end;};
  return {context,saves,timers,listeners,document,advance,start:now};
}
test('thirty seconds of scrolling upload the settings at most six times, the last position included',()=>{
  const e=saveFixture();
  for(let t=0;t<30000;t+=100){e.context.coreadQueueSave();e.advance(100);}
  const inWindow=e.saves.filter(at=>at<e.start+30000);
  assert.ok(inWindow.length<=6,`${inWindow.length} uploads`);assert.ok(inWindow.length>=5,'still saved while reading');
  e.advance(5000);assert.equal(e.timers.size,0,'the last pending save went out');
  assert.ok(e.saves.at(-1)>=e.start+29900,'the final position is written');
});
test('hiding the page or closing the book writes the pending save at once',()=>{
  const e=saveFixture();e.context.coreadQueueSave();assert.equal(e.saves.length,1);
  e.advance(1000);e.context.coreadQueueSave();assert.equal(e.saves.length,1);assert.equal(e.timers.size,1);assert.ok(e.listeners.has('visibilitychange'));
  e.document.visibilityState='hidden';e.listeners.get('visibilitychange')();
  assert.equal(e.saves.length,2);assert.equal(e.timers.size,0);assert.equal(e.listeners.has('visibilitychange'),false,'no listener left behind');
  e.document.visibilityState='visible';e.advance(100);e.context.coreadQueueSave();assert.equal(e.timers.size,1);
  e.context.coreadFlushSave();assert.equal(e.saves.length,3);assert.equal(e.timers.size,0);
});
