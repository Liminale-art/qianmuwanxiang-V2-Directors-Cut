// 故事成书的图：照聊天里看得见的取（插在段落间的插图、楼层附带的图），成书时一张张取回来放进书里。
// 宿主给原料：{ display（附图默认列表还是图集）, shots: [{ record }], url(值) → 安全地址, anchor(root, records), insert(root, anchor, img, tails) }。
import { floorMedia } from './qianmu-reader-story-book.js';
import { looksLikeSvg, sniffImageType } from './qianmu-reader-media.js';

export const STORY_PICTURES = Object.freeze({ totalBytes: 256 * 1048576, lanes: 4, timeoutMs: 20000 });

export function storyPictureSource({ display, shots = [], url, anchor, insert }) {
  const byFloor = new Map(), tails = new WeakMap();
  for (const { record } of shots) byFloor.set(record.floor, [...byFloor.get(record.floor) || [], record]);
  const place = record => (root, img) => {
    if (!tails.has(root)) tails.set(root, new Map());
    return insert(root, anchor(root, [record]), img, tails.get(root)) === true;
  };
  return (message, index) => ({
    placed: (byFloor.get(index) || []).map(record => ({ src: url(record.url), place: place(record) })).filter(pic => pic.src),
    after: floorMedia(message, display).map(url).filter(Boolean),
  });
}

/** 编号们 → { pics: Map(编号 → 字节), missed }。取不到、不是图、超出总量的略过并计数。 */
export async function fetchStoryPictures(numbers, sources, { fetch = globalThis.fetch.bind(globalThis), limits = STORY_PICTURES, onProgress = () => {}, warn = () => {} } = {}) {
  const got = new Map(), queue = [...numbers];
  let used = 0, done = 0;
  const one = async n => {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), limits.timeoutMs);
    try {
      const response = await fetch(sources[n], { signal: stop.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (!sniffImageType(bytes) && !looksLikeSvg(bytes)) throw new Error('not an image');
      if (used + bytes.length > limits.totalBytes) throw new Error('too many bytes');
      used += bytes.length; got.set(n, bytes);
    } catch (error) { warn('story picture unavailable', error); }
    finally { clearTimeout(timer); onProgress({ done: ++done, total: numbers.length }); }
  };
  await Promise.all(Array.from({ length: Math.min(limits.lanes, queue.length) }, async () => { while (queue.length) await one(queue.shift()); }));
  return { pics: got, missed: numbers.length - got.size };
}
