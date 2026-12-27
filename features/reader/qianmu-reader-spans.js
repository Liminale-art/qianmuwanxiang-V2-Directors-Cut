// 同一正文的已读区间。跨端合并不沿用翻页的容差，保留跳过的空白。
export function readSpansOf(meta) {
  return (Array.isArray(meta?.readSpans) ? meta.readSpans : [])
    .filter(r => Array.isArray(r) && Number.isFinite(r[0]) && r[0] >= 0 && Number.isFinite(r[1]) && r[1] > r[0]).map(r => [r[0], r[1]]);
}
export function mergeReadSpans(spans, slack = 0) {
  const merged = [];
  for (const [f, t] of spans.sort((x, y) => x[0] - y[0])) {
    const last = merged.at(-1);
    if (last && f <= last[1] + slack) last[1] = Math.max(last[1], t); else merged.push([f, t]);
  }
  while (merged.length > 60) merged.splice(merged.reduce((least, r, i) => (r[1] - r[0] < merged[least][1] - merged[least][0] ? i : least), 0), 1);
  return merged;
}
