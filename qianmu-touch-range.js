// 触屏滑杆防误触（用户 2026-12-02）：上下滑动面板时手指落在滑杆上，不再把值拖走。
// 做法：触屏（pointer: coarse）下，登记过的区域里的滑杆本身不接手指（pointer-events: none），所在那一行只让浏览器上下滚动
// （touch-action: pan-y）；手指按下后先看往哪边动——先横着动过 6px 才算拖滑杆，按手指位置改值；先竖着动就交给浏览器滚动；
// 不动就松开（轻点）照旧跳到那一点。鼠标与键盘不受影响。改值时照常发 input／change，滑杆原来的处理都不用改。
const scopes = new Set();
const STYLE_ID = 'qm-touch-range-style';
const SLOP = 6, TAP = 8, EDGE = 10;
let installed = null;

const valueAt = (input, x) => {
    const rect = input.getBoundingClientRect();
    const min = Number(input.min || 0), max = Number(input.max || 100), step = input.step === 'any' ? 0 : Number(input.step || 1);
    // 滑块中心走不到两端：两端各让出半个滑块（按常见的 16px 算）。
    const thumb = Math.min(16, rect.width / 4), ratio = Math.min(1, Math.max(0, (x - rect.left - thumb / 2) / Math.max(1, rect.width - thumb)));
    let value = min + ratio * (max - min);
    if (step > 0) value = min + Math.round((value - min) / step) * step;
    return Math.min(max, Math.max(min, value));
};
const setValue = (input, x) => {
    const before = input.value;
    input.value = String(valueAt(input, x));
    if (input.value !== before) input.dispatchEvent(new Event('input', {bubbles: true}));
    return input.value !== before;
};
const scoped = input => [...scopes].some(selector => input.closest(selector));
// 手指下的滑杆：滑杆不接事件，按位置找（上下各放宽一点，细滑杆也按得中）。
function rangeAt(doc, target, x, y) {
    const host = target?.closest?.([...scopes].join(','));
    if (!host) return null;
    for (const input of host.querySelectorAll('input[type="range"]')) {
        if (input.disabled || !scoped(input)) continue;
        const rect = input.getBoundingClientRect();
        if (rect.width && x >= rect.left - 2 && x <= rect.right + 2 && y >= rect.top - EDGE && y <= rect.bottom + EDGE) return input;
    }
    return null;
}

/** 登记一块区域（CSS 选择器），区域里的滑杆按上面的规则认手指。可多次调用，同一文档只装一次监听与样式。 */
export function guardTouchRanges(selector, {document: doc = globalThis.document} = {}) {
    if (!doc || !selector) return;
    scopes.add(selector);
    let style = doc.getElementById(STYLE_ID);
    if (!style) { style = doc.createElement('style'); style.id = STYLE_ID; doc.head.append(style); }
    const inside = [...scopes].map(item => `:is(${item})`).join(',');
    style.textContent = `@media (pointer: coarse) { :is(${inside}) input[type="range"] { pointer-events: none; } :is(${inside}) :has(> input[type="range"]) { touch-action: pan-y; } }`;
    if (installed === doc) return;
    installed = doc;
    const coarse = doc.defaultView?.matchMedia?.('(pointer: coarse)');
    let press = null;
    const end = (event, cancelled) => {
        if (!press || event.pointerId !== press.id) return;
        const {input, dragging, x, y} = press;
        press = null;
        if (cancelled) { if (dragging) input.dispatchEvent(new Event('change', {bubbles: true})); return; }
        if (dragging || Math.hypot(event.clientX - x, event.clientY - y) < TAP && setValue(input, event.clientX)) input.dispatchEvent(new Event('change', {bubbles: true}));
    };
    doc.addEventListener('pointerdown', event => {
        press = null;
        if (!coarse?.matches || event.button > 0) return;
        const input = rangeAt(doc, event.target, event.clientX, event.clientY);
        if (input) press = {id: event.pointerId, input, x: event.clientX, y: event.clientY, dragging: false};
    }, true);
    doc.addEventListener('pointermove', event => {
        if (!press || event.pointerId !== press.id) return;
        const dx = event.clientX - press.x, dy = event.clientY - press.y;
        if (!press.dragging) {
            if (Math.abs(dy) > SLOP && Math.abs(dy) >= Math.abs(dx)) { press = null; return; } // 上下：滚动
            if (Math.abs(dx) <= SLOP) return;
            press.dragging = true;
        }
        event.preventDefault();
        setValue(press.input, event.clientX);
    }, {capture: true, passive: false});
    doc.addEventListener('pointerup', event => end(event, false), true);
    doc.addEventListener('pointercancel', event => end(event, true), true);
}

export const touchRangeInternals = Object.freeze({valueAt});

/** 统一滑杆（qm-range）的填充：把此刻的位置写进 --fill-pct。 */
export const rangeFill = (min, max, value) => `${(Math.min(1, Math.max(0, (Number(value) - Number(min)) / (Number(max) - Number(min) || 1))) * 100).toFixed(1)}%`;
export function paintRange(input) { input?.style.setProperty('--fill-pct', rangeFill(input.min || 0, input.max || 100, input.value)); }
