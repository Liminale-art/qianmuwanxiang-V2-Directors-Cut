// 千幕 · 配音请求的共同边界：等待上限（含读完音频）、调用方取消、服务商错误原文。
// 三家适配器（MiniMax、豆包、ElevenLabs）共用；不读写设置与界面。
import { providerMessage } from '../model/qianmu-retrieval-compat.js?v=1.59.707';

export const TTS_TIMEOUT_MS = 90000;

// 发一次请求并在同一个时限里读完回复：read(response) 的返回值即结果。超时与取消都会中断正在进行的读取。
export async function ttsRequest(url, init, read, { label = '语音服务', timeoutMs = TTS_TIMEOUT_MS, signal, fetchImpl } = {}) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(new Error('timeout')); }, timeoutMs);
  const relay = () => controller.abort(signal.reason);
  if (signal?.aborted) relay(); else signal?.addEventListener('abort', relay, { once: true });
  try {
    const response = await (fetchImpl || globalThis.fetch)(url, { ...init, signal: controller.signal });
    return await read(response);
  } catch (error) {
    if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : Object.assign(new Error('已取消'), { name: 'AbortError' });
    if (timedOut) throw Object.assign(new Error(`${label}在 ${Math.round(timeoutMs / 1000)} 秒内没有返回`), { code: 'TTS_TIMEOUT' });
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', relay);
  }
}

// 失败回复里服务商给的原因（JSON 的 message／detail／base_resp.status_msg／header.message，或正文），限长。
export async function ttsFailureDetail(response) {
  const text = await response.text().catch(() => '');
  return providerMessage(text).slice(0, 180);
}
