// 素笺心脏开场：每天第一次进到开着忆幕、已经写下过心迹的聊天时放一次。页面与素材随千幕发行（见 heart-view.mjs 的 HEART_OPENING），
// 只装了忆幕就没有开场。开场在最上面一层的全屏内嵌框里，字用这个聊天的心迹、心间存照、私忆；
// 同时心迹页（素笺）在它底下备着、停在心迹，把每条心迹与红线的位置交给开场。开场点开、字落定以后淡掉，心迹页接着显示。
// 心迹页顶栏的小图标可以再看一次（整个重来：心迹页也重新备一遍）。
import { heartData, heartOpeningBase } from './heart-view.mjs';

const DAY_KEY = 'yimu:heart-opening-day:v1';
const dayKey = at => { const d = new Date(at); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };

/** 开场要的字：心间存照、心迹（带「谁」「何时」，同心迹页上的写法）、私忆（印象最深的在前），各取八条。 */
export function openingInput(state = {}) {
    const data = heartData(state), fragments = state.document?.recollect?.fragments;
    return {
        impressions: data.impressions.slice(0, 8).map(item => item.say),
        thoughts: data.thoughts.slice(0, 8).map(item => ({ say: item.say, about: item.about, when: `${item.when}${item.story ? ` · ${item.story}` : ''}` })),
        privates: (Array.isArray(fragments) ? [...fragments] : []).sort((a, b) => (b.strength || 0) - (a.strength || 0) || (b.at || 0) - (a.at || 0))
            .map(item => item.gist || item.text).filter(Boolean).slice(0, 8),
    };
}
/** 这个聊天能放开场：忆幕开着、聊天读进来了、已经写下过心迹。 */
export const openingReady = state => state?.document?.enabled === true && !!state.snapshot && !state.loading && !state.error && (state.document.heart?.thoughts?.length || 0) > 0;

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
        if (type === 'ready') { send({ yimuOpening: 'data', data: openingInput(getState()) }); if (geo) send({ yimuOpening: 'geometry', geo }); }
        else if (type === 'expand') {
            heart.reveal({ lOff: Number(event.data.lOff) || 0, c: Number(event.data.c) || 0 });
            layer?.classList.add('ym-opening-leaving'); clearTimeout(leaving); leaving = setTimeout(remove, 900);
        }
        else if (type === 'exit') { remove(); heart.close(); }
    }
    function play() {
        const at = base();
        if (!at || layer) return false;
        layer = document.createElement('div'); layer.className = 'ym-opening-layer'; layer.setAttribute('role', 'dialog'); layer.setAttribute('aria-label', '心迹');
        frame = document.createElement('iframe'); frame.className = 'ym-opening-frame'; frame.setAttribute('title', '心迹'); frame.setAttribute('allow', 'autoplay');
        frame.src = new URL('index.html', at).href;
        layer.append(frame);
        // 心迹页先在底下备着（同一个容器里低一层）；已经开着就整个重来
        if (heart.opened) heart.close();
        heart.open({ getState, theme: 'sujian', hidden: true, prepare: true, onGeometry: next => { geo = next; send({ yimuOpening: 'geometry', geo }); } });
        view.addEventListener?.('message', onMessage);
        (document.querySelector?.('#yimu-dialog[open]') || document.body).append(layer);
        return true;
    }
    /** 状态变了来问一次：今天还没放过、这个聊天能放、心迹页没开着，就放。 */
    function check(state) {
        if (layer || heart.opened || !base() || !openingReady(state) || playedToday()) return false;
        markToday();
        return play();
    }
    heart.replay = () => { remove(); play(); };
    return { check, play, get playing() { return !!layer; }, destroy() { remove(); heart.replay = null; } };
}
