// 素笺心脏开场：什么时候放、交给开场的字、开场与心迹页之间的往来（备着 → 交位置 → 落定接过来 → 再看一次），以及随千幕发行的页面与素材。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { mountHeartView, HEART_OPENING, heartOpeningBase, heartEmpty } from '../yimu/heart-view.mjs';
import { mountHeartOpening, openingInput, openingReady } from '../yimu/heart-opening.mjs';

const BASE = 'http://st.test/scripts/extensions/third-party/qianmu/assets/heart-opening/';
function fakeDocument() {
    const listeners = [], body = { children: [], append(node) { node.parent = this; this.children.push(node); } };
    const make = tag => {
        const node = { tagName: tag.toUpperCase(), attrs: {}, dataset: {}, style: {}, children: [], listeners: new Map(), classes: new Set(),
            classList: { add: name => node.classes.add(name), contains: name => node.classes.has(name) },
            setAttribute(key, value) { this.attrs[key] = String(value); }, addEventListener(name, fn) { this.listeners.set(name, fn); },
            append(child) { child.parent = this; this.children.push(child); }, remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); },
            contentWindow: { rendered: [], posted: [], calls: [], yimuRender(data) { this.rendered.push(data); }, postMessage(message) { this.posted.push(message); },
                yimuPrepare(view) { this.calls.push(['prepare', view]); }, yimuArrive(arrival) { this.calls.push(['arrive', arrival]); } } };
        return node;
    };
    const view = { addEventListener: (name, fn) => listeners.push([name, fn]), removeEventListener: (name, fn) => { const at = listeners.findIndex(([n, f]) => n === name && f === fn); if (at >= 0) listeners.splice(at, 1); } };
    return { body, createElement: make, querySelector: () => null, defaultView: view, listeners, post: (source, data) => [...listeners].forEach(([name, fn]) => name === 'message' && fn({ source, data })) };
}
const memory = () => { const store = new Map(); return { store, getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)) }; };
const chat = (thoughts = 2, impressions = 1) => ({ snapshot: { name: '阿澈', userName: '小满' }, document: { enabled: true, observations: [{ id: 'o1', about: '小满', text: '还没凝定的一笔', day: '第4天', at: 4 }], heart: {
    impressions: [{ id: 'i1', about: '小满', text: '示例存照。', days: [1, 2, 3].map(n => ({ day: `第${n}天`, text: '看见的', at: n })), at: 1, updatedAt: 3 }].slice(0, impressions),
    thoughts: Array.from({ length: thoughts }, (_, i) => ({ id: `t${i}`, group: i ? 'self' : 'you', about: '小满', text: `示例心迹${i}。`, floor: i + 1, at: new Date(2026, 11, 1 + i).getTime(), ...(i ? {} : { date: '三月初四' }) })),
    events: [] }, recollect: { fragments: [{ id: 'f1', who: '阿澈', text: '浅的一段', strength: 2, floor: 1, at: 5 }, { id: 'f2', who: '阿澈', text: '深的一段', gist: '深的大意', strength: 5, floor: 2, at: 1 }], people: [] } } });

test('the opening is handed the chat\'s own words: floats from impressions and unsettled notes, and the entries that land on the page', () => {
    const input = openingInput(chat());
    assert.equal(input.view, 'heart', '有心迹：落到心迹');
    assert.deepEqual(input.floats, [{ say: '示例存照。', firm: true }, { say: '还没凝定的一笔', firm: false }, { say: '示例心迹1。', firm: true, red: true }, { say: '示例心迹0。', firm: true, red: true },
        { say: '深的大意', firm: true }, { say: '浅的一段', firm: true }], '浮现的是存照、还没凝定的印象、心迹（红）、私忆（印象深的在前，有大意用大意）');
    assert.deepEqual(input.thoughts, [{ say: '示例心迹1。', about: '对自己', when: '12月2日' }, { say: '示例心迹0。', about: '对小满', when: '12月1日 · 三月初四' }], '新的在前；故事里的日子跟在后面，同心迹页');
    assert.deepEqual(input.impressions, [{ say: '示例存照。', about: '小满' }]);
    assert.equal(openingInput(chat(20)).thoughts.length, 8);
    assert.equal(openingInput(chat(0)).view, 'diary', '只有存照：落到心间存照');
    assert.deepEqual(openingInput({}), { view: 'diary', floats: [], thoughts: [], impressions: [] });
});

test('it plays from the heart entry, once a day, in a chat with thoughts or impressions, and only when Qianmu ships the page', () => {
    assert.equal(openingReady(chat()), true);
    assert.equal(openingReady(chat(0)), true, '只有存照也放');
    assert.equal(openingReady(chat(0, 0)), false, '心迹、存照都没有（只有还没凝定的印象）');
    assert.equal(openingReady({ ...chat(), document: { ...chat().document, enabled: false } }), false, '这个聊天没开忆幕');
    assert.equal(openingReady({ ...chat(), loading: true }), false);
    const document = fakeDocument(), storage = memory();
    let state = chat(), base = '', day = new Date(2026, 11, 8, 9).getTime();
    const heart = mountHeartView({ document, storage, getState: () => state });
    const opening = mountHeartOpening({ document, storage, heart, getState: () => state, base: () => base, now: () => day });
    heart.enter();
    assert.deepEqual(document.body.children.map(node => node.className), ['ym-heart-layer'], '只装了忆幕：入口照常直接打开心迹页');
    assert.equal(document.body.children[0].style.visibility, undefined); heart.close();
    base = BASE;
    state = chat(0, 0); heart.enter();
    assert.equal(document.body.children.length, 1, '没有可落的：直接打开'); heart.close();
    state = chat(); heart.enter();
    const [heartLayer, layer] = document.body.children;
    assert.equal(heartLayer.className, 'ym-heart-layer'); assert.equal(heartLayer.style.visibility, 'hidden', '心迹页先在底下备着');
    assert.equal(heartLayer.children[0].dataset.theme, 'sujian');
    assert.equal(layer.className, 'ym-opening-layer'); assert.equal(layer.children[0].src, `${BASE}index.html?mode=dark`, '默认暗场'); assert.equal(layer.children[0].attrs.allow, 'autoplay');
    assert.equal(opening.check(), false, '正在放');
    document.post(layer.children[0].contentWindow, { yimuOpening: 'exit' });
    assert.equal(document.body.children.length, 0, '退出：开场与备着的心迹页一起撤掉'); assert.equal(heart.opened, false);
    heart.enter();
    assert.deepEqual(document.body.children.map(node => node.className), ['ym-heart-layer'], '今天放过了：直接打开');
    assert.equal(document.body.children[0].style.visibility, undefined);
    // 在心迹页上换到纸上：记下，第二天的开场也是纸上
    document.post(document.body.children[0].children[0].contentWindow, { yimuHeart: 'mode', mode: 'paper' });
    assert.equal(storage.store.get('yimu:heart-mode:v1'), 'paper'); assert.equal(heart.mode, 'paper');
    heart.close();
    day += 24 * 3600e3;
    heart.open();
    assert.equal(opening.check(), false, '心迹页正开着：不打断');
    assert.match(document.body.children[0].children[0].srcdoc, /^<!doctype html>\s*<html data-mode="paper"/i, '页面一出来就是纸上');
    heart.close();
    state = chat(0); heart.enter();
    assert.equal(document.body.children[1].children[0].src, `${BASE}index.html?mode=paper`, '第二天第一次从入口打开又放，跟着选过的纸上');
    assert.equal(document.body.children[1].className, 'ym-opening-layer ym-opening-paper');
    document.post(document.body.children[0].children[0].contentWindow, { yimuHeart: 'ready' });
    assert.deepEqual(document.body.children[0].children[0].contentWindow.calls, [['prepare', 'diary']], '只有存照：备在心间存照');
    opening.destroy();
});

test('the hidden page lays itself out for the opening, the opening lands on it, then fades away', async () => {
    const document = fakeDocument(), state = chat();
    const heart = mountHeartView({ document, storage: null, getState: () => ({ stale: true }) });
    const opening = mountHeartOpening({ document, storage: memory(), heart, getState: () => state, base: () => BASE });
    assert.equal(opening.check(state), true);
    const page = document.body.children[0].children[0].contentWindow, show = document.body.children[1], stage = show.children[0].contentWindow;
    document.post(page, { yimuHeart: 'ready' });
    assert.equal(page.rendered[0].char, '阿澈', '心迹页用的是这一次交来的状态，不是面板关着时留下的那份');
    assert.deepEqual(page.calls, [['prepare', 'heart']], '交完数据就让它停在心迹、把位置交出来');
    const geo = { W: 1280, H: 900, path: [[640, 300], [640, 400]], knots: [] };
    document.post(page, { yimuHeart: 'geometry', geo });
    assert.deepEqual(stage.posted.at(-1), { yimuOpening: 'geometry', geo }, '位置转给开场');
    document.post(stage, { yimuOpening: 'ready' });
    assert.equal(stage.posted.at(-2).yimuOpening, 'data'); assert.deepEqual(stage.posted.at(-2).data, openingInput(state));
    assert.deepEqual(stage.posted.at(-1), { yimuOpening: 'geometry', geo }, '开场页后起来：已经到了的位置一并补交');
    document.post({}, { yimuOpening: 'expand', lOff: 1, c: 1 });
    assert.equal(document.body.children[0].style.visibility, 'hidden', '别处来的消息不理会');
    document.post(stage, { yimuOpening: 'expand', lOff: 182.5, c: 4.4 });
    assert.equal(document.body.children[0].style.visibility, '', '落定：心迹页显出来');
    assert.deepEqual(page.calls.at(-1), ['arrive', { lOff: 182.5, c: 4.4 }], '红线接着开场那一刻的相位');
    assert.equal(show.classList.contains('ym-opening-leaving'), true, '开场淡掉');
    const sent = stage.posted.length;
    document.post(page, { yimuHeart: 'geometry', geo }); assert.equal(stage.posted.length, sent, '接过来以后不再转位置');
    await new Promise(resolve => setTimeout(resolve, 950));
    assert.deepEqual(document.body.children.map(node => node.className), ['ym-heart-layer'], '淡完撤掉，心迹页留着');
    opening.destroy();
});

test('the 心迹 page offers a replay only when the opening exists, and a replay starts over from scratch', () => {
    const document = fakeDocument(), heart = mountHeartView({ document, storage: null, getState: () => chat() });
    const saved = globalThis[HEART_OPENING];
    try {
        delete globalThis[HEART_OPENING];
        heart.replay = () => {};
        heart.open(); document.post(document.body.children[0].children[0].contentWindow, { yimuHeart: 'ready' });
        assert.equal(document.body.children[0].children[0].contentWindow.rendered[0].opening, undefined, '没有千幕：不显图标');
        heart.close();
        globalThis[HEART_OPENING] = { base: BASE }; assert.equal(heartOpeningBase(), BASE);
        const opening = mountHeartOpening({ document, storage: memory(), heart, getState: () => chat() });
        heart.open();
        let page = document.body.children[0].children[0].contentWindow;
        document.post(page, { yimuHeart: 'ready' });
        assert.equal(page.rendered[0].opening, true);
        document.post(page, { yimuHeart: 'opening' });
        assert.deepEqual(document.body.children.map(node => node.className), ['ym-heart-layer', 'ym-opening-layer'], '心迹页重新备着，开场从头放');
        assert.equal(document.body.children[0].style.visibility, 'hidden');
        page = document.body.children[0].children[0].contentWindow; document.post(page, { yimuHeart: 'ready' }); assert.deepEqual(page.calls, [['prepare', 'heart']]);
        opening.destroy(); heart.close();
    } finally { if (saved === undefined) delete globalThis[HEART_OPENING]; else globalThis[HEART_OPENING] = saved; }
});

test('Qianmu ships the opening page and its assets, and tells Yimu where they are', async () => {
    const module = await import('../features/heart-opening/qianmu-heart-opening.js');
    assert.equal(module.HEART_OPENING_KEY, HEART_OPENING);
    assert.match(module.HEART_OPENING_BASE, /\/assets\/heart-opening\/$/);
    assert.equal(globalThis[HEART_OPENING].base, module.HEART_OPENING_BASE);
    assert.match(await readFile(new URL('../index.js', import.meta.url), 'utf8'), /import '\.\/features\/heart-opening\/qianmu-heart-opening\.js';/);
    const root = new URL('../assets/heart-opening/', import.meta.url), html = await readFile(new URL('index.html', root), 'utf8');
    for (const name of ['heart.js', 'sound.js', 'thread-art.js', 'model.js', 'fonts/serif-sc-400.woff2', 'fonts/wenkai-400.woff2',
        ...['beat-mid', 'beat-strong', 'bed', 'data', 'flow', 'glitch1', 'glitch2', 'glitch3', 'morse', 'thread-hands', 'touch'].map(name => `sfx/${name}.mp3`)]) {
        assert.ok((await stat(new URL(name, root))).size > 0, name);
    }
    const qianmu = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url), 'utf8')).version;
    assert.deepEqual([...html.matchAll(/<script src="([^"?]+)\?v=([^"]+)"/g)].map(match => [match[1], match[2]]), ['sound.js', 'thread-art.js', 'model.js', 'heart.js'].map(name => [name, qianmu]), '脚本带千幕的版本号，更新后不吃旧缓存');
    const outside = html.match(/https?:\/\/[^"')\s]+/g) || [];
    assert.ok(outside.every(url => /^https:\/\/fontsapi\.zeoseven\.com\/\d+\/main\/result\.css$/.test(url)), '向外只取楷体的字体样式表');
    assert.match(html, /id="op-exit"[^>]*aria-label="退出"/); assert.match(html, /id="op-sound"/);
    const release = JSON.parse(await readFile(new URL('../release-files.json', import.meta.url), 'utf8'));
    assert.ok(JSON.stringify(release).includes('"assets"'), '随千幕发行');
    const page = await readFile(new URL('heart.js', root), 'utf8');
    assert.ok(!/样稿|sampleHeart|growVeins/.test(page), '发行的那份不带样稿里的现撒与调试');
    assert.match(page, /post\('ready'\)/); assert.match(page, /post\('expand', \{lOff: F\.L\[F\.j\], c\}\)/);
});

test('the heart entry stays hidden until the chat has something for the page, and the opening greets a first-time visitor once', async () => {
    const base = chat().document, empty = { ...base, observations: [], heart: { impressions: [], thoughts: [], events: [] } };
    assert.equal(heartEmpty({ document: empty }), true, '什么都没有：入口不显示');
    assert.equal(heartEmpty({ document: { ...empty, observations: [{ id: 'o1', text: '一笔', used: true }] } }), true, '已经归进存照的印象不算');
    assert.equal(heartEmpty({ document: { ...empty, observations: [{ id: 'o1', text: '一笔' }] } }), false, '还没凝定的印象也算');
    assert.equal(heartEmpty({ document: { ...empty, heart: { ...empty.heart, events: [{ id: 'e1' }] } } }), false, '只有年表也算');
    assert.equal(heartEmpty({ document: base }), false);
    assert.equal(heartEmpty({}), false, '读不到记忆：入口照常在');
    assert.equal(heartEmpty({ document: empty, error: '服务端待更新' }), false);
    const view = await readFile(new URL('../yimu/view.mjs', import.meta.url), 'utf8');
    assert.match(view, /heartEntry\.hidden = !state\.snapshot \|\| heartEmpty\(state\);/);
    const root = new URL('../assets/heart-opening/', import.meta.url), html = await readFile(new URL('index.html', root), 'utf8'), page = await readFile(new URL('heart.js', root), 'utf8');
    assert.match(html, /<p class="hint" id="op-hint" hidden>误入一方阈限 · 建议佩戴<span class="ear">🎧<\/span><\/p>/);
    assert.match(page, /const HINT_KEY = 'qianmu:heart-hint:v1'/); assert.match(page, /post\('started'\); showHint\(\);/);
});

test('floats keep a red accent: the thoughts are red; with no thoughts, the settled impressions, or the newest one when none is settled', () => {
    const base = chat(0), heart = base.document.heart, own = { id: 'i2', about: '小满', text: '认定的一条。', days: [{ day: '第5天', text: '看见的', at: 5 }], at: 5, updatedAt: 1, own: true };
    const red = state => openingInput(state).floats.filter(item => item.red).map(item => item.say);
    assert.deepEqual(red(base), ['示例存照。'], '没有心迹、也没有确信的：最近那条存照是红的');
    assert.deepEqual(red({ ...base, document: { ...base.document, heart: { ...heart, impressions: [...heart.impressions, own] } } }), ['认定的一条。'], '有确信的存照：只有它是红的');
    assert.deepEqual(red(chat()), ['示例心迹1。', '示例心迹0。'], '有心迹：红的只有心迹');
});
