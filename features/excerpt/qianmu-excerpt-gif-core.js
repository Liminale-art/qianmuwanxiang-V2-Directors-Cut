// 书摘成图 · GIF 编码（不碰 DOM；Worker 与主线程兜底同一份）。量化与 LZW 用 vendor 里的 gifenc（调用方传进来）。
// 第一帧是整页；之后每帧只送「会变的那一块」，没变的像素写成透明（叠在上一帧上），静的部分不重复编码、不闪。
// GIF 的透明只有一位：不透明度 ≥ 50% 的点按它自己的颜色画满，其余算透明（异形画布、留边透明的导出照此）。
// 某帧里有原来不透明、现在要透明的点（动图挪开后露出页外的透明处）时，上一帧改成「放完清掉」，这一帧整张重写。

// gifenc：{GIFEncoder, quantize, applyPalette}。maxBytes：编出来超过就抛错（内存保护）。
export function createGifCore({width, height, gifenc, maxBytes = Infinity}) {
    const {GIFEncoder, quantize, applyPalette} = gifenc;
    if (!(width > 0 && height > 0)) throw new RangeError('GIF 尺寸无效');
    const encoder = GIFEncoder(), count = width * height;
    const shown = new Uint8ClampedArray(count * 4);   // 现在画面上的样子（透明度只有 0／255）
    const buffers = [new Uint8Array(count), new Uint8Array(count)];
    let flip = 0, pending = null, frames = 0, started = false;

    function write(frame, dispose) {
        encoder.writeFrame(frame.index, width, height, {palette: frame.palette, delay: frame.cs * 10, repeat: 0,
            transparent: frame.transparent >= 0, transparentIndex: Math.max(0, frame.transparent), dispose});
        frames++;
        if (encoder.bytesView().length > maxBytes) throw Object.assign(new Error('动图太大'), {code: 'gif_too_large'});
    }
    // 把要写的点（list：像素序号）取色、量化，填进 index；其余是透明。full：每个点都写（没有透明时不用留透明色）。
    function paint(index, list, length, transparentNeeded) {
        const rgba = new Uint8Array(Math.max(1, length) * 4);
        for (let i = 0; i < length; i++) {
            const o = list[i] * 4;
            rgba[i * 4] = shown[o]; rgba[i * 4 + 1] = shown[o + 1]; rgba[i * 4 + 2] = shown[o + 2]; rgba[i * 4 + 3] = 255;
        }
        const palette = length ? quantize(rgba, transparentNeeded ? 255 : 256, {format: 'rgb565'}) : [[0, 0, 0]];
        let transparent = -1;
        if (transparentNeeded) { transparent = palette.length; palette.push([0, 0, 0]); index.fill(transparent); }
        if (length) {
            const mapped = applyPalette(rgba, palette.slice(0, transparent >= 0 ? transparent : palette.length), 'rgb565');
            for (let i = 0; i < length; i++) index[list[i]] = mapped[i];
        }
        if (palette.length < 2) palette.push([0, 0, 0]);
        return {palette, transparent};
    }

    return {
        // 一帧：rect {x, y, w, h}（导出像素；第一帧必须是整张），data 这一块的 RGBA（未预乘），cs 延时（10ms 为单位）。
        // 返回 {changed}：这一块里变了几个点（0 时这帧并进上一帧的延时）。
        frame(rect, data, cs) {
            const {x, y, w, h} = rect;
            if (!started && (x || y || w !== width || h !== height)) throw new RangeError('第一帧要整张');
            if (x < 0 || y < 0 || x + w > width || y + h > height || data.length < w * h * 4) throw new RangeError('这一块超出画面');
            const changed = new Uint32Array(w * h);
            let length = 0, clear = false;
            for (let row = 0; row < h; row++) {
                for (let col = 0; col < w; col++) {
                    const i = (row * w + col) * 4, p = (y + row) * width + x + col, o = p * 4;
                    const opaque = data[i + 3] >= 128;
                    if (!opaque) { if (shown[o + 3]) clear = true; continue; }
                    if (shown[o + 3] && shown[o] === data[i] && shown[o + 1] === data[i + 1] && shown[o + 2] === data[i + 2]) continue;
                    changed[length++] = p;
                }
            }
            if (started && !clear && !length) { pending.cs += cs; return {changed: 0}; }
            // 写进 shown（这一块按新的来；透明的点清掉）。
            for (let row = 0; row < h; row++) {
                const from = row * w * 4, to = ((y + row) * width + x) * 4;
                for (let col = 0; col < w * 4; col += 4) {
                    if (data[from + col + 3] >= 128) { shown[to + col] = data[from + col]; shown[to + col + 1] = data[from + col + 1]; shown[to + col + 2] = data[from + col + 2]; shown[to + col + 3] = 255; }
                    else { shown[to + col] = shown[to + col + 1] = shown[to + col + 2] = shown[to + col + 3] = 0; }
                }
            }
            const index = buffers[flip]; flip ^= 1;
            let list = changed, total = length, transparentNeeded;
            if (!started || clear) {
                // 整张重写：所有不透明的点。
                list = new Uint32Array(count); total = 0;
                for (let p = 0; p < count; p++) if (shown[p * 4 + 3]) list[total++] = p;
                transparentNeeded = total < count;
            } else transparentNeeded = true;
            const {palette, transparent} = paint(index, list, total, transparentNeeded);
            // 上一帧这时才写：它放完要不要清掉，要看这一帧。
            if (pending) write(pending, clear ? 2 : 1);
            pending = {index, palette, transparent, cs: Math.max(2, Math.round(cs))};
            started = true;
            return {changed: length};
        },
        finish() {
            if (pending) write(pending, 1);
            pending = null;
            encoder.finish();
            return encoder.bytes();
        },
        get frames() { return frames + (pending ? 1 : 0); },
        get bytes() { return encoder.bytesView().length; },
    };
}
