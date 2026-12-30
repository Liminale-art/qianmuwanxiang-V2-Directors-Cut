import { createHost } from './host.mjs';
import { createApi } from './client.mjs';
import { createController } from './runtime.mjs';
import { readYimuServiceRelease } from './release-version.mjs';
import { createView, mountEntries } from './view.mjs';
import { COMPANION_READY } from './companion-runtime.mjs';
import { createJournal } from './journal.mjs';
import { mountLetterScene } from './letter-scene.mjs';
import { mountHeartOpening } from './heart-opening.mjs';

let instance = null;
export function boot() {
    if (instance || !globalThis.SillyTavern?.getContext?.() || !globalThis.document?.body) return instance;
    const notify = (message, tone = 'success') => (globalThis.document?.defaultView?.toastr || globalThis.toastr)?.[tone]?.(message);
    const getUi = () => {
        const saved = globalThis.SillyTavern.getContext().extensionSettings?.yimu;
        return { showShortcut: saved?.showShortcut === true, ...(Number.isSafeInteger(saved?.manualBatchFloors) ? { manualBatchFloors: saved.manualBatchFloors } : {}) };
    };
    let removeEntries = null, settledService = null, pending = null, opening = null, letters = null;
    const host = createHost();
    // 日志只在本机浏览器里：整理与每轮生成各记一笔，供「管理」页查看。
    const journal = createJournal();
    // A background recheck keeps the last settled service status instead of flashing "checking".
    const render = state => {
        const ui = getUi(), status = state.service?.status;
        if (status && status !== 'checking') settledService = state.service;
        const shown = status === 'checking' && !state.loading && settledService ? { ...state, service: settledService } : state;
        removeEntries?.update(ui, shown); letters?.update(shown);
        // 面板关着时不整页重画（一轮生成会报好几次状态，每次都要重排全部记忆卡片）：只记下最新状态，打开时画一次。
        if (view.isOpen?.() === false) { pending = { ...shown, ui }; view.heart?.update(); return; }
        pending = null; view.render({ ...shown, ui });
    };
    const view = createView({ getGrowthCard: host.growthCard, getHeartState: () => controller.state, connectionApi: host.connectionApi, letterApi: host.letterApi, onReadLetter: id => letters?.read(id), journal, onNotice: notify, floors: onUpdate => host.floors(onUpdate), onAction: async (type, payload) => {
        if (type !== 'uiSettings') return controller.action(type, payload);
        const ctx = globalThis.SillyTavern.getContext();
        if (!ctx.extensionSettings || typeof ctx.saveSettingsDebounced !== 'function') throw new Error('当前 ST 尚不能保存界面设置，请稍后重试。');
        const previous = ctx.extensionSettings.yimu;
        const saved = previous && typeof previous === 'object' && !Array.isArray(previous) ? previous : {};
        // Each preference is saved on its own; an absent key keeps its stored value.
        const next = { ...saved };
        if ('showShortcut' in payload) next.showShortcut = payload.showShortcut === true;
        if ('manualBatchFloors' in payload) {
            if (!Number.isSafeInteger(payload.manualBatchFloors) || payload.manualBatchFloors < 1 || payload.manualBatchFloors > 2000) throw new Error('每批层数请填 1–2000 的整数。');
            next.manualBatchFloors = payload.manualBatchFloors;
        }
        ctx.extensionSettings.yimu = next;
        try { await ctx.saveSettingsDebounced(); }
        catch (error) { if (previous === undefined) delete ctx.extensionSettings.yimu; else ctx.extensionSettings.yimu = previous; throw error; }
        render(controller.state);
        return true;
    } });
    const controller = createController({ host, api: createApi(), onChange: render, onNotice: notify, latestService: readYimuServiceRelease, journal });
    // Reopening a loaded chat re-reads quietly so controls never flash disabled.
    const open = () => {
        view.open();
        if (pending) { const state = pending; pending = null; view.render(state); }
        const current = controller.state;
        const warm = Boolean(current.snapshot && current.document && !current.loading && !current.error);
        void controller.refresh(warm ? { quiet: true, auto: false } : {});
    };
    removeEntries = mountEntries(open);
    letters = mountLetterScene({ onAction: (type, payload) => controller.action(type, payload), onNotice: notify, onMailbox: () => { open(); view.showLetters(); } });
    opening = mountHeartOpening({ heart: view.heart, getState: () => controller.state });
    render(controller.state);
    const unsubscribe = host.subscribe((name, args) => controller.event(name, args));
    const focus = () => { void controller.refresh({ quiet: true, auto: false }); };
    globalThis.addEventListener('focus', focus);
    globalThis.addEventListener(COMPANION_READY, focus);
    const interceptor = (...args) => controller.intercept(...args);
    globalThis.yimuGenerationInterceptor = interceptor;
    const dispose = () => {
        opening.destroy(); letters.destroy(); controller.destroy(); unsubscribe(); removeEntries(); view.destroy();
        globalThis.removeEventListener('focus', focus);
        globalThis.removeEventListener(COMPANION_READY, focus);
        globalThis.removeEventListener('pagehide', dispose);
        if (globalThis.yimuGenerationInterceptor === interceptor) delete globalThis.yimuGenerationInterceptor;
        instance = null;
    };
    globalThis.addEventListener('pagehide', dispose, { once: true });
    instance = { controller, view, dispose };
    void controller.refresh({ quiet: true, auto: true });
    return instance;
}

// ST loads extensions after exposing getContext. DOM readiness is the only deferred dependency.
if (globalThis.document?.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
else boot();
