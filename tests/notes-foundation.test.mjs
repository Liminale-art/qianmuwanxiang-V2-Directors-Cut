import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  clearTemporaryQianmuNotes,
  createQianmuNote,
  deleteQianmuNote,
  listQianmuNotes,
  normalizeQianmuNote,
  saveQianmuNote,
} from '../features/notes/qianmu-notes.js';

// 设置默认值在 qianmu-default-settings.js，放在前面一起看（原本就在 index.js 前部）
const source = await readFile(new URL('../qianmu-default-settings.js', import.meta.url), 'utf8') + await readFile(new URL('../index.js', import.meta.url), 'utf8');
const styles = await readFile(new URL('../style.css', import.meta.url), 'utf8');
const storeSource = await readFile(new URL('../qianmu-blobstore.js', import.meta.url), 'utf8');
const notesSource = await readFile(new URL('../features/notes/qianmu-notes.js', import.meta.url), 'utf8');

const clipped = normalizeQianmuNote({ id: 'n', title: 'a'.repeat(150), body: 'b'.repeat(21000), width: 10, height: 900 });
assert.equal(clipped.title.length, 120, 'imported note titles remain bounded');
assert.equal(clipped.body.length, 20000, 'note bodies must remain bounded');

await clearTemporaryQianmuNotes();
const draft = createQianmuNote({ body: 'automatic durable ST note', pinned: false });
await assert.rejects(saveQianmuNote(draft), /账户尚未就绪/, 'anonymous drafts must not silently enter an unowned temporary store');
await assert.rejects(listQianmuNotes(), /账户尚未就绪/);
await assert.rejects(deleteQianmuNote(draft.id), /账户尚未就绪/);
assert.doesNotMatch(notesSource, /const temporaryNotes|temporaryNotes\.set|if \(note\.pinned/);
assert.match(notesSource,/current\.runtime\.save\(note\)/,'all notes delegate to the durable account runtime regardless of prominence');

assert.match(storeSource, /DB_VERSION = 16[\s\S]*STORE_NOTES = 'notes'/, 'notes keep an isolated database store');
assert.match(storeSource, /STORE_NOTES.*recoverable: false/, 'unowned legacy originals must not enter safe cleanup');
assert.match(await readFile(new URL('../features/quick-wheel/qianmu-hive-commands.js',import.meta.url),'utf8'), /id: 'notes', label: '便笺'[^\n]*glyph: 'notes'/, 'the hive owns the dedicated local note entry icon');
assert.match(source, /sd-detached-notes-entry[^\n]*data-qm-icon="notes"/, 'the detached note entry keeps the same semantic as its hive source');
assert.doesNotMatch(source, /data-widget-toggle="notes"/, 'notes have no second feature switch outside the hive choices');
assert.match(source, /function notesFeatureEnabled\(\)\s*\{\s*return Array\.isArray\(settings\.quickWheelCustomEnabled\) && settings\.quickWheelCustomEnabled\.includes\('notes'\);/, 'the valid hive selection is the single notes feature switch');
assert.match(source, /function bindNotesHiveDetachDrag[\s\S]*noteSettings\.detached = true/, 'dragging the hive cell out detaches the entry itself');
assert.match(source, /noteSettings\.appearance = \{[\s\S]*hiveTone[\s\S]*hiveEdgeIndex/, 'detaching must preserve the source hive cell tone and edge choice');
assert.match(source, /sd-detached-notes-entry[\s\S]*noteSettings\.detached = false/, 'dropping the detached entry into Qianmu returns it to the hive');
assert.match(source, /notesPanelOpen\) return[\s\S]*sd-detached-notes-entry/, 'the detached entry stays hidden while its page is open');
assert.match(source, /sd-detached-notes-entry[\s\S]*QUICK_HEX_BORDER_SVG/, 'the detached entry must retain the complete hive-cell shape');
assert.doesNotMatch(source, /sd-notes-global-entry|sd-note-title|sd-note-float/, 'the obsolete permanent entry, title field, and per-note floating control must stay removed');
assert.match(source, /sd-note-tools-toggle[\s\S]*sd-note-copy[\s\S]*sd-note-pin[\s\S]*sd-note-delete/, 'row actions belong to the compact more menu');
assert.match(source, /sd-notes-search-row[\s\S]*sd-notes-search[\s\S]*sd-note-new/, 'new note belongs beside search on the list page');
assert.match(source, /is-editor[\s\S]*sd-note-font-size-toggle[\s\S]*fa-font[\s\S]*sd-note-new[\s\S]*sd-notes-list[\s\S]*\$\{fontPop\}/, 'the icon-only font button, new note, and list controls share the editor header; the slider pops out under it');
assert.match(source, /NOTES_EDITOR_FONT_RANGE = Object\.freeze\(\{ min: 12, max: 32, fallback: 13 \}\)/, 'note font size is a 12–32px slider that falls back to thirteen pixels');
assert.match(source, /editorFontSize: 13/, 'old note settings must inherit the smallest current editor size');
assert.match(source, /sd-note-font-pop[\s\S]*sd-prose-control[\s\S]*type="range" class="qm-range" data-note-font[\s\S]*sd-num-stepper[\s\S]*type="number" data-note-font/, 'the font slider is the chat-toolkit typography control: range, steppers and number field');
assert.match(source, /function bindNoteFontSize\(root\)[\s\S]*range\.addEventListener\('input', \(\) => apply\(range\.value, false\)\)[\s\S]*range\.addEventListener\('change', \(\) => apply\(range\.value, true\)\)/, 'dragging previews the size, releasing saves it');
assert.match(source, /const apply = \(value, save\) => \{[\s\S]*--sd-note-editor-font-size[\s\S]*remeasure\(\)[\s\S]*editorFontSize = size; saveSettings\(\)/, 'a new size reaches the editor and persists');
assert.doesNotMatch(source, /noteReadView|setNoteEditorView|toggleNoteEditorView|sd-note-preview|editorView: 'edit'/, 'there is no separate read view: Markdown shows while editing');
assert.match(source, /notesLiveEditor: \{[\s\S]*import\('\.\/features\/notes\/qianmu-notes-live-editor\.js/, 'the live editor is an on-demand chunk');
assert.match(source, /async function mountNoteLiveEditor\(editor\)[\s\S]*onChange: text => \{ textarea\.value = text; textarea\.dispatchEvent\(new Event\('input'\)\); \}[\s\S]*onBlur: \(\) => textarea\.dispatchEvent\(new Event\('blur'\)\)[\s\S]*textarea\.hidden = true/, 'the textarea stays the save path; the editor writes back into it');
assert.match(source, /catch \(error\) \{ console\.warn\(`\[\$\{MODULE_NAME\}\] 便笺编辑器未载入，沿用纯文本框`, error\); return; \}/, 'if the editor cannot load the plain textarea keeps working');
assert.match(source, /if \(!noteEditorFocused\(editor\)\) \{[\s\S]*editor\.value = fresh\.body;[\s\S]*noteLiveEditorFor\(editor\)\?\.setValue\(fresh\.body\)/, 'a synced change reaches the live editor unless it is being typed in');
assert.match(source, /disposeNoteLiveEditor\(\);\n  layer\.innerHTML = renderNotesPanel\(\);/, 're-rendering the panel releases the previous editor');
assert.match(source, /function detachedNotesGeometry\(\)[\s\S]*getFloatSize\(\)/, 'detached notes must follow the configured hive size');
assert.match(source, /closeNoteTools[\s\S]*sd-notes-stage[\s\S]*addEventListener\('click'/, 'clicking outside the more toggle closes row actions');
assert.match(source, /function openNotesPanel\(\)[\s\S]*notesPanelOpen = true;[\s\S]*renderNotesPanelPortal\(\)/, 'opening notes must mount its own page layer');
const openNotesPanel = source.slice(source.indexOf('function openNotesPanel()'), source.indexOf('function closeNotesPanel()'));
assert.doesNotMatch(openNotesPanel, /openModal|renderModal/, 'opening notes must not open or rebuild the Qianmu main panel');
assert.match(source, /function renderNotesPanel\(\)[\s\S]*aria-modal="false"/, 'the notes workspace must remain non-modal so ST stays usable');
assert.match(source, /function renderNotesPanelPortal\(\)[\s\S]*document\.body\.appendChild\(layer\)/, 'notes must live in an independent body portal');
assert.match(source, /function qianmuDockingSurfaceBusy\(\)[\s\S]*\[role="dialog"\]\[aria-modal="true"\][\s\S]*function detachedNoteCanReturnHome/, 'docking must be disabled while another modal or panel is active');
assert.match(source, /function detachedNoteCanReturnHome[\s\S]*getElementById\(FLOAT_ID\)[\s\S]*noteRect\.left >= logoRect\.left[\s\S]*noteRect\.right <= logoRect\.right/, 'a detached note must be fully placed over the real Qianmu logo before returning home');
assert.match(source, /pinned \? '便笺已设为常驻' : '已取消常驻，内容仍自动保存'/, 'pinning changes prominence, never the durable lifetime of prose');
assert.match(styles, /\.sd-notes-panel[\s\S]*background: var\(--sd-notes-surface\)/, 'the notes page must use an opaque theme surface');
assert.match(styles, /#qianmu-notes-panel-layer \.sd-notes-panel \{[\s\S]*width: min\(60vw,[\s\S]*height: min\(60vh,/, 'desktop notes use the compact sixty-percent workspace');
assert.match(styles, /#qianmu-notes-panel-layer \.sd-notes-panel \{[\s\S]*resize: none/, 'notes use one custom two-axis resize controller instead of competing native geometry');
assert.match(styles, /#qianmu-notes-panel-layer \.sd-note-font-pop \{[^}]*position: absolute;[^}]*top: 46px;/, 'the font slider pops out below the header');
assert.match(styles, /:is\(#story-director-floor-nav, #qianmu-notes-panel-layer, #sd-reader-portal, \[id\^="story-director-"\]\) input\[type="range"\]\.qm-range \{/, 'the notes slider uses the shared Qianmu slider skin');
assert.match(styles, /#qianmu-notes-panel-layer \.sd-note-editor > \.cm-editor \{[^}]*font-size: var\(--sd-note-editor-font-size, 13px\);/, 'the live editor follows the note font size');
assert.match(styles, /#qianmu-notes-panel-layer \.sd-note-body \{[^}]*font-size: var\(--sd-note-editor-font-size, 13px\);/, 'the detached note editor uses the persisted readable type size');
assert.match(source, /panelSize: \{ width: null, height: null \}/, 'desktop note size must have a backward-compatible persisted setting');
assert.match(source, /function bindNotesPanelResize[\s\S]*onPersist: geometry =>[\s\S]*noteSettings\.panelSize = \{ width: Math\.round\(geometry\.width\), height: Math\.round\(geometry\.height\) \}[\s\S]*persistNotesDevice\(\)/, 'one geometry controller persists note size without a second observer rewriting its position');
assert.match(source, /bindProseAssistantWindow[\s\S]*storageKey: 'qianmu\.notes\.window\.v1'[\s\S]*resizeSelector: '\[data-notes-resize\]'/, 'notes reuse the assistant window geometry contract with their own resize handle');
assert.match(source, /if \(header instanceof Element\) \{[\s\S]*notesPanelWindowDispose = bindProseAssistantWindow/, 'notes keep the drag handle active on narrow screens as well as desktop');
assert.match(source, /sd-notes-resize[\s\S]*data-notes-resize/, 'notes render a persistent resize grip in both list and editor views');
assert.match(styles, /#qianmu-notes-panel-layer \.sd-notes-resize \{[\s\S]*cursor: nwse-resize/, 'desktop notes expose a keyboard-addressable resize grip');
assert.match(styles, /#qianmu-notes-panel-layer \.sd-notes-resize \{[\s\S]*pointer-events: auto;[\s\S]*touch-action: none;/, 'the resize grip keeps a full pointer hit area on touch screens');
assert.doesNotMatch(styles, /#qianmu-notes-panel-layer \.sd-notes-resize \{[^}]*clip-path:/, 'the visual resize cue must not clip away its pointer hit area');
assert.match(styles, /\.sd-note-pinned-mark,[\s\S]*\.sd-note-tools-toggle,[\s\S]*width: 28px; height: 28px/, 'pin state and more control must occupy the same visual slot');
assert.match(styles, /\.sd-note-item-tools \{[\s\S]*border: 0;[\s\S]*background: transparent/, 'the expanded more menu remains visually unboxed');
assert.match(source, /layer\.onpointerdown = isolateFromHostMenus;[\s\S]*layer\.onclick = isolateFromHostMenus;/, 'the independent notes page must not bubble clicks into ST menu dismiss handlers');
assert.match(source, /entry\.addEventListener\('pointerdown',[\s\S]*event\.stopPropagation\(\)[\s\S]*entry\.addEventListener\('click',[\s\S]*event\.stopPropagation\(\)/, 'the detached note entry must remain usable above an open ST menu');
assert.match(styles, /#qianmu-notes-panel-layer \{[\s\S]*position: fixed !important;[\s\S]*height: 100dvh !important;[\s\S]*transform: none !important;/, 'the note workspace must anchor to the mobile viewport instead of an ST container');
assert.match(styles, /#qianmu-notes-panel-layer \.sd-notes-panel \{[\s\S]*position: fixed !important;[\s\S]*right: auto !important;[\s\S]*bottom: auto !important;/, 'the note panel must accept the controller\'s absolute drag coordinates');
assert.match(styles, /@media \(max-width: 620px\)[\s\S]*#qianmu-notes-panel-layer \.sd-notes-stage \{[\s\S]*place-items: center !important;/, 'narrow notes remain centered');
assert.match(styles, /@media \(max-width: 620px\)[\s\S]*#qianmu-notes-panel-layer \.sd-notes-panel \{[\s\S]*width: min\(88vw, 360px\);[\s\S]*height: min\(60dvh, 480px\);/, 'mobile notes must keep a bounded default before the shared geometry controller takes over');
assert.match(styles, /#qianmu-notes-float-layer[\s\S]*z-index: 2147483002/, 'the detached hive cell must sit above the Qianmu panel but below critical overlays');
assert.match(styles, /\.sd-detached-notes-entry[\s\S]*clip-path: polygon\(50% 0,[\s\S]*sd-hive-hex-outline/, 'the detached entry must keep the hive hexagon silhouette and edge');
assert.doesNotMatch(styles, /\.sd-floating-note\b/, 'individual notes must never become top-level floating windows');
assert.doesNotMatch(source, /QianmuNote[\s\S]{0,120}applyDirectorInjection/, 'notes must never enter director prompt injection');

console.log('Notes foundation contract OK');
