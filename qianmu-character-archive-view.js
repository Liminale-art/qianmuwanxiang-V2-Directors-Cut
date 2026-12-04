import {CHARACTER_CATEGORIES,newCharacterArchive,normalizeCharacterArchive,selectCharacterBinding,exportCharacterArchive,importCharacterArchive} from './features/character/qianmu-character-archive.js';
import {createCharacterArchiveStore} from './features/character/qianmu-character-archive-store.js';
import {canonicalUserSubjectKey,sameCharacterSubject} from './features/character/qianmu-user-identity.js?v=1.59.202';
import {renderCharacterImportReview} from './features/character/qianmu-character-import-view.js';
const escape=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const clone=value=>JSON.parse(JSON.stringify(value));
const icon=(action,label,glyph,attrs='')=>`<button type="button" class="sd-icon-btn" data-archive-action="${action}" title="${escape(label)}" aria-label="${escape(label)}" ${attrs}><i data-qm-icon="qm-regular-${({upload:'upload-simple',download:'download-simple'})[glyph]||glyph}"></i></button>`;
const safeImage=value=>{
  if(typeof value!=='string'||!/^\/(?:user\/images\/|characters\/|User(?:%20| )Avatars\/)/.test(value)||/[\u0000-\u001f\\?#]/.test(value))return '';
  try{for(const part of value.split('/').slice(1)){const decoded=decodeURIComponent(part);if(!decoded||decoded==='.'||decoded==='..'||/[\\/%\u0000-\u001f\u007f]/.test(decoded))return '';}}catch(_){return '';}
  return value;
};
const status=view=>`<p class="sd-character-status" role="${view.error?'alert':'status'}">${escape(view.error||(view.busy?'正在处理，请稍候…':!view.draft&&!view.restoring&&!view.rows.length?'还没有保存的角色档案，可按类别新建。':'参考图须在支持的镜头台启用；性征暂不参与生成'))}</p>`;
const field=(name,label,value,max,textarea=false)=>`<label><span>${label}</span>${textarea?`<textarea class="text_pole" data-archive-field="${name}" maxlength="${max}">${escape(value)}</textarea>`:`<input class="text_pole" data-archive-field="${name}" maxlength="${max}" value="${escape(value)}">`}</label>`;
const visibleBinding=(bindings,subject,chatKey)=>{try{return selectCharacterBinding(bindings,subject,chatKey);}catch(error){if(error?.code==='character_archive_alias')return {aliasConflict:true};throw error;}};
const hasAliasRows=bindings=>bindings.some(row=>row.category==='user'&&canonicalUserSubjectKey(row.subjectKey)&&canonicalUserSubjectKey(row.subjectKey)!==row.subjectKey);

export async function saveCharacterReference(file,{save,guard,createBitmap=globalThis.createImageBitmap,createCanvas=()=>document.createElement('canvas')}={}) {
  if(typeof createBitmap!=='function')throw Error('当前浏览器不能生成档案封面，请更换浏览器后上传');
  const {saveStaticReferenceFile}=await import('./features/comfy/qianmu-comfy-references.js?v=1.59.202');await guard();
  const reference=await saveStaticReferenceFile(file,{save,guard});
  const bitmap=await createBitmap(file);let previewFile;
  try{
    await guard();if(!bitmap.width||!bitmap.height||bitmap.width*bitmap.height>32000000)throw Error('参考图像素过大，请缩小至 3200 万像素以内');
    const canvas=createCanvas(),scale=Math.min(1,256/Math.max(bitmap.width,bitmap.height));
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
    const blob=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('封面处理超时，请重试')),10000);canvas.toBlob(value=>{clearTimeout(timer);value?resolve(value):reject(Error('封面处理失败'));},'image/webp',0.8);});
    if(blob.size>256*1024)throw Error('档案封面过大，请换图后重试');previewFile=new File([blob],'preview.webp',{type:blob.type});
  }finally{bitmap.close();}
  await guard();const preview=await saveStaticReferenceFile(previewFile,{save,guard});return {reference,preview:{...preview,sourceSha256:reference.sha256}};
}

export function renderCharacterArchive(view,{identity=()=>''}={}) {
  const disabled=view.busy?'disabled':'';
  if(view.legacyReview)return renderCharacterImportReview(view.legacyReview,{escape,icon,busy:view.busy,error:view.error});
  if(view.restoring){
    const r=view.restoring,p=r.preview,phase={prepared:'已确认',originals:'原图核对',workflows:'工作流核对',metadata:'档案提交核对',verified:'已完成核对'}[r.record?.phase]||'';
    const conflicts=p?.conflicts||[],bindings=p?.bindingReview||[],page=r.page||0,offset=page*24,limit=offset+24;
    return `<div class="sd-character-library sd-character-restore" aria-busy="${Boolean(view.busy)}"><fieldset ${disabled}>
      <div class="sd-character-tools">${icon('restore-cancel','返回角色库','x')}<b>恢复角色库</b><span class="sd-character-spacer"></span>${icon('restore-file','选择角色资源备份','folder')}</div>
      <section class="sd-card"><div class="sd-storyboard-card-body">
        <p>同一 ST 账户恢复档案、原图与固定工作流。旧环境与原备份请先保留，不含 API 授权或模型文件。</p>
        ${p?.sources?`<p>另保全 ${p.sources.count} 份旧端来源；不自动采用旧档案或绑定，恢复后可在旧资料核对中选择。</p>`:''}
        ${r.record?`<div class="sd-character-tools"><span>${escape(phase)} · ${escape(new Date(r.record.updatedAt).toLocaleString())}</span>${icon('restore-dismiss','结束此恢复核对记录','trash')}</div><p>阶段表示最近一次开始核对的位置，不代表全部保存成功；续接时仍逐件核对。</p>`:''}
        ${r.fileName?`<p class="sd-character-identifier">${escape(r.fileName)}</p>`:''}
        ${p?`<p>档案与绑定：新增 ${p.summary.added} · 替换 ${p.summary.replaced} · 保留 ${p.summary.kept}</p>${p.needsRecheck?'<p>选择仅更新预览；选定后核对本机库与原件，再确认恢复。</p>':`<p>原图 ${p.images.length} 个路径 · 缺件 ${p.images.filter(row=>row.state==='missing').length}${p.workflowSummary?` · 工作流新增版本 ${p.workflowSummary.addedVersions}`:''}</p>`}`:''}
      </div></section>
      ${conflicts.length?`<section class="sd-card"><summary><b>逐项确认冲突 · ${conflicts.length}</b></summary><div class="sd-storyboard-card-body sd-character-restore-items">${conflicts.slice(offset,limit).map((row,index)=>`<label>
        <span>${escape(row.kind==='archive'?`${row.localName} v${row.localVersion} → ${row.incomingName} v${row.incomingVersion}`:`${row.category.toUpperCase()} · ${row.subjectKey} · ${row.chatKey||'默认绑定'}`)}</span>
        ${row.kind==='binding'?`<small>${escape(row.localArchiveId||'不绑定')} → ${escape(row.incomingArchiveId||'不绑定')}</small>`:''}
        <select class="text_pole" data-archive-restore-decision="${offset+index}"><option value="" ${!row.choice?'selected':''}>请选择</option><option value="local" ${row.choice==='local'?'selected':''}>保留当前</option><option value="incoming" ${row.choice==='incoming'?'selected':''}>使用备份</option></select></label>`).join('')}</div></section>`:''}
      ${bindings.length?`<section class="sd-card"><summary><b>原身份与聊天绑定 · ${bindings.length}</b></summary><div class="sd-storyboard-card-body sd-character-restore-items">${bindings.slice(offset,limit).map(row=>`<p><b>${escape(row.category.toUpperCase())}</b> · ${escape(row.subjectKey)}<br>${escape(row.scope==='chat'?row.chatKey:'角色默认')} → ${escape(row.archiveId||'明确不绑定')}</p>`).join('')}</div>
        <label class="sd-character-restore-review"><input type="checkbox" data-archive-restore-reviewed ${r.bindingsReviewed?'checked':''}><span>我确认此备份来自当前 ST 原环境，已核对全部 ${bindings.length} 处原身份及聊天标识。这里只恢复原标识，不自动验证所有角色文件／历史聊天；同名不代表同一身份，不确定时取消。</span></label></section>`:''}
      ${p?.images.some(row=>row.state==='conflict')?'<p role="alert">原图位置已有不同内容，不能覆盖；请保留双方原件核对。</p>':''}
      ${page||Math.max(conflicts.length,bindings.length)>24?`<div class="sd-character-tools"><button type="button" class="sd-btn" data-archive-action="restore-previous" ${page?'':'disabled'}>上一页</button><span>${page+1} / ${Math.ceil(Math.max(conflicts.length,bindings.length)/24)}</span><button type="button" class="sd-btn" data-archive-action="restore-more" ${Math.max(conflicts.length,bindings.length)>limit?'':'disabled'}>下一页</button></div>`:''}
      <div class="sd-character-tools"><button type="button" class="sd-btn" data-archive-action="restore-preview" ${r.session?'':'disabled'}>${p?.needsRecheck?'核对选择与原件':'重新核对'}</button><button type="button" class="sd-btn" data-archive-action="restore-commit" ${p?.ready&&(!bindings.length||r.bindingsReviewed)?'':'disabled'}>确认恢复</button></div>${status(view)}
    </fieldset><input type="file" data-archive-backup-file accept=".json,application/json" hidden></div>`;
  }
  if(view.draft){
    const draft=view.draft,doc=draft.document,cover=safeImage(doc.imagegen.reference?.url),bindings=view.bindings.filter(row=>row.archiveId===draft.id);
    return `<div class="sd-character-library sd-character-editor" aria-busy="${Boolean(view.busy)}"><fieldset ${disabled}>
      <div class="sd-character-tools">${icon('cancel','取消编辑','x')}<b>${doc.category.toUpperCase()}${draft.version?` · v${draft.version}`:''}</b><span class="sd-character-spacer"></span>${icon('copy','复制档案','copy')}${icon('export','导出档案','download')}${draft.id?icon('delete','删除档案','trash'):''}${icon('save','保存档案','floppy-disk')}</div>
      <section class="sd-card"><div class="sd-storyboard-card-body sd-character-detail-grid">
        <div class="sd-character-cover-field"><label class="sd-character-cover-upload" aria-label="上传参考图">${cover?`<img src="${escape(cover)}" alt="参考图">`:'<i data-qm-icon="qm-regular-image"></i>'}<input type="file" data-archive-image accept="image/png,image/jpeg,image/webp" class="sd-reader-native-file"></label>${cover?icon('clear-image','移除参考图选择','x'):''}</div>
        <div class="sd-character-main-fields">${field('name','档案名',doc.name,80)}${field('appearance','角色形象',doc.imagegen.appearance,12000,true)}${field('sensitiveAppearance','性征',doc.imagegen.sensitiveAppearance,6000,true)}</div>
        <div class="sd-character-full">${field('negative','模型接口专属负面',doc.imagegen.negative,6000,true)}</div>
      </div></section>
      <details class="sd-card"><summary><b>NAI 参考设置</b></summary><div class="sd-storyboard-card-body"><div class="sd-character-reference-settings">
        <label><span>强度</span><input class="text_pole" type="number" min="0" max="1" step="0.05" data-archive-field="referenceStrength" value="${escape(doc.imagegen.novelReference?.strength ?? 0.6)}"></label>
        <label><span>保真度</span><input class="text_pole" type="number" min="0" max="1" step="0.05" data-archive-field="referenceFidelity" value="${escape(doc.imagegen.novelReference?.fidelity ?? 1)}"></label>
      </div></div></details>
      <details class="sd-card"><summary><b>绑定与识别</b></summary><div class="sd-storyboard-card-body">
        ${field('aliases','别名 / 称呼',doc.aliases.join('，'),1943)}
        <label><span>年龄状态</span><select class="text_pole" data-archive-field="ageStatus">${[['unknown','未确认'],['adult','已确认成年'],['minor','未成年']].map(([id,label])=>`<option value="${id}" ${doc.ageStatus===id?'selected':''}>${label}</option>`).join('')}</select></label>
        ${draft.id?`<p class="sd-character-identifier">${escape(`archive:${draft.id}`)}</p>`:''}
        ${bindings.slice(0,view.bindingShown||24).map((row,index)=>`<div class="sd-character-binding-row"><span>${escape(row.category.toUpperCase())} · ${escape(row.scope==='chat'?'当前聊天级':'角色默认')}<small>${escape(row.subjectKey)}${row.chatKey?` · ${escape(row.chatKey)}`:''}</small></span>${icon('unbind','解除此绑定','x',`data-binding-index="${index}"`)}</div>`).join('')}
        ${bindings.length>(view.bindingShown||24)?'<button type="button" class="sd-btn" data-archive-action="more-bindings">更多绑定</button>':''}
      </div></details>
      ${status(view)}
    </fieldset></div>`;
  }
  const picker=view.bindingEditor;
  const currentBindings=view.subjects.map(subject=>visibleBinding(view.bindings,subject,view.chatKey));
  return `<div class="sd-character-library" aria-busy="${Boolean(view.busy)}"><fieldset ${disabled}>
    <section class="sd-card sd-character-current"><div class="sd-storyboard-card-body">${view.subjects.map((subject,index)=>{
      const binding=currentBindings[index],bound=view.rows.find(row=>row.id===binding?.archiveId);
      return `<div class="sd-character-current-person">${identity(subject.category.toUpperCase(),subject.name,safeImage(subject.avatar),subject.category==='user'?'fa-user':'fa-circle-user')}<button type="button" class="sd-character-binding-name" data-archive-action="binding" data-subject-index="${index}" ${subject.subjectKey?'':'disabled'}>${escape(binding?.aliasConflict?'地址待核对':bound?.name||'未绑定')}</button></div>`;
    }).join('')}</div></section>
    ${picker?`<section class="sd-card"><div class="sd-storyboard-card-body sd-character-picker">
      <b>${escape(picker.subject.name)}</b><label><span>绑定范围</span><select class="text_pole" data-archive-binding="scope"><option value="chat" ${picker.scope==='chat'?'selected':''} ${view.chatKey?'':'disabled'}>当前聊天</option><option value="default" ${picker.scope==='default'?'selected':''}>该角色默认</option></select></label>
      <label><span>角色档案</span><select class="text_pole" data-archive-binding="archiveId"><option value="">不绑定</option>${view.rows.filter(row=>row.category===picker.subject.category).map(row=>`<option value="${escape(row.id)}" ${picker.archiveId===row.id?'selected':''}>${escape(row.name)}</option>`).join('')}</select></label>
      <div class="sd-character-tools">${icon('binding-cancel','取消绑定选择','x')}<button type="button" class="sd-btn" data-archive-action="inherit" ${picker.scope==='chat'?'':'disabled'}>沿用默认</button><span class="sd-character-spacer"></span>${icon('binding-save','保存绑定','floppy-disk')}</div>
    </div></section>`:''}
    <div class="sd-character-tools"><input class="text_pole" type="search" data-archive-search value="${escape(view.search)}" aria-label="搜索角色档案">${icon('backup-library','备份角色库与原图','download')}${icon('restore-library','恢复角色库与原图','folder')}${icon('refresh','刷新角色库','arrows-clockwise')}${icon('import','导入角色档案','upload')}</div>
    ${view.legacyImports?.length?`<div class="sd-character-tools"><span>旧资料有 ${view.legacyImports.reduce((sum,row)=>sum+row.count,0)} 项待核对</span><button type="button" class="sd-btn" data-archive-action="legacy-open" data-archive-digest="${escape(view.legacyImports[0].digest)}">核对旧资料</button></div>`:''}
    ${view.migrationStatus?.status==='unavailable'?'<p class="sd-character-status" role="status">旧端资料暂未完成保全核对，当前ST库仍可使用；请保留旧浏览器资料，稍后打开时会重新检查。</p>':''}
    ${hasAliasRows(view.bindings)?'<div class="sd-character-tools"><span>USER地址存在不同写法</span><button type="button" class="sd-btn" data-archive-action="user-aliases">核对USER地址</button></div>':''}
    ${CHARACTER_CATEGORIES.map(category=>{
      const query=view.search.toLocaleLowerCase(),rows=view.rows.filter(row=>row.category===category&&(!query||[row.name,...row.aliases].join(' ').toLocaleLowerCase().includes(query))),shown=rows.slice(0,view.shown[category]||24);
      return `<details class="sd-card sd-character-category is-${category}" data-archive-category="${category}" ${view.collapsed[category]?'':'open'}><summary><b>${category.toUpperCase()}</b><span>${rows.length}</span>${icon('new',`新建 ${category.toUpperCase()} 档案`,'plus',`data-category="${category}"`)}</summary>
        <div class="sd-character-grid">${shown.map(row=>{
          const subject=view.subjects.find((_subject,index)=>currentBindings[index]?.archiveId===row.id),cover=safeImage(row.cover)||safeImage(subject?.avatar);
          return `<button type="button" class="sd-character-file ${subject?'is-bound':''}" data-archive-action="edit" data-archive-id="${escape(row.id)}"><span class="sd-character-file-image">${cover?`<img src="${escape(cover)}" alt="" loading="lazy" decoding="async">`:'<i data-qm-icon="qm-regular-user"></i>'}</span><b>${escape(row.name)}</b></button>`;
        }).join('')}${rows.length>shown.length?`<button type="button" class="sd-btn sd-character-more" data-archive-action="more" data-category="${category}">更多</button>`:''}</div></details>`;
    }).join('')}
    ${status(view)}
  </fieldset><input type="file" data-archive-file accept=".json,application/json" hidden></div>`;
}

export function createCharacterArchiveController({resolveNamespace,getContext,getScope,isCurrent=()=>true,onIcons=()=>{},identity,notify=()=>{},confirm=async()=>false,download,saveReference,onUserAliases,requestHeaders=()=>({}),
  onCollapse=()=>{},collapsed={},store,createStore=createCharacterArchiveStore,now=Date.now}={}) {
  const ownsStore=!store;store ||= createStore();
  const view={rows:[],bindings:[],subjects:[],chatKey:'',search:'',draft:null,bindingEditor:null,legacyImports:[],legacyReview:null,collapsed:{...collapsed},shown:{},bindingShown:24,busy:false,error:''};
  let host=null,namespace='',entry=0,disposed=false,verified=-1,events=null,loaded=false,listRead=null,listCache=null,contextScope,listEpoch=0,refreshWanted=false,refreshTask=null;const scrolls={list:0,editor:0,restore:0};
  const clearRestore=()=>{const r=view.restoring;r?.session?.close();r?.workflows?.close();r?.journal?.close();view.restoring=null;};
  const visible=()=>!disposed&&host?.isConnected&&isCurrent();
  const position=()=>host?.closest('.sd-storyboard-scroll');
  const scrollMode=()=>view.restoring?'restore':view.draft?'editor':'list';
  const remember=()=>{scrolls[scrollMode()]=position()?.scrollTop||0;};
  const restore=()=>{const node=position();if(node)node.scrollTop=scrolls[scrollMode()];};
  const draw=()=>{
    if(!visible())return;
    if(verified!==entry||!loaded)host.innerHTML=`<div role="${view.error?'alert':'status'}" aria-busy="${view.busy}">${escape(view.error||'正在读取角色库')}${view.error?`<button type="button" class="sd-btn" data-archive-action="refresh" ${view.busy?'disabled':''}>重试</button>`:''}</div>`;
    else host.innerHTML=renderCharacterArchive(view,{identity});
    bind();onIcons(host);
  };
  const forgetList=()=>{listCache=null;listEpoch++;};
  const sensitiveFailure=error=>/account|auth|scope|identity/.test(String(error?.code||''))||[401,403].includes(error?.status);
  const forgetIdentity=()=>{clearRestore();view.legacyReview=null;view.legacyImports=[];view.draft=null;view.rows=[];view.bindings=[];view.bindingEditor=null;verified=-1;loaded=false;forgetList();};
  async function authorize(expected=entry,{context=false}={}) {
    let next;
    try{next=await resolveNamespace();}catch(cause){if(!disposed&&expected===entry)forgetIdentity();throw Object.assign(new Error(cause?.message||'无法确认当前账户'),{code:'character_archive_identity',cause});}
    if(!visible()||expected!==entry)throw Error('页面已切换，操作未继续');
    if(namespace&&next!==namespace){forgetIdentity();if(ownsStore){store.close();store=createStore();}namespace=next;throw Object.assign(new Error('账户已切换，请刷新角色库'),{code:'character_archive_account'});}
    namespace=next;
    const scope=getScope?.();
    // Resolve avatars/subjects once per interaction, not on every transport or
    // post-read guard. The cheap scope and live account still gate every result.
    if(context||verified!==entry||!getScope||scope!==contextScope){
      const current=await getContext();
      if(!visible()||expected!==entry||getScope&&scope!==getScope())throw Error('页面已切换，操作未继续');
      if(view.chatKey!==current.chatKey)view.bindingEditor=null;
      view.chatKey=current.chatKey;view.subjects=current.subjects;contextScope=scope;
    }
    verified=entry;return next;
  }
  const applyList=data=>{view.rows=data.rows;view.bindings=data.bindings;view.legacyImports=data.imports;view.migrationStatus=data.migrationStatus||null;loaded=true;};
  const readList=account=>{
    if(!listRead||listRead.namespace!==account||listRead.epoch!==listEpoch){
      const read={namespace:account,epoch:listEpoch,promise:null};
      read.promise=Promise.resolve().then(()=>store.overview?store.overview(account):Promise.all([store.list(account),store.bindings(account)]).then(([rows,bindings])=>({rows,bindings,imports:[]})))
        .then(value=>{if(!disposed&&namespace===account&&read.epoch===listEpoch)listCache={namespace:account,at:now(),data:value};return value;})
        .finally(()=>{if(listRead===read)listRead=null;});
      listRead=read;
    }
    return listRead.promise;
  };
  const loadList=async(expected,{reuse=false}={})=>{
    const account=namespace;
    if(!reuse)forgetList();
    const age=listCache?now()-listCache.at:Infinity;
    let data=reuse&&listCache?.namespace===account&&age>=0&&age<30*60*1000?listCache.data:null;
    if(data&&age>=30000)refreshWanted=true;
    if(reuse&&!data)loaded=false;
    // Rebuilt DOM reuses the same read, never its old authorization. A failed
    // initial read must not be presented as a successfully loaded empty list.
    let epoch=listEpoch;
    for(;;){
      if(!data){refreshWanted=false;epoch=listEpoch;data=await readList(account);}
      await authorize(expected);if(account!==namespace)throw Error('账户已切换，请刷新角色库');
      if(epoch===listEpoch)break;data=null;
    }
    applyList(data);
  };
  const editingField=()=>{const active=events?.activeElement;return active&&host?.contains(active)&&active.matches?.('input,textarea,select,[contenteditable="true"]');};
  const idleList=()=>visible()&&!view.busy&&!view.draft&&!view.restoring&&!view.legacyReview&&!view.bindingEditor&&!editingField();
  const revalidate=()=>{
    if(!refreshWanted||refreshTask||!idleList())return;
    refreshWanted=false;const expected=entry,account=namespace,epoch=listEpoch,task={};refreshTask=task;
    // A read-only refresh does not disable controls, erase the list or replace
    // an editor opened while the response was in flight.
    void (async()=>{
      try{
        await authorize(expected);
        const age=listCache?now()-listCache.at:Infinity;
        // A previous host may have just completed this same read. Hand its
        // verified result to the new host instead of fetching it a second time.
        const data=listCache?.namespace===account&&age>=0&&age<30000?listCache.data:await readList(account);
        await authorize(expected);
        if(account===namespace&&epoch===listEpoch&&idleList()){remember();applyList(data);view.error='';draw();restore();}
      }catch(error){
        if(visible()&&expected===entry&&(epoch===listEpoch||sensitiveFailure(error))){
          if(sensitiveFailure(error)){forgetIdentity();view.error=error.message||'无法确认当前账户';draw();}
          else if(idleList()){view.error=error.message||'角色库暂未更新，请重试';draw();}
        }
      }finally{if(refreshTask===task)refreshTask=null;if(refreshWanted)revalidate();}
    })();
  };
  const run=async work=>{
    if(view.busy||!visible())return;const expected=entry;view.busy=true;view.error='';draw();
    const guard=()=>authorize(expected);
    try{await authorize(expected,{context:true});await work(guard,expected);}catch(error){if(visible()&&expected===entry){if(sensitiveFailure(error))forgetIdentity();view.error=error.message||'角色库操作失败';notify(view.error,'warning');}}
    finally{view.busy=false;if(expected===entry){draw();revalidate();}else if(visible())void run((_guard,next)=>loadList(next,{reuse:true}));}
  };
  const nativeChanged=()=>{
    forgetList();refreshWanted=true;
    const active=events?.activeElement;
    if(!visible()||view.busy||view.draft||view.restoring||view.legacyReview||active&&host.contains(active)&&active.matches?.('input,textarea,select,[contenteditable="true"]'))return;
    revalidate();
  };
  const listen=node=>{events?.removeEventListener?.('qianmu-character-library-changed',nativeChanged);events=node;events?.addEventListener?.('qianmu-character-library-changed',nativeChanged);};
  // Existing archives have no version history: keep legacy fields on edit, not on new/copy drafts.
  const edit=(document,head={})=>{remember();const value=clone(document);if(!head.id)delete value.comfy;view.draft={id:head.id||'',revision:head.revision||'',version:head.version||0,document:value,dirty:false};view.bindingEditor=null;view.bindingShown=24;scrolls.editor=0;};
  const toList=()=>{remember();view.draft=null;};
  const exportDocument=doc=>{const data=exportCharacterArchive(doc);download(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),`${doc.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_')}.character.qianmu.json`);if(data.comfyOmitted)notify('已导出文字档案，参考图与旧工作流绑定未包含在内','info');else if(data.referenceOmitted)notify('已导出文字档案，参考图请在目标环境重新选择','info');};
  const currentBinding=picker=>view.bindings.find(row=>row.category===picker.subject.category&&row.subjectKey===picker.subject.subjectKey&&row.scope===picker.scope&&row.chatKey===(picker.scope==='chat'?view.chatKey:''));
  async function act(action,button) {
    if(action==='import'){if(!view.busy)host.querySelector('[data-archive-file]')?.click();return;}
    if(action==='restore-file'){if(!view.busy)host.querySelector('[data-archive-backup-file]')?.click();return;}
    await run(async(guard,expected)=>{
      const id=button?.dataset.archiveId,category=button?.dataset.category;
      if(action==='legacy-open'||action==='legacy-reload'){
        const digest=action==='legacy-open'?button.dataset.archiveDigest:view.legacyReview?.digest;
        const preview=await store.previewLegacyImport(namespace,digest);await guard();view.legacyReview={...preview,choices:{},page:0,details:null};view.bindingEditor=null;return;
      }
      if(action==='legacy-close'){view.legacyReview=null;await loadList(expected);return;}
      if(action==='legacy-previous'){view.legacyReview.page=Math.max(0,view.legacyReview.page-1);return;}
      if(action==='legacy-next'){view.legacyReview.page++;return;}
      if(action==='legacy-details'){
        const review=view.legacyReview,[current,source]=await Promise.all([store.load(namespace,id),store.legacyDocument(namespace,{digest:review.digest,id})]);await guard();
        if(view.legacyReview!==review)throw Error('旧资料核对页面已变化');review.details={current,source};return;
      }
      if(action==='legacy-apply'){
        const review=view.legacyReview,account=namespace;
        await store.resolveLegacyImport(account,{digest:review.digest,expectedFingerprint:review.fingerprint,decisions:review.choices},
          {confirmed:true,isCurrent:()=>Boolean(visible()&&entry===expected&&namespace===account&&view.legacyReview===review)});
        await guard();view.legacyReview=null;await loadList(expected);notify('旧资料核对已保存，原件保留','success');return;
      }
      if(action==='user-aliases'){
        if(typeof onUserAliases!=='function')throw Error('请更新前端后核对USER地址');view.bindingEditor=null;await onUserAliases(namespace,guard);await loadList(expected);return;
      }
      if(action==='restore-library'&&!view.draft){
        const module=await import('./features/storyboard/qianmu-storyboard-package-journal.js?v=1.59.414');await guard();clearRestore();remember();
        scrolls.restore=0;view.restoring={journal:module.createStoryboardPackageJournal(),record:null,session:null,preview:null,choices:{},bindingsReviewed:false,page:0};
        view.restoring.record=await view.restoring.journal.loadResource(namespace);await guard();return;
      }
      if(action==='restore-cancel'){clearRestore();await loadList(expected);return;}
      if(action==='restore-more'){view.restoring.page++;return;}
      if(action==='restore-previous'){view.restoring.page=Math.max(0,view.restoring.page-1);return;}
      if(action==='restore-dismiss'){
        const r=view.restoring,account=namespace;
        if(!r?.record||!await confirm('结束此恢复核对记录？已保存的档案、工作流和图片不会删除或回滚；请保留原备份，未完成部分需重新核对。'))return;
        await guard();await r.journal.dismissResource(r.record,{confirmed:true,isCurrent:()=>visible()&&entry===expected&&namespace===account});await guard();
        r.record=null;r.preview=null;return;
      }
      if(action==='restore-preview'){
        const r=view.restoring;if(!r?.session)return;r.preview=null;r.bindingsReviewed=false;
        try{r.preview=await r.session.preview(r.choices);r.record=r.preview.record;await guard();}
        catch(error){if(error?.code==='character_archive_choice_stale')r.choices={};throw error;}
        return;
      }
      if(action==='restore-commit'){
        const r=view.restoring;if(!r?.session||!r.preview?.ready)return;
        if(!await confirm(`按已确认选择恢复角色库？将保留未纳入的本机档案；同名不同原图不会覆盖。分步恢复不能跨库整体撤销，中断请保留原包核对续接。本操作不启动生成，也不改变镜头台开关；原有自动设置仍然有效。`))return;
        await guard();
        try{const result=await r.session.restore(r.preview,{confirmed:true,bindingsReviewed:r.bindingsReviewed});await guard();r.record=result.checkpoint;view.bindingEditor=null;await loadList(expected);notify('角色库与原图已恢复并核对','success');r.preview=null;}
        finally{if(visible()&&expected===entry&&view.restoring===r){r.preview=null;r.choices={};r.bindingsReviewed=false;r.page=0;r.record=await r.journal.loadResource(namespace);}}
        return;
      }
      if(action==='backup-library'&&!view.draft){
        const account=namespace,chatKey=view.chatKey,isSame=()=>Boolean(visible()&&entry===expected&&namespace===account&&view.chatKey===chatKey);
        const codec=await import('./features/character/qianmu-character-backup-file.js');await guard();
        const sourceCodec=await import('./features/character/qianmu-character-source-backup.js'),{characterLibraryBackupDigest:digest}=await import('./features/character/qianmu-character-library-backup.js');await guard();
        const library=await store.backup(account,{isCurrent:isSame}),sources=await sourceCodec.captureCharacterSources(store,account,{isCurrent:isSame,guard}),census=codec.collectCharacterBackupDependencies(library,sources);await guard();
        const baseline=await digest({library,sources});await guard();
        if(!await confirm(`备份当前有效的 ${library.usage.count} 份角色档案、${library.usage.bindings} 处绑定、${sources.sources.length} 份完整旧端来源及 ${census.images.length} 份参考图/封面原件？包含普通形象、性征与 Comfy 实现，仅保存到本机文件，请妥善保管。不含模型/LoRA 磁盘文件、API 连接与授权。旧来源含已解决与未解决差异，恢复只保全原件，不自动采用旧绑定。请使用“恢复角色库与原图”入口核对同账户恢复；实测前保留旧环境和原文件。`))return;
        await guard();let workflows=null;
        if(census.workflows.length){
          const module=await import('./features/comfy/qianmu-comfy-library.js');await guard();const workflowStore=module.createComfyWorkflowStore();
          try{workflows=codec.selectCharacterBackupWorkflows(library,await workflowStore.backup(account,{isCurrent:isSame}),sources);}finally{workflowStore.close();}
        }
        const result=await codec.buildCharacterBackupFile(library,{workflows,sources,guard});await guard();if(!isSame())throw Error('角色备份页面已变化');
        const latest={library:await store.backup(account,{isCurrent:isSame}),sources:await sourceCodec.captureCharacterSources(store,account,{isCurrent:isSame,guard})};
        if(await digest(latest)!==baseline)throw Error('备份期间角色库或旧来源已变化，请重新备份');await guard();
        await download(result.file,'qianmu-character-resources.json');return;
      }
      if(action==='refresh'){await loadList(expected);return;}
      if(action==='new'){edit(newCharacterArchive(category));return;}
      if(action==='more'){view.shown[category]=(view.shown[category]||24)+24;return;}
      if(action==='more-bindings'){view.bindingShown+=24;return;}
      if(action==='edit'){const saved=await store.load(namespace,id);await guard();if(!saved)throw Error('档案已不存在，请刷新列表');edit(saved.document,saved.head);return;}
      if(action==='cancel'){if(view.draft?.dirty&&!await confirm('放弃尚未保存的档案修改？'))return;await guard();toList();await loadList(expected,{reuse:true});return;}
      if(action==='copy'){const doc=normalizeCharacterArchive(view.draft.document);edit({...doc,name:`${doc.name.slice(0,74)} 副本`});view.draft.dirty=true;return;}
      if(action==='clear-image'){view.draft.document.imagegen.reference=null;view.draft.document.imagegen.preview=null;view.draft.dirty=true;return;}
      if(action==='export'){exportDocument(view.draft.document);return;}
      if(action==='save'){const draft=view.draft;await store.save(namespace,{id:draft.id,expectedRevision:draft.revision,document:draft.document});await guard();notify('档案已保存','success');toList();await loadList(expected);return;}
      if(action==='delete'){const draft=view.draft;if(!draft.id)return;if(!await confirm('将此档案从当前角色库移除？参考图文件和历史成片不会删除。'))return;await guard();await store.remove(namespace,draft.id,draft.revision);await guard();toList();await loadList(expected);notify('档案已删除，参考文件保留','success');return;}
      if(action==='unbind'){
        const rows=view.bindings.filter(row=>row.archiveId===view.draft.id),row=rows[Number(button.dataset.bindingIndex)];if(!row)throw Error('绑定已变化');
        if(!await confirm('解除此绑定？当前聊天级解除后将沿用角色默认绑定。'))return;await guard();
        await store.bind(namespace,{target:row,expectedRevision:row.revision,inherit:true});await loadList(expected);return;
      }
      if(action==='binding'){
        const current=view.subjects[Number(button.dataset.subjectIndex)];if(!current?.subjectKey)return;
        const subject=current.category==='user'?{...current,subjectKey:canonicalUserSubjectKey(current.subjectKey)||current.subjectKey}:current;
        if(subject.category==='user'&&hasAliasRows(view.bindings.filter(row=>sameCharacterSubject(row,subject)))){
          if(typeof onUserAliases!=='function')throw Error('请更新前端后核对USER地址');view.bindingEditor=null;await onUserAliases(namespace,guard);await loadList(expected);return;
        }
        const scope=view.chatKey?'chat':'default',row=selectCharacterBinding(view.bindings,subject,view.chatKey);
        view.bindingEditor={subject,scope,archiveId:row?.archiveId||''};return;
      }
      if(action==='binding-cancel'){view.bindingEditor=null;return;}
      if(action==='binding-save'||action==='inherit'){
        const picker=view.bindingEditor;if(!picker)return;
        const target={category:picker.subject.category,subjectKey:picker.subject.subjectKey,scope:picker.scope,chatKey:view.chatKey};
        await store.bind(namespace,{target,archiveId:picker.archiveId,expectedRevision:currentBinding(picker)?.revision||'',inherit:action==='inherit'});
        await guard();view.bindingEditor=null;await loadList(expected);notify('绑定已保存','success');return;
      }
    });restore();
  }
  function bind() {
    host.querySelectorAll('[data-archive-action]').forEach(button=>button.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();void act(button.dataset.archiveAction,button);}));
    host.querySelectorAll('[data-archive-legacy-choice]').forEach(field=>field.addEventListener('change',()=>{
      const review=view.legacyReview,row=review?.conflicts[Number(field.dataset.archiveLegacyChoice)];if(!row||view.busy)return;
      if(field.value)review.choices[row.key]=field.value;else delete review.choices[row.key];remember();draw();restore();
    }));
    host.querySelectorAll('[data-archive-category]').forEach(details=>details.addEventListener('toggle',()=>{if(!visible()||!host.contains(details))return;const key=details.dataset.archiveCategory,next=!details.open;if(Boolean(view.collapsed[key])===next)return;view.collapsed[key]=next;onCollapse({...view.collapsed});}));
    host.querySelector('[data-archive-search]')?.addEventListener('input',event=>{const start=event.target.selectionStart;view.search=event.target.value;draw();const input=host.querySelector('[data-archive-search]');input?.focus();try{input?.setSelectionRange(start,start);}catch(_){}});
    host.querySelectorAll('[data-archive-field]').forEach(field=>field.addEventListener('input',()=>{
      if(!view.draft)return;const key=field.dataset.archiveField,doc=view.draft.document;view.draft.dirty=true;
      if(key==='name'||key==='ageStatus')doc[key]=field.value;
      else if(key==='aliases')doc.aliases=field.value.split(/[,，\n]/).map(value=>value.trim()).filter(Boolean);
      else if(['appearance','negative','sensitiveAppearance'].includes(key))doc.imagegen[key]=field.value;
      else if(key==='referenceStrength'||key==='referenceFidelity'){
        doc.imagegen.novelReference ||= {strength:0.6,fidelity:1};
        doc.imagegen.novelReference[key==='referenceStrength'?'strength':'fidelity']=field.value===''?'invalid':Number(field.value);
      }
    }));
    host.querySelectorAll('[data-archive-binding]').forEach(field=>field.addEventListener('change',()=>{if(!view.bindingEditor)return;view.bindingEditor[field.dataset.archiveBinding]=field.value;if(field.dataset.archiveBinding==='scope'){const row=currentBinding(view.bindingEditor);view.bindingEditor.archiveId=row?.archiveId||'';draw();}}));
    host.querySelector('[data-archive-restore-reviewed]')?.addEventListener('change',event=>{if(!view.restoring)return;view.restoring.bindingsReviewed=event.target.checked;draw();});
    host.querySelectorAll('[data-archive-restore-decision]').forEach(field=>field.addEventListener('change',()=>{
      const r=view.restoring,row=r?.preview?.conflicts[Number(field.dataset.archiveRestoreDecision)];if(!row)return;
      if(view.busy)return;remember();
      if(field.value)r.choices[row.key]=field.value;else delete r.choices[row.key];r.bindingsReviewed=false;
      r.preview={...r.preview,ready:false,needsRecheck:true,planDigest:''};
      void run(async guard=>{r.preview=await r.session.choose(r.choices);await guard();}).then(()=>{if(visible()&&view.restoring===r)restore();});
    }));
    host.querySelector('[data-archive-backup-file]')?.addEventListener('change',event=>{const file=event.target.files?.[0],r=view.restoring;if(!file||!r)return;void run(async(guard,expected)=>{
      r.session?.close();r.workflows?.close();r.session=null;r.workflows=null;r.preview=null;r.choices={};r.bindingsReviewed=false;r.page=0;r.fileName=file.name;scrolls.restore=0;
      const [files,module,imageModule]=await Promise.all([import('./features/character/qianmu-character-backup-file.js'),import('./features/character/qianmu-character-backup-restore.js'),import('./features/gallery/qianmu-image-restore-client.js')]);await guard();
      const account=namespace,chatKey=view.chatKey,scope=getScope?.();
      const same=()=>Boolean(visible()&&entry===expected&&namespace===account&&view.chatKey===chatKey&&view.restoring===r&&(!getScope||getScope()===scope));
      const active=async()=>{
        if(!same())throw Error('角色恢复页面或聊天已变化');
        // Restore checks identity frequently; the production scope token avoids rereading avatars or scanning the chat DOM each time.
        if(!getScope||await resolveNamespace()!==account)await guard();
        if(!same())throw Error('角色恢复页面或聊天已变化');
      };
      const packet=await files.readCharacterBackupFile(file,{guard:active});await active();
      if(packet.workflows){const library=await import('./features/comfy/qianmu-comfy-library.js');await active();r.workflows=library.createComfyWorkflowStore();}
      r.session=await module.createCharacterRestoreSession(account,packet,{store,workflowStore:r.workflows,journal:r.journal,
        images:imageModule.createImageRestoreClient({namespace:account,headers:requestHeaders,guard:active}),guard:active,isCurrent:same});
      await active();r.preview=await r.session.preview();r.record=r.preview.record;await active();restore();
    });});
    host.querySelector('[data-archive-file]')?.addEventListener('change',event=>{const file=event.target.files?.[0];if(!file)return;void run(async guard=>{
      if(file.size>128*1024)throw Error('档案文件须小于 128 KB');const imported=importCharacterArchive(await file.text());await guard();edit(imported.document);view.draft.dirty=true;if(imported.comfyOmitted)notify('文字档案已载入，旧工作流绑定未导入；参考图请重新选择','info');else if(imported.referenceOmitted)notify('文字档案已载入，请重新选择参考图','info');
    });});
    host.querySelector('[data-archive-image]')?.addEventListener('change',event=>{const file=event.target.files?.[0];if(!file)return;const draft=view.draft;void run(async guard=>{
      const result=await saveReference(file,guard);await guard();if(view.draft!==draft)throw Error('编辑页已变化，原档案未修改');draft.document.imagegen.reference=result.reference;draft.document.imagegen.preview=result.preview;draft.dirty=true;
    });});
  }
  return Object.freeze({
    mount(element){if(disposed)return;const changed=host!==element;if(changed)view.legacyReview=null;if(changed&&view.restoring){clearRestore();notify('恢复页面已重建，请重新选择原备份核对；已保存部分保留','info');}host=element;listen(host?.ownerDocument||globalThis.document);if(changed)entry++;draw();if(changed||verified!==entry||!loaded)void run((_guard,expected)=>loadList(expected,{reuse:true}));},
    detach(){remember();clearRestore();view.legacyReview=null;host=null;entry++;},
    dispose(){clearRestore();view.legacyReview=null;listen(null);disposed=true;host=null;view.draft=null;listCache=null;entry++;store.close();},
  });
}
