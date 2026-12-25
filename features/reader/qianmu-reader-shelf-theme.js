// 当前阅读主题在伴读面板上的几张图：书架底图（可另配夜间的）、默认封面、启动图。面板每次重画都是新的节点，重画后调一次 paint。
// 启动图要在伴读主体载入前就能显示，所以这里只依赖主题数据与取图，不碰阅读页。
import { readerLookOf } from './qianmu-reader-theme.js';
import { themeImageUrl } from './qianmu-reader-theme-files.js';

const SLOTS = ['shelf', 'shelfdark', 'cover', 'boot'];
/** host：{ coread(), images, warn(message, error) }。 */
export function createShelfTheme(host) {
  const pics = () => readerLookOf(host.coread())?.pics || {};
  return {
    async paint(root) {
      const pane = root?.querySelector('.sd-window'), look = pics();
      if (!pane) return;
      const boot = pane.querySelector('.sd-coread-boot');
      boot?.classList.toggle('has-pic', !!look.boot);   // 先让开位置，免得书的动画闪一下
      await Promise.all(SLOTS.map(async slot => {
        const key = look[slot]?.key || '';
        let url = '';
        try { url = await themeImageUrl(host.images, key, slot); } catch (error) { host.warn('reader theme image', error); }
        if (!pane.isConnected || (pics()[slot]?.key || '') !== key) return;
        if (url) pane.style.setProperty(`--rd-pic-${slot}`, `url("${url}")`); else pane.style.removeProperty(`--rd-pic-${slot}`);
        if (slot === 'cover') pane.toggleAttribute('data-cover-pic', !!url);
        if (slot === 'boot' && !url) boot?.classList.remove('has-pic');
        if (slot === 'shelf') {
          pane.querySelector(':scope > .sd-coread-shelf-pic')?.remove();
          if (!url || !pane.querySelector('.sd-coread-main[data-coread-page="shelf"]')) return;
          const layer = document.createElement('div');
          layer.className = 'sd-coread-shelf-pic'; layer.setAttribute('aria-hidden', 'true'); layer.style.opacity = String(look.shelf.alpha / 100);
          pane.prepend(layer);
        }
      }));
    },
  };
}
