import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Agent } from 'node:http';

import { outboundFetch, blockedPrivateAddress } from '../server/qianmu-outbound-fetch.js';
import { init, readCappedBody } from '../server-plugin.js';

async function startServer(handler) {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

function mockResponse() {
  return {
    statusCode: 200, headers: {}, body: null,
    status(code) { this.statusCode = code; return this; },
    set(name, value) { this.headers[String(name).toLowerCase()] = value; return this; },
    send(value) { this.body = value; return this; },
    json(value) { this.body = value; return this; },
  };
}

test('outbound requests go through the http global agent in effect at call time, as ST installs its proxy and filter there', async () => {
  const seen = [];
  const { server, url } = await startServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      seen.push({ method: req.method, auth: req.headers.authorization, body });
      res.writeHead(401, { 'content-type': 'application/json', 'retry-after': '3' });
      res.end(JSON.stringify({ error: { message: 'bad key' } }));
    });
  });
  const original = http.globalAgent;
  let used = 0;
  class CountingAgent extends Agent { createConnection(...args) { used += 1; return super.createConnection(...args); } }
  http.globalAgent = new CountingAgent();
  try {
    const response = await outboundFetch(`${url}/v1/embeddings`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer k' }, body: '{"input":["a"]}' });
    assert.equal(used, 1, 'the replaced global agent made the connection');
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('retry-after'), '3');
    assert.match(String(await readCappedBody(response, 1024)), /bad key/);
    assert.deepEqual(seen, [{ method: 'POST', auth: 'Bearer k', body: '{"input":["a"]}' }]);
  } finally {
    http.globalAgent = original;
    server.close();
  }
});

test('a redirect is handed back as it is, not followed', async () => {
  const { server, url } = await startServer((_req, res) => { res.writeHead(302, { location: 'http://10.0.0.1/' }); res.end(); });
  try {
    const response = await outboundFetch(`${url}/v1/rerank`, { method: 'POST', body: '{}' });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), 'http://10.0.0.1/');
  } finally { server.close(); }
});

test('an abort signal stops the request with an AbortError', async () => {
  const { server, url } = await startServer(() => { /* never answers */ });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 50);
  try {
    await assert.rejects(outboundFetch(`${url}/v1/embeddings`, { method: 'POST', body: '{}', signal: controller.signal }), error => error?.name === 'AbortError');
  } finally { server.closeAllConnections(); server.close(); }
});

test('the relay route says plainly when ST\'s private address filter blocks the target', async () => {
  const original = http.globalAgent;
  class BlockingAgent extends Agent {
    createConnection() { throw new Error('Blocked request to private IP address: 10.1.2.3. To allow it, add the address or its range to privateAddressWhitelist.allowedRanges in config.yaml.'); }
  }
  http.globalAgent = new BlockingAgent();
  const routes = new Map();
  await init({ get(path, handler) { routes.set(`GET ${path}`, handler); }, post(path, handler) { routes.set(`POST ${path}`, handler); } });
  try {
    assert.equal(blockedPrivateAddress(new Error('Blocked request to private IP address: 10.1.2.3. To allow')), '10.1.2.3');
    const relay = mockResponse();
    await routes.get('POST /retrieval/relay')({ body: { url: 'http://10.1.2.3:9000/v1/embeddings', body: '{"input":["a"]}' } }, relay);
    assert.equal(relay.headers['x-qianmu-relay'], 'refused');
    assert.equal(relay.body, 'ST 不放行发往内网地址 10.1.2.3 的请求：在 ST 的 config.yaml 里把它加进 privateAddressWhitelist.allowedRanges，重启 ST');
  } finally {
    http.globalAgent = original;
  }
});
