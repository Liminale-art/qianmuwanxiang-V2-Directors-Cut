import { createImageAttemptStore } from './features/gallery/qianmu-image-attempt-store.js';
import { imageAttemptScopeKey } from './features/gallery/qianmu-image-attempts.js';
import {hasStoryboardStreamReference,normalizeStoryboardStreamReference,verifyStoryboardStreamReference,storyboardStreamBudgetReference} from './features/storyboard/qianmu-storyboard-stream-reference.js?v=1.59.414';
import {verifyStoryboardOrdinaryContinuation} from './features/storyboard/qianmu-storyboard-ordinary-continuation.js?v=1.59.414';
import {resolveImageAccountNamespace} from './features/account/qianmu-account-identity.js';
import {resolveStoryboardComfyCloud} from './features/comfy/qianmu-comfy-cloud-protocol.js';
import {inspectComfyImageExecution,requireComfyExecution} from './features/comfy/qianmu-comfy-audit.js?v=1.59.440';
export {resolveImageAccountNamespace} from './features/account/qianmu-account-identity.js';

const error = (code, message) => Object.assign(new Error(message), { code: `image_attempt_${code}` });
const MESSAGES = {
  busy: '此画面已在等待或生成中', already_generated: '此画面已生成，自动流程不重复提交',
  budget_exhausted: '本层自动插图已达上限，未追加生图',
  confirmation_required: '原请求结果未确认，请先核对渠道记录',
  ledger_full: '本层生图防重记录已满，请在存储管理中核查',
  storage_full: '生图防重记录已满，请在存储管理中核查',
};
const canonical = value => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
function admissionImageCount(job) {
  if (job.source !== 'comfy' || !job.automatic) return Number(job.payload?.parameters?.count ?? job.profile?.count ?? 1);
  // The durable ledger budgets narrative shots. A verified Comfy batch is one
  // shot, not N provider submissions; validate the actual graph, never Count alone.
  const policy = job.comfyExecution || {version:2,automatic:true,maxImages:8,
    outputNodeIds:job.profile?.comfyOutputNodeId?[job.profile.comfyOutputNodeId]:[],allowUnverified:false};
  if (policy.automatic !== true) throw error('count','本镜候选约定与自动任务不一致');
  const selection = job.payload?.comfyCharacterPlan?.references || job.profile?.comfyReferences;
  const checked = requireComfyExecution(inspectComfyImageExecution({prompt:job.payload?.prompt || job.prompt,
    negativePrompt:job.payload?.negative || '',model:job.profile?.model,parameters:job.payload?.parameters,
    references:selection?.enabled ? selection.items || [] : [],comfyExecution:policy}),policy);
  if (job.comfyExecution && (checked.expectedImages !== policy.expectedImages || checked.maxImages !== policy.maxImages))
    throw error('count','本镜候选数量已变化，未提交生成');
  return 1;
}
const hasWorldReference=job=>job?.shotSpec?.directorDecision?.approval?.mode==='world_setting'
  ||Object.hasOwn(job?.shotSpec?.directorDecision?.approval||{},'worldAutomation')
  ||String(job?.imageAdmission?.messageKey||'').startsWith('world-item:');
const worldIdentity=async(job,namespace)=>(await import('./features/character/qianmu-world-image-admission.js?v=1.59.414')).createWorldImageIdentity(job,namespace);
async function digest(value) {
  if (!globalThis.crypto?.subtle) throw error('identity', '当前环境不能安全识别生图请求，请使用 HTTPS 或本机地址');
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(value)));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function manageImageAdmissionStorage(options = {}) {
  const check=options.check||(()=>{});check();
  const namespace = await resolveImageAccountNamespace();
  check();
  if(options.remove&&namespace!==options.expectedNamespace)throw error('account','储存账户已变化或尚未盘点，请重新选择清理项目。');
  const store = createImageAttemptStore();
  try { return {...await store.manage(namespace, options),namespace}; }
  finally { store.close(); }
}

export async function createImageAdmissionIdentity(job, namespace) {
  if(job.imageAccountNamespace&&job.imageAdmission?.namespace&&job.imageAccountNamespace!==job.imageAdmission.namespace)throw error('identity','原画面账户来源冲突，未提交生图');
  const origin=job.imageAccountNamespace||job.imageAdmission?.namespace;
  if(origin&&origin!==namespace)throw error('account_changed','原画面属于另一 ST 账户，未提交生图');
  if(hasWorldReference(job))return worldIdentity(job,namespace);
  const ref = job.messageRef;
  if(hasStoryboardStreamReference(ref)&&(normalizeStoryboardStreamReference(ref).invalid||ref.chatKey!==job.chatKey))throw error('identity','流式原文身份无效，未授权生图');
  const budgetRef=hasStoryboardStreamReference(ref)?storyboardStreamBudgetReference(ref,namespace):ref;
  let scope;
  if (budgetRef?.messageKey && budgetRef?.revisionId) {
    scope = { namespace, chatKey: job.chatKey, messageKey: budgetRef.messageKey, revisionId: budgetRef.revisionId };
  } else if (job.target === 'gallery' && !job.automatic) {
    scope = { namespace, chatKey: job.chatKey || 'gallery', messageKey: 'gallery-only', revisionId: 'manual' };
  } else throw error('identity', '缺少原正文身份，未授权生图');
  imageAttemptScopeKey(scope);
  const old = job.imageAdmission;
  const sameScope = old?.version === 1 && old.namespace === namespace && old.chatKey === scope.chatKey && old.messageKey === scope.messageKey && old.revisionId === scope.revisionId;
  const spec = job.shotSpec || {};
  const logicalShotId = sameScope && /^[a-f0-9]{64}$/.test(old.logicalShotId || '') ? old.logicalShotId : await digest({
    paragraph: job.paragraphSelection || job.paragraphAnchor || null,
    scene: spec.sceneFingerprint || null, subject: spec.subject || job.originalPrompt || job.prompt || job.payload?.prompt || '',
    framing: job.shotType || spec.shotRole || 'custom', camera: spec.promptAtoms?.camera || [],
    variant: Number(job.requestIndex) || 1,
  });
  // Identity deliberately excludes artist/model/seed: a new rendition is still
  // a version of the same narrative shot, not another automatic budget slot.
  return { scope, logicalShotId, operationKey: logicalShotId };
}

export async function createImageHistorySeeds(rows, identity) {
  const seeds = [], seen = new Set();
  const coveredImages = new Set(rows.filter(row => row.snapshot && !row.url).flatMap(row => [row.recordId, ...(row.recordIds || [])]).filter(Boolean));
  for (const row of rows) {
    if (row.url && coveredImages.has(row.id)) continue;
    const job = { ...row, ...(row.snapshot || {}) };
    const ref = job.messageRef || row.messageRef;
    if (String(job.chatKey || row.chatKey || '') !== identity.scope.chatKey) continue;
    // Cross-device reconstruction uses the same original family as the live
    // ledger. Deleting/reloading a browser must not create fresh continuation slots.
    const proof=hasStoryboardStreamReference(ref)?normalizeStoryboardStreamReference(ref):null;
    if(proof?.invalid){
      if(ref.messageKey===identity.scope.messageKey||ref.stream?.family?.reference?.messageKey===identity.scope.messageKey)throw error('history','原流式数量记录不完整，未新增自动额度');
      continue;
    }
    const worldScope=identity.scope.messageKey.startsWith('world-item:');
    let worldDerived;
    if(worldScope){
      const source=job.shotSpec?.productionContext?.worldSource||job.productionContext?.worldSource;
      const sourceMatches=source&&`world-item:${source.field}:${source.itemId}`===identity.scope.messageKey&&source.revisionId===identity.scope.revisionId;
      const savedMatches=job.imageAdmission?.messageKey===identity.scope.messageKey&&job.imageAdmission?.revisionId===identity.scope.revisionId;
      if(!sourceMatches&&!savedMatches)continue;
      if(!hasWorldReference(job))throw error('history','世界画面的原授权缺失，未新增自动额度');
      worldDerived=await worldIdentity({...job,target:job.target??'gallery',inlineByDefault:job.inlineByDefault??job.inline??false},identity.scope.namespace);
      if(imageAttemptScopeKey(worldDerived.scope)!==imageAttemptScopeKey(identity.scope))throw error('history','世界画面的原数量记录归属不符');
      const old=job.imageAdmission;
      if(old&&(old.namespace!==identity.scope.namespace||old.logicalShotId!==worldDerived.logicalShotId))throw error('history','世界画面的原数量记录不完整');
    }else{
      const budgetRef=proof?storyboardStreamBudgetReference(ref):ref;
      if(budgetRef?.messageKey!==identity.scope.messageKey||budgetRef?.revisionId!==identity.scope.revisionId)continue;
    }
    if(proof?.family&&proof.family.namespace!==identity.scope.namespace)throw error('history','原流式数量记录账户不一致，未新增自动额度');
    const state = row.status === 'success' || row.status === 'completed' || row.url ? 'succeeded'
      : ['unknown', 'accepted'].includes(row.submissionState) ? row.submissionState
        : ['generating', 'queued'].includes(row.status) || (!row.submissionState && ['failed', 'cancelled'].includes(row.status) && Number(row.startedAt) > 0) ? 'unknown' : null;
    if (!state) continue;
    const saved = job.imageAdmission;
    const attemptId = saved?.version === 1 && typeof saved.attemptId === 'string' ? saved.attemptId : `history-${await digest(row.logId || (row.url && (row.groupId || row.taskId)) || row.id)}`;
    if (seen.has(attemptId)) continue;
    seen.add(attemptId);
    const derived = worldDerived||await createImageAdmissionIdentity({ ...job, messageRef: ref, chatKey: identity.scope.chatKey }, identity.scope.namespace);
    seeds.push({ attemptId, logicalShotId: derived.logicalShotId, operationKey: derived.operationKey, status: state,
      ...(job.source === 'novel' && job.connection?.imageTransport === 'service' ? { serviceBacked: true } : {}),
      // Unknown legacy provenance is counted conservatively. Explicit manual
      // work from this version does not spend automatic slots.
      automaticSlot: saved?.version === 1 ? Boolean(saved.automaticSlot) : job.automatic !== false && !['manual', 'manual_supplement'].includes(job.origin) });
    if (seeds.length > 256) throw error('history', '旧生图记录过多，请先核查并整理');
  }
  return seeds;
}

export function createImageAdmission({ store = createImageAttemptStore(), account = resolveImageAccountNamespace,
  ownerId = globalThis.crypto?.randomUUID?.(), confirm = async () => false, resolveHistoryReviews = async (_scope, seeds) => seeds, resolveSource, resolveContinuation=resolveSource, resolveWorldApproval } = {}) {
  const receipts = new WeakMap(), preparing = new WeakSet(), live = new Set();
  let closed = false;
  const current = (valid) => { if (closed || !valid()) throw error('cancelled', '生图上下文已变化，未继续提交'); };
  const verifyWorld=async(job,identity,valid)=>{
    if(!identity.worldReference)return;
    current(valid);
    if((await worldIdentity(job,identity.scope.namespace)).worldReference!==identity.worldReference)throw error('world_identity','造物之眼任务来源已变化，未提交');
    if(job.automatic&&(typeof resolveWorldApproval!=='function'||await resolveWorldApproval(job,identity.worldApproval)!==true))throw error('world_claim','造物之眼自动尝试尚未确认保存，未提交');
    current(valid);
    if((await worldIdentity(job,identity.scope.namespace)).worldReference!==identity.worldReference)throw error('world_identity','造物之眼任务来源已变化，未提交');
  };
  return {
    async preflight(jobs,{maxAutomatic,history=[],valid=()=>true}={}) {
      current(valid);
      if(!Array.isArray(jobs)||!jobs.length)throw error('request','缺少本批画面清单');
      if(typeof store.preflight!=='function')throw error('storage','当前环境无法核对整批生图容量，未提交');
      const namespace=await account();current(valid);
      const groups=new Map(),proofs=[];
      for(const job of jobs){
        current(valid);
        const proof=canonical(job);proofs.push([job,proof]);
        if(hasStoryboardStreamReference(job.messageRef))await verifyStoryboardStreamReference(job.messageRef,resolveSource&&(()=>resolveSource(job)));
        const identity=await createImageAdmissionIdentity(job,namespace);await verifyWorld(job,identity,valid);
        if(!hasStoryboardStreamReference(job.messageRef))await verifyStoryboardOrdinaryContinuation(job.messageRef,resolveContinuation&&(()=>resolveContinuation(job)),{namespace});
        const key=imageAttemptScopeKey(identity.scope);let group=groups.get(key);
        if(!group){group={scope:identity.scope,inputs:[],history:await createImageHistorySeeds(history,identity)};groups.set(key,group);}
        const kind=job.automatic?'automatic':job.imageAdmission||job.variantRootId||Number(job.attempt)>1?'redraw':job.manualSupplement?'supplement':'manual';
        group.inputs.push({attemptId:job.id,logicalShotId:identity.logicalShotId,operationKey:identity.operationKey,ownerId,kind,
          maxAutomatic:identity.worldReference?1:maxAutomatic,imageCount:admissionImageCount(job)});
      }
      current(valid);
      const decision=await store.preflight([...groups.values()]);current(valid);
      if(await account()!==namespace)throw error('account_changed','ST 账户已变化，未提交此批画面');
      current(valid);
      if(proofs.some(([job,proof])=>canonical(job)!==proof))throw error('identity','本批生图清单已变化，未提交');
      if(!decision?.ok)throw error(decision?.code||'storage',MESSAGES[decision?.code]||'本批生图容量无法确认，未提交');
      for(const job of jobs)job.imageAccountNamespace=namespace;
      return true;
    },
    async admit(job, { maxAutomatic, history = [], valid = () => true } = {}) {
      if (preparing.has(job) || receipts.has(job)) throw error('busy', MESSAGES.busy);
      preparing.add(job);
      let receipt;
      try {
        const sourceReference=job.messageRef?.messageKey?canonical(job.messageRef):'';
        current(valid);
        if(hasStoryboardStreamReference(job.messageRef))await verifyStoryboardStreamReference(job.messageRef,resolveSource&&(()=>resolveSource(job)));
        const identity = await createImageAdmissionIdentity(job, await account());
        await verifyWorld(job,identity,valid);
        const continuedSource=!hasStoryboardStreamReference(job.messageRef)&&await verifyStoryboardOrdinaryContinuation(job.messageRef,resolveContinuation&&(()=>resolveContinuation(job)),{namespace:identity.scope.namespace});
        let seeds = await createImageHistorySeeds(history, identity);
        if (seeds.some(seed => seed.serviceBacked && ['unknown','accepted'].includes(seed.status))) {
          seeds = await resolveHistoryReviews(identity.scope, seeds);
        }
        current(valid);
        const kind = job.automatic ? 'automatic' : job.imageAdmission || job.variantRootId || Number(job.attempt) > 1 ? 'redraw' : job.manualSupplement ? 'supplement' : 'manual';
        const input = { attemptId: job.id, logicalShotId: identity.logicalShotId, operationKey: identity.operationKey,
          ownerId, kind, maxAutomatic:identity.worldReference?1:maxAutomatic, imageCount: admissionImageCount(job) };
        let decision = await store.claim(identity.scope, input, seeds), confirmedAttempts = [];
        if (!decision.ok && decision.code === 'confirmation_required' && !job.automatic && job.source === 'novel' && job.connection?.imageTransport === 'service') {
          throw error('service_review_required', '原任务尚未确认完成，暂不能再次生成。请查看对应日志。');
        }
        if (!decision.ok && decision.code === 'confirmation_required' && !job.automatic) {
          current(valid);
          let cloud = false;
          try { cloud = job.source === 'comfy' && Boolean(resolveStoryboardComfyCloud(job.connection)); } catch (_) { /* Invalid roots keep the conservative existing warning. */ }
          const message = cloud ? '请先核对平台任务和账单；已知原任务仍在运行时请取消。若原结果或费用仍无法确认，继续即表示明确接受可能重复计费，并发起一次新的生图请求。'
            : '原请求可能已受理或扣费。请先核对渠道任务和账单并确认已结束；无法判断时请取消。原结果及费用仍可能未知，继续会发起一次新的生图请求。';
          if (await confirm('确认重新生图', message) === true) {
            current(valid);
            confirmedAttempts = JSON.parse(decision.confirmation).map(row => row[0]);
            decision = await store.claim(identity.scope, { ...input, confirmation: decision.confirmation }, seeds);
          }
        }
        if (!decision.ok) throw error(decision.code, MESSAGES[decision.code] || '未取得本次生图授权，请核查原任务');
        receipt = { ...identity, attemptId: input.attemptId, ownerId, begun: false, sourceReference, continuedSource };
        current(valid);
        if(continuedSource)await verifyStoryboardOrdinaryContinuation(job.messageRef,()=>resolveContinuation(job),{namespace:identity.scope.namespace,required:true});
        current(valid);
        await verifyWorld(job,identity,valid);
        if(sourceReference&&canonical(job.messageRef)!==sourceReference)throw error('identity','生图任务来源已变化，未提交');
        if(await account()!==identity.scope.namespace)throw error('account_changed','ST 账户已变化，未提交生图');
        current(valid);
        receipts.set(job, receipt);
        live.add(job);
        job.imageAdmission = { version: 1, ...identity.scope, logicalShotId: identity.logicalShotId,
          attemptId: input.attemptId, automaticSlot: decision.attempt.automaticSlot };
        job.imageAccountNamespace=identity.scope.namespace;
        // Live consent only: start-log's explicit snapshot whitelist excludes it.
        job.confirmedImageAttempts = confirmedAttempts;
        return true;
      } catch (failure) {
        if (receipt) await store.settle(receipt.scope, { ...receipt, outcome: 'not_submitted' });
        throw failure;
      } finally { preparing.delete(job); }
    },
    async beforeSubmit(job, valid = () => true) {
      const receipt = receipts.get(job);
      current(valid);
      if (!receipt) throw error('missing_reservation', '生图请求缺少有效授权，未继续提交');
      if(receipt.sourceReference&&canonical(job.messageRef)!==receipt.sourceReference)throw error('identity','生图任务来源已变化，未提交');
      if (await account() !== receipt.scope.namespace) throw error('account_changed', 'ST 账户已变化，未继续提交');
      await verifyWorld(job,receipt,valid);
      if(hasStoryboardStreamReference(job.messageRef))await verifyStoryboardStreamReference(job.messageRef,resolveSource&&(()=>resolveSource(job)));
      else receipt.continuedSource=await verifyStoryboardOrdinaryContinuation(job.messageRef,resolveContinuation&&(()=>resolveContinuation(job)),{namespace:receipt.scope.namespace,required:receipt.continuedSource});
      current(valid);
      if(receipt.sourceReference&&canonical(job.messageRef)!==receipt.sourceReference)throw error('identity','生图任务来源已变化，未提交');
      const decision = await store[receipt.begun ? 'continue' : 'begin'](receipt.scope, receipt);
      if (!decision.ok) throw error(decision.code, '生图授权已失效，未继续提交');
      receipt.begun = true;
      current(valid);
      if(receipt.continuedSource)await verifyStoryboardOrdinaryContinuation(job.messageRef,()=>resolveContinuation(job),{namespace:receipt.scope.namespace,required:true});
      current(valid);
      await verifyWorld(job,receipt,valid);
      if(receipt.sourceReference&&canonical(job.messageRef)!==receipt.sourceReference)throw error('identity','生图任务来源已变化，未提交');
      if(await account()!==receipt.scope.namespace)throw error('account_changed','ST 账户已变化，未继续提交');
      current(valid);
    },
    async settle(job, outcome) {
      const receipt = receipts.get(job);
      if (!receipt) return;
      const decision = await store.settle(receipt.scope, { ...receipt, outcome });
      if (!decision.ok) throw error(decision.code, '生图受理记录未完成结算，请核对渠道记录');
      if (outcome !== 'accepted') { receipts.delete(job); live.delete(job); }
    },
    async close() {
      closed = true;
      await Promise.allSettled([...live].map(job => {
        const receipt = receipts.get(job);
        return store.settle(receipt.scope, { ...receipt, outcome: receipt.begun ? 'unknown' : 'not_submitted' });
      }));
      live.clear(); store.close();
    },
    async confirmResult(saved) {
      if (!saved || saved.version !== 1 || await account() !== saved.namespace) throw error('account_changed', '原生图账户不匹配');
      const decision = await store.confirmResult({ namespace: saved.namespace, chatKey: saved.chatKey, messageKey: saved.messageKey, revisionId: saved.revisionId },
        { attemptId: saved.attemptId, logicalShotId: saved.logicalShotId });
      if (!decision.ok) throw error('identity', '原图与本地请求记录不匹配，未修改保护记录');
      return decision;
    },
    async confirmReview(saved, proof, valid = () => true) {
      current(valid);
      if (!saved || saved.version !== 1 || await account() !== saved.namespace) throw error('account_changed', '原生图账户不匹配');
      current(valid);
      if (proof?.kind !== 'image' || proof.reviewed !== true || proof.resultAvailable !== false || proof.attemptId !== saved.attemptId
        || !/^[a-f0-9]{64}$/.test(proof.confirmation || '')) throw error('identity', '原请求核查凭据不匹配');
      const decision = await store.review({ namespace: saved.namespace, chatKey: saved.chatKey, messageKey: saved.messageKey, revisionId: saved.revisionId },
        { attemptId: saved.attemptId, logicalShotId: saved.logicalShotId, confirmation: proof.confirmation,
          restore: true, automaticSlot: saved.automaticSlot }, () => !closed && valid());
      if (!decision.ok) throw error('identity', '原镜头核查未同步，请保留记录后重试');
      return decision;
    },
  };
}
