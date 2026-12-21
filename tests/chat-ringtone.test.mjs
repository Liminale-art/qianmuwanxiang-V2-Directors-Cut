import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  RINGTONE_PRESETS, RINGTONE_TAB_ICONS, RINGTONE_LIMITS, RINGTONE_DEFAULTS,
  normalizeRingtone, safeSoundUrl, createTabAlert, createChatRingtone, TOAST_STYLES, TOAST_FONT_SIZES, TOAST_DURATIONS, TOAST_STACK_MAX, TOAST_STACKS, applyToastSkin, toastCallOptions,
} from '../features/chat/qianmu-chat-ringtone.js';

const root = new URL('../', import.meta.url);

test('normalizeRingtone repairs a missing or malformed shape in place', () => {
  const owner = {};
  const value = normalizeRingtone(owner);
  assert.equal(owner.ringtone, value);
  assert.deepEqual({ ...value }, { ...RINGTONE_DEFAULTS, customIcons: [], localSounds: [] });
  // Out-of-range and wrong-typed fields fall back to safe values.
  const dirty = { ringtone: { soundEnabled: 'yes', soundSource: 'ftp', soundPreset: 'nope', volume: 999, flashText: '一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳', customIcons: ['x', 'data:image/png;base64,QQ=='] } };
  const fixed = normalizeRingtone(dirty);
  assert.equal(fixed.soundEnabled, false);
  assert.equal(fixed.soundSource, 'builtin');
  assert.equal(fixed.soundPreset, RINGTONE_DEFAULTS.soundPreset);
  assert.equal(fixed.volume, 100);
  assert.equal([...fixed.flashText].length, RINGTONE_LIMITS.flashText);
  assert.deepEqual(fixed.customIcons, ['', 'data:image/png;base64,QQ==']);
});

test('normalizeRingtone migrates the legacy single local sound into the multi-record library', () => {
  const legacy = normalizeRingtone({ ringtone: { soundSource: 'local', localName: '旧铃声.mp3', localSize: 2048 } });
  assert.equal(legacy.localSounds.length, 1);
  assert.equal(legacy.localSounds[0].id, 'message');
  assert.equal(legacy.localSounds[0].name, '旧铃声.mp3');
  assert.equal(legacy.localId, 'message');
  assert.ok(!('localName' in legacy) && !('localSize' in legacy));
  // Bad ids and duplicates are dropped; localId falls back to the first valid entry.
  const multi = normalizeRingtone({ ringtone: { localSounds: [{ id: 'bad id!' }, { id: 'a1', name: 'A', size: 1 }, { id: 'a1', name: 'dup' }, { id: 'b2', name: 'B' }], localId: 'zzz' } });
  assert.deepEqual(multi.localSounds.map(i => i.id), ['a1', 'b2']);
  assert.equal(multi.localId, 'a1');
});

test('safeSoundUrl only accepts http(s) URLs', () => {
  assert.equal(safeSoundUrl('https://a.b/x.mp3'), 'https://a.b/x.mp3');
  assert.equal(safeSoundUrl(' http://a.b/x '), 'http://a.b/x');
  assert.equal(safeSoundUrl('javascript:alert(1)'), '');
  assert.equal(safeSoundUrl('data:audio/mp3;base64,AAA'), '');
  assert.equal(safeSoundUrl(''), '');
});

function fakeDocument() {
  const links = [];
  const doc = {
    title: 'ST',
    hidden: true,
    head: { append(node) { links.push(node); } },
    hasFocus: () => false,
    querySelectorAll: () => links.filter(l => (l.rel || '').split(/\s+/).includes('icon')),
    createElement() {
      const attrs = {}; const node = { dataset: {}, rel: '', set rel(v) { attrs.rel = v; }, };
      return {
        dataset: {}, _attrs: attrs,
        setAttribute(k, v) { attrs[k] = v; if (k === 'rel') this.rel = v; },
        getAttribute(k) { return k in attrs ? attrs[k] : null; },
        removeAttribute(k) { delete attrs[k]; },
        remove() { const i = links.indexOf(this); if (i >= 0) links.splice(i, 1); },
        rel: '',
      };
    },
    addEventListener() {}, removeEventListener() {},
  };
  return { doc, links };
}

test('createTabAlert flashes the title and restores it on stop', () => {
  const { doc } = fakeDocument();
  let fn = null;
  const alert = createTabAlert({ document: doc, setInterval: cb => { fn = cb; return 1; }, clearInterval: () => { fn = null; } });
  assert.equal(alert.start({ text: '新消息', icons: [] }), true);
  assert.equal(doc.title, '【新消息】ST');
  fn(); // next tick returns to base
  assert.equal(doc.title, 'ST');
  assert.equal(alert.active(), true);
  alert.stop();
  assert.equal(doc.title, 'ST');
  assert.equal(alert.active(), false);
});

test('createTabAlert needs either text or an icon to start', () => {
  const { doc } = fakeDocument();
  const alert = createTabAlert({ document: doc, setInterval: () => 1, clearInterval: () => {} });
  assert.equal(alert.start({ text: '', icons: [] }), false);
});

function harness(overrides = {}) {
  const { doc } = fakeDocument();
  const settings = {};
  let chat = [{ is_user: true, mes: 'hi' }, { mes: '回复内容' }];
  const calls = { ring: 0 };
  let clock = 100000;
  const ring = createChatRingtone({
    getOwner: () => settings,
    save: () => {},
    getContext: () => ({ chat }),
    resolveNamespace: () => 'ns',
    notify: () => {},
    isCurrent: () => true,
    document: doc,
    window: { addEventListener() {}, removeEventListener() {} },
    Audio: class { constructor() { this.paused = true; } addEventListener() {} async play() { calls.ring += 1; this.paused = false; } pause() { this.paused = true; } },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    indexedDB: null,
    loadView: async () => ({ mountChatRingtoneView: () => ({ render() {}, dispose() {}, state: () => null }) }),
    now: () => clock,
    setInterval: () => 1, clearInterval: () => {},
    ...overrides,
  });
  // enable sound so ring() actually plays
  normalizeRingtone(settings); settings.ringtone.soundEnabled = true;
  return { ring, settings, setChat: v => { chat = v; }, calls, tick: n => { clock += n; } };
}

test('message sound requires a real armed generation', async () => {
  const h = harness();
  // No generation started → disarmed → no sound.
  h.ring.events.messageReceived(1, 'normal');
  await new Promise(r => setTimeout(r, 0));
  assert.equal(h.calls.ring, 0);

  // Armed by a real generation.
  h.ring.events.generationStarted('normal', {}, false);
  h.ring.events.messageReceived(1, 'normal');
  await new Promise(r => setTimeout(r, 0));
  assert.equal(h.calls.ring, 1);
});

test('quiet, dry-run and impersonate generations never arm the sound', async () => {
  for (const [type, options, dry] of [['quiet', {}, false], ['normal', { quiet_prompt: 'x' }, false], ['normal', {}, true], ['impersonate', {}, false]]) {
    const h = harness();
    h.ring.events.generationStarted(type, options, dry);
    h.ring.events.messageReceived(1, 'normal');
    await new Promise(r => setTimeout(r, 0));
    assert.equal(h.calls.ring, 0, `${type} dry=${dry} must not arm`);
  }
});

test('stop, chat change, first_message and user/empty messages suppress the sound', async () => {
  // Stopped generation.
  let h = harness();
  h.ring.events.generationStarted('normal', {}, false);
  h.ring.events.generationStopped();
  h.ring.events.messageReceived(1, 'normal');
  await new Promise(r => setTimeout(r, 0));
  assert.equal(h.calls.ring, 0);

  // first_message type.
  h = harness();
  h.ring.events.generationStarted('normal', {}, false);
  h.ring.events.messageReceived(1, 'first_message');
  await new Promise(r => setTimeout(r, 0));
  assert.equal(h.calls.ring, 0);

  // User / empty messages.
  h = harness();
  h.ring.events.generationStarted('normal', {}, false);
  h.ring.events.messageReceived(0, 'normal'); // index 0 is a user message
  await new Promise(r => setTimeout(r, 0));
  assert.equal(h.calls.ring, 0);
});

test('a burst of replies rings once within the debounce window', async () => {
  const h = harness();
  h.ring.events.generationStarted('normal', {}, false);
  h.ring.events.messageReceived(1, 'normal');
  await new Promise(r => setTimeout(r, 0));
  // second reply within 1500ms, re-armed
  h.ring.events.generationStarted('normal', {}, false);
  h.ring.events.messageReceived(1, 'normal');
  await new Promise(r => setTimeout(r, 0));
  assert.equal(h.calls.ring, 1);
  // after the window it rings again
  h.tick(2000);
  h.ring.events.generationStarted('normal', {}, false);
  h.ring.events.messageReceived(1, 'normal');
  await new Promise(r => setTimeout(r, 0));
  assert.equal(h.calls.ring, 2);
});

test('every preset maps to a file that exists in assets/ringtones', async () => {
  const dir = new URL('assets/ringtones/', root);
  const onDisk = new Set(await readdir(dir));
  for (const preset of RINGTONE_PRESETS) {
    const name = preset.url.split('/').pop();
    assert.ok(onDisk.has(name), `missing asset for preset ${preset.id}: ${name}`);
  }
  // Preset ids are unique.
  assert.equal(new Set(RINGTONE_PRESETS.map(p => p.id)).size, RINGTONE_PRESETS.length);
  // Both default tab icons exist.
  for (const icon of RINGTONE_TAB_ICONS) assert.ok(await readFile(fileURLToPath(icon)));
});

test('index.js wires the ringtone tab, whitelist and events', async () => {
  const entry = await readFile(new URL('index.js', root), 'utf8');
  assert.match(entry, /from '\.\/features\/chat\/qianmu-chat-ringtone\.js\?v=\d+\.\d+\.\d+'/);
  assert.ok(entry.includes('createChatRingtone({'));
  // Toolkit navigation includes the ring tab (5 tabs since the regex tab).
  assert.ok(entry.includes('data-floor-tab="ring"'));
  assert.ok(entry.includes('data-floor-view="ring"'));
  assert.ok(entry.includes("['layout', 'recovery', 'ring', 'regex'].includes("));
  // Event bindings.
  for (const name of ['generationStarted', 'generationStopped', 'messageReceived', 'chatChanged']) {
    assert.ok(entry.includes(`chatRingtone.events[name]`) || entry.includes(name), `missing event binding ${name}`);
  }
  assert.ok(entry.includes('chatRingtone.dispose();'));
  assert.ok(entry.includes('chatRingtone.unmount();'));
});

test('tab labels read 跳层/排版/备份/通知', async () => {
  const entry = await readFile(new URL('index.js', root), 'utf8');
  const order = ['跳层', '排版', '备份', '通知'].map(label => entry.indexOf(label));
  assert.ok(order.every(i => i >= 0), '四个页签文案齐全');
});

test('the deprecated presets are gone and the two new ringtones are present', () => {
  const ids = new Set(RINGTONE_PRESETS.map(p => p.id));
  assert.ok(!ids.has('get-deluxe-item') && !ids.has('interact-sound'), '已移除旧铃声');
  assert.ok(ids.has('crisp-droplet-echo') && ids.has('crisp-wind-chime'), '已加入两个新铃声');
  const n14 = RINGTONE_PRESETS.find(p => p.id === 'short-notification-14');
  assert.ok(n14, 'notification 14 仍在（id 不变）');
  assert.equal(n14.label, '获取新物品', '改名为获取新物品');
  assert.equal(n14.group, '塞尔达', '移至塞尔达组');
  assert.ok(n14.url.endsWith('.flac'), '扩展名 flac 不变');
});

test('toast skin: styles/font size/duration are normalized; position is retired', () => {
  assert.deepEqual(TOAST_STYLES.map(([id, label]) => [id, label]), [['default', '极简'], ['glow', '警戒线'], ['iris', '玻璃']]);
  assert.deepEqual(TOAST_DURATIONS.map(([, label]) => label), ['1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s', '10s']);
  assert.equal(normalizeRingtone({ ringtone: { toastStyle: 'arc' } }).toastStyle, 'glow', '旧样式1迁移为警戒线（glow）');
  assert.equal(normalizeRingtone({ ringtone: { toastStyle: 'splat' } }).toastStyle, 'glow', '涂鸦弃用后迁移为警戒线（glow）');
  assert.deepEqual(TOAST_FONT_SIZES, [['xs', '小'], ['sm', '默认'], ['md', '中'], ['lg', '大']]);
  assert.ok(TOAST_DURATIONS.every(([seconds]) => Number.isFinite(seconds) && seconds > 0));
  const s = normalizeRingtone({ ringtone: { toastSkin: 'yes', toastPosition: 'top-right', toastStyle: 'mosaic', toastFontSize: 'xl', toastDuration: 99 } });
  assert.equal(s.toastSkin, false);
  assert.equal(s.toastStyle, 'default', '已弃用的马赛克回落为默认');
  assert.equal(s.toastFontSize, RINGTONE_DEFAULTS.toastFontSize);
  assert.equal(s.toastDuration, RINGTONE_DEFAULTS.toastDuration);
  assert.ok(!('toastPosition' in s), '位置设置已移除，固定 ST 原生顶部居中');
});

test('toast skin: html attributes carry style, size, theme and day/night; off removes them all', () => {
  const attrs = {};
  const doc = { documentElement: { setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: k => { delete attrs[k]; } } };
  applyToastSkin(doc, { toastSkin: true, toastStyle: 'iris', toastFontSize: 'lg' }, { theme: 'glass', mode: 'dark' });
  assert.deepEqual(attrs, { 'data-qm-toast': 'iris', 'data-qm-toast-size': 'lg', 'data-qm-toast-theme': 'glass', 'data-qm-toast-mode': 'dark' });
  applyToastSkin(doc, { toastSkin: true, toastStyle: 'default', toastFontSize: 'md' }, { theme: 'bogus', mode: 'weird' });
  assert.equal(attrs['data-qm-toast-theme'], 'light', '未知主题回落为日间经典');
  assert.equal(attrs['data-qm-toast-mode'], 'light');
  applyToastSkin(doc, { toastSkin: false });
  assert.deepEqual(attrs, {});
  applyToastSkin(doc, null);
  assert.deepEqual(attrs, {});
});

test('toast duration is a per-call option and only while the skin is on', () => {
  assert.equal(toastCallOptions(null), null);
  assert.equal(toastCallOptions({ toastSkin: false, toastDuration: 6 }), null);
  assert.deepEqual(toastCallOptions({ toastSkin: true, toastDuration: 6 }), { timeOut: 6000, extendedTimeOut: 6000 });
  assert.equal(toastCallOptions({ toastSkin: true, toastDuration: 123 }).timeOut, RINGTONE_DEFAULTS.toastDuration * 1000);
});

test('toast skin runtime: activate applies, update and refreshLook re-apply, dispose removes', () => {
  const attrs = {};
  const { doc } = fakeDocument();
  doc.documentElement = { setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: k => { delete attrs[k]; } };
  const settings = { ringtone: { toastSkin: true, toastStyle: 'glow' } };
  let look = { theme: 'summer', mode: 'light' };
  const ring = createChatRingtone({ getOwner: () => settings, save: () => {}, getContext: () => ({ chat: [] }), resolveNamespace: () => 'ns',
    document: doc, window: { addEventListener() {}, removeEventListener() {} }, Audio: class {}, indexedDB: null, getLook: () => look,
    loadView: async () => ({ mountChatRingtoneView: () => ({ render() {}, dispose() {} }) }), setInterval: () => 1, clearInterval: () => {} });
  assert.ok(!('data-qm-toast' in attrs), '未激活前不改页面');
  ring.activate();
  assert.equal(attrs['data-qm-toast'], 'glow');
  assert.equal(attrs['data-qm-toast-theme'], 'summer');
  ring.actions.update({ toastStyle: 'iris', toastFontSize: 'sm' });
  assert.equal(attrs['data-qm-toast'], 'iris');
  assert.equal(attrs['data-qm-toast-size'], 'sm');
  look = { theme: 'dark', mode: 'dark' };
  ring.refreshLook();
  assert.equal(attrs['data-qm-toast-mode'], 'dark', '切换主题/日夜后默认样式跟随');
  ring.actions.update({ toastSkin: false });
  assert.ok(!('data-qm-toast' in attrs));
  ring.actions.update({ toastSkin: true });
  ring.dispose();
  assert.deepEqual(attrs, {}, '卸载后还原 ST 原样');
});

test('toast preview copy', async () => {
  const shown = [];
  const h = harness({ notify: (message, type) => shown.push([message, type]) });
  h.ring.actions.previewToast();
  assert.deepEqual(shown, [['(｡･∀･)ﾉﾞoi，这是一条提示框预览', 'info']]);
});

test('index.js passes the duration per call and re-syncs the toast look on theme changes', async () => {
  const entry = await readFile(new URL('index.js', root), 'utf8');
  assert.ok(entry.includes('toastCallOptions(settings?.ringtone)'), 'toast() 按单次调用传入停留时间');
  assert.ok(entry.includes('getLook:()=>(ensureToastLiquid(document),qianmuToastLook())'), '提示框读取千幕主题与日夜间（并备好玻璃样式的折射滤镜）');
  assert.ok((entry.match(/chatRingtone\.refreshLook\(\)/g) || []).length >= 3, '经典主题/旧路径/新外观切换后都重同步');
});

test('ringtone list sub-page takes over the toolkit panel at the 通知 page height', async () => {
  const view = await readFile(new URL('features/chat/qianmu-chat-ringtone-view.js', root), 'utf8');
  assert.ok(view.includes("closest?.('.sd-floor-panel')") && view.includes('qm-ring-subpage-open') && view.includes('--qm-ring-lock-h'));
  const css = await readFile(new URL('style.css', root), 'utf8');
  assert.ok(css.includes('.sd-floor-panel.qm-ring-subpage-open > :is(header, .sd-floor-tabs) { display: none; }'), '列表页隐藏标题与页签');
  assert.ok(/qm-ring-subpage-open \.qm-ring-list \{[^}]*overflow-y: auto/.test(css), '超出在列表内滚动');
  assert.ok(!css.includes('qm-toast-style="mosaic"') && !css.includes(':not(.popup *)'), '马赛克与自定定位层已移除');
});

test('toast skin never hooks toastr: no observers, polling, or toastr rewrites', async () => {
  const source = await readFile(new URL('features/chat/qianmu-chat-ringtone.js', root), 'utf8');
  const skin = source.slice(source.indexOf('export const TOAST_STYLES'), source.indexOf('/** Repairs the stored settings'));
  for (const banned of ['MutationObserver', 'setInterval', 'setTimeout', 'requestAnimationFrame', 'toastr', 'querySelector']) {
    assert.ok(!skin.includes(banned), `提示框美化不得使用 ${banned}`);
  }
  assert.ok(!/toastr\s*\.\s*(options|subscribe|\w+\s*=)/.test(source), '不得改写 toastr 配置或方法');
  const css = await readFile(new URL('style.css', root), 'utf8');
  const rules = css.split('\n').filter(line => line.includes('#toast-container') && !line.startsWith('html body'))
    .map(line => line.replace(/^@media[^{]*\{\s*/, ''));
  assert.ok(rules.length > 0 && rules.every(line => line.startsWith('html[data-qm-toast')), '所有换皮规则都挂在 html[data-qm-toast] 下');
  assert.ok(css.includes('var(--qm-interface-font, var(--mainFontFamily'), '字体跟随字体库界面设置');
  assert.ok(!/data-qm-toast="(?:left|right|top-left|top-right|bottom-left|bottom-right)"/.test(css), '不提供偏左右位置');
});

test('list rows audition on select: selectPreset/selectLocal persist the pick and play it; stopSound halts', async () => {
  const played = [];
  let paused = 0;
  const h = harness({ Audio: class { constructor() { this.paused = true; } addEventListener() {} async play() { played.push(this.src); this.paused = false; } pause() { paused += 1; this.paused = true; } } });
  const target = RINGTONE_PRESETS[RINGTONE_PRESETS.length - 1];
  await h.ring.actions.selectPreset(target.id);
  assert.equal(h.settings.ringtone.soundPreset, target.id, '点选即保存');
  assert.equal(played.length, 1, '点选即试听');
  await h.ring.actions.selectPreset('no-such-preset');
  assert.equal(h.settings.ringtone.soundPreset, target.id, '未知项不改选择');
  assert.equal(played.length, 1);
  await h.ring.actions.selectLocal('missing');
  assert.equal(played.length, 1, '不存在的本地铃声不播放');
  h.ring.actions.stopSound();
  assert.ok(paused >= 1, '返回时停止试听');
  assert.ok(!('preview' in h.ring.actions), '不再提供单独的试听按钮动作');
});

test('selecting a preset caches it locally so a later network drop keeps the ringtone', async () => {
  const fetched = [];
  const fetch = async url => { fetched.push(url); return { ok: true, blob: async () => ({ size: 12, type: 'audio/flac' }) }; };
  const made = [];
  const URL = { createObjectURL: () => { const u = `blob:preset-${made.length}`; made.push(u); return u; }, revokeObjectURL: () => {} };
  const h = harness({ fetch, URL });
  const target = RINGTONE_PRESETS[RINGTONE_PRESETS.length - 1];
  await h.ring.actions.selectPreset(target.id);
  await new Promise(r => setTimeout(r, 0)); // let the background cache settle
  assert.ok(fetched.includes(target.url), '选中后后台抓取该预设并缓存');
  assert.ok(made.length >= 1, '缓存命中时用本地 blob URL');
});

test('a failed cache fetch never interrupts selecting a preset', async () => {
  const fetch = async () => { throw new Error('offline'); };
  const h = harness({ fetch });
  const target = RINGTONE_PRESETS[RINGTONE_PRESETS.length - 1];
  await h.ring.actions.selectPreset(target.id); // must not throw
  await new Promise(r => setTimeout(r, 0));
  assert.equal(h.settings.ringtone.soundPreset, target.id, '抓取失败仍记住选择，静默回落网络地址');
});


test('ringtone view has no separate preview button or bottom-sheet list', async () => {
  const view = await readFile(new URL('features/chat/qianmu-chat-ringtone-view.js', root), 'utf8');
  for (const gone of ['qm-ring-preview', 'qm-ring-sheet']) assert.ok(!view.includes(gone), `已移除 ${gone}`);
  assert.ok(!/actions\.preview\(/.test(view), '已移除铃声试听动作（提示框预览 previewToast 保留）');
  assert.ok(view.includes("openList('builtin')") && view.includes("openList('local')"), '内置/本地都进入面板内列表子页');
  assert.ok(view.includes('actions.stopSound()'), '返回主页时停止试听');
});

test('paper (editorial) theme squares the toolkit notice/backup controls but keeps round dots and switches', async () => {
  const skins = await readFile(new URL('features/appearance/qianmu-theme-skins.css', root), 'utf8');
  const start = skins.indexOf('[data-qm-theme="editorial"] :is(');
  const list = skins.slice(start, skins.indexOf(') { border-radius: 0 !important; }', start));
  for (const cls of ['.qm-ring-sources', '.qm-ring-list', '.qm-ring-card', '.qm-recovery-native-policy', '.qm-recovery-role-picker', '.qm-recovery-status', '.qm-recovery-receipt']) {
    assert.ok(list.includes(cls), `纸间直角覆盖 ${cls}`);
  }
  for (const round of ['.qm-ring-cap-track', '.qm-ring-cap-knob', '.qm-ring-radio', '.qm-ring-icon', '.qm-recovery-loading-dot']) {
    assert.ok(!list.includes(round), `${round} 保持圆形`);
  }
});

test('ringtone defaults: new reminder copy fits the limit; background note removed; preview sits in the style row', async () => {
  assert.equal(RINGTONE_DEFAULTS.flashText, '( •̀ .̫ •́ )✧叮咚，您有新订单啦~');
  assert.ok([...RINGTONE_DEFAULTS.flashText].length <= RINGTONE_LIMITS.flashText);
  assert.equal(normalizeRingtone({}).flashText, RINGTONE_DEFAULTS.flashText, '默认文案不被截断');
  const view = await readFile(new URL('features/chat/qianmu-chat-ringtone-view.js', root), 'utf8');
  assert.ok(!view.includes('只有当浏览器标签切到后台时才会响铃'), '后台响铃说明已去除');
  const toast = view.slice(view.indexOf('function toastCard'), view.indexOf('function render'));
  assert.ok(toast.indexOf('qm-ring-toast-test') < toast.indexOf('card.append(styles)'), '预览图标与样式同排');
  const css = await readFile(new URL('style.css', root), 'utf8');
  assert.ok(/qm-ring-list {[^}]*scrollbar-width: none/.test(css) && css.includes('.qm-ring-list::-webkit-scrollbar { width: 0; height: 0; }'), '列表隐藏滚动条但保留滚动');
});

test('list rows mark the pick before the audition finishes loading', async () => {
  const { mountChatRingtoneView } = await import('../features/chat/qianmu-chat-ringtone-view.js');
  const nodes = [];
  const make = tag => {
    const node = { tagName: tag, children: [], dataset: {}, attrs: {}, listeners: {}, className: '', textContent: '', style: { setProperty() {}, removeProperty() {} },
      classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, contains(c) { return this.set.has(c); }, toggle(c, on) { if (on) this.set.add(c); else this.set.delete(c); } },
      append(...kids) { this.children.push(...kids); }, appendChild(kid) { this.children.push(kid); }, replaceChildren(...kids) { this.children = kids; },
      setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; }, addEventListener(type, fn) { this.listeners[type] = fn; },
      querySelector() { return null; }, contains() { return false; }, closest() { return null; } };
    Object.defineProperty(node, 'className', { get() { return [...node.classList.set].join(' '); }, set(v) { node.classList.set = new Set(String(v).split(' ').filter(Boolean)); } });
    nodes.push(node); return node;
  };
  const host = make('div'); host.ownerDocument = { createElement: make, activeElement: null };
  let release;
  const actions = { presets: RINGTONE_PRESETS.slice(0, 3), limits: RINGTONE_LIMITS, stopSound() {}, iconFrames: () => [], fixedIcon: () => 'logo.png', hasCustomIcons: () => false, pickFixedIcon: async () => {}, toastStyles: TOAST_STYLES, toastFontSizes: TOAST_FONT_SIZES, toastDurations: TOAST_DURATIONS,
    selectPreset: () => new Promise(resolve => { release = resolve; }) };
  const view = mountChatRingtoneView({ root: host, actions });
  const s = normalizeRingtone({});
  view.render(s);
  nodes.find(n => n.classList.contains('qm-ring-picker')).listeners.click();
  await new Promise(r => setTimeout(r, 0));
  const rows = nodes.filter(n => n.classList.contains('qm-ring-list-item'));
  const target = rows.find(n => n.dataset.id !== s.soundPreset);
  target.listeners.click();
  assert.ok(target.classList.contains('is-active'), '点下即显示选中，不等音频');
  assert.equal(target.attrs['aria-checked'], 'true');
  release();
});

test('toast stack count: normalized, mirrored to an html attribute, enforced by CSS only', async () => {
  assert.equal(TOAST_STACK_MAX, 8);
  assert.equal(RINGTONE_DEFAULTS.toastStack, 3, '默认 3 条，避免刷屏');
  assert.equal(normalizeRingtone({ ringtone: { toastStack: 8 } }).toastStack, 8);
  for (const bad of [0, -1, 2.5, 'x', TOAST_STACK_MAX + 1]) assert.equal(normalizeRingtone({ ringtone: { toastStack: bad } }).toastStack, 3);
  const attrs = {};
  const doc = { documentElement: { setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: k => { delete attrs[k]; } } };
  applyToastSkin(doc, { toastSkin: true, toastStyle: 'glow', toastFontSize: 'md', toastStack: 2 }, { theme: 'light', mode: 'light' });
  assert.equal(attrs['data-qm-toast-stack'], '2');
  applyToastSkin(doc, { toastSkin: true, toastStyle: 'glow', toastFontSize: 'md', toastStack: 0 }, null);
  assert.ok(!('data-qm-toast-stack' in attrs), '0 为不限');
  applyToastSkin(doc, { toastSkin: true, toastStyle: 'glow', toastFontSize: 'md', toastStack: 4 }, null);
  applyToastSkin(doc, { toastSkin: false });
  assert.deepEqual(attrs, {});
  const css = await readFile(new URL('style.css', root), 'utf8');
  for (let n = 1; n <= TOAST_STACK_MAX; n += 1) {
    assert.ok(css.includes(`html[data-qm-toast-stack="${n}"] body #toast-container > div:nth-child(n+${n + 1}) { display: none !important; }`), `堆叠 ${n} 规则`);
  }
  assert.ok(!css.includes('data-qm-toast-stack="9"'), '最多 8 条');
});

test('停留时间 / 堆叠数量 use a horizontal wheel: centre is the pick, sides fade', async () => {
  const view = await readFile(new URL('features/chat/qianmu-chat-ringtone-view.js', root), 'utf8');
  assert.ok(view.includes("wheel('停留时间', actions.toastDurations") && view.includes("wheel('堆叠数量', actions.toastStacks"), '两项都改为滚轮');
  assert.ok(!view.includes('qm-ring-stack-input') && !view.includes("stack.type = 'number'"), '旧数字输入已移除');
  assert.ok(view.includes("addEventListener('scrollend', settle)") && view.includes('if (!touching) { commit(nearest()); relayout(); }'), '停稳后才提交，手指按着不提交');
  assert.ok(view.includes("strip.setAttribute('role', 'radiogroup')"), '滚轮条保留 radiogroup 语义');
  const css = await readFile(new URL('style.css', root), 'utf8');
  assert.ok(/\.qm-ring-wheel-strip \{[^}]*scroll-snap-type: x mandatory[^}]*mask-image: linear-gradient\(90deg, transparent/.test(css), '吸附居中、两侧渐隐');
  assert.ok(css.includes('.qm-ring-wheel-item { flex: 0 0 46px') && css.includes('scroll-snap-align: center'), '每项居中吸附');
  assert.ok(/\.qm-ring-wheel-strip\.is-dragging \{[^}]*scroll-snap-type: none/.test(css), '拖动时关掉吸附，松手不回弹');
  assert.ok(!css.includes('qm-ring-stack-input'), '旧输入框样式已移除');
});

test('wheel picker commits the value under the centre pointer once scrolling settles', async () => {
  const { mountChatRingtoneView } = await import('../features/chat/qianmu-chat-ringtone-view.js');
  const nodes = [];
  const make = tag => {
    const node = { tagName: tag, children: [], dataset: {}, attrs: {}, listeners: {}, textContent: '', isConnected: true, style: { setProperty() {}, removeProperty() {} },
      classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, contains(c) { return this.set.has(c); }, toggle(c, on) { if (on) this.set.add(c); else this.set.delete(c); } },
      append(...kids) { this.children.push(...kids); }, appendChild(kid) { this.children.push(kid); }, replaceChildren(...kids) { this.children = kids; },
      setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; }, addEventListener(type, fn) { this.listeners[type] = fn; },
      querySelector() { return null; }, contains() { return false; }, closest() { return null; }, scrollTo({ left }) { this.scrollLeft = left; } };
    Object.defineProperty(node, 'className', { get() { return [...node.classList.set].join(' '); }, set(v) { node.classList.set = new Set(String(v).split(' ').filter(Boolean)); } });
    nodes.push(node); return node;
  };
  const host = make('div'); host.ownerDocument = { createElement: make, activeElement: null };
  const updates = [];
  const actions = { presets: RINGTONE_PRESETS.slice(0, 2), limits: RINGTONE_LIMITS, stopSound() {}, iconFrames: () => [], fixedIcon: () => 'logo.png', hasCustomIcons: () => false, pickFixedIcon: async () => {}, toastStyles: TOAST_STYLES, toastFontSizes: TOAST_FONT_SIZES,
    toastDurations: TOAST_DURATIONS, toastStacks: TOAST_STACKS, update: patch => { updates.push(patch); } };
  const view = mountChatRingtoneView({ root: host, actions });
  const s = normalizeRingtone({});
  // Lay the strips out: 46px items, 230px visible track.
  const layout = () => nodes.filter(n => n.classList.contains('qm-ring-wheel-strip')).forEach(strip => {
    strip.clientWidth = 230; strip.scrollLeft = 0;
    strip.children.forEach((item, i) => { item.offsetWidth = 46; item.offsetLeft = 92 + i * 46; });
  });
  const origin = view.render; origin(s); layout();
  const stack = nodes.find(n => n.classList.contains('qm-ring-wheel-toastStack'));
  assert.ok(stack, '堆叠滚轮已渲染');
  const pickAt = i => { stack.scrollLeft = 92 + i * 46 - (230 - 46) / 2; };
  stack.listeners.touchstart(); pickAt(5); stack.listeners.pointercancel({ pointerType: 'touch' }); stack.listeners.scroll(); stack.listeners.scrollend();
  assert.deepEqual(updates, [], '手指还按着时不提交');
  stack.listeners.touchend(); stack.listeners.scrollend();
  assert.deepEqual(updates, [{ toastStack: 6 }], '停在中间指针处的即为选择');
  const centred = stack.children.find(c => c.attrs['aria-checked'] === 'true');
  assert.ok(centred && centred.classList.contains('is-center') && centred.dataset.value === '6', '居中项高亮且语义选中');
  stack.listeners.keydown({ key: 'ArrowLeft', preventDefault() {} });
  assert.deepEqual(updates.at(-1), { toastStack: 5 }, '方向键逐项选择');
  const duration = nodes.find(n => n.classList.contains('qm-ring-wheel-toastDuration'));
  duration.children[9].listeners.click();
  assert.deepEqual(updates.at(-1), { toastDuration: 10 }, '点选某个值也可选择');
  // Head-tail cyclic loop: ArrowLeft from index 0 wraps to the last value, ArrowRight from last wraps back to the first.
  const dur0 = nodes.find(n => n.classList.contains('qm-ring-wheel-toastDuration'));
  dur0.children[0].listeners.click();
  assert.deepEqual(updates.at(-1), { toastDuration: 1 }, '先回到第一项');
  dur0.listeners.keydown({ key: 'ArrowLeft', preventDefault() {} });
  assert.deepEqual(updates.at(-1), { toastDuration: TOAST_DURATIONS.at(-1)[0] }, '最左再按左键循环到末项');
  dur0.listeners.keydown({ key: 'ArrowRight', preventDefault() {} });
  assert.deepEqual(updates.at(-1), { toastDuration: TOAST_DURATIONS[0][0] }, '最右再按右键循环回首项');
  // PC press-drag: a mouse drag scrubs the strip and suppresses the accidental click-pick that follows.
  const before = updates.length;
  dur0.scrollLeft = 200;
  dur0.listeners.pointerdown({ pointerType: 'mouse', button: 0, clientX: 100 });
  assert.ok(dur0.classList.contains('is-dragging'), '拖动时挂 is-dragging 关掉 scroll-snap，避免被吸回');
  dur0.listeners.pointermove({ pointerType: 'mouse', clientX: 140 });
  assert.equal(dur0.scrollLeft, 160, '按住拖动改变滚动位置（200 - 40）');
  dur0.listeners.pointerup({ pointerType: 'mouse' });
  assert.ok(!dur0.classList.contains('is-dragging'), '松手移除 is-dragging 恢复吸附');
  dur0.children[3].listeners.click(); // the click that fires right after a drag must be swallowed
  assert.equal(updates.length, before, '真实拖动后紧随的点击不误选');
  view.dispose();
});

test('wheel picker renders head/tail copies and snaps a copy-centre back to the real band seamlessly', async () => {
  const view = await readFile(new URL('features/chat/qianmu-chat-ringtone-view.js', root), 'utf8');
  assert.ok(view.includes('const loop = n > 2;'), '项数>2 才做循环复制');
  assert.ok(/if \(loop\) options\.forEach\(opt => makeItem\(opt, false\)\);[\s\S]*const items = options\.map\(opt => makeItem\(opt, true\)\);[\s\S]*if \(loop\) options\.forEach\(opt => makeItem\(opt, false\)\);/.test(view), '前后各一份副本夹住本体');
  assert.ok(view.includes("node.classList.add('is-copy')") && view.includes("node.setAttribute('aria-hidden', 'true')"), '副本标记 is-copy 且 aria-hidden');
  assert.ok(view.includes('if (child >= n && child < 2 * n) return;') && view.includes('strip.scrollLeft = real.offsetLeft'), '落在副本区则无动画跳回本体同值');
  // strip.children is a live HTMLCollection (no .forEach); iterating it as an array would throw
  // "kids.forEach is not a function" in the browser and break the whole panel render.
  assert.ok(!/loop \? strip\.children : items;[\s\S]{0,120}?kids\.forEach/.test(view), '不得对 HTMLCollection 直接 forEach');
  assert.equal((view.match(/Array\.from\(strip\.children\)/g) || []).length, 3, 'nearestChild / closest / click 绑定都用 Array.from 包住 children');

  const { mountChatRingtoneView } = await import('../features/chat/qianmu-chat-ringtone-view.js');
  const nodes = [];
  const make = tag => {
    const node = { tagName: tag, children: [], dataset: {}, attrs: {}, listeners: {}, textContent: '', isConnected: true, style: { setProperty() {}, removeProperty() {} },
      classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, contains(c) { return this.set.has(c); }, toggle(c, on) { if (on) this.set.add(c); else this.set.delete(c); } },
      append(...kids) { this.children.push(...kids); }, appendChild(kid) { this.children.push(kid); }, replaceChildren(...kids) { this.children = kids; },
      setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; }, addEventListener(type, fn) { this.listeners[type] = fn; },
      querySelector() { return null; }, contains() { return false; }, closest() { return null; }, scrollTo({ left }) { this.scrollLeft = left; } };
    Object.defineProperty(node, 'className', { get() { return [...node.classList.set].join(' '); }, set(v) { node.classList.set = new Set(String(v).split(' ').filter(Boolean)); } });
    nodes.push(node); return node;
  };
  const host = make('div'); host.ownerDocument = { createElement: make, activeElement: null };
  const updates = [], opts = [];
  const actions = { presets: RINGTONE_PRESETS.slice(0, 2), limits: RINGTONE_LIMITS, stopSound() {}, iconFrames: () => [], fixedIcon: () => 'logo.png', hasCustomIcons: () => false, pickFixedIcon: async () => {}, toastStyles: TOAST_STYLES, toastFontSizes: TOAST_FONT_SIZES,
    toastDurations: TOAST_DURATIONS, toastStacks: TOAST_STACKS, update: (patch, o) => { updates.push(patch); opts.push(o); } };
  const v = mountChatRingtoneView({ root: host, actions });
  v.render(normalizeRingtone({}));
  const dur = nodes.find(n => n.classList.contains('qm-ring-wheel-toastDuration'));
  const n = TOAST_DURATIONS.length;
  assert.equal(dur.children.length, 3 * n, '渲染三份（前副本+本体+后副本）');
  const copies = dur.children.filter(c => c.classList.contains('is-copy'));
  assert.equal(copies.length, 2 * n, '两侧均为 aria-hidden 副本');
  assert.ok(copies.every(c => c.attrs['aria-hidden'] === 'true'), '副本一律 aria-hidden');
  // Lay out: 46px items at 46px pitch, 230px track. Land the centre on a tail copy (child index 2n+1),
  // settle must jump scrollLeft so the real item n+1 sits under the pointer.
  dur.clientWidth = 230;
  dur.children.forEach((item, i) => { item.offsetWidth = 46; item.offsetLeft = i * 46; });
  const copyChild = 2 * n + 1; // second item of the trailing copy band
  dur.scrollLeft = copyChild * 46 - (230 - 46) / 2;
  dur.listeners.scrollend();
  const realChild = n + 1;
  assert.equal(dur.scrollLeft, realChild * 46 - (230 - 46) / 2, '停在副本上则瞬移回本体同值项，无动画');
  assert.deepEqual(updates.at(-1), { toastDuration: TOAST_DURATIONS[1][0] }, '提交的是真实下标对应值');
  assert.deepEqual(opts.at(-1), { quiet: true }, 'C-15：滚轮提交静默保存，不整页重建');
  // C-15 regression (PC 回弹): a mouse drag released over a head copy glides to that copy — never a whole
  // set (n × 46px) back to the real band — and only the settle swaps to the real band without motion.
  const headChild = 3, headPos = headChild * 46 - (230 - 46) / 2;
  dur.scrollLeft = headPos + 20;
  dur.listeners.pointerdown({ pointerType: 'mouse', button: 0, clientX: 100 });
  dur.listeners.pointermove({ pointerType: 'mouse', clientX: 120 });
  dur.listeners.pointerup({ pointerType: 'mouse' });
  assert.equal(dur.scrollLeft, headPos, '松手就近滑到副本上的同值项，不跨整段滑回');
  dur.listeners.scrollend();
  assert.equal(dur.scrollLeft, (n + headChild) * 46 - (230 - 46) / 2, '落定后瞬移回本体同值项');
  assert.deepEqual(updates.at(-1), { toastDuration: TOAST_DURATIONS[headChild][0] }, '提交该值');
  v.dispose();
});

test('wheel picker with too few values keeps a plain strip (no copies)', async () => {
  const { mountChatRingtoneView } = await import('../features/chat/qianmu-chat-ringtone-view.js');
  const nodes = [];
  const make = tag => {
    const node = { tagName: tag, children: [], dataset: {}, attrs: {}, listeners: {}, textContent: '', isConnected: true, style: { setProperty() {}, removeProperty() {} },
      classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, contains(c) { return this.set.has(c); }, toggle(c, on) { if (on) this.set.add(c); else this.set.delete(c); } },
      append(...kids) { this.children.push(...kids); }, appendChild(kid) { this.children.push(kid); }, replaceChildren(...kids) { this.children = kids; },
      setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; }, addEventListener(type, fn) { this.listeners[type] = fn; },
      querySelector() { return null; }, contains() { return false; }, closest() { return null; }, scrollTo({ left }) { this.scrollLeft = left; } };
    Object.defineProperty(node, 'className', { get() { return [...node.classList.set].join(' '); }, set(v) { node.classList.set = new Set(String(v).split(' ').filter(Boolean)); } });
    nodes.push(node); return node;
  };
  const host = make('div'); host.ownerDocument = { createElement: make, activeElement: null };
  const actions = { presets: RINGTONE_PRESETS.slice(0, 2), limits: RINGTONE_LIMITS, stopSound() {}, iconFrames: () => [], fixedIcon: () => 'logo.png', hasCustomIcons: () => false, pickFixedIcon: async () => {}, toastStyles: TOAST_STYLES, toastFontSizes: TOAST_FONT_SIZES,
    toastDurations: [[1, '1s'], [2, '2s']], toastStacks: TOAST_STACKS, update() {} };
  const v = mountChatRingtoneView({ root: host, actions });
  v.render(normalizeRingtone({}));
  const dur = nodes.find(n => n.classList.contains('qm-ring-wheel-toastDuration'));
  assert.equal(dur.children.length, 2, '两项时不复制，保持原样');
  assert.ok(!dur.children.some(c => c.classList.contains('is-copy')), '无副本');
  v.dispose();
});

test('警戒线 style (stored as glow): signage panels — bright status border, translucent base with dots and stripes, no drop shadow; each status has its own ornament and motion', async () => {
  const css = await readFile(new URL('style.css', root), 'utf8');
  const glow = css.split('\n').filter(line => line.includes('data-qm-toast="glow"')).join('\n');
  const G = 'html[data-qm-toast="glow"] body #toast-container > ';
  const rule = head => { const line = css.split('\n').find(item => item.startsWith(head + ' {')); assert.ok(line, head); return line; };
  const card = rule(G + 'div');
  assert.ok(!glow.includes('data-qm-toast-theme') && !/html\[data-qm-toast="glow"\]\[data-qm-toast-mode=/.test(css), '只按状态取色，不读主题、不分日夜');
  assert.ok(/radial-gradient\(circle, color-mix\(in srgb, var\(--gw-c\) 24%, transparent\) \.7px, transparent 1\.15px\) 0 0 \/ 4px 4px, var\(--gw-pattern\), linear-gradient/.test(card), '网点＋斜纹铺在深底上');
  const patterns = ['div', '.toast-success', '.toast-warning', '.toast-error'].map(cls => (cls === 'div' ? card : rule(G + cls)).match(/--gw-pattern: ([^;]+);/)[1]);
  assert.equal(new Set(patterns).size, 4, '四种状态的底板斜纹各不相同');
  assert.ok(card.includes('border: 1.5px solid color-mix(in srgb, var(--gw-c) 78%, white)') && card.includes('border-radius: 0 !important'), '外框就是一道高亮的状态色边，直角');
  assert.ok(!/rgba\(6, 7, 8|0 10px 28px/.test(card), '不再有黑色外圈与投影');
  assert.match(card, /rgba\(12, 14, 16, \.4\)/, '面板半透');
  for (const [cls, hue] of [['.toast-success', 'hsl(98'], ['.toast-warning', 'hsl(42'], ['.toast-error', 'hsl(8 ']]) assert.ok(rule(G + cls).includes(`--gw-c: ${hue}`), cls);
  const info = G + 'div:not(.toast-success, .toast-warning, .toast-error)';
  assert.match(rule(`${info}::before, ${info}::after`), /opacity: var\(--gw-o\) !important;[^]*mask: repeating-linear-gradient\(90deg, #000 0 2px, transparent 2px 3\.5px\)[^]*animation: qm-gw-blink 1\.4s ease-in-out infinite;/, '蓝：两侧竖轨闪动');
  assert.ok(!css.includes('qm-gw-rail'), '竖轨不再流光');
  assert.match(rule(G + '.toast-success::after'), /var\(--gw-x\) 0 \/ var\(--gw-w\) 100%[^]*preserveAspectRatio='none'[^]*animation: qm-gw-chevron 1\.6s steps\(1, end\) infinite;/, '绿：右侧三道箭头逐个点亮');
  assert.match(rule(G + '.toast-warning .toast-message::after'), /var\(--gw-t\) 0 \/ 22px 4px repeat-x[^]*calc\(0px - var\(--gw-t\)\) 100% \/ 22px 4px repeat-x[^]*animation: qm-gw-tape/, '黄：上下两条警示带向两边滚动');
  assert.match(rule(`${G}.toast-error::before, ${G}.toast-error::after`), /opacity: var\(--gw-o\) !important; animation: qm-gw-blink/, '红：两头的三角牌闪动');
  assert.ok(rule(G + '.toast-error .toast-message::after').includes('inset: 0 !important; border: 3px solid'), '红：四角加粗的折线就是外框');
  assert.ok(rule(G + '.toast-error').includes('border: 0 !important'), '红不描整圈');
  for (const name of ['--gw-x', '--gw-w', '--gw-t', '--gw-o']) assert.ok(css.includes(`@property ${name} {`), `${name} 注册过，动画能逐帧改它`);
  assert.match(css, /prefers-reduced-motion: reduce\) \{[^\n]*div \.toast-message::after \{ animation: none !important; \} \}/, '减少动态时连正文伪元素上的也停');
  for (const retired of ['--gw-edge', '--gw-base', 'qm-toast-glow-expand', 'qm-toast-glow-sweep']) assert.ok(!css.includes(retired), retired + ' 已随旧样式移除');
  assert.ok(!css.includes('data-qm-toast="splat"') && !css.includes('qm-toast-splat'), '涂鸦样式已弃用');
});

test('极简 style (stored as default): soft status wash from the left, icon tile with a line icon per status, day and night', async () => {
  const css = await readFile(new URL('style.css', root), 'utf8');
  const rules = css.split('\n').filter(line => line.includes('data-qm-toast="default"'));
  const card = rules.find(line => line.startsWith('html[data-qm-toast="default"] body #toast-container > div {'));
  const night = rules.find(line => line.startsWith('html[data-qm-toast="default"][data-qm-toast-mode="dark"] body #toast-container > div {'));
  assert.ok(card.includes('border-radius: 14px') && card.includes('padding: 13px 16px 13px 58px'), '圆角卡片，左侧留出图标座');
  assert.ok(/background: linear-gradient\(100deg, color-mix\(in srgb, var\(--qm-toast-accent\) var\(--mn-wash\), transparent\) 0, transparent 48%\), color-mix\(in srgb, var\(--qm-toast-bg\) 30%, #ffffff\)/.test(card), '日间近白底＋左侧状态色柔光');
  assert.ok(card.includes('--mn-wash: 16%') && night.includes('--mn-wash: 30%'), '夜间柔光更明显');
  assert.ok(night.includes('--mn-tile: color-mix(in srgb, var(--qm-toast-accent) 22%, #1b1e24)') && card.includes('--mn-tile: #ffffff'), '图标座：日间白、夜间染状态色');
  assert.ok(!card.includes('display:') && !night.includes('display:'), '不改卡片的 display（提示库用它收起卡片）');
  const tile = rules.find(line => line.includes('div::before {')), glyph = rules.find(line => line.includes('div::after {'));
  assert.ok(tile.includes('width: 30px') && tile.includes('border-radius: 9px') && tile.includes('top: 50%') && tile.includes('translateY(-50%)'), '圆角方形图标座，随卡片高度垂直居中');
  assert.ok(glyph.includes('mask: var(--mn-icon) center / contain no-repeat') && glyph.includes('background: var(--qm-toast-accent)'), '线形图标按状态色着色');
  for (const type of ['success', 'warning', 'error']) assert.ok(rules.some(line => line.startsWith('html[data-qm-toast="default"] body #toast-container > .toast-' + type + ' { --mn-icon: url("data:image/svg+xml')), type + ' 有自己的图标');
  assert.ok(card.includes('--mn-icon: url("data:image/svg+xml'), '默认（信息）图标');
  assert.ok(rules.some(line => line.includes('.toast-title + .toast-message { color: color-mix(in srgb, var(--qm-toast-ink) 68%, transparent)')), '有标题时正文减淡；只有正文时保持正常墨色');
  assert.ok(rules.some(line => line.includes('[data-qm-toast-mode="dark"] body #toast-container > .toast-error .toast-title { color: var(--qm-toast-accent)')), '夜间错误提示的标题用状态色');
  const editorial = css.indexOf('html[data-qm-toast="default"][data-qm-toast-theme="editorial"] body #toast-container > div { border-radius: 0 !important; }');
  assert.ok(editorial > css.indexOf(card), '纸间主题的直角规则排在后面，仍然生效');
});

test('玻璃 style: glass pill, fluorescent bell icon with glow behind it, scale-wiggle-shrink bell animation', async () => {
  const css = await readFile(new URL('style.css', root), 'utf8');
  const iris = css.split('\n').filter(line => line.includes('data-qm-toast="iris"')).join('\n');
  assert.ok(/html\[data-qm-toast="iris"\] body #toast-container > div \{[^}]*border-radius: 999px/.test(iris), '玻璃胶囊大圆角');
  assert.ok(/html\[data-qm-toast="iris"\] body #toast-container > div \{[^}]*backdrop-filter: blur/.test(iris), '玻璃质感');
  assert.ok(/html\[data-qm-toast="iris"\] body #toast-container > div \{[^}]*inset 0 1px \.5px var\(--lq-rim\)/.test(iris) && !/--lq-warm|--lq-cool/.test(iris), '液态玻璃：框边只留一线镜面高光，不再带冷暖色边（色散交给折射滤镜）');
  assert.ok(/html\[data-qm-toast="iris"\]\[data-qm-toast-mode="dark"\] body #toast-container > div \{[^}]*--lq-tint:/.test(iris), '夜间单独一套玻璃底色与高光');
  assert.ok(iris.includes("mask: url(\"data:image/svg+xml") && iris.includes('a7 7 0'), '状态图标为铃铛 SVG');
  assert.ok(/::before \{[^}]*width: 22px[^}]*height: 22px/.test(iris), '标准铃铛尺寸增大到 22px');
  assert.ok(iris.includes('--iris-glow: var(--iris-neon)') && /\.toast-success \{ --iris-neon: hsl\(/.test(iris) && /\.toast-error \{ --iris-neon: hsl\(/.test(iris) && !iris.split(/\r?\n/).some(line => line.includes('data-qm-toast-mode="dark"') && line.includes('--iris-neon')), '铃铛是高亮荧光色，日夜同一套，不随日间压暗');
  assert.ok(/::before \{[^}]*filter: drop-shadow\(0 0 2px var\(--iris-glow\)\) drop-shadow\(0 0 7px color-mix\(in srgb, var\(--iris-glow\)/.test(iris), '铃铛自带荧光（状态色只在铃铛上）');
  assert.ok(/::after \{[^}]*animation: qm-toast-bell-glow/.test(iris) && css.includes('@keyframes qm-toast-bell-glow'), '铃铛背后柔光');
  assert.ok(iris.includes('animation: qm-toast-bell') && /@keyframes qm-toast-bell \{ 0% \{[^}]*scale\(\.5\)[^}]*\}[^@]*scale\(1\.22\)[^@]*rotate\(-14deg\)/.test(css), '放大→晃一晃→缩回');
  assert.ok(!css.includes('qm-toast-iris') && !css.includes('--qm-toast-iris'), '旧流动虹彩已移除');
});

test('toolkit panel caps at the Qianmu window size and tapping a toast keeps it open', async () => {
  const css = await readFile(new URL('style.css', root), 'utf8');
  assert.ok(css.includes('#story-director-floor-nav .sd-floor-panel { max-height: min(760px, calc(100dvh - 28px)); }'), '最大高度与千幕大面板一致');
  assert.ok(/\.sd-floor-panel > \.sd-floor-view \{[^}]*overflow-y: auto[^}]*scrollbar-width: none/.test(css), '超出部分页内滚动');
  const entry = await readFile(new URL('index.js', root), 'utf8');
  const open = entry.slice(entry.indexOf('function openFloorNavigator('), entry.indexOf('root.__qianmuOutsideHandler = outside'));
  assert.ok(open.includes("target?.closest?.('#toast-container, dialog.popup')"), '点提示框、答工具包弹出的确认框都不关闭工具包');
});

test('ring player reports idle → loading → playing → idle once per change', async () => {
  const { createRingPlayer } = await import('../features/chat/qianmu-chat-ringtone.js');
  const seen = [], media = [];
  class FakeAudio {
    constructor(src) { this.src = src; this.paused = true; this.ended = false; this.listeners = {}; media.push(this); }
    addEventListener(name, fn) { (this.listeners[name] ||= []).push(fn); }
    fire(name) { for (const fn of this.listeners[name] || []) fn(); }
    async play() { this.paused = false; }
    pause() { this.paused = true; }
  }
  const player = createRingPlayer({ Audio: FakeAudio, onChange: state => seen.push(state) });
  assert.equal(player.state(), 'idle');
  await player.play('a.mp3', 50);
  assert.deepEqual(seen, ['loading', 'playing']);
  media[0].fire('playing');
  assert.deepEqual(seen, ['loading', 'playing'], '重复状态不重复通知');
  media[0].paused = true; media[0].ended = true; media[0].fire('ended');
  assert.deepEqual(seen, ['loading', 'playing', 'idle']);
  class Blocked extends FakeAudio { async play() { throw new Error('autoplay'); } }
  const blocked = [];
  const quiet = createRingPlayer({ Audio: Blocked, onChange: state => blocked.push(state) });
  assert.equal(await quiet.play('b.mp3', 50), false);
  assert.deepEqual(blocked, ['loading', 'idle'], '播放失败回到灰色');
  player.stop(); assert.equal(player.state(), 'idle');
});

test('ringtone sub-page carries an audio bar card above the list, driven by the real audition', async () => {
  const view = await readFile(new URL('features/chat/qianmu-chat-ringtone-view.js', root), 'utf8');
  assert.ok(view.includes("el('div', 'qm-ring-eq')") && view.includes('wrap.append(eq, listEl)'), 'C-14：音频条是列表上方的独立条卡');
  assert.ok(!view.includes('wrap.append(listEl, eq)'), '不再尝试贴底');
  assert.ok(!view.includes('listEl.append(eq)'), '音频条不再塞进可滚动列表');
  assert.ok(/render, setAudio, dispose/.test(view), '视图暴露 setAudio');
  assert.ok(!view.includes('EQ_HEIGHTS'), '不再有写死的假跳动');
  const entry = await readFile(new URL('features/chat/qianmu-chat-ringtone.js', root), 'utf8');
  assert.ok(entry.includes('onChange: next => mounted?.view?.setAudio?.(next)'), '播放器状态驱动音频条');
  const css = await readFile(new URL('style.css', root), 'utf8');
  assert.ok(!/\.qm-ring-eq \{[^}]*position: sticky/.test(css), '不再用 sticky 衬底方案');
  assert.ok(/\.qm-ring-eq \{[^}]*pointer-events: none/.test(css), '音频条不挡点击');
  assert.ok(/qm-ring-subpage-open \.qm-ring-list \{[^}]*flex: 1 1 auto/.test(css), '列表占满剩余高度');
  assert.ok(/\.qm-ring-eq \{[^}]*border-radius: var\(--qm-card-radius/.test(css) && !css.includes('margin-bottom: calc(-1 * var(--qm-ring-eq-flush'), 'C-14：条卡自成一卡、不再负边距贴底');
  assert.ok(/\.qm-ring-wheel, \.qm-ring-eq,/.test(await readFile(new URL('features/appearance/qianmu-theme-skins.css', root), 'utf8')), '编辑风皮肤条卡同样直角');
  assert.ok(/\.qm-ring-eq \{[^}]*color: var\(--sd-muted\)/.test(css) && css.includes('.qm-ring-eq[data-audio="playing"] { color: var(--sd-primary); }'), '颜色跟主题：平时淡色，播放时强调色');
  assert.ok(!css.includes('qm-ring-eq-dance') && !css.includes('qm-ring-eq-wait'), '不再有与播放无关的 CSS 跳动');
});

// 视图用的最小 DOM：画布记下每一帧画了几根、多高。
function canvasDom({ reduced = false } = {}) {
  const frames = [], queue = [];
  const make = tag => {
    const node = { tagName: tag, children: [], dataset: {}, attrs: {}, listeners: {}, textContent: '', style: { setProperty() {}, removeProperty() {} },
      classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, contains(c) { return this.set.has(c); }, toggle(c, on) { if (on) this.set.add(c); else this.set.delete(c); } },
      append(...kids) { this.children.push(...kids); }, appendChild(kid) { this.children.push(kid); }, replaceChildren(...kids) { this.children = kids; },
      setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; }, addEventListener(type, fn) { this.listeners[type] = fn; },
      querySelector(sel) { const want = sel.replace(/^\./, ''); const walk = n => { for (const kid of n.children || []) { if (kid.tagName === want || kid.classList?.contains(want)) return kid; const hit = walk(kid); if (hit) return hit; } return null; }; return walk(this); },
      contains() { return false; }, closest() { return null; } };
    Object.defineProperty(node, 'className', { get() { return [...node.classList.set].join(' '); }, set(v) { node.classList.set = new Set(String(v).split(' ').filter(Boolean)); } });
    if (tag === 'canvas') {
      node.clientWidth = 100; node.clientHeight = 34;
      node.getContext = () => { const bars = []; frames.push(bars); return { setTransform() {}, clearRect() { bars.length = 0; }, beginPath() {}, roundRect(x, y, w, h) { bars.push(h); }, fill() {}, fillRect(x, y, w, h) { bars.push(h); }, set fillStyle(v) {}, get fillStyle() { return ''; }, globalAlpha: 1 }; };
    }
    return node;
  };
  const host = make('div');
  host.ownerDocument = { createElement: make, activeElement: null, defaultView: { devicePixelRatio: 1, getComputedStyle: () => ({ color: 'rgb(1, 2, 3)' }),
    matchMedia: () => ({ matches: reduced }), requestAnimationFrame: fn => { queue.push(fn); return queue.length; }, cancelAnimationFrame() {} } };
  const step = () => { const fn = queue.shift(); fn?.(); return Boolean(fn); };
  return { host, frames, queue, step };
}

test('the audio bar moves only with real sound data, stays still otherwise, and honours reduced motion', async () => {
  const { mountChatRingtoneView } = await import('../features/chat/qianmu-chat-ringtone-view.js');
  let data = null;
  const actions = { presets: RINGTONE_PRESETS.slice(0, 3), limits: RINGTONE_LIMITS, stopSound() {}, iconFrames: () => [], fixedIcon: () => 'logo.png', hasCustomIcons: () => false, pickFixedIcon: async () => {},
    toastStyles: TOAST_STYLES, toastFontSizes: TOAST_FONT_SIZES, toastDurations: TOAST_DURATIONS, selectPreset: async () => {},
    audioLevels: out => { if (!data) return false; out.set(data); return true; } };
  const open = reduced => {
    const dom = canvasDom({ reduced }), view = mountChatRingtoneView({ root: dom.host, actions });
    view.render(normalizeRingtone({}));
    const walk = n => [n, ...(n.children || []).flatMap(walk)];
    walk(dom.host).find(n => n.classList?.contains('qm-ring-picker')).listeners.click();
    return { ...dom, view, bar: () => walk(dom.host).find(n => n.classList?.contains('qm-ring-eq')) };
  };
  const tall = frame => Math.max(...frame);
  const a = open(false); await new Promise(r => setTimeout(r, 0));
  assert.equal(a.bar().dataset.audio, 'idle'); assert.ok(a.frames.length && tall(a.frames.at(-1)) <= 2, '空闲：一排静止的短点');
  // 在播放、但读不到数据（跨域、没有网页音频）：不启动动画，画静止的一排。
  a.view.setAudio('playing'); assert.equal(a.bar().dataset.audio, 'playing'); a.step();
  assert.equal(a.queue.length, 0, '读不到数据就不再请求下一帧'); assert.ok(tall(a.frames.at(-1)) <= 2);
  // 读到真实频谱：跟着动；播放一结束立刻静止。
  data = new Uint8Array(128).fill(200); a.view.setAudio('playing'); a.step(); a.step(); a.step();
  assert.ok(tall(a.frames.at(-1)) > 10, '有声音时条变高'); assert.ok(a.queue.length > 0, '还在播放就继续逐帧画');
  a.view.setAudio('idle'); assert.ok(tall(a.frames.at(-1)) <= 2, '结束就静'); a.step(); assert.ok(tall(a.frames.at(-1)) <= 2);
  // 一直是静音数据（浏览器把声音静掉了）：过一会儿放弃，不画假动作。
  data = new Uint8Array(128); a.view.setAudio('playing'); let guard = 0; while (a.step() && guard++ < 200);
  assert.ok(guard < 200 && a.queue.length === 0, '始终没有数据就停下');
  // 减少动态效果：播放时也不逐帧画。
  data = new Uint8Array(128).fill(200);
  const b = open(true); await new Promise(r => setTimeout(r, 0)); b.view.setAudio('playing');
  assert.equal(b.queue.length, 0); assert.ok(tall(b.frames.at(-1)) <= 2);
  a.view.dispose(); b.view.dispose();
});

test('the audition player routes only same-origin or local sounds through an analyser, and never one whose context will not start', async () => {
  const { createRingPlayer } = await import('../features/chat/qianmu-chat-ringtone.js');
  class FakeAudio { constructor(src) { this.src = src; this.paused = true; this.ended = false; } addEventListener() {} async play() { this.paused = false; } pause() { this.paused = true; } }
  const made = [];
  class FakeContext {
    constructor() { this.state = 'suspended'; this.routed = []; made.push(this); }
    async resume() { if (FakeContext.allow) this.state = 'running'; }
    createMediaElementSource(element) { this.routed.push(element.src); return { connect() {}, disconnect() {} }; }
    createAnalyser() { return { connect() {}, frequencyBinCount: 128, getByteFrequencyData(out) { out.fill(9); } }; }
    close() {}
  }
  FakeContext.allow = true;
  const player = createRingPlayer({ Audio: FakeAudio, AudioContext: FakeContext, origin: 'http://st.local' });
  const out = new Uint8Array(128);
  assert.equal(player.levels(out), false, '没在播放：没有数据');
  await player.play('http://st.local/assets/ringtones/a.mp3', 50);
  assert.deepEqual(made[0].routed, ['http://st.local/assets/ringtones/a.mp3']); assert.equal(player.levels(out), true); assert.equal(out[0], 9);
  await player.play('blob:http://st.local/123', 50); assert.equal(made[0].routed.length, 2, '本地文件也接');
  await player.play('https://cdn.example/x.mp3', 50);
  assert.equal(made[0].routed.length, 2, '跨域音频不接：接进去会被浏览器静音'); assert.equal(player.levels(out), false, '跨域：音频条保持静止');
  player.stop(); assert.equal(player.levels(out), false);
  FakeContext.allow = false;
  const blocked = createRingPlayer({ Audio: FakeAudio, AudioContext: FakeContext, origin: 'http://st.local' });
  assert.equal(await blocked.play('http://st.local/a.mp3', 50), true, '照常播放');
  assert.equal(made[1].routed.length, 0, '网页音频没能启动就不接，免得没声'); assert.equal(blocked.levels(out), false);
  player.dispose(); blocked.dispose();
});

test('returning from the ringtone list shows the pick at once, without reopening the toolkit', async () => {
  const { mountChatRingtoneView } = await import('../features/chat/qianmu-chat-ringtone-view.js');
  const owner = {}; normalizeRingtone(owner);
  const pick = RINGTONE_PRESETS[2];
  const actions = { presets: RINGTONE_PRESETS.slice(0, 3), limits: RINGTONE_LIMITS, stopSound() {}, iconFrames: () => [], fixedIcon: () => 'logo.png', hasCustomIcons: () => false, pickFixedIcon: async () => {},
    toastStyles: TOAST_STYLES, toastFontSizes: TOAST_FONT_SIZES, toastDurations: TOAST_DURATIONS,
    // 与控制器一样：点选只改存着的设置、不重画；每次读设置都会换成一份新的对象。
    selectPreset: async id => { normalizeRingtone(owner).soundPreset = id; normalizeRingtone(owner); }, current: () => normalizeRingtone(owner) };
  const dom = canvasDom(), view = mountChatRingtoneView({ root: dom.host, actions });
  const walk = n => [n, ...(n.children || []).flatMap(walk)], find = cls => walk(dom.host).find(n => n.classList?.contains(cls));
  view.render(normalizeRingtone(owner));
  find('qm-ring-picker').listeners.click(); await new Promise(r => setTimeout(r, 0));
  walk(dom.host).find(n => n.dataset?.id === pick.id).listeners.click(); await new Promise(r => setTimeout(r, 0));
  find('qm-ring-back').listeners.click(); await new Promise(r => setTimeout(r, 0));
  assert.ok(walk(find('qm-ring-picker')).some(n => n.textContent === pick.label), '返回时就是新铃声');
  view.dispose();
});

import { applyToastTiming } from '../features/chat/qianmu-chat-ringtone.js';
test('the chosen stay time becomes the library default while the skin is on and is put back exactly when it goes off', () => {
  const toastr = { options: { timeOut: 4000, positionClass: 'toast-top-center' } };
  applyToastTiming(toastr, { toastSkin: true, toastDuration: 8 });
  assert.deepEqual(toastr.options, { timeOut: 8000, extendedTimeOut: 8000, positionClass: 'toast-top-center' });
  applyToastTiming(toastr, { toastSkin: true, toastDuration: 2 });
  assert.equal(toastr.options.timeOut, 2000); assert.equal(toastr.options.extendedTimeOut, 2000);
  applyToastTiming(toastr, { toastSkin: false, toastDuration: 2 });
  assert.deepEqual(toastr.options, { timeOut: 4000, positionClass: 'toast-top-center' }, 'the original default returns and the key that was absent is absent again');
  applyToastTiming(toastr, null); assert.deepEqual(toastr.options, { timeOut: 4000, positionClass: 'toast-top-center' });
  for (const missing of [null, undefined, {}, { options: null }]) assert.doesNotThrow(() => applyToastTiming(missing, { toastSkin: true, toastDuration: 6 }));
});
test('the smallest toast size scales the whole card instead of only shrinking the text', async () => {
  const css = await readFile(new URL('../style.css', import.meta.url), 'utf8');
  const rule = css.match(/html\[data-qm-toast-size="xs"\] body #toast-container > div \{([^}]*)\}/)?.[1] || '';
  assert.match(rule, /zoom: \.88/); assert.match(rule, /--qm-toast-fs: 11\.8px/);
});

test('the tab shows a fixed icon (the Qianmu logo by default), a picked one replaces it, and the page icon is restored on dispose', async () => {
  const { RINGTONE_FIXED_ICON } = await import('../features/chat/qianmu-chat-ringtone.js');
  const { doc, links } = fakeDocument();
  doc.querySelector = () => links.find(link => link.dataset?.qianmuTabIcon) || null;
  const st = doc.createElement(); st.setAttribute('rel', 'icon'); st.setAttribute('href', 'favicon.ico'); st.setAttribute('type', 'image/x-icon'); links.push(st);
  const { ring, settings } = harness({ document: doc });
  ring.activate();
  assert.equal(st.getAttribute('href'), RINGTONE_FIXED_ICON, 'the logo is the default fixed icon');
  assert.equal(st.getAttribute('type'), null, 'the old type no longer mislabels the new image');
  assert.equal(ring.actions.fixedIcon(), RINGTONE_FIXED_ICON); assert.equal(ring.actions.hasCustomIcons(), false);
  const picked = 'data:image/png;base64,iVBORw0KGgo=';
  ring.actions.update({ fixedIcon: picked });
  assert.equal(st.getAttribute('href'), picked); assert.equal(ring.actions.hasCustomIcons(), true);
  ring.actions.update({ fixedIcon: 'javascript:alert(1)' });
  assert.equal(settings.ringtone.fixedIcon, '', 'anything that is not image data falls back to the default');
  ring.actions.update({ fixedIcon: picked }); ring.actions.clearIcons();
  assert.equal(st.getAttribute('href'), RINGTONE_FIXED_ICON, 'restore-default resets the fixed icon too');
  ring.dispose();
  assert.equal(st.getAttribute('href'), 'favicon.ico'); assert.equal(st.getAttribute('type'), 'image/x-icon');
});

test('the fixed tab icon used last time is put back as soon as the module loads, before settings are read', async () => {
  const { applyCachedTabIcon } = await import('../features/chat/qianmu-chat-ringtone.js');
  const link = attrs => ({ attrs: { ...attrs }, getAttribute(key) { return key in this.attrs ? this.attrs[key] : null; }, setAttribute(key, value) { this.attrs[key] = String(value); }, removeAttribute(key) { delete this.attrs[key]; } });
  const links = [link({ rel: 'icon', href: 'favicon.ico', type: 'image/x-icon' }), link({ rel: 'shortcut icon', href: 'favicon.ico' })];
  const doc = { querySelectorAll: () => links };
  const store = new Map([['qianmu:tab-icon:v1', 'data:image/png;base64,AAAA']]);
  const storage = { getItem: key => store.has(key) ? store.get(key) : null };
  const applied = applyCachedTabIcon(doc, storage);
  assert.equal(applied.href, 'data:image/png;base64,AAAA');
  assert.deepEqual(links.map(item => [item.attrs.href, item.attrs.type]), [['data:image/png;base64,AAAA', undefined], ['data:image/png;base64,AAAA', undefined]]);
  assert.deepEqual(applied.original.map(([, href, type]) => [href, type]), [['favicon.ico', 'image/x-icon'], ['favicon.ico', null]], '页面原来的图标记下，停用时能还原');
  // 没有记录、没有图标链接、本机存储不可用：都不动页面，也不抛错。
  assert.equal(applyCachedTabIcon(doc, { getItem: () => null }), null);
  assert.equal(applyCachedTabIcon({ querySelectorAll: () => [] }, storage), null);
  assert.equal(applyCachedTabIcon(doc, { getItem() { throw new Error('blocked'); } }), null);
});
