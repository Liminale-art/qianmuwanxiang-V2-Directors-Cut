import {qianmuIconMarkup} from '../../qianmu-icon-renderer.js?v=1.59.478';
import {QIANMU_HIVE_COMMANDS} from '../quick-wheel/qianmu-hive-commands.js?v=1.59.477';
import {viewBox,snapToEdge,clampDrag,edgeLeft,clampEdgeTop,spaceOnEdge,takenOnEdge,bindEdgeEntry} from '../quick-wheel/qianmu-quick-edge.js';
// A detachable entry, not another assistant session. Geometry stays on this device.
export function createProseHive({open,geometry,clamp,palette,theme,outline,applyIcons,mount,canDock,closeWheel,commandId='assistant',storageKey='qianmu-prose-hive-device-v1',title='场外特助（拖回千幕归巢）',ariaLabel='打开场外特助',isHostPage=null,document=globalThis.document,window=globalThis.window}={}) {
  const key=storageKey;let state={detached:false,position:null,tone:'dark',edge:0,side:'',depth:null},layer=null,unmount=null,disposed=false,edgeCtl=null,shown=null;
  try { const saved=JSON.parse(window.localStorage.getItem(key));if(saved&&typeof saved.detached==='boolean')state={...state,...saved}; } catch {}
  const save=()=>{try{window.localStorage.setItem(key,JSON.stringify(state));}catch{/* Geometry failure must not prevent opening the assistant. */}};
  const isolate=event=>event.stopPropagation();
  function remove(){edgeCtl?.dispose();edgeCtl=null;unmount?.();unmount=null;layer?.remove();layer=null;}
  // 贴边（side）时 left 按藏进去的宽度算（贴边模块随后接管藏／露）；否则整个夹在屏内。
  const placeOf=size=>{if(!state.side)return clamp(state.position||{});const view=viewBox(window);return{x:edgeLeft(state.side,size,view,false,state.depth),y:clampEdgeTop(Number(state.position?.y),size,view)};};
  // 放下的位置：拖出边的部分就藏进去（藏多少由拖到哪定）并避开同一边别的入口，否则夹在屏内
  function settle(pos,button){const size=geometry(),view=viewBox(window),snapped=snapToEdge(clampDrag(pos,size,view),size,view);
    if(!snapped.side){state.position=clamp(pos);state.side='';state.depth=null;return;}
    state.side=snapped.side;state.depth=snapped.depth;state.position={x:snapped.x,y:spaceOnEdge(snapped.y,size,takenOnEdge(snapped.side,button,document),view)};}
  function render(){
    if(disposed)return;remove();if(!state.detached)return;
    const size=geometry(),position=placeOf(size),colors=palette(),tone=state.tone==='light'?'light':'dark';
    layer=document.createElement('div');layer.className=`qm-prose-hive-layer qm-prose-hive-${commandId} sd-hive-theme-${theme()}`;layer.dataset.qianmuTransient='';
    const entry=document.createElement('button');entry.type='button';entry.className=`sd-detached-notes-entry is-glass-${tone}`;
    entry.dataset.hiveTone=tone;entry.dataset.hiveEdgeIndex=String(Math.max(0,Math.trunc(Number(state.edge)||0)));
    entry.title=title;entry.setAttribute('aria-label',ariaLabel);
    const command=QIANMU_HIVE_COMMANDS.find(item=>item.id===commandId);
    entry.innerHTML=qianmuIconMarkup(command.glyph)+(outline||'');
    for(const [name,value] of Object.entries({'left':`${position.x}px`,'top':`${position.y}px`,'--sd-notes-entry-width':`${size.width}px`,'--sd-notes-entry-height':`${size.height}px`,'--sd-wheel-glass-fill':colors[tone+'Fill'],'--sd-wheel-icon':colors[tone+'Icon'],'--sd-wheel-edge':colors.edges[Math.max(0,Math.trunc(Number(state.edge)||0))%colors.edges.length]}))entry.style.setProperty(name,value);
    layer.append(entry);document.body.append(layer);applyIcons?.(layer);unmount=mount?.(layer);
    edgeCtl=bindEdgeEntry(entry,{side:state.side,size,depth:state.depth,layer,window,document});shown={width:size.width,height:size.height,side:state.side};
    // C-19：聊天工具包这类入口只在聊天页出现——ST 打开任一全屏抽屉（角色、世界书、设置…）时先收起来。
    if(typeof isHostPage==='function')syncHostPage();
    for(const type of ['mousedown','touchstart','click'])entry.addEventListener(type,isolate);
    bindDrag(entry,false);
  }
  // isHostPage 为 null 时（便笺、场外特助）不做任何额外判定，行为与原来一致。
  let hostObserver=null;
  function hostPageVisible(){
    if(typeof isHostPage!=='function')return true;
    try{return isHostPage()!==false;}catch{return true;}
  }
  function syncHostPage(){
    if(!layer)return;
    const visible=hostPageVisible();
    layer.hidden=!visible;
    if(!visible){layer.style.display='none';}else{layer.style.removeProperty('display');}
    if(hostObserver||typeof isHostPage!=='function')return;
    // ST 用 .drawer-content 的 openDrawer/closedDrawer 切换页面；只监听 class 变化，开销很小。
    hostObserver=typeof window.MutationObserver==='function'?new window.MutationObserver(syncHostPage):null;
    hostObserver?.observe(document.body,{attributes:true,attributeFilter:['class'],subtree:true});
  }
  function bindDrag(button,fromHive,layout={}){
    button.style.touchAction='none';
    let drag=null,suppressed=false;
    button.addEventListener('pointerdown',event=>{
      if(event.isPrimary===false||(event.button!=null&&event.button!==0))return;
      event.stopPropagation();const rect=button.getBoundingClientRect();drag={id:event.pointerId,x:event.clientX,y:event.clientY,left:rect.left,top:rect.top,moved:false,ready:false};
      try{button.setPointerCapture(event.pointerId);}catch{}
    });
    button.addEventListener('pointermove',event=>{
      if(!drag||event.pointerId!==drag.id)return;event.stopPropagation();
      const dx=event.clientX-drag.x,dy=event.clientY-drag.y,distance=Math.hypot(dx,dy);if(!drag.moved&&distance<=(event.pointerType==='touch'?12:8))return;
      if(!drag.moved&&!fromHive)button.classList.add('is-dragging');
      drag.moved=true;event.preventDefault();
      if(fromHive){drag.ready=distance>=Math.max(54,Number(layout.itemSize||36)*1.25);button.style.setProperty('transform',`translate3d(${dx}px,${dy}px,0)`,'important');button.classList.toggle('is-undock-ready',drag.ready);}
      else{const pos=clampDrag({x:drag.left+dx,y:drag.top+dy},geometry(),viewBox(window));button.style.left=`${pos.x}px`;button.style.top=`${pos.y}px`;button.classList.toggle('is-return-ready',canDock(button));}
    });
    const finish=(event,cancelled=false)=>{
      if(!drag||event.pointerId!==drag.id)return;event.stopPropagation();const previous=drag;drag=null;
      try{button.releasePointerCapture(previous.id);}catch{}
      button.style.removeProperty('transform');button.classList.remove('is-undock-ready','is-return-ready','is-dragging');
      if(!previous.moved)return;suppressed=true;window.setTimeout(()=>{suppressed=false;},0);
      if(cancelled){if(!fromHive)render();return;}
      if(fromHive){if(!previous.ready)return;const size=geometry();state={detached:true,position:null,tone:button.dataset.hiveTone,edge:Number(button.dataset.hiveEdgeIndex)||0,side:'',depth:null};settle({x:event.clientX-size.width/2,y:event.clientY-size.height/2},null);closeWheel();}
      else if(canDock(button))state.detached=false;
      else settle({x:parseFloat(button.style.left),y:parseFloat(button.style.top)},button);
      save();render();
    };
    button.addEventListener('pointerup',event=>finish(event));button.addEventListener('pointercancel',event=>finish(event,true));button.addEventListener('lostpointercapture',event=>finish(event,true));
    button.addEventListener('click',event=>{if(suppressed){event.preventDefault();event.stopImmediatePropagation();return;}if(!fromHive){event.stopPropagation();if(edgeCtl?.consumeTap())return;void open();}},true);
  }
  const resized=()=>{
    const button=layer?.querySelector('button');if(disposed||!button)return;
    const size=geometry(),position=placeOf(size);
    // 贴边的：入口大小没变就只挪上下、让贴边模块按新视口重放（键盘弹起会连发 resize，不整个重建）；大小变了才重画
    if(state.side){if(!shown||shown.width!==size.width||shown.height!==size.height||shown.side!==state.side){render();return;}button.style.top=`${position.y}px`;edgeCtl?.place();return;}
    button.style.left=`${position.x}px`;button.style.top=`${position.y}px`;
    button.style.setProperty('--sd-notes-entry-width',`${size.width}px`);button.style.setProperty('--sd-notes-entry-height',`${size.height}px`);
  };window.addEventListener('resize',resized);window.visualViewport?.addEventListener('resize',resized);
  return Object.freeze({render,bind(button,item,layout){if(item?.id===commandId)bindDrag(button,true,layout);},get detached(){return state.detached;},syncHostPage,dispose(){disposed=true;remove();hostObserver?.disconnect();hostObserver=null;window.removeEventListener('resize',resized);window.visualViewport?.removeEventListener('resize',resized);}});
}
