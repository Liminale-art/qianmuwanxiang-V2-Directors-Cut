import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';

// 千幕后端服务替浏览器发出的上游请求，跟着 ST 走同一条出站路：ST 的「请求代理」与内网地址过滤
// 都是换掉 Node 的 http／https.globalAgent 做的（Node 自带 fetch 走 undici，不经过它们），
// 所以这里用 http(s).request，并在发出那一刻取 globalAgent。返回标准 Response，调用方照 fetch 用。
const NULL_BODY = new Set([101, 103, 204, 205, 304]);
const BLOCKED_PRIVATE = /Blocked request to private IP address:\s*([0-9A-Fa-f:.]+?)\.?(?=\s|$|["'\\(])/;

export function blockedPrivateAddress(error) {
  const match = BLOCKED_PRIVATE.exec(String(error?.message || ''));
  return match ? match[1] : '';
}

export function stBlockedPrivateMessage(address) {
  return `ST 不放行发往内网地址 ${address} 的请求：在 ST 的 config.yaml 里把它加进 privateAddressWhitelist.allowedRanges，重启 ST`;
}

export function outboundFetch(input, init = {}) {
  const url = input instanceof URL ? input : new URL(String(input));
  const client = url.protocol === 'https:' ? https : url.protocol === 'http:' ? http : null;
  if (!client) return Promise.reject(new TypeError(`不支持的协议：${url.protocol}`));
  const body = init.body == null ? null : Buffer.from(typeof init.body === 'string' ? init.body : init.body);
  const headers = { ...(init.headers || {}) };
  if (body && !Object.keys(headers).some(name => name.toLowerCase() === 'content-length')) headers['Content-Length'] = String(body.length);
  return new Promise((resolve, reject) => {
    const request = client.request(url, { method: init.method || 'GET', headers, agent: client.globalAgent, signal: init.signal }, incoming => {
      const responseHeaders = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        for (const item of Array.isArray(value) ? value : [value]) if (item != null) responseHeaders.append(name, String(item));
      }
      const status = incoming.statusCode || 502;
      const nullBody = NULL_BODY.has(status) || init.method === 'HEAD';
      if (nullBody) incoming.resume();
      try {
        resolve(new Response(nullBody ? null : Readable.toWeb(incoming), { status: status < 200 ? 502 : status, statusText: incoming.statusMessage || '', headers: responseHeaders }));
      } catch (error) { incoming.destroy(); reject(error); }
    });
    request.once('error', reject);
    if (body) request.end(body); else request.end();
  });
}
