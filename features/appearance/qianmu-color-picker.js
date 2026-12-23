// 千幕统一色盘：饱和度／明度面、色相条、RGB 与可编辑的 Hex。外观主题菜单与伴读阅读页共用一份换算与标记；
// 样式在 style.css（.sd-theme-custom-picker 一段）。不用系统的 input[type=color] 弹层，电脑与手机同一套。

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export function hexRgb(hex) {
    const raw = String(hex || '').replace(/^#/, '');
    if (!/^[a-f\d]{6}$/i.test(raw)) return { r: 0, g: 0, b: 0 };
    return { r: parseInt(raw.slice(0, 2), 16), g: parseInt(raw.slice(2, 4), 16), b: parseInt(raw.slice(4, 6), 16) };
}
export function rgbHex({ r, g, b }) { return `#${[r, g, b].map(value => clamp(Math.round(Number(value) || 0), 0, 255).toString(16).padStart(2, '0')).join('')}`; }
export function rgbHsv({ r, g, b }) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max };
}
export function hsvRgb({ h, s, v }) {
    h = ((h % 360) + 360) % 360;
    const c = v * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c;
    const rgb = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return { r: (rgb[0] + m) * 255, g: (rgb[1] + m) * 255, b: (rgb[2] + m) * 255 };
}
/** 手写的色值：#abc、abc、#aabbcc、aabbcc 都认，给出小写六位；不对时为空串。 */
export function parseHexInput(value) {
    const raw = String(value ?? '').trim().replace(/^#/, '');
    if (!/^(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(raw)) return '';
    return `#${(raw.length === 3 ? [...raw].map(char => char + char).join('') : raw).toLowerCase()}`;
}
export const COLOR_PICKER_INNER = `<div class="sd-theme-sv" role="slider" aria-label="饱和度与明度" tabindex="0"><i aria-hidden="true"></i></div>
              <input class="sd-theme-hue" type="range" min="0" max="360" step="1" value="0" aria-label="色相">
              <div class="sd-theme-rgb"><label>R<input type="number" min="0" max="255" step="1" data-channel="r" aria-label="红色"></label><label>G<input type="number" min="0" max="255" step="1" data-channel="g" aria-label="绿色"></label><label>B<input type="number" min="0" max="255" step="1" data-channel="b" aria-label="蓝色"></label><label>Hex<input class="sd-theme-hex" type="text" maxlength="7" autocomplete="off" spellcheck="false" aria-label="Hex 颜色"></label></div>`;

/**
 * 单独一块色盘（阅读页用；主题菜单有自己的一套保存与回滚，不走这里）。
 * onInput(hex)：拖动中，每帧最多一次；onChange(hex)：松手、改完输入框。事件不往外传，外层的委托不会误收。
 * 返回 { set(hex), dispose() }。
 */
export function bindColorPicker(root, { value = '#000000', onInput = () => {}, onChange = () => {} } = {}) {
    const sv = root.querySelector('.sd-theme-sv'), hue = root.querySelector('.sd-theme-hue'), hexInput = root.querySelector('.sd-theme-hex'), channels = [...root.querySelectorAll('[data-channel]')];
    const view = root.ownerDocument.defaultView, control = new AbortController(), on = (el, type, fn) => el.addEventListener(type, fn, { signal: control.signal });
    let hsv = { h: 0, s: 0, v: 0 }, hex = '', pointer = null, frame = 0;
    function show(next, coords = null) {
        hex = next;
        // 灰没有色相、黑没有饱和度：沿用原来的位置，色盘上的点不乱跳
        if (coords) hsv = coords;
        else { const got = rgbHsv(hexRgb(hex)); hsv = { h: got.s ? got.h : hsv.h, s: got.v ? got.s : hsv.s, v: got.v }; }
        hue.value = String(hsv.h); hue.style.setProperty('--sd-hue-thumb', `hsl(${hsv.h} 100% 50%)`);
        sv.style.backgroundImage = `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hsv.h} 100% 50%))`;
        const s = Math.round(hsv.s * 100), v = Math.round(hsv.v * 100), dot = sv.querySelector('i');
        sv.setAttribute('aria-valuemin', '0'); sv.setAttribute('aria-valuemax', '100'); sv.setAttribute('aria-valuenow', String(s)); sv.setAttribute('aria-valuetext', `饱和度 ${s}%，明度 ${v}%`);
        dot.style.left = `${hsv.s * 100}%`; dot.style.top = `${(1 - hsv.v) * 100}%`;
        const rgb = hexRgb(hex);
        for (const input of channels) input.value = String(rgb[input.dataset.channel]);
        hexInput.value = hex;
    }
    const live = () => { if (!frame) frame = view.requestAnimationFrame(() => { frame = 0; onInput(hex); }); };
    const settle = () => { view.cancelAnimationFrame(frame); frame = 0; onChange(hex); };
    const move = next => { const coords = { ...hsv, ...next }; show(rgbHex(hsvRgb(coords)), coords); };
    const at = event => { const r = sv.getBoundingClientRect(); if (r.width && r.height) { move({ s: clamp((event.clientX - r.left) / r.width, 0, 1), v: clamp(1 - (event.clientY - r.top) / r.height, 0, 1) }); live(); } };
    for (const type of ['input', 'change', 'click']) on(root, type, event => event.stopPropagation());
    on(sv, 'pointerdown', event => {
        if (event.button || pointer !== null) return;
        event.preventDefault(); sv.focus({ preventScroll: true }); pointer = event.pointerId;
        try { sv.setPointerCapture(pointer); } catch { /* 手指已经抬起 */ }
        at(event);
    });
    on(sv, 'pointermove', event => { if (event.pointerId === pointer) at(event); });
    for (const type of ['pointerup', 'pointercancel']) on(sv, type, event => { if (event.pointerId === pointer) { pointer = null; settle(); } });
    on(sv, 'keydown', event => {
        const step = event.shiftKey ? 0.1 : 0.01, [part, by] = { ArrowLeft: ['s', -step], ArrowRight: ['s', step], ArrowUp: ['v', step], ArrowDown: ['v', -step] }[event.key] || [];
        if (!part) return;
        event.preventDefault(); event.stopPropagation(); move({ [part]: clamp(hsv[part] + by, 0, 1) }); settle();
    });
    on(hue, 'input', () => { move({ h: Number(hue.value) || 0 }); live(); });
    on(hue, 'change', settle);
    const typed = next => { if (next && next !== hex) { show(next); settle(); } else show(hex); };
    for (const input of channels) on(input, 'change', () => typed(channels.every(i => /^\d{1,3}$/.test(i.value) && Number(i.value) <= 255) ? rgbHex(Object.fromEntries(channels.map(i => [i.dataset.channel, Number(i.value)]))) : ''));
    on(hexInput, 'change', () => typed(parseHexInput(hexInput.value)));
    on(hexInput, 'keydown', event => { if (event.key === 'Enter') { event.preventDefault(); typed(parseHexInput(hexInput.value)); } });
    show(parseHexInput(value) || '#000000');
    return { set: next => { const clean = parseHexInput(next); if (clean && clean !== hex && pointer === null) show(clean); }, dispose: () => { view.cancelAnimationFrame(frame); control.abort(); } };
}
