import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { coreadApiSource, setCoreadApiSource, resolveCoreadApi, renderCoreadApiSource, COREAD_API_KINDS, COREAD_CONN_KINDS } from '../features/reader/qianmu-reader-api-source.js';
import { omitConfigConnections } from '../features/config/qianmu-config-connections.js';
import { storyboardFunctionSource as section } from './helpers/storyboard-form-fixture.mjs';

const esc = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const state = (memory = {}) => ({ memory: { dialogProvider: 'sillytavern', dialogApiProfileId: '', ...memory }, assistant: { apiProfileId: '' }, comic: { visionApiProfileId: '' },
  profiles: [{ id: 'p', name: '<预设>', apiUrl: 'https://p.invalid', apiKey: 'pk', model: 'pm', temperature: .4 }, { id: 'half', apiUrl: 'https://h.invalid' }] });
const main = { apiUrl: 'https://m.invalid', apiKey: 'mk', model: 'main' };
const rows = { profile: kind => `[p:${kind}]`, model: (kind, m, hint) => `[m:${kind}:${hint}]`, actions: kind => `[a:${kind}]` };

test('defaults: dialogue on ST, assistant on the current Qianmu API, vision follows whoever is speaking', () => {
  const s = state();
  assert.deepEqual(COREAD_API_KINDS.map(kind => coreadApiSource(kind, s)), ['st', 'main', 'follow']);
  assert.deepEqual(resolveCoreadApi('dialog', s, { main }), { st: true });
  assert.equal(resolveCoreadApi('assistant', s, { main }), main);
  assert.deepEqual(resolveCoreadApi('assistant', s), { st: true }, 'Qianmu itself on ST means ST');
  assert.deepEqual(resolveCoreadApi('vision', s, { main }), { st: true }, 'images go where the dialogue goes');
  assert.equal(resolveCoreadApi('vision', s, { main, speaker: 'assistant' }), main, 'the assistant keeps its own model when a picture is attached');
});

test('every source round-trips through the setter for all three cards', () => {
  for (const kind of COREAD_API_KINDS) for (const value of ['st', 'main', 'p', 'custom', ...(kind === 'vision' ? ['follow'] : [])]) {
    const s = state(); setCoreadApiSource(kind, value, s); assert.equal(coreadApiSource(kind, s), value, `${kind}:${value}`);
  }
  const s = state(); setCoreadApiSource('dialog', 'p', s); s.profiles = [];
  assert.equal(coreadApiSource('dialog', s), 'st', 'a deleted preset falls back to the default the dropdown shows');
});

test('custom and preset connections are used as filled in and never silently replaced', () => {
  for (const kind of COREAD_API_KINDS) {
    const full = { [`${kind}ApiUrl`]: 'https://c.invalid', [`${kind}ApiKey`]: 'ck', [`${kind}Model`]: 'cm' };
    let s = state(full); setCoreadApiSource(kind, 'custom', s);
    assert.deepEqual(resolveCoreadApi(kind, s, { main }), { apiUrl: 'https://c.invalid', apiKey: 'ck', model: 'cm', temperature: undefined });
    for (const key of Object.keys(full)) { s = state({ ...full, [key]: ' ' }); setCoreadApiSource(kind, 'custom', s); assert.equal(resolveCoreadApi(kind, s, { main }), null, key); }
    s = state(); setCoreadApiSource(kind, 'p', s); assert.equal(resolveCoreadApi(kind, s, { main }).temperature, .4);
    setCoreadApiSource(kind, 'half', s); assert.equal(resolveCoreadApi(kind, s, { main }), null);
  }
});

test('one dropdown for all three; only custom opens the fields', () => {
  for (const kind of COREAD_API_KINDS) {
    const s = state({ [`${kind}ApiKey`]: '"<k' }); setCoreadApiSource(kind, 'st', s);
    let html = renderCoreadApiSource(kind, s, { connLine: 'LINE', rows }, esc);
    assert.match(html, /<option value="st" selected>/); assert.match(html, /LINE/); assert.match(html, /&lt;预设>/); assert.doesNotMatch(html, /type="password"/);
    assert.equal(html.includes('跟随对话 API'), kind === 'vision');
    setCoreadApiSource(kind, 'custom', s); html = renderCoreadApiSource(kind, s, { connLine: 'LINE', rows }, esc);
    assert.doesNotMatch(html, /LINE/); assert.match(html, new RegExp(`sd-reader-${kind}-apikey" type="password"[^>]*value="&quot;&lt;k"`));
    assert.ok(html.includes(`[p:${kind}]`) && html.includes(`[m:${kind}:]`) && html.includes(`[a:${kind}]`));
  }
});

test('the custom keys of every card stay out of exported configuration', () => {
  const memory = Object.fromEntries(COREAD_CONN_KINDS.flatMap(kind => [[`${kind}ApiUrl`, 'https://x.invalid'], [`${kind}ApiKey`, 'secret-key'], [`${kind}Profiles`, [{ apiKey: 'secret-key' }]]]));
  assert.doesNotMatch(JSON.stringify(omitConfigConnections({ coread: { memory } })), /secret-key|x\.invalid/);
});

test('requests: ST gets the picture content, a direct connection goes through the relay, text completion cannot take pictures', async () => {
  const calls = [], s = state(), host = { mainApi: 'openai' };
  const c = vm.createContext({ AbortController, settings: { providerMode: 'sillytavern', streamEnabled: true, apiProfiles: s.profiles }, normalizeUrl: x => x, ctx: () => host, resolveCoreadApi,
    coreadMemory: () => s.memory, coreadAssistantConfig: () => s.assistant, coreadComicConfig: () => s.comic, COREAD_VISION_UNSET: '还没填完整',
    callSillyTavernModel: async (user, system, delta, extra) => { calls.push(['st', user, !!extra.controller]); extra.onResponse({ usage: { prompt_tokens: 1 } }); return 'st'; },
    generateViaSTProxy: async (url, key, model, messages) => { calls.push(['proxy', url, model, messages[1].content]); return 'proxy'; }, callExternalApi: async () => { throw Error('unexpected'); } });
  vm.runInContext(`${['qianmuMainApiConn', 'coreadApiConn', 'callCoreadApi', 'callCoreadDialogModel', 'callCoreadAssistantModel', 'callCoreadVisionModel'].map(section).join('\n')}`, c);
  let usage = null;
  await c.callCoreadVisionModel('s', 'u', ['data:1'], { onUsage: value => { usage = value; } });
  assert.equal(calls[0][0], 'st'); assert.equal(calls[0][1][1].image_url.url, 'data:1'); assert.equal(calls[0][2], true); assert.equal(usage.prompt_tokens, 1);
  setCoreadApiSource('dialog', 'p', s);
  await c.callCoreadDialogModel('s', 'hello'); await c.callCoreadVisionModel('s', 'u', ['data:1']);
  assert.deepEqual(calls.slice(1).map(x => [x[0], x[1], x[2]]), [['proxy', 'https://p.invalid', 'pm'], ['proxy', 'https://p.invalid', 'pm']]); assert.equal(calls[1][3], 'hello');
  setCoreadApiSource('dialog', 'custom', s);
  await assert.rejects(c.callCoreadDialogModel('s', 'u'), /没填完整/); await assert.rejects(c.callCoreadVisionModel('s', 'u', ['data:1']), /没填完整/);
  setCoreadApiSource('dialog', 'st', s); host.mainApi = 'textgenerationwebui';
  assert.equal(c.coreadApiConn('vision'), null); assert.deepEqual({ ...c.coreadApiConn('dialog') }, { st: true });
});
