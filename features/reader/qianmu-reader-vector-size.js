// 伴读向量的维度：可选项与「哪些向量能放在一起比」和忆幕用同一张型号表。
import { vectorDimensions, vectorIdentity, VECTOR_LIMITS } from '../../yimu/vector-contract.mjs';

export const VECTOR_SIZE_MANUAL = '__manual__';

// 0＝按模型默认；不是 1—上限之间的整数一律当 0。
export function normalizeVectorSize(value) {
  const size = Number(value);
  return Number.isSafeInteger(size) && size > 0 && size <= VECTOR_LIMITS.dimensions ? size : 0;
}

// 向量缓存认这个名字，不只认模型名：同一模型换了维度，旧向量不能再用。
export const coreadVectorSpace = (m) => vectorIdentity({ model: m?.vectorModel || '', dimensions: normalizeVectorSize(m?.vectorDimensions) });

// 换模型后，新模型没有列出这个维度就回到默认。
export const vectorSizeForModel = (model, size) => vectorDimensions(model).options.includes(size) ? size : 0;

// 手填的维度：合格返回数字，否则返回 null。
export function parseVectorSize(raw) {
  const size = normalizeVectorSize(String(raw ?? '').trim());
  return size || null;
}
export const VECTOR_SIZE_RANGE = `1—${VECTOR_LIMITS.dimensions}`;

export function renderVectorSizeView({ model, size }) {
  const known = vectorDimensions(model), current = normalizeVectorSize(size);
  const values = current && !known.options.includes(current) ? [current, ...known.options] : known.options;
  const option = (value, label) => `<option value="${value}"${value === current ? ' selected' : ''}>${label}</option>`;
  return `<label class="sd-reader-mlab">维度</label>
    <select class="sd-reader-minput sd-reader-vector-size">
      ${option(0, known.fallback ? `默认（${known.fallback}）` : '默认')}
      ${values.map((value) => option(value, value)).join('')}
      <option value="${VECTOR_SIZE_MANUAL}">手动填写…</option>
    </select>`;
}
