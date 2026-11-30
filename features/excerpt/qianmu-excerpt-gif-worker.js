// 书摘成图 · GIF 编码的后台线程：量化与压缩在这里做，主线程只管合成每一帧的画面。
// 消息：{type: 'start', width, height, maxBytes} → {type: 'ready'}；{type: 'frame', rect, buffer, cs} → {type: 'framed', changed, bytes}；
// {type: 'finish'} → {type: 'done', buffer}（GIF 字节，转交不复制）；出错 → {type: 'error', message, code}。
import {GIFEncoder, quantize, applyPalette} from '../../vendor/gifenc-1.0.3/gifenc.esm.js';
import {createGifCore} from './qianmu-excerpt-gif-core.js';

let core = null;
self.onmessage = event => {
    const message = event.data || {};
    try {
        if (message.type === 'start') {
            core = createGifCore({width: message.width, height: message.height, maxBytes: message.maxBytes, gifenc: {GIFEncoder, quantize, applyPalette}});
            self.postMessage({type: 'ready'});
        } else if (message.type === 'frame') {
            if (!core) throw new Error('还没开始');
            const result = core.frame(message.rect, new Uint8ClampedArray(message.buffer), message.cs);
            self.postMessage({type: 'framed', changed: result.changed, bytes: core.bytes});
        } else if (message.type === 'finish') {
            if (!core) throw new Error('还没开始');
            const bytes = core.finish();
            core = null;
            self.postMessage({type: 'done', buffer: bytes.buffer}, [bytes.buffer]);
        }
    } catch (error) {
        core = null;
        self.postMessage({type: 'error', message: String(error?.message || error), code: error?.code || ''});
    }
};
