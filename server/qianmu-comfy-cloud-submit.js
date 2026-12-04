// One submission, not a generation scheduler or completion/result delivery API.
import { prepareComfyCloudSubmissionInput } from './qianmu-comfy-cloud-prepare.js';
import { uploadComfyCloudReference } from './qianmu-comfy-cloud-upload.js';
import { checkComfyCloudReadiness } from './qianmu-comfy-cloud-readiness.js';
import { comfyCloudResourceKey } from './qianmu-comfy-cloud-ledger.js';
import { createComfyCloudServerTransport } from './qianmu-comfy-server-transport.js';
import { readComfyCloudJsonResponse, readComfyCloudAcceptance, normalizeComfyCloudFailureDiagnostic } from './qianmu-comfy-cloud-response.js';
import { COMFY_CLOUD_RECEIPT_SCHEMA } from './qianmu-comfy-cloud-receipt.js';
import { hasComfyCloudReadinessBasis } from '../features/comfy/qianmu-comfy-cloud-protocol.js';
import { imageServiceAccount, imageServiceAccountStillMatches } from './qianmu-image-service-access.js';

export async function submitComfyCloudTask(req, { request, apiKey, expectedAccount, attemptId } = {}, {
  ledger, authorizeTarget, authorizeSource, timeoutMs, signal, resolveHost, requestImpl, maxBytes,
} = {}) {
  const startedAt = performance.now(), account = imageServiceAccount(req), input = prepareComfyCloudSubmissionInput(request);
  timeoutMs ??= input.references.length || input.automatic ? 40000 : 15000; // Below the client 45s wait, including checks/uploads.
  comfyCloudResourceKey(input.connection, apiKey);
  let knownId = '', attempted = false, dispatched = false, cancelled = signal?.aborted === true, interruption, response, ticket, stage = 'authorization';
  const ownErrors = new WeakSet();
  const diagnostic = (cause, extra = {}) => normalizeComfyCloudFailureDiagnostic({stage,causeCode:cause?.code,
    httpStatus:response?.status,providerCode:cause?.providerCode,attempted,dispatched,hasKnownTaskId:Boolean(knownId),...extra});
  const fail = (reason, message) => {
    const error = Object.assign(new Error(message), { code: `comfy_cloud_submit_${reason}`, retryable: false,
      submissionState: knownId ? 'accepted' : attempted ? 'unknown' : 'not_submitted',
      ...(knownId && reason !== 'account' ? { upstreamId: knownId } : {}), needsReview: attempted });
    error.cloudDiagnostic=diagnostic(error);
    ownErrors.add(error); return error;
  };
  if (expectedAccount !== account.namespace || typeof attemptId !== 'string' || !/^[a-zA-Z0-9_-]{1,240}$/.test(attemptId)) throw fail('identity', '云任务账户或请求编号未确认');
  if (input.binding && input.binding.namespace !== account.namespace) throw fail('identity', '工作流方案不属于当前ST账户');
  if (typeof ledger?.reserve !== 'function' || typeof ledger?.submission !== 'function' || typeof authorizeTarget !== 'function') throw fail('authorization', '云任务缺少持久记录或连接授权');
  if (input.references.length && (typeof ledger?.assertAvailable !== 'function' || typeof authorizeSource !== 'function')) throw fail('references', '参考图缺少文件授权，未上传或生图');
  if (input.automatic && typeof ledger?.assertAvailable !== 'function') throw fail('readiness', '自动任务缺少原任务预查，未提交生图');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000) throw fail('timeout_config', '云任务提交等待时间无效');
  const controller = new AbortController(), deadline = startedAt + timeoutMs;
  const check = () => {
    if (interruption) throw interruption;
    if (performance.now() >= deadline) throw fail('timeout', '提交等待超时，请核查原任务，未重新提交');
    if (cancelled && !dispatched) throw fail('cancelled', '已取消等待，未继续提交云任务');
    if (!imageServiceAccountStillMatches(req, account)) throw fail('account', 'ST账户已变化，未交付云任务状态');
  };
  let timer, onAbort;
  const stopped = new Promise((_, reject) => {
    timer = setTimeout(() => {
      interruption = fail('timeout', '提交等待超时，请核查原任务，未重新提交');
      controller.abort(); reject(interruption);
    }, Math.max(1, Math.ceil(deadline - performance.now())));
    // After dispatch this is a UI cancellation, not permission to forget a
    // potentially paid task. The independent deadline still bounds the drain.
    onAbort = () => { cancelled = true; if (!dispatched) {
      interruption = fail('cancelled', '已取消等待，未继续提交云任务'); controller.abort(); reject(interruption);
    } };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  const work = async () => {
    try {
      check();
      const transport = await createComfyCloudServerTransport(req, { binding: input.connection, operation: 'submit' }, {
        signal: controller.signal, resolveHost, requestImpl,
        authorizeTarget: async (...args) => {
          check(); const verify = await authorizeTarget(...args); check();
          if (typeof verify !== 'function') throw fail('authorization', '云连接缺少持续授权校验');
          return async () => { check(); await verify(); check(); };
        },
      });
      const uploads = [];
      if (input.references.length || input.automatic) {
        check(); stage = 'preflight';
        await ledger.assertAvailable(req, { apiKey, expectedAccount, attemptId, connection: input.connection }); check();
      }
      if (input.automatic) {
        stage = 'readiness';
        const report=await checkComfyCloudReadiness(req,input.readiness,{apiKey,authorizeTarget,ledger,signal:controller.signal,resolveHost,requestImpl,
          timeoutMs:Math.max(1,Math.min(30000,Math.ceil(deadline-performance.now())))});check();
        if(!hasComfyCloudReadinessBasis(report,input.connection.provider)||report.actualGenerationVerified!==false||report.errors!==0||report.unverifiedWarnings!==0)
          throw fail('readiness','节点或模型暂未通过自动检查，请手动确认；未提交生图');
      }
      if (input.references.length) {
        check(); stage = 'references';
        for (const source of input.references) {
          uploads.push(await uploadComfyCloudReference(req, { connection: input.connection, source }, {
            apiKey, authorizeSource, authorizeTarget, signal: controller.signal, resolveHost, requestImpl,
            timeoutMs: Math.max(1, Math.ceil(deadline - performance.now())),
          }));
          check();
        }
      }
      const prepared = input.complete(uploads);
      check(); stage = 'reservation';
      const reservation = await ledger.reserve(req, { apiKey, expectedAccount, attemptId, intent: prepared.intent });
      ticket = ledger.submission(reservation); check();
      const cloud = prepared.intent.connection.provider === 'comfy-cloud';
      // v2 partner nodes read this dispatch credential, not the graph or receipt.
      // Only the already-authorized connection key is forwarded; never a supplied
      // extra_data object or browser session token. Keep the prepared intent keyless.
      const body = JSON.stringify(cloud ? { ...prepared.body, extra_data: { api_key_comfy_org: apiKey } } : { ...prepared.body, apiKey });
      stage = 'submission'; attempted = true; await ticket.beforeSubmit(); check();
      dispatched = true;
      response = await transport.fetchImpl(transport.plan.url, { method: 'POST', headers: {
        Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json',
        ...(cloud ? { 'Idempotency-Key': reservation.fence } : {}),
      }, body, signal: controller.signal });
      // Do not check the page/account here: bounded acceptance must first be
      // stored for the owner captured before dispatch, even after disconnection.
      stage = 'response';
      const value = await readComfyCloudJsonResponse(response, { maxBytes, signal: controller.signal,
        timeoutMs: Math.max(1, Math.ceil(deadline - performance.now())) });
      let task;
      try { task = readComfyCloudAcceptance(prepared.intent.connection, value); knownId = task.taskId; }
      catch (error) {
        if (error.submissionState === 'accepted' && error.upstreamId) {
          knownId = error.upstreamId; await ticket.recordAccepted(knownId);
        }
        throw error;
      }
      stage = 'record';
      await ticket.recordAccepted(knownId, { schema: COMFY_CLOUD_RECEIPT_SCHEMA, task,
        requestDigest: prepared.intent.requestDigest, workflow: prepared.intent.workflow, stillOutput: prepared.intent.stillOutput });
      check(); stage = 'delivery'; await transport.verify(); check();
      if (cancelled) throw fail('cancelled', '已停止等待，原云任务已保留，未重新提交');
      return Object.freeze({ ok: true, status: 'accepted', task, locator: Object.freeze({ version: 1, channelKey: reservation.channelKey, attemptId }) });
    } catch (cause) {
      let cleanupFailed = false;
      if (ticket) {
        try { if (attempted) await ticket.markUncertain(); else await ticket.releaseUnsent(); }
        catch (_) { cleanupFailed = true; }
      }
      const error = ownErrors.has(cause) ? cause : fail(stage, stage === 'references'
        ? '参考图准备未完成，未提交生图；部分素材可能已上传，请核查后再试'
        : '云任务提交状态暂无法确认，请核查原连接与任务记录');
      if (cleanupFailed) { error.recordCleanupFailed = true; error.needsReview = true; }
      if (response && !response.ok && Number.isInteger(response.status)) error.httpStatus = response.status;
      error.cloudDiagnostic=diagnostic(cause,{recordCleanupFailed:cleanupFailed});
      throw error;
    }
  };
  try { return await Promise.race([work(), stopped]); }
  finally {
    clearTimeout(timer); signal?.removeEventListener('abort', onAbort); controller.abort();
    try { Promise.resolve(response?.body?.cancel?.()).catch(() => {}); } catch (_) { /* Bounded transport owns any remaining stream. */ }
  }
}
