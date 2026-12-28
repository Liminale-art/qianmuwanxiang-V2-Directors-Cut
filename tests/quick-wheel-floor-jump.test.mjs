import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import {
  QUICK_HEX_WIDTH_RATIO,
  quickHiveAxialRing,
  quickHiveCells,
  quickHiveCellRing,
  quickHivePixelOffset,
  quickHiveCellFits,
} from '../qianmu-storyboard-utils.js';

// 设置默认值在 qianmu-default-settings.js，放在前面一起看（原本就在 index.js 前部）
const source = await readFile(new URL('../qianmu-default-settings.js', import.meta.url), 'utf8') + await readFile(new URL('../index.js', import.meta.url), 'utf8');
const utilsSource = await readFile(new URL('../qianmu-storyboard-utils.js', import.meta.url), 'utf8');
const css = await readFile(new URL('../style.css', import.meta.url), 'utf8');
const classic = await readFile(new URL('../features/appearance/qianmu-classic-palettes.js', import.meta.url), 'utf8');
const quickCommands = await readFile(new URL('../features/quick-wheel/qianmu-hive-commands.js', import.meta.url), 'utf8');

// 更新后只沿用用户自定义入口，全部千幕 tab 均可自由选择，不设置可见的产品上限。
assert.match(source, /quickWheelCustomOrder/);
assert.match(source, /quickWheelCustomEnabled/);
assert.match(source, /quickWheelScheme: 'custom'/);
assert.match(source, /<h3>快捷盘<\/h3>[\s\S]*>轮盘<\/span>[\s\S]*>蜂巢格<\/span>/, '快捷盘只保留轮盘与蜂巢格两种形态');
assert.doesNotMatch(source, /data-widget-toggle="(?:notes|dock)"/);
for (const id of ['dashboard', 'focus', 'tasksnodes', 'castworld', 'context', 'settings', 'theater', 'tts', 'coread', 'geopolitics', 'plug', 'imagegen', 'floor']) {
  assert.match(quickCommands, new RegExp(`id: '${id}'`));
}
assert.doesNotMatch(quickCommands, /id: 'blueprint'/, '编剧已并入幕后，不得继续占用蜂巢入口');
assert.match(quickCommands, /id: 'settings', label: '幕后', icon: 'fa-feather-pointed'/, '幕后蜂巢入口必须改用羽毛笔');
assert.match(source, /QUICK_HIVE_SAFETY_LIMIT = 24/, '仅保留异常配置安全阀，不得再把八格当作产品限制');
assert.doesNotMatch(source, /QUICK_HIVE_MAX_ITEMS|最多显示 \$\{QUICK_HIVE/, '设置页不得再显示蜂巢入口上限');
assert.match(utilsSource, /export function quickHiveAxialRing[\s\S]*export function quickHiveCellFits/, '蜂巢必须使用通用轴向六角坐标生成器');
assert.doesNotMatch(source, /<option value="default"[^>]*>默认方案<\/option>/, '不得再显示固定默认方案');
assert.match(source, /const iconMarkup = item\.external \? quickDockIconMarkup\(item\)/, '第三方 Logo 必须经过安全视觉描述渲染');
assert.match(source, /button\.innerHTML = `\$\{iconMarkup\}\$\{QUICK_HEX_BORDER_SVG\}`/, '每个蜂巢片必须挂载独立六边形描边');
assert.match(source, /const FLOAT_LOGO_URLS = Object\.freeze\([\s\S]*qianmulogo-dark\.png[\s\S]*qianmulogo-summer\.png[\s\S]*qianmulogo-candy\.png[\s\S]*qianmulogo-dream\.png/, '四套新增外观必须使用各自正式 Logo');
assert.match(source, /btn\.innerHTML = `<img src="\$\{logoUrl\}"/, '正式 Logo 必须按当前外观挂载到真实悬浮窗');
assert.doesNotMatch(source, /sd-wheel-core/, '展开时不得再创建会使锚点跳位的替代中心按钮');
assert.match(classic, /const QUICK_HIVE_THEME_PALETTES = Object\.freeze\([\s\S]*dark:[\s\S]*summer:[\s\S]*candy:[\s\S]*kraft:[\s\S]*dream:/, '蜂巢边线与主 Logo 必须按六套面板外观建立视觉方案');
assert.match(classic, /lightFill:[^\n]*darkFill:[\s\S]*edges:/, '主题只改变灰白玻璃的明暗与边线，不得把玻璃底染成强调色');
assert.match(source, /root\.className = `sd-wheel-hive sd-hive-theme-\$\{themeKey\}/, '展开蜂巢必须标记当前面板外观');
const renderFloat = source.slice(source.indexOf('function renderFloatButton'), source.indexOf('function renderBusyState'));
assert.match(renderFloat, /FLOAT_LOGO_URLS\[themeKey\][\s\S]*sd-hive-theme-\$\{themeKey\}[\s\S]*palette\.mainEdge/, '主悬浮窗必须同步 Logo、边线与灰白玻璃明暗');
assert.match(source, /quickHiveDirectionalCells[\s\S]*edgeDirected/, '贴边展开必须从页面可用空间选择蜂巢格，不能移动主锚点');
assert.match(source, /originCenterX[\s\S]*quickHiveLayout[\s\S]*originCenterX \+ slot\.x/, '所有入口必须以真实悬浮窗中心定位');
assert.match(source, /classList\.add\('sd-wheel-active'\)/);
assert.doesNotMatch(source, /sd-wheel-custom-details|编辑蜂巢入口/, '入口列表不再折叠，也没有标题与计数（C-13③）');
assert.match(source, /document\.addEventListener\('pointerdown', dismiss, true\)/, '轮盘必须在文档捕获阶段监听外部点击');
assert.match(source, /document\.removeEventListener\('pointerdown', dismiss, true\)/, '轮盘关闭时必须解除外部点击监听');
assert.match(source, /bindQuickWheelOutsideDismiss\(root\)/);
assert.match(source, /function bindQuickWheelUndockDrag[\s\S]*releaseDistance[\s\S]*quickDockRemove\(key, false\)/, '第三方蜂巢片必须支持向外拖出解除收纳');
assert.match(source, /bindQuickWheelUndockDrag\(button, item, layout\)/);

// 第三方悬浮窗使用非侵入式代理收纳：拖近捕获、隐藏原入口、代理点击、可解除且不搬动对方 DOM。
assert.match(source, /quickWheelDockedPlugins:\s*\[\]/);
assert.match(source, /function quickDockOnPointerMove[\s\S]*sd-dock-ready/);
assert.match(source, /function quickDockSanitizeSvg[\s\S]*foreignObject[\s\S]*javascript:/, '内联 SVG 必须清理脚本、外部对象和危险属性');
assert.match(source, /maskImage[\s\S]*webkitMaskImage/, '第三方图标识别必须覆盖 CSS mask');
assert.match(source, /quickDockBindIconFallback[\s\S]*addEventListener\('error'/, '第三方图片失败时必须显示占位图标而非破图');
// quickDockCleanLabel 已迁到 qianmu-storyboard-utils.js，编号占位仍在入口；旧断言匹配的是入口里被注释掉的旧实现。
assert.match(utilsSource, /export function quickDockCleanLabel[\s\S]*第三方/, '第三方通用名称由工具模块清洗');
assert.match(source, /function quickDockNextFallbackLabel[\s\S]*quickDockCleanLabel\([\s\S]*插件收纳\$\{index\}/, '第三方通用名称必须替换为稳定编号占位');
assert.match(source, /function quickDockExtensionApi[\s\S]*import\('\.\.\/\.\.\/\.\.\/extensions\.js'\)[\s\S]*getExtensionManifest/, '蜂巢应优先从 ST 扩展清单读取真实插件名称');
assert.match(source, /function quickDockResolvePluginLabel[\s\S]*manifest\?\.display_name[\s\S]*function quickDockApplyResolvedLabel/, '识别到扩展归属后必须用 manifest 名称替换编号占位');
assert.match(source, /document\.addEventListener\('pointerdown', quickDockOnPointerDown, true\)/);
assert.match(source, /quickWheelEnabled:\s*true/, '蜂巢格默认开启并统一控制快捷入口与收纳');
assert.doesNotMatch(source, /settings\.quickDockEnabled/, '运行路径不能继续读取退役的收纳开关');
assert.match(source, /function quickDockOnPointerDown[\s\S]*settings\.quickWheelEnabled === false[\s\S]*qianmuDockingSurfaceBusy\(\)/, '蜂巢格关闭或页面面板打开时不得误触发蜂巢收纳');
assert.match(source, /function quickDockOnPointerMove[\s\S]*const insetX = rect\.width \* \.18[\s\S]*rect\.left \+ insetX[\s\S]*rect\.right - insetX/, '第三方入口必须完全移入 Logo 中央收纳区才显示就绪');
assert.match(source, /drag\.moved && drag\.ready[\s\S]*quickDockAttach\(drag\.host, drag\.activator\)/);
assert.match(source, /host\.classList\.add\('sd-quick-docked-origin'\)|classList\.toggle\('sd-quick-docked-origin'/);
assert.match(source, /function quickDockDispatchActivation[\s\S]*requestAnimationFrame[\s\S]*KeyboardEvent\('keydown'[\s\S]*KeyboardEvent\('keyup'[\s\S]*pointerdown[\s\S]*mousedown[\s\S]*pointerup[\s\S]*mouseup/, '代理蜂巢片须按 role=button 键盘语义或自定义指针序列唤起');
assert.match(source, /function quickDockRun[\s\S]*quickDockDispatchActivation\(record\)/, '第三方代理入口必须统一走兼容唤起通道');
const dockAttach = source.slice(source.indexOf('function quickDockAttach'), source.indexOf('function quickDockRemove'));
assert.doesNotMatch(dockAttach, /appendChild|replaceChild|insertBefore/, '收纳不得移动或重挂第三方插件 DOM');
const wheelSettings = source.slice(source.indexOf('function renderQuickWheelSettings'), source.indexOf('function renderPlugTab'));
assert.doesNotMatch(wheelSettings, /sd-wheel-docked-list|已收纳悬浮窗|sd-wheel-dock-remove/, '编辑蜂巢入口只管理千幕入口，第三方悬浮窗仅通过拖入拖出管理');
assert.doesNotMatch(wheelSettings, /可自由组合千幕全部入口|拖动其他插件的悬浮窗靠近千幕/, '蜂巢入口编辑区不得保留上下两段说明小字');

// 短按仍开主面板，长按才开轮盘；半隐藏触屏长按必须先冻结滑出动画再读取最终锚点。
assert.match(source, /function openQuickWheelFromLongPress[\s\S]*sd-float-wheel-opening[\s\S]*revealFloatButton[\s\S]*getBoundingClientRect[\s\S]*openQuickWheel\(btn\)/);
assert.match(source, /setTimeout\(\(\) =>[\s\S]*?openQuickWheelFromLongPress\(btn\)[\s\S]*?300\)/);
assert.match(source, /event\.pointerType === 'touch' \? 7 : 4[\s\S]*if \(!moved && Math\.hypot\(dx, dy\) > dragSlop\)[\s\S]*if \(wheelOpened\)[\s\S]*closeQuickWheel\(\)/, '明确位移须优先拖动，即使同次长按已展开也能接续；阈值内微颤不得关闭蜂巢');
assert.doesNotMatch(source, /if \(wheelOpened\) return;/, '长按后不得把本次拖动锁死到抬手');
assert.match(source, /openModal\(\);\s*\/\/ 无参=恢复上次停留的 tab/);

// 楼层窗保持纯数字导航，不创建正文预览列表。
assert.match(source, /sd-floor-top[\s\S]*sd-floor-bottom/);
assert.doesNotMatch(source, /sd-floor-nearby|sd-floor-row|floorMessagePreview/);
assert.match(source, /type="number" min="0"[\s\S]*jumpToChatFloor\(0\)/, '楼层编号必须与 ST mesid 一致，从0开始');

// 未加载楼层必须调用 ST 官方分页 API；AI 隐藏楼层保留并显式标记。
assert.match(source, /script\[src\$="\/script\.js"\]/);
assert.match(source, /await import\(stMainScriptUrl\(\)\)/);
assert.match(source, /st\.showMoreMessages\(messagesToLoad\)/);
assert.match(source, /function alignChatFloor[\s\S]*chatElement\.scrollTo/);
assert.match(source, /setTimeout\(\(\) => alignChatFloor\(target\), 420\)/);
assert.doesNotMatch(source, /AI 隐藏楼层保留原编号并可正常定位/);
assert.match(source, /window\.visualViewport/);
assert.match(source, /bindFloorNavigatorViewport\(root\)/);
assert.match(source, /viewport\?\.addEventListener\('resize', sync\)/);

assert.match(css, /#story-director-quick-wheel/);
assert.match(css, /#story-director-float\.sd-float-wheel-opening\s*\{[^}]*transition:\s*none !important/, '读取触屏长按锚点前必须冻结主格位移动画');
assert.match(css, /--sd-wheel-item-height/);
assert.match(css, /clip-path:\s*polygon\(50% 0, 100% 25%, 100% 75%/, '蜂巢入口必须是左右直边的竖向正六边形');
assert.match(classic, /mainEdge: '#c99b51'[\s\S]*mainEdge: '#8faf9b'[\s\S]*mainEdge: '#9fca62'[\s\S]*mainEdge: '#e3a0b8'/, '主 Logo 边线必须覆盖日间、夜间、柠夏与粉糯的指定强调色');
assert.match(classic, /kraft:[\s\S]*mainEdge: '#c99b51'/, '旧笺主 Logo 必须沿用金色边线');
assert.match(css, /#story-director-float\.sd-hive-theme-dream[^}]*animation:\s*sd-hive-dream-edge 12s/, '幻梦主 Logo 边线必须缓慢虹彩变化');
assert.match(css, /#story-director-float > \.sd-hive-hex-outline polygon,\s*#qianmu-notes-float-layer \.sd-detached-notes-entry > \.sd-hive-hex-outline polygon,\s*\.qm-prose-hive-layer \.sd-hive-hex-outline polygon \{[^}]*var\(--sd-hive-rainbow[^}]*animation:\s*sd-hive-dream-edge 12s/, 'C-14: 主 Logo、便笺与拖出蜂巢格必须全主题统一虹彩边线');
assert.match(css, /@property --sd-hive-rainbow \{[^}]*syntax: '<color>'/, '虹彩只插值注册颜色变量，绕开主格 important 描边');
assert.match(css, /prefers-reduced-motion: reduce\)\s*\{\s*#story-director-float > \.sd-hive-hex-outline polygon \{[^}]*animation: none/, '减少动态效果时虹彩边线必须静止');
assert.doesNotMatch(source, /便笺入口已浮贴|便笺入口已回到千幕蜂巢/, 'C-14: 便笺拖出/归巢不再弹提示');
assert.match(source, /QUICK_HEX_BORDER_SVG[\s\S]*<polygon points="43\.301,0 86\.602,25 86\.602,75 43\.301,100 0,75 0,25"/, '主悬浮窗与蜂巢片必须使用左右直边的真实六边形矢量描边');
assert.match(css, /#story-director-float\s*\{[^}]*backdrop-filter:\s*blur\(22px\) saturate\(1\.12\)/, '主悬浮窗必须直接采样页面背景形成毛玻璃');
const floatGlass = css.slice(css.indexOf('#story-director-float::before'), css.indexOf('#story-director-float:hover'));
assert.match(floatGlass, /sd-float-glass-breathe/, '主 Logo 透白底必须保留缓慢呼吸');
assert.match(css, /@keyframes sd-float-glass-breathe\s*\{[^}]*opacity:\s*\.34[\s\S]*opacity:\s*\.88/, '呼吸只改变玻璃辉光透明度，不能把底色遮成实色');
assert.match(source, /const darkGlass = Math\.random\(\) >= \.5[\s\S]*palette\.darkFill : palette\.lightFill[\s\S]*palette\.edges/, '蜂巢片必须从主题的灰白玻璃与边线组合中随机取样');
assert.match(css, /\.sd-wheel-command\s*\{[^}]*padding:\s*1\.2px !important/, '蜂巢边线必须恢复原细线规格');
assert.match(css, /backdrop-filter:\s*blur\(20px\) saturate\(1\.12\) brightness\(1\.04\) !important/, '蜂巢需保留背景可见的高模糊毛玻璃');
assert.match(source, /setProperty\('backdrop-filter', 'blur\(20px\)[^\n]*'important'\)/, '蜂巢关键视觉属性必须以内联 important 隔离 ST 美化覆盖');
assert.match(css, /\.sd-hive-hex-outline polygon\s*\{[^}]*stroke:\s*var\(--sd-wheel-edge[^}]*stroke-width:\s*1\.2px/, '蜂巢边线必须沿六边形路径使用原细线宽度描绘');
assert.doesNotMatch(css, /mask-composite:\s*exclude/, '不得再使用会把六边形描成横向残线的矩形遮罩');
assert.match(css, /sd-wheel-hive-in[\s\S]*rotateY\(82deg\)/, '蜂巢片应有翻转入场效果');
assert.match(css, /\.sd-wheel-command\.is-external\s*\{[^}]*animation:\s*none[^}]*opacity:\s*1/, '第三方收纳片必须保持静态，边线仍沿用随机 Logo 色系');
assert.match(css, /\.sd-wheel-command\.is-undock-ready/, '拖出解除收纳必须提供清晰的就绪反馈');
assert.match(css, /\.sd-quick-docked-origin\s*\{[^}]*visibility:\s*hidden[^}]*pointer-events:\s*none/, '原插件入口只能视觉隐藏，不能从 DOM 删除');
assert.match(css, /\.sd-quick-docked-activating\s*\{[^}]*visibility:\s*visible/, '代理点击期间必须短暂恢复第三方入口的可交互布局状态');
assert.match(source, /function quickDockCandidate\(event\)[\s\S]*event\?\.composedPath/, '第三方拖入必须从 composedPath 识别 Shadow DOM 内真实入口');
assert.match(source, /function quickDockStablePath[\s\S]*getRootNode[\s\S]*ShadowRoot[\s\S]*function quickDockResolvePath[\s\S]*shadowRoot/, 'open Shadow DOM 入口必须保存并恢复逐层路径');
assert.match(source, /function quickDockSetOriginState[\s\S]*setProperty\('visibility', 'hidden', 'important'\)/, 'Shadow DOM 内原入口须以内联 important 可逆隐藏');
assert.match(source, /function quickDockObserveShadowRoots[\s\S]*observer\.observe\(root/, '恢复监听必须覆盖已存在的 open Shadow Root');
assert.match(source, /setInterval\(\(\) =>[\s\S]*quickDockScanStored\(\)/, 'Shadow Root 延迟建立必须有有限时长的低频恢复重试');
assert.match(source, /const gap = Math\.max\(1, Math\.min\(3, Math\.round\(itemHeight \* \.045\)\)\)/, '蜂巢间距必须缩至紧凑的一至三像素');
assert.match(source, /QUICK_ICON_OPTICAL_SCALE[\s\S]*tts:\s*1\.16/, '话筒等视觉偏小图标必须进行光学校正');
assert.match(css, /font-size:\s*clamp\(15px,[^;]*\.44[^;]*22px\)/, '千幕内置入口图标必须维持既有视觉比例');
assert.match(css, /prefers-reduced-motion:\s*reduce/, '蜂巢动态必须尊重系统减少动态设置');

// 直接执行纯几何函数：居中先满六格内圈，贴边不移动锚点且所有蜂巢片留在可视区。
const geometryStart = source.indexOf('function quickHiveDirectionalCells');
const geometryEnd = source.indexOf('const quickDockRuntime');
assert.ok(geometryStart > 0 && geometryEnd > geometryStart, '未找到蜂巢纯几何实现');
const sandbox = {
  QUICK_HEX_WIDTH_RATIO,
  quickHiveAxialRing,
  quickHiveCells,
  quickHiveCellRing,
  quickHivePixelOffset,
  quickHiveCellFits,
};
vm.runInNewContext(`${source.slice(geometryStart, geometryEnd)}\nglobalThis.hive = { QUICK_HEX_WIDTH_RATIO, quickHiveAxialRing, quickHiveCellRing, quickHiveCellFits, quickHiveLayout };`, sandbox);
const { hive } = sandbox;
assert.equal(hive.QUICK_HEX_WIDTH_RATIO, Math.sqrt(3) / 2);
const firstRing = hive.quickHiveAxialRing(1);
assert.equal(firstRing.length, 6);
assert.equal(new Set(firstRing.map(({ q, r }) => `${q},${r}`)).size, 6);
assert.ok(firstRing.every((cell) => hive.quickHiveCellRing(cell) === 1));
assert.equal(hive.quickHiveAxialRing(2).length, 12);
const centered = hive.quickHiveLayout(8, 50, { centerX: 200, centerY: 200, viewportWidth: 400, viewportHeight: 400, margin: 8 });
assert.equal(centered.edgeDirected, false);
assert.ok(centered.cells.slice(0, 6).every((cell) => hive.quickHiveCellRing(cell) === 1));
assert.ok(centered.cells.slice(6).every((cell) => hive.quickHiveCellRing(cell) === 2));
const expanded = hive.quickHiveLayout(24, 50, { centerX: 35, centerY: 40, viewportWidth: 390, viewportHeight: 800, margin: 8 });
assert.equal(expanded.cells.length, 24, '移动端角落必须容纳内部安全容量的完整蜂巢');
assert.ok(expanded.cells.every((cell) => hive.quickHiveCellFits(cell, expanded)));
const edgeCenter = { centerX: 35, centerY: 400, viewportWidth: 390, viewportHeight: 800, margin: 8 };
const atLeftEdge = hive.quickHiveLayout(8, 50, edgeCenter);
assert.equal(atLeftEdge.centerX, edgeCenter.centerX, '贴边布局不得移动主悬浮窗中心');
assert.equal(atLeftEdge.edgeDirected, true);
assert.equal(atLeftEdge.cells.length, 8);
assert.ok(atLeftEdge.cells.every((cell) => hive.quickHiveCellFits(cell, atLeftEdge)), '贴边蜂巢不得越出可视区');
const halfHiddenLeft = hive.quickHiveLayout(8, 48, { centerX: 0, centerY: 400, viewportWidth: 390, viewportHeight: 800, margin: 4 });
assert.equal(halfHiddenLeft.cells.length, 8, '主 Logo 隐藏一半时仍须容纳完整快捷蜂巢');
assert.ok(halfHiddenLeft.cells.every((cell) => hive.quickHiveCellFits(cell, halfHiddenLeft)), '主 Logo 隐藏一半时蜂巢入口不得越出视口');
for (const size of [32, 40, 50]) {
  const width = 390;
  const height = 800;
  const halfW = size * hive.QUICK_HEX_WIDTH_RATIO / 2;
  const halfH = size / 2;
  const anchors = [
    [10 + halfW, height / 2], [width - 10 - halfW, height / 2],
    [width / 2, 10 + halfH], [width / 2, height - 10 - halfH],
    [10 + halfW, 10 + halfH], [width - 10 - halfW, 10 + halfH],
    [10 + halfW, height - 10 - halfH], [width - 10 - halfW, height - 10 - halfH],
  ];
  for (const [centerX, centerY] of anchors) {
    const layout = hive.quickHiveLayout(8, size, { centerX, centerY, viewportWidth: width, viewportHeight: height, margin: 8 });
    assert.equal(layout.centerX, centerX);
    assert.equal(layout.centerY, centerY);
    assert.equal(layout.cells.length, 8);
    assert.ok(layout.cells.every((cell) => hive.quickHiveCellFits(cell, layout)), `${size}px 贴边/角落蜂巢不得越界`);
  }
}

assert.match(css, /#story-director-floor-nav/);
assert.match(css, /#story-director-floor-nav\s*\{[^}]*overflow-y:\s*auto/);
assert.match(css, /\.sd-floor-shell\s*\{[^}]*min-height:\s*100%[^}]*display:\s*flex/);
assert.doesNotMatch(css, /#story-director-floor-nav \.sd-floor-panel\s*\{[^}]*max-height:\s*100%[^}]*overflow:\s*hidden/);
assert.match(css, /#story-director-floor-nav\.sd-theme-dark/);
assert.match(css, /\.mes\.sd-floor-jump-hit/);

// 楼层工具新增独立正文排版页：默认零介入，三项开关置于滑动条组上方。
assert.match(source, /const PROSE_LAYOUT_DEFAULTS[\s\S]*active:\s*false/);
for (const label of ['开启排版', '正文字号', '引用字号', '字距', '行高', '段距', '缩进', '宽度', '横移', '换行为段落', '两端对齐', '首字下沉', '极简阅读', '正文修订']) {
  assert.match(source, new RegExp(label));
}
assert.match(source.slice(source.indexOf('const PROSE_LAYOUT_CONTROLS'), source.indexOf('const PROSE_LAYOUT_STORAGE_KEY =')), /key: 'letterSpacing', label: '字距', min: -2, max: 2, step: 0\.01, unit: 'em'/, '字距必须紧跟字号并允许在 ±2em 内细调');
assert.match(source.slice(source.indexOf('const PROSE_LAYOUT_CONTROLS'), source.indexOf('const PROSE_LAYOUT_STORAGE_KEY')), /key: 'horizontalOffset', label: '横移', min: -20, max: 20, step: 0\.1, unit: 'px'/, '正文必须允许用户以小数精度校正主题造成的水平偏心');
assert.match(source, /data-floor-tab="jump"[\s\S]*data-floor-tab="layout"/);
assert.match(source, /check\('active', '开启排版'\)/);
assert.match(source, /const PROSE_LAYOUT_DEFAULTS[\s\S]*minimal:\s*false/, '极简阅读默认关，未开启时不介入聊天页');
assert.match(source, /const PROSE_LAYOUT_DEFAULTS[\s\S]*selectionRevision:\s*false/, '正文修订默认关：工具包开关初装一律不开');
// 打码在常用一排，极简阅读收进「更多」。
assert.ok(source.indexOf('${chatRedact.toggleMarkup()}') < source.indexOf("check('minimal', '极简阅读')"));
assert.ok(source.indexOf('class="sd-prose-more-list"') < source.indexOf("check('minimal', '极简阅读')"));
assert.match(source, /layout\.minimal = Boolean\(layout\.minimal\)/, '极简阅读必须归一为布尔值');
assert.match(source, /document\.body\?\.classList\.toggle\('sd-minimal-reading', layout\.minimal\)/, '极简阅读必须通过可撤销的根类生效');
assert.match(source, /document\.body\?\.classList\.remove\('sd-minimal-reading'\)/, '关闭极简阅读或停用排版时必须整体撤销');
const jumpBody = source.slice(source.indexOf('async function jumpToChatFloor'), source.indexOf('function floorProseLayoutMarkup'));
assert.doesNotMatch(jumpBody, /closeFloorNavigator\(\)|closeModal\(\)/, '跳层完成后工具包必须保持打开，由用户点空白处或 ❌ 关闭');
assert.doesNotMatch(source, /已应用正文排版|跟随 SillyTavern 默认|恢复正文默认/);
assert.ok(source.indexOf('data-prose-toggle="active"') < source.indexOf('<div class="sd-prose-controls">'), '排版开关组必须位于滑动条组上方');
assert.match(source, /PROSE_LAYOUT_STORAGE_KEY[\s\S]*readCachedProseLayout[\s\S]*cacheProseLayout/, '正文排版必须具有刷新防丢的本地持久化镜像');
assert.match(source, /function persistProseLayout[\s\S]*extensionSettings\[MODULE_NAME\]\.proseLayout = clone\(layout\)[\s\S]*saveSettingsDebounced/, '保存必须同时写回 ST 设置对象');
const proseNumberBinding = source.slice(source.indexOf('function bindFloorProseNumberControls'), source.indexOf('function openFloorNavigator'));
assert.match(proseNumberBinding, /root\.querySelectorAll\('input\[data-prose-key\]'\)/, '滑块与数值输入必须共用绑定入口');
assert.match(proseNumberBinding, /addEventListener\('input', \(event\)[^\n]*update\(control\)/, '数值输入仍须即时预览，但不得打断组合输入');
assert.match(proseNumberBinding, /other === control\)\) continue/, '实时同步不能回写正在编辑的数值输入框');
assert.match(source, /querySelectorAll\('#chat \.mes_text'\)/, '排版功能必须严格限制在聊天正文');
assert.doesNotMatch(source.slice(source.indexOf('function proseLayoutMarkBreaks'), source.indexOf('function proseLayoutSchedule')), /innerHTML|outerHTML|wrap|replaceWith/, '换行整理不得重建正文或复制参考实现');
assert.match(css, /html body\.sd-prose-layout :is\(#chat \.mes, \.qm-collection-text\) \.mes_text[\s\S]*line-height:\s*var\(--sd-prose-line-height\) !important/, '正文排版必须以高优先级覆盖 ST 美化');
assert.match(css, /html body\.sd-prose-layout :is\(#chat \.mes, \.qm-collection-text\) \.mes_text[\s\S]*letter-spacing:\s*var\(--sd-prose-letter-spacing, normal\) !important/, '正文排版必须应用用户设置的字距');
assert.match(css, /html body\.sd-prose-layout :is\(#chat \.mes, \.qm-collection-text\) \.mes_text[\s\S]*padding-left:\s*max\(0px, calc\(var\(--sd-prose-auto-side-padding\) \+ var\(--sd-prose-horizontal-offset, 0px\)\)\) !important;[\s\S]*padding-right:\s*max\(0px, calc\(var\(--sd-prose-auto-side-padding\) - var\(--sd-prose-horizontal-offset, 0px\)\)\) !important;/, '正文偏移必须在固定列宽内反向调节两侧留白，避免父层裁切');
assert.match(css, /html body\.sd-prose-layout :is\(#chat \.mes, \.qm-collection-text\) \.mes_text[\s\S]*box-sizing:\s*border-box !important;/, '正文安全留白必须计入内容宽度，避免主题盒模型造成右侧溢出');
assert.match(source, /function proseLayoutMobileContentWidth[\s\S]*Math\.min\(100,[\s\S]*width \* 1\.25[\s\S]*--sd-prose-mobile-content-width/, '窄屏必须将字符行宽映射为真实可见的相对宽度');
assert.match(css, /@media screen and \(max-width: 720px\)[\s\S]*html body\.sd-prose-layout :is\(#chat \.mes, \.qm-collection-text\) \.mes_text[\s\S]*width:\s*min\(var\(--sd-prose-content-width\), var\(--sd-prose-mobile-content-width, 100%\), 100%\) !important;/, '移动正文宽度必须映射为可调的相对宽度');
assert.match(css, /@media screen and \(max-width: 720px\)[\s\S]*--sd-prose-auto-side-padding:\s*clamp\(1px, \.4vw, 2px\)/, '窄屏保护留白缩减为 1–2px，后半滑杆释放消息内空余宽度');
assert.match(source, /\['--sd-prose-horizontal-offset', `\$\{layout\.horizontalOffset\}px`\]/, '横向偏移必须即时写入正文 CSS 变量');

// 滑杆：跟随主题强调色的渐变轨（强调色 → 主色）与微凹圆钮；宿主美化的 !important 也不能压回去。
const sliderCss = css.slice(css.indexOf('input[type="range"].qm-range'), css.indexOf('.sd-prose-control input[type="number"]'));
assert.match(sliderCss, /^input\[type="range"\]\.qm-range \{/, '统一滑杆按 qm-range 类取样式');
assert.match(source, /<input type="range" class="qm-range" data-prose-key=/, '排版滑杆用统一滑杆');
assert.match(sliderCss, /background-image:\s*linear-gradient\(90deg,/, '滑杆填充必须跟随主题强调色渐变');
assert.match(sliderCss, /color-mix\(in oklab, var\(--sd-accent\) 8%, white\) 0%/, '渐变左端必须有足够的浅色过渡');
assert.match(sliderCss, /color-mix\(in oklab, var\(--sd-accent\) 30%, white\) 25%/, '浅色过渡必须均匀铺开，不能只亮在起点');
assert.match(sliderCss, /color-mix\(in oklab, var\(--sd-accent\) 72%, var\(--sd-primary\)\) 100%/, '渐变末端混入主题主色');
assert.match(sliderCss, /background-size:\s*var\(--fill-pct, 50%\) 100% !important/, '渐变必须随当前值占据填充段');
assert.match(sliderCss, /::-webkit-slider-thumb[\s\S]*inset 0 2px 3px rgba\(64, 52, 40, \.16\)/, '圆钮必须有微凹的内阴影');
assert.match(sliderCss, /input\[type="range"\][^{]*\{[^}]*filter:\s*none !important/, '滑杆不得被宿主的 filter 压暗成旧样式');

// 极简阅读：默认完全盲区，抽屉展开时把顶栏底与图标交回主题；聊天底色不动，只做输入渐隐。
const minimalStart = css.indexOf('body.sd-minimal-reading');
const minimalCss = css.slice(minimalStart, css.indexOf('#story-director-input-button', minimalStart));
assert.match(minimalCss, /#top-bar\s*\{[^}]*height:\s*0 !important/, '顶栏收成不占位盲区');
assert.match(minimalCss, /#top-settings-holder:not\(:has\(\.openDrawer\)\)[\s\S]*?\.drawer-toggle[\s\S]*?opacity:\s*0 !important/, '盲区默认不显示开关与图标');
assert.doesNotMatch(minimalCss, /:hover/, '盲区不随悬停显示');
assert.match(minimalCss, /#top-settings-holder:not\(:has\(\.openDrawer\)\)[\s\S]*?::before[\s\S]*?content:\s*none !important/, '盲区里主题花纹一并取消');
assert.doesNotMatch(minimalCss, /#chat\s*\{[^}]*background:\s*transparent|\.mes\b[^{]*\{[^}]*background/, '极简阅读不得改聊天区底色或气泡');
assert.match(minimalCss, /#chat\s*\{[^}]*mask-image:\s*linear-gradient/, '聊天内容在输入栏上方渐隐');
assert.match(minimalCss, /#toast-container\s*\{[^}]*margin-top:\s*calc\(var\(--qm-minimal-topbar-h\)/, '顶栏归零后提示框必须补回上边距，不得贴在屏幕顶端');
assert.match(minimalCss, /:is\(\.drawer-content, #right-nav-panel, #left-nav-panel[^)]*\)\s*\{[^}]*top:\s*calc\(var\(--qm-minimal-topbar-h\)/, '角色管理、AI 响应设置等面板要压过 ST 移动端用 id 钉死的 top，不能贴顶');
assert.match(minimalCss, /#top-settings-holder:not\(:has\(\.openDrawer\)\) \* \{ cursor: default !important; \}/, '盲区空白处不显示手型');
assert.match(minimalCss, /#top-settings-holder:not\(:has\(\.openDrawer\)\) \.drawer-icon \{ cursor: pointer !important; \}/, '只有图标本身是手型');
assert.match(minimalCss, /\.popup #toast-container\.toast-top-center\s*\{[^}]*top:\s*calc\(var\(--qm-minimal-topbar-h\)/, '弹窗内提示同样避让顶栏');
assert.match(minimalCss, /#send_textarea[\s\S]*background:\s*transparent !important/, '输入框必须全透明');
assert.doesNotMatch(minimalCss, /SmartThemeChatTintColor|SmartThemeBodyColor|(?:^|[^-\w])color:\s*var\(--SmartTheme/, '极简阅读不得重设 ST 主题的文字配色');
assert.match(source, /delete layout\.sidePadding/, '旧版边距字段不得继续影响横向偏移');
assert.match(css, /html body\.sd-prose-justify :is\(#chat \.mes, \.qm-collection-text\) \.mes_text/);
assert.match(css, /body\.sd-prose-split-breaks :is\(#chat \.mes, \.qm-collection-text\) \.mes_text \[data-sd-prose-gap="1"\][\s\S]*height:\s*var\(--sd-prose-paragraph-gap\) !important/, '段距必须使用稳定的间隔元素而非无效的 br margin');
assert.match(css, /\.sd-floor-search\s*\{[^}]*grid-template-columns:\s*36px auto minmax\(0, 1fr\) auto auto 36px/);
assert.match(css, /#story-director-floor-nav \.sd-floor-search \.sd-floor-top,\s*#story-director-floor-nav \.sd-floor-search \.sd-floor-bottom\s*\{[^}]*border-radius:\s*50%/);
assert.match(css, /\.sd-floor-jump\s*\{[^}]*border-radius:\s*999px/);

console.log('Quick wheel and floor jump contract OK');

// 引用字号：独立滑杆；没设过时取正文字号；样式只作用于排版开启时正文里的引用。
assert.match(source, /if \(!Number\.isFinite\(Number\(layout\.quoteFontSize\)\) \|\| layout\.quoteFontSize === null\) layout\.quoteFontSize = layout\.fontSize;/);
assert.match(source, /\['--sd-prose-quote-font-size', `\$\{Number\.isFinite\(Number\(layout\.quoteFontSize\)\) \? layout\.quoteFontSize : layout\.fontSize\}px`\]/);
assert.match(source, /PROSE_LAYOUT_CSS_VARS = \['--sd-prose-font-size', '--sd-prose-quote-font-size',/, '关闭排版时一并清除');
// 引用字号只给正文块里的引号：状态栏、折叠面板、代码、表格和自带 class／style 的块里的引号保持原样。
const quoteRule = css.slice(css.indexOf('/* 引用（引号内文字）单独的字号'), css.indexOf('@media screen and (max-width: 720px)', css.indexOf('/* 引用（引号内文字）单独的字号')));
assert.match(quoteRule, /\.mes_text:not\(\[data-sd-prose-mixed="1"\]\):not\(:has\([^{]*\) q:not\(\.mes_text :is\(/, '整条正文时只给不在卡片里的引号');
assert.match(quoteRule, /\.sd-prose-run\[data-sd-prose-run="1"\] q:not\(\.mes_text :is\(/, '混排时只给正文块里的引号');
for (const part of ['pre', 'code', 'table', 'details', '.np-min-card', '[data-sd-prose-exempt]', '[style]', '[class]:not(.sd-prose-run)']) assert.equal(quoteRule.split(part).length - 1 >= 2, true, part);
// 引用字号 2 处、引用收边 2 处、引号里标出的字 4 处
assert.equal(quoteRule.split('blockquote)[style]:not(.sd-prose-run)').length - 1, 8, '千幕自己的正文块带了行内样式（展开宽度）也不算带样式的面板');
assert.doesNotMatch(quoteRule, /blockquote\)\[style\],/);
assert.match(quoteRule, /\{ font-size: var\(--sd-prose-quote-font-size, var\(--sd-prose-font-size\)\) !important; -webkit-text-stroke: var\(--sd-prose-quote-stroke-width, var\(--sd-prose-stroke-width, 0\)\) currentColor !important; \}/);
assert.doesNotMatch(css, /\.mes_text q \{ font-size: var\(--sd-prose-quote-font-size/, '不再有作用到楼层里全部引号的规则');

// 字重：正文与引用各一根 -100–100 的滑杆，并排放在第一行；0 不改，引用没设过时跟正文；正值加描边，负值挂收边滤镜，都不改 font-weight。
const controlsSrc = source.slice(source.indexOf('const PROSE_LAYOUT_CONTROLS'), source.indexOf('const PROSE_LAYOUT_STORAGE_KEY ='));
assert.match(controlsSrc, /\[\s*(?:\/\/[^\n]*\n\s*)?\{ key: 'fontWeight', label: '正文字重', min: -100, max: 100, step: 1, unit: '', pair: true \},\n\s*\{ key: 'quoteFontWeight', label: '引用字重', min: -100, max: 100, step: 1, unit: '', pair: true \},\n\s*\{ key: 'fontSize'/, '两根字重在滑杆列表最前面');
assert.match(source, /<div class="sd-prose-pair">\$\{paired\.map\(control\)\.join\(''\)\}<\/div>/, '两根字重并排成一行');
assert.match(source, /if \(!Number\.isFinite\(Number\(layout\.quoteFontWeight\)\) \|\| layout\.quoteFontWeight === null\) layout\.quoteFontWeight = layout\.fontWeight;/, '引用字重没设过时跟正文');
assert.match(source, /if \(layout\.fontWeight > 0\) values\.push\(\['--sd-prose-stroke-width', proseStrokeWidth\(layout\.fontWeight\)\]\);/, '0 不写变量');
assert.match(source, /const proseStrokeWidth = \(weight\) => `\$\{\(Math\.min\(100, Math\.max\(0, Number\(weight\) \|\| 0\)\) \/ 100 \* PROSE_STROKE_MAX_EM\)\.toFixed\(5\)\}em`;/, '描边随数值线性变化、以 em 计');
assert.doesNotMatch(source, /--sd-prose-font-weight|--sd-prose-quote-font-weight|proseLightWeight/, '变细不再写 font-weight');
assert.match(source, /PROSE_WEIGHT_CSS_VARS = \['--sd-prose-stroke-width', '--sd-prose-quote-stroke-width'\];/);
assert.match(source, /PROSE_LAYOUT_CSS_VARS = \['--sd-prose-font-size', '--sd-prose-quote-font-size', \.\.\.PROSE_WEIGHT_CSS_VARS,/, '关闭排版时一并清除字重与描边');
assert.match(source, /PROSE_LAYOUT_BODY_CLASSES = \[[^\]]*'sd-prose-light', 'sd-prose-quote-light'\]/, '关闭排版时撤掉变细的类');
assert.match(css, /font-size: var\(--sd-prose-font-size\) !important;[\s\S]{0,200}?-webkit-text-stroke: var\(--sd-prose-stroke-width, 0\) currentColor !important;/, '正文块挂描边');
const lightRule = css.slice(css.indexOf('/* 字重往细走'), css.indexOf('@media screen and (max-width: 720px)', css.indexOf('/* 字重往细走')));
assert.match(lightRule, /html body\.sd-prose-layout\.sd-prose-light :is\(#chat > \.mes:not\(\[data-sd-prose-light="0"\]\)/, '变细只在设了负值（body 类）时生效');
assert.match(lightRule, /#chat > \.mes\[data-sd-prose-light="1"\]/, '拖动预览按楼层标记变细');
assert.doesNotMatch(css, /--sd-prose-font-weight|--sd-prose-quote-font-weight/, '排版不改 font-weight');
assert.match(lightRule, /\.sd-prose-run\[data-sd-prose-run="1"\]:not\(:has\(input, select, textarea, button:not\(\.sd-tts-inline\), details, \[tabindex\]\)\) \{ filter: url\(#sd-prose-thin\) !important; \}/, '没有交互控件的正文块整块挂收边滤镜');
assert.match(lightRule, /\.sd-prose-run\[data-sd-prose-run="1"\] \[data-sd-prose-ink\] \{ filter: url\(#sd-prose-thin\) !important; \}/, '有控件时滤镜挂在标出的字上');
assert.match(lightRule, /q\):not\(\[data-sd-prose-ink\]\):not\(:has\(input, select, textarea, button:not\(\.sd-tts-inline\), details, \[tabindex\]\)\) \{ filter: url\(#sd-prose-quote-thin\) !important; \}/, '引用比正文细时引用上再挂一层（含控件的引用不挂）');
assert.match(lightRule, /q\)\[data-sd-prose-ink\], q:not\([^{]*q\) \[data-sd-prose-ink\]\) \{ filter: url\(#sd-prose-thin\) url\(#sd-prose-quote-thin\) !important; \}/, '引号里标出的字两层一起挂');
assert.match(source, /syncProseThinFilters\(document, plan\);[\s\S]{0,300}?document\.body\?\.classList\.toggle\('sd-prose-light', light\.body\);/, '应用排版时先写好滤镜再挂类');
const fontRuntime = await readFile(new URL('../features/font/qianmu-font-runtime.js', import.meta.url), 'utf8');
assert.doesNotMatch(fontRuntime, /--sd-prose-font-weight|--sd-prose-quote-font-weight/, '字库选的字重原样生效，不被排版改');
// 拖动中只预览看得见的楼层，松手才完整应用并保存。
const previewSrc = source.slice(source.indexOf('function proseLayoutPreview'), source.indexOf('function proseLayoutMessageRoots'));
assert.match(previewSrc, /requestAnimationFrame/, '一帧最多预览一次');
assert.match(previewSrc, /message\.style\.setProperty\(name, value\)/, '预览变量写在楼层上，不写根');
assert.doesNotMatch(previewSrc, /documentElement/, '预览不碰根变量');
assert.match(source.slice(source.indexOf('function stopProseLayout'), source.indexOf('function applyProseLayout')), /proseLayoutEndPreview\(\);/, '正式应用前清掉预览变量');
