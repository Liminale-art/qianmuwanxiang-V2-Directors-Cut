import { readAppearancePreferences } from './qianmu-appearance-settings.js';
import { createQianmuAppearanceRuntime } from './qianmu-appearance-runtime.js';
import { prepareQianmuPortalBaseline, createQianmuClassicPainter } from './qianmu-appearance-portals.js';
import { THEME_KEYS } from './qianmu-classic-palettes.js';
import { mountQianmuInputBoundary } from '../../qianmu-input-boundary.js';

const SCROLL_TARGETS = '.sd-body,.sd-storyboard-scroll,.sd-note-list,.sd-notes-list-view,.sd-scroll,.sd-reader-body,.sd-reader-prose,.sd-theater-reader-scroll,.sd-theater-fs-body,.sd-storage-cleanup-list,.sd-storage-chat-groups,.sd-storyboard-lightbox-stage,.sd-storyboard-lightbox-detail,.sd-storyboard-video-viewer > aside,.sd-storyboard-video-draft-body,.sd-storyboard-video-draft-picker-grid,.sd-video-confirmation-body,.sd-storyboard-film-viewer > aside,.sd-storyboard-film-viewer-segments,.sd-storyboard-film-source-grid,dialog.sd-bundle-dialog > main,.sd-focus-voice-menu,.sd-focus-library-body,.sd-focus-voice-drawer-list,.sd-comfy-route-picker,.sd-comfy-route-dialog .popup-content,.sd-ensemble-target-picker,.sd-ensemble-target-dialog .popup-content,textarea';
const THEME_FONT_URLS = Object.freeze({
    glass: 'https://fontsapi.zeoseven.com/161/main/result.css',
    editorial: 'https://fontsapi.zeoseven.com/309/main/result.css',
});

// Load once, after the existing stylesheet. Classic sessions make no request.
export function loadQianmuAppearanceStyles(document, url, { timeoutMs = 8000, schedule = setTimeout, cancelSchedule = clearTimeout, external = false } = {}) {
    const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = String(url);
    if (external) { link.referrerPolicy = 'no-referrer'; link.crossOrigin = 'anonymous'; }
    let settle, done = false, timer;
    const promise = new Promise(resolve => { settle = resolve; });
    function finish(loaded) {
        if (done) return; done = true; cancelSchedule(timer); link.onload = link.onerror = null;
        if (!loaded) link.remove(); settle(loaded);
    }
    link.onload = () => finish(true); link.onerror = () => finish(false);
    timer = schedule(() => finish(false), timeoutMs);
    document.head.appendChild(link);
    return { promise, cancel() { finish(false); link.remove(); } };
}

/** App-owned mount boundaries, not a document observer. Never renders or saves. */
const SWITCHING = 'data-qm-theme-switching';
const REPAINTED_ROLES = new Set(['hive-main', 'hive-entry', 'notes-entry']);
export function createQianmuAppearanceSession({ readSettings, styleUrl, document = globalThis.document,
    readCoverAccent, loadStyles = () => loadQianmuAppearanceStyles(document, styleUrl),
    loadFont = family => loadQianmuAppearanceStyles(document, THEME_FONT_URLS[family], { external: true }),
    onError = () => {}, WeakReference = globalThis.WeakRef } = {}) {
    if (typeof readSettings !== 'function' || typeof loadStyles !== 'function' || typeof onError !== 'function') throw new TypeError('Appearance session callbacks are required.');
    let ready = false, loading = null, failed = false, epoch = 0, mounted = new WeakMap();
    // Each family's font stylesheet stays once loaded: adding or removing @font-face rules makes the
    // browser lay out every chat floor again, so switching back and forth must not touch them.
    const fonts = new Map();
    // Weak ownership preserves the existing detached-portal collection behavior.
    const roots = new Set();
    const createRuntime = () => createQianmuAppearanceRuntime({
        readSettings: () => ready ? readSettings() : { theme: readSettings()?.theme }, readCoverAccent, WeakReference,
    });
    let runtime = createRuntime();
    // Suppress Qianmu's own color/background transitions for a couple of frames
    // around a theme/accent write, so a switch repaints in one step instead of
    // animating ~50 properties. The flag sits on each Qianmu root, never on <html>:
    // there it made the browser restyle every chat floor, twice per switch.
    let switchFrame = null, switchTimer = null;
    const switching = new Set();
    const clearSwitching = () => { switchFrame = null; switchTimer = null; for (const node of switching) node.removeAttribute(SWITCHING); switching.clear(); };
    function suppressTransitions(nodes = [...roots].map(reference => reference.deref())) {
        const view = document?.defaultView;
        for (const node of nodes) if (node?.isConnected && !switching.has(node)) { node.setAttribute(SWITCHING, ''); switching.add(node); }
        if (switchFrame !== null) view?.cancelAnimationFrame?.(switchFrame);
        if (switchTimer !== null) clearTimeout(switchTimer);
        if (view?.requestAnimationFrame) switchFrame = view.requestAnimationFrame(() => { switchFrame = view.requestAnimationFrame(clearSwitching); });
        else switchTimer = setTimeout(clearSwitching, 48);
    }
    // C-28 L2: "nothing left to load" — the skin stylesheet is in, failed for good, unsupported, or the
    // family is classic (which never loads one). runtime.register() already applies the current theme to a
    // new root, so a full sync() on every mount (scroll capture over every registered root + transition
    // suppression) is only needed while a non-classic skin is still loading. Before this, classic took the
    // full sync on every mount because `ready` never becomes true for it.
    const settled = () => ready || failed || !runtime.supported || readAppearancePreferences(readSettings()).family === 'classic';
    function syncFont() {
        const family = readAppearancePreferences(readSettings()).family;
        for (const [name, font] of fonts) if (font.failed && name !== family) fonts.delete(name);   // a failed one is tried again on the next visit
        if (!ready || !runtime.supported || !Object.hasOwn(THEME_FONT_URLS, family) || fonts.has(family)) return;
        // Decorative network dependency only: never delay/roll back a usable skin,
        // retry on every mount, or turn a font outage into an appearance error.
        const entry = { failed: false, cancel() {} }; fonts.set(family, entry);
        try { const font = loadFont(family); entry.cancel = () => font.cancel(); void Promise.resolve(font.promise).then(loaded => { entry.failed = loaded !== true; }, () => { entry.failed = true; }); }
        catch { entry.failed = true; }
    }
    function sync() {
        for (const reference of roots) {
            const root = reference.deref();
            if (!root) roots.delete(reference);
            else if (!root.isConnected) mounted.get(root)?.off();
        }
        suppressTransitions();   // before the write: restoring scroll positions already forces a style pass
        runtime.sync();
        syncFont();
        if (!runtime.supported || ready || failed || readAppearancePreferences(readSettings()).family === 'classic') return Promise.resolve(ready);
        if (!loading) {
            const started = epoch;
            try { loading = loadStyles(); }
            catch (error) { failed = true; onError(error); return Promise.resolve(false); }
            loading.result = Promise.resolve(loading.promise).then(loaded => {
                if (started !== epoch) return false;
                ready = loaded === true; failed = !ready;
                if (ready) { runtime.sync(); syncFont(); }
                else onError(new Error('Qianmu appearance stylesheet could not load; keeping classic.'));
                return ready;
            }, error => {
                if (started === epoch) { failed = true; onError(error); }
                return false;
            });
        }
        return loading.result;
    }
    function mount(root, { role = 'surface', tone = null, edgeIndex = 0 } = {}) {
        if (!root?.isConnected || !runtime.supported) return () => {};
        // Register only this caller-owned subtree's known scroll containers.
        const signature = `${role}/${tone}/${edgeIndex}`, prior = mounted.get(root);
        // C-15: hive entries repaint their own classic inline fill on every re-render; re-apply the theme
        // to that one root, otherwise night mode shows the light tile until the next full sync.
        if (prior?.signature === signature && runtime.has(root)) {
            if (!settled()) void sync();
            else { if (REPAINTED_ROLES.has(role)) runtime.refresh(root); syncFont(); }
            return prior.off;
        }
        prior?.off();
        // A new panel is styled once with its classic class tokens and its markup's default states before
        // register() writes the skin (the scroll capture alone forces that pass); without suppression its
        // colours, borders and tab weights then animate from those values for a moment on every open.
        if (ready && readAppearancePreferences(readSettings()).family !== 'classic') suppressTransitions([root]);
        const release = runtime.register(root, { role, tone, edgeIndex,
            scrollTargets: () => [root, ...root.querySelectorAll(SCROLL_TARGETS)],
        });
        const releaseInput = mountQianmuInputBoundary(root), reference = new WeakReference(root);
        roots.add(reference);
        let active = true;
        const entry = { signature, off() { if (!active) return; active = false; releaseInput(); release(); roots.delete(reference); if (mounted.get(root) === entry) mounted.delete(root); } };
        mounted.set(root, entry); if (!settled()) void sync(); else syncFont(); return entry.off;
    }
    function mountNotes(ownerDocument) {
        const panel = ownerDocument.getElementById('qianmu-notes-panel-layer'), floating = ownerDocument.getElementById('qianmu-notes-float-layer');
        mount(panel); mount(floating);
        const entry = floating?.querySelector('.sd-detached-notes-entry');
        const appearance = readSettings()?.notes?.appearance || {};
        const index = Number(appearance.edgeIndex);
        mount(entry, { role: 'notes-entry', tone: appearance.tone === 'light' ? 'light' : 'dark', edgeIndex: Number.isFinite(index) ? Math.max(0, Math.trunc(index)) : 0 });
    }
    return Object.freeze({
        get supported() { return runtime.supported; },
        get ready() { return ready; },
        get status() { return !runtime.supported ? 'unsupported' : ready ? 'ready' : failed ? 'error' : loading ? 'loading' : 'idle'; },
        get size() { return runtime.size; },
        sync, mount, mountNotes,
        // For callers that only need "is the skin in?" (the theme menu asks on every panel render).
        // A full sync() re-applies the theme to every registered root, captures and restores every
        // scroll container and suppresses transitions page-wide; none of that is needed once nothing
        // is left to load, because mount() already themed the root being rendered.
        settle() { return settled() ? Promise.resolve(ready) : sync(); },
        repaintClassic(options) {
            if (!runtime.supported) return;
            const key = readSettings()?.theme;
            runtime.rebaseClassic(createQianmuClassicPainter(document, THEME_KEYS.includes(key) ? key : 'light', options));
            syncFont();
        },
        mountPortal(root, { inheritTheme = false, ...options } = {}) {
            if (!root?.isConnected || !runtime.supported) return () => {};
            if (!runtime.has(root) && (inheritTheme || readAppearancePreferences(readSettings()).family !== 'classic')) prepareQianmuPortalBaseline(root, readSettings()?.theme, { inheritTheme });
            return mount(root, options);
        },
        mountHive(root) {
            mount(root);
            for (const button of root.querySelectorAll('[data-hive-tone]')) {
                mount(button, { role: 'hive-entry', tone: button.dataset.hiveTone === 'light' ? 'light' : 'dark', edgeIndex: Math.max(0, Math.trunc(Number(button.dataset.hiveEdgeIndex) || 0)) });
            }
        },
        retry() { if (failed) { failed = false; loading?.cancel(); loading = null; } return sync(); },
        reset() {
            epoch++;
            const view = document?.defaultView;
            if (switchFrame !== null) view?.cancelAnimationFrame?.(switchFrame);
            if (switchTimer !== null) clearTimeout(switchTimer);
            clearSwitching();
            for (const reference of roots) { const root = reference.deref(); if (root) mounted.get(root)?.off(); }
            roots.clear(); runtime.dispose(); loading?.cancel(); for (const font of fonts.values()) font.cancel(); fonts.clear(); loading = null; ready = false; failed = false; mounted = new WeakMap(); runtime = createRuntime();
        },
    });
}
