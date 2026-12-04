import { captureStoryboardResourceBundle, inspectStoryboardResourceBundle } from './qianmu-storyboard-bundle-resources.js';
import { createComfyWorkflowStore } from './features/comfy/qianmu-comfy-library.js';
import { createComfyPoolStore } from './features/comfy/qianmu-comfy-pool-store.js';
import { createCharacterArchiveStore } from './features/character/qianmu-character-archive-store.js';
import { captureStoryboardChatEvidence } from './qianmu-storyboard-chat-evidence.js';
import { captureStoryboardSubjectEvidence } from './qianmu-storyboard-subject-evidence.js?v=1.59.202';
import { createStoryboardPackageJournal } from './qianmu-storyboard-package-journal.js?v=1.59.414';
import {createBundleCarrierStore} from './features/storyboard-bundle/qianmu-bundle-carrier-store.js';
import {characterWorkerStorageOptions} from './features/character/qianmu-character-worker-storage.js';

let started = false, counter = 0, progress = 0;
const pending = new Map();
const guard = () => new Promise(resolve => { const id = ++counter; pending.set(id, resolve); self.postMessage({ guard: id }); });
self.addEventListener('message', async event => {
  if (Number.isSafeInteger(event.data?.guard)) { const resolve = pending.get(event.data.guard); if (resolve) { pending.delete(event.data.guard); resolve(); } return; }
  if (started) return; started = true; const stores = [];
  try {
    const input = event.data;
    let result;
    if (input?.action === 'capture') {
      const native=characterWorkerStorageOptions(input.nativeCharacters,{namespace:input.namespace,origin:self.location.origin,guard});
      const workflowStore = createComfyWorkflowStore({native}), poolStore = createComfyPoolStore({native}), characterStore = createCharacterArchiveStore({native}), journal = createStoryboardPackageJournal({native}),carrierStore=createBundleCarrierStore({native:native?{...native,onProgress:()=>self.postMessage({progress:++progress})}:false}); stores.push(workflowStore, poolStore, characterStore, journal,carrierStore);
      result = await captureStoryboardResourceBundle({ namespace: input.namespace, chatKey: input.chatKey, source: input.source, chatEvidence: input.chatEvidence, subjectEvidence: input.subjectEvidence, storyboard: input.file, workflowStore, poolStore, characterStore, journal,carrierStore, guard });
    } else if (input?.action === 'inspect') result = await inspectStoryboardResourceBundle(input.file, { guard });
    else if (input?.action === 'chat-evidence') result = { chatEvidence: await captureStoryboardChatEvidence(input.messages, input.chatKey, { guard }) };
    else if (input?.action === 'subject-evidence') result = { subjectEvidence: await captureStoryboardSubjectEvidence(input.subjects, { guard }) };
    else throw Error('不支持的资源包操作');
    await guard(); self.postMessage({ result });
  } catch (error) { self.postMessage({ error: { code: error?.code || 'storyboard_bundle_worker', message: error?.message || '资源包处理失败' } }); }
  finally { for (const store of stores) store.close(); pending.clear(); self.close(); }
});
