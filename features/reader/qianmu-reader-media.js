// 导入要用的小工具：图片的自然尺寸（读文件头）、媒体类型嗅探、SHA-256、SHA-1、字体解混淆。
// 除 rasterizeSvgImage（只在主线程调用）外不碰 DOM，Worker 里也能用。SHA-256 有 crypto.subtle 就用，没有（局域网 http 下）
// 用已引入的 noble-hashes；SHA-1 只为 EPUB 字体解混淆（IDPF 算法），自写，几十行。
import { sha256 as nobleSha256 } from '../../vendor/noble-hashes-2.4.0/sha2.js';

const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');

// 只认这几种位图。图的类型只看文件头，从不信清单里的 media-type、扩展名或备份包里写的类型：
// 同源 blob: 地址若带着 image/svg+xml、text/html 之类的类型，单独打开就会在 ST 页面的源里执行脚本。
export const RASTER_IMAGE_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/bmp']);
const ascii = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, to));

/** 文件头 → 位图类型；认不出（含 SVG、HTML、空）返回 ''。 */
export function sniffImageType(bytes) {
  if (!bytes || bytes.length < 4) return '';
  if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return 'image/jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && ascii(bytes, 1, 4) === 'PNG' && bytes[4] === 0x0D && bytes[5] === 0x0A && bytes[6] === 0x1A && bytes[7] === 0x0A) return 'image/png';
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(ascii(bytes, 0, 6))) return 'image/gif';
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'image/webp';
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === 'ftyp' && /^avi[fs]$/.test(ascii(bytes, 8, 12))) return 'image/avif';
  if (bytes.length >= 26 && bytes[0] === 0x42 && bytes[1] === 0x4D) return 'image/bmp';
  return '';
}

/**
 * 显示前的图：按文件头重新封一次，类型只会是 RASTER_IMAGE_TYPES 之一；认不出的返回 null（不显示）。
 * 已存的书、备份包恢复的图都走这里，所以库里哪怕存着 SVG、HTML 或标错类型的 Blob，打开 blob: 地址也只会当图看。
 */
export async function safeImageBlob(blob) {
  if (!blob || typeof blob.slice !== 'function' || !(blob.size > 0)) return null;
  const type = sniffImageType(new Uint8Array(await blob.slice(0, 32).arrayBuffer()));
  return type ? new Blob([blob], { type }) : null;
}

/** 字节是不是一个 SVG 文档（可带 BOM、XML 声明、注释、DOCTYPE）。 */
export function looksLikeSvg(bytes) {
  if (!bytes || bytes.length < 5) return false;
  let head = new TextDecoder('utf-8').decode(bytes.subarray(0, Math.min(bytes.length, 4096))).replace(/^﻿/, '');
  for (let i = 0; i < 16; i++) {
    const next = head.replace(/^\s+/, '').replace(/^<\?[\s\S]*?\?>/, '').replace(/^<!--[\s\S]*?-->/, '').replace(/^<!DOCTYPE[^>[]*(?:\[[\s\S]*?\])?\s*>/i, '');
    if (next === head) break;
    head = next;
  }
  return /^<(?:[\w-]+:)?svg[\s>/]/i.test(head);
}

export const SVG_RASTER = Object.freeze({ maxBytes: 8 * 1048576, scale: 4, smallScale: 8, maxEdge: 4096, maxPixels: 8e6, timeoutMs: 8000 });

/**
 * SVG → PNG（导入时、主线程）。SVG 只当 <img> 从 data: 地址载入（图片模式不执行脚本、不加载外部资源），
 * 画到画布上存 PNG；以后就是一张普通位图，永不以 SVG 类型出现在同源地址上。
 * 按自然尺寸的 4 倍画（≤64px 的字形图 8 倍），文字大小显示也清楚；返回 { blob, w, h }，w／h 是自然（CSS）尺寸。
 */
export async function rasterizeSvgImage(bytes, { document = globalThis.document, limits = SVG_RASTER } = {}) {
  if (!document || typeof document.createElement !== 'function') throw new Error('SVG_RASTER_UNAVAILABLE');
  if (!bytes || bytes.length > limits.maxBytes) throw new Error('SVG_TOO_LARGE');
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('SVG_READ_FAILED'));
    reader.readAsDataURL(new Blob([bytes], { type: 'image/svg+xml' }));
  });
  const img = document.createElement('img');
  img.decoding = 'async';
  img.src = dataUrl;
  let timer = 0;
  try {
    await Promise.race([img.decode(), new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('SVG_RASTER_TIMEOUT')), limits.timeoutMs); })]);
  } finally { clearTimeout(timer); }
  const natural = svgSize(bytes);
  const w = natural?.w || img.naturalWidth, h = natural?.h || img.naturalHeight;
  if (!(w > 0 && h > 0)) throw new Error('SVG_NO_SIZE');
  const edge = Math.max(w, h);
  const scale = Math.min(edge <= 64 ? limits.smallScale : limits.scale, limits.maxEdge / edge, Math.sqrt(limits.maxPixels / (w * h)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale)); canvas.height = Math.max(1, Math.round(h * scale));
  try {
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve, reject) => canvas.toBlob(value => (value ? resolve(value) : reject(new Error('SVG_RASTER_FAILED'))), 'image/png'));
    return { blob, w, h };
  } finally { canvas.width = canvas.height = 0; img.removeAttribute('src'); }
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
    if (type === 'image/bmp' && bytes.length >= 26) return { w: Math.abs(dv.getInt32(18, true)), h: Math.abs(dv.getInt32(22, true)) };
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
