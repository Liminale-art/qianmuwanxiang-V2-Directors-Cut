// 书摘成图 · 向 ST 取图：角色与人设的头像（ST 自己的头像地址），以及「链接」来源的图（浏览器直接取，不经代理）。
// 取回来的一律按文件头认一次是不是位图；认不出的不收。
import {safeImageBlob} from '../reader/qianmu-reader-media.js';
import {normalizeAvatarFile} from './qianmu-excerpt-bind.js';

export const LINK_IMAGE_BYTES = 40 * 1024 * 1024;
const fail = (message, code) => Object.assign(new Error(message), {code});

// 链接：只认 http(s)（相对地址按当前页面算）；跨站不让读（CORS）时给一句能看懂的话。
export async function fetchImageLink(link, {fetch = globalThis.fetch, base = globalThis.location?.href, signal} = {}) {
    let url;
    try { url = new URL(String(link ?? '').trim(), base); } catch (error) { throw fail('链接格式不对', 'link_invalid'); }
    if (!/^https?:$/.test(url.protocol)) throw fail('只能用 http 或 https 链接', 'link_invalid');
    let response;
    try { response = await fetch(url.href, {credentials: 'same-origin', signal}); }
    catch (error) {
        if (error?.name === 'AbortError') throw error;
        console.warn('[千幕] 书摘成图：链接取图失败', url.href, error);
        throw fail('这个链接读不出图：对方网站不允许网页取图，或网络不通', 'link_blocked');
    }
    if (!response.ok) throw fail(`这个链接读不出（${response.status}）`, 'link_status');
    const length = Number(response.headers?.get?.('content-length'));
    if (length > LINK_IMAGE_BYTES) throw fail('图片超过 40MB', 'link_size');
    const blob = await response.blob();
    if (blob.size > LINK_IMAGE_BYTES) throw fail('图片超过 40MB', 'link_size');
    const image = await safeImageBlob(blob);
    if (!image) throw fail('这个链接里不是图片', 'link_type');
    return image;
}

// 分镜图库里的图：多是 ST 自己的地址（同源），也可能是 data:／blob: 地址或外链；一样按文件头认、40MB 为限。
export async function fetchGalleryImage(link, {fetch = globalThis.fetch, base = globalThis.location?.href, signal} = {}) {
    const value = String(link ?? '').trim();
    if (!/^(?:data:image\/|blob:)/i.test(value)) return fetchImageLink(value, {fetch, base, signal});
    let blob;
    try { const response = await fetch(value, {signal}); if (!response.ok) throw new Error(String(response.status)); blob = await response.blob(); }
    catch (error) {
        if (error?.name === 'AbortError') throw error;
        console.warn('[千幕] 书摘成图：图库的图读不出', error);
        throw fail('这张图读不出来了', 'gallery_missing');
    }
    if (blob.size > LINK_IMAGE_BYTES) throw fail('图片超过 40MB', 'link_size');
    const image = await safeImageBlob(blob);
    if (!image) throw fail('这张图不是位图', 'link_type');
    return image;
}

const encodePath = file => encodeURIComponent(file);
// ST 的头像地址：原图（characters／User Avatars）取不到时用缩略图。
export function avatarUrls({kind, file}) {
    const name = encodePath(file);
    return kind === 'user' ? [`/User%20Avatars/${name}`, `/thumbnail?type=persona&file=${name}`] : [`/characters/${name}`, `/thumbnail?type=avatar&file=${name}`];
}
export const avatarThumb = ({kind, file}) => avatarUrls({kind, file})[1];

const stContext = () => globalThis.SillyTavern?.getContext?.() || null;
// 当前人设的头像：ST 的 user_avatar（从 ST 主脚本取，与伴读同一处），取不到时看人设列表里选中的那一个。
async function stPersonaFile(document) {
    try {
        const url = document?.querySelector?.('script[src$="/script.js"]')?.src || new URL('/script.js', globalThis.location?.origin).href;
        const st = await import(url);
        const file = normalizeAvatarFile(st?.user_avatar);
        if (file) return file;
    } catch (error) { console.warn('[千幕] 书摘成图：读不到当前人设头像，改看人设列表', error); }
    return normalizeAvatarFile(document?.querySelector?.('#user_avatar_block .avatar-container.selected')?.getAttribute?.('data-avatar-id'));
}

// 排版台用的头像来源。characters() 角色列表 [{name, file}]；personas() 人设列表 [{name, file}]；persona() → {name, file}；charFile(origin) 按出处的角色名找头像文件；
// image(target) → 位图 Blob（取不到返回 null）。
export function createStAvatarHost({getContext = stContext, document = globalThis.document, fetch = globalThis.fetch} = {}) {
    let personaJob = null;
    const characters = () => {
        const seen = new Set();
        return (Array.isArray(getContext()?.characters) ? getContext().characters : []).map(character => ({name: String(character?.name || '').trim(), file: normalizeAvatarFile(character?.avatar)}))
            .filter(item => item.name && item.file && !seen.has(item.file) && seen.add(item.file));
    };
    // 人设列表 [{name, file}]（ST 的 power_user.personas：头像文件 → 名字）。
    const personas = () => Object.entries(getContext()?.powerUserSettings?.personas || {})
        .map(([file, name]) => ({name: String(name || '').trim() || String(file), file: normalizeAvatarFile(file)})).filter(item => item.file);
    return Object.freeze({
        characters,
        personas,
        async persona() {
            personaJob ??= stPersonaFile(document);
            const file = await personaJob;
            const context = getContext();
            return {file, name: String(context?.powerUserSettings?.personas?.[file] || context?.name1 || '').trim()};
        },
        resetPersona() { personaJob = null; },
        charFile(origin) { return origin?.char ? characters().find(item => item.name === origin.char)?.file || '' : ''; },
        async image(target) {
            for (const url of avatarUrls(target)) {
                try {
                    const response = await fetch(url, {credentials: 'same-origin'});
                    if (!response.ok) continue;
                    const blob = await safeImageBlob(await response.blob());
                    if (blob) return blob;
                } catch (error) { console.warn('[千幕] 书摘成图：头像取不到', url, error); }
            }
            return null;
        },
    });
}
