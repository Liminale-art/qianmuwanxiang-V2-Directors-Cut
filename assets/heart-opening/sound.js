// 素笺心脏开场的声音：用户自做的素材（sfx/，mp3）为主，燃烧、点下去碎开、心迹红线三样用 Web Audio 现合成。默认有声，开关记在本机。
// heart.js 每帧把画面的状态交过来（update），在时间点上发事件（event）；声音跟着画面的同一组参数走，所以天然对得上。
// 浏览器要求页面先被点过才能出声：打开时先试着启动，被拦下就等第一次点触或按键再接上。
(() => {
'use strict';
const KEY = 'qianmu:heart-sound:v1';
const loadOn = () => { try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; } };
const saveOn = v => { try { localStorage.setItem(KEY, v ? 'on' : 'off'); } catch { /* 存不了就只在这一次生效 */ } };
let ac = null, out = null, noise = null, on = loadOn(), V = null, mode = 'dark';
const now = () => ac.currentTime, BUS_GAIN = 2;
const gainNode = v => { const g = ac.createGain(); g.gain.value = v; return g; };
const osc = (type, f) => { const o = ac.createOscillator(); o.type = type; o.frequency.value = f; return o; };
const filt = (type, f, q = 0.7) => { const b = ac.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
const noiseSrc = (loop = true) => { const s = ac.createBufferSource(); s.buffer = noise; s.loop = loop; return s; };
const pan = x => { if (!ac.createStereoPanner) return null; const p = ac.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, x)); return p; };
const chain = (...nodes) => nodes.filter(Boolean).reduce((a, b) => { a.connect(b); return b; });
const glide = (param, v, tc = 0.08) => param.setTargetAtTime(v, now(), tc);
// 一个短音的音量包络：起 a 秒、落 d 秒（指数衰减）
function env(g, peak, a, d, at = now()) {
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(peak, at + a); g.gain.exponentialRampToValueAtTime(0.0001, at + a + d);
}
function ensure() {
    if (ac) return ac;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ac = new AC();
    // 总线：压缩把整体响度抬起来，再补增益，最后一道限幅不让峰值破音。
    // 12-09 用户反馈手机外放要开到 40% 以上才正常：原来跳起来时平均约 −18 dBFS、峰值约 −3 dBFS，峰值已经顶到头，
    // 只加增益会破，所以先压后补，整体抬到平均约 −12 dBFS（约 +6 dB），各声音之间的比例不变。
    const comp = ac.createDynamicsCompressor(), limit = ac.createDynamicsCompressor();
    comp.threshold.value = -26; comp.knee.value = 10; comp.ratio.value = 3.5; comp.attack.value = 0.004; comp.release.value = 0.25;
    limit.threshold.value = -2; limit.knee.value = 0; limit.ratio.value = 20; limit.attack.value = 0.001; limit.release.value = 0.08;
    out = gainNode(on ? 0.85 : 0); chain(out, comp, gainNode(BUS_GAIN), limit, ac.destination);
    noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    build();
    loadSfx();
    return ac;
}
// ── 用户自做的素材 ── sfx/ 下的 mp3（160kbps，由原件 wav 转出；流动只留前 6 秒）。
// 实测 Chrome 解出来与原 wav 等长、零偏移（编码器前置的空白按 LAME 头去掉了），声画对齐不受影响。随包发行的就是这一份。
const SFX_BASE = 'sfx/';
const SFX = {data: 'data.mp3', bed: 'bed.mp3', beatStrong: 'beat-strong.mp3', beatMid: 'beat-mid.mp3', morse: 'morse.mp3',
    glitch1: 'glitch1.mp3', glitch2: 'glitch2.mp3', glitch3: 'glitch3.mp3',
    touchHit: 'touch.mp3', threadHands: 'thread-hands.mp3', flow: 'flow.mp3'};
// 相对音量，试听后在这里调。代码数据声的文件本身很轻（峰值约 −33 dB），所以这里放大得多。
// 12-06 用户试听定稿：代码数据声 −20%、故障声 −12%、点下去碎开 +10%（TAP_GAIN）；红线两处的倍数在 heart.js 的 thread 里
// 12-07：展开页的红线与碎开再 +15%；两只手对上的一声（touchHit）与红线缠过去的一声（threadHands）是用户的素材，音量待试听
// 12-07 晚：心跳稍大（+12%）、故障声 −7%
// 12-08：流动（文件本身平均约 −32 dB，先给到和红线那一声差不多的响度，待试听）
// 12-09 用户试听：流动的水流感太强、突兀，压一半（约 −6 dB）
const MIX = {data: 16, bed: 0.55, beat: 0.9, morse: 0.22, glitch: 0.41, touchHit: 0.9, threadHands: 0.8, flow: 0.9}, TAP_GAIN = 1.265;
// 两段素材里声音真正起来的位置（秒）：对上那一声几乎立刻起；红线那一声前面有 0.27 秒的空白，对齐时往前提
const ONSET = {touchHit: 0.028, threadHands: 0.27};
// 三个故障声各自的响度差得多，按"响的那一截"拉到差不多（试听后可再调）。
// 故障声3 是两截（0.2–0.9 秒、1.6–2.1 秒），开头有 0.2 秒空白，从 0.18 秒起放，好和画面撕开的那一下对上。
const GLITCH_TRIM = {glitch1: 4, glitch2: 0.45, glitch3: 1.4}, GLITCH_SKIP = {glitch1: 0.02, glitch2: 0.07, glitch3: 0.18};
// 心跳的唤醒（用户 12-08）：第一下是第一声，最明显、带回响，那一瞬其余声音都静下去（静多久由画面给的 st.world 管）；
// 停滞之后第二下轻一些，第三下再起来，之后保持强（以最响的「强」为标准响度）。k 是画面上第几下（从 0 起）。
const BEAT_RAMP = {0: ['beatStrong', 1.3, true], 1: ['beatMid', 0.75], 2: ['beatMid', 0.95]};
// 第一声的回响：一层长的混响尾巴 + 一道往后退的回声
const ECHO = {verb: 0.55, delay: 0.34, feedback: 0.34, echo: 0.3};
// 底层氛围首尾自带淡入淡出：每 17 秒叠着起一遍，前一遍的尾巴和后一遍的头交叉
const BED_PERIOD = 17;
const buf = {};
function loadSfx() {
    if (location.protocol === 'file:') { console.warn('[心脏音效] 直接打开的文件读不了素材'); return; }
    for (const [k, name] of Object.entries(SFX)) {
        fetch(SFX_BASE + encodeURIComponent(name))
            .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
            .then(a => ac.decodeAudioData(a))
            .then(b => { buf[k] = b; })
            .catch(e => console.warn('[心脏音效] 素材读不到：', name, e.message || e));
    }
}
// 放一段素材；late 是比该响的时刻晚了多少秒，从文件里相应地往后起，声画不错开
const playing = new Set();
// in：再过几秒才响（排在将来；声音环境还在启动也照样排）
function play(key, gain, late = 0, dest = V.duck, inSec = 0) {
    const b = buf[key];
    if (!b || late >= b.duration) return null;
    const s = ac.createBufferSource(), g = gainNode(gain);
    s.buffer = b; chain(s, g, dest); s.start(now() + Math.max(0, inSec), Math.max(0, late));
    const h = {s, g, key}; playing.add(h); s.onended = () => playing.delete(h);
    return h;
}
function stopSfx(keys, fade = 0.15) {
    for (const h of playing) if (!keys || keys.includes(h.key)) {
        h.g.gain.cancelScheduledValues(now()); h.g.gain.setTargetAtTime(0, now(), fade / 3);
        try { h.s.stop(now() + fade + 0.05); } catch { /* 已经停了 */ }
        playing.delete(h);
    }
}
// 底层氛围：按 st.bed 的大小常开，叠着循环
let bedG = null, bedNext = 0;
function bedStep(level) {
    if (!buf.bed) return;
    if (!bedG) { bedG = gainNode(0); bedG.connect(V.duck); }
    glide(bedG.gain, MIX.bed * level, 0.4);
    if (level <= 0.001) { bedNext = 0; return; }
    if (now() >= bedNext - 0.05) { play('bed', 1, 0, bedG); bedNext = now() + BED_PERIOD; }
}
// 流动（用户 12-08 的素材，55 秒、通篇响度平稳）：血管从入口往下长时淡入，长满后慢慢淡出；
// 只取开头一截，音量按画面每帧给的 st.flow 走（拖进度条、暂停都对得上），淡到没有就停掉。
let flowG = null, flowH = null;
function flowStep(level) {
    if (!buf.flow) return;
    if (!flowG) { flowG = gainNode(0); flowG.connect(V.duck); }
    glide(flowG.gain, MIX.flow * level, 0.12);
    if (level > 0.001 && !flowH) { flowH = play('flow', 1, 0, flowG); counts.flow = (counts.flow || 0) + 1; }
    else if (level <= 0.001 && flowH) { stopSfx(['flow'], 0.2); flowH = null; }
}
// 常驻的几路声音，开着不停，只调音量与音高：
// 底：低频嗡声 + 一层很淡的沙沙；扫：扫描线的滤波扫频；联：红线垂下时温暖的持续音；涨：血管生长时轻轻涨起的气声；
// 紧：收紧时一点低沉的张力；焰：烧口底下的低声；线：心迹那条线生长时的持续音。
function build() {
    V = {};
    // world：第一下心跳到醒过来之间把其余声音都压下去；心跳本身走 beat 这一路，不受它压
    V.duck = gainNode(1); V.world = gainNode(1); chain(V.duck, V.world, out);
    V.beat = gainNode(1); V.beat.connect(out);
    // 回响：合成的混响冲激（双声道衰减噪声，前面几道早期反射）与一道带低通的反馈回声
    V.echoIn = gainNode(1);
    const conv = ac.createConvolver(), len = Math.round(ac.sampleRate * 3.2), ir = ac.createBuffer(2, len, ac.sampleRate);
    for (let c = 0; c < 2; c++) {
        const d = ir.getChannelData(c);
        for (let i = 0; i < len; i++) { const s = i / ac.sampleRate; d[i] = (Math.random() * 2 - 1) * Math.exp(-s / 0.75) * Math.min(1, s / 0.012); }
        for (const [s, g] of [[0.031, 0.5], [0.057, 0.35], [0.089, 0.28]]) d[Math.round((s + c * 0.004) * ac.sampleRate)] += g;
    }
    conv.buffer = ir;
    chain(V.echoIn, conv, filt('lowpass', 2600), gainNode(ECHO.verb), out);
    const dl = ac.createDelay(1), fb = gainNode(ECHO.feedback), dlp = filt('lowpass', 1500);
    dl.delayTime.value = ECHO.delay;
    chain(V.echoIn, dl, dlp, fb, dl); chain(dlp, gainNode(ECHO.echo), out);
    V.bedTone = gainNode(0); V.bedHiss = gainNode(0);
    const o1 = osc('sine', 55), o2 = osc('triangle', 110.6), lp = filt('lowpass', 320);
    o1.connect(lp); o2.connect(lp); chain(lp, V.bedTone, V.duck);
    const n1 = noiseSrc(), n2 = noiseSrc(), n3 = noiseSrc();
    V.hissF = filt('bandpass', 900, 0.6); chain(n1, V.hissF, V.bedHiss, V.duck);
    V.scanO = osc('sine', 1200); V.scanG = gainNode(0); chain(V.scanO, filt('bandpass', 1400, 3), V.scanG, V.duck);
    V.linkG = gainNode(0);
    const l1 = osc('sine', 220), l2 = osc('sine', 329.63), vib = osc('sine', 5.2), vibG = gainNode(1.4), linkLp = filt('lowpass', 1400);
    chain(vib, vibG); vibG.connect(l1.frequency); vibG.connect(l2.frequency);
    l1.connect(linkLp); l2.connect(linkLp); chain(linkLp, V.linkG, V.duck);
    V.swellF = filt('bandpass', 500, 1.2); V.swellG = gainNode(0); chain(n2, V.swellF, V.swellG, V.duck);
    // 68Hz 本身手机外放听不见，用锯齿波带出 136/204/272 的泛音，再滤掉刺耳的高处
    const tense = osc('sawtooth', 68); V.tenseG = gainNode(0); chain(tense, filt('lowpass', 360), V.tenseG, V.duck);
    V.roarG = gainNode(0); chain(n3, filt('lowpass', 480), V.roarG, V.duck);
    V.threadG = gainNode(0); V.threadO = osc('sine', 293.66);
    const t2 = osc('sine', 440), t2g = gainNode(0.45), thLp = filt('lowpass', 1600);
    V.threadO.connect(thLp); chain(t2, t2g, thLp); chain(thLp, V.threadG, V.duck);
    for (const n of [o1, o2, V.scanO, l1, l2, vib, t2, V.threadO, tense]) n.start();
    n1.start(0, 0.0); n2.start(0, 0.7); n3.start(0, 1.3);
}
// ── 一次性的短音 ──
// 暗场偏电子（方波、纯正弦、清脆），纸上偏原声（滤过的噪声：笔尖、纸面、木头般的闷响）。
const live = () => ac && on && ac.state === 'running';
const rnd = (a, b) => a + Math.random() * (b - a);
// 一小段噪声：带通到 f，q 越大越像有音高；d 秒长
function burst(f, q, peak, d, p = 0, at = now(), type = 'bandpass') {
    const s = noiseSrc(false), g = gainNode(0);
    chain(s, filt(type, f, q), g, pan(p), V.duck);
    env(g, peak, 0.002, d, at); s.start(at, Math.random() * 1.7, d + 0.05);
}
function blip(type, f, peak, d, p = 0, at = now(), f2 = 0) {
    const o = osc(type, f), g = gainNode(0);
    if (f2) { o.frequency.setValueAtTime(f, at); o.frequency.exponentialRampToValueAtTime(f2, at + d); }
    chain(o, g, pan(p), V.duck);
    env(g, peak, 0.002, d, at); o.start(at); o.stop(at + d + 0.05);
}
// 聚：一个字落到位
function tick(p) {
    if (mode === 'dark') blip('square', rnd(2200, 3600), 0.012, 0.018, p);
    else burst(rnd(2600, 4200), 4, 0.05, 0.012, p);
}
// 散：零星一两声轻响
function click(p) {
    if (mode === 'dark') blip('sine', rnd(1500, 2600), 0.01, 0.03, p);
    else burst(rnd(1800, 3000), 2, 0.035, 0.01, p);
}
// 故障：一截被“压坏”的噪声，暗场再叠一串乱跳的方波
const crushCurve = (() => { const c = new Float32Array(256); for (let i = 0; i < 256; i++) c[i] = Math.round((i / 127.5 - 1) * 4) / 4; return c; })();
function glitch(level) {
    const at = now(), d = rnd(0.08, 0.12), s = noiseSrc(false), g = gainNode(0), ws = ac.createWaveShaper();
    ws.curve = crushCurve;
    chain(s, ws, filt('highpass', 1500), g, pan(rnd(-0.4, 0.4)), V.duck);
    env(g, (mode === 'dark' ? 0.05 : 0.035) * (0.5 + level * 0.5), 0.003, d, at); s.start(at, Math.random() * 1.7, d + 0.05);
    if (mode === 'dark') for (let k = 0; k < 4; k++) blip('square', rnd(300, 2400), 0.008, 0.02, rnd(-0.5, 0.5), at + k * 0.022);
}
// 燃烧：一声噼啪
function crackle(p, peak = 1) { burst(rnd(2000, 5000), rnd(1, 3), (mode === 'dark' ? 0.03 : 0.045) * peak, rnd(0.004, 0.01), p); }
// 荆棘：一阵乱响的噼啪，开头一声清冷的刺音
function thorn(dur, strength) {
    const at = now(), n = Math.round(10 + dur * 30);
    for (let k = 0; k < n; k++) burst(rnd(2500, 6000), rnd(1, 4), 0.05 * strength, rnd(0.004, 0.012), rnd(-0.6, 0.6), at + Math.random() * dur);
    for (const [f, pk] of [[2100, 0.022], [3170, 0.014]]) {
        const o = osc(mode === 'dark' ? 'sine' : 'triangle', f), g = gainNode(0);
        chain(o, g, V.duck); env(g, pk * strength * (mode === 'dark' ? 1 : 0.7), 0.003, 0.5, at); o.start(at); o.stop(at + 0.6);
    }
}
// 心跳：低频下滑 + 中频一记闷响 + 一点点击，手机外放主要靠中频那一下
function beat(strong) {
    const at = now(), k = strong ? 1 : 0.58;
    const lo = osc('sine', 95), lg = gainNode(0);
    lo.frequency.setValueAtTime(95, at); lo.frequency.exponentialRampToValueAtTime(48, at + 0.13); chain(lo, lg, V.duck); env(lg, 0.35 * k, 0.004, 0.22, at); lo.start(at); lo.stop(at + 0.3);
    const mid = osc(mode === 'dark' ? 'triangle' : 'sine', 140), mg = gainNode(0);
    mid.frequency.setValueAtTime(140, at); mid.frequency.exponentialRampToValueAtTime(90, at + 0.09); chain(mid, mg, V.duck); env(mg, 0.2 * k, 0.003, 0.12, at); mid.start(at); mid.stop(at + 0.2);
    burst(mode === 'dark' ? 1800 : 900, 0.8, 0.04 * k, 0.006, 0, at, 'lowpass');
}
// 补字：一声上滑的短啾
function chirp(p) {
    if (mode === 'dark') blip('sine', 1100, 0.016, 0.05, p, now(), 2300);
    else { blip('triangle', 900, 0.012, 0.05, p, now(), 1600); burst(3200, 3, 0.02, 0.008, p); }
}
// 竖排浮字：极淡的一层微光
function shimmer(p) {
    const at = now();
    for (const [f, pk] of [[1318.5, 0.005], [1975.5, 0.0035]]) {
        const o = osc('sine', f), g = gainNode(0);
        chain(o, g, pan(p), V.duck);
        g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(pk * (mode === 'dark' ? 1 : 0.7), at + 0.6); g.gain.exponentialRampToValueAtTime(0.0001, at + 2.2);
        o.start(at); o.stop(at + 2.3);
    }
}
// 点下去：先静 0.3 秒左右（常驻声压下去），再一粒粒碎开，从点的位置往两边散
function shatter(p) {
    const at = now();
    V.duck.gain.cancelScheduledValues(at); V.duck.gain.setValueAtTime(V.duck.gain.value, at);
    V.duck.gain.linearRampToValueAtTime(0.04, at + 0.05);
    V.duck.gain.setValueAtTime(0.04, at + 0.3); V.duck.gain.linearRampToValueAtTime(1, at + 1.8);
    blip('sine', 180, 0.08 * TAP_GAIN, 0.08, p, at, 120);
    for (let k = 0; k < 36; k++) {
        const u = Math.pow(Math.random(), 1.4), t0 = at + 0.3 + u * 1.1, side = Math.random() < 0.5 ? -1 : 1, pp = p + side * u * 0.8, pk = 1 - u * 0.6;
        if (mode === 'dark' && Math.random() < 0.45) blip('square', rnd(900, 4200), 0.007 * pk * TAP_GAIN, rnd(0.012, 0.03), pp, t0);
        else burst(rnd(1800, 6500), rnd(1, 5), 0.04 * pk * TAP_GAIN, rnd(0.006, 0.02), pp, t0);
    }
}
// 心迹的字落定：笔尖轻轻一点
function penTap(p) {
    if (mode === 'dark') blip('sine', rnd(1600, 2000), 0.012, 0.035, p);
    else { burst(rnd(2800, 3600), 2.5, 0.035, 0.006, p); blip('sine', rnd(640, 760), 0.012, 0.03, p); }
}
// ── 每帧的状态 ──
let prevMode = '';
function update(st) {
    if (!ac || !V) return;
    if (st.mode !== prevMode) {
        prevMode = mode = st.mode;
        glide(V.hissF.frequency, mode === 'dark' ? 1800 : 700, 0.3); glide(V.hissF.Q, mode === 'dark' ? 0.9 : 0.5, 0.3);
    }
    if (ac.state !== 'running') return;
    const d = mode === 'dark', dt = Math.min(st.dt || 0.016, 0.1);
    if (!SYNTH_ONLY_KEPT) {
        glide(V.bedTone.gain, (d ? 0.05 : 0.022) * st.bed, 0.3);
        glide(V.bedHiss.gain, (d ? 0.01 : 0.022) * st.bed, 0.3);
        const scanOn = st.scan >= 0 && st.scan <= 1;
        glide(V.scanG.gain, scanOn ? (d ? 0.018 : 0.01) * Math.sin(Math.PI * st.scan) ** 0.5 : 0, 0.05);
        if (scanOn) glide(V.scanO.frequency, 600 + 1800 * st.scan, 0.03);
        glide(V.linkG.gain, 0.045 * st.link, 0.15);
        glide(V.swellG.gain, (d ? 0.05 : 0.07) * st.swell, 0.15); glide(V.swellF.frequency, 300 + 700 * st.swell, 0.15);
        glide(V.tenseG.gain, 0.05 * st.tension, 0.2);
        if (st.clicks && Math.random() < st.clicks * dt) click(rnd(-0.7, 0.7));
    }
    let heat = 0;
    for (const b of st.burns || []) { heat += b.live; if (Math.random() < 14 * b.live * dt) crackle(b.x, 0.5 + b.live * 0.5); }
    glide(V.roarG.gain, (d ? 0.018 : 0.03) * Math.min(1, heat), 0.25);
    glide(V.threadG.gain, 0.03 * st.thread, 0.2);
    glide(V.world.gain, st.world ?? 1, 0.04);
    bedStep(st.bed);
    flowStep(st.flow || 0);
}
// 用户 12-06 定：合成音只留燃烧、点下去碎开、心迹红线这三样；其余等用户自做的素材（清单见 千幕V2心脏音效素材清单.md）。
// 改成 false 就能把其余的合成占位音找回来对照。
const SYNTH_ONLY_KEPT = true, KEPT = new Set(['ignite', 'tap']);
const counts = {};
let lastGlitchKey = '';
function glitchSample(level, late) {
    const keys = Object.keys(GLITCH_TRIM).filter(k => buf[k] && k !== lastGlitchKey);
    if (!keys.length) return;
    const key = keys[Math.floor(Math.random() * keys.length)];
    lastGlitchKey = key; counts[key] = (counts[key] || 0) + 1;
    play(key, MIX.glitch * GLITCH_TRIM[key] * Math.min(1.2, 0.55 + level * 0.45), late + GLITCH_SKIP[key]);
}
// 两只手的指尖对上（点下去后 delay 秒）：一声很轻的、像玻璃边上的高音，底下托一层暖的低音慢慢涨起又落下（占位，等用户的素材）。
// 这一下正好是解锁声音的那次点击：声音环境可能还在启动中，照样排进去，启动好就响。
function touchSound(delay = 0) {
    const at = now() + 0.02 + delay;
    for (const [f, pk, a, d] of [[1046.5, 0.05, 0.006, 2.6], [1568, 0.025, 0.006, 2.0], [130.8, 0.09, 0.35, 2.2], [196, 0.05, 0.4, 2.0]]) {
        const o = osc('sine', f), g = gainNode(0);
        chain(o, g, V.duck); env(g, pk, a, d, at); o.start(at); o.stop(at + a + d + 0.1);
    }
}
function event(name, p = {}) {
    if (name === 'touch') {
        if (!on || !ensure()) return;
        counts.touch = (counts.touch || 0) + 1;
        // 素材还没读到（极少见：刚打开就点）就退回合成的占位音
        if (buf.touchHit) play('touchHit', MIX.touchHit, 0, V.duck, (p.delay || 0) - ONSET.touchHit); else touchSound(p.delay || 0);
        if (buf.threadHands && p.thread != null) { counts.threadHands = (counts.threadHands || 0) + 1; play('threadHands', MIX.threadHands, 0, V.duck, p.thread - ONSET.threadHands); }
        return;
    }
    if (!live()) return;
    // 素材
    const late = p.late || 0;
    switch (name) {
        case 'data': counts.data = (counts.data || 0) + 1; play('data', MIX.data, late); return;
        case 'beat': {
            const [key, g, echo] = BEAT_RAMP[p.k] || ['beatStrong', 1];
            counts[key] = (counts[key] || 0) + 1;
            const h = play(key, MIX.beat * g, late, V.beat);
            if (h && echo) { h.g.connect(V.echoIn); counts.echo = (counts.echo || 0) + 1; }
            return;
        }
        case 'glitch': glitchSample(p.level || 1, late); return;
        case 'morse': counts.morse = (counts.morse || 0) + 1; play('morse', MIX.morse, late); return;
        case 'reset': stopSfx(null, 0.12); flowH = null; return;
    }
    if (name === 'tap') stopSfx(['morse', 'beatStrong', 'beatMid', 'beatWeak'], 0.4);
    if (SYNTH_ONLY_KEPT && !KEPT.has(name)) return;
    counts[name] = (counts[name] || 0) + 1;
    const x = p.pan || 0;
    switch (name) {
        case 'tick': tick(x); break;
        case 'glitch': glitch(p.level || 1); break;
        case 'thorn': thorn(p.dur || 0.2, p.strength || 1); break;
        case 'beat': beat(!!p.strong); break;
        case 'ignite': crackle(x, 1.4); crackle(x + 0.05, 1); break;
        case 'repair': chirp(x); break;
        case 'float': shimmer(x); break;
        case 'tap': shatter(x); break;
        case 'pen': penTap(x); break;
    }
}
// ── 开关与解锁 ──
function unlock() {
    if (!on || !ensure()) return;
    if (ac.state === 'suspended' && !document.hidden && !paused) ac.resume().catch(() => { /* 还没被点过：等下一次手势 */ });
}
function toggle() {
    on = !on; saveOn(on);
    if (on) unlock();
    if (out) glide(out.gain, on ? 0.85 : 0, 0.05);
    return on;
}
for (const ev of ['pointerdown', 'keydown', 'touchend']) addEventListener(ev, unlock, {capture: true, passive: true});
document.addEventListener('visibilitychange', () => {
    if (!ac) return;
    if (document.hidden) ac.suspend().catch(() => { /* 已经停了 */ }); else if (on && !paused) ac.resume().catch(() => { /* 等手势 */ });
});
// 自检用：当前输出的响度与各事件出过几次
let probeA = null;
function probe() {
    if (!ac) return {state: 'none'};
    if (!probeA) { probeA = ac.createAnalyser(); probeA.fftSize = 2048; out.connect(probeA); }
    const buf = new Float32Array(probeA.fftSize); probeA.getFloatTimeDomainData(buf);
    let s = 0; for (const v of buf) s += v * v;
    return {state: ac.state, rms: Math.sqrt(s / buf.length), counts: {...counts}};
}
// 画面暂停时声音一起停住，继续时接着放（素材的位置和画面保持一致）
let paused = false;
function pause(p) {
    paused = p;
    if (!ac) return;
    if (p) ac.suspend().catch(() => { /* 已经停了 */ }); else if (on && !document.hidden) ac.resume().catch(() => { /* 等手势 */ });
}
// 自检用：每个素材的时长、峰值与平均响度（dBFS）
function levels() {
    const db = v => Math.round(20 * Math.log10(Math.max(v, 1e-9)));
    return Object.fromEntries(Object.entries(buf).map(([k, b]) => {
        let pk = 0, s = 0, n = 0;
        for (let c = 0; c < b.numberOfChannels; c++) for (const v of b.getChannelData(c)) { const a = Math.abs(v); if (a > pk) pk = a; s += v * v; n++; }
        return [k, {dur: +b.duration.toFixed(2), ch: b.numberOfChannels, peak: db(pk), rms: db(Math.sqrt(s / n))}];
    }));
}
// 自检用：一段素材每 step 秒的平均响度（dBFS），看声音在哪儿起、哪儿落
function envelope(key, step = 0.25) {
    const b = buf[key];
    if (!b) return null;
    const d = b.getChannelData(0), n = Math.round(b.sampleRate * step), out = [];
    for (let i = 0; i < d.length; i += n) { let s = 0; const e = Math.min(d.length, i + n); for (let j = i; j < e; j++) s += d[j] * d[j]; out.push(Math.round(10 * Math.log10(Math.max(s / (e - i), 1e-12)))); }
    return out;
}
window.HeartSound = { pause, levels, envelope, get on() { return on; }, get running() { return !!ac && ac.state === 'running'; }, get loaded() { return Object.keys(buf); }, toggle, unlock, update, event, probe };
unlock();
})();
