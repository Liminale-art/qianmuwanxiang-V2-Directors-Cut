// 导入要用的小工具：图片的自然尺寸（读文件头）、媒体类型嗅探、SHA-256、SHA-1、字体解混淆。
// 不碰 DOM，Worker 里也能用。SHA-256 有 crypto.subtle 就用，没有（局域网 http 下）用已引入的 noble-hashes；
// SHA-1 只为 EPUB 字体解混淆（IDPF 算法），自写，几十行。
import { sha256 as nobleSha256 } from '../../vendor/noble-hashes-2.4.0/sha2.js';

const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');

/** 文件头 → 媒体类型（认不出时按扩展名）。 */
export function sniffImageType(bytes, name = '') {
  if (bytes && bytes.length >= 4) {
    if (bytes[0] === 0xFF && bytes[1] === 0xD8) return 'image/jpeg';
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) return 'image/png';
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
    if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  }
  const ext = String(name).toLowerCase().split('.').pop();
  return { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', bmp: 'image/bmp' }[ext] || '';
}

// SVG 的尺寸：width／height（带单位时按 CSS 换算成像素），没有就取 viewBox。
function svgSize(bytes) {
  const head = new TextDecoder('utf-8').decode(bytes.subarray(0, Math.min(bytes.length, 4096)));
  const tag = /<svg\b[^>]*>/i.exec(head)?.[0];
  if (!tag) return null;
  const attr = name => new RegExp(`\\s${name}\\s*=\\s*["']([^"']+)["']`, 'i').exec(tag)?.[1] || '';
  const px = value => {
    const m = /^\s*([\d.]+)\s*(px|pt|pc|mm|cm|in|em)?\s*$/i.exec(value);
    if (!m) return 0;
    const n = Number(m[1]);
    return Math.round(n * ({ pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, em: 16 }[String(m[2] || '').toLowerCase()] || 1));
  };
  let w = px(attr('width')), h = px(attr('height'));
  if (!w || !h) {
    const vb = attr('viewBox').trim().split(/[\s,]+/).map(Number);
    if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) { if (!w && !h) { w = Math.round(vb[2]); h = Math.round(vb[3]); } else if (!w) w = Math.round(h * vb[2] / vb[3]); else h = Math.round(w * vb[3] / vb[2]); }
  }
  return w && h ? { w, h } : null;
}

/** 图片的自然像素尺寸：PNG IHDR、JPEG SOF、GIF、WebP（VP8／VP8L／VP8X）、SVG。认不出为 null。 */
export function imageNaturalSize(bytes, mime = '') {
  if (!bytes || bytes.length < 10) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = mime || sniffImageType(bytes);
  try {
    if (type === 'image/png' && bytes.length >= 24) return { w: dv.getUint32(16), h: dv.getUint32(20) };
    if (type === 'image/gif') return { w: dv.getUint16(6, true), h: dv.getUint16(8, true) };
    if (type === 'image/jpeg') {
      let p = 2;
      while (p + 9 < bytes.length) {
        if (bytes[p] !== 0xFF) { p++; continue; }
        const marker = bytes[p + 1];
        if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { p += 2; continue; }
        const len = dv.getUint16(p + 2);
        if ((marker >= 0xC0 && marker <= 0xCF) && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC) return { w: dv.getUint16(p + 7), h: dv.getUint16(p + 5) };
        p += 2 + len;
      }
      return null;
    }
    if (type === 'image/webp' && bytes.length >= 30) {
      const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
      if (chunk === 'VP8 ') return { w: dv.getUint16(26, true) & 0x3FFF, h: dv.getUint16(28, true) & 0x3FFF };
      if (chunk === 'VP8L') { const b = dv.getUint32(21, true); return { w: (b & 0x3FFF) + 1, h: ((b >> 14) & 0x3FFF) + 1 }; }
      if (chunk === 'VP8X') return { w: 1 + (bytes[24] | bytes[25] << 8 | bytes[26] << 16), h: 1 + (bytes[27] | bytes[28] << 8 | bytes[29] << 16) };
      return null;
    }
    if (type === 'image/svg+xml') return svgSize(bytes);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;   // 截断的文件头：尺寸未知
  }
  return null;
}

/** SHA-256（十六进制）。 */
export async function sha256Hex(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const subtle = globalThis.crypto?.subtle;
  if (subtle && globalThis.isSecureContext !== false) return hex(new Uint8Array(await subtle.digest('SHA-256', bytes)));
  return hex(nobleSha256(bytes));
}

/** SHA-1（只给字体解混淆用；输出 20 字节）。 */
export function sha1(bytes) {
  const ml = bytes.length, words = new Uint32Array((((ml + 8) >> 6) + 1) * 16);
  for (let i = 0; i < ml; i++) words[i >> 2] |= bytes[i] << (24 - (i % 4) * 8);
  words[ml >> 2] |= 0x80 << (24 - (ml % 4) * 8);
  words[words.length - 1] = ml * 8;
  let h0 = 0x67452301, h1 = 0xEFCDAB89, h2 = 0x98BADCFE, h3 = 0x10325476, h4 = 0xC3D2E1F0;
  const w = new Uint32Array(80);
  for (let off = 0; off < words.length; off += 16) {
    for (let t = 0; t < 16; t++) w[t] = words[off + t];
    for (let t = 16; t < 80; t++) { const x = w[t - 3] ^ w[t - 8] ^ w[t - 14] ^ w[t - 16]; w[t] = (x << 1) | (x >>> 31); }
    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let t = 0; t < 80; t++) {
      const f = t < 20 ? (b & c) | (~b & d) : t < 40 ? b ^ c ^ d : t < 60 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d;
      const k = t < 20 ? 0x5A827999 : t < 40 ? 0x6ED9EBA1 : t < 60 ? 0x8F1BBCDC : 0xCA62C1D6;
      const temp = (((a << 5) | (a >>> 27)) + f + e + k + w[t]) >>> 0;
      e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = temp;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
  }
  const out = new Uint8Array(20), view = new DataView(out.buffer);
  [h0, h1, h2, h3, h4].forEach((h, i) => view.setUint32(i * 4, h));
  return out;
}

export const FONT_OBFUSCATION = Object.freeze({ idpf: 'http://www.idpf.org/2008/embedding', adobe: 'http://ns.adobe.com/pdf/enc#RC' });

/** 字体解混淆：IDPF 用 unique-identifier（去掉空白）的 SHA-1 与前 1040 字节异或；Adobe 用 UUID 的 16 字节与前 1024 字节异或。 */
export function deobfuscateFont(bytes, algorithm, identifier) {
  const out = new Uint8Array(bytes);
  let key, length;
  if (algorithm === FONT_OBFUSCATION.idpf) {
    key = sha1(new TextEncoder().encode(String(identifier || '').replace(/[ \u0009\u000D\u000A]/g, '')));
    length = 1040;
  } else if (algorithm === FONT_OBFUSCATION.adobe) {
    const hexDigits = String(identifier || '').replace(/^urn:uuid:/i, '').replace(/[^0-9a-f]/gi, '');
    if (hexDigits.length !== 32) return null;
    key = Uint8Array.from(hexDigits.match(/../g), h => parseInt(h, 16));
    length = 1024;
  } else return null;
  for (let i = 0; i < Math.min(length, out.length); i++) out[i] ^= key[i % key.length];
  return out;
}
