// 收纳进蜂巢的第三方悬浮按钮，有的贴着自己画一个小状态窗（生成时弹出的进度胶囊之类）。按钮藏起来以后，
// 状态窗照旧在按钮的位置旁弹出，就孤零零飘在外面。这里认出这样的状态窗：与按钮同在一层（同一个父元素或同一个
// Shadow Root，父元素是 body 时不认——那一层什么都有），正显示着，贴着按钮（相距不超过 24px），本身没有可操作的
// 控件（面板、对话框不算，它们是从蜂巢点开的）。它显示期间按钮照常露出，收起后再藏回去。
const GAP = 24;
const CONTROLS = 'button, input, select, textarea, a[href], [tabindex], [contenteditable], details, summary';
const SETTLE_MS = 420; // 显隐常带过渡：过渡结束（或这么久之后）再看一次

function ownLayer(host) {
  const parent = host?.parentNode, doc = host?.ownerDocument;
  return parent && doc && parent !== doc && parent !== doc.body && parent !== doc.documentElement ? parent : null;
}

function companions(host) {
  return Array.from(ownLayer(host)?.children || []).filter((node) => node !== host);
}

// 正在淡入的也算：状态窗多半从按钮里长出来、缩回按钮里，按钮要在它刚开始出现时就露出，等它完全淡出才藏。
function appearing(node) {
  try {
    return node.getAnimations?.().some((animation) => animation.playState === 'running'
      && Number(animation.effect?.getKeyframes?.().at(-1)?.opacity) >= 0.05) === true;
  } catch (_) { return false; }
}

function shown(node, view) {
  if (node.hidden) return false;
  const style = view.getComputedStyle(node);
  if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) < 0.05 && !appearing(node)) return false;
  const rect = node.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function touching(a, b) {
  const dx = Math.max(a.left - b.right, b.left - a.right, 0), dy = Math.max(a.top - b.bottom, b.top - a.bottom, 0);
  return Math.hypot(dx, dy) <= GAP;
}

export function dockCompanionShown(host) {
  const view = host?.ownerDocument?.defaultView;
  if (!view || !host.isConnected) return false;
  const own = host.getBoundingClientRect();
  return companions(host).some((node) => !node.matches(CONTROLS) && !node.querySelector(CONTROLS)
    && shown(node, view) && touching(node.getBoundingClientRect(), own));
}

// onChange(shown) 只在显隐变了时调用；isLive() 为假（收纳已解除、按钮已移除）时自行停掉。
export function watchDockCompanions(host, onChange, { isLive = () => true } = {}) {
  const parent = ownLayer(host), view = host?.ownerDocument?.defaultView;
  if (!parent || !view?.MutationObserver) return { shown: false, stop() {} };
  let current = dockCompanionShown(host), now = 0, later = 0, stopped = false;
  const check = () => {
    if (stopped) return;
    if (!isLive() || !host.isConnected) { stop(); return; }
    const next = dockCompanionShown(host);
    if (next !== current) { current = next; onChange(next); }
  };
  const schedule = () => {
    if (stopped) return;
    if (!now) now = view.setTimeout(() => { now = 0; check(); }, 0);
    view.clearTimeout(later); later = view.setTimeout(check, SETTLE_MS);
  };
  const observer = new view.MutationObserver((records) => {
    if (records.some((record) => record.type === 'childList')) observe();
    schedule();
  });
  function observe() {
    observer.disconnect();
    observer.observe(parent, { childList: true });
    for (const node of companions(host)) observer.observe(node, { attributes: true });
    if (parent.host) observer.observe(parent.host, { attributes: true });
  }
  function stop() {
    if (stopped) return;
    stopped = true; observer.disconnect();
    view.clearTimeout(now); view.clearTimeout(later);
    for (const type of ['transitionend', 'transitioncancel']) parent.removeEventListener(type, schedule);
  }
  observe();
  for (const type of ['transitionend', 'transitioncancel']) parent.addEventListener(type, schedule);
  return { get shown() { return current; }, stop };
}
