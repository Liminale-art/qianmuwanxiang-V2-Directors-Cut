import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { FRONTEND_VERSION, SERVICE_VERSION } from '../yimu/contract.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FRONTEND = ['manifest.json', 'loader.mjs', 'index.bundle.mjs', 'index.mjs', 'model-compat.mjs', 'model-response.mjs', 'retrieval-compat.mjs', 'host.mjs', 'own-fetch.mjs', 'budget.mjs', 'client.mjs', 'contract.mjs', 'stage-contract.mjs', 'recall-contract.mjs', 'recall.mjs', 'layers.mjs', 'core.mjs', 'runtime.mjs', 'view.mjs', 'theme.mjs', 'style.css', 'logo.svg', 'LICENSE',
    'source-scope.mjs', 'story-contract.mjs', 'story-runtime.mjs', 'story-view.mjs', 'companion-contract.mjs', 'companion-runtime.mjs', 'companion-view.mjs', 'backup-runtime.mjs', 'backup-view.mjs', 'icons.mjs', 'api-settings.mjs', 'api-view.mjs',
    'timeline.mjs', 'scene-contract.mjs', 'scene-view.mjs', 'prompt-settings.mjs', 'prompt-view.mjs', 'retrieval-view.mjs', 'retrieval-contract.mjs', 'vector-contract.mjs', 'vector-index.mjs', 'external-memory-contract.mjs', 'context-filter.mjs', 'context-view.mjs', 'nav.mjs', 'release-version.mjs', 'decay.mjs', 'journal.mjs', 'stream-slices.mjs', 'manage-view.mjs', 'floor-count.mjs', 'heart-view.mjs', 'heart-film.mjs', 'heart-opening.mjs', 'heart-themes.mjs', 'heart-contract.mjs', 'growth-contract.mjs', 'growth-core.mjs', 'growth-lore.mjs', 'heart-core.mjs', 'variable-contract.mjs', 'variable-core.mjs', 'variable-view.mjs', 'calendar.mjs', 'day-contract.mjs', 'day-view.mjs', 'letter-contract.mjs', 'letter-core.mjs', 'letter-view.mjs', 'letter-scene.mjs', 'recollect-contract.mjs', 'recollect-core.mjs', 'recollect-view.mjs'];
export const BACKEND = ['package.json', 'server-plugin.mjs', 'server-store.mjs', 'contract.mjs', 'context-filter.mjs', 'stage-contract.mjs', 'recall-contract.mjs', 'LICENSE', 'story-contract.mjs', 'story-store.mjs', 'companion-contract.mjs', 'backup-contract.mjs', 'backup-codec.mjs', 'backup-store.mjs', 'backup-merge.mjs', 'vector-store.mjs', 'timeline.mjs', 'scene-contract.mjs', 'prompt-settings.mjs', 'heart-contract.mjs', 'growth-contract.mjs', 'variable-contract.mjs', 'recollect-contract.mjs', 'calendar.mjs', 'day-contract.mjs', 'letter-contract.mjs'];
export async function buildYimu(destination) {
    const output = path.resolve(destination);
    const stamp = { version: FRONTEND_VERSION, frontendVersion: FRONTEND_VERSION, serviceVersion: SERVICE_VERSION, files: {} };
    // Refuse an existing destination: this command never replaces an installation or previous build.
    await fs.mkdir(output, { recursive: false });
    for (const [kind, files] of [['frontend', FRONTEND], ['server', BACKEND]]) {
        const folder = path.join(output, kind, 'yimu');
        await fs.mkdir(folder, { recursive: true });
        for (const name of files) {
            const bytes = await fs.readFile(name === 'LICENSE' ? path.join(root, name) : path.join(root, 'yimu', name));
            await fs.writeFile(path.join(folder, name), bytes, { flag: 'wx' });
            stamp.files[`${kind}/yimu/${name}`] = createHash('sha256').update(bytes).digest('hex');
        }
    }
    await fs.copyFile(path.join(root, 'yimu', 'README.md'), path.join(output, 'README.md'));
    await fs.copyFile(path.join(root, 'LICENSE'), path.join(output, 'LICENSE'));
    await fs.writeFile(path.join(output, 'build.json'), JSON.stringify(stamp, null, 2) + '\n', { flag: 'wx' });
    return stamp;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    if (!process.argv[2]) throw new Error('请指定一个不存在的候选包输出目录；此命令不安装到 ST');
    const result = await buildYimu(process.argv[2]);
    console.log(`忆幕前端 ${result.frontendVersion} · 服务端 ${result.serviceVersion} 候选包已生成，共 ${Object.keys(result.files).length} 个包内文件；未安装或部署。`);
}
