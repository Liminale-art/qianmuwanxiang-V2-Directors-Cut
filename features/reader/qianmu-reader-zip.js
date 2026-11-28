// 读 zip（EPUB）：中央目录 → 本地头 → stored／deflate（浏览器原生 DecompressionStream）。
// 导入开头建一次索引：解码后的精确路径与小写路径各一张 Map，不再每次查文件都遍历全部条目。不碰 DOM，Worker 里也能用。

async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined') throw new Error('NO_INFLATE');
  // 直接把视图塞进流里（new Blob([bytes]) 会先同步复制一份）
  const source = new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } });
  const stream = source.pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** 打开 zip。返回 { names, has(path), get(path) → 条目, read(path) → Uint8Array, size(path) }。路径不分大小写兜底。 */
export function openZipIndex(buffer) {
  const buf = buffer instanceof ArrayBuffer ? buffer : buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  const bytes = new Uint8Array(buf), dv = new DataView(buf), n = bytes.length;
  let eocd = -1;
  for (let i = n - 22; i >= Math.max(0, n - 22 - 65535); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('EPUB_BAD_ZIP');
  const count = dv.getUint16(eocd + 10, true), cdOffset = dv.getUint32(eocd + 16, true);
  if (cdOffset === 0xFFFFFFFF || count === 0xFFFF) throw new Error('EPUB_ZIP64');
  const exact = new Map(), lower = new Map(), names = [];
  const utf8 = new TextDecoder('utf-8');
  let p = cdOffset;
  for (let i = 0; i < count && p + 46 <= n; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), compSize = dv.getUint32(p + 20, true), size = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
    const localOff = dv.getUint32(p + 42, true);
    const name = utf8.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    const entry = { name, method, compSize, size, localOff };
    if (!exact.has(name)) { exact.set(name, entry); names.push(name); }
    const low = name.toLowerCase();
    if (!lower.has(low)) lower.set(low, entry);
    p += 46 + nameLen + extraLen + commentLen;
  }
  const get = path => exact.get(path) || lower.get(String(path || '').toLowerCase()) || null;
  const raw = entry => {
    const lp = entry.localOff;
    if (lp + 30 > n || dv.getUint32(lp, true) !== 0x04034b50) throw new Error('EPUB_BAD_ZIP');
    const start = lp + 30 + dv.getUint16(lp + 26, true) + dv.getUint16(lp + 28, true);
    return bytes.subarray(start, start + entry.compSize);
  };
  return {
    names, get, has: path => !!get(path),
    size: path => get(path)?.size ?? 0,
    async read(path) {
      const entry = get(path);
      if (!entry) return null;
      const comp = raw(entry);
      if (entry.method === 0) return comp;
      if (entry.method === 8) return inflateRaw(comp);
      throw new Error('EPUB_UNSUPPORTED_METHOD');
    },
  };
}

/**
 * 书内相对路径 → zip 里的完整路径：去掉 ?query 与 #片段，逐段 decodeURIComponent（失败用原段），处理 ../、./ 与以 / 开头的路径。
 * base 是引用方文件的完整路径。返回 { path, fragment }；外链（有协议）返回 null。
 */
export function resolveBookHref(base, href) {
  const raw = String(href || '').trim();
  if (!raw) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return null;
  const hash = raw.indexOf('#');
  const beforeHash = hash >= 0 ? raw.slice(0, hash) : raw;
  let fragment = hash >= 0 ? raw.slice(hash + 1) : '';
  try { fragment = decodeURIComponent(fragment); } catch (error) { if (!(error instanceof URIError)) throw error; }
  const pathPart = beforeHash.split('?')[0];
  if (!pathPart) return { path: String(base || ''), fragment };
  const stack = pathPart.startsWith('/') ? [] : String(base || '').split('/').slice(0, -1);
  for (const seg of pathPart.split('/')) {
    let part = seg;
    try { part = decodeURIComponent(seg); } catch (error) { if (!(error instanceof URIError)) throw error; }
    if (part === '..') stack.pop();
    else if (part && part !== '.') stack.push(part);
  }
  return { path: stack.join('/'), fragment };
}
