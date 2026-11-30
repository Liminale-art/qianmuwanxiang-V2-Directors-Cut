// 书摘成图 · 长图页：宽不变，高跟着内容走。文本框与正文框按排出来的字长高（或变矮），压在它下面的元素跟着往下挪；
// 页高 = 最下面那个元素的底边 + 下边距（与最上面那个元素离页顶的距离相同）；铺满整页的背景图层跟着拉长。纯数据，不碰 DOM。
import {rotatedBounds} from './qianmu-excerpt-shape.js';

export const LONG_MARGIN = Object.freeze({min: 24, max: 240, fallback: 96});
// 跟着内容长高的框。
export const AUTO_KINDS = new Set(['text', 'body']);
const round = value => Math.round(value * 100) / 100;
const turnOf = element => element.kind === 'line' ? 0 : element.props?.rotate || 0;
const boundsOf = element => rotatedBounds({x: element.x, y: element.y, w: element.w, h: element.h}, turnOf(element));

// needs：元素 id → 排出来要多高（页面 px）。从上往下逐个改高；一个框变高（或变矮）了，顶边在它原来底边以下的元素（背景图层除外）一起挪。
// 返回改动过的元素 id。
export function growElements(elements, needs) {
    const moved = new Set();
    const boxes = elements.filter(element => needs.has(element.id)).sort((a, b) => a.y - b.y);
    for (const box of boxes) {
        const need = round(Math.max(4, needs.get(box.id))), delta = round(need - box.h);
        if (!delta) continue;
        const bottom = box.y + box.h;
        for (const other of elements) {
            if (other === box || other.bg || other.y < bottom - 0.5) continue;
            other.y = round(other.y + delta); moved.add(other.id);
        }
        box.h = need; moved.add(box.id);
    }
    return moved;
}

// 页高：看得见的元素（背景图层不算）里最低的底边，加上与最高的顶边离页顶一样的下边距（限在 24–240 之间，页上没有元素时 96）。
export function longPageHeight(elements, {min = 300, max = 15000} = {}) {
    let top = Infinity, bottom = -Infinity;
    for (const element of elements) {
        if (element.hidden || element.bg) continue;
        const box = boundsOf(element);
        top = Math.min(top, box.y); bottom = Math.max(bottom, box.y + box.h);
    }
    if (!Number.isFinite(bottom)) return Math.max(min, Math.min(max, LONG_MARGIN.fallback * 2));
    const margin = Math.min(LONG_MARGIN.max, Math.max(LONG_MARGIN.min, Number.isFinite(top) ? top : LONG_MARGIN.fallback));
    return Math.round(Math.max(min, Math.min(max, bottom + margin)));
}

// 背景图层：原来铺到页底的（顶在页顶以上、底在原页高以下）跟着拉到新的页高，取景照旧按铺满。
export function stretchBackgrounds(elements, before, after) {
    for (const element of elements) {
        if (!element.bg || element.y > 0.5 || element.y + element.h < before - 1) continue;
        element.h = round(after - element.y);
    }
}
