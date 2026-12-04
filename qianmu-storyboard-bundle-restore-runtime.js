import { validStoryboardConnectionReview } from './qianmu-storyboard-connection-identity.js';
import { validStoryboardResourceOriginsPage, validStoryboardResourceOriginsSummary } from './qianmu-storyboard-resource-origins.js';
import { validStoryboardEnvironmentReview } from './qianmu-storyboard-environment-map.js';
import { validStoryboardSubjectTargetPage, normalizeStoryboardSubjectMappings } from './qianmu-storyboard-subject-map.js';
import {validateBundleAliasInput,validateBundleAliasSummary,validateBundleAliasPage} from './features/storyboard-bundle/qianmu-bundle-user-alias-contract.js';
import {validateBundleMappingSummary,validateBundleMappingRestoreSummary,validateBundleMappingPageInput,validateBundleMappingPage} from './features/storyboard-bundle/qianmu-bundle-mapping-contract.js';
import {validateBundleCarrierRestoreSummary,validateBundleCarrierPageInput,validateBundleCarrierPage} from './features/storyboard-bundle/qianmu-bundle-carrier-restore-contract.js';
import {captureCharacterWorkerStorage} from './features/character/qianmu-character-worker-storage.js';
import {createVerifiedProgressWatch} from './qianmu-verified-progress-watch.js';
let active = null;
const fail = message => Object.assign(new Error(message), { code: 'storyboard_bundle_restore_runtime', submissionState: 'not_submitted' });
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const count = value => Number.isSafeInteger(value) && value >= 0;
const validAliasResult=(value,sourceDigest,input)=>{try{validateBundleAliasPage(value,sourceDigest,input);return true;}catch(_){return false;}};
const validReceiptResult=(value,namespace,sourceDigest,input)=>{try{validateBundleMappingPage(value,namespace,sourceDigest,input);return true;}catch(_){return false;}};
const validCarrierResult=(value,namespace,sourceDigest,input)=>{try{validateBundleCarrierPage(value,namespace,sourceDigest,input);return true;}catch(_){return false;}};
function validCarriers(value,required){try{if(value.carrierRestore!==undefined)validateBundleCarrierRestoreSummary(value.carrierRestore,value.namespace,value.sourceDigest);return !required||!value.ready||Boolean(value.carrierRestore);}catch(_){return false;}}
function validHistory(value){try{
  const source=value.summary?.mappingReceipts;if(source===undefined)return value.mappingRestore===undefined;
  validateBundleMappingSummary(source);if(value.mappingRestore!==undefined)validateBundleMappingRestoreSummary(value.mappingRestore,source);
  return !value.ready||!source.count||Boolean(value.mappingRestore);
}catch(_){return false;}}
function validMappings(value){try{return value.subjectMappings===undefined || JSON.stringify(normalizeStoryboardSubjectMappings(value.subjectMappings,value.subjectReview||[]))===JSON.stringify(value.subjectMappings);}catch(_){return false;}}
function validAliases(value){try{
  if(value.sourceAliases===undefined)return value.sourceAliasChoices===undefined;
  validateBundleAliasSummary(value.sourceAliases,value.sourceDigest);validateBundleAliasInput({choices:value.sourceAliasChoices,offset:0});
  return value.sourceAliases.changed&&(!value.ready||value.sourceAliases.ready&&value.sourceAliases.targetsReady===true);
}catch(_){return false;}}
function validView(value, namespace,carrierRequired=false) {
  return value?.namespace === namespace && hash(value.chatHash) && typeof value.ready === 'boolean' && (value.ready ? hash(value.planDigest) : value.planDigest === '' || hash(value.planDigest))
    && Array.isArray(value.conflicts) && value.conflicts.length <= 2560 && value.conflicts.every(row => typeof row.key === 'string' && ['archive','binding'].includes(row.kind) && (row.kind === 'archive' || typeof row.category === 'string'))
    && Array.isArray(value.bindingReview) && value.bindingReview.length <= 2048 && value.bindingReview.every(row => typeof row.category === 'string' && typeof row.subjectKey === 'string')
    && (value.subjectReview === undefined || Array.isArray(value.subjectReview) && value.subjectReview.length <= 2080 && value.subjectReview.every(row => ['char','user','other'].includes(row.category) && typeof row.subjectKey === 'string' && row.subjectKey.length <= 1024 && typeof row.required === 'boolean' && ['matched','changed','missing','unverified'].includes(row.state)))
    && validMappings(value) && validAliases(value) && validHistory(value)&&validCarriers(value,carrierRequired) && (value.subjectMappingReview==null || Object.keys(value.subjectMappingReview).length===3 && hash(value.subjectMappingReview.digest) && count(value.subjectMappingReview.count) && value.subjectMappingReview.count<=2048 && count(value.subjectMappingReview.bindings) && value.subjectMappingReview.bindings<=2048)
    && (value.configuration?.connections === undefined || validStoryboardConnectionReview(value.configuration.connections))
    && (value.summary?.resourceOrigins === undefined || validStoryboardResourceOriginsSummary(value.summary.resourceOrigins))
    && (value.environmentReview == null || validStoryboardEnvironmentReview(value.environmentReview) && value.environmentReview.namespace === namespace && value.environmentReview.sourceDigest === value.sourceDigest && value.environmentReview.chatHash === value.chatHash && value.sourceLabelsMatched === (value.environmentReview.state === 'matched'))
    && Array.isArray(value.images) && value.images.length <= 30400 && value.images.every(row => typeof row.url === 'string' && ['missing','present','conflict'].includes(row.state))
    && ['added','replaced','kept'].every(key => count(value.characterSummary?.[key])) && count(value.summary?.images) && count(value.summary?.vibeFiles)
    && ['workflows','pools','characters'].every(key => count(value.summary?.[key]?.count)) && count(value.summary?.workflows?.versions);
}
const interrupted = () => fail('恢复会话已中断；部分原件或配置可能已保存。请先核对导入记录，再选择原包重新确认，不会自动重传。');
export function closeStoryboardBundleRestoreRuntime() { active?.close(); }

// A single live worker owns the immutable source and all heavy library operations. No synchronous fallback.
// Every RPC is bound to the session, operation and source; only an explicit restore can reach configuration.apply.
export async function openStoryboardBundleRestoreRuntime(file, { namespace, chatKey, guard, configuration, headers = () => ({}), signal,
  WorkerClass = globalThis.Worker, timeoutMs = 180000, totalTimeoutMs = 1800000 } = {}) {
  if (!(file instanceof Blob) || typeof guard !== 'function' || !configuration?.preview || !configuration?.apply) throw fail('恢复文件或页面核对无效');
  await guard(); if (active) throw fail('已有整包恢复会话，请先关闭原页面'); if (signal?.aborted) throw interrupted();
  const nativeCharacters = await captureCharacterWorkerStorage(namespace, guard);
  if (active) throw fail('已有整包恢复会话，请先关闭原页面'); if (signal?.aborted) throw interrupted();
  const id = crypto.randomUUID(); let worker, current = null, counter = 0, sourceDigest = '', closed = false,carrierRequired=false;
  const check = async () => { if (closed) throw interrupted(); await guard(); if (closed) throw interrupted(); };
  function finish(error, result) {
    const pending = current; if (!pending) return; current = null; pending.watch?.stop();
    error ? pending.reject(error) : pending.resolve(result);
  }
  function close(reason = interrupted()) {
    if (closed) return; closed = true; signal?.removeEventListener('abort', abort); worker?.terminate(); finish(reason); if (active === entry) active = null;
  }
  const abort = () => close(), entry = { close }; active = entry;
  async function command(action, payload) {
    try { await check(); } catch (error) { close(error); throw error; } if (current) throw fail('已有恢复操作正在执行');
    const captured = structuredClone(payload);
    if (action === 'restore' && captured.prepared?.environmentReview?.state === 'mapping-required' && captured.consent?.environmentMapped !== true) throw fail('请单独确认来源与目标环境映射');
    if(action==='restore'&&captured.prepared?.subjectMappings?.length&&captured.consent?.subjectsMapped!==true)throw fail('请单独确认角色或人设目标映射');
    if(action==='restore'&&captured.prepared?.sourceAliases?.changed&&captured.consent?.sourceAliasesReviewed!==true)throw fail('请单独确认原包USER地址整理');
    if(action==='restore'&&captured.prepared?.summary?.mappingReceipts?.count&&captured.consent?.historyReviewed!==true)throw fail('请单独确认保存历史迁移凭据');
    if(action==='restore'&&carrierRequired&&captured.consent?.carriersReviewed!==true)throw fail('请单独确认保全全部来源记录及原成员');
    if(action==='receipts')validateBundleMappingPageInput(captured);
    if(action==='carriers')validateBundleCarrierPageInput(captured);
    if(action==='aliases')validateBundleAliasInput(captured);
    if(action==='preview'&&captured.sourceAliasChoices!==undefined)validateBundleAliasInput({choices:captured.sourceAliasChoices,offset:0});
    return new Promise((resolve, reject) => {
      const operation = ++counter, pending = { operation, action, resolve, reject, lastRequest: 0, lastProgress:0, payload: captured }; current = pending;
      pending.watch=createVerifiedProgressWatch({idleMs:timeoutMs,totalMs:totalTimeoutMs,onTimeout:kind=>close(fail(kind==='total'?'恢复已达本次最长等待，部分可能已保存；请核对记录，不会自动重传':'恢复等待超时，长时间没有确认进展；部分可能已保存，请核对记录，不会自动重传'))});
      try { worker.postMessage({ id, operation, type: 'command', action, sourceDigest, payload: captured }); } catch (_) { close(fail('恢复后台连接失败，请核对可能保存的部分')); }
    });
  }
  try {
    worker = new WorkerClass(new URL('./qianmu-storyboard-bundle-restore-worker.js', import.meta.url), { type: 'module', name: 'qianmu-bundle-restore' });
    worker.addEventListener('error', () => close(fail('恢复后台异常，部分可能已保存；请核对原包与恢复记录')));
    worker.addEventListener('message', event => {
      const message = event.data, pending = current;
      if (closed || !pending || message?.id !== id || message.operation !== pending.operation) return;
      if(Object.hasOwn(message,'progress')){
        if(Object.keys(message).length!==3||!Number.isSafeInteger(message.progress)||message.progress!==pending.lastProgress+1){close(fail('恢复进度消息不符'));return;}
        pending.lastProgress=message.progress;void check().then(()=>{if(current===pending)pending.watch?.progress();},error=>close(error));return;
      }
      if (message.request) {
        if (!Number.isSafeInteger(message.request) || message.request <= pending.lastRequest || !['guard','configuration-preview','configuration-apply','configuration-subjects','configuration-targets'].includes(message.kind)) { close(fail('恢复后台核对消息不符')); return; }
        pending.lastRequest = message.request;
        void (async () => {
          try {
            await check(); let result;
            if (message.kind !== 'guard') {
              const input = message.payload, apply = message.kind === 'configuration-apply', subjects = message.kind === 'configuration-subjects', targets=message.kind==='configuration-targets';
              const fields = targets ? ['fingerprint','category','query','offset'] : subjects ? ['fingerprint','subjectEvidence','subjectBindings','subjectMappings','includeTargetEvidence'] : ['settings','chat','imageUrls','fingerprint','chatEvidence',...(apply?['expectedDigest']:[])];
              if (!hash(sourceDigest) || input?.fingerprint !== sourceDigest || Object.keys(input).some(key => !fields.includes(key))
                || subjects&&input.includeTargetEvidence!==undefined&&input.includeTargetEvidence!==true
                || (targets ? pending.action!=='targets' : apply ? pending.action !== 'restore' || pending.payload.consent?.confirmed !== true || pending.payload.consent?.environmentReviewed !== true || pending.payload.prepared?.subjectMappings?.length&&pending.payload.consent?.subjectsMapped!==true || pending.payload.prepared?.sourceAliases?.changed&&pending.payload.consent?.sourceAliasesReviewed!==true || pending.payload.prepared?.summary?.mappingReceipts?.count&&pending.payload.consent?.historyReviewed!==true||carrierRequired&&pending.payload.consent?.carriersReviewed!==true : !['preview','restore'].includes(pending.action))) throw fail('未经本次确认的配置请求，未应用');
              result = await configuration[targets ? 'targets' : subjects ? 'subjects' : apply ? 'apply' : 'preview'](input); await check();
            }
            if (current === pending) worker.postMessage({ id, operation: pending.operation, type: 'rpc', request: message.request, result });
          } catch (error) {
            if (closed || current !== pending) return;
            if (message.kind === 'guard') { close(error); return; }
            try { worker.postMessage({ id, operation: pending.operation, type: 'rpc', request: message.request, error: { code: error?.code || 'storyboard_bundle_configuration', message: String(error?.message || '配置未确认').slice(0, 240) } }); }
            catch (_) { close(interrupted()); }
          }
        })(); return;
      }
      if (message.action !== pending.action || !['result','error'].includes(message.type)) { close(fail('恢复后台返回不符')); return; }
      if (message.type === 'error') { finish(Object.assign(fail(String(message.error?.message || '恢复未确认')), { causeCode: message.error?.code })); return; }
      if (pending.action === 'open') {
        if (!hash(message.result?.sourceDigest) || message.sourceDigest !== message.result.sourceDigest) { close(fail('恢复文件摘要缺失')); return; }
        sourceDigest = message.sourceDigest;
        if(message.result.carrierRequired!==undefined&&typeof message.result.carrierRequired!=='boolean'){close(fail('来源保全范围未确认'));return;}carrierRequired=message.result.carrierRequired===true;
      } else if (message.sourceDigest !== sourceDigest ||(pending.action==='carriers'&&!validCarrierResult(message.result,namespace,sourceDigest,pending.payload)) || (pending.action==='receipts'&&!validReceiptResult(message.result,namespace,sourceDigest,pending.payload)) || (pending.action==='aliases'&&!validAliasResult(message.result,sourceDigest,pending.payload)) || (pending.action === 'resources' && (message.result?.sourceDigest !== sourceDigest || !validStoryboardResourceOriginsPage(message.result)
        ||message.result.offset!==(pending.payload.offset??0)||message.result.filter!==(pending.payload.filter??'all')))
        || (pending.action==='targets' && (message.result?.sourceDigest!==sourceDigest || !validStoryboardSubjectTargetPage(message.result,{sourceBound:true}) || ['category','query','offset'].some(key=>message.result[key]!==pending.payload[key])))
        || (!['restore','resources','targets','aliases','receipts','carriers'].includes(pending.action) && (message.result?.sourceDigest !== sourceDigest || !validView(message.result, namespace,carrierRequired)))
        || (pending.action === 'restore' && (message.result?.resourcesVerified !== true || message.result?.settingsVerified !== false))) { close(fail('恢复结果与当前原包不符')); return; }
      void check().then(() => { if (current === pending) finish(null, message.result); }, error => close(error));
    });
    signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) throw interrupted();
    const supplied = new Headers(headers()), csrf = supplied.get('x-csrf-token') || '';
    await command('open', { namespace, chatKey, file, csrf, ...(nativeCharacters ? {nativeCharacters} : {}) });
    return Object.freeze({ sourceDigest, get isOpen() { return !closed; }, preview: (decisions,subjectMappings,sourceAliasChoices) => command('preview', { decisions: decisions || {},...(subjectMappings!==undefined?{subjectMappings}:{}),...(sourceAliasChoices!==undefined?{sourceAliasChoices}:{}) }),
      aliases:input=>command('aliases',input),
      receipts:input=>command('receipts',input),
      carriers:input=>command('carriers',input),
      targets:options=>command('targets',options),
      resources: options => command('resources', options || {}),
      choose: decisions => command('choose', { decisions: decisions || {} }), restore: (prepared, consent) => command('restore', { prepared, consent }), close });
  } catch (error) { close(error); throw error; }
}
