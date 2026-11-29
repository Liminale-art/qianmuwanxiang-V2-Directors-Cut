// 测试里现场生成的小 MOBI（旧式 MOBI6，不压缩，内容是中性占位文字），以及 foliate mobi.js 在 node 里要用的最少的 DOM：
// DOMParser（text/html 的片段按 XHTML 包起来交给 xml-tree）、XMLSerializer、document.createElement('textarea')（解实体）。
// 只够这一个夹具用；KF8（AZW3）要的 SKEL／FRAG／FDST 索引这里不生成，只在本地 ST 上用真书验。
import { parseXml } from './xml-tree.mjs';

const HTML_WRAP = /<\/?(?:html|body)\b[^>]*>|<head\b[^>]*>[\s\S]*?<\/head>/gi;
const withIds = doc => {
  doc.getElementById = id => { let hit = null; const walk = n => { for (const c of n.childNodes || []) if (c.nodeType === 1 && !hit) { if (c.getAttribute('id') === id) hit = c; else walk(c); } }; walk(doc); return hit; };
  return doc;
};

export function installMobiDom() {
  const saved = { DOMParser: globalThis.DOMParser, XMLSerializer: globalThis.XMLSerializer, document: globalThis.document };
  globalThis.DOMParser = class {
    parseFromString(text, type) {
      const s = String(text);
      if (type === 'text/html') {
        const head = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(s)?.[1] || '';
        return withIds(parseXml(`<html><head>${head}</head><body>${s.replace(HTML_WRAP, '')}</body></html>`, { html: true }));
      }
      return withIds(parseXml(s));
    }
  };
  globalThis.XMLSerializer = class { serializeToString(node) { return serializeTree(node); } };
  globalThis.document = { createElement: () => ({ value: '', set innerHTML(v) { this.value = String(v).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&'); } }) };
  return () => Object.assign(globalThis, saved);
}

const escText = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = s => escText(s).replace(/"/g, '&quot;');
/** xml-tree 的树 → XML 串；根元素补上 XHTML 与 epub 命名空间声明。 */
export function serializeTree(node, root = true) {
  if (node.nodeType === 9) return serializeTree(node.documentElement, true);
  if (node.nodeType === 3 || node.nodeType === 4) return escText(node.data);
  if (node.nodeType !== 1) return '';
  const attrs = node.attributes.filter(a => !(root && (a.name === 'xmlns' || a.name === 'xmlns:epub')));
  let out = `<${node.nodeName}`;
  if (root) out += ' xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"';
  for (const a of attrs) out += ` ${a.name}="${escAttr(a.value)}"`;
  if (!node.childNodes.length) return `${out}/>`;
  return `${out}>${node.childNodes.map(c => serializeTree(c, false)).join('')}</${node.nodeName}>`;
}

/**
 * sections：每节的 HTML 片段（节与节之间放 <mbp:pagebreak/>）；images：Uint8Array[]（recindex 从 1 起）。
 * 链接写成 filepos="{{a}}" 占位，targets：{ a: '要指向的那段文字' } → 换成那段文字在全书里的字节位置。
 * 返回 ArrayBuffer。drm：把 PalmDOC 头里的 encryption 写成 2。
 */
export function buildMobi({ title = '占位书名', author = '占位作者', sections = [], images = [], targets = {}, drm = false }) {
  const enc = new TextEncoder();
  let html = `<html><head></head><body>${sections.join('<mbp:pagebreak/>')}</body></html>`;
  for (const [key, text] of Object.entries(targets)) {
    const probe = html.replace(/\{\{\w+\}\}/g, '0000000000');
    const at = enc.encode(probe.slice(0, probe.indexOf(text))).length;
    html = html.split(`{{${key}}}`).join(String(at).padStart(10, '0'));
  }
  const text = enc.encode(html);
  const textRecords = [];
  for (let i = 0; i < text.length; i += 4096) textRecords.push(text.subarray(i, i + 4096));
  const exthRecords = [[100, enc.encode(author)], [503, enc.encode(title)]];
  const exthLen = 12 + exthRecords.reduce((s, [, v]) => s + 8 + v.length, 0);
  const exth = new Uint8Array(exthLen + ((4 - (exthLen % 4)) % 4));
  const ev = new DataView(exth.buffer);
  exth.set(enc.encode('EXTH'), 0); ev.setUint32(4, exthLen); ev.setUint32(8, exthRecords.length);
  let ep = 12;
  for (const [type, value] of exthRecords) { ev.setUint32(ep, type); ev.setUint32(ep + 4, 8 + value.length); exth.set(value, ep + 8); ep += 8 + value.length; }
  const titleBytes = enc.encode(title);
  const record0 = new Uint8Array(16 + 232 + exth.length + titleBytes.length + 4);
  const r0 = new DataView(record0.buffer);
  r0.setUint16(0, 1); r0.setUint32(4, text.length); r0.setUint16(8, textRecords.length); r0.setUint16(10, 4096); r0.setUint16(12, drm ? 2 : 0);
  record0.set(enc.encode('MOBI'), 16);
  r0.setUint32(20, 232); r0.setUint32(24, 2); r0.setUint32(28, 65001); r0.setUint32(32, 12345); r0.setUint32(36, 6);
  r0.setUint32(84, 16 + 232 + exth.length); r0.setUint32(88, titleBytes.length);
  r0.setUint32(108, 1 + textRecords.length);   // 第一张图的记录号
  r0.setUint32(112, 0); r0.setUint32(128, 0x40); r0.setUint32(240, 0); r0.setUint32(244, 0xFFFFFFFF);
  record0.set(exth, 16 + 232);
  record0.set(titleBytes, 16 + 232 + exth.length);
  const records = [record0, ...textRecords, ...images];
  const headerSize = 78 + records.length * 8 + 2;
  const out = new Uint8Array(headerSize + records.reduce((s, r) => s + r.length, 0));
  const dv = new DataView(out.buffer);
  out.set(enc.encode('BOOKMOBI'), 60);
  dv.setUint16(76, records.length);
  let offset = headerSize;
  records.forEach((r, i) => { dv.setUint32(78 + i * 8, offset); out.set(r, offset); offset += r.length; });
  return out.buffer;
}
