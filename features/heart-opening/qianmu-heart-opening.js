// 素笺心脏开场：页面与素材随千幕发行（assets/heart-opening/），由忆幕在每天第一次进入有心迹的聊天时打开。
// 千幕只告诉忆幕这一页在哪；只装了忆幕、没有千幕时找不到它，就没有开场。
export const HEART_OPENING_KEY = Symbol.for('qianmu.heart-opening.v1');
export const HEART_OPENING_BASE = new URL('../../assets/heart-opening/', import.meta.url).href;
globalThis[HEART_OPENING_KEY] = Object.freeze({base: HEART_OPENING_BASE});
