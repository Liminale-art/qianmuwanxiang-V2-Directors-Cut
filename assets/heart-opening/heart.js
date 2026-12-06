// 素笺心脏开场：两只手指尖对上 → 字点组成的解剖心脏，散 → 聚 → 联 → 紧 → 跳（唤醒）；跳起来以后点一下，字散开、红线抽成心迹那条线，
// 心迹的字落进各自的位置，再交给忆幕的心迹页（素笺）接着显示；只有心间存照时字落进心间存照那一栏，红线不往下长、淡掉。
// 这一页在忆幕开的全屏 iframe 里：脚本跑完先向外说 ready，外面把这个聊天的心迹、存照与印象交进来（yimuOpening: 'data'）才开始；
// 心迹页在底下备好后把每一条、每个字的位置交进来（'geometry'），点开后的字就落在心迹页上它们真正的位置，最后说 'expand'，外面把这一页淡掉。
// 暗场还是纸上由地址上的 mode 定（跟着心迹页上选的那一种）。
if (new URLSearchParams(location.search).get('mode') === 'paper') document.body.classList.add('paper');
// 心脏是距离场拼出来的（心室、心耳、大血管、两条沟），字点撒在表面上（预先算好，见 model.js）；血管沿沟往下长。
// 反差：字点的调度是机器的（网格瞬移、扫描、故障、色散），红线是柔的。
window.__heartErrs = [];
addEventListener('error', e => window.__heartErrs.push({at: +performance.now().toFixed(0), msg: String(e.message), line: e.lineno}));
const post = (type, extra = {}) => { try { parent.postMessage({yimuOpening: type, ...extra}, '*'); } catch (error) { console.warn('[心脏开场] 消息没有发出', error); } };
let GEO = null;
// 第一次打开（这个浏览器里从没见过）：两只手底下慢慢显出一行小字，第一次点下去（指尖对上）时淡掉，之后不再出现
const HINT_KEY = 'qianmu:heart-hint:v1', hintNode = document.getElementById('op-hint');
let hintUp = false;
function showHint() {
    let seen = true;
    try { seen = localStorage.getItem(HINT_KEY) === 'seen'; localStorage.setItem(HINT_KEY, 'seen'); } catch { /* 记不下：这次照样显，下次也许还会显 */ seen = false; }
    if (seen || !hintNode) return;
    hintNode.hidden = false; hintUp = true;
    setTimeout(() => { if (hintUp) hintNode.classList.add('on'); }, 900);
}
function hideHint() {
    if (!hintUp) return;
    hintUp = false; hintNode.classList.add('off');
    setTimeout(() => { hintNode.hidden = true; }, 1300);
}
addEventListener('pointerup', hideHint, true);
function start(INPUT) {
'use strict';
const BOOT = performance.now();
const cvs = document.getElementById('c'), ctx = cvs.getContext('2d');
const query = new URLSearchParams(location.search);
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
// 12-08：先用随包带的本地子集（常用 3755 字＋墙上的字，fonts/），子集里没有的字再走 CDN、再回退本机字体
const HAND = '"QM WenKai","LXGW WenKai","Kaiti SC","STKaiti","KaiTi","Songti SC","Noto Serif SC",serif';
const MONO = 'ui-monospace,SFMono-Regular,Consolas,monospace';
// 墙与心脏用思源宋体；心迹页（与浮现的竖排）用霞鹜文楷。字飞进心迹时由宋体化成楷体。
const SERIF = '"Source Han Serif SC","Source Han Serif CN","QM Serif","Noto Serif SC","Noto Serif CJK SC","Songti SC","SimSun",serif';
const P = {gather: 1.6, link: 5.6, tight: 8.0, beat: 9.6, end: 10.6};
const SCAN = [1.9, 5.2];
// 紧：只闪三次，长短与长刺的快慢各不相同。[开始, 结束, 长出来的快慢]
const FLASHES = [[8.1, 8.56, 0.85], [8.78, 8.85, 3.2], [9.1, 9.35, 1.7]];
// 只用红与白（纸上是红与墨）两个色相，点缀色是它们的深浅：亮白、浅红、深红、灰烬。余烬是红往暖处走一点。
const PAL = {
    dark: {bg: [7, 8, 10], ink: [236, 232, 224], red: [232, 62, 56], frame: [236, 232, 224], ember: [255, 156, 110],
        tints: [[255, 248, 240], [246, 150, 140], [176, 36, 32], [118, 112, 106]]},
    paper: {bg: [241, 236, 226], ink: [29, 26, 23], red: [179, 38, 30], frame: [29, 26, 23], ember: [200, 84, 40],
        tints: [[12, 10, 9], [206, 120, 108], [128, 24, 20], [150, 142, 130]]},
};
// 心迹页的颜色（同素笺页的暗色与浅色两套），点下去以后整页慢慢过渡到这里。
const PAGE = {
    dark: {bg: [21, 19, 15], ink: [236, 229, 216], faint: [138, 130, 117], red: [226, 87, 76]},
    paper: {bg: [241, 236, 226], ink: [29, 26, 23], faint: [139, 132, 121], red: [179, 38, 30]},
};
// 和心迹页（素笺）一样跟着系统的明暗：暗色是暗场，浅色是纸上
let mode = query.get('mode') === 'paper' ? 'paper' : query.get('mode') === 'dark' ? 'dark' : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'paper';

// 字来自这个聊天：心间存照、心迹、私忆（每条最多 40 字，各取最近的几条）。心迹另带「谁 · 何时」，点开后排版用。
const clip = (value, n) => [...String(value || '').replace(/\s+/g, ' ').trim()].slice(0, n).join('');
const list = (items, n) => (Array.isArray(items) ? items : []).map(item => clip(item, 40)).filter(Boolean).slice(0, n);
// view：点开后落到心迹页的哪一栏（heart 心迹／diary 心间存照）；floats：浮现的字（firm 是存照，否则是还没凝定的印象）；
// thoughts／impressions：落到页上的那几条。心脏本身由这些字拼成。
const VIEW = INPUT.view === 'diary' ? 'diary' : 'heart';
const rows = items => (Array.isArray(items) ? items : []).filter(item => item?.say);
const FLOATS = rows(INPUT.floats).map(item => ({say: clip(item.say, 80), firm: item.firm !== false, red: item.red === true})).slice(0, 16);
const THOUGHTS = rows(INPUT.thoughts).slice(0, 4).map(item => ({say: String(item.say), about: clip(item.about, 12), when: clip(item.when, 16)}));
const SLIPS = rows(INPUT.impressions).slice(0, 4).map(item => ({say: String(item.say), about: clip(item.about, 20)}));
const DATA = {floats: FLOATS.map(f => f.say), landing: list((VIEW === 'diary' ? SLIPS : THOUGHTS).map(item => item.say), 8)};
if (!DATA.floats.length && !DATA.landing.length) DATA.landing.push('心迹');
const SOUL = [...DATA.landing, ...DATA.floats.map(s => clip(s, 40))];
const NOISE = '的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处队南给色光门即保治北造百规热领七海口东导器压志世金增争济阶油思术极交受联什认六共权收证改清己美再采转更单风切打白教速花带安场身车例真务具万每目至达走积示议声报斗完类八离华名确才科张信马节话米整空元况今集温传土许步群广石记需段研界拉林律叫且究观越织装影算低持音众书布复容儿须际商非验连断深难近千周委素技备半办青省列习响约支般史感劳便团往历市克何除消构府称太准精值号率族维划选标写存候毛亲快效斯院查江型眼王按格养易置派层片始却专状育厂京识适属圆包火住调满县局照参红细引听该铁价严';
const CODE = '01{}[]<>=+-*/#;:.$&|~^%_()!?@0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const soulText = SOUL.join('');
const CHARS = [...new Set([...soulText, ...NOISE, ...CODE])];
const CI = new Map(CHARS.map((c, i) => [c, i]));
const SOUL_IDX = [...soulText].map(c => CI.get(c));
const NOISE_IDX = [...NOISE, ...'0123456789'].map(c => CI.get(c));
const CODE_IDX = [...CODE].map(c => CI.get(c));
const DIGIT_IDX = [...'0123456789'].map(c => CI.get(c));
const isCode = new Set(CODE);
const hash = n => { n |= 0; n = Math.imul(n ^ (n >>> 16), 0x45d9f3b); n = Math.imul(n ^ (n >>> 16), 0x45d9f3b); n ^= n >>> 16; return (n >>> 0) / 4294967296; };
let seed = 7;
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
const smooth = v => { v = clamp(v); return v * v * (3 - 2 * v); };
const step = (a, b, x) => smooth((x - a) / (b - a));
const lerp = (a, b, u) => a + (b - a) * u;
const mix = (a, b, u) => [0, 1, 2].map(i => Math.round(lerp(a[i], b[i], u)));
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${clamp(a)})`;
const gauss = (x, c, w) => Math.exp(-(((x - c) / w) ** 2));
const easeOut = u => 1 - (1 - clamp(u)) ** 3;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
let runSeed = (Math.random() * 1e9) | 0;

// ── 心脏的形（y 朝上，x 朝看的人右手，z 朝看的人）──
// 心室：一个下端收尖的蛋形（心尖朝右下）加右心室往前鼓的一块；前室间沟、冠状沟是刻进去的两道浅沟。
// 心房与心耳在上面两侧；升主动脉从中间上去、弓向右后，弓上三根分支；肺动脉干在主动脉右前方，分成左右两支往后；
// 上腔静脉在左边竖着，下腔静脉在左后下方。管口是空的（切平、中间掏掉）。
const ell = (c, r, a = 0, taper = 0) => ({e: true, c, r, ca: Math.cos(a), sa: Math.sin(a), m: Math.min(...r), taper});
const tube = (pts, r0, r1 = r0, open = false) => ({e: false, pts, r0, r1, open});
const VENTRICLES = [ell([0.1, -0.22, -0.02], [0.62, 0.86, 0.56], 0.42, 0.6), ell([-0.16, -0.08, 0.2], [0.52, 0.64, 0.44], 0.3, 0.35)];
const UPPER = [
    ell([-0.5, 0.32, -0.02], [0.32, 0.36, 0.32]),            // 右心房
    ell([-0.3, 0.44, 0.3], [0.2, 0.12, 0.12], 0.55),         // 右心耳
    ell([0.3, 0.42, -0.34], [0.38, 0.26, 0.3]),              // 左心房
    ell([0.52, 0.38, 0.18], [0.17, 0.1, 0.1], -0.45),        // 左心耳
];
const VESSELS = [
    tube([[-0.06, 0.24, 0.0], [-0.05, 0.9, 0.02], [0.12, 1.12, -0.08], [0.4, 1.1, -0.2], [0.56, 0.86, -0.32], [0.6, 0.42, -0.42]], 0.17, 0.13),
    tube([[-0.02, 1.1, -0.04], [-0.06, 1.42, -0.04]], 0.065, 0.06, true),
    tube([[0.18, 1.16, -0.1], [0.2, 1.42, -0.12]], 0.052, 0.05, true),
    tube([[0.36, 1.14, -0.19], [0.42, 1.38, -0.21]], 0.05, 0.046, true),
    tube([[0.2, 0.18, 0.36], [0.26, 0.74, 0.3]], 0.155, 0.14),                 // 肺动脉干
    tube([[0.26, 0.74, 0.3], [0.5, 0.82, 0.12], [0.66, 0.8, -0.04]], 0.1, 0.09, true),
    tube([[0.26, 0.74, 0.3], [0.06, 0.86, 0.06], [-0.16, 0.86, -0.16]], 0.095, 0.085, true),
    tube([[-0.52, 0.46, -0.05], [-0.52, 1.18, -0.08]], 0.11, 0.105, true),     // 上腔静脉
    tube([[-0.42, 0.0, -0.32], [-0.46, -0.42, -0.36]], 0.1, 0.1, true),        // 下腔静脉
];
function sdPart(q, x, y, z) {
    if (q.e) {
        const dx = x - q.c[0], dy = y - q.c[1];
        const rx = dx * q.ca + dy * q.sa, ry = (-dx * q.sa + dy * q.ca) / q.r[1];
        const f = q.taper ? lerp(1 - q.taper, 1, step(-1.05, 0.35, ry)) : 1;
        return (Math.hypot(rx / (q.r[0] * f), ry, (z - q.c[2]) / (q.r[2] * f)) - 1) * q.m * f;
    }
    let best = Infinity;
    const n = q.pts.length - 1;
    for (let i = 0; i < n; i++) {
        const a = q.pts[i], b = q.pts[i + 1], bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2];
        const u = clamp(((x - a[0]) * bx + (y - a[1]) * by + (z - a[2]) * bz) / (bx * bx + by * by + bz * bz));
        const d = Math.hypot(x - a[0] - bx * u, y - a[1] - by * u, z - a[2] - bz * u) - lerp(q.r0, q.r1, (i + u) / n);
        if (d < best) best = d;
    }
    if (q.open) {   // 管口切平
        const a = q.pts[n - 1], b = q.pts[n], ax = unit(sub(b, a));
        best = Math.max(best, (x - b[0]) * ax[0] + (y - b[1]) * ax[1] + (z - b[2]) * ax[2]);
    }
    return best;
}
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const smax = (a, b, k) => -smin(-a, -b, k);
function sdMass(x, y, z) { return smin(sdPart(VENTRICLES[0], x, y, z), sdPart(VENTRICLES[1], x, y, z), 0.2); }
// 沟：在心室表面上取几个点连成管子，从心室里刻掉一道浅沟（血管主干就顺着沟走）。
let GROOVES = [];
function onMass(p) {
    for (let k = 0; k < 8; k++) {
        const d = sdMass(p[0], p[1], p[2]), e = 0.004;
        const g = unit([sdMass(p[0] + e, p[1], p[2]) - sdMass(p[0] - e, p[1], p[2]), sdMass(p[0], p[1] + e, p[2]) - sdMass(p[0], p[1] - e, p[2]), sdMass(p[0], p[1], p[2] + e) - sdMass(p[0], p[1], p[2] - e)]);
        p = [p[0] - g[0] * d, p[1] - g[1] * d, p[2] - g[2] * d];
    }
    return p;
}
const GUIDE_LAD = [[0.04, 0.24, 0.7], [0.1, -0.1, 0.72], [0.24, -0.5, 0.6], [0.4, -0.86, 0.34], [0.46, -1.06, 0.1]].map(onMass);
const GUIDE_SULCUS = [[-0.66, 0.2, 0.3], [-0.36, 0.3, 0.52], [0.04, 0.34, 0.62], [0.4, 0.28, 0.5], [0.7, 0.12, 0.24]].map(onMass);
GROOVES = [tube(GUIDE_LAD, 0.05, 0.035), tube(GUIDE_SULCUS, 0.05)];
function sdf(x, y, z) {
    let d = sdMass(x, y, z);
    for (const g of GROOVES) d = smax(d, -(sdPart(g, x, y, z) + 0.012), 0.05);
    for (const q of UPPER) d = smin(d, sdPart(q, x, y, z), 0.14);
    for (const q of VESSELS) d = smin(d, sdPart(q, x, y, z), 0.07);
    return d;
}
function normal(x, y, z) {
    const e = 0.004;
    return unit([sdf(x + e, y, z) - sdf(x - e, y, z), sdf(x, y + e, z) - sdf(x, y - e, z), sdf(x, y, z + e) - sdf(x, y, z - e)]);
}
// 管口中间是空的：切平的那一面上、离中心不到七成半径的点不要。
function inHole(x, y, z) {
    for (const q of VESSELS) {
        if (!q.open) continue;
        const n = q.pts.length - 1, a = q.pts[n - 1], b = q.pts[n], ax = unit(sub(b, a)), v = [x - b[0], y - b[1], z - b[2]], along = dot(v, ax);
        if (Math.abs(along) < 0.025 && Math.hypot(v[0] - ax[0] * along, v[1] - ax[1] * along, v[2] - ax[2] * along) < q.r1 * 0.72) return true;
    }
    return false;
}

// ── 血管：从主动脉最上面那根分支的管口（红线接进来的地方）贴着表面往下长，到心室上方分成三根主干，各朝心脏的左侧、心尖、右侧，
// 主干上偶尔分出细支；s 是离入口的距离。长好的血管预先存在 model.js 里。──
// 红线接进来的点＝血管主干的起点（主动脉最上面那根分支管口的前沿），线和血管在这里接上。
const ENTRY = [-0.06, 1.37, 0.03];
// ── 建模：点、法线、遮蔽、每个点写哪个字；血管。坐标归一到高 2（中心在原点）──
const small = Math.min(innerWidth, innerHeight) < 600;
// 表面上的点（彼此隔开一点，每点带法线与凹处遮蔽）：短边不到 600 的屏用少一些的那份
const MODEL = window.HEART_MODEL, MP = MODEL[small ? 'small' : 'large'];
const raw = (() => {
    const bin = atob(MP.pts), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const a = new Int16Array(bytes.buffer), out = [];
    for (let i = 0; i < MP.n; i++) { const o = i * 7; out.push([a[o] / 20000, a[o + 1] / 20000, a[o + 2] / 20000, a[o + 3] / 32000, a[o + 4] / 32000, a[o + 5] / 32000, a[o + 6] / 32000]); }
    return out;
})(), N = raw.length;
const box = raw.reduce((b, p) => [Math.min(b[0], p[0]), Math.max(b[1], p[0]), Math.min(b[2], p[1]), Math.max(b[3], p[1]), Math.min(b[4], p[2]), Math.max(b[5], p[2])],
    [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity]);
const C0 = [(box[0] + box[1]) / 2, (box[2] + box[3]) / 2, (box[4] + box[5]) / 2], K0 = 2 / (box[3] - box[2]);
const norm3 = (x, y, z) => [(x - C0[0]) * K0, (y - C0[1]) * K0, (z - C0[2]) * K0];
const HX = new Float32Array(N), HY = new Float32Array(N), HZ = new Float32Array(N), NX = new Float32Array(N), NY = new Float32Array(N), NZ = new Float32Array(N);
const AO = new Float32Array(N), GL = new Uint16Array(N), RED = new Uint8Array(N);
raw.forEach((p, i) => {
    [HX[i], HY[i], HZ[i]] = norm3(p[0], p[1], p[2]);
    NX[i] = p[3]; NY[i] = p[4]; NZ[i] = p[5]; AO[i] = p[6];
    GL[i] = SOUL_IDX[i % SOUL_IDX.length];
    RED[i] = hash(i * 131 + 7) > 0.95 ? 1 : 0;
});
const grown = {veins: MODEL.veins, maxS: MODEL.maxS}, MAXS = grown.maxS;
const VEINS = grown.veins.map(v => {
    const pts = new Float32Array(v.pts.length);
    for (let j = 0; j < v.pts.length; j += 3) [pts[j], pts[j + 1], pts[j + 2]] = norm3(v.pts[j], v.pts[j + 1], v.pts[j + 2]);
    return {pts, dp: Float32Array.from(pts), raw: v.pts, s: Float32Array.from(v.s), w: v.w, forked: v.forked};
});
const ENTRY_N = norm3(...ENTRY);
// ── 搏动：不是整体缩放，是一块肌肉在收放 ──
// 一个心动周期 1.05 秒，对齐心跳素材（重拍约 0.07 秒、轻拍约 0.39 秒）：
// · 心室收缩从心室中间往外一圈圈传开（离中心越远越晚）：横向收、心底往心尖拉（长轴缩短），心尖与心底反向拧一点；
//   刚收的那一下（等容期）先略鼓圆；心尖随收缩往前顶一下，比心室本身晚半拍（次级运动）。
// · 轻拍之后快速舒张，回弹略过头再落定（快速充盈）；周期末心房收一下，心室再被灌满一点。
// · 心房与心室反相：心室收时心房充盈鼓起、又被心底往下带；心房、大血管都比心室晚一拍。
// · 每一拍起落，组织有一小阵很快衰减的颤，同样由中间往外传。
// · 主动脉、肺动脉、上下腔静脉几乎不动：只在射血时管壁随压力微微一鼓（由根部往上传），根部被心底轻轻带一点。
const CYCLE = 1.05;
// 关键帧连成一条周期曲线（三次插值），按毫秒列表，逐帧查表
function loopCurve(keys) {
    const n = keys.length, X = k => keys[((k % n) + n) % n][0] + Math.floor(k / n) * CYCLE, Y = k => keys[((k % n) + n) % n][1];
    const tab = new Float32Array(1051);
    for (let q = 0; q <= 1050; q++) {
        const f = q / 1000;
        let k = 0;
        while (k < n - 1 && keys[k + 1][0] <= f) k++;
        const x0 = X(k), x1 = X(k + 1), y0 = Y(k), y1 = Y(k + 1), h = x1 - x0;
        const m0 = (y1 - Y(k - 1)) / (x1 - X(k - 1)), m1 = (Y(k + 2) - y0) / (X(k + 2) - x0), u = (f - x0) / h, u2 = u * u, u3 = u2 * u;
        tab[q] = (2 * u3 - 3 * u2 + 1) * y0 + (u3 - 2 * u2 + u) * h * m0 + (3 * u2 - 2 * u3) * y1 + (u3 - u2) * h * m1;
    }
    return tab;
}
const tabAt = (tab, f) => { f = (((f % CYCLE) + CYCLE) % CYCLE) * 1000; const q = Math.min(1049, f | 0); return tab[q] + (tab[q + 1] - tab[q]) * (f - q); };
// 心室收缩量（1＝收到最紧，负的＝被灌得比平时满）
const BEAT_V = loopCurve([[0, -0.06], [0.02, -0.07], [0.08, 0.4], [0.18, 0.85], [0.3, 1], [0.37, 0.93], [0.46, 0.3], [0.54, -0.1], [0.66, -0.03], [0.84, 0], [0.93, -0.1], [1, -0.07]]);
// 心房收缩量（周期末收；心室收的时候它在充盈，是负的）
const BEAT_A = loopCurve([[0, 0.45], [0.07, 0], [0.2, -0.35], [0.36, -0.55], [0.48, -0.15], [0.7, -0.05], [0.84, 0], [0.92, 0.85], [0.98, 0.8]]);
// 大血管里的压力（射血时起、轻拍处一个小回弹、再慢慢落）
const BEAT_P = loopCurve([[0, 0], [0.06, 0.03], [0.16, 0.8], [0.24, 0.95], [0.35, 0.57], [0.38, 0.5], [0.41, 0.63], [0.55, 0.3], [0.8, 0.07], [1, 0]]);
// 组织的颤：三处起落各弹一下，11 赫兹、0.07 秒衰减
const BEAT_J = (() => {
    const tab = new Float32Array(1051);
    for (let q = 0; q <= 1050; q++) {
        const f = q / 1000;
        for (const [t0, A] of [[0.03, 1], [0.36, 0.55], [0.92, 0.2]]) for (const g of [f - t0, f - t0 + CYCLE]) if (g >= 0) tab[q] += A * Math.exp(-g / 0.07) * Math.sin(2 * Math.PI * 11 * g);
    }
    return tab;
})();
// 心室的长轴（指向心底）：与心室那个蛋形的倾斜一致
const BL = unit([-Math.sin(0.42), Math.cos(0.42), 0]);
const toRaw = (x, y, z) => [x / K0 + C0[0], y / K0 + C0[1], z / K0 + C0[2]];
const UPC = UPPER.map(q => norm3(...q.c));
// 每个点属于心室、心房还是大血管（按离各部分的远近柔和地分），以及它离心室中心多远（决定晚多少）
function beatDesc(pos, nrm) {
    const M = pos.length / 3, D = {M, wv: new Float32Array(M), wu: new Float32Array(M), ws: new Float32Array(M), root: new Float32Array(M), dly: new Float32Array(M),
        up: new Uint8Array(M), n: nrm || new Float32Array(M * 3), gl: new Float32Array(M), ct: new Float32Array(M)};
    for (let i = 0; i < M; i++) {
        const r = toRaw(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]), dv = sdMass(...r);
        let du = Infinity, ds = Infinity;
        UPPER.forEach((q, k) => { const d = sdPart(q, ...r); if (d < du) { du = d; D.up[i] = k; } });
        for (const q of VESSELS) ds = Math.min(ds, sdPart(q, ...r));
        const ev = Math.exp(-Math.max(0, dv) / 0.05), eu = Math.exp(-Math.max(0, du) / 0.05), es = Math.exp(-Math.max(0, ds) / 0.05), sum = ev + eu + es;
        D.wv[i] = ev / sum; D.wu[i] = eu / sum; D.ws[i] = es / sum;
        D.root[i] = Math.exp(-Math.max(0, Math.min(dv, du)) / 0.2);
        if (!nrm) [D.n[i * 3], D.n[i * 3 + 1], D.n[i * 3 + 2]] = normal(...r);
    }
    return D;
}
const PTS0 = new Float32Array(N * 3), NRM0 = new Float32Array(N * 3);
for (let i = 0; i < N; i++) { PTS0[i * 3] = HX[i]; PTS0[i * 3 + 1] = HY[i]; PTS0[i * 3 + 2] = HZ[i]; NRM0[i * 3] = NX[i]; NRM0[i * 3 + 1] = NY[i]; NRM0[i * 3 + 2] = NZ[i]; }
const BD = beatDesc(PTS0, NRM0);
// 心室中心与长轴上心尖、心底的位置取自心室上的点
const BEAT_GEO = (() => {
    let cx = 0, cy = 0, cz = 0, n = 0;
    for (let i = 0; i < N; i++) if (BD.wv[i] > 0.7) { cx += HX[i]; cy += HY[i]; cz += HZ[i]; n++; }
    const C = [cx / n, cy / n, cz / n];
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < N; i++) if (BD.wv[i] > 0.7) { const a = (HX[i] - C[0]) * BL[0] + (HY[i] - C[1]) * BL[1] + (HZ[i] - C[2]) * BL[2]; lo = Math.min(lo, a); hi = Math.max(hi, a); }
    return {C, apex: lo, base: hi};
})();
const setDelay = (D, pos) => { for (let i = 0; i < D.M; i++) D.dly[i] = 0.1 * Math.hypot(pos[i * 3] - BEAT_GEO.C[0], pos[i * 3 + 1] - BEAT_GEO.C[1], pos[i * 3 + 2] - BEAT_GEO.C[2]) + 0.04 * D.wu[i] + 0.06 * D.ws[i]; };
setDelay(BD, PTS0);
for (const v of VEINS) { v.D = beatDesc(v.pts, null); setDelay(v.D, v.pts); }
// 各项幅度（单位：心脏高度的一半）
// 唤醒的节拍（用户 12-08）：第一下之后，世界安静下来、停滞一会儿；第二下来了，第三下的间隔再短一些，然后醒过来，按 1.05 秒稳定地跳。
// BEAT_GAPS 是第 1→2、2→3 下之间的秒数，之后都是 CYCLE。
const BEAT_GAPS = [2.6, 1.45];
// x：第一下之后过了几秒 → [第几下, 这一下从几秒起, 这一下到下一下隔几秒]
function beatIndex(x) {
    let s = 0;
    for (let k = 0; k < BEAT_GAPS.length; k++) {
        if (x < s + BEAT_GAPS[k]) return [k, s, BEAT_GAPS[k]];
        s += BEAT_GAPS[k];
    }
    const n = Math.floor((x - s) / CYCLE);
    return [BEAT_GAPS.length + n, s + n * CYCLE, CYCLE];
}
const beatStart = k => { let s = 0; for (let i = 0; i < k; i++) s += BEAT_GAPS[i] ?? CYCLE; return s; };
// 醒过来的时刻（第三下）：故障、烧口、浮字、背景声都等到这之后才回来，停滞那段里世界是静的
const AWAKE_T = P.beat + beatStart(BEAT_GAPS.length);
// 停滞时画面也一起停住：第一下之后背景（墙上的字换、标注框、心脏的慢转）在 0.4 秒内慢到 8%，墙略暗；醒过来前后 1.4 秒里再恢复。
// worldT 是这些背景动画用的时间：由 t 直接算出来（不靠逐帧累加），拖进度条、快进都对得上。
const STILL = {a0: P.beat + 0.05, in: 0.4, b0: AWAKE_T - 0.2, out: 1.4, slow: 0.92};
const stillAt = time => step(STILL.a0, STILL.a0 + STILL.in, time) * (1 - step(STILL.b0, STILL.b0 + STILL.out, time));
// 缓入缓出那一截的积分：∫smooth = u³ − u⁴/2
const smoothInt = u => { u = clamp(u); return u * u * u - u * u * u * u / 2; };
function worldT(time) {
    if (reduce || time <= STILL.a0) return time;
    const up = STILL.in * smoothInt((time - STILL.a0) / STILL.in), mid = Math.max(0, Math.min(time, STILL.b0) - STILL.a0 - STILL.in);
    const u = clamp((time - STILL.b0) / STILL.out), down = time > STILL.b0 ? STILL.out * (u - smoothInt(u)) : 0;
    return time - STILL.slow * (up + mid + down);
}
// 把真实的秒数换成心动周期里的时间：间隔长的那几下，一拍放完舒张后停在静息处，等到下一下前才接着放周期末心房收的那一截
const BEAT_REST = 0.84;
function cardiac(x) {
    if (x < 0) return x;
    const [k, s, g] = beatIndex(x), u = x - s, e = g - CYCLE;
    return k * CYCLE + (u < BEAT_REST ? u : u < BEAT_REST + e ? BEAT_REST : u - e);
}
// 头几下各拍的力度，第四下起稳定；相邻两拍在前一拍末尾（心房收的那一下属于下一拍）渐变过去。tau 是心动周期里的时间。
// 12-08：第一下是最响、带回响的那一声，画面也要跟得上：第一下明显（像被电了一下），停滞后第二下弱、第三下起来，再稳定
const WAKE = [0.8, 0.55, 0.85, 1];
function wakeAt(tau) {
    if (tau < 0) return WAKE[0];
    const x = tau / CYCLE, k = Math.floor(x), a = WAKE[Math.min(k, 3)], b = WAKE[Math.min(k + 1, 3)];
    return a === b ? a : lerp(a, b, smooth((x - k - 0.85) / 0.15));
}
const BK = {rad: 0.06, len: 0.05, twist: 0.09, isoR: 0.015, isoL: 0.02, tilt: 0.035, atr: 0.06, atrDrag: 0.5, swell: 0.006, drag: 0.2, jig: 0.012};
// bt：开始跳以后过了多少秒（没在跳就是负的）；把 src 里的点形变后写进 dst，每点的亮度起伏写进 D.gl、收缩量写进 D.ct
function deformBeat(src, dst, D, bt) {
    const {C, apex, base} = BEAT_GEO, span = base - apex, [L0, L1, L2] = BL;
    for (let i = 0; i < D.M; i++) {
        const j = i * 3, x = src[j], y = src[j + 1], z = src[j + 2], tau = cardiac(bt - D.dly[i]);
        if (bt < 0 || tau <= 0) { dst[j] = x; dst[j + 1] = y; dst[j + 2] = z; D.gl[i] = 0; D.ct[i] = 0; continue; }
        const env = (tau < 0.15 ? smooth(tau / 0.15) : 1) * wakeAt(tau), f = tau % CYCLE;
        const c = tabAt(BEAT_V, tau) * env, iso = gauss(f, 0.03, 0.025) * env, ac = tabAt(BEAT_A, tau) * env, ap = tabAt(BEAT_P, tau) * env, jg = tabAt(BEAT_J, tau) * env;
        const lag = tabAt(BEAT_V, tau - 0.06) * env;
        const vx = x - C[0], vy = y - C[1], vz = z - C[2], a = vx * L0 + vy * L1 + vz * L2, rx = vx - a * L0, ry = vy - a * L1, rz = vz - a * L2;
        const u = clamp((a - apex) / span), th = BK.twist * c * (0.5 - u), cs = Math.cos(th), sn = Math.sin(th), kr = 1 - BK.rad * c + BK.isoR * iso;
        // 绕长轴拧：r' = r·cos + (L×r)·sin
        const qx = (rx * cs + (L1 * rz - L2 * ry) * sn) * kr, qy = (ry * cs + (L2 * rx - L0 * rz) * sn) * kr, qz = (rz * cs + (L0 * ry - L1 * rx) * sn) * kr;
        const shorten = BK.len * c + BK.isoL * iso, a2 = apex + (a - apex) * (1 - shorten), drop = span * shorten;
        // 心尖往前顶一下（朝看的人），离心底越远动得越多
        const tl = BK.tilt * lag * (1 - u);
        const dvx = C[0] + L0 * a2 + qx - x, dvy = C[1] + L1 * a2 + qy - y, dvz = C[2] + L2 * a2 + qz - z + tl;
        // 心房：各自绕自己的中心收放，再被心底往下带
        const U = UPC[D.up[i]], ks = -BK.atr * ac;
        const ad = drop * BK.atrDrag, dux = (x - U[0]) * ks - L0 * ad, duy = (y - U[1]) * ks - L1 * ad, duz = (z - U[2]) * ks - L2 * ad;
        // 大血管：管壁随压力沿法线微鼓，根部被心底带一点
        const sw = BK.swell * ap, dg = drop * BK.drag * D.root[i];
        const dsx = D.n[j] * sw - L0 * dg, dsy = D.n[j + 1] * sw - L1 * dg, dsz = D.n[j + 2] * sw - L2 * dg;
        // 颤：沿离心室中心的方向
        // 第一下的颤更重一些：整块肌肉被激了一下
        const dl = Math.hypot(vx, vy, vz) || 1, jk = BK.jig * jg * (tau < CYCLE ? 1.8 : 1) * (D.wv[i] + 0.6 * D.wu[i] + 0.25 * D.ws[i]) / dl;
        const wv = D.wv[i], wu = D.wu[i], ws = D.ws[i];
        dst[j] = x + wv * dvx + wu * dux + ws * dsx + vx * jk;
        dst[j + 1] = y + wv * dvy + wu * duy + ws * dsy + vy * jk;
        dst[j + 2] = z + wv * dvz + wu * duz + ws * dsz + vz * jk;
        D.gl[i] = (gauss(f, 0.05, 0.09) + 0.6 * gauss(f, 0.37, 0.08)) * env;
        D.ct[i] = c * wv;
    }
}
const PTS1 = new Float32Array(N * 3);
// 红线接进来的入口跟着形变后的血管主干起点走（在大血管上，几乎不动）
const TRUNK = VEINS.find(v => v.s[0] === 0);
const entryScreen = () => TRUNK ? project(TRUNK.dp[0], TRUNK.dp[1], TRUNK.dp[2]) : project(ENTRY_N[0], ENTRY_N[1], ENTRY_N[2]);
// ── 字形图集：每个字先画进一张图，逐帧只贴图。墨色、红色与四种点缀色各一张 ──
let W = 0, H = 0, DPR = 1, atlas = null;
const tmp = document.createElement('canvas'), tctx = tmp.getContext('2d');
function buildAtlas() {
    const px = Math.ceil(17 * DPR), cell = Math.ceil(px * 1.2), cols = 32, rows = Math.ceil(CHARS.length / cols), pal = PAL[mode];
    const make = rgb => {
        const c = document.createElement('canvas');
        c.width = cols * cell; c.height = rows * cell;
        const g = c.getContext('2d');
        g.fillStyle = `rgb(${rgb})`; g.textAlign = 'center'; g.textBaseline = 'middle';
        CHARS.forEach((ch, i) => {
            g.font = isCode.has(ch) ? `${Math.round(px * 0.86)}px ${MONO}` : `${px}px ${SERIF}`;
            g.fillText(ch, (i % cols + 0.5) * cell, (Math.floor(i / cols) + 0.55) * cell);
        });
        return c;
    };
    atlas = {ink: make(pal.ink), red: make(pal.red), ember: make(pal.ember), tints: pal.tints.map(make), cell, cols};
}
function glyph(img, i, x, y, size, a) {
    if (a < 0.015 || size < 1) return;
    const {cell, cols} = atlas, sz = size * 1.2;
    ctx.globalAlpha = a > 1 ? 1 : a;
    ctx.drawImage(img, (i % cols) * cell, Math.floor(i / cols) * cell, cell, cell, x - sz / 2, y - sz / 2, sz, sz);
}

// ── 版面：画框、心脏大小、墙格；每个字什么时候从墙上亮起、什么时候被调度过去 ──
let FW = 0, FH = 0, FCX = 0, FCY = 0, S = 0, GS = 0, CW = 18, COLS = 0, ROWS = 0, WH = new Float32Array(0);
const SX = new Float32Array(N), SY = new Float32Array(N), AR = new Float32Array(N), TR = new Float32Array(N);
function layout() {
    W = innerWidth; H = innerHeight; DPR = Math.min(2, devicePixelRatio || 1);
    cvs.width = Math.round(W * DPR); cvs.height = Math.round(H * DPR);
    tmp.width = cvs.width; tmp.height = Math.ceil(40 * DPR);
    // 竖屏手机上心脏与画框收小一些；宽屏照旧。
    FW = Math.min(W - 56, small ? 340 : 400) * (H > W * 1.25 ? 0.86 : 1); FH = FW * 1.16; FCX = W / 2; FCY = H * 0.45;
    S = FH * 0.56; GS = S * 0.048;
    CW = small ? 17 : 19; COLS = Math.ceil(W / CW); ROWS = Math.ceil(H / CW);
    WH = Float32Array.from({length: COLS * ROWS}, (_, i) => hash(i * 2654435761));
    layoutWall();
    siteMemo.clear();
    for (let i = 0; i < N; i++) {
        // 从整面墙的任一格出发；扫描线扫到它那一层时到位。
        SX[i] = (Math.floor(hash(i * 17 + 1) * COLS) + 0.5) * CW; SY[i] = (Math.floor(hash(i * 17 + 2) * ROWS) + 0.5) * CW;
        AR[i] = SCAN[0] + clamp((1 - HY[i]) / 2) * (SCAN[1] - SCAN[0]) + (hash(i * 17 + 3) - 0.5) * 0.16;
        TR[i] = 0.16 + hash(i * 17 + 4) * 0.2;
    }
    buildAtlas();
    layoutHands();
}

// ── 墙：满屏的字，字号有大有小，各格按自己的快慢换字，偶尔一格亮一下。
// 坍塌像纸页被烧：一处处不规则地烧开（边缘是一圈余烬、外面一圈焦字），灰烬往上飘；过一阵又一格格补回来（补的时候先闪成代码）。──
const vnoise = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), u = smooth(x - xi), v = smooth(y - yi), h = (a, b) => hash(a * 374761393 + b * 668265263);
    return lerp(lerp(h(xi, yi), h(xi + 1, yi), u), lerp(h(xi, yi + 1), h(xi + 1, yi + 1), u), v);
};
const fbm = (x, y) => vnoise(x, y) * 0.6 + vnoise(x * 2.1 + 5.3, y * 2.1 + 1.7) * 0.28 + vnoise(x * 4.3 + 9.1, y * 4.3 + 3.3) * 0.12;
let WS = new Float32Array(0), WA = new Float32Array(0), WJX = new Float32Array(0), WJY = new Float32Array(0), NA = new Float32Array(0), NB = new Float32Array(0);
function layoutWall() {
    const n = COLS * ROWS;
    WS = new Float32Array(n); WA = new Float32Array(n); WJX = new Float32Array(n); WJY = new Float32Array(n); NA = new Float32Array(n); NB = new Float32Array(n);
    for (let k = 0; k < n; k++) {
        const r = hash(k * 7919 + 3), col = k % COLS, row = Math.floor(k / COLS);
        if (r < 0.06) { WS[k] = 1.75; WA[k] = 0.5; } else if (r < 0.24) { WS[k] = 0.58; WA[k] = 1.1; WJX[k] = (hash(k * 31) - 0.5) * CW * 0.5; WJY[k] = (hash(k * 37) - 0.5) * CW * 0.5; }
        else { WS[k] = 0.9 + hash(k * 13) * 0.16; WA[k] = 1; }
        NA[k] = fbm(col * 0.32, row * 0.32); NB[k] = fbm(col * 0.27 + 40, row * 0.27 + 17);
    }
}
// 烧：心跳起来以后每 1.9 秒可能起一处，先慢慢烧开，停一会儿，再一格格补回来。口子之间互不叠：新起的一处避开还在的那些。
const BURN = {span: 1.9, grow: 3.4, hold: 4.8, life: 6.4};
const growAt = age => age > BURN.hold ? 1 - smooth((age - BURN.hold) / (BURN.life - BURN.hold)) : easeOut(age / BURN.grow);
const siteMemo = new Map();
function siteAt(b) {
    if (b < 0) return null;
    if (siteMemo.has(b)) return siteMemo.get(b);
    // 第一次心跳以后才开始烧：第一处紧跟着第一下心跳，之后随机。
    // 12-08：改为醒过来以后才开始烧（第一下之后那段停滞里不烧）
    const first = Math.floor((AWAKE_T + 0.3) / BURN.span), h = q => hash(b * 101 + q * 7 + runSeed), R = 50 + h(5) * 90;
    const t0 = Math.max(AWAKE_T + 0.3, b * BURN.span + h(1) * BURN.span * 0.6);
    let site = null;
    if (b >= first && (b === first || h(2) < 0.45)) for (let tr = 0; tr < 12 && !site; tr++) {
        const x = hash(b * 131 + tr * 17 + runSeed) * W, y = hash(b * 137 + tr * 19 + runSeed) * H;
        // 不烧在心脏后面（口子的边会从心脏里透出来，和血管混在一起）。
        let ok = ((x - FCX) / (FW * 0.5 + R * 0.4)) ** 2 + ((y - FCY) / (FH * 0.5 + R * 0.4)) ** 2 > 1;
        for (let k = 1; k <= Math.ceil(BURN.life / BURN.span) + 1 && ok; k++) {
            const o = siteAt(b - k);
            if (o && o.t0 + BURN.life > t0 && Math.hypot(o.x - x, o.y - y) < (o.R + R) * 1.6 + 12) ok = false;
        }
        if (ok) site = {id: b % 97, t0, x, y, R};
    }
    siteMemo.set(b, site);
    return site;
}
function burnSites() {
    const out = [], b1 = Math.floor(t / BURN.span);
    for (let b = b1 - Math.ceil(BURN.life / BURN.span) - 1; b <= b1; b++) {
        const s = siteAt(b);
        if (!s) continue;
        const age = t - s.t0;
        if (age < 0 || age > BURN.life) continue;
        out.push({...s, age, refill: age > BURN.hold, g: growAt(age)});
    }
    return out;
}
// 烧开的口子：半径随方向起伏（大起伏加细碎的毛边），所以每个口子形状都不一样。
function burnR(s, cx, sy, g = s.g) {
    return s.R * g * (1 + (fbm(cx * 1.4 + s.id * 3.1, sy * 1.4 + s.id * 1.7) - 0.5) * 1.0 + (vnoise(cx * 7 + s.id * 5.3, sy * 7 + s.id * 2.9) - 0.5) * 0.16);
}
const EDGE_N = 128;
function burnOutline(s) {
    const pts = [];
    for (let k = 0; k < EDGE_N; k++) {
        const th = k / EDGE_N * Math.PI * 2, cx = Math.cos(th), sy = Math.sin(th), r = burnR(s, cx, sy) + (vnoise(cx * 16 + s.id, sy * 16) - 0.5) * 3;
        pts.push([s.x + cx * r, s.y + sy * r, cx, sy]);
    }
    return pts;
}
function drawWall(c) {
    let a = t < P.gather ? smooth(t / 1.0) * 0.3 : lerp(0.3, 0.1, step(P.gather, P.gather + 3.0, t));
    // 两只手那一层底下，墙已经很淡地静静铺着；开场以后接着从这个亮度往上走
    if (pre) preWall = 0.07 * smooth(preT / 1.5);
    if (t < P.gather) a = Math.max(a, preWall);
    if (mode === 'paper') a *= 0.78;
    // 手机屏小、字格也小：墙整体提亮一些（两只手时约 0.07 → 0.1，心脏出来后约 0.1 → 0.14），不然看着发虚
    if (small) a *= 1.4;
    if (c >= 0) a *= 1 - smooth(c / 1.4);
    if (a < 0.01) return;
    const dark = mode === 'dark', size0 = CW * 0.72, sites = reduce ? [] : burnSites().filter(s => s.g > 0.02), pal = PAL[mode];
    // 烧口不跟着墙一起变淡（墙退到很淡时口子仍清楚），只在聚完后略收一点、点下去后随整页退掉。
    const fade = (t < P.gather ? smooth(t / 1.0) : lerp(1, 0.75, step(P.gather, P.gather + 3.0, t))) * (c >= 0 ? 1 - smooth(c / 1.4) : 1);
    const wt = worldT(t);
    if (c < 0) a *= 1 - 0.3 * stillAt(t);
    const outlines = sites.map(burnOutline), path = pts => { ctx.beginPath(); pts.forEach((p, k) => k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); };
    // 口子外一圈焦痕，口子里是底下那一层（暗的），先铺好。
    sites.forEach((s, n) => {
        if (s.refill) return;
        ctx.save(); path(outlines[n]);
        ctx.globalAlpha = (dark ? 0.06 : 0.16) * fade; ctx.strokeStyle = dark ? rgba(pal.red, 1) : 'rgb(150,100,56)'; ctx.lineWidth = dark ? 8 : 10;
        ctx.filter = dark ? 'blur(3px)' : 'blur(4px)'; ctx.stroke(); ctx.filter = 'none';
        ctx.restore();
    });
    sites.forEach((s, n) => { path(outlines[n]); ctx.globalAlpha = (dark ? 0.6 : 0.85) * fade * (s.refill ? s.g : 1); ctx.fillStyle = dark ? 'rgb(3,3,4)' : 'rgb(226,219,206)'; ctx.fill(); });
    const gg = preGlow(), gm = HAND_TIPS ? HAND_TIPS.m : [0, 0], gr = Math.max(36, Math.min(W, H) * 0.075);
    for (let r = 0; r < ROWS; r++) for (let col = 0; col < COLS; col++) {
        const k = r * COLS + col, h = WH[k], x = (col + 0.5) * CW + WJX[k], y = (r + 0.5) * CW + WJY[k];
        const st = reduce ? 0 : Math.floor(wt * (0.5 + h * 2.2) + h * 10), ch = NOISE_IDX[(hash(k * 977 + st * 131) * NOISE_IDX.length) | 0], f = hash(k * 13 + st), size = size0 * WS[k];
        // 离最近的口子边缘还有多远（负的是在口子里）
        let edge = 1e9, site = null;
        for (const s of sites) {
            const dx = x - s.x, dy = y - s.y, reach = s.R * s.g * 1.7 + 20;
            if (Math.abs(dx) > reach || Math.abs(dy) > reach) continue;
            const d = Math.hypot(dx, dy) || 1, e = d - burnR(s, dx / d, dy / d);
            if (e < edge) { edge = e; site = s; }
        }
        if (site) {
            // 口子里露出底层：一格格数字与字母的代码，慢慢在变。
            if (edge < -3) {
                const cd = CODE_IDX[(hash(k * 7 + Math.floor(wt * (0.8 + h * 1.6))) * CODE_IDX.length) | 0];
                glyph(dark ? atlas.red : atlas.tints[3], cd, (col + 0.5) * CW, (r + 0.5) * CW, CW * 0.6, (dark ? 0.36 : 0.5) * fade * (0.5 + 0.5 * h));
                continue;
            }
            if (edge < 0) continue;
            if (site.refill && edge < CW) { glyph(hash(k + Math.floor(t * 24)) > 0.5 ? atlas.tints[0] : atlas.red, CODE_IDX[(hash(k * 3 + Math.floor(t * 18)) * CODE_IDX.length) | 0], x, y, size * 0.88, a * 2.4); continue; }
            if (edge < 20) { const u = edge / 20; glyph(dark ? atlas.tints[3] : atlas.tints[2], ch, x, y + (1 - u) * 1.5, size * (0.86 + 0.14 * u), a * (dark ? 1.4 : 1.2) * WA[k]); continue; }
        }
        // 两只手指尖之间：那一小片背景字换成代码、由里往外渐亮（代替另加的柔光）
        if (gg > 0) {
            const gx = x - gm[0], gy = y - gm[1], q = gg * Math.exp(-(gx * gx + gy * gy) / (gr * gr));
            if (q > 0.05) {
                const cd = CODE_IDX[(hash(k * 7 + Math.floor(preT * (1.5 + h * 3))) * CODE_IDX.length) | 0];
                glyph(dark ? (q > 0.6 && h > 0.4 ? atlas.tints[0] : hash(k * 3) < q * 0.2 ? atlas.red : atlas.ink) : (hash(k * 3) < q * 0.17 ? atlas.red : atlas.ink), cd, x, y, size * 0.95, a + q * (dark ? 0.85 : 0.7));
                continue;
            }
        }
        // 对上时的涟漪荡过：这几格往外轻推、变大一点、提亮，荡得厉害的换成代码
        if (pre && touchAt >= 0) {
            const rp = preRipple(x, y);
            if (rp > 0.04) {
                const dx = x - gm[0], dy = y - gm[1], dd = Math.hypot(dx, dy) || 1;
                glyph(rp > 0.45 ? (dark ? atlas.tints[0] : atlas.red) : atlas.ink, rp > 0.45 ? CODE_IDX[(hash(k * 5 + Math.floor(preT * 10)) * CODE_IDX.length) | 0] : ch,
                    x + dx / dd * rp * 5, y + dy / dd * rp * 5, size * (1 + 0.15 * rp), a + rp * (dark ? 0.32 : 0.26));
                continue;
            }
        }
        if (f > 0.978) glyph(atlas.tints[(f * 1000 | 0) % 3], ch, x, y, size, a * 2.2 * WA[k]);
        else glyph(atlas.ink, ch, x, y, size, a * (0.3 + 0.7 * h) * WA[k] * (f > 0.962 ? 1.8 : 1));
    }
    // 口子的边：粗细不匀的一圈，烧得旺的地方粗、亮、发白，还有几团火头；暗场发光。纸上是焦褐的边，正在烧的地方带一线火色。
    // 补回来的时候边变成一圈虚线、慢慢收拢。
    sites.forEach((s, n) => {
        const pts = outlines[n];
        ctx.save(); ctx.lineCap = 'round';
        if (s.refill) {
            path(pts); ctx.setLineDash([2, 4]); ctx.globalAlpha = 0.45 * fade * s.g; ctx.strokeStyle = rgba(pal.tints[dark ? 0 : 3], 1); ctx.lineWidth = 1; ctx.stroke(); ctx.restore();
            return;
        }
        const live = 1 - step(2.6, BURN.hold, s.age) * 0.7, flick = Math.floor(t * 10);
        ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over';
        if (dark) { path(pts); ctx.shadowColor = rgba(pal.ember, 0.9); ctx.shadowBlur = 7 * DPR; ctx.globalAlpha = 0.18 * live * fade; ctx.strokeStyle = rgba(pal.ember, 1); ctx.lineWidth = 1.4; ctx.stroke(); ctx.shadowBlur = 0; }
        for (let k = 0; k < EDGE_N; k++) {
            const p = pts[k], q = pts[(k + 1) % EDGE_N], heat = vnoise(p[2] * 5 + s.id, p[3] * 5 + s.id * 2) ** 2.2, w = (0.5 + 3 * heat) * (0.85 + 0.3 * hash(k * 13 + flick + s.id));
            ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]);
            if (dark) { ctx.globalAlpha = (0.3 + 0.3 * heat) * live * fade; ctx.strokeStyle = rgba(heat > 0.45 ? [255, 214, 176] : pal.ember, 1); ctx.lineWidth = w * 0.8; }
            else { ctx.globalAlpha = 0.45 * fade; ctx.strokeStyle = heat > 0.45 && live > 0.6 ? rgba(pal.ember, 1) : 'rgb(120,74,36)'; ctx.lineWidth = w * 0.6; }
            ctx.stroke();
        }
        // 火头
        for (let k = 0; k < EDGE_N; k += 4) {
            const p = pts[k], heat = vnoise(p[2] * 5 + s.id, p[3] * 5 + s.id * 2);
            if (heat < 0.74 || live < 0.5) continue;
            const r0 = (6 + 14 * (heat - 0.74) / 0.26) * (0.8 + 0.4 * hash(k + flick)), g = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], r0);
            g.addColorStop(0, `rgba(255,236,206,${dark ? 0.42 : 0.3})`); g.addColorStop(0.35, rgba(pal.ember, dark ? 0.22 : 0.16)); g.addColorStop(1, rgba(pal.ember, 0));
            ctx.globalAlpha = live * fade; ctx.fillStyle = g; ctx.fillRect(p[0] - r0, p[1] - r0, r0 * 2, r0 * 2);
        }
        ctx.restore();
    });
    // 灰烬：从烧开的边上起，往上飘、左右轻晃，先是余烬色、再褪成灰。
    for (const s of sites) {
        if (s.refill) continue;
        for (let j = 0; j < 12; j++) {
            const h = q => hash(s.id * 131 + j * 17 + q), tb = 0.15 + h(1) * 3.0, la = s.age - tb;
            if (la < 0 || la > 2.2) continue;
            const th = h(2) * Math.PI * 2, cx = Math.cos(th), sy = Math.sin(th), rr = burnR(s, cx, sy, growAt(tb));
            const x = s.x + cx * rr + Math.sin(la * 2 + h(4) * 6) * 7, y = s.y + sy * rr - la * (10 + h(5) * 18), z = 1 + h(6) * 1.6;
            ctx.globalAlpha = (1 - la / 2.2) * (dark ? 0.75 : 0.55) * fade; ctx.fillStyle = rgba(la < 0.4 ? pal.ember : pal.tints[3], 1);
            ctx.fillRect(x, y, z, z * (0.5 + h(7)));
        }
    }
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
}
// ── 状态 ──
let t = reduce ? P.beat + 0.4 : 0, playing = !reduce, last = 0, click = -1, raf = 0, dragging = false;
const ptr = {x: 0, y: 0, tx: 0, ty: 0};
let swayX = 0, swayV = 0, arrived = 0;
const PX = new Float32Array(N), PY = new Float32Array(N), PZ = new Float32Array(N), PK = new Float32Array(N), LIT = new Float32Array(N), INK = new Float32Array(N), RIM = new Float32Array(N);
const ORDER = Array.from({length: N}, (_, i) => i);
const D = 3.6;
let view = {cy: 1, sy: 0, cp: 1, sp: 0, s: 1};
function project(x, y, z) {
    const {cy, sy, cp, sp, s} = view;
    x *= s; y *= s; z *= s;
    const x1 = x * cy + z * sy, z1 = -x * sy + z * cy, y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp, k = D / (D - z2);
    return [FCX + x1 * k * S, FCY - y2 * k * S, z2, k];
}
const flashAt = time => FLASHES.findIndex(([a, b]) => time >= a && time < b);
const flashing = time => flashAt(time) >= 0;
function heartScale(time) {
    if (time < P.tight) return 1.03;
    if (time < P.beat) return lerp(1.03, 1, step(P.tight, P.tight + 1.4, time)) * (flashing(time) ? 0.95 : 1);
    // 跳起来以后不再整体缩放，由 deformBeat 逐点形变
    return 1;
}
// 两个峰对齐用户的心跳素材：重拍约 0.07 秒、轻拍约 0.39 秒（红线用；心脏上的字按各自的晚到逐点算）
const beatGlow = time => time < P.beat || reduce ? 0 : (tc => (gauss(tc % CYCLE, 0.07, 0.09) + 0.6 * gauss(tc % CYCLE, 0.39, 0.08)) * wakeAt(tc))(cardiac(time - P.beat));
// 血管里一团亮从入口顺着往末梢走：重拍起一团、轻拍起一团小的
function pumpAt(s, time) {
    if (time < P.beat || reduce) return 0;
    // 按真实时间走（停滞时那团亮照样流走、不会定在半路）
    const x = time - P.beat, [k, s0] = beatIndex(x), u = x - s0, spd = MAXS / 0.62;
    let v = 0;
    for (const [t0, A] of [[0.04, 1], [0.37, 0.45]]) {
        const q = u - t0;
        if (q > 0) v += A * gauss(s, q * spd, 0.28) * Math.exp(-q * 1.4) * wakeAt(k * CYCLE + t0);
    }
    return v;
}
const LV = unit([-0.45, 0.6, 0.66]), HV = unit([LV[0], LV[1], LV[2] + 1]);
function transformHeart(c) {
    const motion = reduce ? 0 : 1;
    // 往一边（负的那头）转到底时太侧了：超出 -0.28 的部分收到六成（用户 12-06）；另一头不变
    const raw = -0.28 + Math.sin(worldT(t) * 0.21) * 0.42 * motion + ptr.x * 0.42, yaw = raw < -0.28 ? -0.28 + (raw + 0.28) * 0.6 : raw, pitch = 0.08 + ptr.y * 0.2;
    let s = heartScale(t);
    if (c >= 0) s *= 1 + 0.16 * gauss(c, 0.08, 0.07);
    view = {cy: Math.cos(yaw), sy: Math.sin(yaw), cp: Math.cos(pitch), sp: Math.sin(pitch), s};
    const {cy, sy, cp, sp} = view, bt = reduce || t < P.beat ? -1 : t - P.beat;
    deformBeat(PTS0, PTS1, BD, bt);
    for (const v of VEINS) deformBeat(v.pts, v.dp, v.D, bt);
    for (let i = 0; i < N; i++) {
        const x = PTS1[i * 3] * s, y = PTS1[i * 3 + 1] * s, z = PTS1[i * 3 + 2] * s;
        const x1 = x * cy + z * sy, z1 = -x * sy + z * cy, y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp, k = D / (D - z2);
        PX[i] = FCX + x1 * k * S; PY[i] = FCY - y2 * k * S; PZ[i] = z2; PK[i] = k;
        const nx = NX[i] * cy + NZ[i] * sy, nz1 = -NX[i] * sy + NZ[i] * cy, ny = NY[i] * cp - nz1 * sp, nz = NY[i] * sp + nz1 * cp;
        const diffuse = Math.max(0, nx * LV[0] + ny * LV[1] + nz * LV[2]), spec = Math.max(0, nx * HV[0] + ny * HV[1] + nz * HV[2]) ** 36;
        const rim = (1 - Math.abs(nz)) ** 3, face = step(-0.4, 0.3, nz), depth = 0.5 + 0.5 * clamp((z2 + 1) / 2), ao = AO[i];
        // 暗场：亮处、高光处字亮，凹处与背面暗；纸上：背光处、沟里、轮廓上墨重，高光处留白。
        LIT[i] = (0.05 + 0.72 * diffuse * ao + 0.42 * rim) * (0.2 + 0.8 * face) * depth + spec * 1.2 * face;
        // 纸上的轮廓只略加一点墨（浅底上边缘压得太重会发闷）
        INK[i] = (0.12 + 0.55 * (1 - diffuse) + 0.15 * rim + 0.4 * (1 - ao)) * (0.25 + 0.75 * face) * depth * (1 - 0.75 * spec) * (1 - 0.2 * rim * face);
        RIM[i] = rim * face;
    }
    ORDER.sort((a, b) => PZ[a] - PZ[b]);
}
// ── 字点 ──
// front 为真画前半（离人近的一半），否则画后半；中间夹着画框。
// 聚：墙上那格先闪两下，再沿网格一格一格瞬移过去（先竖后横、匀速、拖三格点缀色残影），到位时一块白、一个小框，再定住。
// 点下去以后：从点的地方起一圈圈往外，字先乱码一闪、再碎成色块落下消失；被挑去拼心迹的字另外画（drawFinal）。
let tapX = 0, tapY = 0, slots = [], finalInfo = null;
const SLOT_OF = new Int16Array(N).fill(-1);
const dissolveAt = i => 0.08 + Math.hypot(PX[i] - tapX, PY[i] - tapY) / 420 + hash(i * 41 + runSeed) * 0.45;
// 心脏上的字也有大有小（少数大一号、少数小一号）。
const GSZ = Float32Array.from({length: N}, (_, i) => { const r = hash(i * 613 + 5); return r < 0.08 ? 1.45 : r < 0.3 ? 0.72 : 1; });
function drawPoints(c, front) {
    const dark = mode === 'dark', pal = PAL[mode], shake = flashing(t), b12 = Math.floor(t * 12);
    ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over';
    for (let j = 0; j < N; j++) {
        const i = ORDER[j];
        if ((PZ[i] >= 0) !== front) continue;
        const arrive = AR[i], depart = arrive - TR[i], light = depart - 0.35;
        if (t < light) continue;
        // 亮度起伏按每个点自己的晚到：从中间往外一圈圈亮过去；收紧时肌肉略亮
        const img = RED[i] ? atlas.red : atlas.ink, tone = dark ? LIT[i] * (1 + BD.gl[i] * 0.35 + Math.max(0, BD.ct[i]) * 0.12) : INK[i] * (1 + Math.max(0, BD.ct[i]) * 0.08);
        const size = GS * PK[i] * (0.72 + 0.5 * clamp(dark ? LIT[i] : INK[i])) * GSZ[i];
        let x = PX[i], y = PY[i];
        if (t < depart) {
            const u = (t - light) / 0.35;
            if (u > 0.75 || (u > 0.12 && u < 0.3) || (u > 0.45 && u < 0.6)) glyph(img, GL[i], SX[i], SY[i], CW * 0.68, 0.38);
            continue;
        }
        if (t < arrive) {
            const pr = (t - depart) / TR[i], dy = PY[i] - SY[i], dx = PX[i] - SX[i], ay = Math.abs(dy), d = pr * (ay + Math.abs(dx));
            const at = dd => { const q = Math.floor(dd / CW) * CW; return q <= ay ? [SX[i], SY[i] + Math.sign(dy) * q] : [SX[i] + Math.sign(dx) * Math.min(Math.abs(dx), q - ay), PY[i]]; };
            for (let g = 3; g >= 0; g--) {
                const [gx, gy] = at(Math.max(0, d - g * CW * 1.4));
                glyph(g ? atlas.tints[g === 1 ? 1 : 3] : img, GL[i], gx, gy, CW * 0.66, g ? (dark ? 0.32 : 0.26) / g : 0.78);
            }
            continue;
        }
        const since = t - arrive;
        if (since < 0.05) { blockAt(x, y, i, 1, dark, true); continue; }
        if (since < 0.16) { bracket(x, y, 6, pal.tints[i % 4], 0.9); glyph(img, GL[i], x, y, size * 1.3, 1.3); continue; }
        if (t < P.link + 0.3 && since < 1.2 && hash(i * 7 + b12) < 0.12 * (1 - since / 1.2)) { blockAt(x, y, i, tone, dark, false); continue; }
        let a = tone, gi = GL[i], im = img;
        if (c >= 0) {
            if (SLOT_OF[i] >= 0) continue;
            const k = c - dissolveAt(i);
            if (k > 0 && SLOT_OF[i] < 0) {
                if (k < 0.2) { im = (k * 40 | 0) % 2 ? atlas.tints[0] : atlas.red; gi = CODE_IDX[(hash(i + (k * 60 | 0)) * CODE_IDX.length) | 0]; a = Math.max(a, 0.7); }
                else {
                    // 碎开：大多散成代码字，背着点下去的地方飘开、往下落、越来越小越淡；只有少数碎成一小块色块。
                    const m = k - 0.2, life = 0.9;
                    if (m >= life) continue;
                    const dx0 = x - tapX, dy0 = y - tapY, dd = Math.hypot(dx0, dy0) || 1, push = 26 + hash(i * 3) * 30, fade = 1 - m / life;
                    const sx = x + dx0 / dd * push * m + (hash(i * 9) - 0.5) * 16 * m, sy = y + dy0 / dd * push * 0.6 * m + 60 * m * m;
                    if (hash(i * 7 + 1) < 0.12) blockAt(sx, sy, i, fade * 0.45, dark, false);
                    else glyph(hash(i * 11) < 0.3 ? atlas.red : hash(i * 13) < 0.5 ? atlas.tints[3] : atlas.ink, CODE_IDX[(hash(i * 5 + Math.floor((t + hash(i)) * 12)) * CODE_IDX.length) | 0],
                        sx, sy, size * (1 - 0.4 * m / life), fade * Math.min(0.9, tone + 0.25));
                    continue;
                }
            }
        }
        if (shake) x += (hash(i + Math.floor(t * 30) * 31) - 0.5) * 3;
        // 色散：轮廓上的字两侧各错开一道
        if (RIM[i] > 0.3) { glyph(dark ? atlas.tints[0] : atlas.tints[3], gi, x + 1.7, y, size, a * (dark ? 0.4 : 0.16)); glyph(atlas.red, gi, x - 1.7, y, size, a * (dark ? 0.4 : 0.16)); }
        glyph(im, gi, x, y, size, a);
    }
    ctx.globalCompositeOperation = 'source-over';
}
// 还没凝实、正在碎掉：一块方的（有时是点缀色）；偶尔横着拖出一道（暗场是错开的红绿蓝三线，纸上是墨线带一点红）。
function blockAt(x, y, i, a, dark, flash) {
    const q = 5, b = Math.floor(t * 12), bx = Math.round(x / q) * q, by = Math.round(y / q) * q, z = flash || hash(i * 3 + b) > 0.7 ? 2 * q : q;
    const col = flash ? (dark ? [255, 255, 255] : PAL.paper.ink) : hash(i * 5 + b) > 0.7 ? PAL[mode].tints[(i + b) % 4] : PAL[mode].ink;
    ctx.globalAlpha = clamp(a * 0.85); ctx.fillStyle = rgba(col, 1);
    ctx.fillRect(bx - z / 2, by - z / 2, z - 1, z - 1);
    if (hash(i * 31 + b) <= 0.98) return;
    const len = 14 + hash(i * 37 + b) * 70;
    if (dark) {
        ctx.globalAlpha = 0.4;
        for (const [k, c] of [[-1, '255,64,60'], [0, '255,246,236'], [1, '246,150,140']]) { ctx.fillStyle = `rgb(${c})`; ctx.fillRect(bx, by + k, len, 1); }
    } else {
        ctx.globalAlpha = 0.32; ctx.fillStyle = rgba(PAL.paper.ink, 1); ctx.fillRect(bx, by, len, 1);
        ctx.globalAlpha = 0.3; ctx.fillStyle = rgba(PAL.paper.red, 1); ctx.fillRect(bx + 3, by + 1, len * 0.6, 1);
    }
}
// 四角括号的框
function bracket(x, y, r, col, a, lw = 1) {
    const l = Math.max(3, r * 0.45);
    ctx.globalAlpha = 1; ctx.strokeStyle = rgba(col, a); ctx.lineWidth = lw;
    ctx.beginPath();
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const cx = x + sx * r, cy = y + sy * r;
        ctx.moveTo(cx, cy - sy * l); ctx.lineTo(cx, cy); ctx.lineTo(cx - sx * l, cy);
    }
    ctx.stroke();
}
function drawFrame(c) {
    const a = step(P.link, P.link + 0.8, t) * (c >= 0 ? 1 - smooth(c / 0.5) : 1) * (mode === 'dark' ? 0.2 : 0.24);
    if (a <= 0) return;
    const x0 = Math.round(FCX - FW / 2) + 0.5, y0 = Math.round(FCY - FH / 2) + 0.5, col = PAL[mode].frame;
    ctx.globalAlpha = 1; ctx.lineWidth = 1; ctx.strokeStyle = rgba(col, a);
    ctx.strokeRect(x0, y0, FW, FH);
    ctx.strokeStyle = rgba(col, a * 2.4);
    ctx.beginPath();
    for (const [x, y, dx, dy] of [[x0, y0, -1, -1], [x0 + FW, y0, 1, -1], [x0, y0 + FH, -1, 1], [x0 + FW, y0 + FH, 1, 1]]) {
        ctx.moveTo(x + dx * 4, y); ctx.lineTo(x + dx * 12, y); ctx.moveTo(x, y + dy * 4); ctx.lineTo(x, y + dy * 12);
    }
    ctx.stroke();
}
// 扫描线：聚的时候一道横线从上往下扫过心脏，扫到哪一层，哪一层的字就被调度过去。
function drawScan() {
    if (t < SCAN[0] - 0.1 || t > SCAN[1] + 0.25) return;
    const u = clamp((t - SCAN[0]) / (SCAN[1] - SCAN[0])), y = project(0, lerp(1, -1, u), 0)[1], dark = mode === 'dark', pal = PAL[mode];
    const a = step(SCAN[0] - 0.1, SCAN[0] + 0.1, t) * (1 - step(SCAN[1], SCAN[1] + 0.25, t)), x0 = FCX - FW / 2 - 18, x1 = FCX + FW / 2 + 18;
    const g = ctx.createLinearGradient(0, y - 34, 0, y);
    g.addColorStop(0, rgba(pal.tints[0], 0)); g.addColorStop(1, rgba(pal.tints[0], (dark ? 0.16 : 0.1) * a));
    ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.fillRect(x0, y - 34, x1 - x0, 34);
    ctx.fillStyle = rgba(pal.red, 0.7 * a); ctx.fillRect(x0, y + 1.5, x1 - x0, 1);
    ctx.fillStyle = rgba(pal.tints[0], 0.8 * a); ctx.fillRect(x0, y - 1.5, x1 - x0, 1);
    ctx.fillStyle = rgba(dark ? [255, 255, 255] : pal.ink, 0.9 * a); ctx.fillRect(x0, y, x1 - x0, 1);
    ctx.font = `9px ${MONO}`; ctx.textBaseline = 'bottom'; ctx.fillStyle = rgba(pal.tints[0], 0.9 * a);
    ctx.fillText(`SCAN ${lerp(1, -1, u).toFixed(2)}  ${arrived}/${N}`, x0, y - 4);
}
// ── 血管与红线 ──
let PUMP_HI = [255, 236, 226], PUMP_LO = [70, 4, 10];
function drawVeins(front, fi, prog) {
    if (front <= 0) return [];
    const red = PAL[mode].red, dark = mode === 'dark', scale = S / 200, mains = [];
    PUMP_HI = mix(red, [255, 236, 226], 0.55); PUMP_LO = mix(red, [70, 4, 10], 0.45);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.globalAlpha = 1;
    for (const v of VEINS) {
        if (v.s[0] >= front) continue;
        const pts = [];
        for (let j = 0; j < v.s.length && v.s[j] <= front; j++) pts.push(project(v.dp[j * 3], v.dp[j * 3 + 1], v.dp[j * 3 + 2]));
        if (pts.length < 2) continue;
        if (v.w >= 0.8) mains.push(pts);
        // 末梢渐细渐隐：离这一支的尽头（或正在长的线头）越近越细越淡。
        const last = v.s[v.s.length - 1];
        for (let j = 0; j < pts.length - 1; j += 3) {
            const end = Math.min(j + 3, pts.length - 1), z = (pts[j][2] + pts[end][2]) / 2, far = v.s[j] / MAXS;
            // 分叉处（主干接三根支干）不收细；入口那一段跟红线一样浓，免得线和血管之间断开。
            const tip = smooth(Math.min(v.forked ? 9 : last - v.s[j], front - v.s[j]) / 0.5), near = v.s[j] < 0.6 ? 1 - v.s[j] / 0.6 : 0;
            // 泵血：一团亮顺着血管往末梢走，经过的地方亮一下、略胀一点；底下这层肌肉跳的亮度也跟着
            const pump = pumpAt(v.s[j], t) * (1 - 0.5 * far), gl = v.D.gl[j];
            const a = lerp(0.28 + 0.72 * clamp((z + 0.5) / 1.1), 1, near) * (1 - 0.6 * far) * (1 + gl * 0.25 + pump * 0.9) * (0.06 + 0.94 * tip);
            const w = lerp((0.5 + 1.9 * v.w) * scale * pts[j][3] * (1 - 0.35 * far) * (0.12 + 0.88 * tip), 1.8, near) * (1 + pump * 0.35);
            const seg = () => { ctx.beginPath(); ctx.moveTo(pts[j][0], pts[j][1]); for (let k = j + 1; k <= end; k++) ctx.lineTo(pts[k][0], pts[k][1]); ctx.stroke(); };
            if (dark) {
                ctx.strokeStyle = rgba(red, a * 0.16); ctx.lineWidth = w * 4; seg();
                // 那团亮的柔光：粗的主干上收窄（末梢细支保持原来的宽），两层叠出由里往外渐淡的边
                if (pump > 0.03) {
                    const k = lerp(6, 2.6, clamp((w - 1.2) / 1.8)), pa = pump * (0.06 + 0.94 * tip) * (1 - 0.6 * far);
                    ctx.strokeStyle = rgba(red, pa * 0.09); ctx.lineWidth = w * k; seg();
                    ctx.strokeStyle = rgba(red, pa * 0.14); ctx.lineWidth = w * k * 0.6; seg();
                    ctx.strokeStyle = rgba(red, pa * 0.18); ctx.lineWidth = w * k * 0.32; seg();
                }
            }
            ctx.strokeStyle = rgba(red, a); ctx.lineWidth = w; seg();
            // 那团亮的芯：暗场偏亮、纸上偏深
            if (pump > 0.06) { ctx.strokeStyle = rgba(dark ? PUMP_HI : PUMP_LO, Math.min(1, pump) * 0.75 * (0.06 + 0.94 * tip) * (1 - 0.6 * far)); ctx.lineWidth = w * 0.5; seg(); }
        }
    }
    if (fi >= 0) mains.forEach((p, k) => digitThorns(p, fi, prog, 3, k + 1));
    return mains;
}
// 从屏幕上端中心垂下来的那根：一条三次曲线，顶端跟着指针慢慢摆，末端顺着血管主干的走向接进入口（接口处不折）。
// 中段两个控制点各有一点缓慢的侧向弯（自然的弧度）；手指靠近时把线轻轻带过去。
// 摆动都用临界阻尼的弹簧：跟得上、不回弹、不打颤。
const touch = {x: -1e4, y: -1e4, on: false}, bow = {a: 0, va: 0, b: 0, vb: 0};
let ropeDt = 1 / 60;
const soft = (x, v, target, w, dt) => { const acc = w * w * (target - x) - 2 * w * v; v += acc * dt; return [x + v * dt, v]; };
function ropeStep(E) {
    const dt = Math.min(ropeDt, 1 / 30), y0 = -40;
    let ta = 20 + Math.sin(t * 0.33) * 9, tb = -10 + Math.sin(t * 0.27 + 1.3) * 7;
    if (touch.on && touch.y > y0 && touch.y < E[1] + 40) {
        const u = clamp((touch.y - y0) / (E[1] - y0)), lineX = lerp(W / 2 + swayX, E[0], u), dx = touch.x - lineX, near = Math.exp(-((dx / 90) ** 2));
        ta += dx * 0.35 * near * (1 - u * 0.5); tb += dx * 0.25 * near * u;
    }
    [bow.a, bow.va] = soft(bow.a, bow.va, ta, 2.6, dt);
    [bow.b, bow.vb] = soft(bow.b, bow.vb, tb, 2.6, dt);
}
// 血管主干在屏幕上的起始方向：红线末端沿着它接进去。
function rootScreenDir() {
    const v = VEINS.find(x => x.s[0] === 0);
    if (!v || v.dp.length < 15) return [0, 1];
    const a = project(v.dp[0], v.dp[1], v.dp[2]), b = project(v.dp[12], v.dp[13], v.dp[14]), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
}
// 49 个点的平滑曲线（荆棘、点下去时的起点都用它）。
function linePoints(E) {
    const x0 = W / 2 + swayX, y0 = -40, d = rootScreenDir(), reach = (E[1] - y0) * 0.36, pts = [];
    const c1 = [x0 + bow.a, y0 + (E[1] - y0) * 0.4], c2 = [E[0] - d[0] * reach + bow.b * 0.4, E[1] - d[1] * reach];
    for (let i = 0; i <= 48; i++) {
        const u = i / 48, m = 1 - u;
        pts.push([m * m * m * x0 + 3 * m * m * u * c1[0] + 3 * m * u * u * c2[0] + u * u * u * E[0], m * m * m * y0 + 3 * m * m * u * c1[1] + 3 * m * u * u * c2[1] + u * u * u * E[1]]);
    }
    return pts;
}
// 红线：一层柔光（阴影模糊，往外自然散开）、两层淡的宽线，再画芯；从上往下由淡到浓。
// fade：只在开头这么长（像素，竖直方向）里由淡到浓；不给就是整条。
function strokePath(pts, width, color, topAlpha, glow, fade = 0) {
    if (pts.length < 2) return;
    const a = pts[0], b = pts[pts.length - 1], g = fade ? ctx.createLinearGradient(0, a[1], 0, a[1] + fade) : ctx.createLinearGradient(a[0], a[1], b[0], b[1]);
    g.addColorStop(0, rgba(color, topAlpha)); g.addColorStop(1, rgba(color, 1));
    const run = () => { ctx.beginPath(); ctx.moveTo(a[0], a[1]); for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]); ctx.stroke(); };
    ctx.globalAlpha = 1; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = g;
    if (glow > 0) {
        const gk = Math.min(1, glow / 17);
        ctx.save(); ctx.shadowColor = rgba(color, (mode === 'dark' ? 0.9 : 0.52) * gk); ctx.shadowBlur = glow * DPR;
        ctx.globalAlpha = (mode === 'dark' ? 0.52 : 0.33) * gk; ctx.lineWidth = width * 2; run(); ctx.restore();
        ctx.globalAlpha = (mode === 'dark' ? 0.076 : 0.048) * gk; ctx.lineWidth = width * 9; run();
        ctx.globalAlpha = (mode === 'dark' ? 0.152 : 0.085) * gk; ctx.lineWidth = width * 4; run();
        ctx.globalAlpha = 1;
    }
    ctx.lineWidth = width; run();
}
// 荆棘：一根刺是许多代码字叠出来的（像素描排线）：根部字大、密、颜色重，往尖上越来越小、越淡，刺身一侧重一侧轻。
// 刺不大，斜着往后长；字每帧都在换。每次闪动长在不同的地方（每次重看也不同），长出来的快慢不一。
function digitThorns(path, fi, prog, count, salt) {
    if (path.length < 4) return;
    const spd = FLASHES[fi][2], k = S / 200, b = Math.floor(t * 30);
    ctx.globalCompositeOperation = 'source-over';
    for (let s = 0; s < count; s++) {
        const h = q => hash(runSeed + fi * 1009 + s * 131 + salt * 7919 + q);
        const at = 1 + Math.floor(h(1) * (path.length - 2)), p = path[at], pa = path[at - 1], pb = path[at + 1] || p;
        const tl = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) || 1, tx = (pb[0] - pa[0]) / tl, ty = (pb[1] - pa[1]) / tl, side = h(2) < 0.5 ? -1 : 1;
        let dx = -ty * side * 0.85 - tx * (0.35 + h(3) * 0.4), dy = tx * side * 0.85 - ty * (0.35 + h(3) * 0.4);
        const dl = Math.hypot(dx, dy); dx /= dl; dy /= dl;
        const grow = easeOut(clamp((prog - h(5) * 0.3) * spd * 2.2)), len = (6 + h(4) * 8) * 1.03 * k * grow, base = len * 0.5;
        if (len < 1.5) continue;
        const nx = -dy, ny = dx, bend = (h(6) - 0.5) * 0.5;
        for (let g = 0; g < 16; g++) {
            const q = q2 => hash(runSeed + s * 977 + g * 37 + salt * 13 + q2), u = q(1) ** 0.75, half = (1 - u) * base * 0.5, v = (q(2) * 2 - 1) * half;
            const x = p[0] + dx * u * len + nx * (v + bend * u * u * len), y = p[1] + dy * u * len + ny * (v + bend * u * u * len);
            const size = lerp(6.5, 1.6, u) * 1.03 * k * (0.7 + q(3) * 0.6), heavy = v * side > 0;
            const img = u < 0.35 || heavy ? atlas.red : atlas.tints[1];
            glyph(img, CODE_IDX[(hash(g * 7 + s * 3 + b * 11 + salt) * CODE_IDX.length) | 0], x, y, size, (heavy ? 0.85 : 0.5) * (1 - u * 0.45));
        }
    }
}
// 机器在辨认自己：四角括号的框，大小不一、几种颜色，带引线与标签（坐标、编号、框住的那个字），连到中心的准星。
function drawMarks(c) {
    if (reduce || c >= 0 || t < 2.0) return;
    // 标注框按 worldT 走：停滞时跟着停住
    const pal = PAL[mode], dark = mode === 'dark', busy = t < P.beat + 0.3, rate = busy ? 5 : 1.1, life = busy ? 0.9 : 1.8, mt = worldT(t), b0 = Math.floor(mt * rate);
    let any = false;
    ctx.font = `9px ${MONO}`; ctx.textBaseline = 'middle';
    for (let b = b0 - 5; b <= b0; b++) for (let j = 0; j < (busy ? 2 : 1); j++) {
        const h = q => hash(b * 7 + j * 3 + q * 101), i = Math.floor(h(1) * N), age = mt - b / rate;
        if (age < 0 || age > life || t < AR[i] + 0.2 || PZ[i] < 0) continue;
        const a = (age < 0.12 ? (Math.floor(age * 50) % 2 ? 1 : 0.3) : 1) * (1 - step(life * 0.6, life, age)) * (dark ? 0.95 : 0.85);
        const x = PX[i], y = PY[i], r = 6 + h(2) * 20, col = pal.tints[Math.floor(h(3) * 4)];
        bracket(x, y, r, col, a, 1.2);
        ctx.fillStyle = rgba(col, a); ctx.fillRect(x - 1, y - 1, 2, 2);
        const lx = clamp(x + (h(4) < 0.5 ? 1 : -1) * (r + 26), 40, W - 90), ly = clamp(y - r - 18, 20, H - 100);
        ctx.strokeStyle = rgba(col, a * 0.7); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x + Math.sign(lx - x) * r, y - r); ctx.lineTo(lx, ly); ctx.stroke();
        const label = [`x:${Math.round(x)} y:${Math.round(y)}`, `0x${(i * 2654435761 >>> 20).toString(16).toUpperCase()}`, `「${CHARS[GL[i]]}」 ${LIT[i].toFixed(2)}`, `z:${PZ[i].toFixed(3)}`][Math.floor(h(5) * 4)];
        const tw = ctx.measureText(label).width + 8;
        ctx.globalAlpha = a; ctx.fillStyle = rgba(col, dark ? 0.9 : 0.85); ctx.fillRect(lx, ly - 7, tw, 14);
        ctx.fillStyle = rgba(PAL[mode].bg, 1); ctx.fillText(label, lx + 4, ly);
        ctx.globalAlpha = 1; ctx.strokeStyle = rgba(col, a * 0.25);
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(FCX, FCY); ctx.stroke();
        any = true;
    }
    if (any) {
        ctx.globalAlpha = 1; ctx.strokeStyle = rgba(pal.frame, 0.55); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(FCX, FCY, 9, 0, Math.PI * 2); ctx.moveTo(FCX - 15, FCY); ctx.lineTo(FCX + 15, FCY); ctx.moveTo(FCX, FCY - 15); ctx.lineTo(FCX, FCY + 15); ctx.stroke();
    }
}
// 跳起来一会儿还没点：心脏周围（前后两层）渐隐渐显竖排的心间存照、还没凝定的印象、心迹、私忆，大小随机，一个字一个字往下显出来。
// 心迹是红的（还没有心迹时红的是确信的存照），其余亮白（纸上是墨）；还没凝定的印象更淡、字也小一些。
// 一列放不下的长句按句读分列：标点处断开，一句一列，从右往左排（像竖写的信笺），最多三列，多出的句子不显；
// 一句本身太长就在中间均匀断成几列。列尾的逗号、句号这类不竖排（竖着画位置不对），换列本身就是停顿；问号、叹号留着。
const POOL = FLOATS.slice();
let floats = [], nextFloat = 0, poolAt = 0;
const SIZES = [11, 12, 13, 15, 17, 20, 24], FLOAT_COLS = 3;
const CLAUSE = /[^，。！？；：、,.!?;:…—～~]+[，。！？；：、,.!?;:…—～~]*/gu, SOFT_TAIL = /[\s，。、；：,.;:…—～~]+$/u, SOFT_HEAD = /^[\s，。、；：,.;:…—～~]+/u;
function floatColumns(text, colMax) {
    const cols = [];
    for (const part of String(text).match(CLAUSE) || []) {
        const chars = [...part.replace(SOFT_HEAD, '').replace(SOFT_TAIL, '')];
        if (!chars.length) continue;
        const pieces = Math.ceil(chars.length / colMax), per = Math.ceil(chars.length / pieces);
        for (let k = 0; k < chars.length; k += per) cols.push(chars.slice(k, k + per));
        if (cols.length >= FLOAT_COLS) break;
    }
    return cols.slice(0, FLOAT_COLS);
}
function updateFloats(c) {
    floats = floats.filter(f => t - f.born < f.hold + 3.2 && t >= f.born);
    if (c >= 0 || !POOL.length || t < AWAKE_T + 1.4 || floats.length >= 4 || t < nextFloat) return;
    nextFloat = t + 1.5 + Math.random() * 1.3;
    if (poolAt % POOL.length === 0) POOL.sort(() => Math.random() - 0.5);
    const {say, firm, red} = POOL[poolAt++ % POOL.length];
    // 字号先按一列估出列数：分成两三列的取小号，单列的长句不取最大的两档；还没凝定的印象最大取到 15
    const rough = floatColumns(say, 12), longest = Math.max(...rough.map(col => col.length)), pool = rough.length >= 3 ? SIZES.slice(0, 3) : rough.length === 2 ? SIZES.slice(0, 4) : longest > 8 ? SIZES.slice(0, 5) : SIZES;
    const sizes = firm ? pool : pool.filter(s => s <= 15), size = sizes[Math.floor(Math.random() ** 1.6 * sizes.length)], front = Math.random() < 0.42, lh = size * 1.16, gap = size * 1.75;
    const cols = floatColumns(say, Math.min(12, Math.max(4, Math.floor((H - 220) / lh))));
    if (!cols.length) return;
    const tall = Math.max(...cols.map(col => col.length)) * lh, wide = (cols.length - 1) * gap, count = cols.reduce((n, col) => n + col.length, 0);
    // 避开心脏：落在心脏中心那一圈的字不能超过两成（边上可以叠一点）；离屏幕边留得宽一些。x 是最右那一列。
    const mx = Math.max(30, W * 0.08), inCore = (x, y) => ((x - FCX) / (FW * 0.34)) ** 2 + ((y - FCY) / (FH * 0.4)) ** 2 < 1;
    for (let tryN = 0; tryN < 14; tryN++) {
        const x = lerp(mx + size / 2 + wide, W - mx - size / 2, Math.random()), y = lerp(64, Math.max(70, H - 150 - tall), Math.random());
        let core = 0;
        cols.forEach((col, k) => { for (let j = 0; j < col.length; j++) if (inCore(x - k * gap, y + j * lh)) core++; });
        if (core > count * 0.2) continue;
        const l = x - wide - size / 2, r = x + size / 2;
        if (floats.some(f => l < f.r + 6 && f.l < r + 6 && y < f.y + f.tall + 10 && f.y < y + tall + 10)) continue;
        floats.push({firm, red, cols, x, y, l, r, tall, size, lh, gap, front, born: t, hold: 2.4 + Math.random() * 2.2 + Math.max(0, count - 8) * 0.04,
            peak: (front ? 0.95 : 0.4 + Math.random() * 0.2) * (firm ? 1 : 0.62)});
        if (window.HeartSound) HeartSound.event('float', {pan: (x / W - 0.5) * 1.6});
        return;
    }
}
function drawFloats(front, c) {
    const pal = PAL[mode], fade = c >= 0 ? 1 - smooth(c / 0.4) : 1;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const f of floats) {
        if (f.front !== front) continue;
        const age = t - f.born, out = 1 - step(1.2 + f.hold, 2.8 + f.hold, age);
        const col = f.red ? (mode === 'dark' ? [244, 86, 74] : pal.red) : (mode === 'dark' ? pal.tints[0] : pal.ink);
        ctx.font = `${f.size}px ${HAND}`; ctx.fillStyle = rgba(col, 1);
        ctx.shadowColor = mode === 'dark' ? rgba(col, f.firm ? 0.55 : 0.3) : 'transparent'; ctx.shadowBlur = mode === 'dark' ? 6 * DPR : 0;
        // 一列显完接下一列（从右往左）
        let g = 0;
        f.cols.forEach((chars, k) => {
            const x = f.x - k * f.gap, edgeDim = 0.3 + 0.7 * smooth((Math.min(x, W - x) - 30) / (W * 0.22)); // 越靠边越淡
            chars.forEach((ch, j) => {
                const a = step(g * 0.07, g * 0.07 + 0.5, age) * out * f.peak * fade * edgeDim; g++;
                if (a < 0.01) return;
                ctx.globalAlpha = a; ctx.fillText(ch, x, f.y + j * f.lh - age * 3);
            });
        });
    }
    ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';
    ctx.textAlign = 'start'; ctx.globalAlpha = 1;
}
// 信号故障：整屏横着撕开几条（错位），撕开的那条带红、青两道错开的色散。聚的时候最多，跳的时候隔一阵来一下。
function glitchLevel(c) {
    if (reduce || c >= 0) return 0;
    const r = hash(Math.floor(t * 10) * 7 + 3);
    if (t < P.gather) return r > 0.88 ? 0.5 : 0;
    if (t < P.link) return r > 0.45 ? 1 : 0;
    if (t < P.tight) return r > 0.86 ? 0.6 : 0;
    if (t < P.beat) return flashing(t) ? 1.3 : r > 0.8 ? 0.5 : 0;
    // 第一下到醒过来之间不撕
    if (t < AWAKE_T + 3) return 0;
    return (t - AWAKE_T - 3) % 3.4 < 0.2 ? 0.9 : 0;
}
function postGlitch(level) {
    if (level <= 0) return;
    const b = Math.floor(t * 20), n = 2 + Math.floor(level * 4 * hash(b * 3 + 1)), dark = mode === 'dark', w = cvs.width, off = Math.round(4 * DPR);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (let j = 0; j < n; j++) {
        const h = Math.min(tmp.height, Math.round((2 + hash(b * 13 + j) * 34) * DPR)), y = Math.round(hash(b * 17 + j) * (cvs.height - h));
        const dx = Math.round((hash(b * 19 + j) - 0.5) * 70 * level * DPR);
        tctx.globalCompositeOperation = 'source-over'; tctx.clearRect(0, 0, w, tmp.height);
        tctx.drawImage(cvs, 0, y, w, h, 0, 0, w, h);
        ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
        ctx.drawImage(tmp, 0, 0, w, h, dx, y, w, h);
        for (const [col, sx] of dark ? [['rgb(255,40,70)', -off], ['rgb(40,230,255)', off]] : [['rgb(60,200,220)', -off], ['rgb(230,60,90)', off]]) {
            tctx.globalCompositeOperation = 'source-over'; tctx.clearRect(0, 0, w, tmp.height); tctx.drawImage(cvs, 0, y, w, h, 0, 0, w, h);
            tctx.globalCompositeOperation = dark ? 'multiply' : 'screen'; tctx.fillStyle = col; tctx.fillRect(0, 0, w, h);
            ctx.globalCompositeOperation = dark ? 'lighter' : 'multiply'; ctx.globalAlpha = dark ? 0.7 : 0.6;
            ctx.drawImage(tmp, 0, 0, w, h, dx + sx, y, w, h);
        }
    }
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
// ── 点下去以后：心脏慢慢碎掉、整页同时渐渐变成心迹页；红线顺势长成心迹那条顺着时间往下的线 ──
// 上段（屏幕顶到入口）在原处松开落位，入口往下接着长；线一路柔和地经过每条心迹的左边或右边。
// 线长成以后分出第二股（一实一半透），两股慢慢绞着飘，前后交替压过、让过文字。
// 线就位以后，心迹的字像聚成心脏那样从上往下一行行落下（网格瞬移、到位一闪），落定由宋体化成楷体。
const CONTENT = 24, STEP = 4, LH = 33, CAP = 43;
function resample(pts, n) {
    const L = [0];
    for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const total = L[L.length - 1] || 1, out = [];
    for (let k = 0, j = 0; k < n; k++) {
        const target = total * k / Math.max(1, n - 1);
        while (j < pts.length - 2 && L[j + 1] < target) j++;
        const u = clamp((target - L[j]) / ((L[j + 1] - L[j]) || 1));
        out.push([lerp(pts[j][0], pts[j + 1][0], u), lerp(pts[j][1], pts[j + 1][1], u)]);
    }
    return out;
}
function bez(out, a, c1, c2, b, n = 40) {
    for (let k = 1; k <= n; k++) {
        const u = k / n, m = 1 - u;
        out.push([m * m * m * a[0] + 3 * m * m * u * c1[0] + 3 * m * u * u * c2[0] + u * u * u * b[0], m * m * m * a[1] + 3 * m * m * u * c1[1] + 3 * m * u * u * c2[1] + u * u * u * b[1]]);
    }
    return out;
}
const lengthOf = pts => { let l = 0; for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return l; };
// 按宽度一行行断开（首字下沉时前两行让出位置）。
function wrapLines(text, widthOf) {
    const lines = [];
    let line = '';
    for (const ch of text) { if (line && ctx.measureText(line + ch).width > widthOf(lines.length)) { lines.push(line); line = ch; } else line += ch; }
    if (line) lines.push(line);
    return lines;
}
// 心迹页交来的位置（同一块屏幕上的坐标）：每条心迹「谁」「何时」的位置、红线经过它的那一点、每个字的中心与字号，和心迹页那条红线本身。
// 屏幕尺寸对得上才用；对不上（还没交来、刚转过屏）就按心迹页的排法自己排一份。
function geoKnots() {
    // 落到心间存照时页上没有红线（只交每一条的「谁」与字）；落到心迹时要有那条线
    const diary = VIEW === 'diary';
    if (!GEO || (GEO.view === 'diary') !== diary || Math.abs(GEO.W - W) > 2 || Math.abs(GEO.H - H) > 2 || !Array.isArray(GEO.knots) || !GEO.knots.length || !diary && (!Array.isArray(GEO.path) || GEO.path.length < 2)) return null;
    const knots = GEO.knots.filter(k => Array.isArray(k.chars) && k.chars.length).map(k => ({left: k.ax, top: k.ay - 8, wx: k.wx, right: k.ax, px: k.px, py: k.py, about: String(k.about || ''), when: String(k.when || ''),
        ...(diary ? {tone: 'faint'} : {}), chars: k.chars.map(c => ({ch: String(c.ch), x: +c.x, y: +c.y, size: +c.size || 18, cap: !!c.cap}))}));
    return knots.length ? knots : null;
}
// 心间存照交来的位置还没到（或屏幕尺寸对不上）：照心间存照的排法自己排——「谁」一行淡的小字，下面 22px 的一段，双数条靠右；排到屏幕下缘为止
function diaryKnots() {
    const cw = Math.min(W - 44, 476), left = (W - cw) / 2, maxW = Math.min(cw, 22 * 13), knots = [];
    let y = clamp(H * 0.2, 110, 190);
    ctx.font = `22px ${HAND}`;
    SLIPS.forEach(({say, about}, q) => {
        if (y > H - 80) return;
        const lines = wrapLines(say, () => maxW), chars = [];
        lines.forEach((line, li) => {
            let x = q % 2 ? left + cw - ctx.measureText(line).width : left;
            for (const ch of line) { const w = ctx.measureText(ch).width; chars.push({ch, x: x + w / 2, y: y + 44 + li * 34, size: 22}); x += w; }
        });
        knots.push({left, right: left + cw, top: y, about, when: '', tone: 'faint', chars});
        y += 150 + lines.length * 34;
    });
    return knots;
}
// 心迹的字可能有图集里还没有的：补进字表、重画一遍图集
function ensureChars(text) {
    let added = false;
    for (const ch of text) if (!CI.has(ch)) { CI.set(ch, CHARS.length); CHARS.push(ch); added = true; }
    if (added) buildAtlas();
}
function layoutFinal(E) {
    const cw = W - CONTENT * 2, geo = geoKnots(), diary = VIEW === 'diary';
    let knots = [];
    const hy = clamp(E[1], 100, H * 0.2);
    let y = hy + 112;
    if (geo) knots = geo;
    else if (diary) knots = diaryKnots();
    else THOUGHTS.forEach(({say: text, about, when}, q) => {
        const indent = q % 2 === 0, left = CONTENT + (indent ? cw * 0.26 : 0), maxW = cw * 0.74 - 6, chars = [], cap = q === 0;
        ctx.font = `18px ${HAND}`;
        const body = cap ? text.slice(1) : text, lines = wrapLines(body, li => maxW - (cap && li < 2 ? CAP + 6 : 0));
        let right = left;
        if (cap) chars.push({ch: text[0], x: left + CAP / 2, y: y + 36 + LH * 0.5 - 2, size: CAP, cap: true});
        lines.forEach((line, li) => {
            let x = left + (cap && li < 2 ? CAP + 6 : 0);
            for (const ch of line) { const w = ctx.measureText(ch).width; chars.push({ch, x: x + w / 2, y: y + 36 + li * LH, size: 18}); x += w; }
            right = Math.max(right, x);
        });
        const rows = Math.max(lines.length, cap ? 2 : 1);
        knots.push({left, right, top: y, px: indent ? left - 26 : right + 26, py: y + 8, about, when, chars});
        y += 36 + rows * LH + 70;
    });
    if (!knots.length) knots.push({left: W / 2, right: W / 2, top: hy + 112, px: W / 2, py: hy + 120, about: '', when: '', chars: [{ch: '心', x: W / 2, y: hy + 150, size: 18}]});
    if (!geo && !diary) {
        // 整块（字与线经过的点）在屏幕上居中。
        const minX = Math.min(...knots.map(k => Math.min(k.left, k.px))), maxX = Math.max(...knots.map(k => Math.max(k.right, k.px))), dx = (W - minX - maxX) / 2;
        for (const k of knots) { k.left += dx; k.right += dx; k.px += dx; for (const c of k.chars) c.x += dx; }
    }
    ensureChars(knots.flatMap(k => k.chars.map(c => c.ch)).join(''));
    // 主线：屏幕顶 → 入口 → 依次到每条心迹的左边或右边 → 往下出去。心迹页交来了那条线，入口以下就是它。
    // 落到心间存照：页上没有红线。线不往下长，只松开、垂顺到心脏入口，随后从上往下淡掉（同心迹那边入口以上那段的淡法）。
    const cx = W / 2, J = diary ? [E[0], E[1]] : geo ? GEO.path[0].slice(0, 2) : [cx, hy], top = bez([[cx, -40]], [cx, -40], [cx + 26, -40 + (J[1] + 40) * 0.45], [J[0], J[1] - (J[1] + 40) * 0.3], J), dense = top.slice();
    if (diary) { /* 只有入口以上那段 */ }
    else if (geo) for (const p of GEO.path.slice(1)) dense.push([+p[0], +p[1]]);
    else {
        let a = J;
        for (const k of knots) { const b = [k.px, k.py], mid = (b[1] - a[1]) * 0.5; bez(dense, a, [a[0], a[1] + mid], [b[0], b[1] - mid], b, 60); a = b; }
        bez(dense, a, [a[0], a[1] + 80], [cx, a[1] + 110], [cx, a[1] + 190]);
    }
    const total = lengthOf(dense), n = Math.ceil(total / STEP) + 1, pts = resample(dense, n), dl = total / (n - 1), L = pts.map((_, i) => i * dl);
    const nrm = pts.map((p, i) => { const pa = pts[Math.max(0, i - 1)], pb = pts[Math.min(n - 1, i + 1)], l = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) || 1; return [-(pb[1] - pa[1]) / l, (pb[0] - pa[0]) / l]; });
    const j = Math.min(n - 1, Math.round(lengthOf(top) / dl));
    // 线头的快慢：一段段先快后慢，不停顿。落到心间存照时线不长，心脏碎开一会儿字就开始落。
    const sched = [[0.6, L[j]]];
    let time = diary ? 1.0 : 0.6;
    if (!diary) for (const k of [...knots.map(kn => L[pts.reduce((best, p, i) => i > j && Math.hypot(p[0] - kn.px, p[1] - kn.py) < Math.hypot(pts[best][0] - kn.px, pts[best][1] - kn.py) ? i : best, j)]), L[n - 1]]) {
        time += Math.max(0.25, (k - sched[sched.length - 1][1]) / 430 * (0.9 + hash(runSeed + sched.length) * 0.2));
        sched.push([time, k]);
    }
    const lineDone = time;
    // 字：心里同一个字（没有就借一个，落定时换成要的字），按目标的高低从上往下排队落下。
    SLOT_OF.fill(-1);
    const byChar = new Map();
    for (let i = 0; i < N; i++) if (PZ[i] > -0.1) { const ch = CHARS[GL[i]]; if (!byChar.has(ch)) byChar.set(ch, []); byChar.get(ch).push(i); }
    const spare = ORDER.filter(i => PZ[i] > 0).reverse(), yTop = knots[0].top, yBot = knots[knots.length - 1].chars.at(-1).y, FALL = 1.5;
    slots = [];
    knots.forEach((knot, q) => knot.chars.forEach(cc => {
        let i = (byChar.get(cc.ch) || []).find(v => SLOT_OF[v] < 0);
        if (i === undefined) i = spare.find(v => SLOT_OF[v] < 0);
        if (i === undefined) return;
        SLOT_OF[i] = slots.length;
        const arrive = lineDone + 0.15 + (cc.y - yTop) / Math.max(1, yBot - yTop) * FALL + (hash(i * 3 + runSeed) - 0.5) * 0.16;
        slots.push({i, q, ch: cc.ch, gi: CI.get(cc.ch), x: cc.x, y: cc.y, size: cc.size, cap: !!cc.cap, arrive, tr: 0.2 + hash(i * 7 + runSeed) * 0.16, sx: null});
    }));
    knots.forEach((kn, q) => { kn.shown = Math.min(...slots.filter(s => s.q === q).map(s => s.arrive)); });
    finalInfo = {knots, pts, L, nrm, j, sched, lineDone, yTop, yBot, fall: [lineDone + 0.15, lineDone + 0.15 + FALL], endT: lineDone + FALL + 0.8, tapLine: null};
}
function tipAt(c) {
    const s = finalInfo.sched;
    if (c <= s[0][0]) return s[0][1];
    for (let q = 1; q < s.length; q++) if (c < s[q][0]) return lerp(s[q - 1][1], s[q][1], smooth((c - s[q - 1][0]) / (s[q][0] - s[q - 1][0])));
    return s[s.length - 1][1];
}
// 点下去以后整页向心迹页过渡的进度（底色、红、墨一起慢慢变）。
const pageFade = c => smooth((c - 0.5) / 2.0);
// 两股线：一实一半透，绕着中线反相摆动；cos 为正的那几段在字前面，为负的在字后面。
// 每股按前后切成几整段连续地画（同一股粗细、深浅一致），两头的渐隐用一条竖直渐变，接口处不会有折角或接缝。
function drawStrands(F, c, tipL, path, red, front) {
    const appear = smooth((c - 1.0) / 1.6), lam = Math.PI * 2 / 190, last = path.length - 1;
    if (last < 1) return;
    // 线尾的渐隐只在线头离开心脏入口之后才慢慢加长：刚点下去时线还接着入口里的血管，尾巴不淡，免得和血管之间断开。
    const yTail = path[last][1], fl = clamp(tipL - F.L[F.j], 0, 110), g = (alpha) => {
        const gr = ctx.createLinearGradient(0, -40, 0, Math.max(yTail, 130));
        const span = Math.max(yTail, 130) + 40, at = y => clamp((y + 40) / span);
        const jy = F.pts[F.j][1], k = smooth((c - F.lineDone) / Math.max(0.3, F.endT - F.lineDone)), y0 = lerp(-40, jy, k), y1 = Math.max(y0 + 1, lerp(120, jy + 80, k));
        gr.addColorStop(0, rgba(red, 0)); gr.addColorStop(at(y0), rgba(red, 0)); gr.addColorStop(at(y1), rgba(red, alpha));
        gr.addColorStop(Math.max(at(y1), at(yTail - fl)), rgba(red, alpha)); gr.addColorStop(1, rgba(red, fl < 1 ? alpha : 0));
        return gr;
    };
    ctx.lineCap = 'butt'; ctx.lineJoin = 'round'; ctx.globalAlpha = 1;
    for (let k = 0; k < 2; k++) {
        const sign = k ? -1 : 1, pts = [];
        for (let q = 0; q <= last; q++) {
            const l = F.L[q], amp = 6 * appear * smooth((l - F.L[F.j] + 40) / 160), ph = l * lam - c * 0.7, nv = F.nrm[q], off = sign * amp * Math.sin(ph);
            pts.push([path[q][0] + nv[0] * off, path[q][1] + nv[1] * off, sign * Math.cos(ph) >= 0]);
        }
        ctx.strokeStyle = g(k ? 0.4 : 1); ctx.lineWidth = k ? 1.05 : 1.55;
        ctx.beginPath();
        let open = false;
        for (let q = 0; q <= last; q++) {
            const on = appear < 0.01 ? !front : pts[q][2] === front;
            if (on) { if (!open) { ctx.moveTo(pts[Math.max(0, q - 1)][0], pts[Math.max(0, q - 1)][1]); open = true; } ctx.lineTo(pts[q][0], pts[q][1]); }
            else open = false;
        }
        ctx.stroke();
    }
}
let expanded = false;
function drawFinal(c) {
    const F = finalInfo, pal = PAL[mode], pg = PAGE[mode], pf = pageFade(c);
    const red = mix(pal.red, pg.red, pf), glow = 17 * (1 - smooth((c - 0.4) / 2.2));
    // 上段：从点下去那一刻的样子，一路松开落到心迹页的位置（只往一个方向走，不回弹）。
    const u = easeOut((c - 0.05) / 1.3), path = F.tapLine.map((p, i) => [lerp(p[0], F.pts[i][0], u), lerp(p[1], F.pts[i][1], u)]);
    // 血管顺着来路收回入口；入口跟着红线的线头走（整片平移），收的过程中线和血管始终接着，不会断开一截。
    const E0 = F.tapLine[F.j], vOff = [path[F.j][0] - E0[0], path[F.j][1] - E0[1]];
    ctx.save(); ctx.translate(vOff[0], vOff[1]);
    drawVeins(MAXS * (1 - easeOut(c / 1.0)), -1, 0);
    ctx.restore();
    const dj = [path[F.j][0] - F.pts[F.j][0], path[F.j][1] - F.pts[F.j][1]];
    // 下段：线头往下长、轻轻探着走；整条线一直有一点顺着往下流的起伏。
    const tipL = tipAt(c), tipIdx = Math.min(F.pts.length - 1, Math.floor(tipL / (F.L[1] || STEP))), flow = smooth((c - 0.8) / 1.5);
    for (let i = F.j + 1; i <= tipIdx; i++) {
        const p = F.pts[i], l = F.L[i], fol = Math.exp(-(l - F.L[F.j]) / 40);
        // 晃动从接口往下慢慢加上来，接口处不起折角。
        const ramp = smooth((l - F.L[F.j]) / 90), w = (Math.sin(l * 0.045 + c * 2.4) * 5 * Math.exp(-(tipL - l) / 30) + Math.sin(l * 0.028 - c * 1.1) * 2.2 * flow) * ramp;
        path.push([p[0] + dj[0] * fol + F.nrm[i][0] * w, p[1] + dj[1] * fol + F.nrm[i][1] * w]);
    }
    // 柔光：只在刚点下去时有，随后慢慢消掉。
    if (glow > 0.3) {
        ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.beginPath(); path.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]));
        ctx.shadowColor = rgba(red, mode === 'dark' ? 0.9 : 0.5); ctx.shadowBlur = glow * DPR; ctx.globalAlpha = (mode === 'dark' ? 0.5 : 0.3) * glow / 17;
        ctx.strokeStyle = rgba(red, 1); ctx.lineWidth = 2.2; ctx.stroke(); ctx.restore();
    }
    drawStrands(F, c, tipL, path, red, false);
    // 每条心迹的「谁 · 何时」：这一条的字开始落下时显出来（同心迹页：谁是红的，何时是淡的）。
    ctx.textBaseline = 'middle'; ctx.textAlign = 'start';
    F.knots.forEach(kn => {
        const a = step(0, 0.45, c - kn.shown);
        if (a <= 0) return;
        ctx.globalAlpha = a; ctx.font = `11px ${HAND}`;
        if ('letterSpacing' in ctx) ctx.letterSpacing = '3.3px';
        // 心间存照的「谁」是淡的
        ctx.fillStyle = rgba(kn.tone === 'faint' ? pg.faint : pg.red, 1); ctx.fillText(kn.about, kn.left, kn.top + 8);
        const w = ctx.measureText(kn.about).width;
        if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
        if (kn.when) { ctx.fillStyle = rgba(pg.faint, 1); ctx.fillText(kn.when, kn.wx ?? kn.left + w + 8, kn.top + 8); }
    });
    drawFall(F, c, red, pg);
    drawStrands(F, c, tipL, path, red, true);
    ctx.textAlign = 'start'; ctx.globalAlpha = 1;
    // 字都落定、化成楷体以后交给心迹页：带上红线两股此刻的相位，心迹页接着绞，不跳
    if (!expanded && c >= F.endT) { expanded = true; post('expand', {lOff: F.L[F.j], c}); }
}
// 心迹的字：先留在心的残影里（越来越淡）；轮到时闪两下，沿网格一格格跳到位（先竖后横，拖两格残影），
// 到位一闪、一个小框，再由宋体化成楷体、由红沉成墨（首字下沉的那个字留红）。一道淡淡的扫描线从上往下扫过。
function drawFall(F, c, red, pg) {
    const dark = mode === 'dark', ghost = lerp(0.9, 0.2, smooth((c - 0.5) / 1.2)), [f0, f1] = F.fall;
    if (c > f0 - 0.1 && c < f1 + 0.3) {
        const sy = lerp(F.yTop - 12, F.yBot + 24, clamp((c - f0) / (f1 - f0))), a = step(f0 - 0.1, f0 + 0.1, c) * (1 - step(f1, f1 + 0.3, c));
        ctx.globalAlpha = 0.35 * a; ctx.fillStyle = rgba(red, 1); ctx.fillRect(W * 0.06, sy + 1, W * 0.88, 1);
        ctx.globalAlpha = 0.22 * a; ctx.fillStyle = rgba(pg.ink, 1); ctx.fillRect(W * 0.06, sy, W * 0.88, 1);
    }
    ctx.globalCompositeOperation = 'source-over'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const s of slots) {
        const i = s.i, dep = s.arrive - s.tr;
        if (c < dep) {
            const u = (c - dep + 0.3) / 0.3, blink = u > 0 && ((u > 0.12 && u < 0.3) || (u > 0.45 && u < 0.6) || u > 0.75);
            glyph(atlas.ink, GL[i], PX[i], PY[i], GS * PK[i] * GSZ[i], blink ? 0.85 : ghost);
            continue;
        }
        if (s.sx === null) { s.sx = PX[i]; s.sy = PY[i]; s.s0 = GS * PK[i] * GSZ[i]; }
        if (c < s.arrive) {
            const pr = (c - dep) / s.tr, dy = s.y - s.sy, dx = s.x - s.sx, ay = Math.abs(dy), d = pr * (ay + Math.abs(dx));
            const at = dd => { const q = Math.floor(dd / CW) * CW; return q <= ay ? [s.sx, s.sy + Math.sign(dy) * q] : [s.sx + Math.sign(dx) * Math.min(Math.abs(dx), q - ay), s.y]; };
            for (let g = 2; g >= 0; g--) {
                const [gx, gy] = at(Math.max(0, d - g * CW * 1.4));
                glyph(g ? (g === 1 ? atlas.red : atlas.tints[3]) : atlas.ink, GL[i], gx, gy, lerp(s.s0, s.size * 0.8, pr), g ? 0.3 / g : 0.85);
            }
            continue;
        }
        const since = c - s.arrive;
        if (since < 0.05) { const z = s.size * 0.42; ctx.globalAlpha = 0.45; ctx.fillStyle = rgba(dark ? [255, 248, 240] : pg.ink, 1); ctx.fillRect(s.x - z / 2, s.y - z / 2, z, z); continue; }
        if (since < 0.16) bracket(s.x, s.y, s.size * 0.62, red, 0.8);
        const hand = smooth((since - 0.08) / 0.3);
        if (hand < 1) glyph(atlas.ink, since < 0.16 ? GL[i] : s.gi, s.x, s.y, s.size * (since < 0.16 ? 1.12 : 1), 0.95 * (1 - hand));
        if (hand > 0) {
            ctx.globalAlpha = hand; ctx.font = `${s.size}px ${HAND}`;
            ctx.fillStyle = rgba(s.cap ? pg.red : mix(red, pg.ink, smooth((since - 0.1) / 0.5)), 1);
            ctx.fillText(s.ch, s.x, s.y);
        }
    }
}
// ── 每一帧 ──
function render() {
    const c = click >= 0 ? t - click : -1, pal = PAL[mode];
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    const bg = c >= 0 ? mix(pal.bg, PAGE[mode].bg, pageFade(c)) : pal.bg;
    ctx.fillStyle = rgba(bg, 1); ctx.fillRect(0, 0, W, H);
    document.body.style.background = c >= 0 ? `rgb(${bg})` : '';
    drawWall(c);
    updateFloats(c); drawFloats(false, c);
    transformHeart(c);
    arrived = 0; for (let i = 0; i < N; i++) if (AR[i] <= t) arrived++;
    drawPoints(c, false); drawFrame(c); drawPoints(c, true); drawScan();
    const E = entryScreen();
    if (c < 0) {
        ropeStep(E);
        const fi = flashAt(t), prog = fi >= 0 ? (t - FLASHES[fi][0]) / (FLASHES[fi][1] - FLASHES[fi][0]) : 0;
        // 联：红线先从屏幕上端垂下来接到入口，血管再从入口往下长。
        drawVeins(MAXS * clamp((t - P.link - 0.5) / 2.0) ** 0.8, fi, prog);
        const lg = easeOut((t - P.link + 0.2) / 0.9);
        if (lg > 0) {
            const lp = linePoints(E), shown = lp.slice(0, Math.max(2, Math.ceil(lg * lp.length)));
            strokePath(shown, 1.8, pal.red, 0.1, 17 * (1 + beatGlow(t) * 0.55));
            if (fi >= 0) digitThorns(lp.slice(8), fi, prog, 7, 0);
        }
    } else drawFinal(c);
    drawMarks(c); drawFloats(true, c);
    if (pre) drawHands(touchAt < 0 ? -1 : preT - touchAt);
    if (!holding()) postGlitch(glitchLevel(c));
}
const holding = () => pre && (touchAt < 0 || preT - touchAt < TOUCH.start);
// ── 触：开场之前的两只手 ──
// 当天第一次打开时先停在这里：左右两只字点拼成的手伸向中间，指尖将触未触；指尖之间那一小片背景字慢慢亮起、变成代码（呼吸着）。
// 没点时两只手上下缓缓浮着。点一下：两只手整只往中间送，指尖对上，从对上的地方荡开涟漪；一根红线从左腕缠到右腕，停一下，
// 再从两头往中间收、收成一点往屏幕上端中间升走（之后红线从那里垂下来）；收线的同时两只手由腕往指尖碎成代码字，落进背景的字格里。
// 声音从这一下开始（浏览器要先有一次点击才许出声）。
// 手形：每节手指、掌骨、拇指各是一段圆锥台（本地坐标里手指朝 +x，y 朝下，腕在原点），按前后层次叠；
// 按格子取点，每个点归离人最近、包住它的那一段，按那一段的圆柱截面算法线，光从左上前方来，画出亮面、明暗交界、暗面与反光；
// 前一段的轮廓压在后一段上的地方是一道暗的结构线（像素描），手指才分得开、有前后。只露手和一小截腕，靠近屏幕边的地方渐隐。
let pre = !reduce, preT = 0, touchAt = -1, preWall = 0;
// （点下去以后的秒数）meet：两手对上；grow0–grow1：红线从左缠到右；hold：停住，之后两头往中间收、手同时散；gather：收成一点；rise：那一点升到顶、淡掉；
// start：开场开始计时；dissolve：手开始散；end：这一层整个撤掉
// 12-07 晚：对上前右手先犹豫地探一探（见 handOffset），对上挪到 1.5 秒；红线缠得更慢（2.3 秒）、收得也慢一点
const TOUCH = {meet: 1.9, grow0: 2.02, grow1: 4.3, hold: 4.6, gather: 5.9, rise: 6.6, start: 4.7, dissolve: 4.6, end: 7.2};
let HANDS = [], HAND_TIPS = null, HAND_POSE = null, THREAD_ART = null;
const FLAT_HANDS = query.has('flat'); // 自检用：只看手形，不打光
// 一根手指：从 p0 起，按各节长度与关节弯曲往前接，每节一段圆锥台；z 是前后层次（大的在前）。返回指尖。
function fingerChain(out, tag, z, p0, th, lens, curls, r0, r1) {
    let p = p0, a = th;
    const n = lens.length;
    for (let i = 0; i < n; i++) {
        const q = [p[0] + lens[i] * Math.cos(a), p[1] + lens[i] * Math.sin(a)];
        out.push({a: p, b: q, ra: lerp(r0, r1, i / n), rb: lerp(r0, r1, (i + 1) / n), tag, z: z + i * 0.01, tip: i === n - 1});
        // 关节处一颗略大的球：指节的起伏
        if (i < n - 1) out.push({a: q, b: q, ra: lerp(r0, r1, (i + 1) / n) * 1.07, rb: lerp(r0, r1, (i + 1) / n) * 1.07, tag, z: z + i * 0.01 + 0.005, tip: false});
        p = q;
        if (i < n - 1) a += curls[i];
    }
    return [p[0] + r1 * 0.9 * Math.cos(a), p[1] + r1 * 0.9 * Math.sin(a)];
}
// 两只手照用户 12-07 给的黑白参考复刻（姿态不同）：光从上方来，形体上沿亮、下面落进暗里。
// 左手（god 为假）：手心朝下，从左边平着伸来、比右手低一些；从拇指一侧看，食指平平地指出去，中指、无名指、小指一根比一根弯得深、收在食指下面，拇指在最前、在食指下方往前伸。
//   虎口与拇指的处理同右手：拇指根三段排在手背后面、压暗，指尖与指节提亮；两只手手背上虎口鼓起的那一块都柔柔地提亮（bulge）。
//   （12-07 试过手心朝上、微仰视看手背的姿态，用户看后定回手心朝下。）
// 右手（god 为真）：从右上方伸来，手背朝上；指根一线是斜的（从食指往小指一节节往腕那边退），
//   食指往左下伸、指尖点在左手指尖上；中指长长地垂下、末节往回勾；无名指几乎竖着垂；小指短、半藏在拇指后面；
//   拇指在最前面、从掌下斜着往左下垂。虎口在掌下、背光：那一片和拇指根都压暗（dim），也排在手背后面，不在手背上划出亮线；
//   拇指的指尖、指节和指根各提亮一点、柔柔地过渡开（glow），拇指才从暗处显出来。
// 拇指的结构（照手部解剖）：掌骨从腕根起，拇指根关节在掌长的一半处；腕根到拇指根是一团鱼际肌；拇指根到食指根之间是虎口的蹼；
// 两节指骨，近节约为食指近节的四分之三，远节略短。
// o：sgn 拇指在哪一侧（-1 在上，+1 在下）；z 拇指根三段的前后；zt 两节指骨的前后；dim 拇指根三段受光的折扣。返回拇指根、指节、指尖。
function thumbOf(c, seg, o, mcp, th, lens, curl) {
    const s = o.sgn;
    seg([4, 8 * s], [mcp[0] - 4, mcp[1] - 5 * s], 13.5, 10.5, 'thenar', o.z, o.dim);
    seg([10, 12 * s], mcp, 11, 9.8, 'thumb', o.z + 0.05, o.dim);
    seg([mcp[0] + 2, mcp[1] - 4 * s], o.web, 8.5, 6.5, 'web', o.z - 0.05, o.dim);
    const tip = fingerChain(c, 'thumb', o.zt, mcp, th, lens, [curl], 9.6, 6.9);
    return {mcp, ip: [mcp[0] + lens[0] * Math.cos(th), mcp[1] + lens[0] * Math.sin(th)], tip};
}
function handShape(god) {
    const c = [];
    const seg = (a, b, ra, rb, tag, z, dim = 1) => c.push({a, b, ra, rb, tag, z, tip: false, dim});
    // 只露一小截腕
    // 左手的小臂从左下斜着进来（用户 12-07 在截图上画的两条外轮廓的角度）：近腕一段平一些，往外越斜
    if (god) seg([-55, -4], [0, 3], 15.5, 14, 'arm', 1);
    // 手背靠腕那一截也跟着往下收：掌骨的起点和腕都挪低一些，上沿从手背中段起往左下弯下去，不是一路平着出画
    //   （这只手放得大，腕就在屏幕边上，画面里看到的"腕"其实是掌根那一截，所以从掌背中段就开始往下弯）
    else { seg([-16, 26], [4, 14], 15.5, 15, 'arm', 1); seg([-50, 50], [-16, 26], 16, 15.5, 'arm', 0.95); }
    // 掌骨四根，从腕散到各指根；中间再垫一段把手掌填实（比腕宽）
    const K = god ? [[80, -10], [72, -5], [64, -0.5], [56, 3.5]] : [[80, -10], [79, -4.5], [76, 1], [70, 6]];
    seg(god ? [2, 1] : [4, 14], [god ? 50 : 56, 0], god ? 16 : 15.5, 16.5, 'back', 1.4);
    K.forEach((k, i) => seg(god ? [8, -5 + i * 3.5] : [20, 6 + i * 3.5], k, 11.5 - i * 0.6, 10 - i * 0.6, 'back', 1.5 - i * 0.05));
    let tip, glow = [];
    // 虎口在手背一侧鼓起的那一块（第一骨间背侧肌）：从手背中段往拇指根那边柔柔地提亮，显出凸起
    let bulge = [[32, 6, 17, 0.24], [52, 9, 17, 0.3]];
    if (!god) {
        tip = fingerChain(c, 'index', 2, K[0], -0.04, [42, 25, 19], [-0.04, -0.05], 8.8, 6.2);
        fingerChain(c, 'middle', 1.2, K[1], 0.16, [40, 25, 18], [0.84, 0.66], 8.8, 6.2);
        fingerChain(c, 'ring', 1.0, K[2], 0.2, [37, 23, 17], [0.92, 0.7], 8.4, 5.9);
        fingerChain(c, 'pinky', 0.8, K[3], 0.26, [29, 18, 15], [1.02, 0.76], 7.4, 5.2);
        const t = thumbOf(c, seg, {sgn: 1, z: 1.3, zt: 3.05, dim: 0.58, web: [76, 5]}, [42, 25], 0.0, [31, 23], -0.1);
        glow = [[...t.tip, 9, 0.3], [...t.ip, 10, 0.24], [...t.mcp, 12, 0.3]];
        // 左手虎口：靠腕那一块三角压暗一点；虎口窝外沿一道细窄的弧提亮（用户 12-07 在截图上圈的位置）
        bulge = [[30, 15, 14, -0.12], [53, 11, 6, 0.3], [55, 21, 6, 0.32]];
        // 食指根的指节在外轮廓上鼓出一个小三角（手背斜上去、到指节顶、再落到食指上）：排在手背后面，只露出鼓出来的那一点，不在手背里多划一道线
        //   指节顶往食指那边再接一段渐细的，轮廓从指节顶顺着弧落到食指上沿，不是一下断开
        seg([66, -12], [77, -16], 7, 7.5, 'back', 1.45); seg([77, -16], [96, -12], 7.5, 6.2, 'back', 1.45);
    } else {
        tip = fingerChain(c, 'index', 2, K[0], 0.27, [44, 26, 19], [0.1, 0.08], 8.6, 6.1);
        fingerChain(c, 'middle', 1.8, K[1], 0.55, [44, 28, 20], [0.42, 0.3], 8.6, 6.1);
        fingerChain(c, 'ring', 1.6, K[2], 0.85, [40, 26, 18], [0.26, 0.16], 8.2, 5.8);
        fingerChain(c, 'pinky', 1.4, K[3], 1.0, [28, 17, 13], [0.24, 0.16], 7.3, 5.1);
        const t = thumbOf(c, seg, {sgn: 1, z: 1.3, zt: 3.05, dim: 0.58, web: [72, 6]}, [44, 19], 0.78, [26, 20], 0.14);
        glow = [[...t.tip, 9, 0.34], [...t.ip, 10, 0.26], [...t.mcp, 12, 0.3]];
    }
    // 红线要用的几处：食指中节（右手绕一圈）、食指近节与近指尖的上沿、手腕
    const ix = c.filter(q => q.tag === 'index' && q.a !== q.b), prox = ix[0], mid = ix[1], last = ix[2];
    const ang = Math.atan2(mid.b[1] - mid.a[1], mid.b[0] - mid.a[0]), r = (mid.ra + mid.rb) / 2 + 1.2;
    const above = (q, d) => { const a = Math.atan2(q.b[1] - q.a[1], q.b[0] - q.a[0]), cx = (q.a[0] + q.b[0]) / 2, cy = (q.a[1] + q.b[1]) / 2; return [cx + Math.sin(a) * (q.ra + d), cy - Math.cos(a) * (q.ra + d)]; };
    const meta = {
        glow, bulge,
        ring: [(mid.a[0] + mid.b[0]) / 2, (mid.a[1] + mid.b[1]) / 2, r, ang],
        nearTip: above(last, 1.5), proxTop: above(prox, 2), midTop: above(mid, 1.5), midBot: (() => { const a = Math.atan2(mid.b[1] - mid.a[1], mid.b[0] - mid.a[0]), d = mid.ra + 1.5, u = 0.15; return [lerp(mid.a[0], mid.b[0], u) - Math.sin(a) * d, lerp(mid.a[1], mid.b[1], u) + Math.cos(a) * d]; })(), distal: [last.a, last.b, Math.max(last.ra, last.rb)],
        wrist: god ? [30, 4, 23] : [28, 9, 23]
    };
    return {caps: c, tip, K, meta};
}
// 本地坐标 → 屏幕：先按左右镜像、放大，再转一个角度，最后平移到位（右手转成从右上斜着伸下来）
const handXf = (pose, lx, ly) => { const x = pose.side * pose.k * lx, y = pose.k * ly; return [pose.ox + x * pose.c - y * pose.s, pose.oy + x * pose.s + y * pose.c]; };
const LIGHT = (() => { const v = [0.12, -0.9, 0.42], l = Math.hypot(...v); return v.map(x => x / l); })();
// 两只手在 w×h 的屏上摆在哪（不取点）：两只手贴着左右两边，手腕正落在屏幕边上，小臂全在画外；
// 按"左腕到右腕正好铺满一屏宽"定大小。竖屏两只手都斜一些，好放大。红线素材按画它的那张屏的摆法换算，也用这个。
function handPoses(w, h) {
    const portrait = h > w * 1.2, TH = portrait ? [-0.65, -0.85] : [-0.13, -0.3], cy = h * 0.45, gap = Math.max(18, w * 0.05), oh = 4;
    const span = [false, true].map((god, i) => {
        const {tip} = handShape(god), p = {side: god ? -1 : 1, k: 1, c: Math.cos(TH[i]), s: Math.sin(TH[i]), ox: 0, oy: 0};
        return Math.abs(handXf(p, tip[0], tip[1])[0] - handXf(p, 0, 3)[0]);
    });
    const k = (w - gap + 2 * oh) / (span[0] + span[1]), tipLx = -oh + span[0] * k;
    return [false, true].map(god => {
        const {tip, meta} = handShape(god), side = god ? -1 : 1, th = TH[god ? 1 : 0];
        const pose = {side, k, c: Math.cos(th), s: Math.sin(th), ox: 0, oy: 0, portrait};
        const sx = portrait ? -w * 0.05 : 0, target = god ? [tipLx + gap + sx, cy - 1] : [tipLx + sx, cy + 2 + h * 0.045], t0 = handXf(pose, tip[0], tip[1]);
        pose.ox = target[0] - t0[0]; pose.oy = target[1] - t0[1];
        pose.tip = target; pose.meta = meta;
        return pose;
    });
}
// 两只手对上时整只的位移（见 handOffset）：右手指尖从上面轻轻搭在左手指尖上、略靠后一点
function contactOffsets(poses) {
    const m = [(poses[0].tip[0] + poses[1].tip[0]) / 2, (poses[0].tip[1] + poses[1].tip[1]) / 2];
    return poses.map((pose, i) => { const R0 = 8 * pose.k, g = [m[0] + (i ? -0.3 : 0.3) * R0, m[1] + (i ? -0.5 : 0.5) * R0]; return [g[0] - pose.tip[0], g[1] - pose.tip[1]]; });
}
function layoutHands() {
    HANDS = [];
    HAND_POSE = handPoses(W, H);
    const k = HAND_POSE[0].k, zoom = Math.max(1, Math.sqrt(k / 0.95)), spacing = 3.1 * zoom;
    for (const god of [false, true]) {
        const {caps, tip, meta} = handShape(god), side = god ? -1 : 1, salt = god ? 7919 : 0, pose = HAND_POSE[god ? 1 : 0];
        let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
        for (const q of caps) { const r = Math.max(q.ra, q.rb); x0 = Math.min(x0, q.a[0] - r, q.b[0] - r); x1 = Math.max(x1, q.a[0] + r, q.b[0] + r); y0 = Math.min(y0, q.a[1] - r, q.b[1] - r); y1 = Math.max(y1, q.a[1] + r, q.b[1] + r); }
        const g = spacing / k;
        let n = 0;
        for (let ly = y0; ly <= y1; ly += g) for (let lx = x0; lx <= x1; lx += g) {
            n++;
            const jx = lx + (hash(n * 31 + salt) - 0.5) * g * 0.7, jy = ly + (hash(n * 37 + salt) - 0.5) * g * 0.7;
            // 包住这个点的各段，归离人最近的那一段；顺便记下离它最近、在它前面的那一段有多远（投下的阴影）
            let top = null, topZ = -1e9, inside = 0, front = 1e9;
            const hits = caps.map(q => {
                const vx = q.b[0] - q.a[0], vy = q.b[1] - q.a[1], u = clamp(((jx - q.a[0]) * vx + (jy - q.a[1]) * vy) / (vx * vx + vy * vy || 1));
                const px = q.a[0] + vx * u, py = q.a[1] + vy * u, r = lerp(q.ra, q.rb, u), ox = jx - px, oy = jy - py, dist = Math.hypot(ox, oy);
                return {q, u, r, ox, oy, dist, e: dist - r};
            });
            for (const hInfo of hits) if (hInfo.e < 0) { inside++; if (hInfo.q.z > topZ) { topZ = hInfo.q.z; top = hInfo; } }
            if (!top) continue;
            for (const hInfo of hits) if (hInfo.q.z > topZ + 0.05 && hInfo.e >= 0) front = Math.min(front, hInfo.e);
            const [sx, sy] = handXf(pose, jx, jy);
            if (sx < -20 || sx > W + 20 || sy < -20 || sy > H + 20) continue;
            // 法线：那一段圆柱的截面（两头是球面），侧向转到屏幕上
            const v = clamp(top.dist / top.r), lx0 = top.dist ? top.ox / top.dist : 0, ly0 = top.dist ? top.oy / top.dist : 0;
            const nxs = side * lx0 * pose.c - ly0 * pose.s, nys = side * lx0 * pose.s + ly0 * pose.c, nz = Math.sqrt(1 - v * v);
            const nx = nxs * v, ny = nys * v, lam = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]) * (top.q.dim || 1);
            // 素描关系：亮面、明暗交界线（略压暗的一带）、暗面、底边的反光；前一段压在后一段上的轮廓是暗线；前面那段投下的影子
            const rem = top.r - top.dist, edge = rem < 1.7 ? 1 - rem / 1.7 : 0, crease = inside > 1 ? edge : 0, rim = inside === 1 ? edge : 0;
            const shadow = front < 4 ? 0.5 + 0.5 * front / 4 : 1, refl = 0.14 * v ** 3 * Math.max(0, nxs * 0.15 + nys * 0.99);
            // 拇指的指尖和指节提亮一点，按距离柔柔地过渡
            let gl = 0;
            if (top.q.tag === 'thumb' || top.q.tag === 'web' || top.q.tag === 'thenar') for (const [gx, gy, gr, ga] of meta.glow) gl += ga * Math.exp(-((jx - gx) ** 2 + (jy - gy) ** 2) / (gr * gr));
            if (top.q.tag === 'back' || top.q.tag === 'web' || top.q.tag === 'thenar') for (const [gx, gy, gr, ga] of meta.bulge) gl += ga * Math.exp(-((jx - gx) ** 2 + (jy - gy) ** 2) / (gr * gr));
            // 食指指尖那一节的外轮廓勾亮（纸上勾深）一圈：对上时两个指尖不融在一起
            const tipEdge = top.q.tag === 'index' && top.q.tip && rem < 3.2 ? 1 - rem / 3.2 : 0;
            const lit = clamp(tipEdge * 0.6 + gl * 0.8 + (0.04 + 0.96 * lam ** 1.5 - 0.07 * gauss(lam, 0.14, 0.07) + refl * 1.3 + 0.3 * rim) * shadow * (1 - 0.7 * crease));
            const ink = clamp(tipEdge * 0.5 - gl * 0.5 + (0.1 + 0.62 * (1 - lam) ** 1.3 + 0.08 * gauss(lam, 0.14, 0.07) - refl * 0.8 + 0.12 * rim) * (2 - shadow) * (1 + 0.9 * crease) * 0.82);
            HANDS.push({x: sx, y: sy, god, lit, ink, h: hash(n * 13 + salt), u: clamp((jx + 20) / (tip[0] + 20)), tipNear: top.q.tag === 'index' && top.q.tip,
                gi: NOISE_IDX[(hash(n * 17 + salt) * NOISE_IDX.length) | 0], size: 4.5 * zoom * (0.88 + hash(n * 19 + salt) * 0.28)});
        }
    }
    HAND_TIPS = {a: HAND_POSE[0].tip, b: HAND_POSE[1].tip, m: [(HAND_POSE[0].tip[0] + HAND_POSE[1].tip[0]) / 2, (HAND_POSE[0].tip[1] + HAND_POSE[1].tip[1]) / 2], gap: Math.max(18, W * 0.05)};
    THREAD_ART = buildThreadArt();
}
const easeInOut = u => (u = clamp(u)) < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2;
const easeSine = u => 0.5 - 0.5 * Math.cos(Math.PI * clamp(u));
// 两只手此刻整只的位移：没点时各自上下缓缓浮着（一左一右错开）；点下去后整只往中间送，指尖对上（不拉长手指）
// 对上前的犹豫（12-07 用户定）：右手先往前探出一半多、停在那；左手也探出去一点，又缩回来（缩得快些）；然后两只手一起送上去对上。
// 每只手往「目标进度」走用的是临界阻尼的弹簧（不回弹），目标一换手就带着当时的速度顺过去，不是走一下停一下。
// [时刻（秒）, 目标进度 0–1, 弹簧快慢]；最后一段把弹簧剩下的那一点在对上前柔柔地补齐，正好 TOUCH.meet 时对上。
const APPROACH_PLAN = {
    right: [[0.1, 0.7, 5.5], [1.3, 1, 5.5]],                    // 先探出、停住
    left: [[0.5, 0.6, 7], [0.95, 0.05, 10], [1.3, 1, 5.5]]      // 探出去又缩回（缩得快些）
};
const APPROACH = (() => {
    const DT = 1 / 240, N = Math.ceil(TOUCH.meet / DT) + 1;
    // 下标 0 是左手、1 是右手（同 HAND_POSE）
    return [APPROACH_PLAN.left, APPROACH_PLAN.right].map(plan => {
        const out = new Float32Array(N);
        let x = 0, v = 0;
        for (let i = 0; i < N; i++) {
            const t = i * DT, cur = plan.filter(p => t >= p[0]).pop(), target = cur ? cur[1] : 0, w = cur ? cur[2] : 6;
            v += (w * w * (target - x) - 2 * w * v) * DT; x += v * DT;
            out[i] = x;
        }
        const t1 = plan[plan.length - 1][0], rest = 1 - out[N - 1];
        for (let i = 0; i < N; i++) out[i] += rest * smooth((i * DT - t1) / (TOUCH.meet - t1));
        return out;
    });
})();
function approach(god, tc) {
    const tab = APPROACH[god ? 1 : 0], f = clamp(tc / TOUCH.meet) * (tab.length - 1), i = Math.floor(f);
    return i >= tab.length - 1 ? 1 : lerp(tab[i], tab[i + 1], f - i);
}
function handOffset(god, tc) {
    const pose = HAND_POSE[god ? 1 : 0], mv = tc < 0 ? 0 : approach(god, tc), m = HAND_TIPS.m;
    const drift = Math.sin(preT * 1.15 + (god ? 2.4 : 0)) * H * 0.013 * smooth(preT / 1.2) * (1 - mv);
    // 对上时不是指尖顶指尖（会连成一根），而像参考图那样：右手指尖从上面轻轻搭在左手指尖上、略靠后一点
    const R0 = 8 * pose.k, goal = [m[0] + (god ? -0.3 : 0.3) * R0, m[1] + (god ? -0.5 : 0.5) * R0];
    return [(goal[0] - pose.tip[0]) * mv, (goal[1] - pose.tip[1]) * mv + drift];
}
// 指尖之间那一小片背景字的亮度（墙按它把那几格换成代码、提亮）：没点时呼吸，对上时一亮，随后退掉
function preGlow() {
    if (!pre || !HAND_TIPS) return 0;
    const tc = touchAt < 0 ? -1 : preT - touchAt;
    // 12-07 用户：呼吸那一片不够显，提亮、呼吸的起伏也拉开一些
    if (tc < 0) return smooth((preT - 0.9) / 1.6) * (0.78 + 0.42 * Math.sin(preT * 1.7));
    if (tc < TOUCH.meet) return lerp(1.2, 1.7, tc / TOUCH.meet);
    return 1.7 * Math.exp(-(tc - TOUCH.meet) / 0.5);
}
// 对上那一下的涟漪：从对上的点往外荡开三圈，一圈比一圈弱；只荡到指尖周围一小片（约短边的三分之一）为止，
// 越往外越淡、圈也越散，到边上柔柔地没了，不铺满整页（12-07 用户：克制）。墙上的字和手上的字点都跟着轻轻一推、一亮
const RIPPLE_AMP = [1, 0.5, 0.24];
function preRipple(x, y) {
    if (!pre || touchAt < 0 || !HAND_TIPS) return 0;
    const age = preT - touchAt - TOUCH.meet;
    if (age < 0 || age > 2.2) return 0;
    const m = HAND_TIPS.m, d = Math.hypot(x - m[0], y - m[1]), R = Math.min(W, H) * 0.34;
    if (d > R) return 0;
    const v = R / 1.5, fall = (1 - smooth(d / R)) ** 1.6, band = clamp(Math.min(W, H) * 0.028, 12, 26) * (1 + 1.2 * d / R);
    let w = 0;
    for (let i = 0; i < 3; i++) {
        const a = age - i * 0.32;
        if (a <= 0) continue;
        const e = (d - a * v) / band;
        w += Math.exp(-e * e) * RIPPLE_AMP[i] * (1 - smooth(a / 1.8));
    }
    return w * fall;
}
// 红线：左下画外进来的线头 → 左腕松松绕一圈多 → 软软地塌在手背上、往食指去 → 顺着食指、一笔顺过两个对上的指尖 → 顺着右手食指上沿、搭过手背
// → 右腕绕一圈半 → 线头顺着小臂出画。两只手走法不一样，像心迹页里那条线：一段段三次曲线，
// 接口处顺着切线接（不折），弧度有大有小；绕圈不规整（半径、松紧、斜度都在变）。整根随时间很慢地呼吸（兜和塌下去的深浅在变）。
// 第三个分量 z 是前后（>0 压在手上面）。绕的位置由 handShape 给出（meta）。
// 12-07 起换成用户画的素材（见下面 buildThreadArt）；这一版只在素材没读到时兜底。
function threadPoints(offs) {
    if (!THREAD_ART) return threadPointsProc(offs);
    const [L, R] = HAND_POSE, A = THREAD_ART, tw = preT, k = L.k, out = [];
    let s = 0;
    for (let i = 0; i < A.main.length; i++) {
        const [lxL, lyL, lxR, lyR, w, , z] = A.main[i], a = handXf(L, lxL, lyL), b = handXf(R, lxR, lyR);
        // 很轻地呼吸：沿着线慢慢起伏一像素上下，线头那两截多一点
        const tail = Math.max(0, 1 - Math.min(i, A.main.length - 1 - i) / 120), wob = (0.7 + 2.2 * tail) * k * Math.sin(tw * 0.8 + i * 0.035);
        const q = {x: lerp(a[0] + offs[0][0], b[0] + offs[1][0], w), y: lerp(a[1] + offs[0][1], b[1] + offs[1][1], w) + wob, front: z >= 0.5, z, s: 0};
        if (out.length) { const p = out[out.length - 1]; s += Math.hypot(q.x - p.x, q.y - p.y); q.s = s; }
        out.push(q);
    }
    // 收拢成一点的地方：对上那一点附近、两只手各占一半的那一段里离它最近的
    const m = HAND_TIPS.m;
    let ci = -1, best = 1e9;
    for (let i = 0; i < out.length; i++) {
        const w = A.main[i][4];
        if (w < 0.25 || w > 0.75) continue;
        const d = Math.hypot(out[i].x - m[0], out[i].y - m[1]);
        if (d < best) { best = d; ci = i; }
    }
    if (ci < 0) ci = out.length >> 1;
    return {pts: out, C: [out[ci].x, out[ci].y], sC: out[ci].s, total: s};
}
// 用户画的红线素材（thread-art.js：在哪张屏上画的、主线一串点与前后、前景虚线几条）换算到手上：
// 每一点在画它那张屏的摆法下（两只手对上时）换成两只手各自的手上坐标，再按它离哪只手近定两边的分量；
// 换了屏，两只手怎么摆，线就跟着怎么走。横屏用桌面那份，竖屏用手机那份。
function buildThreadArt() {
    const src = window.THREAD_ART_SRC && window.THREAD_ART_SRC[H > W * 1.2 ? 'mobile' : 'desktop'];
    if (!src) return null;
    const base = handPoses(src.W, src.H), offs = contactOffsets(base);
    const inv = (pose, off, x, y) => {
        const dx = x - off[0] - pose.ox, dy = y - off[1] - pose.oy, X = dx * pose.c + dy * pose.s, Y = -dx * pose.s + dy * pose.c;
        return [X / (pose.side * pose.k), Y / pose.k];
    };
    // 两只手的「脊」：腕到食指尖那一段（画素材那张屏上的位置）
    const spine = base.map((p, i) => { const a = handXf(p, 0, 3), b = handXf(p, ...handShape(!!i).tip); return [[a[0] + offs[i][0], a[1] + offs[i][1]], [b[0] + offs[i][0], b[1] + offs[i][1]]]; });
    const dseg = (p, [a, b]) => { const vx = b[0] - a[0], vy = b[1] - a[1], u = clamp(((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / (vx * vx + vy * vy)); return Math.hypot(p[0] - a[0] - vx * u, p[1] - a[1] - vy * u); };
    const main = src.main.map(([x, y, front]) => {
        const dL = dseg([x, y], spine[0]), dR = dseg([x, y], spine[1]), w = smooth((dL / (dL + dR + 1e-6) - 0.5) * 2.5 + 0.5);
        return [...inv(base[0], offs[0], x, y), ...inv(base[1], offs[1], x, y), w, front];
    });
    // 前后的深浅沿线柔一下（前后约 28 像素内渐变），绕到手后再出来不是一下切换
    const R = 14, gs = Array.from({length: 2 * R + 1}, (_, j) => Math.exp(-((j - R) ** 2) / (2 * 6 * 6)));
    main.forEach((p, i) => { let a = 0, sw = 0; for (let j = -R; j <= R; j++) { const q = src.main[Math.min(src.main.length - 1, Math.max(0, i + j))]; a += q[2] * gs[j + R]; sw += gs[j + R]; } p.push(a / sw); });
    // 前景线：先把画的弧再顺一遍（大窗口的平滑），飘起来弧更柔
    const soft = pts => pts.map((_, i) => { let x = 0, y = 0, sw = 0; for (let j = -10; j <= 10; j++) { const q = pts[Math.min(pts.length - 1, Math.max(0, i + j))], g = Math.exp(-(j * j) / 32); x += q[0] * g; y += q[1] * g; sw += g; } return [x / sw, y / sw]; });
    const md = Math.min(src.W, src.H);
    // 两头顺着走向再往画外接长一大截：风吹得再厉害，线头也不会飘进画面
    const extend = pts => {
        const ext = (p, q) => { const dx = p[0] - q[0], dy = p[1] - q[1], l = Math.hypot(dx, dy) || 1; return Array.from({length: 12}, (_, i) => [p[0] + dx / l * md * 0.04 * (i + 1), p[1] + dy / l * md * 0.04 * (i + 1)]); };
        const n = pts.length;
        return [...ext(pts[0], pts[Math.min(n - 1, 6)]).reverse(), ...pts, ...ext(pts[n - 1], pts[Math.max(0, n - 7)])];
    };
    return {main, fg: src.fg.map(g => ({w: g.w / md, pts: extend(soft(g.pts)).map(([x, y]) => [x / src.W, y / src.H])}))};
}
// 镜头前的那几根（素材里的紫色）：离镜头近、虚着，像被风吹着轻轻飘；跟着主线缠过去的进度淡入，收线时淡出、往外飘开一点。
// 景深按真的来：一根线上离镜头越近（越靠画面外缘）越粗、越虚、越淡，往里走渐渐变细、变实；
// 画法是沿线一粒粒铺软边的圆点（高斯样的一粒），点的大小就是那一处的虚的程度，粗细、虚实沿线连续地变，不是一层层切出来的。
// 风：沿线往前传的几道长波叠在一起，再乘一阵一阵的风势（时强时弱），整根还慢慢地漂。
const FORE_SPRITE = {};
function foreSprite(red) {
    const key = red.join(',');
    if (FORE_SPRITE[key]) return FORE_SPRITE[key];
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    for (const [o, a] of [[0, 1], [0.2, 0.82], [0.4, 0.46], [0.6, 0.17], [0.8, 0.04], [1, 0]]) gr.addColorStop(o, rgba(red, a));
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    return (FORE_SPRITE[key] = c);
}
function drawForeThreads(tc) {
    if (!THREAD_ART || !THREAD_ART.fg.length || tc < TOUCH.grow0) return;
    const fin = smooth((tc - TOUCH.grow0) / (TOUCH.grow1 - TOUCH.grow0)), fout = 1 - smooth((tc - TOUCH.hold) / (TOUCH.gather - TOUCH.hold) * 1.15);
    const vis = fin * fout;
    if (vis <= 0.01) return;
    const dark = mode === 'dark', red = PAL[mode].red, md = Math.min(W, H), tw = preT, spread = 1 - fout, img = foreSprite(red);
    const A = md * 0.05, k1 = 2 * Math.PI / (md * 1.4), k2 = 2 * Math.PI / (md * 0.62), k3 = 2 * Math.PI / (md * 0.31);
    ctx.save();
    THREAD_ART.fg.forEach((g, gi) => {
        const n = g.pts.length, seed = gi * 2.3 + 0.7, pts = [];
        const gust = 0.72 + 0.22 * Math.sin(tw * 0.41 + seed) + 0.14 * Math.sin(tw * 1.13 + seed * 1.7);
        let s = 0;
        for (let i = 0; i < n; i++) {
            const p = g.pts[i], a = g.pts[Math.max(0, i - 1)], b = g.pts[Math.min(n - 1, i + 1)];
            const tx = (b[0] - a[0]) * W, ty = (b[1] - a[1]) * H, tl = Math.hypot(tx, ty) || 1;
            if (i) s += Math.hypot((p[0] - g.pts[i - 1][0]) * W, (p[1] - g.pts[i - 1][1]) * H);
            const d = A * gust * (0.55 * Math.sin(s * k1 - tw * 1.25 + seed) + 0.3 * Math.sin(s * k2 - tw * 2.0 + seed * 2.1) + 0.12 * Math.sin(s * k3 + tw * 0.85 + seed));
            const x = p[0] * W, y = p[1] * H, ox = (x - W / 2) * 0.06 * spread, oy = (y - H / 2) * 0.06 * spread;
            pts.push([x - ty / tl * d + ox + Math.sin(tw * 0.3 + seed) * A * 0.35, y + tx / tl * d + oy + Math.cos(tw * 0.27 + seed) * A * 0.3]);
        }
        // 沿线铺点：每处离镜头多近（越靠画面外缘越近），定粗细、虚的程度和浓淡
        const base = Math.max(2.5, g.w * md);
        let carry = 0;
        for (let i = 1; i < pts.length; i++) {
            const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], L = Math.hypot(x1 - x0, y1 - y0);
            const r0 = Math.hypot((x0 - W / 2) / (W / 2), (y0 - H / 2) / (H / 2)) / Math.SQRT2, near = smooth((r0 - 0.42) / 0.55);
            const rad = base * lerp(0.45, 1.25, near) * lerp(1.0, 2.6, near), peak = lerp(0.85, 0.26, near), step = Math.max(1.2, rad * 0.32);
            ctx.globalAlpha = Math.min(1, peak * step / (rad * 0.85)) * vis * (dark ? 1 : 0.8);
            let u = carry;
            while (u < L) {
                const f = u / L, x = lerp(x0, x1, f), y = lerp(y0, y1, f);
                ctx.drawImage(img, x - rad, y - rad, rad * 2, rad * 2);
                u += step;
            }
            carry = u - L;
        }
    });
    ctx.restore();
}
function threadPointsProc(offs) {
    const [L, R] = HAND_POSE, Lm = L.meta, Rm = R.meta, tw = preT;
    const P = (pose, off, p) => { const s = handXf(pose, p[0], p[1]); return [s[0] + off[0], s[1] + off[1]]; };
    const unit = (a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [dx / l, dy / l]; };
    const head = pts => unit(pts[0], pts[1]), tailDir = pts => unit(pts[pts.length - 2], pts[pts.length - 1]);
    // 不规整的绕圈：沿被绕那一截的走向斜着套，半径、扁度、往前错开的量都随角度变
    const loop = (pose, off, w, turns, from, dir, ang, seed) => {
        const n = Math.round(26 * turns), ca = Math.cos(ang), sa = Math.sin(ang), out = [];
        for (let i = 0; i <= n; i++) {
            const q = i / n, ph = from + dir * q * turns * Math.PI * 2;
            const rr = w[2] * (1.02 + 0.09 * Math.sin(ph * 1.7 + seed) + 0.05 * Math.sin(ph * 3.1 + seed * 2));
            const u = Math.sin(ph) * w[2] * (0.3 + 0.1 * Math.sin(ph * 1.3 + seed)) + (q - 0.5) * 9 * dir + 2.5 * Math.sin(ph * 0.9 + seed), v = Math.cos(ph) * rr;
            const s = P(pose, off, [w[0] + u * ca - v * sa, w[1] + u * sa + v * ca]);
            out.push([s[0], s[1], Math.sin(ph)]);
        }
        return out;
    };
    // 一段三次曲线：从 a 顺着 ta 出去、顺着 tb 到 b；la、lb 是两头的把手长，bend 把两个把手一起往某个方向拽（塌下去或兜起来）
    const cubic = (a, c1, c2, b, z, out) => {
        const n = Math.max(6, Math.round((Math.hypot(c1[0] - a[0], c1[1] - a[1]) + Math.hypot(c2[0] - c1[0], c2[1] - c1[1]) + Math.hypot(b[0] - c2[0], b[1] - c2[1])) / 4));
        for (let i = 1; i <= n; i++) {
            const t = i / n, m = 1 - t;
            out.push([m * m * m * a[0] + 3 * m * m * t * c1[0] + 3 * m * t * t * c2[0] + t * t * t * b[0], m * m * m * a[1] + 3 * m * m * t * c1[1] + 3 * m * t * t * c2[1] + t * t * t * b[1], z]);
        }
    };
    // bend 不为零时分成两段：中点往 bend 那边偏，中点处顺着弦走；两头严格顺着 ta、tb，接口处不折
    const bez = (a, ta, b, tb, la, lb, bend = [0, 0], z = 1) => {
        const out = [];
        if (!bend[0] && !bend[1]) { cubic(a, [a[0] + ta[0] * la, a[1] + ta[1] * la], [b[0] - tb[0] * lb, b[1] - tb[1] * lb], b, z, out); return out; }
        const M = [(a[0] + b[0]) / 2 + bend[0], (a[1] + b[1]) / 2 + bend[1]], tm = unit(a, b), h = Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.22;
        cubic(a, [a[0] + ta[0] * la * 0.55, a[1] + ta[1] * la * 0.55], [M[0] - tm[0] * h, M[1] - tm[1] * h], M, z, out);
        cubic(M, [M[0] + tm[0] * h, M[1] + tm[1] * h], [b[0] - tb[0] * lb * 0.55, b[1] - tb[1] * lb * 0.55], b, z, out);
        return out;
    };
    const k = L.k, br = (f, ph) => 1 + 0.18 * Math.sin(tw * f + ph);
    const xy = p => [p[0], p[1]];
    // 左腕：线头从画外（左下）软软地进来，从腕下面起绕一圈多一点，从前面出来
    const wl = loop(L, offs[0], Lm.wrist, 1.25, 0, 1, 0.12, 0.7);
    const t0 = [wl[0][0] - 52 * k, wl[0][1] + 78 * k];
    const tailL = [[t0[0], t0[1], 1], ...bez(t0, [0.25, -0.97], xy(wl[0]), head(wl), 34 * k * br(0.8, 0.3), 16 * k, [Math.sin(tw * 0.9) * 6 * k, 0])];
    const ptL = P(L, offs[0], Lm.proxTop), ntL = P(L, offs[0], Lm.nearTip), ptR = P(R, offs[1], Rm.proxTop), ntR = P(R, offs[1], Rm.nearTip);
    const aL = unit(ptL, ntL), aR = unit(ntR, ptR), across = unit(ntL, ntR), mixd = (u, v) => unit([0, 0], [u[0] + v[0], u[1] + v[1]]);
    // 左腕到指尖一笔下来：中间松松地塌在手背上
    const dl = Math.hypot(ntL[0] - wl[wl.length - 1][0], ntL[1] - wl[wl.length - 1][1]);
    const runL = bez(xy(wl[wl.length - 1]), tailDir(wl), ntL, mixd(aL, across), dl * 0.45, dl * 0.5, [0, 9 * k * br(0.7, 0)]);
    const idxL = [];
    // 两个指尖之间：一笔顺过去，对上的那一点就在这段弧上（不在指尖处折角）
    const tipGap = Math.hypot(ntR[0] - ntL[0], ntR[1] - ntL[1]);
    const mid = bez(ntL, mixd(aL, across), ntR, mixd(across, aR), tipGap * 0.4 + 4 * k, tipGap * 0.4 + 4 * k);
    // 右手（用户 12-07 画的走法）：从右手食指末节上沿翻过去、绕到食指背后，在中节底下露出来，
    // 顺着食指往指根走一小段，再斜着兜上手背、平平地落到腕上，绕一圈半，线头顺着小臂出画（往右）
    const mbR = P(R, offs[1], Rm.midBot), dw = Math.hypot(mbR[0] - ntR[0], mbR[1] - ntR[1]);
    const tq = 0.6, aDown = [aR[0] * Math.cos(tq) - aR[1] * Math.sin(tq), aR[0] * Math.sin(tq) + aR[1] * Math.cos(tq)];
    const idxR = bez(ntR, mixd(across, aR), mbR, aDown, dw * 0.7, dw * 0.6, [0, 0], -1);
    const wr = loop(R, offs[1], Rm.wrist, 1.5, Math.PI, -1, -0.1, 4.3);
    const dr = Math.hypot(wr[0][0] - mbR[0], wr[0][1] - mbR[1]);
    // 露出来时先顺着食指底下往右走（比食指的走向往下压一些），再兜上去；两头的把手放长，走成一道 S
    const backR = bez(mbR, aDown, xy(wr[0]), head(wr), dr * 0.55 * br(0.6, 1.2), dr * 0.6);
    const we = xy(wr[wr.length - 1]), out0 = P(R, offs[1], [Rm.wrist[0] - 80, Rm.wrist[1] + 14]);
    const tailR = bez(we, tailDir(wr), [out0[0], out0[1] + Math.sin(tw * 0.9 + 1) * 5 * k], unit(we, out0), 18 * k, 26 * k, [0, 22 * k * br(0.7, 2.2)]);
    const all = [...tailL, ...wl.slice(1), ...runL, ...idxL, ...mid, ...idxR, ...backR, ...wr.slice(1), ...tailR];
    const C = [HAND_TIPS.m[0], HAND_TIPS.m[1] + 0.5], m0 = tailL.length + wl.length - 1 + runL.length + idxL.length;
    let ciFix = m0;
    for (let i = m0; i < m0 + mid.length; i++) if (Math.hypot(all[i][0] - C[0], all[i][1] - C[1]) < Math.hypot(all[ciFix][0] - C[0], all[ciFix][1] - C[1])) ciFix = i;
    C[0] = all[ciFix][0]; C[1] = all[ciFix][1];
    const out = [];
    for (const p of all) {
        const q = {x: p[0], y: p[1], front: p[2] > 0, s: 0};
        if (out.length) { const b = out[out.length - 1]; q.s = b.s + Math.hypot(q.x - b.x, q.y - b.y); }
        out.push(q);
    }
    return {pts: out, C, sC: out[Math.min(ciFix, out.length - 1)].s, total: out[out.length - 1].s};
}
// 画红线：从左边的线头起，一路缠到右边的线头（不急，带一点缓起缓收）；停一下；再从两头顺着原路往中间收，
// 和两只手由腕往指尖散开同时走，收到对上的那一点成一粒红点，往屏幕上端中间升上去、淡掉（之后红线从那里垂下来）。
function drawThread(th, tc, front) {
    if (!th || tc < TOUCH.grow0) return;
    const dark = mode === 'dark', red = PAL[mode].red, lw = clamp(HAND_POSE[0].k * 0.5, 1.4, 2.2);
    const grow = easeSine((tc - TOUCH.grow0) / (TOUCH.grow1 - TOUCH.grow0)) * th.total;
    const e = easeInOut((tc - TOUCH.hold) / (TOUCH.gather - TOUCH.hold)), lSide = th.sC, rSide = th.total - th.sC;
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = rgba(red, 1); ctx.fillStyle = rgba(red, 1); ctx.lineWidth = lw;
    if (dark) { ctx.shadowColor = rgba(red, 0.7); ctx.shadowBlur = 7 * DPR; }
    if (e < 1) {
        // 和手一样，靠近屏幕边的那几段渐隐：按淡的程度分几档，各画一笔
        // 用户画的线一直走到屏幕边上才出画，只在最边上一小截淡掉（不像手那样宽宽地隐）
        // 前后：每一点有个深浅 z（1 压在手上，0 绕到手背后，交界处沿线柔柔地过渡）；越往后越暗、越细、越淡，往背景色里沉
        const eW = clamp(Math.min(W, H) * 0.05, 16, 50), BK = 6, DK = 5, pts = th.pts;
        const paths = Array.from({length: DK}, () => Array.from({length: BK}, () => new Path2D()));
        for (let i = 1; i < pts.length; i++) {
            const p = pts[i], o = pts[i - 1];
            if (p.s > grow || p.front !== front) continue;
            if (p.s < th.sC ? th.sC - p.s > (1 - e) * lSide : p.s - th.sC > (1 - e) * rSide) continue;
            const fade = smooth(Math.min(p.x, W - p.x) / eW) ** 1.4 * smooth(Math.min(p.y, H - p.y) / eW) ** 1.4, b = Math.round(fade * (BK - 1));
            if (b <= 0) continue;
            const d = Math.round((p.z ?? (p.front ? 1 : 0)) * (DK - 1));
            paths[d][b].moveTo(o.x, o.y); paths[d][b].lineTo(p.x, p.y);
        }
        const shade = dark ? [10, 9, 11] : [236, 230, 219];
        for (let d = 0; d < DK; d++) {
            const z = d / (DK - 1);
            ctx.strokeStyle = rgba(mix(red, shade, (1 - z) * 0.62), 1); ctx.lineWidth = lw * lerp(0.68, 1, z);
            ctx.shadowBlur = dark ? 7 * DPR * z * z : 0;
            for (let b = 1; b < BK; b++) { ctx.globalAlpha = lerp(0.16, 1, z ** 1.4) * b / (BK - 1); ctx.stroke(paths[d][b]); }
        }
        ctx.strokeStyle = rgba(red, 1); ctx.lineWidth = lw; ctx.shadowBlur = dark ? 7 * DPR : 0;
    }
    // 收成的那一粒：往上升、变小、淡掉，后面拖一小截
    const u = (tc - TOUCH.gather + 0.12) / (TOUCH.rise - TOUCH.gather + 0.12);
    if (front && u > 0 && u < 1) {
        const C = th.C, T = [W / 2, -12], f = v => [lerp(C[0], T[0], easeInOut(v) ** 1.3), lerp(C[1], T[1], easeInOut(v) ** 1.3)];
        const P = f(u), Q = f(Math.max(0, u - 0.07)), a = 1 - smooth((u - 0.55) / 0.45);
        ctx.globalAlpha = a * 0.6; ctx.beginPath(); ctx.moveTo(Q[0], Q[1]); ctx.lineTo(P[0], P[1]); ctx.stroke();
        ctx.globalAlpha = a; ctx.beginPath(); ctx.arc(P[0], P[1], lw * lerp(1.6, 0.9, u), 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
}
// tc：点下去以后过了几秒（还没点是 -1）
function drawHands(tc) {
    if (!HAND_TIPS) return;
    const dark = mode === 'dark', m = HAND_TIPS.m, b8 = Math.floor(preT * 8), offs = [handOffset(false, tc), handOffset(true, tc)];
    const th = tc >= TOUCH.grow0 ? threadPoints(offs) : null, edgeW = clamp(Math.min(W, H) * 0.22, 60, 200);
    if (!HAND_TIPS.reach) HAND_TIPS.reach = HANDS.reduce((r, q) => Math.max(r, Math.hypot(q.x - m[0], q.y - m[1])), 1);
    drawThread(th, tc, false);
    ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over';
    // 右手指尖在前：它那一截（外加一线缝）挡住后面左手的字点，两个指尖的轮廓才分得开
    const RP = HAND_POSE[1], dA = handXf(RP, ...RP.meta.distal[0]), dB = handXf(RP, ...RP.meta.distal[1]), dR = RP.meta.distal[2] * RP.k + 3;
    dA[0] += offs[1][0]; dA[1] += offs[1][1]; dB[0] += offs[1][0]; dB[1] += offs[1][1];
    const dvx = dB[0] - dA[0], dvy = dB[1] - dA[1], dvv = dvx * dvx + dvy * dvy || 1;
    for (let i = 0; i < HANDS.length; i++) {
        const q = HANDS[i], off = offs[q.god ? 1 : 0];
        if (!q.god) { const px = q.x + off[0], py = q.y + off[1], u = clamp(((px - dA[0]) * dvx + (py - dA[1]) * dvy) / dvv); if (Math.hypot(px - dA[0] - dvx * u, py - dA[1] - dvy * u) < dR) continue; }
        // 从手腕往指尖慢慢显出来
        const appear = smooth((preT - q.u * 0.9 - q.h * 0.5) / 1.0);
        if (appear <= 0) continue;
        let x = q.x + off[0], y = q.y + off[1];
        // 靠近屏幕边的地方渐隐
        const edgeFade = smooth(Math.min(x, W - x) / edgeW) ** 1.4 * smooth(Math.min(y, H - y) / edgeW) ** 1.4;
        if (edgeFade <= 0.01) continue;
        // 暗面不掉进背景：素描里暗面也是一层实在的中灰，亮暗靠疏密和深浅一起分；纸上的亮面也留一层淡的笔触，轮廓才立得住
        let tone = FLAT_HANDS ? 0.8 : dark ? 0.12 + 0.88 * q.lit : 0.16 + 0.84 * q.ink, img = atlas.ink, gi = q.gi, size = q.size;
        if (q.h > 0.4 + tone * 0.85) continue;
        // 涟漪经过：往外轻轻一推、一亮
        const rp = preRipple(x, y);
        if (rp > 0.02) { const dx = x - m[0], dy = y - m[1], dd = Math.hypot(dx, dy) || 1; x += dx / dd * rp * 4; y += dy / dd * rp * 4; tone = Math.min(1, tone + rp * 0.25); }
        // 指尖一带有零星几个红字
        if (q.tipNear && q.h < 0.12) img = atlas.red;
        if (hash(i * 7 + b8) < 0.01) gi = CODE_IDX[(hash(i + b8) * CODE_IDX.length) | 0];
        // 碎：和红线往回收同时走，由腕往指尖一截截碎开——先乱码一闪，再碎成小的代码字、往外落进背景的字格里，慢慢和墙上的字一样淡
        if (tc >= 0) {
            const k = tc - (TOUCH.dissolve + (1 - Math.hypot(q.x - m[0], q.y - m[1]) / HAND_TIPS.reach) * (TOUCH.gather - TOUCH.hold) * 0.85 + q.h * 0.25);
            if (k > 0) {
                if (k < 0.15) { img = (k * 40 | 0) % 2 ? atlas.tints[0] : atlas.red; gi = CODE_IDX[(hash(i + (k * 60 | 0)) * CODE_IDX.length) | 0]; tone = Math.max(tone, 0.55); }
                else {
                    const s = (k - 0.15) / 0.9;
                    if (s >= 1) continue;
                    const dx0 = x - m[0], dy0 = y - m[1], dd = Math.hypot(dx0, dy0) || 1, push = 8 + q.h * 34;
                    const tx = (Math.floor((x + dx0 / dd * push) / CW) + 0.5) * CW, ty = (Math.floor((y + dy0 / dd * push * 0.6 + 10 * q.h) / CW) + 0.5) * CW, e = easeOut(s);
                    x = lerp(x, tx, e); y = lerp(y, ty, e);
                    gi = CODE_IDX[(hash(i * 5 + Math.floor((preT + q.h) * lerp(14, 3, s))) * CODE_IDX.length) | 0];
                    img = hash(i * 11) < 0.18 ? atlas.red : hash(i * 13) < 0.4 ? atlas.tints[3] : atlas.ink;
                    size = lerp(size * 0.8, CW * 0.6, e); tone = lerp(tone, 0.32, e) * (1 - s) ** 1.4;
                }
            }
        }
        glyph(img, gi, x, y, size, (dark ? 0.72 : 0.78) * Math.min(1, tone * 1.15) * appear * edgeFade);
    }
    ctx.globalCompositeOperation = 'source-over';
    drawThread(th, tc, true);
    drawForeThreads(tc);
}
// 点了那一下：两手对上，声音从这里开始（对上的那一声、红线缠过去的那一声都在这一下排好）
function touchHands() {
    if (!pre || touchAt >= 0) return;
    touchAt = preT;
    if (window.HeartSound) HeartSound.event('touch', {delay: TOUCH.meet, thread: TOUCH.grow0});
}
// ── 声音 ── 每帧把画面状态交给 sound.js；时间点上的事件只在正向播放时按"越过"触发（跳过去的那一段不出声）。
let prevT = 0, tickBudget = 0, lastGlitch = -1, prevGlitch = 0, prevArrived = 0, introDone = false;
const panX = x => clamp((x / W - 0.5) * 1.6, -0.8, 0.8);
function soundFrame(dt) {
    const S = window.HeartSound;
    if (!S) return;
    const c = click >= 0 ? t - click : -1, F = finalInfo, a = prevT, fwd = playing && t > a && t - a < 0.2;
    const crossed = T => fwd && a < T && T <= t;
    const crossedC = T => fwd && c >= 0 && a - click < T && T <= c;
    if (fwd) {
        // 聚：字一个个落到位，每秒最多二十来声
        tickBudget = Math.min(2, tickBudget + dt * 26);
        for (let d = arrived - prevArrived; d > 0 && tickBudget >= 1; d--, tickBudget--) S.event('tick', {pan: panX(FCX + (Math.random() - 0.5) * FW)});
        // 代码数据声：字从墙上聚成心脏（1.2–5.25 秒）。素材前 0.7 秒是很轻的起势，所以从 1.0 秒起放，主体正好盖住聚、在红线垂下前收住。
        // 从中途开始放就从文件里相应的位置起。
        const DATA_AT = 1.0;
        if (!introDone && c < 0 && t >= DATA_AT && t < DATA_AT + 4.6) { introDone = true; S.event('data', {late: t - DATA_AT}); }
        // 心跳：每一下开头起一个心跳素材（素材里重拍在 0.07 秒、轻拍在 0.39 秒，形变与亮度的两个峰按它对齐）。
        // 12-08 唤醒：第一下就是第一声（最响、带回响，其余声音同时静下去），停滞，第二下，第三下间隔更短，醒过来；之前不再先弱响两下。
        if (c < 0 && t >= P.beat) {
            const k0 = a < P.beat ? -1 : beatIndex(a - P.beat)[0], k1 = beatIndex(t - P.beat)[0];
            if (k1 > k0) S.event('beat', {k: k1, late: t - (P.beat + beatStart(k1))});
        }
        if (c < 0 && t >= P.beat) {
            // 摩斯电码「我爱你」：醒过来以后、再过一拍的轻拍之后起；一直没点就隔 38 拍再来一遍
            const m0 = AWAKE_T + CYCLE + 0.55, per = 38 * CYCLE;
            if (t >= m0) { const n = Math.floor((t - m0) / per), at = m0 + n * per; if (crossed(at)) S.event('morse', {late: t - at}); }
        }
        FLASHES.forEach(([s0, s1, sp]) => { if (crossed(s0)) S.event('thorn', {dur: s1 - s0, strength: sp > 2 ? 1.2 : 1}); });
        const gl = glitchLevel(c);
        // 故障声素材有 0.3–2 秒长：聚的时候画面撕得很密，声音只跟其中一部分，两声之间至少隔 0.8 秒
        if (gl > 0 && prevGlitch <= 0 && t - lastGlitch > 0.8) { S.event('glitch', {level: gl}); lastGlitch = t; }
        prevGlitch = gl;
        const b1 = Math.floor(t / BURN.span);
        for (let b = b1 - Math.ceil(BURN.life / BURN.span) - 1; b <= b1; b++) {
            const s = siteAt(b);
            if (!s || c >= 0) continue;
            if (crossed(s.t0)) S.event('ignite', {pan: panX(s.x)});
            if (crossed(s.t0 + BURN.hold)) S.event('repair', {pan: panX(s.x)});
        }
        if (F) { let n = 0; for (const s of slots) if (crossedC(s.arrive) && n++ < 3) S.event('pen', {pan: panX(s.x)}); }
    }
    prevArrived = arrived;
    const burns = c >= 0 ? [] : burnSites().map(s => ({x: panX(s.x), live: s.age < BURN.grow ? 1 - 0.5 * s.age / BURN.grow : s.age < BURN.hold ? 0.3 : 0.08}));
    let scan = -1;
    if (t >= SCAN[0] && t <= SCAN[1] && c < 0) scan = (t - SCAN[0]) / (SCAN[1] - SCAN[0]);
    else if (F && c >= F.fall[0] && c <= F.fall[1]) scan = (c - F.fall[0]) / (F.fall[1] - F.fall[0]);
    S.update({
        mode, dt,
        bed: c < 0 ? 1 : (0.35 + 0.65 * (1 - smooth(c / 1.2))) * (F ? 1 - smooth((c - F.endT) / 2.5) : 0),
        scan,
        clicks: c < 0 && t < P.gather ? 3 : 0,
        link: c < 0 ? step(P.link - 0.2, P.link + 0.6, t) * (1 - step(P.tight, P.tight + 0.8, t)) : 0,
        swell: c < 0 ? step(P.link + 0.5, P.link + 1.0, t) * (1 - step(P.link + 2.0, P.link + 2.6, t)) : 0,
        tension: c < 0 ? step(P.tight, P.tight + 0.4, t) * (1 - step(P.beat - 0.2, P.beat + 0.3, t)) : 0,
        burns,
        // 红线的过渡音：联的红线垂下时（5.4–6.3 秒）与心迹页红线生长时用同一个
        // 用户定稿：心迹页红线 1.1 倍、联的红线落下 2.376 倍（原 2.2 再 +8%）
        thread: pre ? 0 : F && c >= 0 ? 1.265 * smooth((c - 0.4) / 0.4) * (1 - smooth((c - F.lineDone + 0.2) / 0.6))
            // 联：红线垂下、血管往下长的这一段更响一些（约心迹页的 2.2 倍），血管长满前收住
            : c < 0 ? 2.376 * smooth((t - P.link + 0.2) / 0.3) * (1 - smooth((t - P.link - 1.8) / 0.9)) : 0,
        // 流动：血管从入口往下长（联之后 0.5 秒起）时淡入，长满后 1.5 秒里淡出，第一下心跳前已经收干净
        flow: pre || c >= 0 ? 0 : smooth((t - P.link - 0.4) / 0.6) * (1 - smooth((t - P.link - 2.3) / 1.5)),
        // 世界静下来：第一下心跳那一瞬其余声音压到几乎没有，停滞、第二下都静着，第三下（醒过来）起慢慢回来；点下去以后不压
        world: c >= 0 || t < P.beat ? 1 : lerp(1, 0.04, smooth((t - P.beat - 0.02) / 0.12)) * (1 - smooth((t - AWAKE_T) / 2.6)) + smooth((t - AWAKE_T) / 2.6),
    });
    prevT = t;
}
let fps = 0;
function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
    last = now;
    if (dt > 0) fps = fps ? fps * 0.92 + (1 / dt) * 0.08 : 1 / dt;
    // 两只手那一层：没点之前开场不计时；点下去 TOUCH.start 秒后开场从 0 起走，手散完这一层就撤掉
    if (pre && playing) { preT += dt; if (touchAt >= 0 && preT - touchAt > TOUCH.end) pre = false; }
    if (playing && !holding()) t += dt;
    ropeDt = dt || 1 / 60;
    ptr.x += (ptr.tx - ptr.x) * 0.06; ptr.y += (ptr.ty - ptr.y) * 0.06;
    // 线的顶端：临界阻尼的弹簧慢慢跟着指针，不回弹。
    swayV += ((ptr.x * 30 - swayX) * 4.84 - swayV * 4.4) * dt; swayX += swayV * dt;
    render();
    soundFrame(dt);
}
// ── 操作 ──
function resetFinal() {
    click = -1; slots = []; finalInfo = null; SLOT_OF.fill(-1); expanded = false;
    document.body.classList.toggle('paper', mode === 'paper');
}
function seek(v) {
    t = clamp(+v, 0, 60); resetFinal(); floats = []; nextFloat = 0;
    pre = false; preWall = 0;
    // 跳到别处：正在放的素材停掉，散＋聚那段重新按新位置起；「上一声故障在第几秒」也清掉
    introDone = false; prevT = t; lastGlitch = -1; prevGlitch = 0; tickBudget = 0;
    if (window.HeartSound) HeartSound.event('reset');
}
function tapAt(x, y) {
    if (click >= 0 || t < P.beat - 0.2) return;
    // 「减少动态效果」：心脏是静的，点一下直接交给心迹页
    if (reduce) { click = t; expanded = true; post('expand', {lOff: 0, c: 0}); return; }
    tapX = x; tapY = y; click = t; floats = floats.filter(f => f.front);
    const E = entryScreen();
    layoutFinal(E);
    finalInfo.tapLine = resample(linePoints(E), finalInfo.j + 1);
    if (window.HeartSound) HeartSound.event('tap', {pan: panX(x)});
}
let down = null;
// 开场还在等字体、尚未排版时（W、H 还是 0）鼠标就在画布上动：除以 0 得到无穷大，指针一旦无穷就永远成了 NaN，
// 心脏与红线跟着全成 NaN 画不出来（12-08 用户遇到的「心脏刷不出来」）。没排版前不记指针。
function aim(e) {
    if (!(W > 0 && H > 0)) return;
    ptr.tx = clamp((e.clientX / W - 0.5) * 2, -1, 1); ptr.ty = clamp((e.clientY / H - 0.5) * 2, -1, 1);
}
cvs.addEventListener('pointerdown', e => { touch.x = e.clientX; touch.y = e.clientY; touch.on = true; down = {x: e.clientX, y: e.clientY}; aim(e); });
cvs.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' || down) { touch.x = e.clientX; touch.y = e.clientY; touch.on = true; aim(e); } });
cvs.addEventListener('pointerleave', () => { touch.on = false; });
addEventListener('pointerup', e => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 12) {
        // 两只手：第一下是对上；红线缠绕、收回那几秒里再点不打断（开场还没开始计时），开场走起来以后再点就和下面一样快进
        if (pre && (touchAt < 0 || holding())) touchHands();
        // 心跳起来之前点一下：快进到心脏开始跳的那一刻
        else if (click < 0 && t < P.beat - 0.2) { seek(P.beat - 0.25); playing = true; if (window.HeartSound) HeartSound.pause(false); }
        else tapAt(e.clientX, e.clientY);
    }
    down = null;
    if (e.pointerType !== 'mouse') { ptr.tx = 0; ptr.ty = 0; touch.on = false; }
});
document.addEventListener('visibilitychange', () => {
    if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else if (!raf) { last = 0; raf = requestAnimationFrame(frame); }
});
addEventListener('resize', () => {
    layout();
    if (finalInfo) { const keep = click; click = -1; tapAt(tapX, tapY); click = keep; }
});
// 自检用（本机测试脚本读）：状态、跳到某处、暂停与继续、在某处点一下
window.__heart = {
    state: () => ({t: +t.toFixed(2), playing, pre, preT: +preT.toFixed(2), touchAt: +touchAt.toFixed(2), holding: holding(), click: +click.toFixed(2), arrived, N, mode, W, H, final: !!finalInfo, expanded, geo: !!geoKnots(), sound: window.HeartSound ? HeartSound.probe().state : 'none', errs: window.__heartErrs.length}),
    seek: v => { seek(v); render(); }, tap: (x = FCX, y = FCY) => { click = -1; tapAt(x, y); },
    hold: () => { playing = false; }, play: () => { playing = true; if (window.HeartSound) HeartSound.pause(false); },
    seekClick: c => { playing = false; t = click + c; render(); },
    get t() { return t; }, get fps() { return Math.round(fps); }, N, veins: VEINS.length,
    floats: () => floats.map(f => ({red: !!f.red, firm: f.firm, cols: f.cols.length, size: f.size})), pool: () => POOL.map(f => ({red: !!f.red, firm: f.firm})),
    get final() { return finalInfo && {lineDone: finalInfo.lineDone, fall: finalInfo.fall, endT: finalInfo.endT, slots: slots.length, knots: finalInfo.knots.length}; },
};
if (mode === 'paper') document.body.classList.add('paper');
// 先把随包带的两种本地字体（宋体给墙与心脏、楷体给心迹）取来再开始，最多等 1.5 秒（弱网下先用本机字体，取到后重画图集换上）；不等 CDN。
// CDN 那两份只补子集里没有的生僻字：它们后到时重画一遍字形图集，换上真字。
function fontsReady() {
    if (!document.fonts) return Promise.resolve();
    const local = Promise.all([document.fonts.load('17px "QM Serif"', CHARS.join('')), document.fonts.load('18px "QM WenKai"', soulText + DATA.floats.join('') + SLIPS.map(s => s.about).join('') + '她我们第三年冬秋二夏春·')].map(p => p.catch(() => [])));
    return Promise.race([local, new Promise(r => setTimeout(r, 1500))]);
}
document.fonts?.addEventListener?.('loadingdone', () => { if (window.__heart.boot && W > 0) buildAtlas(); });
fontsReady().then(() => { window.__heart.boot = Math.round(performance.now() - BOOT); layout(); last = 0; raf = requestAnimationFrame(frame); post('started'); showHint(); });
}
// ── 和外面（忆幕）往来 ──
// data：这个聊天的字，收到第一份才开始（之后的忽略）；geometry：心迹页上的位置，随时更新。
let begun = false;
addEventListener('message', event => {
    if (event.source !== parent) return;
    const m = event.data || {};
    if (m.yimuOpening === 'data' && !begun) { begun = true; start(m.data || {}); }
    else if (m.yimuOpening === 'geometry') GEO = m.geo || null;
});
// 退出：顶栏左上角、或按 Esc
document.getElementById('op-exit')?.addEventListener('click', () => post('exit'));
addEventListener('keydown', event => { if (event.key === 'Escape') post('exit'); });
(() => {
    const button = document.getElementById('op-sound');
    if (!button || !window.HeartSound) return;
    const show = () => { button.textContent = HeartSound.on ? '有声' : '静音'; button.setAttribute('aria-pressed', String(HeartSound.on)); };
    show(); button.addEventListener('click', () => { HeartSound.toggle(); show(); });
})();
post('ready');
