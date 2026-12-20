import test from 'node:test';
import assert from 'node:assert/strict';
import { proseThinPlan, syncProseThinFilters, watchDevicePixelRatio, PROSE_THIN_SVG_ID, PROSE_THIN_FILTER_IDS } from '../features/prose/qianmu-prose-thin.js';

// 只够 syncProseThinFilters 用的最小 DOM：按标签、#id、标签[属性="值"] 查找。
function fakeDocument() {
  const all = [];
  const node = (tag) => {
    const el = {
      tagName: tag, attributes: {}, children: [], id: '',
      setAttribute(name, value) { this.attributes[name] = String(value); },
      getAttribute(name) { return this.attributes[name] ?? null; },
      append(...kids) { this.children.push(...kids); },
      descendants() { return this.children.flatMap((kid) => [kid, ...kid.descendants()]); },
      querySelector(selector) {
        const id = selector.match(/^#(.+)$/), attr = selector.match(/^(\w+)\[(\w+)="([^"]+)"\]$/);
        return this.descendants().find((kid) => id ? kid.id === id[1] : attr ? kid.tagName === attr[1] && kid.attributes[attr[2]] === attr[3] : kid.tagName === selector) || null;
      },
    };
    all.push(el);
    return el;
  };
  const body = node('body');
  return { body, created: all, createElementNS: (_ns, tag) => node(tag), getElementById: (id) => body.descendants().find((kid) => kid.id === id) || null };
}

test('thinning plan: nothing at zero or above, a body filter below zero, blur follows font size but never under 0.6 device px', () => {
  for (const weight of [0, 40, 100]) assert.deepEqual(proseThinPlan({ fontWeight: weight, quoteFontWeight: weight, fontSize: 16 }, 2), { body: null, quote: null, quoteRefill: 0 });
  assert.deepEqual(proseThinPlan({ fontWeight: -100, quoteFontWeight: -100, fontSize: 16 }, 2), { body: { slope: 1.5, blur: 0.3, peak: 0.6 }, quote: null, quoteRefill: 0 });
  assert.deepEqual(proseThinPlan({ fontWeight: -50, quoteFontWeight: -50, fontSize: 16 }, 1).body, { slope: 0.75, blur: 0.6, peak: 1.2 }, '设备像素比 1：模糊不小于 0.6 个设备像素');
  assert.equal(proseThinPlan({ fontWeight: -100, quoteFontWeight: -100, fontSize: 22 }, 3).body.blur, 0.4125, '字号大，模糊跟着大');
  assert.equal(proseThinPlan({ fontWeight: -250, quoteFontWeight: 0, fontSize: 16 }, 2).body.slope, 1.5, '超出 -100 按 -100');
});

test('thinning plan keeps the quote independent: a second filter for the extra thinning, a refill stroke for the shortfall', () => {
  const extra = proseThinPlan({ fontWeight: -20, quoteFontWeight: -70, fontSize: 16, quoteFontSize: 24 }, 2);
  assert.equal(extra.quote.slope, 0.9, '差额 0.5 × 1.5 × 1.2');
  assert.equal(extra.quote.blur, 0.45, '引用的模糊按引用字号');
  assert.equal(extra.quoteRefill, 0);
  const refill = proseThinPlan({ fontWeight: -100, quoteFontWeight: 0, fontSize: 16 }, 2);
  assert.equal(refill.quote, null);
  assert.equal(refill.quoteRefill, 0.285);
  assert.equal(proseThinPlan({ fontWeight: -100, quoteFontWeight: 0, fontSize: 16 }, 1).quoteRefill, 0.48, '设备像素比 1 少补一些');
  assert.equal(proseThinPlan({ fontWeight: -100, quoteFontWeight: 60, fontSize: 16 }, 2).quoteRefill, 0.285, '引用加粗也照样补回');
  assert.equal(proseThinPlan({ fontWeight: 0, quoteFontWeight: -30, fontSize: 16 }, 2).quote.slope, 0.54);
});

test('filters are written once into a hidden svg and then only retuned', () => {
  const doc = fakeDocument();
  assert.equal(syncProseThinFilters(doc, proseThinPlan({ fontWeight: 0, quoteFontWeight: 0, fontSize: 16 }, 2)), null, '不收边时不建 svg');
  assert.equal(doc.getElementById(PROSE_THIN_SVG_ID), null);
  const svg = syncProseThinFilters(doc, proseThinPlan({ fontWeight: -100, quoteFontWeight: 0, fontSize: 16 }, 2));
  assert.equal(doc.body.children.at(-1), svg);
  assert.equal(svg.attributes.width, '0');
  const body = svg.querySelector(`#${PROSE_THIN_FILTER_IDS.body}`), quote = svg.querySelector(`#${PROSE_THIN_FILTER_IDS.quote}`);
  assert.equal(body.attributes['color-interpolation-filters'], 'sRGB');
  assert.deepEqual(body.children.map((step) => step.tagName), ['feMorphology', 'feGaussianBlur', 'feComposite', 'feComponentTransfer', 'feComposite']);
  assert.equal(body.querySelector('feMorphology').attributes.operator, 'dilate');
  assert.equal(body.querySelector('feMorphology').attributes.radius, '0.6');
  assert.equal(body.querySelector('feGaussianBlur').attributes.stdDeviation, '0.3');
  const keep = body.querySelector('feComposite[result="keep"]');
  assert.deepEqual([keep.attributes.k2, keep.attributes.k3, keep.attributes.k4], ['-1.5', '1.5', '1']);
  assert.deepEqual([body.querySelector('feFuncA').attributes.slope, body.querySelector('feFuncA').attributes.intercept], ['0.75', '0.25'], '最淡留四分之一');
  assert.deepEqual([quote.querySelector('feComposite[result="keep"]').attributes.k2, quote.querySelector('feComposite[result="keep"]').attributes.k3], ['0', '0'], '引用这层不用时不收边');
  const count = doc.created.length;
  assert.equal(syncProseThinFilters(doc, proseThinPlan({ fontWeight: -50, quoteFontWeight: -90, fontSize: 16 }, 2)), svg, '第二次只改参数');
  assert.equal(doc.created.length, count);
  assert.equal(body.querySelector('feComposite[result="keep"]').attributes.k3, '0.75');
  assert.equal(quote.querySelector('feComposite[result="keep"]').attributes.k3, '0.72');
});

test('device pixel ratio watcher re-arms on the new ratio after every change', () => {
  const queries = [];
  const win = {
    devicePixelRatio: 1,
    matchMedia(query) { const entry = { query, listeners: [], addEventListener(_t, fn) { this.listeners.push(fn); }, removeEventListener(_t, fn) { this.listeners = this.listeners.filter((f) => f !== fn); } }; queries.push(entry); return entry; },
  };
  const seen = [];
  const stop = watchDevicePixelRatio(win, (ratio) => seen.push(ratio));
  assert.equal(queries[0].query, '(resolution: 1dppx)');
  win.devicePixelRatio = 1.5; queries[0].listeners[0]();
  assert.deepEqual(seen, [1.5]);
  assert.equal(queries[0].listeners.length, 0, '旧的比值不再盯');
  assert.equal(queries[1].query, '(resolution: 1.5dppx)');
  stop();
  assert.equal(queries[1].listeners.length, 0);
});
