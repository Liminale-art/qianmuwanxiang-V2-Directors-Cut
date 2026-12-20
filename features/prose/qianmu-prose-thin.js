// 排版字重往细走（正文字重／引用字重 -1–-100）。
// 浏览器不会把字形削细：font-weight 只在字体自带细体档时才有变化，大多数中文字体只有一档常规，拉到底也不变。
// 所以不碰 font-weight（真正的细体档在字体库里选），改在原字形上用一个 SVG 滤镜收边：所有字体都有效，不换档、不重排。
//
// 滤镜：peak 是邻近一个设备像素里最实的透明度，soft 是轻微模糊后的透明度。字形里挨着边缘的地方 peak 高、soft 低，
// 按落差 slope·(peak−soft) 压淡；平涂的底色、图片内部 peak 与 soft 相等，不动；字外面本来透明，乘上去也长不出东西。
// 压得最淡留 FLOOR，很细的笔画不会整根消失。模糊半径以 CSS 像素计、跟字号走（16px 时 0.3px），
// 但不小于 0.6 个设备像素（再小浏览器就当没模糊），所以设备像素比一变就要重写滤镜。
// 实测（宋、楷、黑、圆、隶与可变思源宋体，16／22px，设备像素比 1、1.5、2、3）：-50 留下约八成的墨，-100 约六成，各字体、各屏一致。
const SLOPE = 1.5;
const FLOOR = 0.25;
// 引用在正文块里，正文块的滤镜连引用一起收。引用比正文收得多：引用上再挂一个滤镜收差额，
// 两层叠起来比一层同样总量的略弱，差额乘 QUOTE_STACK 补齐。
const QUOTE_STACK = 1.2;
const SVG_NS = 'http://www.w3.org/2000/svg';
export const PROSE_THIN_SVG_ID = 'sd-prose-thin-filters';
export const PROSE_THIN_FILTER_IDS = Object.freeze({ body: 'sd-prose-thin', quote: 'sd-prose-quote-thin' });

const amount = (weight) => Math.min(100, Math.max(0, -(Number(weight) || 0))) / 100;
const blurRadius = (size, ratio) => Math.max(0.6 / ratio, 0.3 * size / 16);
const fixed = (value, digits = 4) => Number(value.toFixed(digits));

// 一次排版的收边计划：body／quote 为 null 时那一层不挂滤镜。
// quoteRefill：引用比正文收得少（不变细、加粗也算）时，正文块的滤镜会多收引用，这里给出补回去的描边宽度（CSS 像素）。
// 补多少与正文的模糊半径、少收的量成正比；设备像素比 1 时同样的描边显得更实，少补一些。
export function proseThinPlan(layout, dpr = 1) {
  const ratio = Number(dpr) > 0 ? Number(dpr) : 1;
  const body = amount(layout?.fontWeight), quote = amount(layout?.quoteFontWeight);
  const size = Number(layout?.fontSize) > 0 ? Number(layout.fontSize) : 16;
  const quoteSize = Number(layout?.quoteFontSize) > 0 ? Number(layout.quoteFontSize) : size;
  const peak = fixed(1.2 / ratio), bodyBlur = blurRadius(size, ratio);
  return {
    body: body > 0 ? { slope: fixed(body * SLOPE), blur: fixed(bodyBlur), peak } : null,
    quote: quote > body ? { slope: fixed((quote - body) * SLOPE * QUOTE_STACK), blur: fixed(blurRadius(quoteSize, ratio)), peak } : null,
    quoteRefill: body > quote ? fixed((ratio < 1.25 ? 0.8 : 0.95) * bodyBlur * (body - quote), 3) : 0,
  };
}

function filterNode(doc, id) {
  const filter = doc.createElementNS(SVG_NS, 'filter');
  filter.id = id;
  filter.setAttribute('color-interpolation-filters', 'sRGB');
  const step = (tag, attrs) => {
    const node = doc.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    filter.append(node);
    return node;
  };
  step('feMorphology', { in: 'SourceAlpha', operator: 'dilate', radius: '1', result: 'peak' });
  step('feGaussianBlur', { in: 'SourceAlpha', stdDeviation: '0.3', result: 'soft' });
  step('feComposite', { in: 'peak', in2: 'soft', operator: 'arithmetic', k1: '0', k2: '0', k3: '0', k4: '1', result: 'keep' });
  const transfer = step('feComponentTransfer', { in: 'keep', result: 'mask' });
  const alpha = doc.createElementNS(SVG_NS, 'feFuncA');
  alpha.setAttribute('type', 'linear'); alpha.setAttribute('slope', String(1 - FLOOR)); alpha.setAttribute('intercept', String(FLOOR));
  transfer.append(alpha);
  step('feComposite', { in: 'SourceGraphic', in2: 'mask', operator: 'in' });
  return filter;
}

// 把计划写进页面上的两个滤镜（没有就建一个零尺寸的 svg 放在 body 末尾）。不用的那层写成不收边。
export function syncProseThinFilters(doc, plan) {
  if (!doc?.body) return null;
  let svg = doc.getElementById(PROSE_THIN_SVG_ID);
  if (!plan?.body && !plan?.quote && !svg) return null;
  if (!svg) {
    svg = doc.createElementNS(SVG_NS, 'svg');
    svg.id = PROSE_THIN_SVG_ID;
    svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
    svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
    svg.setAttribute('style', 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none');
    const defs = doc.createElementNS(SVG_NS, 'defs');
    defs.append(filterNode(doc, PROSE_THIN_FILTER_IDS.body), filterNode(doc, PROSE_THIN_FILTER_IDS.quote));
    svg.append(defs);
    doc.body.append(svg);
  }
  for (const [role, id] of Object.entries(PROSE_THIN_FILTER_IDS)) {
    const filter = svg.querySelector(`#${id}`), spec = plan?.[role];
    if (!filter) continue;
    const slope = spec?.slope || 0;
    filter.querySelector('feMorphology')?.setAttribute('radius', String(spec?.peak || 1));
    filter.querySelector('feGaussianBlur')?.setAttribute('stdDeviation', String(spec?.blur || 0.3));
    const keep = filter.querySelector('feComposite[result="keep"]');
    keep?.setAttribute('k2', String(-slope)); keep?.setAttribute('k3', String(slope));
  }
  return svg;
}

// 设备像素比变了（缩放页面、窗口挪到另一块屏）时回调；每次变后换成盯新的比值。
export function watchDevicePixelRatio(win, onChange) {
  let query = null;
  const listen = () => {
    query?.removeEventListener?.('change', changed);
    query = win?.matchMedia?.(`(resolution: ${win.devicePixelRatio || 1}dppx)`) || null;
    query?.addEventListener?.('change', changed);
  };
  function changed() { listen(); onChange(win.devicePixelRatio || 1); }
  listen();
  return () => query?.removeEventListener?.('change', changed);
}
