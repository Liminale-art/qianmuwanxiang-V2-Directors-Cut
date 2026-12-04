import {readdirSync,readFileSync} from 'node:fs';
import manifest from '../../manifest.json' with {type: 'json'};

// Match release-qualified production imports so private receipts, frames and
// pending writes are observed through the same ESM instance as their consumers.
// Unchanged modules keep the stamp of the release that last touched them, so the
// address is read from the production importers rather than the manifest version.
// Unversioned and intentionally pinned production imports stay explicit in tests.
// `file` is the module path from the extension root (e.g. features/x/qianmu-x.js).
const root = new URL('../../', import.meta.url);
const featureFiles = dir => readdirSync(new URL(dir, root), {withFileTypes: true}).flatMap(entry =>
    entry.isDirectory() ? featureFiles(`${dir}${entry.name}/`) : /\.js$/.test(entry.name) ? [`${dir}${entry.name}`] : []);
export const productionSourceFiles = () => [
    ...readdirSync(root).filter(file => /^qianmu-.*\.js$/.test(file) || file === 'index.js'),
    ...featureFiles('features/'),
];
export const productionSources = productionSourceFiles().map(file => ({file, source: readFileSync(new URL(file, root), 'utf8')}));
const specifierPattern = /(?:from\s+|import\(\s*)['"]((?:\.\.?\/)+[^'"]+?\.js)(\?[^'"]*)?['"]/g;
// Every relative import in production code, resolved against its importer.
export const productionImports = () => productionSources.flatMap(({file, source}) =>
    [...source.matchAll(specifierPattern)].map(([, path, query = '']) => ({file, specifier: path + query, url: new URL(path + query, new URL(file, root))})));
const stamps = new Map();
const productionStamp = file => {
    if (stamps.has(file)) return stamps.get(file);
    const target = new URL(file, root).href, found = new Set();
    for (const {url} of productionImports()) {
        const stamp = url.searchParams.get('v');
        if (stamp && url.href.split('?')[0] === target) found.add(stamp);
    }
    // A split (more than one stamp) is reported by current-runtime-identity.
    const stamp = found.size === 1 ? [...found][0] : manifest.version;
    stamps.set(file, stamp);
    return stamp;
};
export const currentRuntimeUrl = file => new URL(`../../${file}?v=${productionStamp(file)}`, import.meta.url);
export const importCurrentRuntime = file => import(currentRuntimeUrl(file));
