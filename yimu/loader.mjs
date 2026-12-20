// 忆幕前端的入口（manifest 的 js 指向这里）。装了千幕时，千幕的前端目录里带着同一次提交的忆幕前端（yimu/）：
// 它比这里装着的新，就用它——在 ST 里更新千幕，忆幕前端跟着就是新的，服务端没变时不必再跑后端更新脚本。
// 没装千幕、千幕是发行包（不带 yimu/）、或千幕那份不比这里新，就用这里自己的。
// 服务端没跟上时，前端照旧在设置页提示「有可用更新」，由配套安装器补齐。
// 样式表也从选中的那一份取（manifest 不再列 css，免得两份样式叠在一起）。
// 忆幕自己的模型请求用载入这一刻的 fetch（见 own-fetch.mjs）：趁后面的扩展还没载入，先记下（千幕已记过就不再记）。
const FETCH = Symbol.for('qianmu-yimu.fetch');
if (typeof globalThis[FETCH] !== 'function' && typeof globalThis.fetch === 'function') Object.defineProperty(globalThis, FETCH, { value: globalThis.fetch });
const QIANMU_DIRS = ['qianmuwanxiang-V2-Directors-Cut'];
const here = new URL('./', import.meta.url);
const parse = value => /^\d+\.\d+\.\d+$/.test(String(value || '')) ? String(value).split('.').map(Number) : null;
const newer = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]; return false; };

async function versionAt(base) {
    try {
        const response = await fetch(new URL('manifest.json', base), { cache: 'no-cache' });
        if (!response.ok) return null;
        return parse((await response.json())?.version);
    } catch (error) {
        console.info('[忆幕] 没有读到这一份前端的版本，跳过', base.href, error?.message || error);
        return null;
    }
}

/** 选哪一份：千幕带的那份严格更新才用它，否则用这里的。 */
export async function pickYimuFrontend({ own = here, dirs = QIANMU_DIRS, read = versionAt } = {}) {
    const ownVersion = await read(own);
    let pick = { base: own, version: ownVersion };
    for (const dir of dirs) {
        const base = new URL(`../${dir}/yimu/`, own);
        if (base.href === own.href) continue;
        const version = await read(base);
        if (version && (!pick.version || newer(version, pick.version))) pick = { base, version };
    }
    return pick;
}

/** 挂上选中那一份的样式表，再加载它的前端。 */
export async function bootYimu({ document = globalThis.document, load = url => import(url), own = here, ...options } = {}) {
    const { base, version } = await pickYimuFrontend({ own, ...options });
    const stamp = version ? `?v=${version.join('.')}` : '';
    if (!document.getElementById('yimu-style')) {
        const link = document.createElement('link');
        link.id = 'yimu-style'; link.rel = 'stylesheet'; link.href = new URL(`style.css${stamp}`, base).href;
        document.head.append(link);
    }
    if (base.href !== own.href) console.info(`[忆幕] 用千幕带的忆幕前端 v${version.join('.')}`);
    await load(new URL(`index.bundle.mjs${stamp}`, base).href);
    return { base: base.href, version };
}
// 在 ST 里（有页面）才真的加载；测试里只引入上面两个函数
if (typeof document !== 'undefined') await bootYimu();
