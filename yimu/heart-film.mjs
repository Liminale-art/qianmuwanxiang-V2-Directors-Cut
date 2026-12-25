// 显影版头那段底片上，用户自己放的图。只存在这台设备的浏览器里（IndexedDB），不进聊天记忆、不上传。
export const FILM_SLOTS = 5, FILM_PICTURE_LIMIT = 2_000_000;
const DB = 'yimu-heart-film', STORE = 'pictures';
const PICTURE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
export const isFilmSlot = slot => Number.isInteger(slot) && slot >= 0 && slot < FILM_SLOTS;
/** 只收页面缩好的位图；别的（外链、SVG、过大的）一概不收。 */
export const isFilmPicture = value => typeof value === 'string' && value.length <= FILM_PICTURE_LIMIT && PICTURE.test(value);

const done = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
export function createFilmStore(factory = globalThis.indexedDB) {
    async function use(mode, job) {
        if (!factory) throw new Error('这个浏览器不能存图片');
        const opening = factory.open(DB, 1);
        opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
        const db = await done(opening);
        try {
            const tx = db.transaction(STORE, mode), finished = new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = tx.onerror = () => reject(tx.error); });
            const [value] = await Promise.all([job(tx.objectStore(STORE)), finished]);
            return value;
        } finally { db.close(); }
    }
    return {
        /** 五格各是哪张图，没放的是空串。 */
        all: () => use('readonly', store => Promise.all(Array.from({ length: FILM_SLOTS }, (_, slot) => done(store.get(slot))))).then(list => list.map(value => isFilmPicture(value) ? value : '')),
        put: (slot, picture) => use('readwrite', store => done(picture ? store.put(picture, slot) : store.delete(slot))),
    };
}
