// 带底图的高亮：::highlight() 不能铺图，所以在单元里垫一层框，一行字一个。层挂在单元里面，翻页、滚动跟着单元走，只有重排才重画。
// 图的地址与宽高比在阅读层的 --rd-rule-<规则 id>、--rd-rule-<规则 id>-ar 上，这台设备没有这张图时什么也不画。

/** 一段文字的矩形并成一行一个：同一行里挨着的并起来，换行、换栏就另起。 */
export function lineBoxes(rects, vertical = false) {
  const out = [], a = vertical ? ['top', 'bottom', 'left', 'right'] : ['left', 'right', 'top', 'bottom'];
  for (const r of rects) {
    const box = { left: r.left, right: r.right, top: r.top, bottom: r.bottom }, last = out.at(-1);
    if (box.right - box.left < 0.5 || box.bottom - box.top < 0.5) continue;
    if (last) {
      const thick = Math.min(last[a[3]] - last[a[2]], box[a[3]] - box[a[2]]), overlap = Math.min(last[a[3]], box[a[3]]) - Math.max(last[a[2]], box[a[2]]);
      const apart = Math.max(box[a[0]] - last[a[1]], last[a[0]] - box[a[1]]);
      if (overlap > thick / 2 && apart < thick * 0.6) {
        for (const k of ['left', 'top']) last[k] = Math.min(last[k], box[k]);
        for (const k of ['right', 'bottom']) last[k] = Math.max(last[k], box[k]);
        continue;
      }
    }
    out.push(box);
  }
  return out;
}

// 只量文字：Range 自己的矩形里会混进整段落的框；注音的小字不算一行
function textRects(source) {
  const top = source.commonAncestorContainer, doc = top.ownerDocument, out = [];
  const take = node => {
    if (node.parentElement?.closest('rt, rp')) return;
    const r = doc.createRange();
    r.selectNodeContents(node);
    if (node === source.startContainer) r.setStart(node, source.startOffset);
    if (node === source.endContainer) r.setEnd(node, source.endOffset);
    out.push(...r.getClientRects());
  };
  if (top.nodeType === 3) { take(top); return out; }
  const walker = doc.createTreeWalker(top, 4);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) if (source.intersectsNode(node)) take(node);
  return out;
}

/** 一个框的样式。slice 为 0 整张拉伸；否则按九宫格，边角照图的比例缩到这一行的高（竖排是宽）。 */
export function pictureBoxStyle(box, pic, vertical = false) {
  const thick = vertical ? box.right - box.left : box.bottom - box.top, pad = thick * pic.pad / 100, n = v => `${Math.round(v * 100) / 100}px`;
  const frame = `left:${n(box.left - pad)};top:${n(box.top - pad)};width:${n(box.right - box.left + pad * 2)};height:${n(box.bottom - box.top + pad * 2)};`;
  const image = `var(${pic.name},none)`;
  if (!pic.slice) return `${frame}background:${image} center/100% 100% no-repeat;`;
  const corner = n((thick + pad * 2) * pic.slice / 100), ratio = `var(${pic.name}-ar,1)`;
  const widths = vertical ? `calc(${corner} / ${ratio}) ${corner}` : `${corner} calc(${corner} * ${ratio})`;
  return `${frame}border:0 solid transparent;border-image:${image} ${pic.slice}% fill / ${widths} stretch;`;
}

/** 重画一个单元的底图层；list：[{ range, pic:{ name, slice, pad } }]，空的就撤掉。 */
export function drawHighlightPictures(unit, list, vertical = false) {
  unit.picLayer?.remove(); unit.picLayer = null;
  if (!list?.length) return;
  const origin = unit.el.getBoundingClientRect(), layer = document.createElement('div');
  layer.className = 'qm-pic-layer'; layer.setAttribute('data-qm-ui', ''); layer.setAttribute('aria-hidden', 'true');
  for (const { range, pic } of list) for (const box of lineBoxes(textRects(range), vertical)) {
    const el = document.createElement('div');
    el.className = 'qm-hl-pic';
    el.style.cssText = pictureBoxStyle({ left: box.left - origin.left, right: box.right - origin.left, top: box.top - origin.top, bottom: box.bottom - origin.top }, pic, vertical);
    layer.appendChild(el);
  }
  unit.el.appendChild(layer); unit.picLayer = layer;
}
