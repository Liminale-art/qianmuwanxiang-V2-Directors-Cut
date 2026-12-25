// 阅读主题的背景图与主题文件：缩图、存取本机附属仓、data: 地址互转。图一律按文件头认类型（只收位图）。
import { safeImageBlob } from './qianmu-reader-media.js';

const MAX_SOURCE = 40 * 1048576, MAX_EDGE = 2560;
const newKey = () => `reader-theme::${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** 选来的图：认类型、缩到长边 edge 以内，返回可存的 Blob；不是图片返回 null。 */
export async function prepareThemeImage(file, edge = MAX_EDGE) {
  if (!file || file.size > MAX_SOURCE) return null;
  const blob = await safeImageBlob(file);
  if (!blob) return null;
  let bitmap;
  try { bitmap = await createImageBitmap(blob); }
  catch (error) { console.warn('[qianmu] reader theme image: decode', error); return null; }
  try {
    const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && blob.size < 1500000) return blob;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise(resolve => canvas.toBlob(value => resolve(value || blob), 'image/webp', 0.86));
  } finally { bitmap.close?.(); }
}
export async function saveThemeImage(images, blob) { const key = newKey(); await images.put(key, blob); return key; }
export const blobToDataUrl = blob => new Promise((resolve, reject) => {
  const file = new FileReader();
  file.onload = () => resolve(String(file.result)); file.onerror = () => reject(file.error);
  file.readAsDataURL(blob);
});
export function dataUrlToBlob(url) {
  const at = url.indexOf(','), raw = atob(url.slice(at + 1)), bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return new Blob([bytes], { type: url.slice(5, url.indexOf(';')) });
}

// 正在显示的背景图与章名底图（按项各一张）：外壳重建时沿用同一个地址，换图才释放旧的。
const showing = new Map();
/** 一张主题图的显示地址；这台设备上没有这张图时是空串。 */
export async function themeImageUrl(images, key, slot = 'bg') {
  if (!showing.has(slot)) showing.set(slot, { key: '', url: '' });
  let shown = showing.get(slot);
  if (shown.key === key) return shown.url;
  const blob = key ? await safeImageBlob(await images.get(key)) : null;
  shown = showing.get(slot);
  if (shown.key === key) return shown.url;
  if (shown.url) URL.revokeObjectURL(shown.url);
  shown = { key, url: blob ? URL.createObjectURL(blob) : '' };
  showing.set(slot, shown);
  return shown.url;
}
