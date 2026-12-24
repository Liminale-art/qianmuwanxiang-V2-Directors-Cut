// Development-only: use Node's module parser/linker; never execute the application.
// Keep the existing command path; this gate grows with governed UI modules, including reader views.
// Run with: node --experimental-vm-modules scripts/check-focus-boundaries.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { posix } from 'node:path';

const rules = {
  'features/focus/qianmu-focus-time.js': [],
  'features/focus/qianmu-focus-history.js': ['./qianmu-focus-time.js'],
  'features/focus/qianmu-focus-voice.js': [],
  'features/focus/qianmu-focus-lock.js': [],
  'features/focus/qianmu-focus-runtime.js': [],
  'features/focus/qianmu-focus-session.js': [],
  'features/focus/qianmu-focus-sound.js': [],
  'features/focus/qianmu-focus-speech.js': [],
  'features/focus/qianmu-focus-preparation.js': [],
  'features/focus/qianmu-focus-voice-cache.js': [],
  'features/focus/qianmu-focus-view.js': ['./qianmu-focus-time.js'],
  'features/focus/qianmu-focus-events.js': [],
  'features/focus/qianmu-focus-export.js': [],
  'features/focus/qianmu-focus-cue-records.js': [],
  'features/focus/qianmu-focus-drawer.js': [],
  'features/reader/qianmu-reader-identity-view.js': [],
  'features/reader/qianmu-reader-center-view.js': ['./qianmu-reader-link-sync.js', './qianmu-reader-recall-budget.js'],
  'features/reader/qianmu-reader-link-sync.js': [],
  'features/reader/qianmu-reader-recall-budget.js': [],
  'features/reader/qianmu-reader-panel-view.js': [],
  'features/reader/qianmu-reader-library-view.js': [],
};
// Reached only through other reader modules; the entry must not import these directly.
const inner = new Set(['features/reader/qianmu-reader-link-sync.js', 'features/reader/qianmu-reader-recall-budget.js']);
if (!vm.SourceTextModule) throw new Error('Run this development check with --experimental-vm-modules.');
// Intentional cache-busting entry addresses; still exactly one identity per module.
// 71b57128 changed the exported image slogan, so the entry refreshed the export URL.
const entryAddresses = {'features/focus/qianmu-focus-export.js': './features/focus/qianmu-focus-export.js?v=1.59.484-font-slogan-1'};

function inspect(sources, entry) {
  const context = vm.createContext({}), modules = new Map();
  for (const [file, allowed] of Object.entries(rules)) {
    const module = new vm.SourceTextModule(sources[file], {context,identifier:file});
    assert.deepEqual([...module.dependencySpecifiers].sort(), [...allowed].sort(), `${file}: static dependency boundary changed`);
    modules.set(file,module);
  }
  const entryModule = new vm.SourceTextModule(entry,{identifier:'index.js'});
  for (const file of Object.keys(rules)) {
    const paths = entryModule.dependencySpecifiers.filter(ref=>ref.split(/[?#]/)[0] === `./${file}`);
    assert.deepEqual(paths,inner.has(file) ? [] : [entryAddresses[file] || `./${file}`],`${file}: entry must use one canonical module identity`);
  }
  return modules;
}

const entries = await Promise.all(Object.keys(rules).map(async file => [file,await readFile(new URL(`../${file}`,import.meta.url),'utf8')]));
const sources = Object.fromEntries(entries);
const entry = await readFile(new URL('../index.js',import.meta.url),'utf8');
const modules = inspect(sources,entry);
for (const module of modules.values()) {
  if (module.status === 'unlinked') await module.link((ref, from) => modules.get(posix.join(posix.dirname(from.identifier), ref)));
}
// Link export names and imports without evaluating module bodies or starting UI/timers.
assert.ok([...modules.values()].every(module=>module.status === 'linked'));

// Negative fixtures change strings in memory only, never user files or real settings.
const change = (file, text) => ({...sources,[file]:text});
assert.throws(()=>inspect(change('features/focus/qianmu-focus-time.js',"import '../../index.js';"),entry),/boundary changed/);
assert.throws(()=>inspect(change('features/focus/qianmu-focus-time.js',"export * from './qianmu-focus-history.js';"),entry),/boundary changed/);
assert.throws(()=>inspect(change('features/focus/qianmu-focus-history.js',"import './qianmu-focus-time.js?v=other';"),entry),/boundary changed/);
assert.throws(()=>inspect(change('features/focus/qianmu-focus-time.js','export function broken('),entry),{name:'SyntaxError'});
assert.throws(()=>inspect(sources,entry+"\nimport './features/focus/qianmu-focus-time.js?v=other';"),/canonical module identity/);
assert.throws(()=>inspect(change('features/reader/qianmu-reader-identity-view.js',"import './index.js';"),entry),/boundary changed/);
assert.throws(()=>inspect(sources,entry+"\nimport './features/reader/qianmu-reader-identity-view.js?v=other';"),/canonical module identity/);
assert.throws(()=>inspect(change('features/reader/qianmu-reader-center-view.js',"import './index.js';"),entry),/boundary changed/);
assert.throws(()=>inspect(sources,entry+"\nimport './features/reader/qianmu-reader-center-view.js?v=other';"),/canonical module identity/);
assert.throws(()=>inspect(change('features/reader/qianmu-reader-panel-view.js',"import './index.js';"),entry),/boundary changed/);
assert.throws(()=>inspect(sources,entry+"\nimport './features/reader/qianmu-reader-panel-view.js?v=other';"),/canonical module identity/);
assert.throws(()=>inspect(change('features/reader/qianmu-reader-library-view.js',"import './index.js';"),entry),/boundary changed/);
assert.throws(()=>inspect(sources,entry+"\nimport './features/reader/qianmu-reader-library-view.js?v=other';"),/canonical module identity/);
assert.doesNotThrow(()=>inspect(change('features/focus/qianmu-focus-time.js',sources['features/focus/qianmu-focus-time.js']+"\n// import '../../index.js';\nthrow new Error('must not execute');"),entry));
console.log(JSON.stringify({modules:Object.keys(rules).length,linked:true,executed:false,negativeFixtures:13,nonExecutionFixture:true,scope:'static imports/re-exports and canonical entry paths only',dependencies:rules}));
