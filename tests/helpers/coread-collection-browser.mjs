// Real shelf handlers and dialog adapters; synthetic host transport and books only.
import assert from 'node:assert/strict';
import {storyboardFunctionSource as section} from './storyboard-form-fixture.mjs';

export async function checkCollectionMutationBrowser(page,run=true) {
  await page.evaluate(functions=>{
    window.MODAL_ID='story-director-modal';window.RUNTIME_LOCK_KEY='shelfRuntime';window.shelfRuntime={};window.coreadOpenRequestId=0;window.activeTab='coread';
    const baseRender=window.renderModal;
    window.renderModal=()=>{window.shelfRenders++;baseRender();};
    window.uid=()=> 'new-folder';window.toast=(...args)=>shelfNotices.push(args);
    function openDialog(content,initial){
      const dialog=document.createElement('dialog');dialog.id='shelf-popup-fixture';
      dialog.style.cssText='box-sizing:border-box;width:min(320px,90vw)';
      if(typeof content==='string')dialog.textContent=content;else dialog.append(content);
      if(initial!==undefined){const input=document.createElement('input');input.id='shelf-name-fixture';input.value=initial;input.style.width='90%';dialog.append(input);}
      const ok=document.createElement('button'),cancel=document.createElement('button');ok.textContent='确定';cancel.textContent='取消';
      ok.id='shelf-popup-ok';cancel.id='shelf-popup-cancel';dialog.append(ok,cancel);document.body.append(dialog);dialog.showModal();
      return new Promise(resolve=>{
        const finish=value=>{dialog.close();dialog.remove();resolve(value);};
        ok.onclick=()=>finish(initial!==undefined?dialog.querySelector('input').value:true);
        cancel.onclick=()=>finish(initial!==undefined?null:false);
        dialog.oncancel=event=>{event.preventDefault();cancel.click();};
      });
    }
    class Popup {constructor(content){this.content=content;}show(){return openDialog(this.content);}}
    Popup.show={input:(title,text,value)=>openDialog(title+' '+text,value),confirm:(title,text)=>openDialog(title+' '+text)};
    window.ctx=()=>({Popup,POPUP_TYPE:{CONFIRM:1}});
    window.coreadShowPopup??=(popup,shown=popup.show())=>shown;
    window.eval(functions);
    window.prepareCollectionMutation=()=>{
      window.coread=()=>shelfData;resetShelfFixture();window.settings={enabled:true,coread:shelfData};window.coread=()=>settings.coread;
      shelfRuntime={};coreadOpenRequestId++;coreadCollectionDraft=null;shelfSeriesOpen='';shelfSearchField='all';document.getElementById(MODAL_ID).classList.add('open');
      shelfData.libViewMode='list';renderModal();window.shelfRenders=0;window.shelfNotices=[];shelfCalls=[];
    };
  },['promptInput','confirmDialog','coreadCaptureCollectionMutation','coreadOwnPopup','coreadRenameCollection','coreadDissolveCollection','coreadChooseCollectionForBooks'].map(section).join('\n'));
  if(!run)return null;   // 只装好公用夹具，给后面几段用
  const results=[];
  for(const width of [320,360,430,1100])for(const action of ['rename','dissolve','move'])for(const change of ['none','normalize','reopen','owner','runtime','changed','cancel']){
    await page.setViewportSize({width,height:898});await page.evaluate(()=>prepareCollectionMutation());
    const selectors={rename:'.sd-reader-collection-edit',dissolve:'.sd-reader-collection-dissolve'};
    if(action==='move'){
      await page.locator('.sd-reader-batch-mode').tap();
      await page.locator('.sd-reader-book-check[data-book="a"]').check();await page.locator('.sd-reader-batch-collect').tap();
      await page.locator('.sd-reader-collection-pick').selectOption('folder');
    }else await page.locator(selectors[action]).tap();
    await page.locator('#shelf-popup-fixture').waitFor();
    if(action==='rename')await page.locator('#shelf-name-fixture').fill('New collection');
    await page.evaluate(({change,action})=>{
      if(change==='normalize')coreadCollections();
      if(change==='reopen')renderModal();
      if(change==='owner')settings={enabled:true,coread:structuredClone(shelfData)};
      if(change==='runtime')shelfRuntime={};
      if(change==='changed'){
        if(action==='move')shelfData.collections=[];
        else shelfData.collections[0].name='Concurrent change';
      }
      window.collectionBefore={data:JSON.stringify([shelfData,settings.coread]),renders:shelfRenders};
    },{change,action});
    await page.locator(change==='cancel'?'#shelf-popup-cancel':'#shelf-popup-ok').tap();
    await page.evaluate(()=>new Promise(r=>setTimeout(r,0)));
    const result=await page.evaluate(()=>({before:collectionBefore,data:JSON.stringify([shelfData,settings.coread]),
      saves:shelfCalls.filter(c=>c[0]==='save').length,renders:shelfRenders,notices:shelfNotices,collections:settings.coread.collections}));
    const label=width+':'+action+':'+change;
    if(!['none','normalize'].includes(change)){
      assert.equal(result.data,result.before.data,label);assert.equal(result.saves,0,label);assert.equal(result.renders,result.before.renders,label);
      assert.equal(result.notices.length,change==='changed'?1:0,label);
    }else{
      assert.equal(result.saves,1,label);assert.equal(result.renders,1,label);
      if(action==='rename')assert.equal(result.collections[0].name,'New collection',label);
      if(action==='dissolve')assert.equal(result.collections.length,0,label);
      if(action==='move')assert.ok(result.collections[0].bookIds.includes('a'),label);
    }
    assert.equal(await page.locator('#shelf-popup-fixture').count(),0,label);results.push({width,action,change});
  }
  // 新建合集在书架里进行：命名栏跟着重绘留住，点书即归入；换了账户的草稿不落库。
  for(const width of [320,360,430,1100])for(const action of ['create','nested'])for(const change of ['none','pick','reopen','owner','book-removed','cancel','escape','empty','duplicate']){
    await page.setViewportSize({width,height:898});await page.evaluate(()=>prepareCollectionMutation());
    if(action==='create')await page.locator('.sd-reader-collection-create').tap();
    else{
      await page.locator('.sd-reader-batch-mode').tap();await page.locator('.sd-reader-book-check[data-book="a"]').check();await page.locator('.sd-reader-batch-collect').tap();
      await page.locator('.sd-reader-collection-pick').selectOption('__new__');await page.locator('#shelf-popup-ok').tap();
    }
    const name=page.locator('.sd-reader-newcol-name'),label=width+':'+action+':'+change;await name.waitFor();
    assert.equal(await name.evaluate(el=>document.activeElement===el),true,label+' name focused');
    assert.equal(await page.locator('.sd-reader-row.is-picked').count(),action==='nested'?1:0,label+' carried selection');
    const bar=await page.locator('.sd-reader-newcol').boundingBox();assert.ok(bar.x>=0&&bar.x+bar.width<=width+1,label+' draft bar fits');
    await name.fill(change==='empty'?'  ':change==='duplicate'?'collection':'New collection');
    if(change==='pick'){
      await page.locator('.sd-reader-row[data-book="b"] .sd-reader-row-title').tap();
      assert.equal(await page.locator('.sd-reader-newcol-count').innerText(),action==='nested'?'2 本':'1 本',label);
      assert.equal(await page.evaluate(()=>shelfCalls.some(c=>c[0]==='open')),false,label+' picking does not open');
    }
    await page.evaluate(change=>{
      if(change==='reopen')renderModal();
      if(change==='owner')settings={enabled:true,coread:structuredClone(shelfData)};
      if(change==='book-removed')shelfData.books=shelfData.books.filter(b=>b.id!=='a');
      shelfNotices=[];shelfCalls=[];window.collectionBefore=JSON.stringify([shelfData.collections,settings.coread.collections]);
    },change);
    if(change==='reopen')assert.equal(await name.inputValue(),'New collection',label+' name survives repaint');
    if(change==='escape')await name.press('Escape');
    else await page.locator(change==='cancel'?'.sd-reader-newcol-cancel':'.sd-reader-newcol-ok').tap();
    const result=await page.evaluate(()=>({before:collectionBefore,data:JSON.stringify([shelfData.collections,settings.coread.collections]),collections:settings.coread.collections,
      saves:shelfCalls.filter(c=>c[0]==='save').length,notices:shelfNotices,open:!!document.querySelector('.sd-reader-newcol')}));
    if(['none','pick','reopen','book-removed'].includes(change)){
      const wanted=[...(action==='nested'&&change!=='book-removed'?['a']:[]),...(change==='pick'?['b']:[])];
      assert.equal(result.collections.length,2,label);assert.equal(result.collections.at(-1).name,'New collection',label);
      assert.deepEqual([...result.collections.at(-1).bookIds].sort(),wanted,label);assert.ok(result.saves>=1,label);assert.equal(result.open,false,label);
      assert.deepEqual(result.notices.map(n=>n[1]),['success'],label);
    }else{
      assert.equal(result.data,result.before,label);assert.equal(result.saves,0,label);
      assert.equal(result.open,['owner','empty','duplicate'].includes(change),label);
      assert.deepEqual(result.notices.map(n=>n[1]),['empty','duplicate'].includes(change)?['warning']:[],label);
    }
    results.push({width,action,change});
  }
  return {cases:results.length,realHandlers:true,realDialogAdapters:true,hostPopup:'synthetic',results};
}
