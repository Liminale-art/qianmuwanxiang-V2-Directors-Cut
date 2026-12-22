import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// 正文内联耳机在 features/tts/qianmu-tts-inline-icons.js，接在 index.js 后面一起看
const source = await readFile(new URL('../index.js', import.meta.url), 'utf8') + await readFile(new URL('../features/tts/qianmu-tts-inline-icons.js', import.meta.url), 'utf8');
const doubaoSource = await readFile(new URL('../features/tts/qianmu-tts-doubao.js', import.meta.url), 'utf8');
const floorSource = await readFile(new URL('../features/tts/qianmu-tts-floor-ui.js', import.meta.url), 'utf8');
const inlineSource = await readFile(new URL('../features/tts/qianmu-tts-inline-icons.js', import.meta.url), 'utf8');

const requiredInteractions = [
  'function ttsHandleLinePlayClick',
  'ttsOpenQuickPopup(btn)',
  'sd-tts-pop-regen',
  'sd-tts-pop-download',
  'sd-tts-pop-fav',
  'async function ttsDownloadLine',
  'async function ttsFavoriteLine',
  'blobStore.hasFavorite',
  'sd-tts-fav-download',
  'sd-tts-fav-edit',
  'cacheKeyForTts(params.providerId, params)',
  'synthesizeTts(params.providerId, params)',
  "providerId === 'doubao'",
  "providerId === 'elevenlabs'",
  'ttsResolvedExtractPrompt()',
  'outputExtensionForTts(providerId, p)',
  'ttsProviderHasCredentials(params.providerId, params)',
  'delivery: String(l?.delivery ||',
];

for (const marker of requiredInteractions) {
  assert.ok(source.includes(marker), `正文配音兼容契约缺失：${marker}`);
}

assert.match(source, /if \(ttsClickTimer\).*ttsOpenQuickPopup\(btn\)/s, '双击小耳机必须继续打开单句面板');
assert.match(source, /TTS_CHAT_GESTURE_EVENTS[\s\S]*touchstart[\s\S]*touchend[\s\S]*dblclick/, '配音事件岛必须隔离桌面与触屏手势');
assert.match(source, /function ttsBindControlBoundary[\s\S]*event\.stopPropagation\(\)[\s\S]*ttsOnChatClick\(event\)/, '配音动作必须在局部边界内完成后停止向正文消息冒泡');
assert.match(source, /scanTtsFloor\(mesEl,\s*\{[^}]*bindBoundary:ttsBindControlBoundary/);
assert.match(floorSource, /bindBoundary\(mesEl\.querySelector\('\.sd-tts-toolbar'\)\)/, '正文配音工具栏必须建立事件边界');
assert.match(inlineSource, /ttsBindControlBoundary\(icon\)[\s\S]*ttsBindControlBoundary\(playAll\)/, '正文内联单句与连播按钮必须建立事件边界');
assert.match(source, /dataset\.sdInteractive = 'tts'/, '配音控件必须提供通用的正文交互标记');
assert.match(source, /ttsPlayResolvedLine\(line, mesEl, idx, btn, true\)/, '重新生成必须强制绕过缓存并播放');
assert.match(source, /sd-tts-provider[\s\S]*MiniMax|listTtsProviders\(\)/, '配音设置必须从 Provider 注册表渲染');
assert.match(source, /value="provider"[\s\S]*value="custom"/, '提取提示词必须提供模型默认与自定义方案');
assert.doesNotMatch(source, /<option value="generic"/, '界面不应继续暴露通用智能模板');
assert.ok(source.includes('function ttsRefreshProviderChat('), 'Provider 切换必须原地刷新已提取台词');
assert.match(source, /icon\.disabled = !voiced/, '未匹配新 Provider 音色时应保留禁用态正文耳机');
assert.match(source, /sd-tts-auth-mode[\s\S]*>API Key<\/option>[\s\S]*App ID \+ Access Key/, '豆包必须提供明确的两种接入方式且移除“新版”字样');
assert.match(source, /sd-tts-doubao-guide[\s\S]*DOUBAO_APIKEY_GUIDE_URL[\s\S]*fa-circle-info/, '选择 API Key 时必须提供后端安装指引入口');
assert.match(source, /INSTALL-SERVER-PLUGIN\.md/, '豆包提示入口必须指向随仓库维护的安装说明');
assert.match(source, /<label>App ID<\/label>[\s\S]*<label>Access Key<\/label>/, '豆包旧版凭证标题必须保持精简');
assert.doesNotMatch(source, /切换模型只替换连接/, '配音模型下方不应保留切换说明');
assert.doesNotMatch(source, /App ID（浏览器直连）|Access Key（浏览器直连）|新版 API Key \/ 高级连接/, '豆包面板不应保留重复标注');
assert.doesNotMatch(source, /TTS 反代地址|仅反代/, '内置中转启用后不应再要求用户配置反代');
assert.match(doubaoSource, /新版 API Key 不能从浏览器直接发出[^']*千幕后端服务[^']*App ID \+ Access Key/, '直连与后端服务都不可用时必须给出可行动提示');
assert.match(source, /音色类型[\s\S]*自动识别/, '豆包音色条目必须提供资源类型与自动识别');
assert.match(source, /ttsPersistResolvedDoubaoModel/, '正文首次识别成功后必须记住音色资源');
assert.match(source, /voiceSourceType:[\s\S]*voiceSourceId:/, '正文音色解析必须携带可持久化的来源身份');
assert.match(source, /sd-tts-resource-badge/, '豆包音色库必须显示资源标签');
assert.match(source, /<label>模型<\/label><select class="text_pole sd-tts-model">/, '模型字段标题必须精简');
assert.match(source, /跟随当前模型（\$\{htmlEscape\(provider\.label\)\}）/, '跟随模型方案不应附加“推荐”');
assert.match(source, /t\.extractSchemes\[providerId\] = `library:\$\{sch\.id\}`/, '载入方案库后必须记录方案身份');
assert.match(source, /activeGuidanceScheme\.name/, '载入方案后下拉框必须显示方案标题');
assert.match(source, /ttsDownloadBlob\(blob, `\$\{ttsLineFilenameBase\(line, source\)\}\.\$\{params\.fileExtension/, '下载名必须使用角色、来源时间与句序号并保留 Provider 扩展名');
assert.match(source, /if \(await blobStore\.hasFavorite\(identity\.id\)\)[\s\S]*removeFavorite/, '快捷面板再次点击收藏必须取消收藏');
assert.match(source, /groupByFolder\(favs,[\s\S]*meta\?\.folder/, '收藏夹必须按自定义文件夹分组');
assert.match(source, /title\.scrollWidth - viewport\.clientWidth/, '收藏播放前必须按真实溢出距离计算滚动');
assert.match(source, /classList\.toggle\('is-overflowing', distance > 4\)/, '只有长标题才应启用滚动');

console.log('TTS inline UI contract OK');
