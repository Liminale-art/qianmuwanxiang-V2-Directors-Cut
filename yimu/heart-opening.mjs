// 素笺心脏开场：每天第一次从忆幕的心迹入口打开、而这个聊天已经有心迹或心间存照时放一次（不是一进聊天就放）。
// 页面与素材随千幕发行（见 heart-view.mjs 的 HEART_OPENING），只装了忆幕就没有开场，入口照常直接打开心迹页。
// 开场在最上面一层的全屏内嵌框里；同时心迹页（素笺）在它底下备着：有心迹就停在心迹，只有存照就停在心间存照，
// 把每一条的位置交给开场。开场点开、字落定以后淡掉，心迹页接着显示。暗场还是纸上跟着心迹页上选的那一种。
// 心迹页顶栏的小图标可以再看一次（整个重来：心迹页也重新备一遍）。
import { heartData, heartOpeningBase, applySafeTop } from './heart-view.mjs';

const DAY_KEY = 'yimu:heart-opening-day:v1';
const dayKey = at => { const d = new Date(at); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };

/** 开场要的字。view：点开后落到哪一栏（有心迹落心迹，只有存照落心间存照）；
 *  floats：心脏周围浮现的竖排字（见 floatsOf）；thoughts／impressions：落到页上的那几条（也拿来拼成心脏）。 */
export function openingInput(state = {}) {
    const data = heartData(state);
    return {
        view: data.thoughts.length ? 'heart' : 'diary',
        floats: floatsOf(data, state.document?.recollect?.fragments),
        thoughts: data.thoughts.slice(0, 8).map(item => ({ say: item.say, about: item.about, when: `${item.when}${item.story ? ` · ${item.story}` : ''}` })),
        impressions: data.impressions.slice(0, 8).map(item => ({ say: item.say, about: `${item.about}${item.story ? ` · ${item.story}` : ''}` })),
    };
}
// 浮现的字：心间存照、还没凝定的印象（firm: false，更淡）、心迹、私忆（印象最深的在前），各至多八条。
// 红的是心迹；这个聊天还没有心迹时，红的是确信的存照（心间存照页上盖红章的那一档），一条确信的都没有就是最近有动静的那一条存照。
function floatsOf(data, fragments) {
    const firm = data.impressions.slice(0, 8), sure = firm.some(item => item.sure === 3), thoughts = data.thoughts.slice(0, 8);
    const redFirm = (item, index) => !thoughts.length && (sure ? item.sure === 3 : index === 0);
    return [...firm.map((item, index) => ({ say: item.say, firm: true, ...redFirm(item, index) ? { red: true } : {} })),
        ...data.loose.slice(0, 8).map(item => ({ say: item.text, firm: false })),
        ...thoughts.map(item => ({ say: item.say, firm: true, red: true })),
        ...(Array.isArray(fragments) ? [...fragments] : []).sort((a, b) => (b.strength || 0) - (a.strength || 0) || (b.at || 0) - (a.at || 0))
            .map(item => item.gist || item.text).filter(Boolean).slice(0, 8).map(say => ({ say, firm: true }))];
}
/** 这个聊天能放开场：忆幕开着、聊天读进来了、已经写下过心迹或心间存照（印象凝定成存照才算）。 */
export function openingReady(state) {
    if (state?.document?.enabled !== true || !state.snapshot || state.loading || state.error) return false;
    const data = heartData(state);
    return data.thoughts.length > 0 || data.impressions.length > 0;
}

export function mountHeartOpening({ document = globalThis.document, storage = globalThis.localStorage ?? null, heart, getState = () => ({}), base = heartOpeningBase, now = () => Date.now() } = {}) {
    if (!document?.createElement || !heart) throw new TypeError('心脏开场缺少文档容器或心迹页');
    const view = document.defaultView || globalThis;
    let layer = null, frame = null, geo = null, leaving = 0;
    const playedToday = () => { try { return storage?.getItem(DAY_KEY) === dayKey(now()); } catch { return false; } };
    const markToday = () => { try { storage?.setItem(DAY_KEY, dayKey(now())); } catch { /* 记不下：这次照样放 */ } };
    const send = message => { try { frame?.contentWindow?.postMessage(message, '*'); } catch (error) { console.warn('[忆幕] 开场没有收到消息', error); } };
    function remove() {
        clearTimeout(leaving); leaving = 0;
        view.removeEventListener?.('message', onMessage);
        layer?.remove(); layer = null; frame = null; geo = null;
    }
    function onMessage(event) {
        if (!frame || event.source !== frame.contentWindow) return;
        const type = event.data?.yimuOpening;
        // 开场页脚本跑完：交字；心迹页的位置已经到了就一并交过去（之后每排一次再交）
        if (type === 'ready') {
            applySafeTop(frame, document); // 顶栏让开刘海
            send({ yimuOpening: 'data', data: openingInput(getState()) }); if (geo) send({ yimuOpening: 'geometry', geo });
        }
        else if (type === 'expand') {
            heart.reveal({ lOff: Number(event.data.lOff) || 0, c: Number(event.data.c) || 0 });
            layer?.classList.add('ym-opening-leaving'); clearTimeout(leaving); leaving = setTimeout(remove, 900);
        }
        else if (type === 'exit') { remove(); heart.close(); }
    }
    function play() {
        const at = base(), state = getState();
        if (!at || layer) return false;
        const mode = heart.mode === 'paper' ? 'paper' : 'dark', input = openingInput(state);
        layer = document.createElement('div'); layer.className = `ym-opening-layer${mode === 'paper' ? ' ym-opening-paper' : ''}`; layer.setAttribute('role', 'dialog'); layer.setAttribute('aria-label', '心迹');
        frame = document.createElement('iframe'); frame.className = 'ym-opening-frame'; frame.setAttribute('title', '心迹'); frame.setAttribute('allow', 'autoplay');
        const url = new URL('index.html', at); url.searchParams.set('mode', mode);
        frame.src = url.href;
        layer.append(frame);
        // 心迹页先在底下备着（同一个容器里低一层）；已经开着就整个重来
        if (heart.opened) heart.close();
        heart.open({ getState, theme: 'sujian', hidden: true, prepare: input.view, onGeometry: next => { geo = next; send({ yimuOpening: 'geometry', geo }); } });
        view.addEventListener?.('message', onMessage);
        document.body.append(layer);
        return true;
    }
    /** 从心迹入口打开时来问：今天还没放过、这个聊天能放，就放开场（返回 true，入口不再直接打开心迹页）。 */
    function check(state = getState()) {
        if (layer || heart.opened || !base() || !openingReady(state) || playedToday()) return false;
        markToday();
        return play();
    }
    heart.entry = () => check();
    heart.replay = () => { remove(); play(); };
    return { check, play, get playing() { return !!layer; }, destroy() { remove(); heart.replay = null; heart.entry = null; } };
}
