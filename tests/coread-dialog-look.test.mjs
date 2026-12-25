import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { storyboardFunctionSource as section } from './helpers/storyboard-form-fixture.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
function fixture(tab) {
  const log = [], dlg = { isConnected: true, classList: { add: name => log.push(name) } };
  const Popup = { util: { popups: [] }, show: {
    input: async (...args) => { Popup.util.popups.push({ dlg }); log.push(args); return '新名'; },
    confirm: async () => { Popup.util.popups.push({ dlg }); return 1; } } };
  const c = vm.createContext({ activeTab: tab, ctx: () => ({ Popup }), console, MODULE_NAME: 'test', applyQianmuIcons: () => {},
    appearanceSession: { mountPortal: (root, options) => { assert.equal(root, dlg); assert.equal(options.inheritTheme, true); log.push('mount'); return () => log.push('release'); } } });
  vm.runInContext(['coreadOwnPopup', 'coreadShowPopup', 'promptInput', 'confirmDialog'].map(section).join('\n'), c);
  return { c, log };
}

test('伴读里的输入框与确认框穿伴读那一套，关掉后松开；别处不动', async () => {
  let e = fixture('coread');
  assert.equal(await e.c.promptInput('重命名合集', '', '旧名'), '新名');
  assert.deepEqual(e.log.slice(1), ['sd-coread-dialog', 'mount', 'release']);
  e = fixture('coread'); assert.equal(await e.c.confirmDialog('删', '吗'), true); assert.ok(e.log.includes('mount'));
  e = fixture('dashboard'); assert.equal(await e.c.promptInput('a', 'b', 'c'), '新名'); assert.equal(e.log.length, 1);
});

test('伴读的弹窗都走同一个入口', () => {
  for (const name of ['coreadChooseIdentity', 'coreadPromptText', 'coreadOpenDictEntryDialog', 'coreadOpenMigrateDialog', 'coreadEditBookInfo', 'coreadChooseCollectionForBooks', 'coreadTagDialog', 'coreadConfirmDelete'])
    { assert.match(section(name), /coreadShowPopup\(/, name); assert.doesNotMatch(section(name), /popup\.show\(\)/, name); }
});

test('极简主题的伴读弹窗与浮层是同一个强调色的渐变', () => {
  const skins = read('../features/appearance/qianmu-theme-skins.css');
  assert.match(skins, /--qm-panel-deep: color-mix\([^;]*--qm-accent[^;]*\);\s*--qm-panel-pale: color-mix\([^;]*--qm-accent[^;]*\);\s*--qm-skin-panel: linear-gradient\([^;]*--qm-panel-deep[^;]*--qm-panel-pale[^;]*\);/);
  assert.match(skins, /\.sd-reader-morepage \{ --sd-portal-bg: var\(--qm-panel-deep\); background: linear-gradient/, '页签条与渐变里都要用到这个变量，必须是一个颜色');
  assert.match(read('../style.css'), /dialog\.popup\.sd-coread-dialog \{[^}]*background: var\(--qm-skin-panel,/);
});
