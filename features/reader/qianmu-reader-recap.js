// 前情提要：隔了几天再打开一本书，用现成的记忆拼一张小卡；不调用模型。书友那边只多一句隔了多久。
import { memoryPlace } from './qianmu-reader-memory-context.js';

export const RECAP_DAYS = 3;
const DAY = 86400000, num = (value) => (value != null && Number.isFinite(Number(value)) ? Number(value) : null);

/** 距上次读这本书过了几天；不到 RECAP_DAYS 天、或从没读过，返回 0。 */
export function awayDays(lastReadAt, now = Date.now()) {
  const last = num(lastReadAt);
  const days = last > 0 ? Math.floor((now - last) / DAY) : 0;
  return days >= RECAP_DAYS ? days : 0;
}

/**
 * 从记忆里挑：从当前读位之前开始的书中内容最近两条（按书中先后），最近聊过的一条。超过读到过的最远处的一律不要。
 * 没有可用的返回 null。
 */
export function buildRecap(slices, { days, readTo, readMax, projection, comic = false }) {
  if (!days) return null;
  const max = Math.max(num(readMax) ?? 0, num(readTo) ?? 0), list = (slices || []).filter((s) => String(s?.summary || '').trim());
  const row = (slice) => ({ id: slice.id, place: memoryPlace(slice, { projection, comic }), text: String(slice.summary).trim() });
  const book = list.filter(({ provenance: p }) => p?.source === 'book' && num(p.charFrom) != null && num(p.charTo) != null && p.charTo <= max && p.charFrom < readTo)
    .sort((a, b) => (a.provenance.charTo - b.provenance.charTo) || (a.provenance.charFrom - b.provenance.charFrom)).slice(-2).map(row);
  const talk = list.filter(({ provenance: p }) => p?.source === 'dialog' && num(p.readTo) != null && p.readTo <= max)
    .sort((a, b) => (num(a.provenance.createdAt) ?? 0) - (num(b.provenance.createdAt) ?? 0)).slice(-1).map(row);
  return book.length || talk.length ? { days, book, talk } : null;
}

/** 重新打开后书友还没说过话时，提示词里的一句。 */
export function awayNote(days, messages, since, userName) {
  if (!days || (messages || []).some((m) => m?.role === 'friend' && m.text && Number(m.ts) >= since)) return '';
  return `【隔了些日子】距${userName}上次翻开这本书已有 ${days} 天，这是重新打开后你第一次开口。`;
}

/** 把卡放进阅读层；点叉、点卡外或按键就收起。重画阅读层后再调一次即可。 */
export function showRecap(stage, recap, { esc, zh = (s) => s, onClose }) {
  stage?.querySelector('.sd-reader-recap')?.remove();
  if (!stage || !recap) return null;
  const doc = stage.ownerDocument, card = doc.createElement('section');
  const group = (label, rows) => (rows.length ? `<h4>${label}</h4>${rows.map((r) => `<p>${r.place ? `<span>${esc(zh(r.place))}</span>` : ''}${esc(zh(r.text))}</p>`).join('')}` : '');
  card.className = 'sd-reader-recap';
  card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', '前情提要');
  card.innerHTML = `<header><b>前情提要</b><small>${recap.days} 天前</small><button type="button" title="关闭" aria-label="关闭"><i class="fa-solid fa-xmark"></i></button></header>
    <div class="sd-reader-recap-body">${group('书中', recap.book)}${group('聊过', recap.talk)}</div>`;
  const close = () => { stage.removeEventListener('pointerdown', outside, true); doc.removeEventListener('keydown', key, true); card.remove(); };
  const done = () => { close(); onClose?.(); };
  const outside = (event) => { if (!card.contains(event.target)) done(); };
  // 重画后旧卡已不在页面上：只摘掉监听，不算用户关掉
  const key = (event) => { if (!card.isConnected) close(); else if (!card.contains(event.target) || event.key === 'Escape') done(); };
  card.querySelector('button').addEventListener('click', done);
  stage.addEventListener('pointerdown', outside, true); doc.addEventListener('keydown', key, true);
  stage.appendChild(card);
  return card;
}
