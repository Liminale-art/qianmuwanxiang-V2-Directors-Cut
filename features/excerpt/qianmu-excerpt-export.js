// 书摘成图 · 导出尺寸：按像素给宽 × 高（中间一把锁，锁着时改一边另一边按页面比例跟着变；解开时页面按比例放进这个框，留出的边透明）。
// 上面的下拉是原稿大小／2 倍／3 倍／自定（选了就填好数字，改了数字就成了自定）。长图页只给宽，高跟着内容。
// 超过浏览器画布的上限（单边、面积）时按比例缩到上限以内。尺寸的计算是纯函数；buildExportPanel 只画浮层里的几样控件。

export const EXPORT_PRESETS = Object.freeze([['1', '原稿大小', 1], ['2', '2 倍', 2], ['3', '3 倍', 3], ['custom', '自定', 0]]);
const PRESET_SCALE = new Map(EXPORT_PRESETS.filter(([, , k]) => k).map(([key, , k]) => [key, k]));
export const EXPORT_SIDE = Object.freeze({min: 16, max: 60000});
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const side = value => { const number = Math.round(Number(value)); return Number.isFinite(number) && number > 0 ? clamp(number, EXPORT_SIDE.min, EXPORT_SIDE.max) : 0; };

// 浏览器画布的上限：iOS 的面积上限约 1678 万像素；其余手机按 3355 万、电脑按 6711 万（再大内存吃不消），单边都是 16384。
export function canvasLimits(view = globalThis) {
    const nav = view?.navigator, agent = String(nav?.userAgent || '');
    if (/iP(hone|ad|od)/.test(agent) || /Macintosh/.test(agent) && Number(nav?.maxTouchPoints) > 1) return {side: 16384, area: 16_777_216};
    if (/Android|Mobile/.test(agent)) return {side: 16384, area: 33_554_432};
    return {side: 16384, area: 67_108_864};
}

// 记住的选择：{preset, w, h, lock, format}。自定且锁着时只有 w 算数（高按每页的比例）；解开时 w × h 是给每一页的框。
// format：'png'（默认）或 'gif'（只在稿里有动图时出现；有动图的页导出 GIF，其余页仍是 PNG）。
export const EXPORT_FORMATS = Object.freeze([['png', 'PNG'], ['gif', 'GIF']]);
export function normalizeExportChoice(raw) {
    const value = isRecord(raw) ? raw : {};
    const preset = EXPORT_PRESETS.some(([key]) => key === value.preset) ? value.preset : '1';
    return {preset, w: side(value.w), h: side(value.h), lock: value.lock !== false, format: value.format === 'gif' ? 'gif' : 'png'};
}
// 这一页（页面 px：pageW × pageH）照这个选择时框里填的宽高与锁。长图页总是锁着（只给宽）。
export function choiceSize(choice, pageW, pageH, {long = false} = {}) {
    const k = PRESET_SCALE.get(choice.preset);
    if (k) return {w: Math.round(pageW * k), h: Math.round(pageH * k), lock: true};
    const w = choice.w || pageW;
    if (choice.lock || long) return {w, h: Math.max(1, Math.round(w * pageH / pageW)), lock: true};
    return {w, h: choice.h || Math.max(1, Math.round(w * pageH / pageW)), lock: false};
}
// 改了宽／高、开关锁、选了下拉里的一项以后的选择。
export function editExportWidth(choice, w, pageW, pageH, options = {}) {
    const now = choiceSize(choice, pageW, pageH, options), next = side(w) || now.w;
    return {preset: 'custom', w: next, h: now.lock ? Math.max(1, Math.round(next * pageH / pageW)) : now.h, lock: now.lock};
}
export function editExportHeight(choice, h, pageW, pageH, options = {}) {
    const now = choiceSize(choice, pageW, pageH, options), next = side(h) || now.h;
    if (now.lock) return {preset: 'custom', w: Math.max(EXPORT_SIDE.min, Math.round(next * pageW / pageH)), h: next, lock: true};
    return {preset: 'custom', w: now.w, h: next, lock: false};
}
export function toggleExportLock(choice, pageW, pageH, options = {}) {
    const now = choiceSize(choice, pageW, pageH, options);
    const lock = !now.lock;
    return {preset: 'custom', w: now.w, h: lock ? Math.max(1, Math.round(now.w * pageH / pageW)) : now.h, lock};
}
export function pickExportPreset(choice, key, pageW, pageH, options = {}) {
    if (key !== 'custom') return {...normalizeExportChoice({...choice, preset: key}), lock: true};
    const now = choiceSize(choice, pageW, pageH, options);
    return {preset: 'custom', w: now.w, h: now.h, lock: now.lock};
}

// 一页实际导出成多大：{width, height, draw: {x, y, w, h}（页面画在哪）, scale（每页面 px 几个像素）, clamped（缩到了画布上限以内）}。
export function exportGeometry(choice, pageW, pageH, {long = false, limits = {side: 16384, area: 67_108_864}} = {}) {
    const size = choiceSize(choice, pageW, pageH, {long});
    let width = size.w, height = size.h, scale, draw;
    if (size.lock) { scale = width / pageW; height = Math.max(1, Math.round(pageH * scale)); draw = {x: 0, y: 0, w: width, h: height}; }
    else {
        scale = Math.min(width / pageW, height / pageH);
        const w = Math.max(1, Math.round(pageW * scale)), h = Math.max(1, Math.round(pageH * scale));
        draw = {x: Math.floor((width - w) / 2), y: Math.floor((height - h) / 2), w, h};
    }
    const factor = Math.min(1, limits.side / width, limits.side / height, Math.sqrt(limits.area / (width * height)));
    if (factor >= 1) return {width, height, draw, scale, clamped: false};
    const fit = value => Math.max(1, Math.floor(value * factor));
    return {width: fit(width), height: fit(height), draw: {x: Math.floor(draw.x * factor), y: Math.floor(draw.y * factor), w: fit(draw.w), h: fit(draw.h)},
        scale: scale * factor, clamped: true};
}

// PNG 大概多大：纸面平涂的地方压得很小，杂色、照片与效果多的地方大得多。只是个约数。
// features：{grain 0–100, images 图片张数, effects 带效果的图层数}。
export function estimatePngBytes(width, height, {grain = 0, images = 0, effects = 0} = {}) {
    const perPixel = 0.05 + clamp(grain, 0, 100) / 100 * 2.4 + Math.min(1.6, images * 0.8) + Math.min(1.2, effects * 0.35);
    return Math.round(width * height * perPixel + 4096);
}
export function formatBytes(bytes) {
    if (bytes >= 1048576) return `约 ${(bytes / 1048576).toFixed(bytes >= 10 * 1048576 ? 0 : 1)} MB`;
    return `约 ${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// 浮层：（有动图时）PNG／GIF、下拉、宽 [锁] 高、像素与大小、超限时一行说明、导出按钮。
// host：{ui: {make, button, textButton}, choice, page: {w, h, long}, pages（页数）, limits, features, onChange(choice), onExport(choice),
// gif?: {plan(choice) → {width, height, frames, seconds, estimate, notes: [], pages（几页是动图）}}——稿里有动图时才给。
export function buildExportPanel(host) {
    const {make, button, textButton} = host.ui, {w: pageW, h: pageH, long} = host.page, options = {long};
    let choice = normalizeExportChoice(host.choice), format = host.gif ? choice.format : 'png';
    const form = make('form', 'qm-xs-export');
    const formats = make('div', 'qm-xs-seg qm-xs-export-format');
    formats.setAttribute('role', 'radiogroup'); formats.setAttribute('aria-label', '格式');
    for (const [key, label] of EXPORT_FORMATS) {
        const node = make('button', '', label); node.type = 'button'; node.dataset.format = key;
        node.setAttribute('role', 'radio');
        node.addEventListener('click', () => { format = key; paint(); });
        formats.append(node);
    }
    formats.hidden = !host.gif;
    const select = make('select', 'qm-xs-select');
    select.setAttribute('aria-label', '导出尺寸');
    for (const [key, label] of EXPORT_PRESETS) { const option = make('option', '', label); option.value = key; select.append(option); }
    const field = label => {
        const input = make('input', 'qm-xs-num qm-xs-export-num');
        input.type = 'number'; input.min = String(EXPORT_SIDE.min); input.max = String(EXPORT_SIDE.max); input.step = '1'; input.setAttribute('aria-label', label); input.title = label;
        return input;
    };
    const width = field('宽（像素）'), height = field('高（像素）');
    const lock = button('锁定宽高比', 'link', () => { choice = toggleExportLock(choice, pageW, pageH, options); paint(); });
    lock.classList.add('qm-xs-export-lock');
    const size = make('div', 'qm-xs-export-size'), limit = make('div', 'qm-xs-export-limit');
    const dims = make('div', 'qm-xs-bar qm-xs-export-dims');
    dims.append(width, lock, height, make('span', 'qm-xs-unit', 'px'));
    // 提交按钮：点它或在数字框里按回车都是导出。
    const go = textButton('导出', () => {}, 'is-primary');
    go.type = 'submit';
    form.append(formats, select, dims, size, limit, go);
    const current = () => ({...choice, format});
    function paint(skip = null) {
        const now = choiceSize(choice, pageW, pageH, options), geometry = exportGeometry(choice, pageW, pageH, {long, limits: host.limits});
        for (const node of formats.children) node.setAttribute('aria-checked', String(node.dataset.format === format));
        select.value = choice.preset;
        if (skip !== width) width.value = String(now.w);
        if (skip !== height) height.value = String(now.h);
        height.disabled = !!long;
        lock.hidden = !!long;
        lock.setAttribute('aria-pressed', String(now.lock));
        lock.querySelector('.qm-xs-icon')?.replaceWith(host.ui.icon(now.lock ? 'link' : 'unlink'));
        lock.title = now.lock ? '解开宽高比' : '锁定宽高比'; lock.setAttribute('aria-label', lock.title);
        const notes = geometry.clamped ? [`超出浏览器画布上限，已按比例缩到 ${geometry.width} × ${geometry.height}`] : [];
        if (format === 'gif') {
            // 动图那几页：按 GIF 的上限排好的尺寸、帧数、时长；其余页照旧是 PNG。
            const plan = host.gif.plan(current());
            const rest = Math.max(0, (host.pages || 1) - plan.pages);
            size.textContent = `${plan.width} × ${plan.height} px · ${plan.frames} 帧 · ${plan.seconds} 秒 · ${formatBytes(plan.estimate)}${plan.pages > 1 ? ` · ${plan.pages} 张` : ''}${rest ? ` ＋ ${rest} 张 PNG` : ''}`;
            notes.push(...plan.notes);
        } else {
            const bytes = estimatePngBytes(geometry.width, geometry.height, host.features) * Math.max(1, host.pages || 1);
            size.textContent = `${geometry.width} × ${geometry.height} px · ${formatBytes(bytes)}${host.pages > 1 ? ` · ${host.pages} 张` : ''}`;
        }
        limit.hidden = !notes.length;
        limit.textContent = notes.join('；');
        host.onChange?.(current());
    }
    select.addEventListener('change', () => { choice = pickExportPreset(choice, select.value, pageW, pageH, options); paint(); });
    const typed = (input, edit) => () => {
        const value = Math.round(Number(input.value));
        if (!Number.isFinite(value) || value < 1) return;
        choice = edit(choice, value, pageW, pageH, options); paint(input);
    };
    width.addEventListener('input', typed(width, editExportWidth));
    height.addEventListener('input', typed(height, editExportHeight));
    for (const input of [width, height]) input.addEventListener('change', () => paint());
    form.addEventListener('submit', event => { event.preventDefault(); host.onExport(current()); });
    paint();
    return {node: form, focus: () => select.focus()};
}
