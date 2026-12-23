// 千幕 · SillyTavern Server Plugin
// 为豆包 TTS、分镜生图与向量／重排中转提供同源请求边界，密钥只在单次上游请求中使用。
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { createImageService, imageServiceTaskErrorPayload, IMAGE_SERVICE_TASK_VERSION } from './server/qianmu-image-service.js';
import { imageServiceAccount } from './server/qianmu-image-service-access.js';
import { installStoryboardServerBatchV2Routes } from './server/qianmu-storyboard-server-batch-v2-routes.js';
import { createImageRestoreService } from './server/qianmu-image-restore-service.js';
import { createSourceIdentityService } from './server/qianmu-source-identity-service.js';
import { sourceIdentityError, sourceIdentityErrorPayload } from './features/chat/qianmu-source-identity-contract.js';
import { createNotesSyncService } from './server/qianmu-notes-sync-service.js';
import { outboundFetch, blockedPrivateAddress, stBlockedPrivateMessage } from './server/qianmu-outbound-fetch.js';
import { notesSyncError, notesSyncErrorPayload } from './features/notes/qianmu-notes-sync-contract.js';
import {installGalleryDiscoveryRoutes} from './server/qianmu-gallery-discovery-routes.js';
import {installAssistantStorageRoutes} from './server/qianmu-assistant-storage-service.js';
import {installAccountFileRoutes} from './server/qianmu-account-file-service.js';
import {installGalleryOriginalRoutes} from './server/qianmu-gallery-original-routes.js';
import { createChatCharacterReceiptService } from './server/qianmu-chat-character-receipt-service.js';
import { createRecipeArchiveService } from './server/qianmu-recipe-archive-service.js';
import { recipeArchiveError, recipeArchiveErrorPayload } from './features/recipe/qianmu-recipe-archive-contract.js';
import { chatCharacterReceiptError, chatCharacterReceiptErrorPayload } from './features/chat/qianmu-chat-character-receipt.js';
import { imageRestoreError, imageRestoreErrorPayload } from './features/gallery/qianmu-image-restore-contract.js';
import {createVibeEncodingService,vibeServiceErrorPayload} from './server/qianmu-vibe-service.js';
import { checkServerComfyReadiness } from './server/qianmu-comfy-readiness-server.js';
import { createComfyServerTransport } from './server/qianmu-comfy-server-transport.js';
import { createComfyTargetStore } from './server/qianmu-comfy-target-store.js';
import { createComfyTargets } from './server/qianmu-comfy-targets.js';
import { createComfyService } from './server/qianmu-comfy-service.js';
import { createComfyCloudService } from './server/qianmu-comfy-cloud-service.js';
import { authorizeComfyCloudTarget } from './server/qianmu-comfy-cloud-access.js';
import { checkComfyCloudConnection } from './server/qianmu-comfy-cloud-check.js';
import { resolveStoryboardComfyCloud, requireComfyCloudImageSubmission } from './features/comfy/qianmu-comfy-cloud-protocol.js';
import { createNativeBackupPolicyService, nativeBackupPolicyErrorPayload } from './server/qianmu-st-backup-policy-service.js';
import {
  checkImageConnection,
  ImageGatewayError,
  generateImage,
  imageGatewayErrorPayload,
  imageGatewayCapabilities,
  listImageModels,
} from './server/qianmu-image-gateway.js';
import {
  cancelMiniMaxH3Video,
  createMiniMaxH3Video,
  openMiniMaxH3VideoResult,
  queryMiniMaxH3Video,
  videoGatewayErrorPayload,
} from './server/qianmu-video-gateway.js';
import { MINIMAX_H3_PROVIDER_CAPABILITY } from './features/video/qianmu-video-minimax.js?v=1.59.202';

const DOUBAO_ENDPOINT = 'https://openspeech.bytedance.com/api/v3/tts/unidirectional';
const MAX_TEXT_LENGTH = 10000;
const MAX_ADDITIONS_LENGTH = 20000;
const REQUEST_TIMEOUT_MS = 90000;
const ALLOWED_FORMATS = new Set(['mp3', 'ogg_opus', 'pcm']);
const ALLOWED_SAMPLE_RATES = new Set([16000, 24000, 32000, 48000]);
const ALLOWED_RESOURCE_IDS = new Set(['seed-tts-2.0', 'seed-icl-2.0', 'seed-icl-1.0']);
const ALLOWED_INFERENCE_MODELS = new Set(['seed-tts-2.0-expressive', 'seed-tts-1.1']);
const VIDEO_STREAM_TIMEOUT_MS = 15 * 60_000;
const RETRIEVAL_RELAY_PATH = /\/(?:embeddings(?:\/multimodal)?|rerank(?:s|ing)?)$/i;
const RETRIEVAL_RELAY_MAX_BODY = 4 * 1024 * 1024;
const RETRIEVAL_RELAY_MAX_REPLY = 32 * 1024 * 1024;
const RETRIEVAL_RELAY_TIMEOUT_MS = 60000;
const imageTaskServices = new Set();

// 读上游正文，超过上限就断开（不把整段读进内存）。
export async function readCappedBody(response, max) {
  const reader = response?.body?.getReader?.();
  if (!reader) return Buffer.alloc(0);
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { await reader.cancel().catch(() => {}); throw new Error('上游返回过大'); }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

async function pluginVersion() {
  try {
    const module = await import('./package.json', { with: { type: 'json' } });
    return String(module.default?.version || 'unknown');
  } catch (_) { return 'unknown'; }
}

export const info = Object.freeze({
  id: 'qianmu-tts',
  name: '千幕同源服务',
  description: '为千幕提供豆包语音、分镜图像、MiniMax H3 与向量重排中转的同源网关。',
});

function asString(value, max = 500) {
  return String(value ?? '').trim().slice(0, max);
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

function sanitizeRequest(input) {
  const request = input && typeof input === 'object' ? input : {};
  const reqParams = request.req_params && typeof request.req_params === 'object' ? request.req_params : {};
  const text = asString(reqParams.text, MAX_TEXT_LENGTH);
  const speaker = asString(reqParams.speaker, 240);
  if (!text) throw new Error('文本为空');
  if (!speaker) throw new Error('未指定豆包音色 ID');

  const audio = reqParams.audio_params && typeof reqParams.audio_params === 'object' ? reqParams.audio_params : {};
  const format = ALLOWED_FORMATS.has(audio.format) ? audio.format : 'mp3';
  const sampleRate = ALLOWED_SAMPLE_RATES.has(Number(audio.sample_rate)) ? Number(audio.sample_rate) : 24000;
  const additions = asString(reqParams.additions, MAX_ADDITIONS_LENGTH);
  if (additions) {
    try { JSON.parse(additions); }
    catch (_) { throw new Error('豆包 additions 不是有效 JSON'); }
  }
  const inferenceModel = asString(reqParams.model, 80);
  if (inferenceModel && !ALLOWED_INFERENCE_MODELS.has(inferenceModel)) throw new Error('豆包推理模型不在允许列表');

  return {
    user: { uid: asString(request.user?.uid, 120) || 'qianmu-tts' },
    req_params: {
      text,
      speaker,
      audio_params: {
        format,
        sample_rate: sampleRate,
        speech_rate: Math.round(clampNumber(audio.speech_rate, -50, 100, 0)),
        loudness_rate: Math.round(clampNumber(audio.loudness_rate, -50, 100, 0)),
        bit_rate: Math.round(clampNumber(audio.bit_rate, 32000, 256000, 128000)),
      },
      ...(additions ? { additions } : {}),
      ...(inferenceModel ? { model: inferenceModel } : {}),
    },
  };
}

async function waitForDrain(res) {
  if (typeof res.once !== 'function') return;
  await new Promise((resolve, reject) => {
    const cleanup = () => {
      res.off?.('drain', onDrain);
      res.off?.('close', onClose);
      res.off?.('error', onError);
    };
    const onDrain = () => { cleanup(); resolve(); };
    const onClose = () => { cleanup(); reject(new Error('video result client disconnected')); };
    const onError = (error) => { cleanup(); reject(error); };
    res.once('drain', onDrain);
    res.once('close', onClose);
    res.once('error', onError);
  });
}

export async function streamMiniMaxH3VideoResult(opened, res) {
  const reader = opened?.response?.body?.getReader?.();
  if (!reader || typeof res?.write !== 'function') throw new Error('video result stream is unavailable');
  let bytes = 0;
  let timedOut = false;
  let closed = false;
  const onClose = () => {
    closed = true;
    void reader.cancel().catch(() => {});
  };
  res.once?.('close', onClose);
  const timer = setTimeout(() => {
    timedOut = true;
    void reader.cancel().catch(() => {});
  }, VIDEO_STREAM_TIMEOUT_MS);
  try {
    res.status(200);
    res.set('Content-Type', opened.contentType);
    res.set('Content-Disposition', `inline; filename="${opened.fileName}"`);
    res.set('Cross-Origin-Resource-Policy', 'same-origin');
    if (opened.contentLength > 0) res.set('Content-Length', String(opened.contentLength));
    while (!closed) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      bytes += chunk.length;
      if (bytes > opened.maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error('video result stream exceeded its size limit');
      }
      if (!res.write(chunk)) await waitForDrain(res);
    }
    if (timedOut) throw new Error('video result stream timed out');
    if (!closed) res.end();
    return { bytes, completed: !closed };
  } finally {
    clearTimeout(timer);
    res.off?.('close', onClose);
    try { reader.releaseLock(); } catch (_) {}
  }
}

export async function init(router, options = {}) {
  router.get('/health', async (_req, res) => res.json({
    ok: true,
    plugin: info.id,
    version: await pluginVersion(),
    schemaVersion: 1,
    delivery: 'optional',
    services: ['doubao-tts', 'storyboard-image', 'minimax-h3', 'retrieval-relay'],
  }));

  router.get('/image/capabilities', async (_req, res) => prepareImageResponse(res).json(imageGatewayCapabilities(await pluginVersion())));

  const hostWorkingDirectory = process.cwd();
  const prepareImageResponse = (res) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    return res;
  };

  // ST's native chat backup retention is a server-wide startup setting. Keep
  // the file operation behind the same-origin server plugin so the browser
  // never guesses a deployment path or writes config.yaml itself.
  const nativeBackupPolicy = createNativeBackupPolicyService({
    commandLineArgs: globalThis.COMMAND_LINE_ARGS,
    cwd: hostWorkingDirectory,
  });
  router.post('/st-backup-policy', async (req, res) => {
    prepareImageResponse(res);
    const profile = req.user?.profile;
    if (!profile || profile.enabled === false || typeof profile.handle !== 'string' || !profile.handle.trim()) {
      return res.status(401).json({ ok: false, code: 'account', message: '尚未确认当前 ST 登录状态' });
    }
    try {
      const action = req.body?.action || 'read';
      const canWrite = profile.admin === true;
      if (action === 'read') {
        const result = await nativeBackupPolicy.read();
        return res.json({ ...result, writable: result.writable && canWrite,
          ...(canWrite ? {} : { message: '当前 ST 账户无权修改全局备份数量' }) });
      }
      if (action === 'write') {
        if (!canWrite) return res.status(403).json({ ok: false, code: 'permission', message: '当前 ST 账户无权修改全局备份数量' });
        return res.json(await nativeBackupPolicy.write(req.body?.numberOfBackups));
      }
      return res.status(400).json({ ok: false, code: 'request', message: 'ST 原生备份设置请求无效' });
    } catch (cause) {
      const result = nativeBackupPolicyErrorPayload(cause);
      return res.status(result.status).json(result.body);
    }
  });

  let imageTasks;
  // ST accepts relative dataRoot configuration (including its ./data default)
  // and initializes plugins after selecting its working directory. Resolve only
  // that trusted host value, against the init cwd rather than a later request's.
  const hostDataRoot = () => {
    const value = options.dataRoot === undefined ? globalThis.DATA_ROOT : options.dataRoot;
    if (typeof value !== 'string' || !value.trim() || value.includes('\0') || path.isAbsolute(value)) return value;
    // Drive-relative Windows paths depend on mutable per-drive cwd; let the
    // stores reject them as non-absolute, without changing POSIX colon names.
    if (process.platform === 'win32' && path.parse(value).root) return value;
    return path.resolve(hostWorkingDirectory, value);
  };
  installStoryboardServerBatchV2Routes(router,{dataRoot:hostDataRoot,register:service=>imageTaskServices.add(service)});
  let notesSync;
  for (const [method, route] of [['get','/notes'],['post','/notes/write']]) router[method](route, async (req,res) => {
    prepareImageResponse(res);
    const controller = new AbortController(), onClose = () => {if(!res.writableEnded)controller.abort();};
    res.once?.('close',onClose);
    try {
      try {imageServiceAccount(req);} catch (_) {throw notesSyncError('account','请先登录 ST 账户同步便笺',401);}
      if(!notesSync){notesSync=createNotesSyncService({...(options.notesSyncOptions||{}),dataRoot:hostDataRoot()});imageTaskServices.add(notesSync);}
      const result = method==='get' ? await notesSync.list(req,{signal:controller.signal}) : await notesSync.write(req,req.body,{signal:controller.signal});
      if(!res.destroyed&&!res.writableEnded)return res.json(result);
    } catch(error) {
      const result=notesSyncErrorPayload(error);
      if(!res.destroyed&&!res.writableEnded)return res.status(result.status).json(result.body);
    } finally {res.off?.('close',onClose);}
  });
  let sourceIdentity;
  const sourceIdentityFor = req => {
    try { imageServiceAccount(req); } catch (_) { throw sourceIdentityError('account', '请先登录 ST 账户核对来源标识', 401); }
    if (!sourceIdentity) {
      sourceIdentity = createSourceIdentityService({ ...(options.sourceIdentityOptions || {}), dataRoot: hostDataRoot() });
      imageTaskServices.add(sourceIdentity);
    }
    return sourceIdentity;
  };
  for (const [method, route, action] of [['get', '/source-identity', 'inspect'], ['post', '/source-identity/initialize', 'initialize']]) router[method](route, async (req, res) => {
    prepareImageResponse(res);
    const controller = new AbortController(), onClose = () => { if (!res.writableEnded) controller.abort(); };
    res.once?.('close', onClose);
    try {
      const service = sourceIdentityFor(req), options = { signal: controller.signal };
      const result = action === 'inspect' ? await service.inspect(req, options) : await service.initialize(req, req.body, options);
      if (!res.destroyed && !res.writableEnded) return res.json(result);
    } catch (error) {
      const result = sourceIdentityErrorPayload(error);
      if (!res.destroyed && !res.writableEnded) return res.status(result.status).json(result.body);
    } finally { res.off?.('close', onClose); }
  });
  let recipeArchive;
  for(const [route,method] of [['/chat-gallery/recipe/preserve','preserve'],['/chat-gallery/recipe/read','read'],['/chat-gallery/recipe/storage','storage'],['/chat-gallery/recipe/restore','restore'],['/chat-gallery/recipe/verify-restored','verifyRestored'],['/chat-gallery/recipe/batch-capabilities','batchCapabilities'],['/chat-gallery/recipe/preserve-batch','preserveBatch']])router.post(route,async(req,res)=>{
    prepareImageResponse(res);
    const controller=new AbortController(),onClose=()=>{if(!res.writableEnded)controller.abort();};res.once?.('close',onClose);
    try{
      try{imageServiceAccount(req);}catch{throw recipeArchiveError('account','请先登录 ST 账户保全配方',401);}
      if(!recipeArchive){recipeArchive=createRecipeArchiveService({...options.recipeArchiveOptions,dataRoot:hostDataRoot()});imageTaskServices.add(recipeArchive);}
      const result=await recipeArchive[method](req,req.body,{signal:controller.signal});
      if(!res.destroyed&&!res.writableEnded)return res.json(result);
    }catch(error){const result=recipeArchiveErrorPayload(error);if(!res.destroyed&&!res.writableEnded)return res.status(result.status).json(result.body);}
    finally{res.off?.('close',onClose);}
  });
  installGalleryDiscoveryRoutes(router,{dataRoot:hostDataRoot,register:service=>imageTaskServices.add(service),serviceOptions:options.galleryDiscoveryOptions});
  installAssistantStorageRoutes(router,{dataRoot:hostDataRoot,register:service=>imageTaskServices.add(service),serviceOptions:options.assistantStorageOptions});
  installAccountFileRoutes(router,{dataRoot:hostDataRoot,register:service=>imageTaskServices.add(service),serviceOptions:options.accountFileOptions});
  installGalleryOriginalRoutes(router,{dataRoot:hostDataRoot,register:service=>imageTaskServices.add(service),serviceOptions:options.galleryOriginalOptions});
  let chatCharacterReceipt;
  for(const [route,method] of [['/chat-characters/receipt','inspect'],['/chat-gallery/receipt','inspectGallery'],['/chat-gallery/record','readGalleryRecord'],['/chat-gallery/details','readGalleryDetails'],['/chat-gallery/evidence','readGalleryEvidence'],['/chat-gallery/evidence-source','readGalleryEvidenceSource'],['/chat-gallery/state','readGalleryState'],['/chat-gallery/supplement','readGallerySupplement']])router.post(route, async (req, res) => {
    prepareImageResponse(res);
    const controller = new AbortController(), onClose = () => { if (!res.writableEnded) controller.abort(); };
    res.once?.('close', onClose);
    try {
      try { imageServiceAccount(req); } catch (_) { throw chatCharacterReceiptError('account', '请先登录 ST 账户核验聊天', 401); }
      if (!chatCharacterReceipt) {
        chatCharacterReceipt = createChatCharacterReceiptService({ ...(options.chatCharacterReceiptOptions || {}), dataRoot: hostDataRoot() });
        imageTaskServices.add(chatCharacterReceipt);
      }
      const result = await chatCharacterReceipt[method](req, req.body, { signal: controller.signal });
      if (!res.destroyed && !res.writableEnded) return res.json(result);
    } catch (error) {
      const result = chatCharacterReceiptErrorPayload(error);
      if (!res.destroyed && !res.writableEnded) return res.status(result.status).json(result.body);
    } finally { res.off?.('close', onClose); }
  });
  let imageRestore;
  const restoreFor = req => {
    try { imageServiceAccount(req); } catch (_) { throw imageRestoreError('account', '请先登录 ST 账户恢复原图', 401); }
    if (!imageRestore) {
      imageRestore = createImageRestoreService({ ...(options.imageRestoreOptions || {}), dataRoot: hostDataRoot() });
      imageTaskServices.add(imageRestore);
    }
    return imageRestore;
  };
  router.get('/image/restore/capabilities', async (req, res) => {
    prepareImageResponse(res);
    try { return res.json(await restoreFor(req).capabilities(req)); }
    catch (error) { const result = imageRestoreErrorPayload(error); return res.status(result.status).json(result.body); }
  });
  for (const action of ['inspect', 'restore']) router.post(`/image/restore/${action}`, async (req, res) => {
    prepareImageResponse(res);
    const controller = new AbortController(), onClose = () => { if (!res.writableEnded) controller.abort(); };
    res.once?.('close', onClose);
    try {
      const result = await restoreFor(req)[action](req, req.body, { signal: controller.signal });
      if (!res.destroyed && !res.writableEnded) return res.json(result);
    } catch (error) {
      const result = imageRestoreErrorPayload(error);
      if (!res.destroyed && !res.writableEnded) return res.status(result.status).json(result.body);
    } finally { res.off?.('close', onClose); }
  });
  let vibeService;
  const vibesFor=req=>{
    imageServiceAccount(req);
    if(!vibeService){vibeService=createVibeEncodingService({dataRoot:hostDataRoot(),...(options.vibeServiceOptions||{})});imageTaskServices.add(vibeService);}
    return vibeService;
  };
  router.get('/image/vibe/capabilities',(req,res)=>{
    prepareImageResponse(res);
    try{const account=imageServiceAccount(req);vibesFor(req);return res.json({ok:true,version:1,accountBindingVersion:1,expectedAccount:account.namespace,
      nativeEncoding:true,resultRetrieval:true,automaticReplay:false,maxEncodingBytes:8*1024*1024,sharedNativeChannelVersion:1,receiptBindingVersion:1,nativeReviewVersion:1});}
    catch(error){const result=vibeServiceErrorPayload(error);return res.status(result.status).json(result.body);}
  });
  for(const action of ['query','result','submit','review','confirmReview'])router.post(`/image/vibe/${action}`,async(req,res)=>{
    prepareImageResponse(res);const controller=new AbortController(),onClose=()=>{if(!res.writableEnded)controller.abort();};res.once?.('close',onClose);
    try{const result=await vibesFor(req)[action](req,req.body,{signal:controller.signal});if(!res.destroyed&&!res.writableEnded)return res.json(result);}
    catch(error){const result=vibeServiceErrorPayload(error);if(!res.destroyed&&!res.writableEnded)return res.status(result.status).json(result.body);}
    finally{res.off?.('close',onClose);}
  });
  let comfyTargets;
  const targetsFor = req => {
    try { imageServiceAccount(req); } catch (_) { throw new ImageGatewayError(401, 'comfy_targets_authentication', '请先登录 ST 账户'); }
    return comfyTargets ||= createComfyTargets({ store: options.comfyTargetStore || createComfyTargetStore({ dataRoot: hostDataRoot() }) });
  };
  const comfyTransportOptions = () => ({ ...(options.comfyTransportOptions || {}), authorizeTarget: (req, input) => targetsFor(req).acquire(req, input) });
  let comfyTasks;
  const comfyTasksFor = req => {
    try { imageServiceAccount(req); } catch (_) { throw Object.assign(new ImageGatewayError(401, 'comfy_transport_authentication', '请先登录 ST 账户'), { submissionState: 'not_submitted' }); }
    if (!comfyTasks) {
      comfyTasks = createComfyService({ dataRoot: hostDataRoot(), ...(options.comfyTaskOptions || {}),
        authorizeTarget: (request, input) => targetsFor(request).acquire(request, input),
        prepareTransport: (request, input, operation, { signal } = {}) => createComfyServerTransport(request, input, { ...comfyTransportOptions(), operation, signal }),
      });
      imageTaskServices.add(comfyTasks);
    }
    return comfyTasks;
  };
  let comfyCloudTasks;
  const comfyCloudTasksFor = req => {
    try { imageServiceAccount(req); } catch (_) { throw new ImageGatewayError(401, 'comfy_cloud_authentication', '请先登录原ST账户'); }
    if (!comfyCloudTasks) {
      comfyCloudTasks = createComfyCloudService({ dataRoot: hostDataRoot(), ...(options.comfyCloudTaskOptions || {}), transportOptions: {
        ...(options.comfyTransportOptions || {}), authorizeTarget: (request,input) => authorizeComfyCloudTarget(request,input,{policy:options.authorizeCloudTarget}),
      } });
      imageTaskServices.add(comfyCloudTasks);
    }
    return comfyCloudTasks;
  };
  router.get('/image/comfy/cloud/capabilities', (req, res) => {
    prepareImageResponse(res);
    try {
      comfyCloudTasksFor(req); const account = imageServiceAccount(req);
      return res.json({ ok: true, version: 1, expectedAccount: account.namespace, accountBindingVersion: 1,
        scope: 'cloud-still', automaticProviders: ['comfy-cloud', 'runninghub'], readinessProviders: ['comfy-cloud', 'runninghub'], submissionProviders: ['comfy-cloud', 'runninghub'], queryProviders: ['comfy-cloud', 'runninghub'], resultProviders: ['comfy-cloud', 'runninghub'],
        submission: true, deploymentSubmission: true, cancellation: true, referenceUpload: true, catalogVersion: 1, manualReview: true,
        resultRetrieval: true, archiveConfirmation: true, automaticReplay: false });
    } catch (error) { const result = imageGatewayErrorPayload(error); return res.status(result.status).json(result.body); }
  });
  for (const action of ['submit', 'query', 'result', 'acknowledge', 'catalog', 'cancel', 'readiness', 'review', 'confirmReview']) router.post(`/image/comfy/cloud/tasks/${action}`, async (req, res) => {
    prepareImageResponse(res);
    const controller = new AbortController(), onClose = () => { if (!res.writableEnded) controller.abort(); };
    res.once?.('close', onClose);
    try {
      const service=comfyCloudTasksFor(req);
      if(action==='submit') {
        try {
          if(req.body?.automatic===true&&req.body?.request?.execution?.automatic!==true)throw Error('自动生成标记与工作流不一致，未提交生图');
          requireComfyCloudImageSubmission(req.body?.request?.connection,{automatic:req.body?.automatic===true||req.body?.request?.execution?.automatic!==false});
        }
        catch(error) { throw Object.assign(new ImageGatewayError(400,'comfy_cloud_submission_scope',error.message),{submissionState:'not_submitted',retryable:false}); }
      }
      const result = await service[action](req, req.body, { signal: controller.signal });
      if (!res.destroyed && !res.writableEnded) return res.json(result);
    } catch (error) {
      const result = imageGatewayErrorPayload(error);
      if (!res.destroyed && !res.writableEnded) return res.status(result.status).json(result.body);
    } finally { res.off?.('close', onClose); }
  });
  router.post('/image/comfy/tasks/query', async (req, res) => {
    prepareImageResponse(res);
    try { return res.json(await comfyTasksFor(req).query(req, req.body)); }
    catch (error) { const result = imageGatewayErrorPayload(error); return res.status(result.status).json(result.body); }
  });
  for (const action of ['result', 'acknowledge', 'catalog', 'discard']) router.post(`/image/comfy/tasks/${action}`, async (req, res) => {
    prepareImageResponse(res);
    const controller = new AbortController(), onClose = () => { if (!res.writableEnded) controller.abort(); };
    res.once?.('close', onClose);
    try {
      const result = await comfyTasksFor(req)[action](req, req.body, { signal: controller.signal });
      if (!res.destroyed && !res.writableEnded) return res.json(result);
    } catch (error) {
      const result = imageGatewayErrorPayload(error);
      if (!res.destroyed && !res.writableEnded) return res.status(result.status).json(result.body);
    } finally { res.off?.('close', onClose); }
  });
  router.get('/image/comfy/targets', async (req, res) => {
    prepareImageResponse(res);
    try { return res.json(await targetsFor(req).list(req)); }
    catch (error) { const result = imageGatewayErrorPayload(error); return res.status(result.status).json(result.body); }
  });
  router.post('/image/comfy/targets', async (req, res) => {
    prepareImageResponse(res);
    try { return res.json(await targetsFor(req).change(req, req.body)); }
    catch (error) { const result = imageGatewayErrorPayload(error); return res.status(result.status).json(result.body); }
  });
  const tasksFor = (req) => {
    imageServiceAccount(req);
    if (!imageTasks) {
      imageTasks = createImageService({ dataRoot: hostDataRoot(), ...(options.imageTaskOptions || {}) });
      imageTaskServices.add(imageTasks);
    }
    return imageTasks;
  };
  router.get('/image/tasks/capabilities', (req, res) => {
    prepareImageResponse(res);
    try {
      imageServiceAccount(req);
      // Construction checks the trusted host path but performs no disk/network IO.
      tasksFor(req);
      return res.json({ ok: true, schemaVersion: IMAGE_SERVICE_TASK_VERSION, taskLocatorVersion: 1, accountBindingVersion: 1, catalogVersion: 1, providers: ['novel'], protocols: ['novelai'],
        scope: 'coordinated-endpoints-only', resultRetrieval: true, resultAcknowledgement: true, explicitCacheCleanup: true,
        maxPending: 32, maxActive: 2, automaticRestartReplay: false, sharedNativeChannelVersion: 1,nativeReviewVersion:1,
      });
    } catch (error) { const result = imageServiceTaskErrorPayload(error); return res.status(result.status).json(result.body); }
  });
  for (const action of ['submit', 'query', 'result', 'acknowledge', 'discard', 'catalog','review','confirmReview']) {
    router.post(`/image/tasks/${action}`, async (req, res) => {
      prepareImageResponse(res);
      const controller = new AbortController();
      // Request.close also fires after an ordinary request body is read in Node.
      // Only an unfinished RESPONSE closing means the waiting client went away.
      const onClose = () => { if (!res.writableEnded) controller.abort(); };
      if (action === 'submit') res.once?.('close', onClose);
      try {
        const service = tasksFor(req);
        const body = await service[action](req, req.body, { signal: controller.signal });
        if (!res.destroyed && !res.writableEnded) return res.json(body);
      } catch (error) {
        const result = imageServiceTaskErrorPayload(error);
        console.warn('[千幕生图任务]', result.body.code);
        if (!res.destroyed && !res.writableEnded) return res.status(result.status).json(result.body);
      } finally { res.off?.('close', onClose); }
      return undefined;
    });
  }

  router.post('/image/comfy/readiness', async (req, res) => {
    prepareImageResponse(res);
    const controller = new AbortController();
    const onClose = () => { if (!res.writableEnded) controller.abort(); };
    res.once?.('close', onClose);
    try {
      const result = await checkServerComfyReadiness(req, req.body, { ...comfyTransportOptions(), signal: controller.signal });
      if (!res.destroyed && !res.writableEnded) return res.json(result);
    } catch (error) {
      const status = Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599 ? error.status : 400;
      const message = /^(?:comfy_|image_service_|private_|invalid_|unsafe_|base_url)/.test(error?.code || '') ? error.message : '节点检查失败，未提交生成';
      if (!res.destroyed && !res.writableEnded) return res.status(status).json({ ok: false, code: error?.code || 'comfy_readiness_failed', message, submissionState: 'not_submitted' });
    } finally { res.off?.('close', onClose); }
    return undefined;
  });

  router.post('/image/check', async (req, res) => {
    prepareImageResponse(res);
    const controller=new AbortController(),onClose=()=>{if(!res.writableEnded)controller.abort();};res.once?.('close',onClose);
    try {
      if(req.body?.provider==='comfy' && resolveStoryboardComfyCloud(req.body)) return res.json(await checkComfyCloudConnection(req,req.body,
        {policy:options.authorizeCloudTarget,transportOptions:options.comfyTransportOptions,signal:controller.signal}));
      return res.json(await checkImageConnection(req.body, { prepareComfyTransport: (input, operation) => createComfyServerTransport(req, input, { ...comfyTransportOptions(), operation }) }));
    } catch (error) {
      const result = imageGatewayErrorPayload(error);
      console.warn('[千幕分镜网关] 连接检查失败', result.body.code);
      return res.status(result.status).json(result.body);
    } finally {res.off?.('close',onClose);}
  });

  router.post('/image/models', async (req, res) => {
    prepareImageResponse(res);
    try {
      return res.json(await listImageModels(req.body, { prepareComfyTransport: (input, operation) => createComfyServerTransport(req, input, { ...comfyTransportOptions(), operation }) }));
    } catch (error) {
      const result = imageGatewayErrorPayload(error);
      console.warn('[千幕分镜网关] 模型列表读取失败', result.body.code, result.body.upstreamStatus || '');
      return res.status(result.status).json(result.body);
    }
  });

  router.post('/image/generate', async (req, res) => {
    prepareImageResponse(res);
    const controller = new AbortController();
    const onClose = () => { if (!res.writableEnded) controller.abort(); };
    res.once?.('close', onClose);
    try {
      if (String(req.body?.provider || '').trim().toLowerCase() === 'comfy') {
        const result = await comfyTasksFor(req).submit(req, req.body, { signal: controller.signal });
        if (!res.destroyed && !res.writableEnded) return res.json(result);
        return undefined;
      }
      if(String(req.body?.provider||'').trim().toLowerCase()==='novel'&&['','novelai'].includes(String(req.body?.protocol||'').trim().toLowerCase())){
        // Preserve the legacy image response, but never let this entry bypass the authenticated native queue.
        // Old callers lack an idempotency ID; the returned serviceTask locates this original instead of replaying it.
        const result=await tasksFor(req).submit(req,{schemaVersion:1,attemptId:randomUUID(),automatic:false,request:req.body},{signal:controller.signal});
        if(!res.destroyed&&!res.writableEnded)return res.json(result);return undefined;
      }
      return res.json(await generateImage(req.body, { prepareComfyTransport: (input, operation) => createComfyServerTransport(req, input, { ...comfyTransportOptions(), operation }) }));
    } catch (error) {
      const result = String(error?.code||'').startsWith('image_service_')?imageServiceTaskErrorPayload(error):imageGatewayErrorPayload(error);
      console.warn('[千幕分镜网关] 生成失败', result.body.code, result.body.upstreamStatus || '');
      if (!res.destroyed && !res.writableEnded) return res.status(result.status).json(result.body);
    } finally { res.off?.('close', onClose); }
  });

  router.get('/video/minimax/capabilities', (_req, res) => prepareImageResponse(res).json({
    ok: true,
    provider: MINIMAX_H3_PROVIDER_CAPABILITY.id,
    model: MINIMAX_H3_PROVIDER_CAPABILITY.model,
    modes: [...MINIMAX_H3_PROVIDER_CAPABILITY.modes],
    resolutions: [...MINIMAX_H3_PROVIDER_CAPABILITY.resolutions],
    duration: { ...MINIMAX_H3_PROVIDER_CAPABILITY.duration },
    transport: MINIMAX_H3_PROVIDER_CAPABILITY.transport,
    browserDirect: MINIMAX_H3_PROVIDER_CAPABILITY.browserDirect,
    keyType: MINIMAX_H3_PROVIDER_CAPABILITY.keyType,
  }));

  router.post('/video/minimax/create', async (req, res) => {
    prepareImageResponse(res);
    try {
      return res.json(await createMiniMaxH3Video(req.body));
    } catch (error) {
      const result = videoGatewayErrorPayload(error);
      console.warn('[千幕 H3 网关] 创建失败', result.body.code, result.body.upstreamStatus || '');
      return res.status(result.status).json(result.body);
    }
  });

  router.post('/video/minimax/query', async (req, res) => {
    prepareImageResponse(res);
    try {
      return res.json(await queryMiniMaxH3Video(req.body));
    } catch (error) {
      const result = videoGatewayErrorPayload(error);
      console.warn('[千幕 H3 网关] 查询失败', result.body.code, result.body.upstreamStatus || '');
      return res.status(result.status).json(result.body);
    }
  });

  router.post('/video/minimax/cancel', async (req, res) => {
    prepareImageResponse(res);
    try {
      return res.json(await cancelMiniMaxH3Video(req.body));
    } catch (error) {
      const result = videoGatewayErrorPayload(error);
      console.warn('[千幕 H3 网关] 取消失败', result.body.code, result.body.upstreamStatus || '');
      return res.status(result.status).json(result.body);
    }
  });

  router.post('/video/minimax/result', async (req, res) => {
    prepareImageResponse(res);
    try {
      const opened = await openMiniMaxH3VideoResult(req.body);
      return await streamMiniMaxH3VideoResult(opened, res);
    } catch (error) {
      if (res.headersSent) {
        console.warn('[千幕 H3 网关] 成片流传输中断');
        res.destroy?.();
        return undefined;
      }
      const result = videoGatewayErrorPayload(error);
      console.warn('[千幕 H3 网关] 成片读取失败', result.body.code, result.body.upstreamStatus || '');
      return res.status(result.status).json(result.body);
    }
  });

  // 向量与重排的同源中转：有的服务出错时不放行跨域，浏览器只看得到「连不上」，由这里代发一次、把状态与原文原样带回。
  // 只转发到 embeddings／embeddings/multimodal／rerank／reranks／reranking，只带 JSON 正文与 Authorization，不跟随跳转。
  // 经 ST 的出站路发出：开着请求代理就走代理，开着内网地址过滤就照它放行或拦下。
  router.post('/retrieval/relay', async (req, res) => {
    const refuse = message => res.set('X-Qianmu-Relay', 'refused').status(400).send(message);
    let target;
    try { target = new URL(asString(req.body?.url, 2048)); } catch (_) { return refuse('地址格式无效'); }
    if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password || target.search || target.hash
      || !RETRIEVAL_RELAY_PATH.test(target.pathname)) return refuse('只能转发向量或重排接口');
    const body = typeof req.body?.body === 'string' ? req.body.body : '';
    if (!body || body.length > RETRIEVAL_RELAY_MAX_BODY) return refuse('请求正文为空或过大');
    try { JSON.parse(body); } catch (_) { return refuse('请求正文不是 JSON'); }
    const authorization = typeof req.body?.authorization === 'string' ? req.body.authorization.trim() : '';
    if (authorization.length > 8192 || /[\r\n\0]/.test(authorization)) return refuse('Key 含有换行或控制字符');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), RETRIEVAL_RELAY_TIMEOUT_MS);
    const stop = () => { if (!res.writableFinished) controller.abort(); };
    res.once?.('close', stop);
    try {
      const upstream = await (options.relayFetchImpl || options.outboundFetchImpl || outboundFetch)(target, { method: 'POST', redirect: 'manual', signal: controller.signal, body,
        headers: { 'Content-Type': 'application/json', ...(authorization ? { Authorization: authorization } : {}) } });
      const data = await readCappedBody(upstream, RETRIEVAL_RELAY_MAX_REPLY);
      res.set('X-Qianmu-Relay', 'upstream');
      res.set('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream');
      const retryAfter = upstream.headers.get('retry-after');
      if (retryAfter) res.set('Retry-After', retryAfter);
      return res.status(upstream.status).send(data);
    } catch (error) {
      const blocked = blockedPrivateAddress(error);
      if (blocked) return refuse(stBlockedPrivateMessage(blocked));
      const timedOut = error?.name === 'AbortError';
      return res.set('X-Qianmu-Relay', timedOut ? 'timeout' : 'network').status(502)
        .send(timedOut ? '服务端等待超时' : `服务端也连不上：${asString(error?.cause?.code || error?.message, 160)}`);
    } finally {
      clearTimeout(timer);
      res.off?.('close', stop);
    }
  });

  router.post('/doubao/synthesize', async (req, res) => {
    const apiKey = asString(req.body?.apiKey, 512);
    if (!apiKey) return res.status(400).send('缺少豆包 API Key');
    const resourceId = asString(req.body?.resourceId, 80) || 'seed-tts-2.0';
    if (!ALLOWED_RESOURCE_IDS.has(resourceId)) return res.status(400).send('豆包资源 ID 不在允许列表');

    let request;
    try { request = sanitizeRequest(req.body?.request); }
    catch (error) { return res.status(400).send(error?.message || '请求参数无效'); }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const upstream = await (options.outboundFetchImpl || outboundFetch)(DOUBAO_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Api-Key': apiKey,
          'X-Api-Resource-Id': resourceId,
          'X-Api-Request-Id': randomUUID(),
        },
        body: JSON.stringify(request),
        signal: controller.signal,
      });
      const data = Buffer.from(await upstream.arrayBuffer());
      const logId = upstream.headers.get('x-tt-logid') || '';
      if (logId) res.set('X-Tt-Logid', logId);
      res.set('Content-Type', upstream.headers.get('content-type') || 'text/plain; charset=utf-8');
      return res.status(upstream.status).send(data);
    } catch (error) {
      const blocked = blockedPrivateAddress(error);
      const message = blocked ? stBlockedPrivateMessage(blocked) : error?.name === 'AbortError' ? '豆包请求超时' : `豆包网络请求失败：${error?.message || error}`;
      console.warn('[千幕豆包语音中转]', message);
      return res.status(502).send(message);
    } finally {
      clearTimeout(timer);
    }
  });
}

export async function exit() {
  const active = [...imageTaskServices]; imageTaskServices.clear();
  await Promise.allSettled(active.map(service => service.close()));
}
