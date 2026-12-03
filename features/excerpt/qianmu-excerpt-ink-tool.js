// 书摘成图 · 画笔工具：画面上的一笔（指针、压感、边画边看）与属性页里的画笔设置。
// 笔与鼠标画；有过笔以后手指只管平移、缩放（手掌碰到不画），没有笔的设备一指画、两指缩放画面。
// 压感只认笔（pointerType pen）；鼠标与手指按满压画（不按速度模拟粗细）。
import {INK_LIMITS, brushOf, brushList, createLiveStroke, sketchCanvas, drawBrushPreview} from './qianmu-excerpt-ink.js';

const r1 = value => Math.round(value * 10) / 10 + 0;
const r2 = value => Math.round(value * 100) / 100 + 0;
const LIVE_EDGE = 4096, LIVE_PIXELS = 12_000_000;

// host：画面（页面 px 坐标、按缩放 transform 的那一层）；point(event) → 页面坐标；page() → {w, h}；zoom() → 画面缩放；
// target(point, mode) → 这一笔落在哪个笔迹图层（没有就是 null，画笔新开一层）；nodeOf(id) → 图层在画面里的框；
// brush() → 现在的画笔设置 {mode, b, c, s, o}；commit(stroke, targetId) 收下这一笔。
export function createInkTool({document, view, host, point, page, zoom, target, nodeOf, brush, commit}) {
    const live = document.createElement('canvas');
    live.className = 'qm-xs-live'; live.hidden = true;
    let active = null, frame = 0, penSeen = false;
    function size() {
        const {w, h} = page(), ratio = Math.min(2, view.devicePixelRatio || 1);
        let k = zoom() * ratio;
        k = Math.min(k, LIVE_EDGE / w, LIVE_EDGE / h, Math.sqrt(LIVE_PIXELS / (w * h)));
        return {w, h, k, width: Math.max(1, Math.ceil(w * k)), height: Math.max(1, Math.ceil(h * k))};
    }
    function paint() {
        frame = 0;
        const state = active;
        if (!state) return;
        const ctx = live.getContext('2d');
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
        ctx.clearRect(0, 0, live.width, live.height);
        if (state.base) {
            const element = state.element, turn = (element.props?.rotate || 0) * Math.PI / 180;
            ctx.save();
            ctx.setTransform(state.k, 0, 0, state.k, 0, 0);
            ctx.translate(element.x + element.w / 2, element.y + element.h / 2); ctx.rotate(turn);
            ctx.drawImage(state.base, -element.w / 2, -element.h / 2, element.w, element.h);
            ctx.restore();
        }
        state.stroke.compose(ctx);
    }
    const schedule = () => { if (!frame) frame = view.requestAnimationFrame(paint); };
    function add(state, event) {
        const at = point(event), pressure = event.pointerType === 'pen' ? Math.max(0.01, Math.min(1, event.pressure || 0)) : 1;
        const last = state.points.length ? state.points.slice(-3) : null;
        if (last && Math.hypot(at.x - last[0], at.y - last[1]) < state.minGap) { state.points[state.points.length - 1] = r2(Math.max(last[2], pressure)); return; }
        if (state.points.length / 3 >= INK_LIMITS.points) return;
        state.points.push(r1(at.x), r1(at.y), r2(pressure));
        state.stroke.push(r1(at.x), r1(at.y), r2(pressure));
    }
    function stop(state) {
        if (frame) { view.cancelAnimationFrame(frame); frame = 0; }
        state.stroke.dispose();
        if (state.node) state.node.style.visibility = '';
        live.hidden = true;
        try { host.releasePointerCapture?.(state.pointer); } catch { /* 指针已结束 */ }
    }
    return {
        node: live,
        // 'draw'：开始画了；'pan'：这是手指（有笔的设备上），调用方当平移；'none'：这一下不画（比如橡皮下面没有笔迹图层）。
        down(event) {
            if (event.pointerType === 'pen') penSeen = true;
            if (event.pointerType === 'touch' && penSeen) return 'pan';
            if (active) return 'none';
            const settings = brush(), at = point(event), element = target(at, settings.mode);
            if (settings.mode === 'erase' && !element) return 'none';
            const box = size();
            live.width = box.width; live.height = box.height;
            live.style.width = `${box.w}px`; live.style.height = `${box.h}px`;
            live.style.opacity = String(element?.props?.opacity ?? 1);
            const params = {b: brushOf(settings.b).key, c: settings.c, s: settings.s, o: settings.o, r: Math.floor(Math.random() * 0x7fffffff), ...(settings.mode === 'erase' ? {e: 1} : {})};
            const node = element ? nodeOf(element.id) : null;
            active = {pointer: event.pointerId, element, params, points: [], k: box.k, node, minGap: Math.max(0.2, 0.5 / zoom()),
                base: element?.sketch?.strokes.length ? sketchCanvas(document, element) : null,
                stroke: createLiveStroke(document, params, {scale: box.k, width: box.width, height: box.height})};
            if (node) node.style.visibility = 'hidden';
            live.hidden = false;
            try { host.setPointerCapture?.(event.pointerId); } catch { /* 指针已结束 */ }
            add(active, event);
            schedule();
            return 'draw';
        },
        move(event) {
            const state = active;
            if (!state || event.pointerId !== state.pointer) return false;
            const list = event.getCoalescedEvents?.() || [];
            for (const item of list.length ? list : [event]) add(state, item);
            schedule();
            return true;
        },
        up(event, cancelled) {
            const state = active;
            if (!state || event.pointerId !== state.pointer) return false;
            active = null;
            if (!cancelled && state.points.length) {
                state.stroke.finish();
                try { commit({...state.params, s: r2(state.params.s), p: state.points}, state.element?.id || null); }
                catch (error) { console.warn('[千幕] 书摘成图：这一笔没能收进图层', error); }
            }
            stop(state);
            return true;
        },
        // 两指落下改成缩放画面：正画着的这一笔不要了。
        cancel() { const state = active; active = null; if (state) stop(state); },
        get drawing() { return !!active; },
        dispose() { this.cancel(); live.width = live.height = 0; live.remove(); },
    };
}

// 属性页里的画笔设置。ui：工作台的几样控件（row、slider、segmented、colorControl、textButton、make、icon）；
// state() → 画笔设置；update(mutate) 改设置；ink → 墨色（颜色留空时跟着它）；layer：现在画到的笔迹图层（没有是 null）；newLayer() 下一笔另起一层；
// importBrushes() 选笔刷文件导入（笔刷格子的最后一格）；removeBrush(key, anchor) 删掉一支导入的笔刷。
// 换笔刷时，大小与不透明度换成这支笔刷上回用的（没用过就用它自己的默认，没有默认的不变）。
export function buildInkPanel({ui, document, state, update, ink, layer, newLayer, rerender, importBrushes, removeBrush}) {
    const {row, slider, segmented, colorControl, textButton, make, icon} = ui;
    const value = state(), mode = value.mode, part = value[mode];
    row('工具', segmented([{label: '画笔', value: 'draw'}, {label: '橡皮', value: 'erase'}], mode, next => { update(draft => { draft.mode = next; }); rerender(); }));
    const grid = make('div', 'qm-xs-art qm-xs-brushes'), color = mode === 'draw' ? part.c || ink : '#555555';
    const list = brushList();
    for (const brush of list) {
        const item = make('button', 'qm-xs-art-item'), preview = make('canvas');
        item.type = 'button'; item.title = brush.label; item.setAttribute('aria-label', brush.label); item.setAttribute('aria-pressed', String(brush.key === part.b));
        preview.width = 92; preview.height = 52;
        try { drawBrushPreview(document, preview, brush.key, color); } catch (error) { console.warn('[千幕] 书摘成图：笔刷小样没画出来', brush.key, error); }
        item.append(preview);
        item.addEventListener('click', () => {
            if (brush.key === state()[mode].b) return;
            update(draft => {
                const now = draft[mode], memo = draft.memo[mode];
                memo[now.b] = {s: now.s, o: now.o};
                const back = memo[brush.key] || (brush.size ? {s: brush.size, o: brush.opacity ?? 1} : null);
                now.b = brush.key;
                if (back) { now.s = back.s; now.o = back.o; }
            });
            rerender();
        });
        grid.append(item);
    }
    const add = make('button', 'qm-xs-art-item qm-xs-brush-add');
    add.type = 'button'; add.title = '导入笔刷'; add.setAttribute('aria-label', '导入笔刷');
    add.append(icon('plus'));
    add.addEventListener('click', () => importBrushes());
    grid.append(add);
    row('笔刷', grid);
    const chosen = list.find(brush => brush.key === part.b);
    if (chosen?.user) { const drop = textButton('删除这支', () => removeBrush(chosen.key, drop)); row('', drop); }
    if (mode === 'draw') row('颜色', colorControl(part.c || ink, hex => { update(draft => { draft.draw.c = hex; }); rerender(); }));
    row('大小', slider({value: part.s, min: INK_LIMITS.size.min, max: INK_LIMITS.size.max, step: 1, unit: 'px', label: '笔刷大小'}, next => update(draft => { draft[mode].s = Math.round(next); }, true)));
    row('不透明度', slider({value: Math.round(part.o * 100), min: 1, max: 100, step: 1, unit: '%', label: '笔刷不透明度'}, next => update(draft => { draft[mode].o = r2(next / 100); }, true)));
    const fresh = textButton('新图层', () => { newLayer(); rerender(); });
    fresh.disabled = !layer;
    row('图层', fresh);
}
