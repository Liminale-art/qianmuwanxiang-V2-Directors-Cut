// 阅读页自己的字体（用户 2026-12-02）：正文、引用各选一款——跟随千幕（字体库的正文／引用字体，没设就是界面字体）、
// 宋体、黑体、楷体，或字体库里的任一款。字体库的字体要先注册（provider.family(id) 返回注册后的字体名），
// 注册过的记在这里，排版样式（qianmu-reader-typography.js）按名字取。
const BUILTIN = Object.freeze({
  serif: '"Noto Serif SC","Source Han Serif SC","Songti SC","STSong","SimSun",serif',
  sans: '"Noto Sans SC","Source Han Sans SC","PingFang SC","Microsoft YaHei","Heiti SC",sans-serif',
  kai: '"LXGW WenKai","Kaiti SC","STKaiti","KaiTi",serif',
});
export const BUILTIN_FONTS = Object.freeze([['serif', '宋体'], ['sans', '黑体'], ['kai', '楷体']]);
const KEY = /^[A-Za-z0-9_-]{1,80}$/;
// 注册后的字体名由 id 逐字转成十六进制拼出来，长度约是 id 的三倍，不能拿 id 的上限去量。
const FAMILY = /^[A-Za-z0-9_-]{1,400}$/;
export const isFontKey = value => typeof value === 'string' && KEY.test(value);
const families = new Map();
const pending = new Map();

/** 一款字体的 font-family 值；跟随（空）或字体库里还没注册的返回空串。 */
export function readerFontStack(key) {
  if (!key) return '';
  if (BUILTIN[key]) return BUILTIN[key];
  const family = families.get(key);
  return family ? `"${family}",${BUILTIN.serif}` : '';
}
export const fontLoaded = key => !key || !!BUILTIN[key] || families.has(key);

/** 注册字体库里的一款（同一款只注册一次）。返回是否可用。 */
export function loadReaderFont(key, provider) {
  if (fontLoaded(key)) return Promise.resolve(true);
  if (!isFontKey(key) || !provider?.family) return Promise.resolve(false);
  if (!pending.has(key)) {
    pending.set(key, Promise.resolve(provider.family(key)).then(family => {
      if (typeof family === 'string' && FAMILY.test(family)) { families.set(key, family); return true; }
      return false;
    }, error => { console.warn('[千幕] 阅读页字体没取到', key, error); return false; }).finally(() => pending.delete(key)));
  }
  return pending.get(key);
}

/** 字体列表：跟随千幕、三款内置、字体库里的。 */
// 字体库每读一次都要整份校验（字体多时几百毫秒），同一来源只读一次；打开设置窗、点开字体列表时用 refreshReaderFontOptions 重读。
let optionCache = new WeakMap();
export const refreshReaderFontOptions = () => { optionCache = new WeakMap(); };
export function readerFontOptions(provider) {
  if (provider && optionCache.has(provider)) return optionCache.get(provider);
  let list = [];
  try { list = (provider?.list?.() || []).filter(item => isFontKey(item?.id)).map(item => [item.id, String(item.name || item.id)]); }
  catch (error) { console.warn('[千幕] 阅读页字体列表读不出', error); }
  const options = [['', '跟随千幕'], ...BUILTIN_FONTS, ...list];
  if (provider) optionCache.set(provider, options);
  return options;
}
