// 书摘成图 · 排版台：仿演示文稿的编辑页。页面画在影子根里（模板样式与 ST 互不影响），
// 选中框、手柄与小工具条在外层。所有改动只作用于这份成图稿，不回写收藏原文。
import {PAGE_WIDTH, RATIOS, PAGE_BREAK, pageHeight, normalizeDoc, normalizeBody, normalizeElement, createDoc, createDocFromScheme,
    schemeFromDoc, setRatio, makeContinuationPage, normalizeStudioSettings, normalizeTemplateRecord, builtinTemplate, createBlankDoc, newId, normalizeLines, normalizeAnnots, normalizeCustomRatio, GRAIN_SIZES,
    SCHEME_LIMIT, TEMPLATE_LIMIT, BLEND_MODES, DEFAULT_SWATCHES, SWATCH_LIMIT, MASK_LIMIT, FX_PRESET_LIMIT, makeBackgroundLayer}
    from './features/excerpt/qianmu-excerpt-doc.js';
import {BUILTIN_TEMPLATES, BUILTIN_GROUP, parseExcerptTemplate, TEMPLATE_GUIDE, TEMPLATE_STARTER, TEMPLATE_PLACEHOLDER, normalizeHex, hasFieldToken} from './features/excerpt/qianmu-excerpt-template.js';
import {BASE_CSS, FONT_STACKS, buildPage, buildElement, buildGrain, pageStyle, elementCss, createGrainTiles, fillParagraphs, createMeasurer, layoutDoc,
    embedFonts, blobToDataUrl, imageGeometry, IMAGE_ZOOM_MIN, IMAGE_ZOOM_MAX, renderPageCanvas, canvasToPng, svgStroke, strokeWidthOf, pageMaskUrl} from './features/excerpt/qianmu-excerpt-render.js';
import {createExcerptStore, prepareImage, imageIdsOf} from './features/excerpt/qianmu-excerpt-store.js';
import {safeImageBlob} from './features/reader/qianmu-reader-media.js';
import {FRAME_SHAPES, SIDES, PAGE_RADIUS, maskIdsOf, normalizeAngle, rotatePoint, rotatedBounds, angleFromCenter, resizeRotated, pinchDelta, pinchBox, pinchLine}
    from './features/excerpt/qianmu-excerpt-shape.js';
import {nextCopyName, stampTemplateRefs, packTemplateFile, readTemplateFile, TEMPLATE_FILE_LIMITS} from './features/excerpt/qianmu-excerpt-library.js';
import {normalizeGradient, gradientCss, sampleGradient, prepareMask, blurRegion, BLUR_LIMITS, GRADIENT_STOPS, WAVE_DENSITY} from './features/excerpt/qianmu-excerpt-paint.js';
import {bindFieldOptions, bindToken, normalizeOrigin, normalizeOrigins, originsOf, originLabel, refreshTextBindings, avatarTarget, avatarImageId, normalizeAvatarBind, normalizeAvatarFile}
    from './features/excerpt/qianmu-excerpt-bind.js';
import {createStAvatarHost, avatarThumb, fetchImageLink, fetchGalleryImage} from './features/excerpt/qianmu-excerpt-host.js';
import {buildExcerptPicker, buildAvatarPicker, buildGalleryPicker} from './features/excerpt/qianmu-excerpt-picker.js';
import {readAnimation, openFrameSource, exportImageUrl, gifComposition, planPageGif, exportPageGif} from './features/excerpt/qianmu-excerpt-gif.js';
import {createEffect, normalizeEffects, hasEffects, presetEffects, instantiatePreset, EFFECT_LIMIT} from './features/excerpt/qianmu-excerpt-effects.js';
import {createLayerFx, pageFxMap, disposeFxWorker} from './features/excerpt/qianmu-excerpt-raster.js';
import {buildFxSection} from './features/excerpt/qianmu-excerpt-fx-panel.js';
import {applyPalette, nextSlotId, refsWith, PALETTE_LIMIT, PALETTE_SET_LIMIT, setPaletteColors, samePaletteColors} from './features/excerpt/qianmu-excerpt-palette.js';
import {normalizeSpans, applySpanStyle, clearSpanStyle, toggleSpanStyle, spanStyleAt, diffEdit, shiftSpans, fillRuns, SPAN_STROKE} from './features/excerpt/qianmu-excerpt-spans.js';
import {buildStyleBar, STYLE_ICONS} from './features/excerpt/qianmu-excerpt-stylebar.js';
import {buildExportPanel, exportGeometry, normalizeExportChoice, canvasLimits} from './features/excerpt/qianmu-excerpt-export.js';
import {guardTouchRanges} from './qianmu-touch-range.js';
import {normalizeRedact, clearRedaction, REDACT_LOOKS, redactVariants, REDACT_WORD_LIMIT, usesArt, redactArtUrl, prepareRedaction, onRedactArt, isRedactVar,
    redactImageIds, redactImageRatio, styleOf, withStyle, variantOf} from './features/excerpt/qianmu-excerpt-redact.js';
import {appendStroke, sketchRoom, normalizeBrushSettings, clearInkCaches, loadInkAssets, setUserBrushes, userBrushImages, alphaCanvas, USER_BRUSH_LIMIT}
    from './features/excerpt/qianmu-excerpt-ink.js';
import {createInkTool, buildInkPanel} from './features/excerpt/qianmu-excerpt-ink-tool.js';

export {excerptFields} from './features/excerpt/qianmu-excerpt-template.js';
export {collectionExcerptSource, collectionOrigin as collectionExcerptOrigin, readerExcerptInput} from './features/excerpt/qianmu-excerpt-sources.js';
export const EXCERPT_STUDIO_STYLESHEET = new URL('./features/excerpt/qianmu-excerpt-studio.css', import.meta.url);

// 编辑页里纸不裁边：挪到纸外的部分照样画出来，由画面上的一层纱罩淡（导出与缩略图照旧裁在纸里）。
const EDITOR_CSS = `
.page{user-select:none;-webkit-user-select:none;overflow:visible!important}
.qm-body{outline:1px dashed color-mix(in srgb,currentColor 26%,transparent);outline-offset:-1px}
.qm-editing{overflow:visible!important;outline:2px solid #4a8cff!important;outline-offset:2px;cursor:text;user-select:text!important;-webkit-user-select:text!important}
.qm-cropping{overflow:visible!important;outline:2px dashed #4a8cff;outline-offset:2px}
.qm-cropping>img{opacity:.6}
.qm-editing{caret-color:#4a8cff}
`;

// 图标：24 格、只用描边（线宽由样式表统一给），画在 3–21 之间；按钮与图形大小也由样式表统一。
const ICONS = {
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
    template: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 10h16M10 10v10"/>',
    scheme: '<path d="M6 4h12v16l-6-4-6 4z"/>',
    full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    preview: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
    prev: '<path d="m15 5-7 7 7 7"/>',
    next: '<path d="m9 5 7 7-7 7"/>',
    unfull: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
    download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
    text: '<path d="M5 7V5h14v2M12 5v14M9 19h6"/>',
    image: '<rect x="3" y="5" width="18" height="14" rx="1"/><path d="m3 5 18 14M21 5 3 19"/>',
    line: '<path d="M5 19 19 5"/>',
    rect: '<rect x="4" y="6" width="16" height="12" rx="1"/>',
    ellipse: '<ellipse cx="12" cy="12" rx="8.5" ry="6.5"/>',
    talk: '<path d="M4 5h16v10H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
    annot: '<path d="M4 19h7"/><path d="M14.5 4.5l5 5L11 18H6v-5z"/>',
    top: '<path d="M5 4h14M12 20V9M7 13l5-5 5 5"/>',
    up: '<path d="M12 19V6M7 11l5-5 5 5"/>',
    down: '<path d="M12 5v13M7 13l5 5 5-5"/>',
    bottom: '<path d="M5 20h14M12 4v11M7 11l5 5 5-5"/>',
    layers: '<path d="m12 4 8 4-8 4-8-4z"/><path d="m4 12 8 4 8-4M4 16l8 4 8-4"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="1.5"/><path d="M16 8V4H4v12h4"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
    crop: '<path d="M6 2v16h16M2 6h16v16"/>',
    breakpage: '<path d="M6 3v6h12V3M6 21v-6h12v6M3 12h3M9 12h2M13 12h2M18 12h3"/>',
    merge: '<path d="M6 3v6h12V3M6 21v-6h12v6M8 12h8"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    fit: '<rect x="5" y="5" width="14" height="14" rx="1"/><path d="M9 12h6M12 9v6"/>',
    check: '<path d="m5 12 5 5 9-10"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    more: '<circle cx="6" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18" cy="12" r="1.3"/>',
    pointer: '<path d="M6 3.5 18.5 12l-5.6 1.2 3.1 6.1-2.4 1.2-3.1-6.1L6 18.3z"/>',
    autoPick: '<path d="M4 9.5 12.5 15l-3.8.8 2.1 4.2-1.7.8-2.1-4.2L4 19.3z"/><path d="M13 3h8v8h-8z" stroke-dasharray="2 2"/>',
    multi: '<rect x="3.5" y="3.5" width="10" height="10" rx="1.5" stroke-dasharray="2.2 2.2"/><rect x="10.5" y="10.5" width="10" height="10" rx="1.5"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M4 4l16 16"/><path d="M9.9 5.8A9.8 9.8 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.7 3.4M6.4 7.3C3.9 9 2.5 12 2.5 12S6 18.5 12 18.5c1.6 0 3-.4 4.2-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
    body: '<path d="M5 6h14M5 10h14M5 14h14M5 18h9"/>',
    shapes: '<rect x="3.5" y="10.5" width="9" height="9" rx="1"/><circle cx="16" cy="8" r="4.5"/>',
    triangle: '<path d="M12 4.5 20.5 19h-17z"/>',
    polygon: '<path d="m12 3.5 7.4 4.25v8.5L12 20.5l-7.4-4.25v-8.5z"/>',
    heart: '<path d="M12 20s-7.5-4.6-7.5-10A4.2 4.2 0 0 1 12 7.6 4.2 4.2 0 0 1 19.5 10C19.5 15.4 12 20 12 20z"/>',
    star: '<path d="m12 3.5 2.6 5.6 6 .6-4.5 4.1 1.3 6-5.4-3.1-5.4 3.1 1.3-6-4.5-4.1 6-.6z"/>',
    mask: '<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M7 16c2-6 4-8 5-8s3 2 5 8z" fill="currentColor" stroke="none"/>',
    eyedrop: '<path d="m14.5 6.5 3 3M4 20l1.2-3.8L14 7.4a2 2 0 0 1 2.8 0l-.2-.2a2 2 0 0 1 0 2.8l-8.8 8.8z"/><path d="m13 5 6 6"/>',
    solid: '<path d="M4 12h16"/>',
    dashed: '<path d="M3 12h4M10 12h4M17 12h4"/>',
    dotted: '<path d="M4 12h.01M9.3 12h.01M14.7 12h.01M20 12h.01" stroke-width="3"/>',
    waved: '<path d="M3 12c1.5-3 3-3 4.5 0s3 3 4.5 0 3-3 4.5 0 3 3 4.5 0"/>',
    guide: '<path d="M6 3.5h8.5l3.5 3.5v13.5H6z"/><path d="M14 3.5V7h4M9 11.5h6M9 15h6M9 18.5h3.5"/>',
    noStroke: '<circle cx="12" cy="12" r="7.5"/><path d="M6.7 17.3 17.3 6.7"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
    lockOn: '<rect x="5" y="10.5" width="14" height="10" rx="2" fill="currentColor"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
    // 导入黑白蒙版：黑底方块里一个白圆（圆是挖空的，透出底色）。
    maskImport: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M5 4.5h14A1.5 1.5 0 0 1 20.5 6v12a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18V6A1.5 1.5 0 0 1 5 4.5zM12 7.6a4.4 4.4 0 1 0 0 8.8 4.4 4.4 0 1 0 0-8.8z"/>',
    hand: '<path d="M8.5 12V6.5a1.5 1.5 0 0 1 3 0V11M11.5 10.5V5a1.5 1.5 0 0 1 3 0v5.5M14.5 10.5V6.5a1.5 1.5 0 0 1 3 0V14a6 6 0 0 1-6 6h-1a5.5 5.5 0 0 1-4.4-2.2L3.8 14.9a1.5 1.5 0 0 1 2.3-1.9l2.4 2.5V12"/>',
    reset: '<path d="M5 12a7 7 0 1 0 2.05-4.95L5 9"/><path d="M5 5v4h4"/>',
    alignLeft: '<path d="M4 6h16M4 10h10M4 14h16M4 18h10"/>',
    alignCenter: '<path d="M4 6h16M7 10h10M4 14h16M7 18h10"/>',
    alignRight: '<path d="M4 6h16M10 10h10M4 14h16M10 18h10"/>',
    alignJustify: '<path d="M4 6h16M4 10h16M4 14h16M4 18h16"/>',
    textH: '<path d="M5 7V5h8v2M9 5v8"/><path d="M4 18h15M16.5 15.5 19 18l-2.5 2.5"/>',
    textV: '<path d="M11 7V5h8v2M15 5v8"/><path d="M6 4v15M3.5 16.5 6 19l2.5-2.5"/>',
    swap: '<path d="M5 9h14M15.5 5.5 19 9l-3.5 3.5"/><path d="M19 15H5M8.5 11.5 5 15l3.5 3.5"/>',
    caret: '<path d="m8 10 4 4 4-4"/>',
    folder: '<path d="M3.5 7.5V18a1.5 1.5 0 0 0 1.5 1.5h14a1.5 1.5 0 0 0 1.5-1.5V9.5A1.5 1.5 0 0 0 19 8h-7l-2-2.5H5A1.5 1.5 0 0 0 3.5 7z"/>',
    // 头像框：圆框里一个半身；插入摘录：几行字加一个「＋」；链接与本地：图片来源。
    avatar: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="10" r="2.8"/><path d="M6.7 17.8a6.2 6.2 0 0 1 10.6 0"/>',
    excerpt: '<path d="M4 6h12M4 10h16M4 14h8"/><path d="M17 13v7M13.5 16.5h7"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7L11.5 6.8"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.5-1.5"/>',
    upload: '<path d="M12 16V4M7 9l5-5 5 5M5 20h14"/>',
    // 分镜图库：两张叠着的画。
    gallery: '<rect x="7" y="3.5" width="13.5" height="11" rx="1.5"/><path d="M4.5 7.5v11a1.5 1.5 0 0 0 1.5 1.5h11"/><path d="M7.5 13.5l3.5-3.5 2.5 2.5 2-2 4.5 3"/>',
    // 效果：马赛克（方格）、毛玻璃（框里的细点）、模糊（一滴）、噪点（散点）、网点（由大到小的点）；效果方案（星光）。
    fxMosaic: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16"/>',
    fxFrost: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 8h.01M12 9h.01M16 8h.01M9 12.5h.01M14.5 13h.01M8 16h.01M12 16.5h.01M16 15.5h.01" stroke-width="2.4"/>',
    fxBlur: '<path d="M12 3.5c3.5 4.2 6 7.4 6 10.5a6 6 0 0 1-12 0c0-3.1 2.5-6.3 6-10.5z"/>',
    fxNoise: '<path d="M5 6h.01M10 5h.01M15 7h.01M19 5h.01M7 11h.01M12 10h.01M17 12h.01M5 16h.01M10 15h.01M14 17h.01M19 16h.01M8 20h.01M16 20h.01" stroke-width="2.2"/>',
    fxHalftone: '<circle cx="6" cy="6" r="2.3"/><circle cx="12" cy="6" r="1.7"/><circle cx="18" cy="6" r="1.1"/><circle cx="6" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.1"/><circle cx="18" cy="12" r=".5"/><circle cx="6" cy="18" r="1.1"/><circle cx="12" cy="18" r=".5"/>',
    // 位图抖动（由密到疏的方点）、故障错位（错开的横条）、孔版叠印（错开的两版圆）、凹凸（带斜面的方块）、
    // 笔触（画笔）、液态（旋涡）、纹理扭曲（三道波浪）。
    fxDither: '<path fill="currentColor" stroke="none" d="M4 4h2.5v2.5H4zM6.5 6.5H9V9H6.5zM4 9h2.5v2.5H4zM9 4h2.5v2.5H9zM6.5 11.5H9V14H6.5zM4 14h2.5v2.5H4zM11.5 9H14v2.5h-2.5zM14 4h2.5v2.5H14zM4 19h2.5v1H4zM9 16.5h2.5V19H9zM16.5 11.5H19V14h-2.5zM14 17.5h2.5V20H14z"/>',
    fxGlitch: '<path d="M3.5 4.5h12v4.5h-12zM8 9h12.5v5H8zM4.5 14h12v5.5h-12z"/>',
    fxRiso: '<circle cx="9.5" cy="10" r="5.5"/><circle cx="14.5" cy="14" r="5.5"/>',
    fxEmboss: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M4 4l4.5 4.5h7L20 4M8.5 8.5v7L4 20"/>',
    fxBrush: '<path d="m19.5 4.5-8.2 8.2M11.3 12.7l-2.6-.1a2.8 2.8 0 0 0-2.8 2.8c0 1.8-.9 3.1-2.4 3.6 3.5 1.3 7.8.7 8-3.6z"/><path d="m21 3-1.5 1.5"/>',
    fxLiquid: '<path d="M12 12.3c.4-1.8 2.6-2 3.4-.6 1 1.8-.3 4.4-3.1 4.6-3.4.3-5.6-2.8-4.8-5.8 1-3.9 6-5.2 9.1-2.8 3.3 2.6 3.3 7.8.2 10.6-3.2 2.9-8.6 3-11.8.2"/>',
    fxWarp: '<path d="M3.5 6.5c2.8-2.4 5.7 2.4 8.5 0s5.7-2.4 8.5 0M3.5 12c2.8-2.4 5.7 2.4 8.5 0s5.7-2.4 8.5 0M3.5 17.5c2.8-2.4 5.7 2.4 8.5 0s5.7-2.4 8.5 0"/>',
    swatchSet: '<rect x="3.5" y="4" width="7" height="16" rx="1.6"/><path d="M10.5 8.5 14 5a1.6 1.6 0 0 1 2.3 0l2.6 2.6a1.6 1.6 0 0 1 0 2.3l-8.4 8.4"/><path d="M10.5 20H19a1.6 1.6 0 0 0 1.6-1.6V15"/><circle cx="7" cy="16.5" r=".9"/>',
    fxPreset: '<path d="m11 3.5 1.9 4.6 4.6 1.9-4.6 1.9L11 16.5l-1.9-4.6L4.5 10l4.6-1.9z"/><path d="m18 14.5.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z"/>',
    // 页面形状里的圆角；背景图层；色板。
    roundRect: '<rect x="4" y="5" width="16" height="14" rx="4.5"/>',
    background: '<rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><path d="m3.5 16 5-5 4 4 2.5-2.5 5.5 5.5"/><circle cx="15.5" cy="8.5" r="1.5"/>',
    // 局部样式工具条与导出尺寸的锁（见 qianmu-excerpt-stylebar.js）。
    ...STYLE_ICONS,
};
// 图片框与背景图的图从哪来：本地文件、链接、角色头像（绑定）、分镜图库（当前聊天的图库里有图时才有这一项）。
// 模板菜单里展开着的分组：这一页载入期间记着（关掉排版台、换一条摘录再开还是那样）；重新打开 ST 时都收着。
const openTemplateGroups = new Set();
const IMAGE_SOURCES = Object.freeze([['local', '本地', 'upload'], ['link', '链接', 'link'], ['avatar', '角色头像', 'avatar'], ['gallery', '图库', 'gallery']]);
// 形状菜单与属性页「形状」一行：前两个是各自的元素（rect / ellipse），其余是 kind: shape。
const SHAPE_ITEMS = [['rect', '矩形', 'rect'], ['ellipse', '圆形', 'ellipse'], ['triangle', '三角形', 'triangle'], ['polygon', '多边形', 'polygon'],
    ['heart', '心形', 'heart'], ['star', '五角星', 'star']];
const SHAPE_LABEL = {triangle: '三角形', polygon: '多边形', heart: '心形', star: '星形', mask: '蒙版形状'};
const KIND_LABEL = {text: '文本框', body: '正文框', image: '图片框', line: '线条', rect: '矩形', ellipse: '圆形', dialog: '书友对话', shape: '形状', annot: '批注', ink: '笔迹'};
const KIND_ICON = {text: 'text', body: 'body', image: 'image', line: 'line', rect: 'rect', ellipse: 'ellipse', dialog: 'talk', shape: 'shapes', ink: 'fxBrush'};
const kindLabel = element => element.kind === 'shape' ? SHAPE_LABEL[element.shape?.type] || KIND_LABEL.shape : element.bg ? '背景' : element.kind === 'image' && element.bind ? '头像框' : KIND_LABEL[element.kind];
const kindIcon = element => element.kind === 'shape' ? element.shape?.type || 'shapes' : element.bg ? 'background' : element.kind === 'image' && element.bind ? 'avatar' : KIND_ICON[element.kind];
const TEXT_KINDS = new Set(['text', 'body', 'dialog', 'annot']);
const BLEND_LABEL = {normal: '正常', multiply: '正片叠底', screen: '滤色', overlay: '叠加', darken: '变暗', lighten: '变亮', 'color-dodge': '颜色减淡',
    'color-burn': '颜色加深', 'hard-light': '强光', 'soft-light': '柔光', difference: '差值', exclusion: '排除', hue: '色相', saturation: '饱和度', color: '颜色', luminosity: '明度'};
const EDITABLE = new Set(['text', 'body', 'dialog']);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round = value => Math.round(value * 100) / 100;

function hexRgb(hex) { const raw = hex.slice(1); return [0, 2, 4].map(at => Number.parseInt(raw.slice(at, at + 2), 16)); }
function rgbHex(rgb) { return `#${rgb.map(value => clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0')).join('')}`; }
function rgbHsv([r, g, b]) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return {h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max};
}
function hsvRgb({h, s, v}) {
    const c = v * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c;
    const rgb = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return rgb.map(value => (value + m) * 255);
}
function cssColorHex(value) {
    const match = /rgba?\(([^)]+)\)/.exec(String(value || ''));
    if (!match) return normalizeHex(value, '');
    const parts = match[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (parts.length > 3 && parts[3] === 0) return '';
    return rgbHex(parts.slice(0, 3));
}
function safeName(value) { return Array.from(String(value || '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').trim()).slice(0, 40).join('') || '书摘'; }
// settings：{read, write} 账户设置里的书摘成图资料；fonts：异步取字体库提供者（list/family/faces/release）；
// download(blob, name)：本机保存；verifyAccount：每张图保存前核一次账户；namespace：本机稿件按账户分开。
// popupHost()：取 ST 的弹窗（{Popup, POPUP_TYPE}），问「模板改过了怎么办」时用；默认取 ST 当前的上下文。
const stPopupHost = () => { const context = globalThis.SillyTavern?.getContext?.(); return context?.Popup && context.POPUP_TYPE ? context : null; };
// avatars：角色与人设头像（默认取 ST 的，见 qianmu-excerpt-host.js）；notify(话)：取图失败这类要用户看见的提示（默认 ST 的 toastr）。
const stNotify = text => { const toastr = globalThis.toastr; if (typeof toastr?.warning === 'function') toastr.warning(text); else console.warn('[千幕] 书摘成图', text); };
// gallery()：当前聊天的分镜图库（只读，见 index.js 的 excerptGallery；没有就不出「图库」来源）。
export function createExcerptStudio({parent, settings, fonts, download, verifyAccount, isCurrent = () => true, namespace, popupHost = stPopupHost,
    avatars = createStAvatarHost(), notify = stNotify, gallery = null} = {}) {
    const document = parent?.ownerDocument, view = document?.defaultView;
    if (!document || typeof download !== 'function') throw new TypeError('书摘成图缺少宿主');
    let disposed = false, visible = false, stylesheet = null, store = null;
    let content = null, doc = null, layout = {pages: [], remaining: 0, stuck: false}, pageIndex = 0, pageNode = null, pageH = 1440;
    let statusMessage = '', exportShown = null, miniKey = '', miniSize = null, sheetOffset = null, preview = null, panelShows = null;
    const layoutHints = new Map(), overlayNodes = new Map(), grainTiles = createGrainTiles(document);
    // picks：当前页上选中的元素（按点选先后），selected 是最后点的那个（单选时就是它）。tool：select 单选／multi 多选（点一下加减）。
    let selected = null, picks = [], tool = 'select', editing = null, cropping = null, drag = null, guides = [];
    let panelTab = 'props', propsDirty = false, layersKey = '';
    let history = [], future = [], lastKey = '', lastAt = 0, dirtyLast = false;
    // sessionEdits：这次打开以来（或上次存模板、套模板以来）改过版式——关闭、换模板时据此问要不要存进模板。
    // recenter：下一次 fit() 把纸放回画面中间（打开、换页、适应窗口、换模板时）。
    let sessionEdits = false, recenter = true;
    let scale = 1, zoom = 0, measurer = null, measurerCss = null, relayoutToken = 0;
    let fontProvider = null, fontList = [], exportJob = null, pickTarget = null, popClose = null, popAnchor = null, swept = false;
    let saveTimer = null, lastTimer = null, thumbTimer = null, statusTimer = null;
    // picking：正在从画面取色（没有屏幕取色器的浏览器）。
    // pan：抓手平移画面（按住拖）；gesture：双指（缩放平移画面，或变换一指按住的那个元素）；touches：屏上的手指；spaceHand：按住空格临时抓手。
    let picking = null, pan = null, gesture = null, spaceHand = false;
    const touches = new Map();
    const families = new Map(), fontFailed = new Set(), imageUrls = new Map(), recentColors = [], maskPreviews = new Map();
    // animInfo：图片编号 → 动图的结构（帧与延时；不是动图为 null）。编辑页照原图放（浏览器自己会动），导出 PNG、取色、效果用第一帧。
    const animInfo = new Map();
    // 图层效果：fxData 是单独画图层用的 data: 图（SVG 图里读不到 blob 地址）；fxFonts 是单独画图层时内嵌的字体（按字体与字）；
    // fxDraft：正在拖效果滑杆的图层（先算小图）；fxPaused：正在改字、取景的图层（照原样显示，好改）。
    const fxData = new Map(), fxFonts = new Map(), fxFontFiles = new Map(), fxDraft = new Set();
    let fxPaused = null, cssStamp = {css: null, id: 0};

    const make = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    };
    const icon = name => {
        const span = make('span', 'qm-xs-icon');
        span.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;
        return span;
    };
    function button(label, iconName, action, {className = '', text = false, keepFocus = false} = {}) {
        const node = make('button', `qm-xs-btn${text ? ' has-label' : ''}${className ? ` ${className}` : ''}`);
        node.type = 'button'; node.title = label; node.setAttribute('aria-label', label);
        if (iconName) node.append(icon(iconName));
        if (text) node.append(make('span', 'qm-xs-label', typeof text === 'string' ? text : label));
        if (keepFocus) node.addEventListener('pointerdown', event => event.preventDefault());
        node.addEventListener('click', event => { if (!node.disabled) action(event); });
        return node;
    }
    const textButton = (label, action, className = '') => {
        const node = make('button', `qm-xs-tbtn${className ? ` ${className}` : ''}`, label);
        node.type = 'button';
        node.addEventListener('click', event => { if (!node.disabled) action(event); });
        return node;
    };
    const ui = Object.freeze({make, button, textButton, icon});

    const dialog = make('dialog', 'qm-xs');
    dialog.setAttribute('aria-label', '书摘成图');
    guardTouchRanges('.qm-xs', {document});
    const top = make('header', 'qm-xs-top');
    const undoButton = button('撤销', 'undo', () => undo()), redoButton = button('重做', 'redo', () => redo());
    const deletePageButton = button('删除本页', 'trash', () => deletePage(pageIndex));
    const templateButton = button('模板', 'template', event => openTemplateMenu(event.currentTarget));
    const schemeButton = button('方案', 'scheme', event => openSchemeMenu(event.currentTarget));
    // 状态栏：字在里面一层（名字长了省略号截掉的只是字，后面的改动圆点照样看得见）。
    const status = make('span', 'qm-xs-status'), statusText = make('span', 'qm-xs-status-text'); status.setAttribute('role', 'status'); status.append(statusText);
    const fullButton = button('全屏', 'full', () => onFullButton());
    const exportButton = button('导出图片', 'download', () => exportJob ? exportJob.controller.abort() : openExportPanel(exportButton), {className: 'qm-xs-primary'});
    top.append(button('关闭', 'close', () => void requestClose()), make('i', 'qm-xs-sep'), undoButton, redoButton, make('i', 'qm-xs-sep'),
        templateButton, schemeButton, status, fullButton, exportButton);

    // 排布：宽屏左侧竖排工具条、中间画面与页面条、右侧「属性／图层」；窄屏依次是画面、属性抽屉、页面条、底部工具条（见样式表）。
    const stageWrap = make('div', 'qm-xs-stagewrap'), stage = make('div', 'qm-xs-stage'), sheet = make('div', 'qm-xs-sheet');
    const canvas = make('div', 'qm-xs-canvas'), host = make('div', 'qm-xs-host'), overlay = make('div', 'qm-xs-overlay'), mini = make('div', 'qm-xs-mini');
    // board：纸四周的空白台面（适应窗口时也能把纸拖开，挪到纸外的元素也看得见）；veil：盖住纸外的一层纱，纸内是空的。
    const board = make('div', 'qm-xs-board'), veil = make('div', 'qm-xs-veil'), veilCut = make('div', 'qm-xs-veil-cut');
    veil.append(veilCut);
    const shadow = host.attachShadow({mode: 'open'});
    canvas.append(host, veil, overlay); sheet.append(canvas, mini); board.append(sheet); stage.append(board);
    const zoomBar = make('div', 'qm-xs-zoom');
    zoomBar.append(button('缩小', 'minus', () => zoomBy(0.8)), button('适应窗口', 'fit', () => { zoom = 0; recenter = true; fit(); }), button('放大', 'plus', () => zoomBy(1.25)));
    stageWrap.append(stage, zoomBar);
    // The tool rail has its own optical bounds. Other controls keep the smaller panel symbols.
    const toolGlyphs = {
        pointer: '<path fill="currentColor" stroke="none" d="M4 1.8 21 13l-7.4 1.2 4 7-3.7 1.9-3.9-7.2L4 21z"/>',
        autoPick: '<path stroke-linecap="square" d="M9 7V3h4m4 0h4v4m0 4v4h-4"/><path fill="currentColor" stroke="none" d="M3 7.5 16 16l-5.6.7 2.8 5-2.9 1.4-2.8-5L3 22z"/>',
        multi: '<path d="M8 13H3V3h10v5" stroke-dasharray="2.5 2.5" stroke-linecap="butt" stroke-width="2"/><rect x="10" y="10" width="11" height="11" rx="1"/>',
        hand: '<path d="M7 12V6.1a1.65 1.65 0 0 1 3.3 0v4.1-6a1.65 1.65 0 0 1 3.3 0v6-5a1.65 1.65 0 0 1 3.3 0v6-3.5a1.6 1.6 0 0 1 3.2 0v6.1c0 4.8-2.7 7.7-7 7.7h-.7c-2.4 0-4.2-1-5.8-3.2l-3.5-5a1.7 1.7 0 0 1 2.6-2.1L7 12.6"/>',
        fxBrush: '<path fill="currentColor" stroke="none" d="M8.6 12.2C12.3 7.9 19.5 1 21.4 2.5s-4.8 9.2-9.3 13.1zM2 21.1c3.6-1.9 1.3-6.9 5.4-7.7l3.5 3.5c-.2 4.4-4.8 5.5-8.9 4.2Z"/>',
        text: '<path fill="currentColor" stroke="none" d="M3.5 3h17v4.8h-1.8l-.5-2.5h-4.8v13.5l3 .5V21H7.6v-1.7l3-.5V5.3H5.8l-.5 2.5H3.5z"/>',
        image: '<rect x="2.5" y="4" width="19" height="16" rx="1.5"/><circle fill="currentColor" stroke="none" cx="8" cy="9" r="2"/><path d="m3 17 5-4 3 2 5-6 5 6"/>',
        avatar: '<circle cx="12" cy="12" r="9.4"/><circle cx="12" cy="9.6" r="3.1"/><path d="M5.6 18.6c1-5.6 11.8-5.6 12.8 0"/>',
        line: '<path d="M6 18 18 6"/><path fill="currentColor" stroke="none" d="M2.5 17h4.6v4.6H2.5zM17 2.5h4.6v4.6H17z"/>',
        shapes: '<rect x="3" y="10" width="11" height="11" rx="1"/><path d="M9.8 7.5A5.8 5.8 0 1 1 16.6 14"/>',
        excerpt: '<path d="M3 5h18M3 10h13M3 15h7M17 13v8m-4-4h8"/>',
        talk: '<path d="M3 4h18v13H10l-5 4v-4H3zM7 9h10M7 12h6"/>',
        annot: '<path d="M3 21h18M4 17l1-4L16 2l4 4L9 17zM13 5l4 4"/>',
    };
    function toolButton(label, key, run, options) {
        const control = button(label, key, run, options);
        control.querySelector('svg').innerHTML = toolGlyphs[key];
        return control;
    }
    const tools = make('nav', 'qm-xs-tools'); tools.setAttribute('aria-label', '工具');
    const selectTool = toolButton('选择', 'pointer', () => setTool('select'), {className: 'qm-xs-tool'});
    const multiTool = toolButton('多选', 'multi', () => setTool(tool === 'multi' ? 'select' : 'multi'), {className: 'qm-xs-tool'});
    multiTool.title = '多选（Shift＋点选）';
    // 自动选择图层：开着时点到哪层就选哪层；关着（默认）时选中之后只动选中的那层。记在本机。
    const AUTO_PICK_KEY = 'qm-xs-auto-pick';
    let autoPick = false;
    try { autoPick = localStorage.getItem(AUTO_PICK_KEY) === '1'; } catch { /* 本机存不了就按默认 */ }
    const autoPickToggle = toolButton('自动选择图层', 'autoPick', () => {
        autoPick = !autoPick; autoPickToggle.setAttribute('aria-pressed', String(autoPick));
        try { localStorage.setItem(AUTO_PICK_KEY, autoPick ? '1' : '0'); } catch { /* 本机存不了就只管这一次 */ }
    }, {className: 'qm-xs-tool qm-xs-toggle'});
    autoPickToggle.setAttribute('aria-pressed', String(autoPick));
    const handTool = toolButton('抓手', 'hand', () => setTool(tool === 'hand' ? 'select' : 'hand'), {className: 'qm-xs-tool'});
    handTool.title = '抓手（按住空格）';
    // 画笔：在画面上画（笔迹图层）；再点一下回到选择。
    const brushTool = toolButton('画笔', 'fxBrush', () => setTool(tool === 'brush' ? 'select' : 'brush'), {className: 'qm-xs-tool'});
    const dialogueButton = toolButton('书友对话', 'talk', () => addElement('dialog'));
    dialogueButton.hidden = true;
    // 批注（伴读）：这本书有批注过的划线时才出现。
    const annotButton = toolButton('批注', 'annot', () => addElement('annot'));
    annotButton.hidden = true;
    const insertGroup = make('div', 'qm-xs-tool-group');
    const shapeTool = toolButton('形状', 'shapes', event => openShapeMenu(event.currentTarget), {className: 'has-flyout'});
    shapeTool.setAttribute('aria-haspopup', 'menu');
    // 插入摘录：有来源（收藏、伴读的划线与笔记）时才出现。
    const excerptTool = toolButton('插入摘录', 'excerpt', event => openExcerptPicker(event.currentTarget), {keepFocus: true});
    excerptTool.hidden = true;
    const insertTools = {
        text: toolButton('文本框', 'text', () => addElement('text')), image: toolButton('图片框', 'image', () => addElement('image')),
        avatar: toolButton('头像框', 'avatar', addAvatarFrame), line: toolButton('线条', 'line', () => addElement('line')),
        shape: shapeTool, dialog: dialogueButton, annot: annotButton,
    };
    insertGroup.append(insertTools.text, insertTools.image, insertTools.avatar, insertTools.line, shapeTool, excerptTool, dialogueButton, annotButton);
    const toolControls = {select: selectTool, multi: multiTool, hand: handTool, brush: brushTool, ...insertTools};
    for (const control of Object.values(insertTools)) control.classList.add('qm-xs-tool');
    tools.append(selectTool, autoPickToggle, multiTool, handTool, brushTool, make('i', 'qm-xs-sep'), insertGroup);
    const panel = make('aside', 'qm-xs-panel'), panelHead = make('div', 'qm-xs-panel-head'), tabList = make('div', 'qm-xs-tabs');
    tabList.setAttribute('role', 'tablist');
    // 手机上属性／图层是可收起的抽屉：再点一下已选的页签就收起，收起时点任一页签展开。
    const tabButton = (key, label) => {
        const node = make('button', 'qm-xs-tab', label); node.type = 'button';
        node.setAttribute('role', 'tab'); node.dataset.tab = key;
        node.addEventListener('click', () => {
            if (isNarrow() && panelTab === key && !panel.classList.contains('is-collapsed')) { setCollapsed(true); return; }
            showTab(key, true);
        });
        return node;
    };
    const propsTab = tabButton('props', '属性'), layersTab = tabButton('layers', '图层');
    tabList.append(propsTab, layersTab);
    const panelBody = make('div', 'qm-xs-panel-body'), layersBody = make('div', 'qm-xs-panel-body qm-xs-layers');
    panelBody.setAttribute('role', 'tabpanel'); layersBody.setAttribute('role', 'tabpanel');
    // 页签栏右边：删除本页，层级（置顶、上移、下移、置底，对选中的元素），手机上再加收起抽屉。
    const arrangeBar = make('div', 'qm-xs-arrange');
    const arrangeButtons = [['top', '置于顶层', 'top'], ['up', '上移一层', 'up'], ['down', '下移一层', 'down'], ['bottom', '置于底层', 'bottom']]
        .map(([where, label, name]) => button(label, name, () => arrange(where)));
    arrangeBar.append(deletePageButton, ...arrangeButtons);
    const setCollapsed = on => { panel.classList.toggle('is-collapsed', on); collapseButton.setAttribute('aria-expanded', String(!on)); requestAnimationFrame(fit); };
    const collapseButton = button('收起', 'chevron', () => setCollapsed(!panel.classList.contains('is-collapsed')), {className: 'qm-xs-collapse'});
    collapseButton.setAttribute('aria-expanded', 'true');
    panelHead.append(tabList, arrangeBar, collapseButton); panel.append(panelHead, panelBody, layersBody);
    const strip = make('nav', 'qm-xs-pages'); strip.setAttribute('aria-label', '页面');
    const pop = make('div', 'qm-xs-pop'); pop.hidden = true;
    const editor = make('section', 'qm-xs-tpl-editor'); editor.hidden = true;
    const imageInput = make('input'); imageInput.type = 'file'; imageInput.accept = 'image/*'; imageInput.hidden = true;
    const templateInput = make('input'); templateInput.type = 'file'; templateInput.accept = '.json,.html,.htm,.txt,application/json,text/html,text/plain'; templateInput.hidden = true;
    const maskInput = make('input'); maskInput.type = 'file'; maskInput.accept = 'image/*'; maskInput.hidden = true;
    const brushInput = make('input'); brushInput.type = 'file'; brushInput.accept = '.brush,.brushset'; brushInput.multiple = true; brushInput.hidden = true;
    dialog.append(top, tools, stageWrap, panel, strip, pop, editor, imageInput, templateInput, maskInput, brushInput);
    // 编辑页里的按键与输入不传给 ST（免得触发 ST 的快捷键）。
    for (const type of ['keyup', 'keypress', 'beforeinput', 'input', 'change', 'paste', 'cut', 'copy', 'click', 'wheel']) dialog.addEventListener(type, event => event.stopPropagation());
    // ── 状态、撤销与保存 ──────────────────────────────────────────────────
    const current = () => { if (disposed) return false; try { return isCurrent() === true; } catch { return false; } };
    const readSettings = () => { try { return normalizeStudioSettings(settings?.read?.()); } catch { return normalizeStudioSettings(null); } };
    function writeSettings(mutate) {
        const next = readSettings();
        if (mutate(next) === false) return false;
        try { settings?.write?.(next); return true; } catch (error) { console.warn('[千幕] 书摘设置未保存', error); setStatus('设置未能保存'); return false; }
    }
    // 状态栏平时显示这份稿的版式名（模板名或方案名；改过版式后名字后面多一个小圆点）；临时消息过几秒退回版式名。
    function setStatus(text, sticky = false) {
        statusMessage = text || '';
        clearTimeout(statusTimer);
        if (text && !sticky) statusTimer = setTimeout(() => { if (statusMessage === text) { statusMessage = ''; paintStatus(); } }, 4000);
        paintStatus();
    }
    function paintStatus() {
        const text = statusMessage || (doc ? doc.name || '未命名' : '');
        const marked = !statusMessage && !!doc?.name && doc.modified === true;
        if (statusText.textContent !== text) statusText.textContent = text;
        const title = marked ? `${text}（已改动）` : text;
        if (status.title !== title) status.title = title;
        status.classList.toggle('is-modified', marked);
    }
    const snapshot = () => JSON.stringify(doc);
    function remember(key = '') {
        const now = Date.now();
        if (key && key === lastKey && now - lastAt < 900) { lastAt = now; return; }
        pushHistory(snapshot()); lastKey = key; lastAt = now;
    }
    function pushHistory(value) { history.push(value); if (history.length > 50) history.shift(); future = []; lastKey = ''; }
    // keepName：只改了文字内容（或换模板、方案时由它们自己定名、锁定），不算改版式；其余改动都记为改过版式（名字留着，加改动标记）。
    function changed({keepName = false} = {}) {
        if (doc && !keepName) { doc.modified = true; sessionEdits = true; }
        dirtyLast = true; scheduleSave(); updateTop(); paintStatus();
    }
    // paint：不重排时只重画受影响的部分——{element: id} 或 {elements: [id…]} 只换这几个框（restyle 时连框也不换，只改它的行内样式），
    // 'paper' 只改纸色、文字色、杂色与背景透明度。
    function change(mutate, {key = '', reflow = true, keepName = false, paint = null} = {}) {
        if (!doc || exportJob) return Promise.resolve();
        remember(key); mutate(doc); changed({keepName});
        if (reflow) return relayout();
        scheduleLongFit();
        if (paint === 'paper') { paintPaper(); scheduleThumbs(); }
        else if (paint === 'none') { /* 只改了名字之类，画面不变 */ }
        else if (paint?.element || paint?.elements) {
            const ids = paint.elements || [paint.element], page = pageOf(ids[0]);
            const elements = ids.map(findElement).filter(Boolean);
            if (page === currentPage() && elements.every(element => nodeOf(element.id))) {
                for (const element of elements) { if (paint.restyle) restyleNode(element); else refreshNode(element); }
                renderOverlay(); positionMini();
            } else if (page === currentPage()) renderStage();
            requestFx(elements, page);
            scheduleThumbs(page?.id);
        } else { renderStage(); scheduleThumbs(); }
        return Promise.resolve();
    }
    const findIn = (value, id) => {
        for (const page of value?.pages || []) { const element = page.elements.find(item => item.id === id); if (element) return element; }
        return null;
    };
    const findElement = id => findIn(doc, id);
    const pageOf = id => doc?.pages.find(page => page.elements.some(item => item.id === id)) || null;
    // 会改变正文分页的元素：正文框（改大小、改字的样式；只是挪动不影响分页）。
    const flowAffected = ids => ids.some(id => findElement(id)?.kind === 'body');
    const edit = (id, mutate, options = {}) => change(value => { const element = findIn(value, id); if (element) mutate(element); },
        {reflow: flowAffected([id]), paint: {element: id}, ...options});
    // 长图页：挪动、缩放、改样式以后页高要跟着重算（不重排正文的改动也一样）；稍等一下再排，改字、拖动时不排（会换掉画面里的框）。
    let longTimer = null;
    function scheduleLongFit() {
        if (doc?.ratio !== 'long') return;
        clearTimeout(longTimer);
        longTimer = setTimeout(() => {
            longTimer = null;
            if (doc?.ratio !== 'long') return;
            if (editing || drag || gesture || cropping) { scheduleLongFit(); return; }
            void relayout();
        }, 260);
    }
    function restore(value) {
        doc = JSON.parse(value); lastKey = ''; cropping = null;
        const page = currentPage();
        picks = picks.filter(id => page?.elements.some(item => item.id === id)); selected = picks.at(-1) ?? null;
        changed({keepName: true}); void relayout().then(() => { renderPanel(); renderMini(); renderLayers(); });
    }
    function undo() { if (!history.length || exportJob) return; commitEditing(); future.push(snapshot()); const value = history.pop(); restore(value); }
    function redo() { if (!future.length || exportJob) return; commitEditing(); history.push(snapshot()); restore(future.pop()); }
    function scheduleSave() {
        clearTimeout(saveTimer); saveTimer = setTimeout(flushSave, 600);
        clearTimeout(lastTimer); lastTimer = setTimeout(flushLast, 2500);
    }
    function flushSave() {
        clearTimeout(saveTimer); saveTimer = null;
        if (!doc || !content || content.transient || !store) return;
        void store.saveDraft(content.key, {stamp: content.stamp, doc: structuredClone(doc)}).catch(error => { console.warn('[千幕] 书摘成图稿未保存', error); setStatus('成图稿未能存到本机'); });
    }
    // 「上次的设置」：下次打开别的收藏时照这份版式起稿。
    function flushLast() {
        clearTimeout(lastTimer); lastTimer = null;
        if (!doc || !dirtyLast) return;
        dirtyLast = false;
        writeSettings(state => { state[content?.scope === 'reader' ? 'lastReader' : 'last'] = schemeFromDoc(doc); });
    }
    function updateTop() {
        undoButton.disabled = !history.length || !!exportJob; redoButton.disabled = !future.length || !!exportJob;
        deletePageButton.disabled = !doc || doc.pages.length <= 1 || !!exportJob;
        syncArrange();
        const busy = !!exportJob;
        if (exportShown === busy) return;
        exportShown = busy;
        const label = busy ? '停止导出' : '导出图片';
        exportButton.title = label; exportButton.setAttribute('aria-label', label);
        exportButton.querySelector('.qm-xs-icon').replaceWith(icon(busy ? 'stop' : 'download'));
        dialog.classList.toggle('is-busy', busy);
    }

    // ── 字体与图片 ────────────────────────────────────────────────────────
    function fontIds() {
        const ids = new Set();
        for (const layoutItem of [...doc.pages, doc.restLayout]) for (const element of layoutItem.elements) {
            const font = element.props?.font;
            if (font && !FONT_STACKS[font]) ids.add(font);
            for (const run of element.spans || []) if (run.font && !FONT_STACKS[run.font]) ids.add(run.font);
        }
        return ids;
    }
    async function ensureFonts() {
        if (!fontProvider) return;
        const pending = [...fontIds()].filter(id => !families.has(id) && !fontFailed.has(id));
        await Promise.all(pending.map(async id => {
            let family = null;
            try { family = await fontProvider.family(id); } catch { family = null; }
            if (family) { families.set(id, family); return; }
            fontFailed.add(id);
            setStatus(`${fontList.find(font => font.id === id)?.name || '所选字体'}在这台设备上不可用`);
        }));
    }
    // 插图用 blob 地址；蒙版形状用 data: 地址（羽化时蒙版要放进 SVG 图里，那里读不到 blob 地址）。
    async function ensureImages() {
        const masks = new Set(maskIdsOf(doc));
        const ids = [...new Set(imageIdsOf(doc))].filter(id => !imageUrls.has(id));
        await Promise.all(ids.map(async id => {
            try {
                // 显示前按文件头重新封成位图类型（备份包恢复的图类型不可信）
                const blob = await safeImageBlob((await store.getImage(id))?.blob);
                imageUrls.set(id, blob ? masks.has(id) ? await blobToDataUrl(blob) : URL.createObjectURL(blob) : '');
                if (blob && !masks.has(id) && !animInfo.has(id)) await noteAnimation(id, blob);
            } catch (error) { console.warn('[千幕] 书摘图片读不出', id, error); imageUrls.set(id, ''); }
        }));
    }
    async function noteAnimation(id, blob) {
        try { animInfo.set(id, await readAnimation(blob)); }
        catch (error) { console.warn('[千幕] 书摘成图：认不出这张图是不是动图，按静图处理', id, error); animInfo.set(id, null); }
        return animInfo.get(id);
    }
    // 导出、取色、效果用的图（data: 地址）：动图取第一帧，画面确定。
    async function exportImageData(id) {
        const blob = await safeImageBlob((await store.getImage(id))?.blob);
        if (!blob) return '';
        const info = animInfo.has(id) ? animInfo.get(id) : await noteAnimation(id, blob);
        return exportImageUrl(blob, info, document);
    }
    // ── 绑定：文本框按出处取字段，头像框与背景图取绑定的头像 ──
    // 头像取回来存进本机成图图片（同一张头像总是同一个号），这次打开期间每张只取一次；取不到时图框是空的。
    const avatarJobs = new Map();
    let personaFile = null;
    function avatarImage(target) {
        const id = avatarImageId(target);
        if (!avatarJobs.has(id)) avatarJobs.set(id, (async () => {
            const blob = await avatars.image(target);
            if (!blob || !store) return null;
            const prepared = await prepareImage(blob, {document});
            await store.putImage(id, prepared.blob, prepared.w, prepared.h);
            return {id, w: prepared.w, h: prepared.h};
        })().catch(error => { console.warn('[千幕] 书摘成图：绑定的头像没取到', target, error); return null; }));
        return avatarJobs.get(id);
    }
    async function syncBindings() {
        const value = doc;
        if (!value) return;
        refreshTextBindings(value);
        const frames = [...value.pages, value.restLayout].flatMap(layout => layout.elements).filter(element => element.kind === 'image' && element.bind);
        if (!frames.length) return;
        if (personaFile === null && frames.some(element => element.bind?.avatar === 'user')) {
            try { personaFile = (await avatars.persona())?.file || ''; }
            catch (error) { console.warn('[千幕] 书摘成图：读不到当前人设', error); personaFile = ''; }
        }
        const context = {origins: originsOf(value), main: content?.origin || null, persona: personaFile || '', charFile: origin => avatars.charFile(origin)};
        const resolve = bind => { const target = avatarTarget(bind, context); return target ? avatarImage(target) : Promise.resolve(null); };
        await Promise.all([...frames.map(async element => {
            const got = await resolve(element.bind);
            if (doc !== value) return;
            element.image = got ? {cx: 0.5, cy: 0.5, zoom: 1, ...element.image, id: got.id, w: got.w, h: got.h} : null;
        })]);
    }
    const grainTile = (paper, size) => grainTiles.get(paper, size);
    const editorContext = () => ({families, imageSrc: id => imageUrls.get(id) || '', grainTile});
    // ── 图层效果：单独画图层（与导出同一画法）→ 算效果 → 放回图层的框里；按（图层内容, 效果参数）缓存 ──
    // 画面、缩略图、预览用的现成效果图：正在改字、取景的图层照原样显示。
    const WORDED_KINDS = new Set(['text', 'body', 'dialog', 'annot']);
    const fxView = {get: id => id === fxPaused || id === editing?.id || id === cropping || !hasEffects(findElement(id)) ? undefined : layerFx.get(id)};
    const stageContext = () => ({...editorContext(), fx: fxView, shareFx: true});
    const cssIdOf = css => { if (cssStamp.css !== css) cssStamp = {css, id: cssStamp.id + 1}; return cssStamp.id; };
    // 字体库的字体：单独画图层时与导出一样内嵌进 SVG 图（只带这个图层用到的字）；字体文件这次打开期间只取一次。
    const fontFetch = (url, options) => {
        if (!fxFontFiles.has(url)) fxFontFiles.set(url, view.fetch(url, options).then(response => { if (!response.ok) throw new Error(`字体文件 ${response.status}`); return response.blob(); }));
        const job = fxFontFiles.get(url);
        job.catch(() => fxFontFiles.delete(url));
        return job.then(blob => ({ok: true, blob: async () => blob}), error => { console.warn('[千幕] 书摘成图：图层效果要的字体文件没取到', url, error); return {ok: false}; });
    };
    const layerText = (element, info) => element.kind === 'text' ? element.text : element.kind === 'body' && info?.slices?.[element.id]
        ? doc.body.slice(info.slices[element.id].start, info.slices[element.id].end) : element.kind === 'dialog' ? element.lines.map(line => `${line.name}${line.text}`).join('') : element.kind === 'annot' ? element.notes.map(item => `${item.quote}${item.note}`).join('') : '';
    async function soloFonts(element, info) {
        const font = element.props?.font;
        if (!font || FONT_STACKS[font] || !families.has(font) || !fontProvider?.faces) return {families: new Map(), css: ''};
        const key = `${font}\u0000${layerText(element, info)}`;
        if (!fxFonts.has(key)) {
            if (fxFonts.size > 40) fxFonts.delete(fxFonts.keys().next().value);
            fxFonts.set(key, embedFonts(new Map([[font, layerText(element, info)]]), {faces: id => fontProvider.faces(id), fetch: fontFetch})
                .catch(error => { console.warn('[千幕] 书摘成图：图层效果的字体没内嵌上', font, error); fxFonts.delete(key); return {families: new Map(), css: ''}; }));
        }
        return fxFonts.get(key);
    }
    async function soloImage(id) {
        if (!id || fxData.has(id)) return;
        const ready = imageUrls.get(id);
        if (ready?.startsWith('data:')) { fxData.set(id, ready); return; }
        try { fxData.set(id, store ? await exportImageData(id) : ''); }
        catch (error) { console.warn('[千幕] 书摘成图：图层效果要的图读不出', id, error); fxData.set(id, ''); }
    }
    async function prepareSolo(element, value, info) {
        const ids = [element.image?.id, element.shape?.mask?.id, ...(WORDED_KINDS.has(element.kind) ? redactImageIds(value.redact) : [])].filter(Boolean);
        await Promise.all([...ids.map(soloImage), WORDED_KINDS.has(element.kind) ? prepareRedaction(value, view) : null, element.kind === 'ink' ? prepareInk() : null]);
        const embedded = await soloFonts(element, info);
        return {ctx: {families: embedded.families, imageSrc: id => fxData.get(id) || ''},
            css: `${embedded.css}\n${BASE_CSS}\n${value.template.css}`, key: `${cssIdOf(value.template.css)}|${embedded.css.length}|${ids.map(id => fxData.get(id) ? 1 : 0).join('')}`};
    }
    // 某个图层的效果图换了：当前页上就换掉它的框；别的页只重画缩略图；预览开着时跟着换。
    function onFxReady(id) {
        if (!doc || id === editing?.id) return;
        const element = findElement(id), page = pageOf(id);
        if (!element) return;
        if (page === currentPage() && nodeOf(id)) refreshNode(element);
        scheduleThumbs(page?.id);
        if (preview && doc.pages[preview.index] === page) renderPreview();
    }
    const layerFx = createLayerFx({document, prepare: prepareSolo, onReady: onFxReady});
    // 这些图层（或某一页上所有有效果的图层）的效果图跟上现在的样子。
    function requestFx(elements, page = currentPage()) {
        if (!doc || !page) return;
        const info = layoutFor(page);
        for (const element of elements || page.elements) {
            if (hasEffects(element)) layerFx.request(doc, element, info, {draft: fxDraft.has(element.id)});
            else if (layerFx.get(element.id)) layerFx.drop(element.id);
        }
    }
    // ── 排版与画面 ────────────────────────────────────────────────────────
    function measurerFor(value) {
        const css = value.template.css;
        if (measurer && measurerCss === css) return;
        measurer?.dispose(); measurer = createMeasurer(document, css); measurerCss = css;
    }
    async function relayout() {
        if (!doc) return;
        const token = ++relayoutToken;
        await syncBindings();
        if (token !== relayoutToken || !doc) return;
        await Promise.all([ensureFonts(), ensureImages()]);
        if (token !== relayoutToken || !doc) return;
        measurerFor(doc);
        try {
            // 字体刚注册时可能还在解码：等它就绪再量，免得按后备字体分页。
            await document.fonts?.ready;
            if (token !== relayoutToken || !doc) return;
            layout = layoutDoc(doc, {measurer, ctx: editorContext(), makePage: () => makeContinuationPage(doc), hints: layoutHints});
        } catch (error) { console.warn('[千幕] 书摘排版失败', error); setStatus('排版失败，请重试'); }
        pageIndex = clamp(pageIndex, 0, doc.pages.length - 1);
        renderStage(); scheduleThumbs();
        // 长图页排版时框的高与下面元素的位置会变：属性页里的位置一栏跟上。
        if (doc.ratio === 'long') renderPanelGeometry();
    }
    const currentPage = () => doc?.pages[pageIndex] || null;
    const layoutFor = page => layout.pages.find(item => item.id === page?.id) || {h: pageHeight(doc), slices: {}, breakBefore: -1};
    const currentLayout = () => layoutFor(currentPage());
    function nodeOf(id) { return pageNode?.querySelector(`[data-id="${CSS.escape(id)}"]`) || null; }
    function renderStage() {
        if (!doc) return;
        const page = currentPage(), info = currentLayout();
        const pruned = picks.length > 0 && !picks.every(id => page?.elements.some(item => item.id === id));
        if (pruned) { picks = picks.filter(id => page?.elements.some(item => item.id === id)); selected = picks.at(-1) ?? null; syncArrange(); }
        const style = make('style'); style.textContent = `${BASE_CSS}\n${doc.template.css}\n${EDITOR_CSS}`;
        pageNode = buildPage(document, doc, page, info, stageContext());
        shadow.replaceChildren(style, pageNode);
        pageH = info.h;
        canvas.style.height = overlay.style.height = veil.style.height = `${pageH}px`;
        paintPageShape();
        requestFx(null, page);
        if (cropping) nodeOf(cropping)?.classList.add('qm-cropping');
        fit(); renderOverlay(); renderMini(); renderLayers();
        if (pruned) renderPanel();
        if (preview) renderPreview();
    }
    // 纸色、文字色、杂色、背景透明度：只改页面根节点与杂色层，不重建整页。
    function paintPaper() {
        if (!pageNode) { renderStage(); return; }
        pageNode.setAttribute('style', pageStyle(doc, pageH));
        const old = pageNode.querySelector(':scope > .qm-grain'), next = buildGrain(document, doc, editorContext(), pageH);
        if (old && next) old.setAttribute('style', next.getAttribute('style'));
        else if (old) old.remove();
        else if (next) { const below = [...pageNode.querySelectorAll(':scope > .qm-paper, :scope > .qm-el.is-bgbase')].at(-1); if (below) below.after(next); else pageNode.prepend(next); }
    }
    // 页面形状：纸外与形状外一样蒙一层纱（编辑页不裁，挪出去的部分照样看得见），形状外透出棋盘格（导出的图那里是透明的）。
    function paintPageShape() {
        const url = doc?.pageShape ? pageMaskUrl(doc, pageH, id => imageUrls.get(id) || '') : '';
        sheet.classList.toggle('is-shaped', !!url);
        if (url) veilCut.style.setProperty('--qm-shape', `url("${url.replace(/["\\\n]/g, '')}")`); else veilCut.style.removeProperty('--qm-shape');
    }
    // 台面：纸的四周各留差不多一个画面宽的空白，所以无论放没放大都能把纸拖开，最多拖到只剩 BOARD_KEEP 露在画面里；
    // 台面以外的裁掉（滚动范围不跟着挪到很远的元素变大）。margins 是纸在台面里离左上的距离（屏幕像素）。
    // home：适应窗口时画面该在的滚动位置；画面不在那儿（拖开了、放大了）时排版台带 is-off-fit（手机上这时才显示「适应窗口」）。
    const BOARD_KEEP = 72;
    let margins = null, home = null;
    function syncFitState() {
        const off = !!home && (zoom !== 0 || Math.abs(stage.scrollLeft - home.left) > 4 || Math.abs(stage.scrollTop - home.top) > 4);
        dialog.classList.toggle('is-off-fit', off);
    }
    function fit() {
        if (!doc) return;
        const pad = isNarrow() ? 12 : 20, viewW = stage.clientWidth, viewH = stage.clientHeight;
        const width = viewW - pad * 2, height = viewH - pad * 2;
        if (width <= 0 || height <= 0) return;
        // 画面中心正对着纸上的哪一点（按上一次的画面大小算）：换比例、换台面、画面变大变小以后把它放回中心（拖开的画面不因重画而跳回去）。
        const held = margins && !recenter ? {x: (stage.scrollLeft + margins.viewW / 2 - margins.x) / scale, y: (stage.scrollTop + margins.viewH / 2 - margins.y) / scale} : null;
        // 长图按宽度铺开再上下滚动；一般页面整页放进窗口。
        const tall = pageH / PAGE_WIDTH > 2.4;
        scale = clamp(zoom || Math.min(width / PAGE_WIDTH, tall ? Infinity : height / pageH), 0.06, 3);
        const sheetW = PAGE_WIDTH * scale, sheetH = pageH * scale;
        margins = {x: Math.max(pad, viewW - BOARD_KEEP), y: Math.max(pad, viewH - BOARD_KEEP), viewW, viewH};
        canvas.style.transform = `scale(${scale})`;
        sheet.style.width = `${sheetW}px`; sheet.style.height = `${sheetH}px`;
        board.style.padding = `${margins.y}px ${margins.x}px`;
        board.style.width = `${sheetW + margins.x * 2}px`; board.style.height = `${sheetH + margins.y * 2}px`;
        sheet.style.setProperty('--s', String(scale));
        home = {left: margins.x + sheetW / 2 - viewW / 2, top: sheetH + pad * 2 > viewH ? margins.y - pad : margins.y + sheetH / 2 - viewH / 2};
        let left, topAt;
        if (held) { left = margins.x + held.x * scale - viewW / 2; topAt = margins.y + held.y * scale - viewH / 2; }
        else {
            // 放回中间：横向居中；纸比画面高时顶端对齐（留出边距），否则纵向也居中。
            recenter = false;
            ({left, top: topAt} = home);
        }
        if (Math.abs(stage.scrollLeft - left) > 0.5) stage.scrollLeft = left;
        if (Math.abs(stage.scrollTop - topAt) > 0.5) stage.scrollTop = topAt;
        sheetOffset = null;
        positionMini(); syncFitState();
    }
    // 缩放画面：at（屏幕坐标）下的那一点留在原处；不给就以画面中心为准。
    function zoomBy(factor, at = null) {
        const before = canvas.getBoundingClientRect(), frame = stage.getBoundingClientRect();
        const anchor = at || {x: frame.left + stage.clientWidth / 2, y: frame.top + stage.clientHeight / 2};
        const p = {x: (anchor.x - before.left) / scale, y: (anchor.y - before.top) / scale};
        zoom = clamp((zoom || scale) * factor, 0.08, 3); fit();
        const after = canvas.getBoundingClientRect();
        stage.scrollLeft += after.left + p.x * scale - anchor.x; stage.scrollTop += after.top + p.y * scale - anchor.y;
    }
    const renderedBox = element => ({x: element.x, y: element.y, w: element.w, h: element.h});
    // 旋转角（线条没有，靠两端定方向）；转过的元素在页面上占的外接框。
    const turnOf = element => element?.kind === 'line' ? 0 : element?.props?.rotate || 0;
    const visualBox = element => rotatedBounds(renderedBox(element), turnOf(element));
    // 选框、手柄与参考线的节点重复使用：拖动时只改位置，不反复增删（增删节点会惊动宿主页对整页的监听）。
    function overlayNode(key, className) {
        let node = overlayNodes.get(key);
        if (!node) { node = make('div', className); overlayNodes.set(key, node); }
        else if (node.className !== className) node.className = className;
        return node;
    }
    function handleNode(name, x, y) {
        const node = overlayNode(`h:${name}`, `qm-xs-handle is-${name}`);
        node.dataset.handle = name; node.style.left = `${x}px`; node.style.top = `${y}px`;
        return node;
    }
    const pickedElements = () => picks.map(findElement).filter(Boolean);
    const isMulti = () => picks.length > 1;
    // 图层锁只有一把：锁住时位置与样式都锁（lock.pos 与 lock.style 一起设）。旧稿只锁了其中一样的，也当作锁住。
    const isLocked = element => element?.lock?.pos === true || element?.lock?.style === true;
    const posLocked = isLocked, styleLocked = isLocked;
    // 一组框（转过的按外接框）的外接矩形。
    function boundsOf(elements) {
        if (!elements.length) return null;
        let left = Infinity, topAt = Infinity, right = -Infinity, bottom = -Infinity;
        for (const element of elements) {
            const box = visualBox(element);
            left = Math.min(left, box.x); topAt = Math.min(topAt, box.y); right = Math.max(right, box.x + box.w); bottom = Math.max(bottom, box.y + box.h);
        }
        return {x: left, y: topAt, w: right - left, h: bottom - topAt};
    }
    const selectionBox = () => boundsOf(pickedElements());
    const frameStyle = (box, turn = 0) => `left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px${turn ? `;transform:rotate(${turn}deg)` : ''}`;
    const HANDLE_SPOTS = {nw: [0, 0], n: [.5, 0], ne: [1, 0], e: [1, .5], se: [1, 1], s: [.5, 1], sw: [0, 1], w: [0, .5]};
    // 手柄在转过的框上的位置；光标按转过后的方向挑四种缩放光标之一。旋转手柄在上边中点再往上一段（不随缩放变长）。
    const RESIZE_CURSORS = ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'];
    const ROTATE_REACH = 26;
    function spotAt(box, turn, fx, fy, lift = 0) {
        const [dx, dy] = rotatePoint([box.w * (fx - 0.5), box.h * (fy - 0.5) - lift], turn);
        return {x: box.x + box.w / 2 + dx, y: box.y + box.h / 2 + dy};
    }
    function boxHandles(box, turn, rotatable) {
        const parts = Object.entries(HANDLE_SPOTS).map(([name, [fx, fy]]) => {
            const at = spotAt(box, turn, fx, fy), node = handleNode(name, at.x, at.y);
            const angle = Math.atan2(fy - 0.5, fx - 0.5) * 180 / Math.PI + 90 + turn;
            node.style.cursor = RESIZE_CURSORS[((Math.round(angle / 45) % 4) + 4) % 4];
            return node;
        });
        if (rotatable) { const at = spotAt(box, turn, 0.5, 0, ROTATE_REACH / scale); parts.push(handleNode('rot', at.x, at.y)); }
        return parts;
    }
    function overlayParts() {
        const parts = guides.map((guide, index) => {
            const line = overlayNode(`g:${index}`, `qm-xs-guide is-${guide.axis}`);
            line.style.left = guide.axis === 'x' ? `${guide.at}px` : ''; line.style.top = guide.axis === 'x' ? '' : `${guide.at}px`;
            return line;
        });
        const elements = pickedElements();
        if (!elements.length || pageOf(elements[0].id) !== currentPage()) return parts;
        if (elements.length > 1) {
            // 多选：每个元素一个细框，可移动的那几个外面一个组框带八个手柄（整组缩放）。
            for (const element of elements) {
                const frame = overlayNode(`m:${element.id}`, `qm-xs-sel is-member${posLocked(element) ? ' is-locked' : ''}${element.hidden ? ' is-hidden' : ''}`);
                frame.style.cssText = frameStyle(renderedBox(element), turnOf(element));
                parts.push(frame);
            }
            const movable = elements.filter(element => !posLocked(element)), box = boundsOf(movable);
            if (!box || editing) return parts;
            const group = overlayNode('group', 'qm-xs-sel is-group');
            group.style.cssText = frameStyle(box);
            parts.push(group);
            parts.push(...boxHandles(box, 0, false));
            return parts;
        }
        const element = elements[0], box = renderedBox(element), locked = posLocked(element);
        if (element.kind === 'line' && !locked && !element.hidden) {
            // 线条：只有两端的圆点（拖着改角度与长短），不画外框（用户 2026-12-01）。改字（编辑）时也不出手柄。
            if (editing) return parts;
            const [y1, y2] = element.dir === -1 ? [box.y + box.h, box.y] : [box.y, box.y + box.h];
            parts.push(handleNode('a', box.x, y1), handleNode('b', box.x + box.w, y2));
            return parts;
        }
        const handles = !(editing || cropping || locked), turn = turnOf(element);
        const frame = overlayNode('sel', `qm-xs-sel${locked ? ' is-locked' : ''}${element.hidden ? ' is-hidden' : ''}${handles ? ' has-rot' : ''}`);
        frame.style.cssText = frameStyle(box, turn);
        parts.push(frame);
        if (!handles) return parts;
        parts.push(...boxHandles(box, turn, true));
        return parts;
    }
    function renderOverlay() {
        const parts = overlayParts(), now = overlay.children;
        if (parts.length !== now.length || parts.some((node, index) => now[index] !== node)) {
            overlay.replaceChildren(...parts);
            // 多选的细框按元素记着，用不上的丢掉。
            const used = new Set(parts);
            for (const [key, node] of overlayNodes) if (key.startsWith('m:') && !used.has(node)) overlayNodes.delete(key);
        }
    }
    // 选中元素上方的小工具条（不随页面缩放）。
    function renderMini() {
        const element = selected && findElement(selected);
        const multi = isMulti();
        const key = element && !exportJob && tool !== 'brush' && pageOf(selected) === currentPage()
            ? multi ? `multi|${picks.length}` : [element.id, element.kind, !!element.image, !!element.bind, editing?.id, cropping].join('|') : '';
        // 工具条内容只随选中、编辑、裁切变；没变时只挪位置。
        if (key === miniKey && (key ? !mini.hidden : mini.hidden)) { positionMini(); return; }
        miniKey = key; miniSize = null;
        mini.replaceChildren();
        if (!key) { mini.hidden = true; return; }
        const items = [];
        if (multi) {
            items.push(button('层级', 'layers', event => openLayerMenu(event.currentTarget)), button('复制', 'copy', duplicate), button('删除', 'trash', removeSelected));
        } else if (editing) {
            if (element.kind === 'body') items.push(button('在此分页', 'breakpage', insertBreak, {keepFocus: true, text: '分页'}));
            if (element.kind === 'text' && hasSources()) items.push(button('插入摘录', 'excerpt', event => openExcerptPicker(event.currentTarget), {keepFocus: true}));
            items.push(button('完成', 'check', () => commitEditing(), {keepFocus: true}));
        } else {
            if (EDITABLE.has(element.kind)) items.push(button('编辑文字', 'edit', () => startEdit(element.id)));
            if (element.kind === 'text' && hasSources()) items.push(button('插入摘录', 'excerpt', event => openExcerptPicker(event.currentTarget)));
            if (element.kind === 'dialog') items.push(button('选择对话', 'talk', event => openDialoguePicker(event.currentTarget, element.id)));
            if (element.kind === 'annot') items.push(button('选择批注', 'annot', event => openAnnotPicker(event.currentTarget, element.id)));
            if (element.kind === 'image') {
                items.push(button(element.image || element.bind ? '换图' : '选图', 'image', event => openImageSourceMenu(event.currentTarget, element.id)));
                if (element.image) items.push(button(cropping ? '完成裁切' : '裁切', cropping ? 'check' : 'crop', () => toggleCrop(element.id)));
            }
            items.push(button('层级', 'layers', event => openLayerMenu(event.currentTarget)), button('复制', 'copy', duplicate), button('删除', 'trash', removeSelected));
        }
        mini.append(...items); mini.hidden = false;
        positionMini();
    }
    // 工具条尺寸与画纸位置记一次，拖动时不再每步强制浏览器重新排版去读。
    function positionMini() {
        const box = !mini.hidden && selectionBox();
        if (!box) return;
        miniSize ??= {width: mini.offsetWidth || 160, height: mini.offsetHeight || 36};
        // 纸在画面里的位置（随滚动变；滚动、重排时清掉重量）。
        if (!sheetOffset) { const a = sheet.getBoundingClientRect(), b = stage.getBoundingClientRect(); sheetOffset = {left: a.left - b.left, top: a.top - b.top, width: stage.clientWidth}; }
        const {width, height} = miniSize;
        // 有旋转手柄时让开它（手柄在框外一截，转过以后可能朝上也可能朝下）。
        const gap = 10 + (overlay.querySelector('.qm-xs-handle.is-rot') ? ROTATE_REACH + 10 : 0);
        let left = (box.x + box.w / 2) * scale - width / 2, topAt = box.y * scale - height - gap;
        if (topAt < -sheetOffset.top + 4) topAt = (box.y + box.h) * scale + gap;
        left = clamp(left, -sheetOffset.left + 4, Math.max(-sheetOffset.left + 4, -sheetOffset.left + sheetOffset.width - width - 4));
        mini.style.left = `${left}px`; mini.style.top = `${topAt}px`;
    }
    // ── 拖动、缩放、端点、取景 ────────────────────────────────────────────
    function point(event) { const rect = canvas.getBoundingClientRect(); return {x: (event.clientX - rect.left) / scale, y: (event.clientY - rect.top) / scale}; }
    function hit(event) {
        for (const node of event.composedPath()) {
            if (node === pageNode || node === canvas) break;
            if (node?.classList?.contains?.('qm-el') && node.dataset?.id) return node.dataset.id;
        }
        return null;
    }
    // 「自动选择图层」关着（默认）时，选择工具下已经选中了图层：点按只认选中的那几层（被别的图层盖着也认），
    // 点到别的图层或空白处不换选中。没选中任何图层时照常点哪层选哪层；多选工具与 Shift 点选不受影响。
    const holdsPick = event => !autoPick && (tool === 'select' || insertTools[tool]) && picks.length > 0 && !(event.shiftKey || event.ctrlKey || event.metaKey);
    function pickHit(event) {
        const top = hit(event);
        if (!holdsPick(event) || top && picks.includes(top)) return top;
        const under = typeof shadow.elementsFromPoint === 'function' ? shadow.elementsFromPoint(event.clientX, event.clientY) : [];
        for (const node of under) { const id = node.closest?.('.qm-el')?.dataset?.id; if (id && picks.includes(id)) return id; }
        return null;
    }
    // 换选中：ids 只留当前页上的；与原来一样就什么都不做。
    function setPicks(ids, inserted = false) {
        const page = currentPage();
        const next = [...new Set(ids)].filter(id => id && page?.elements.some(item => item.id === id));
        if (next.length === picks.length && next.every((id, index) => picks[index] === id)) return;
        if (cropping && !(next.length === 1 && next[0] === cropping)) { const was = cropping; cropping = null; const back = findElement(was); if (back && hasEffects(back)) refreshNode(back); else nodeOf(was)?.classList.remove('qm-cropping'); }
        picks = next; selected = next.at(-1) ?? null;
        // 插入后直接操作新对象。换选或清空时回到选择，连续落笔仍由画笔管理。
        if (inserted) setTool(objectTool(), {refresh: false});
        else if (insertTools[tool]) setTool('select');
        renderOverlay(); renderMini(); renderPanel(); renderLayers(); syncArrange();
    }
    function objectTool() {
        const item = picks.length === 1 && findElement(selected);
        if (!item) return 'select';
        if (item.kind === 'image' && item.bind) return 'avatar';
        if (item.kind === 'rect' || item.kind === 'ellipse') return 'shape';
        return insertTools[item.kind] ? item.kind : 'select';
    }
    function syncArrange() {
        if (insertTools[tool] && tool !== objectTool()) setTool('select');
        const off = !picks.length || !!exportJob;
        for (const node of arrangeButtons) node.disabled = off;
    }
    function select(id) { setPicks(id ? [id] : []); }
    function togglePick(id) { setPicks(picks.includes(id) ? picks.filter(item => item !== id) : [...picks, id]); }
    function setTool(next, {refresh = true, properties = true} = {}) {
        const was = tool;
        tool = next;
        for (const [key, control] of Object.entries(toolControls)) control.setAttribute('aria-pressed', String(tool === key));
        setSpaceHand(false);
        dialog.classList.toggle('is-multi', tool === 'multi'); dialog.classList.toggle('is-hand', tool === 'hand' || spaceHand);
        dialog.classList.toggle('is-brush', tool === 'brush');
        if ((was === 'brush') !== (tool === 'brush')) {
            inkTool.cancel();
            if (tool === 'brush') { commitEditing(); if (cropping) toggleCrop(cropping); if (isMulti()) select(null); }
            if (refresh) { renderPanel(); renderMini(); renderOverlay(); }
        }
        if (properties && (insertTools[tool] || tool === 'brush' || was === 'brush')) {
            showTab('props');
            panelBody.scrollTop = 0;
        }
    }
    // 吸附：box 是正在拖的框（或一组框的外接矩形），对齐页面中线、边缘与其余可见元素的边。
    function snapMove(box, x, y, exclude) {
        const page = currentPage(), threshold = 7 / scale;
        const xs = [0, PAGE_WIDTH / 2, PAGE_WIDTH], ys = [0, pageH / 2, pageH];
        for (const other of page.elements) {
            if (exclude.has(other.id) || other.hidden) continue;
            const b = renderedBox(other);
            xs.push(b.x, b.x + b.w / 2, b.x + b.w); ys.push(b.y, b.y + b.h / 2, b.y + b.h);
        }
        guides = [];
        const best = (edges, targets) => {
            let found = null;
            for (const edge of edges) for (const target of targets) {
                const distance = target - edge;
                if (Math.abs(distance) <= threshold && (!found || Math.abs(distance) < Math.abs(found.distance))) found = {distance, target};
            }
            return found;
        };
        const sx = best([x, x + box.w / 2, x + box.w], xs), sy = best([y, y + box.h / 2, y + box.h], ys);
        if (sx) { x += sx.distance; guides.push({axis: 'x', at: sx.target}); }
        if (sy) { y += sy.distance; guides.push({axis: 'y', at: sy.target}); }
        return {x, y};
    }
    function resizeTo(element, o, handle, dx, dy, keepRatio) {
        let {x, y, w, h} = o;
        if (handle.includes('e')) w = o.w + dx;
        if (handle.includes('s')) h = o.h + dy;
        if (handle.includes('w')) { w = o.w - dx; x = o.x + dx; }
        if (handle.includes('n')) { h = o.h - dy; y = o.y + dy; }
        const min = 12;
        if (w < min) { if (handle.includes('w')) x = o.x + o.w - min; w = min; }
        if (h < min) { if (handle.includes('n')) y = o.y + o.h - min; h = min; }
        if (keepRatio && handle.length === 2 && o.h > 0) {
            const ratio = o.w / o.h;
            if (w / h > ratio) w = h * ratio; else h = w / ratio;
            if (handle.includes('w')) x = o.x + o.w - w;
            if (handle.includes('n')) y = o.y + o.h - h;
        }
        Object.assign(element, {x: round(x), y: round(y), w: round(w), h: round(h)});
    }
    function lineEnds(element) {
        return element.dir === -1 ? [{x: element.x, y: element.y + element.h}, {x: element.x + element.w, y: element.y}]
            : [{x: element.x, y: element.y}, {x: element.x + element.w, y: element.y + element.h}];
    }
    function lineTo(element, o, handle, p, snapAngle) {
        const offset = renderedBox(o).y - o.y, [a, b] = lineEnds(o), fixed = handle === 'a' ? b : a;
        let q = {x: p.x, y: p.y - offset};
        const dx = q.x - fixed.x, dy = q.y - fixed.y, length = Math.hypot(dx, dy);
        if (snapAngle && length) {
            const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
            q = {x: fixed.x + Math.cos(angle) * length, y: fixed.y + Math.sin(angle) * length};
        } else if (Math.abs(dy) < 8 / scale) q.y = fixed.y;
        else if (Math.abs(dx) < 8 / scale) q.x = fixed.x;
        const [p1, p2] = handle === 'a' ? [q, fixed] : [fixed, q];
        element.x = round(Math.min(p1.x, p2.x)); element.y = round(Math.min(p1.y, p2.y));
        element.w = round(Math.abs(p2.x - p1.x)); element.h = round(Math.abs(p2.y - p1.y));
        element.dir = (p2.x - p1.x) * (p2.y - p1.y) < 0 ? -1 : 1;
    }
    function panTo(element, o, dx, dy) {
        const frameH = o.h;
        const before = imageGeometry(o.w, frameH, o.image);
        element.image.cx = clamp(o.image.cx - dx / before.w, -5, 6); element.image.cy = clamp(o.image.cy - dy / before.h, -5, 6);
        const after = imageGeometry(o.w, frameH, element.image);
        element.image.cx = round((o.w / 2 - after.left) / after.w * 1000) / 1000;
        element.image.cy = round((frameH / 2 - after.top) / after.h * 1000) / 1000;
    }
    function refreshNode(element) {
        const node = nodeOf(element.id), page = currentPage();
        if (!node || !page) return;
        const next = buildElement(document, doc, page, element, currentLayout(), stageContext(), zOf(page, element));
        if (cropping === element.id) next.classList.add('qm-cropping');
        node.replaceWith(next);
    }
    // 层级：最下面连着的背景图层画在模板装饰下面（与旧版的背景图一样），其余按先后。
    const zOf = (page, element) => { const index = page.elements.indexOf(element); return page.elements.slice(0, index + 1).every(item => item.bg) ? 0 : index + 1; };
    // 只改样式、不动内容时（字号、颜色、透明度、混合……）：换掉框的行内样式即可，不重建框里的字。
    function restyleNode(element) {
        const node = nodeOf(element.id), page = currentPage();
        if (!node || !page) return;
        // 打码挂在框上的变量（遮罩用的图、墨色）不是框的样式，换样式时留着。
        const keep = [...node.style].filter(isRedactVar).map(name => [name, node.style.getPropertyValue(name)]);
        node.setAttribute('style', elementCss(element, {families, z: zOf(page, element), ink: doc.ink, imageSrc: id => imageUrls.get(id) || '', fxHost: node.classList.contains('qm-fxhost')}));
        for (const [name, value] of keep) node.style.setProperty(name, value);
    }
    // 整组缩放：各元素在组框里的相对位置与大小按组框的伸缩换算（字号不变，与单个框缩放一样）。
    function scaleGroup(origs, from, to) {
        const sx = from.w > 0 ? to.w / from.w : 1, sy = from.h > 0 ? to.h / from.h : 1;
        for (const [id, o] of origs) {
            const element = findElement(id);
            if (!element) continue;
            const min = element.kind === 'line' ? 0 : 4;
            element.x = round(to.x + (o.x - from.x) * sx); element.y = round(to.y + (o.y - from.y) * sy);
            element.w = round(Math.max(min, o.w * sx)); element.h = round(Math.max(min, o.h * sy));
        }
    }
    canvas.addEventListener('pointerdown', event => {
        if (!doc || event.button > 0 || exportJob || gesture) return;
        if (picking) { event.preventDefault(); void pickAt(event); return; }
        closePop();
        if (tool === 'brush') {
            commitEditing();
            if (inkTool.down(event) === 'pan') startPan(event);
            event.preventDefault();
            return;
        }
        const handle = event.target.closest?.('[data-handle]');
        const additive = event.shiftKey || event.ctrlKey || event.metaKey || tool === 'multi';
        const id = handle ? selected : pickHit(event), holding = holdsPick(event);
        if (editing) {
            if (id === editing.id && !handle) return;      // 编辑中的框里点按交给浏览器放光标
            commitEditing();
        }
        const capture = () => { try { canvas.setPointerCapture(event.pointerId); } catch { /* 指针已结束 */ } };
        if (!id) {
            if (cropping) toggleCrop(cropping);
            // 触屏在空白处拖动是平移画面（画布关掉了浏览器自带的触摸滚动），轻点才取消选中；鼠标点空白直接取消选中。
            if (event.pointerType === 'touch') startPan(event, {clear: !additive && !holding});
            else if (!additive && !holding) select(null);
            return;
        }
        const element = findElement(id);
        if (!element) return;
        const wasSelected = picks.length === 1 && selected === id;
        if (handle && isMulti()) {
            const movable = pickedElements().filter(item => !posLocked(item));
            drag = {type: 'group', handle: handle.dataset.handle, start: point(event), box: boundsOf(movable), origs: new Map(movable.map(item => [item.id, renderedBox(item)])),
                before: snapshot(), moved: false, pointer: event.pointerId};
            capture(); event.preventDefault();
            return;
        }
        if (!handle) {
            if (additive) {
                // 多选点到已选的就从组里去掉（不拖），点到没选的就加进来，可以接着拖整组。
                const had = picks.includes(id);
                togglePick(id);
                if (had) { event.preventDefault(); return; }
            } else if (!picks.includes(id)) select(id);
        }
        if (!handle && cropping === id) {
            drag = {type: 'pan', id, start: point(event), orig: structuredClone(element), before: snapshot(), moved: false, wasSelected, pointer: event.pointerId};
        } else if (handle?.dataset.handle === 'rot') {
            drag = {type: 'rotate', id, start: point(event), center: {x: element.x + element.w / 2, y: element.y + element.h / 2}, orig: structuredClone(element),
                before: snapshot(), moved: false, wasSelected, pointer: event.pointerId};
        } else if (handle) {
            drag = {type: element.kind === 'line' ? 'line' : 'resize', id, handle: handle.dataset.handle, start: point(event), orig: structuredClone(element),
                before: snapshot(), moved: false, wasSelected, pointer: event.pointerId};
        } else {
            // 拖动：选中的里面位置没锁的一起走；都锁住时触屏上当作平移画面。
            const movable = pickedElements().filter(item => !posLocked(item));
            if (!movable.length && event.pointerType === 'touch') { startPan(event); event.preventDefault(); return; }
            drag = movable.length ? {type: 'move', id, start: point(event), box: boundsOf(movable), origs: new Map(movable.map(item => [item.id, {x: item.x, y: item.y}])),
                exclude: new Set(picks), before: snapshot(), moved: false, wasSelected, additive, pointer: event.pointerId}
                : {type: 'click', id, start: point(event), moved: false, wasSelected, additive, pointer: event.pointerId};
        }
        capture();
        event.preventDefault();
    });
    canvas.addEventListener('pointermove', event => {
        if (inkTool.move(event)) return;
        if (!drag || event.pointerId !== drag.pointer) return;
        const p = point(event), dx = p.x - drag.start.x, dy = p.y - drag.start.y;
        if (!drag.moved && Math.hypot(dx * scale, dy * scale) < 4) return;
        if (drag.type === 'click') return;
        drag.moved = true;
        if (drag.type === 'move') {
            const box = drag.box, snapped = snapMove(box, box.x + dx, box.y + dy, drag.exclude);
            const mx = snapped.x - box.x, my = snapped.y - box.y;
            // 只挪位置：改这几个框的 left/top，不重建（重建要重新排它里面的字）。
            for (const [id, o] of drag.origs) {
                const element = findElement(id);
                if (!element) continue;
                element.x = round(o.x + mx); element.y = round(o.y + my);
                const node = nodeOf(id);
                if (node) { node.style.left = `${element.x}px`; node.style.top = `${element.y}px`; }
            }
            renderOverlay(); positionMini();
            return;
        }
        if (drag.type === 'group') {
            const to = {...drag.box};
            resizeTo(to, drag.box, drag.handle, dx, dy, event.shiftKey);
            scaleGroup(drag.origs, drag.box, to);
            for (const id of drag.origs.keys()) { const element = findElement(id); if (element) refreshNode(element); }
            renderOverlay(); positionMini();
            return;
        }
        const element = findElement(drag.id);
        if (!element) return;
        const o = drag.orig, turn = turnOf(o);
        if (drag.type === 'rotate') {
            // 旋转手柄：绕中心转，按住 Shift 吸到 15° 的整数倍。只换行内样式，不重建框。
            const next = normalizeAngle(angleFromCenter(drag.center, p), event.shiftKey ? 15 : 0);
            if (next) element.props.rotate = next; else delete element.props.rotate;
            restyleNode(element); renderOverlay(); positionMini(); renderPanelGeometry();
            return;
        }
        if (drag.type === 'resize') {
            const keep = event.shiftKey || element.kind === 'image' && !!element.image && drag.handle.length === 2 && event.altKey;
            // 转过的框：在它自己的坐标里缩放，对边在页面上不动。
            if (turn) Object.assign(element, resizeRotated(o, turn, dx, dy, (box, lx, ly) => resizeTo(box, renderedBox(o), drag.handle, lx, ly, keep)));
            else resizeTo(element, o, drag.handle, dx, dy, keep);
        } else if (drag.type === 'line') lineTo(element, o, drag.handle, p, event.shiftKey);
        else if (drag.type === 'pan') { const [lx, ly] = rotatePoint([dx, dy], -turn); panTo(element, o, lx, ly); }
        refreshNode(element);
        renderOverlay(); positionMini();
    });
    // 拖完落定：进撤销记录；改了正文框的大小才要重排（只是挪动、转动不影响分页）。
    function settleDrag(state) {
        pushHistory(state.before); changed();
        const ids = state.origs ? [...state.origs.keys()] : [state.id];
        const resized = state.type !== 'move' && state.type !== 'rotate' && ids.some(id => findElement(id)?.kind === 'body');
        if (resized) void relayout(); else { renderOverlay(); positionMini(); scheduleThumbs(currentPage()?.id); requestFx(ids.map(findElement).filter(Boolean)); scheduleLongFit(); }
        renderPanelGeometry();
    }
    function endDrag(event, cancelled) {
        const state = drag;
        if (!state || event.pointerId !== state.pointer) return;
        drag = null; guides = [];
        try { canvas.releasePointerCapture(event.pointerId); } catch { /* 已释放 */ }
        if (cancelled && state.moved) { restore(state.before); return; }
        if (state.moved) { settleDrag(state); return; }
        renderOverlay();
        const element = state.id && findElement(state.id);
        if (!element || cancelled || state.type === 'group' || state.type === 'rotate') return;
        // 在多选里点一下（没拖）其中一个：只留它。
        if (!state.additive && isMulti()) { select(element.id); return; }
        if (state.additive) return;
        if (element.kind === 'image' && !element.image && !element.bind) { pickImage(element.id); return; }
        if (state.wasSelected && EDITABLE.has(element.kind)) startEdit(element.id);
    }
    canvas.addEventListener('pointerup', event => { if (!inkTool.up(event, false)) endDrag(event, false); });
    canvas.addEventListener('pointercancel', event => { if (!inkTool.up(event, true)) endDrag(event, true); });
    canvas.addEventListener('dblclick', event => {
        if (tool === 'brush') return;
        const id = pickHit(event), element = id && findElement(id);
        if (!element || exportJob) return;
        if (EDITABLE.has(element.kind) && editing?.id !== id) startEdit(id);
        else if (element.kind === 'image' && element.image) toggleCrop(id);
    });
    // 滚轮：取景时在图上滚是缩放图片；按住 Ctrl（⌘）滚是以指针处为中心缩放画面（触控板双指捏合也是这一路）。
    stage.addEventListener('wheel', event => {
        const element = cropping && findElement(cropping);
        if (element && hit(event) === cropping) {
            event.preventDefault();
            remember(`${cropping}:zoom`);
            element.image.zoom = round(clamp(element.image.zoom * (event.deltaY < 0 ? 1.08 : 1 / 1.08), IMAGE_ZOOM_MIN, IMAGE_ZOOM_MAX));
            refreshNode(element); changed(); renderPanel();
        } else if (event.ctrlKey || event.metaKey) {
            event.preventDefault();
            zoomBy(Math.exp(clamp(-event.deltaY, -120, 120) * 0.001), {x: event.clientX, y: event.clientY});
        }
    }, {passive: false});
    // ── 画笔：笔迹图层 ────────────────────────────────────────────────────
    // 画到哪一层：选中的笔迹图层（没藏、没锁、在这一页）；橡皮没选中时擦落笔处最上面的那一层；画笔没选中时新开一层（画完选中它，接着画都进这一层）。
    let brushState = null, brushTimer = null;
    const brushSettings = () => (brushState ??= readSettings().brush);
    function updateBrush(mutate, lazy = false) {
        const next = structuredClone(brushSettings());
        mutate(next);
        brushState = normalizeBrushSettings(next);
        clearTimeout(brushTimer);
        brushTimer = setTimeout(flushBrush, lazy ? 500 : 0);
    }
    function flushBrush() { clearTimeout(brushTimer); brushTimer = null; if (brushState) { const value = brushState; writeSettings(state => { state.brush = value; }); } }
    const drawable = element => element?.kind === 'ink' && !element.hidden && !isLocked(element) && pageOf(element.id) === currentPage();
    function inkLayer() { const element = !isMulti() && selected ? findElement(selected) : null; return drawable(element) ? element : null; }
    function inkTarget(at, mode) {
        const chosen = inkLayer();
        if (chosen || mode !== 'erase') return chosen;
        const under = element => {
            const [lx, ly] = rotatePoint([at.x - element.x - element.w / 2, at.y - element.y - element.h / 2], -turnOf(element));
            return Math.abs(lx) <= element.w / 2 && Math.abs(ly) <= element.h / 2;
        };
        return [...(currentPage()?.elements || [])].reverse().find(element => drawable(element) && under(element)) || null;
    }
    // 收下一笔：加进那一层（框按需要外扩，原来的笔画不动）；那一层笔画满了就另起一层。橡皮只擦已有的层。
    function commitInk(stroke, targetId) {
        const page = currentPage();
        if (!doc || !page || exportJob) return;
        let element = targetId ? findElement(targetId) : null;
        if (element && !sketchRoom(element.sketch, stroke)) {
            if (stroke.e) { setStatus('这一层笔画太多，擦不动了'); return; }
            element = null;
        }
        if (!element && stroke.e) return;
        const next = appendStroke(element, stroke);
        if (element) {
            void edit(element.id, item => { Object.assign(item, {x: next.x, y: next.y, w: next.w, h: next.h}); item.sketch = next.sketch; }, {reflow: false});
            return;
        }
        const created = normalizeElement({kind: 'ink', x: next.x, y: next.y, w: next.w, h: next.h, sketch: next.sketch}, pageH);
        if (!created) return;
        change(() => { page.elements.push(created); }, {reflow: false});
        select(created.id);
    }
    const inkTool = createInkTool({document, view, host: canvas, point, page: () => ({w: PAGE_WIDTH, h: pageH}), zoom: () => scale, target: inkTarget, nodeOf,
        commit: commitInk, brush: () => {
            const value = brushSettings(), part = value[value.mode];
            return {mode: value.mode, b: part.b, c: value.mode === 'draw' ? part.c || doc?.ink || '#222222' : '#000000', s: part.s, o: part.o};
        }});
    canvas.insertBefore(inkTool.node, overlay);
    function inkPanel() {
        const head = make('div', 'qm-xs-props-head');
        head.append(make('span', 'qm-xs-props-title', '画笔'));
        panelBody.append(head);
        buildInkPanel({ui: {row, slider, segmented, colorControl, textButton, make, icon}, document, state: brushSettings, update: updateBrush, ink: doc.ink,
            layer: inkLayer(), newLayer: () => select(null), rerender: () => renderPanel(), importBrushes: () => brushInput.click(), removeBrush});
    }
    // 笔刷的图：内置的从扩展目录读；导入的从书摘图片库读成透明度图（按编号记着，笔刷列表变了才重读）。笔迹要画之前等它们好。
    let userBrushKey = null, userBrushJob = null;
    const userBrushArt = new Map();
    function loadUserBrushes() {
        const records = readSettings().brushes, key = JSON.stringify(records);
        if (userBrushJob && key === userBrushKey) return userBrushJob;
        userBrushKey = key;
        return (userBrushJob = (async () => {
            const wanted = new Map(userBrushImages(records));
            for (const [id, art] of userBrushArt) if (!wanted.has(id)) { art.width = art.height = 0; userBrushArt.delete(id); }
            for (const [id, grain] of wanted) {
                if (userBrushArt.has(id) || !store) continue;
                try {
                    const blob = await safeImageBlob((await store.getImage(id))?.blob);
                    if (!blob) { console.warn('[千幕] 书摘成图：导入的笔刷少了图，先用圆头代替', id); continue; }
                    const bitmap = await view.createImageBitmap(blob);
                    try { userBrushArt.set(id, alphaCanvas(document, bitmap, {grain})); } finally { bitmap.close?.(); }
                } catch (error) { console.warn('[千幕] 书摘成图：导入的笔刷图没读到，先用圆头代替', id, error); }
            }
            setUserBrushes(records, userBrushArt);
        })());
    }
    const prepareInk = () => Promise.all([loadInkAssets(view), loadUserBrushes()]);
    // 导入 .brush／.brushset：参数换算成千幕的笔刷，笔尖、纸纹图存进书摘图片库（只在这台设备上）。
    let brushImporting = false;
    brushInput.addEventListener('change', () => { const files = [...brushInput.files]; brushInput.value = ''; if (files.length) void importBrushes(files); });
    async function importBrushes(files) {
        if (brushImporting || !doc || !store) return;
        brushImporting = true;
        setStatus('正在导入笔刷…', true);
        const added = [];
        try {
            const [zip, reader] = await Promise.all([import('./vendor/zip-js-2.24.0/index-native.min.js'), import('./features/excerpt/qianmu-excerpt-brush-file.js')]);
            let room = USER_BRUSH_LIMIT - readSettings().brushes.length;
            const put = async image => { if (!image) return null; const id = newId('img'); await store.putImage(id, image.blob, image.w, image.h); return id; };
            for (const file of files) {
                if (room <= 0) break;
                let list = [];
                try { list = await reader.readBrushFile(file, zip, {limit: room}); } catch (error) { console.warn('[千幕] 书摘成图：这个笔刷文件没读出来', file.name, error); continue; }
                for (const brush of list) {
                    if (room <= 0) break;
                    try {
                        const baked = await reader.bakeBrushImages(view, brush);
                        const spec = brush.dual ? {...brush.spec, dual: {spec: brush.dual.spec, ratio: baked.ratio}} : brush.spec;
                        added.push({id: newId('ub'), name: brush.name || file.name.replace(/\.brush(set)?$/i, ''), spec, size: baked.size, opacity: brush.opacity,
                            tip: await put(baked.tip), grain: await put(baked.grain), dualTip: await put(baked.dualTip), dualGrain: await put(baked.dualGrain)});
                        room--;
                    } catch (error) { console.warn('[千幕] 书摘成图：这支笔刷没导入成', file.name, error); }
                }
            }
            if (added.length) { writeSettings(state => { state.brushes = [...state.brushes, ...added]; }); await loadUserBrushes(); }
            setStatus(added.length ? `已导入 ${added.length} 个笔刷` : room <= 0 ? `导入的笔刷最多 ${USER_BRUSH_LIMIT} 个` : '没有读到能用的笔刷');
        } catch (error) { console.warn('[千幕] 书摘成图：笔刷没导入成', error); setStatus('笔刷没导入成'); }
        finally { brushImporting = false; if (visible && tool === 'brush') renderPanel(); }
    }
    // 删掉一支导入的笔刷：用过它的笔画改按钢笔画；它的图下次整理时清掉。
    async function removeBrush(key, anchor) {
        const record = readSettings().brushes.find(item => item.id === key);
        if (!record || !await askConfirm(anchor, `删除笔刷「${record.name}」？`, '删除')) return;
        if (brushTimer) flushBrush();
        writeSettings(state => {
            state.brushes = state.brushes.filter(item => item.id !== key);
            for (const mode of ['draw', 'erase']) {
                const part = state.brush[mode], memo = state.brush.memo[mode];
                if (part.b === key) { part.b = mode === 'draw' ? 'pen' : 'air'; Object.assign(part, memo[part.b] || {s: mode === 'draw' ? 6 : 40, o: 1}); }
                delete memo[key];
            }
        });
        brushState = null;
        await loadUserBrushes();
        if (!visible || !doc) return;
        renderStage(); scheduleThumbs(); renderPanel();
        void sweep();
    }
    // ── 画面：抓手平移、双指缩放 ──────────────────────────────────────────
    // 抓手：工具条的「抓手」、按住空格、鼠标中键，或在纸外的空白处按住拖；触屏上一指在空白处（或锁住的元素上）拖也是平移。
    // 点纸外（没拖）照旧取消选中。双指：一指正按着一个能动的元素时变换它（等比缩放、转动、跟着移动），否则缩放并平移画面。
    const handActive = () => tool === 'hand' || spaceHand;
    function startPan(event, {clear = false} = {}) {
        pan = {pointer: event.pointerId, sx: event.clientX, sy: event.clientY, left: stage.scrollLeft, top: stage.scrollTop, moved: false, clear};
        try { stage.setPointerCapture(event.pointerId); } catch (error) { console.warn('[千幕] 书摘画面没接住这次拖动', error); }
    }
    function endPan(event, cancelled) {
        const state = pan; pan = null;
        dialog.classList.remove('is-panning');
        if (stage.hasPointerCapture?.(event.pointerId)) stage.releasePointerCapture(event.pointerId);
        if (!state.moved && !cancelled && state.clear) select(null);
    }
    function startGesture() {
        inkTool.cancel();
        const ids = [...touches.keys()].slice(0, 2), [a, b] = ids.map(id => touches.get(id));
        // 一指正拖着的东西先收住：拖的是单个能动的元素就改成双指变换它；别的（多选、手柄、端点、取景）按已拖的落定，再缩放画面。
        const state = drag; drag = null; guides = [];
        if (pan) { pan = null; dialog.classList.remove('is-panning'); }
        const only = state?.type === 'move' && state.origs.size === 1 ? findElement([...state.origs.keys()][0]) : null;
        if (only && !posLocked(only)) {
            gesture = {type: 'layer', ids, a0: a, b0: b, id: only.id, orig: structuredClone(only), before: state.before, moved: state.moved, started: false};
        } else {
            if (state?.moved) settleDrag(state);
            const rect = canvas.getBoundingClientRect(), mid = {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2};
            gesture = {type: 'view', ids, a0: a, b0: b, scale0: scale, anchor: {x: (mid.x - rect.left) / scale, y: (mid.y - rect.top) / scale}};
        }
        renderOverlay();
    }
    function moveGesture() {
        const g = gesture, a = touches.get(g.ids[0]), b = touches.get(g.ids[1]);
        if (!a || !b) return;
        const delta = pinchDelta(g.a0, g.b0, a, b);
        if (g.type === 'view') {
            // 两指中点下的那一点跟着手指走。
            zoom = clamp(g.scale0 * delta.scale, 0.08, 3); fit();
            const rect = canvas.getBoundingClientRect();
            stage.scrollLeft += rect.left + g.anchor.x * scale - (a.x + b.x) / 2;
            stage.scrollTop += rect.top + g.anchor.y * scale - (a.y + b.y) / 2;
            return;
        }
        const element = findElement(g.id);
        if (!element) return;
        // 刚放下第二指时的一点抖动不算数。
        if (!g.started && Math.abs(delta.scale - 1) < 0.03 && Math.abs(delta.turn) < 3 && Math.hypot(delta.dx, delta.dy) < 6) return;
        g.started = true; g.moved = true;
        const o = g.orig, local = {...delta, dx: delta.dx / scale, dy: delta.dy / scale};
        if (element.kind === 'line') Object.assign(element, pinchLine(o, local));
        else {
            const box = pinchBox(o, local);
            Object.assign(element, {x: box.x, y: box.y, w: box.w, h: box.h});
            // 转到正角（0°、±90°、180°）附近时吸上去。
            let turn = normalizeAngle(turnOf(o) + delta.turn);
            const square = normalizeAngle(turn, 90);
            if (Math.abs(normalizeAngle(turn - square)) < 4) turn = square;
            if (turn) element.props.rotate = turn; else delete element.props.rotate;
        }
        refreshNode(element); renderOverlay(); positionMini();
    }
    function endGesture(cancelled) {
        const g = gesture; gesture = null;
        if (g?.type !== 'layer') return;
        if (cancelled && g.moved) { restore(g.before); return; }
        if (g.moved) settleDrag({type: 'xform', id: g.id, before: g.before});
    }
    // 先于画布收到按下：数手指、接住抓手与纸外的拖动（这时画布不再收到这一下）。
    stage.addEventListener('pointerdown', event => {
        if (!doc || exportJob) return;
        if (event.pointerType === 'touch') {
            if (event.isPrimary) touches.clear();      // 第一指落下：清掉没收到抬起的旧记录
            touches.set(event.pointerId, {x: event.clientX, y: event.clientY});
            if (touches.size === 2 && !gesture) {
                event.stopPropagation(); event.preventDefault();
                try { stage.setPointerCapture(event.pointerId); } catch (error) { console.warn('[千幕] 书摘画面没接住第二指', error); }
                startGesture();
                return;
            }
            if (gesture || touches.size > 2) { event.stopPropagation(); event.preventDefault(); return; }
        }
        if (event.target.closest?.('.qm-xs-mini')) return;
        const outside = event.target === stage || event.target === board || event.target === sheet;
        if (picking) { if (outside) { event.preventDefault(); endPick(); } return; }
        const hand = event.button === 1 || event.button === 0 && handActive();
        if (!hand && !(outside && event.button === 0)) return;
        // 按下时不让浏览器挪焦点（免得拖动时选中字），面板里正在改的输入框照常失焦、提交。
        if (document.activeElement?.matches?.('input, textarea, select')) document.activeElement.blur();
        event.stopPropagation(); event.preventDefault();
        commitEditing(); closePop();
        if (outside && cropping) toggleCrop(cropping);
        startPan(event, {clear: outside && !hand && tool !== 'multi' && !event.shiftKey});
    }, true);
    stage.addEventListener('pointermove', event => {
        if (touches.has(event.pointerId)) touches.set(event.pointerId, {x: event.clientX, y: event.clientY});
        if (gesture) { if (gesture.ids.includes(event.pointerId)) moveGesture(); return; }
        if (!pan || event.pointerId !== pan.pointer) return;
        const dx = event.clientX - pan.sx, dy = event.clientY - pan.sy;
        if (!pan.moved && Math.hypot(dx, dy) < 4) return;
        if (!pan.moved) { pan.moved = true; dialog.classList.add('is-panning'); }
        stage.scrollLeft = pan.left - dx; stage.scrollTop = pan.top - dy;
    });
    // 抬起在整个排版台上收（按下的元素被换掉时，抬起不一定落在画面里）。
    const onLift = cancelled => event => {
        touches.delete(event.pointerId);
        if (gesture) { if (gesture.ids.includes(event.pointerId)) endGesture(cancelled); return; }
        if (pan && event.pointerId === pan.pointer) endPan(event, cancelled);
    };
    dialog.addEventListener('pointerup', onLift(false));
    dialog.addEventListener('pointercancel', onLift(true));
    function setSpaceHand(on) {
        if (spaceHand === on) return;
        spaceHand = on;
        dialog.classList.toggle('is-hand', on || tool === 'hand');
    }
    const onWindowBlur = () => setSpaceHand(false);
    let pointerOnStage = false;
    stage.addEventListener('pointerenter', () => { pointerOnStage = true; });
    stage.addEventListener('pointerleave', () => { pointerOnStage = false; });
    view?.addEventListener?.('blur', onWindowBlur);
    stage.addEventListener('scroll', () => { sheetOffset = null; positionMini(); syncFitState(); if (!styleBar.node.hidden) onSelectionChange(); }, {passive: true});
    let fitFrame = 0;
    const resizeObserver = view?.ResizeObserver ? new view.ResizeObserver(() => { cancelAnimationFrame(fitFrame); fitFrame = requestAnimationFrame(() => fit()); }) : null;
    resizeObserver?.observe(stage);

    // 关闭请求（Esc、手机返回手势）不直接关掉排版台；开着预览时先退出预览。
    dialog.addEventListener('cancel', event => { event.preventDefault(); if (preview) closePreview(); });
    dialog.addEventListener('keydown', event => {
        event.stopPropagation();
        if (!visible || !doc) return;
        if (preview) {
            if (event.key === 'Escape') { event.preventDefault(); closePreview(); }
            else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); turnPreview(event.key === 'ArrowLeft' ? -1 : 1); }
            return;
        }
        // 按住空格：临时抓手。正在改字、焦点在输入框里时空格照常；焦点在按钮上时，指针在画面上才算抓手（否则照常按下按钮）。
        if (event.key === ' ' && !editing && !event.target?.closest?.('input, select, textarea, [contenteditable="true"]')
            && (pointerOnStage || !event.target?.closest?.('button'))) {
            event.preventDefault();
            if (!event.repeat) setSpaceHand(true);
            return;
        }
        if (event.key === 'Escape') {
            event.preventDefault();
            if (picking) endPick();
            else if (!pop.hidden) closePop();
            else if (!editor.hidden) editor.hidden = true;
            else if (editing) commitEditing();
            else if (cropping) toggleCrop(cropping);
            else if (inkTool.drawing) inkTool.cancel();
            else if (tool === 'brush' || tool === 'hand' || tool === 'multi') setTool('select');
            else if (selected) select(null);
            else void requestClose();
            return;
        }
        if (editing || !editor.hidden || event.target?.matches?.('input, textarea, select')) return;
        const key = event.key.toLowerCase(), mod = event.ctrlKey || event.metaKey;
        if (mod && key === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); return; }
        if (mod && key === 'y') { event.preventDefault(); redo(); return; }
        if (mod && key === 'a' && !exportJob) { event.preventDefault(); setPicks(currentPage()?.elements.map(item => item.id) || []); return; }
        const element = selected && findElement(selected);
        if (!element || exportJob) return;
        if (key === 'delete' || key === 'backspace') { event.preventDefault(); removeSelected(); }
        else if (mod && key === 'd') { event.preventDefault(); duplicate(); }
        else if (key === 'enter' && EDITABLE.has(element.kind) && !isMulti()) { event.preventDefault(); startEdit(element.id); }
        else if (key.startsWith('arrow')) {
            event.preventDefault();
            const step = event.shiftKey ? 10 : 1, ids = pickedElements().filter(item => !posLocked(item)).map(item => item.id);
            if (!ids.length) return;
            const [mx, my] = {arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step]}[key];
            change(value => { for (const id of ids) { const item = findIn(value, id); if (item) { item.x = round(item.x + mx); item.y = round(item.y + my); } } },
                {key: `${ids.join(',')}:nudge`, reflow: false, paint: {elements: ids, restyle: true}});
            renderPanelGeometry();
        }
    });
    dialog.addEventListener('keyup', event => { if (event.key === ' ' && spaceHand) { event.preventDefault(); setSpaceHand(false); } });
    // ── 就地改字 ──────────────────────────────────────────────────────────
    const selectionFor = () => shadow.getSelection?.() || view.getSelection?.() || null;
    // 读回就地改过的字（浏览器换行时会插 <div>、<br>，一律读成换行）。points：DOM 里的几个位置 {node, offset}，顺带算出它们在字里是第几个（找不到是 -1）。
    const EDIT_BLOCKS = new Set(['P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'SECTION']);
    function walkEditable(node, points = []) {
        let done = '', line = '', started = false;
        const found = points.map(() => -1), here = () => done.length + line.length;
        const markAt = (container, index) => points.forEach((point, at) => { if (found[at] < 0 && point.node === container && point.offset === index) found[at] = here(); });
        const walk = parent => {
            const children = [...parent.childNodes];
            children.forEach((child, index) => {
                markAt(parent, index);
                if (child.nodeType === 3) {
                    const value = child.nodeValue;
                    points.forEach((point, at) => { if (found[at] < 0 && point.node === child) found[at] = here() + value.slice(0, point.offset).replace(/​/g, '').length; });
                    line += value.replace(/​/g, ''); started = true;
                } else if (child.nodeName === 'BR') {
                    if (child.parentNode !== node && child.parentNode.childNodes.length === 1) return;  // 空段落里占位的 <br>
                    done += `${line}\n`; line = ''; started = true;
                } else if (EDIT_BLOCKS.has(child.nodeName)) {
                    if (started) { done += `${line}\n`; line = ''; }
                    walk(child); started = true;
                } else walk(child);
            });
            markAt(parent, children.length);
        };
        walk(node);
        return {text: done + line, at: found};
    }
    const readEditable = node => walkEditable(node).text;
    // 正在改的框里的选区（Safari 的影子根里要用 getComposedRanges 取）；不在这个框里就是 null。
    function editRange() {
        const node = editing?.node, selection = selectionFor();
        if (!node || !selection?.rangeCount) return null;
        let range = selection.getRangeAt(0);
        if (!node.contains(range.startContainer) && typeof selection.getComposedRanges === 'function') {
            try {
                const [composed] = selection.getComposedRanges({shadowRoots: [shadow]});
                if (composed) { range = document.createRange(); range.setStart(composed.startContainer, composed.startOffset); range.setEnd(composed.endContainer, composed.endOffset); }
            } catch (error) { console.warn('[千幕] 书摘成图：读不到影子根里的选区', error); }
        }
        return node.contains(range.startContainer) && node.contains(range.endContainer) ? range : null;
    }
    // 选中的是第几到第几个字 {s, e}（没选中、不在框里是 null；只有光标时 s === e）。
    function editSelection() {
        const range = editRange();
        if (!range) return null;
        const {at} = walkEditable(editing.node, [{node: range.startContainer, offset: range.startOffset}, {node: range.endContainer, offset: range.endOffset}]);
        if (at[0] < 0 || at[1] < 0) return null;
        return {s: Math.min(at[0], at[1]), e: Math.max(at[0], at[1])};
    }
    // 把第 s 到 e 个字设成选区（框里刚按区间重画过，只有文字节点与一层 span）。
    function setEditSelection({s, e}) {
        const node = editing?.node, selection = selectionFor();
        if (!node || !selection) return;
        const pointAt = offset => {
            const walker = document.createTreeWalker(node, 4);
            let left = offset, last = null;
            for (let text = walker.nextNode(); text; text = walker.nextNode()) { if (left <= text.length) return [text, left]; left -= text.length; last = text; }
            return last ? [last, last.length] : [node, node.childNodes.length];
        };
        try { const range = document.createRange(); range.setStart(...pointAt(s)); range.setEnd(...pointAt(e)); selection.removeAllRanges(); selection.addRange(range); }
        catch (error) { console.warn('[千幕] 书摘成图：选区没放回去', error); }
    }
    // 改字的同时跟着挪局部样式的区间：每次输入后读回框里的字，与上一次比出改了哪儿（光标位置帮着认）。
    function trackEdit() {
        if (editing?.kind !== 'text') return;
        const range = editRange();
        const {text, at} = walkEditable(editing.node, range ? [{node: range.endContainer, offset: range.endOffset}] : []);
        if (text === editing.text) return;
        editing.spans = shiftSpans(editing.spans, diffEdit(editing.text, text, range && at[0] >= 0 ? at[0] : null));
        editing.text = text;
    }
    // ── 局部样式：改文本框的字时选中几个字，浮出的小工具条（手机上贴在底部）──
    const styleBar = buildStyleBar({ui, act: (action, anchor) => styleAction(action, anchor)});
    dialog.append(styleBar.node);
    function hideStyleBar() { styleBar.node.hidden = true; }
    function syncStyleBar() {
        if (editing?.kind !== 'text' || exportJob) { hideStyleBar(); return; }
        const sel = editing.hold || editSelection();
        if (!editing.hold) editing.lastSel = sel && sel.e > sel.s ? sel : null;
        if (!sel || sel.e <= sel.s) { if (!editing.hold) hideStyleBar(); return; }
        styleBar.sync(spanStyleAt(editing.spans, sel.s, sel.e), styleLocked(findElement(editing.id)));
        styleBar.node.hidden = false;
        if (editing.hold) return;      // 取色盘开着时工具条不挪
        const range = editRange(), rect = range?.getBoundingClientRect();
        styleBar.place(rect?.width || rect?.height ? rect : editing.node.getBoundingClientRect(), dialog.getBoundingClientRect(), isNarrow(), view.visualViewport || null,
            mini.hidden ? null : mini.getBoundingClientRect());
    }
    let styleFrame = 0;
    const onSelectionChange = () => { if (editing?.kind !== 'text') return; cancelAnimationFrame(styleFrame); styleFrame = requestAnimationFrame(syncStyleBar); };
    document.addEventListener('selectionchange', onSelectionChange);
    view.visualViewport?.addEventListener?.('resize', onSelectionChange);
    view.visualViewport?.addEventListener?.('scroll', onSelectionChange);
    // 把局部样式写进正在改的框：先记到 editing.spans，再按区间重画框里的字、放回选区（改完一起写回稿里）。
    function setEditSpans(next, sel) {
        if (editing?.kind !== 'text') return;
        editing.spans = next;
        fillRuns(document, editing.node, editing.text, next, {font: fontCss});
        if (!editing.hold) setEditSelection(sel);
        syncStyleBar();
    }
    function styleAction(action, anchor = null) {
        if (editing?.kind !== 'text' || exportJob) return;
        const element = findElement(editing.id);
        if (!element || styleLocked(element)) return;
        trackEdit();
        const sel = editing.hold || editSelection();
        if (!sel || sel.e <= sel.s) return;
        if (action === 'color' || action === 'bg' || action === 'stroke') { openSpanColor(action, anchor || styleBar.button(action), sel, element); return; }
        const {s, e} = sel;
        const next = action === 'clear' ? clearSpanStyle(editing.spans, s, e)
            : action === 'underline' || action === 'wavy' ? toggleSpanStyle(editing.spans, s, e, 'deco', action) : toggleSpanStyle(editing.spans, s, e, action);
        setEditSpans(next, sel);
    }
    // 取色盘关上：焦点与选区放回框里。
    function releaseHold() {
        if (!editing?.hold) return;
        const sel = editing.hold;
        editing.hold = null;
        editing.node.focus({preventScroll: true});
        setEditSelection(sel); syncStyleBar();
    }
    // 字色、底色、描边色：同一个取色盘（色板格子可用，「无」是去掉这一项）；描边上面多一个粗细。
    const SPAN_BG = '#ffe27a';
    let spanStrokeWidth = SPAN_STROKE.value;
    function openSpanColor(key, anchor, sel, element) {
        const now = spanStyleAt(editing.spans, sel.s, sel.e);
        const solid = now[key] || (key === 'color' ? computedOf(element).color : key === 'bg' ? SPAN_BG : doc.ink);
        const apply = patch => { if (editing?.hold === sel) setEditSpans(applySpanStyle(editing.spans, sel.s, sel.e, patch), sel); };
        let head = null;
        if (key === 'stroke') {
            if (now.strokeW) spanStrokeWidth = now.strokeW;
            const row = make('div', 'qm-xs-bar qm-xs-span-stroke'), width = make('input', 'qm-xs-num');
            width.type = 'number'; width.min = String(SPAN_STROKE.min); width.max = String(SPAN_STROKE.max); width.step = '0.5'; width.value = String(spanStrokeWidth);
            width.setAttribute('aria-label', '描边粗细'); width.title = '描边粗细';
            width.addEventListener('change', () => {
                const value = Number(width.value);
                if (!Number.isFinite(value) || width.value === '') { width.value = String(spanStrokeWidth); return; }
                spanStrokeWidth = Math.round(clamp(value, SPAN_STROKE.min, SPAN_STROKE.max) * 10) / 10; width.value = String(spanStrokeWidth);
                if (spanStyleAt(editing?.spans, sel.s, sel.e).stroke) apply({strokeW: spanStrokeWidth, stroke: spanStyleAt(editing.spans, sel.s, sel.e).stroke, refs: {stroke: spanStyleAt(editing.spans, sel.s, sel.e).refs?.stroke || null}});
            });
            row.append(tag('粗细'), width, make('span', 'qm-xs-unit', 'px'));
            head = [row];
        }
        editing.hold = sel;
        openColorPicker(anchor, {solid, grad: null, ref: now.refs?.[key] || null}, next => {
            const value = next.solid && next.solid !== 'none' ? next.solid : undefined;
            apply({[key]: value, refs: {[key]: value ? next.ref || null : null}, ...(key === 'stroke' && value ? {strokeW: spanStrokeWidth} : {})});
        }, {allowNone: true, head, onClose: () => releaseHold()});
    }
    // 就地改对话后读回：每句按原来的序号对回，删掉的句子就不在了。
    function dialogTexts(node) {
        return [...node.querySelectorAll('.qm-say')].map(say => ({index: Number(say.dataset.index), text: (say.querySelector('.qm-line')?.textContent || say.textContent.replace(say.querySelector('.qm-who')?.textContent || '', '')).replace(/\u200b/g, '')}))
            .filter(item => Number.isInteger(item.index));
    }
    function insertText(text) {
        let done = false;
        try { done = document.execCommand?.('insertText', false, text) === true; } catch { done = false; }
        if (done) return;
        const selection = selectionFor();
        if (!selection?.rangeCount) return;
        const range = selection.getRangeAt(0);
        range.deleteContents();
        const node = document.createTextNode(text);
        range.insertNode(node); range.setStartAfter(node); range.collapse(true);
        selection.removeAllRanges(); selection.addRange(range);
    }
    const onEditPaste = event => { event.preventDefault(); insertText((event.clipboardData?.getData('text/plain') || '').replace(/\r\n?/g, '\n')); };
    // 浏览器自带的加粗、斜体、下划线（Ctrl+B／I／U）不写进框里；文本框里改成局部样式，别的框里不做。
    const FORMAT_KEYS = {formatBold: 'bold', formatItalic: 'italic', formatUnderline: 'underline'};
    const onEditBeforeInput = event => {
        if (!/^format/.test(event.inputType || '')) return;
        event.preventDefault();
        if (editing?.kind === 'text' && FORMAT_KEYS[event.inputType]) styleAction(FORMAT_KEYS[event.inputType]);
    };
    const onEditInput = () => { trackEdit(); syncStyleBar(); };
    // 焦点挪到局部样式的取色盘里时不算改完（取色盘关上时焦点与选区放回框里）。
    const onEditBlur = event => {
        if (!editing || editing.hold || event.relatedTarget && (editing.node.contains(event.relatedTarget) || styleBar.node.contains(event.relatedTarget))) return;
        // 选着几个字去属性页（或它弹出的浮层）改样式：按住那一截，属性页的字体、字号、颜色改的就是它。
        const toward = event.relatedTarget || lastDown;
        if (editing.kind === 'text' && editing.lastSel && toward && (panel.contains(toward) || pop.contains(toward))) { editing.hold = editing.lastSel; editing.panelHold = true; syncStyleBar(); return; }
        commitEditing();
    };
    // 点回框里：松开按住的那一截，接着改字。
    const onEditFocus = () => { if (editing?.panelHold) { editing.hold = null; editing.panelHold = false; } };
    // 失焦时 relatedTarget 不可靠（Safari 点按钮不给焦点）：另记最近一次按下的是什么。
    let lastDown = null;
    dialog.addEventListener('pointerdown', event => { lastDown = event.target; }, true);
    function startEdit(id) {
        const element = findElement(id);
        if (!element || !EDITABLE.has(element.kind) || element.hidden || exportJob) return;
        if (editing) commitEditing();
        if (pageOf(id) !== currentPage()) return;
        if (picks.length !== 1 || selected !== id) select(id);
        if (nodeOf(id)?.classList.contains('qm-fxhost')) { fxPaused = id; refreshNode(element); }
        const node = nodeOf(id);
        if (!node) return;
        // 打着码的字：改字时露出原文（改完重画时再遮上）。
        if (doc.redact) clearRedaction(node);
        const slice = element.kind === 'body' ? currentLayout().slices[id] || {start: doc.body.length, end: doc.body.length} : null;
        const readLines = element.kind === 'dialog' ? () => JSON.stringify(dialogTexts(node)) : null;
        editing = {id, kind: element.kind, node, slice, before: snapshot(), original: slice ? doc.body.slice(slice.start, slice.end) : readLines ? readLines() : element.text};
        // 文本框：框里现在的字与局部样式（改字、改样式都先记在这里，改完一起写回）。hold：局部样式的取色盘开着时选中的那一截。
        if (element.kind === 'text') Object.assign(editing, {text: readEditable(node), spans: normalizeSpans(element.spans, element.text.length), hold: null});
        // 对话里名字不可改，只改每一句的话。
        if (element.kind === 'dialog') for (const who of node.querySelectorAll('.qm-who')) who.setAttribute('contenteditable', 'false');
        if (slice && slice.end <= slice.start) fillParagraphs(document, node, [''], false);
        node.setAttribute('contenteditable', 'true'); node.spellcheck = false;
        node.classList.add('qm-editing');
        node.addEventListener('focusout', onEditBlur); node.addEventListener('focusin', onEditFocus); node.addEventListener('paste', onEditPaste); node.addEventListener('beforeinput', onEditBeforeInput);
        node.addEventListener('input', onEditInput); node.addEventListener('keyup', onSelectionChange); node.addEventListener('pointerup', onSelectionChange);
        node.focus({preventScroll: true});
        const selection = selectionFor();
        if (selection) {
            const range = document.createRange(); range.selectNodeContents(node);
            if (element.kind === 'body') range.collapse(false);
            try { selection.removeAllRanges(); selection.addRange(range); } catch { /* 选区放不进影子根时，光标交给用户点选 */ }
        }
        renderOverlay(); renderMini();
    }
    function commitEditing() {
        if (!editing) return;
        const state = editing;
        if (state.kind === 'text') trackEdit();
        editing = null; fxPaused = null;
        const {node} = state;
        node.removeEventListener('focusout', onEditBlur); node.removeEventListener('focusin', onEditFocus); node.removeEventListener('paste', onEditPaste); node.removeEventListener('beforeinput', onEditBeforeInput);
        node.removeEventListener('input', onEditInput); node.removeEventListener('keyup', onSelectionChange); node.removeEventListener('pointerup', onSelectionChange);
        if (state.hold) { state.hold = null; closePop(); }
        node.removeAttribute('contenteditable'); node.classList.remove('qm-editing');
        hideStyleBar();
        const text = state.kind === 'dialog' ? JSON.stringify(dialogTexts(node)) : readEditable(node), element = findElement(state.id);
        // 文本框的局部样式改没改（只改了样式、字没变时，绑定与模板占位照留）。
        const spans = state.kind === 'text' ? normalizeSpans(state.spans, Math.min(text.length, TEXT_LIMIT)) : null;
        const restyled = !!element && state.kind === 'text' && JSON.stringify(spans) !== JSON.stringify(normalizeSpans(element.spans, element.text.length));
        if (element && (text !== state.original || restyled)) {
            pushHistory(state.before);
            if (state.kind === 'text') {
                if (text !== state.original) { element.text = text.slice(0, TEXT_LIMIT); element.src = null; delete element.bind; }
                if (spans.length) element.spans = spans; else delete element.spans;
            }
            else if (state.kind === 'dialog') {
                const kept = dialogTexts(node);
                element.lines = kept.map(({index, text: words}) => ({...element.lines[index], text: words})).filter(line => line.who && line.text.trim());
            } else {
                const {start, end} = state.slice;
                doc.body = `${doc.body.slice(0, start)}${text}${doc.body.slice(end)}`.replace(/\n*\f\n*/g, PAGE_BREAK).replace(/\f{2,}/g, PAGE_BREAK);
            }
            // 改字不算改版式；改了局部样式算（与改文本框的样式一样）。
            changed({keepName: !restyled});
        }
        void relayout();
        renderMini();
    }
    function insertBreak() { if (editing?.kind !== 'body') return; insertText(PAGE_BREAK); commitEditing(); }
    function removeBreak(at) { if (doc?.body[at] === PAGE_BREAK) change(value => { value.body = `${value.body.slice(0, at)}\n${value.body.slice(at + 1)}`; }, {keepName: true}); }

    // ── 元素与页面操作 ────────────────────────────────────────────────────
    const DEFAULTS = {
        text: {w: 520, h: 80, text: '文字', props: {size: 40}},
        image: {w: 520, h: 380},
        line: {w: 420, h: 0, props: {strokeWidth: 2}},
        rect: {w: 340, h: 220},
        ellipse: {w: 280, h: 280},
        shape: {w: 300, h: 300},
        dialog: {w: 760, h: 260, props: {size: 26}},
        annot: {w: 760, h: 300, props: {size: 28}},
    };
    // edit：文本框加上以后直接改字（插入摘录新开的框不进改字）。
    function addElement(kind, extra = {}, {edit: startEditing = true} = {}) {
        if (!doc || exportJob) return null;
        commitEditing();
        const page = currentPage(), base = {...structuredClone(DEFAULTS[kind]), ...extra};
        const visibleTop = (stage.scrollTop - (margins?.y || 0)) / scale, visibleH = Math.min(pageH, stage.clientHeight / scale);
        const element = normalizeElement({kind, ...structuredClone(base), src: null, x: (PAGE_WIDTH - base.w) / 2, y: clamp(visibleTop + (visibleH - base.h) / 2, 0, pageH - base.h),
            ...(kind === 'dialog' ? {lines: content?.lines?.length ? content.lines : (content?.dialogue?.messages || []).slice(-4)} : {}),
            // 批注默认是这条划线自己的；它没有批注时取这本书最近的一条。
            ...(kind === 'annot' ? {notes: content?.notes?.length ? content.notes : (content?.annotations || []).slice(-1)} : {})}, pageH);
        if (kind === 'line') element.h = 0;
        change(() => { page.elements.push(element); }, {reflow: false});
        setPicks([element.id], true);
        if (kind === 'text' && startEditing) startEdit(element.id);
        return element;
    }
    // 头像框：圆形图片框，绑定这条摘录的角色的头像。
    function addAvatarFrame() {
        if (addElement('image', {w: 280, h: 280, shape: {type: 'ellipse'}, bind: {avatar: 'char'}})) void relayout().then(() => { renderPanel(); renderMini(); });
    }
    // ── 插入摘录 ──────────────────────────────────────────────────────────
    const hasSources = () => !!content?.sources?.length;
    // 正在改字的文本框里光标在第几个字（有选中的字时按选区末尾算）。
    function caretOffset() {
        if (editing?.kind !== 'text') return null;
        return editSelection()?.e ?? null;
    }
    // 放到哪：正在改字的文本框的光标处；选中了一个文本框就接在它末尾；都不是就新开一个文本框。
    function openExcerptPicker(anchor) {
        if (!doc || exportJob || !hasSources()) return;
        let target = null;
        if (editing?.kind === 'text') { const at = caretOffset(); target = {id: editing.id, at: at ?? findElement(editing.id)?.text.length ?? 0}; }
        else if (!isMulti() && selected && findElement(selected)?.kind === 'text') target = {id: selected, at: findElement(selected).text.length, append: true};
        const picker = buildExcerptPicker({ui, sources: content.sources, onCancel: () => closePop(),
            onConfirm: ({text, origins}) => { closePop(); insertExcerpt(target, text, origins); }});
        const opened = openPop(anchor, picker.node);
        commitEditing();
        if (opened) picker.focus();
    }
    const TEXT_LIMIT = 5000;
    function insertExcerpt(target, text, origins) {
        if (!doc || exportJob || !text) return;
        const element = target && findElement(target.id);
        if (element?.kind === 'text') {
            setTool('text');
            const at = clamp(target.at, 0, element.text.length);
            const added = `${target.append && at && !element.text.endsWith('\n') ? '\n' : ''}${text}`;
            const joined = `${element.text.slice(0, at)}${added}${element.text.slice(at)}`;
            // 局部样式：插进来的是另一段摘录，不沿用插入处的样式；后面的区间往后挪。
            const spans = normalizeSpans(clearSpanStyle(shiftSpans(element.spans, {at, del: 0, ins: added.length}), at, at + added.length), TEXT_LIMIT);
            if (joined.length > TEXT_LIMIT) setStatus(`一个文本框最多 ${TEXT_LIMIT} 字，多出的没放进去`);
            if (picks.length !== 1 || selected !== element.id) select(element.id);
            // 横排的框按现在的字号、行高估一下要多高，不够就往下拉长（锁住位置的不动）。
            const c = computedOf(element), need = element.vertical || posLocked(element) ? 0 : textHeight(joined.slice(0, TEXT_LIMIT), element.w, c.size, c.lh);
            void edit(element.id, item => {
                item.text = joined.slice(0, TEXT_LIMIT); item.src = null; delete item.bind; item.origins = normalizeOrigins([...(item.origins || []), ...origins]);
                if (spans.length) item.spans = spans; else delete item.spans;
                if (need > item.h) item.h = round(Math.min(need, Math.max(item.h, pageH * 2 - item.y)));
            },
                {keepName: true, reflow: true}).then(() => { renderPanel(); renderLayers(); });
            return;
        }
        if (text.length > TEXT_LIMIT) setStatus(`一个文本框最多 ${TEXT_LIMIT} 字，多出的没放进去`);
        // 新框的高按字数估一个（字号 30），放不下的部分照常溢出，可以再拉框。
        const size = 30, width = 760;
        addElement('text', {w: width, h: clamp(textHeight(text.slice(0, TEXT_LIMIT), width, size, 1.7), 80, Math.max(80, pageH - 80)), text: text.slice(0, TEXT_LIMIT), props: {size}, origins}, {edit: false});
        renderPanel();
    }
    // 一段横排的字大约要多高：每行按一个字一个字号宽算（中文为主），行高按倍数。
    function textHeight(text, width, size, lh) {
        const perLine = Math.max(1, Math.floor(width / Math.max(1, size)));
        const lines = text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(Array.from(line).length / perLine)), 0);
        return Math.round(lines * size * (lh || 1.6) + 8);
    }
    // 清空选中而不重画（随后的 change 会整页重画）。
    function dropPicks() { picks = []; selected = null; cropping = null; }
    function removeSelected() { removeElements(picks); }
    // 删掉这一页上的这些元素（选中的、或图层页里点了删除的那一层）；删的里面有正文框才重排。
    function removeElements(list) {
        const page = currentPage(), ids = new Set(list);
        if (!page || !ids.size || exportJob) return;
        commitEditing();
        const reflow = page.elements.some(item => ids.has(item.id) && item.kind === 'body');
        if (picks.some(id => ids.has(id))) dropPicks();
        change(() => { page.elements = page.elements.filter(item => !ids.has(item.id)); }, {reflow});
        renderPanel(); renderMini(); renderLayers();
    }
    function duplicate() {
        const page = currentPage(), elements = pickedElements();
        if (!page || !elements.length) return;
        commitEditing();
        let flow = Math.max(-1, ...page.elements.filter(item => item.kind === 'body').map(item => item.flow));
        const copies = elements.map(element => {
            const copy = {...structuredClone(element), id: newId(), x: element.x + 24, y: element.y + 24};
            if (copy.kind === 'body') copy.flow = ++flow;
            return [element, copy];
        });
        // 按页面上的先后插回去，每个副本紧跟在原件上面一层。
        copies.sort((a, b) => page.elements.indexOf(b[0]) - page.elements.indexOf(a[0]));
        change(() => { for (const [element, copy] of copies) page.elements.splice(page.elements.indexOf(element) + 1, 0, copy); },
            {reflow: copies.some(([, copy]) => copy.kind === 'body')});
        setPicks(copies.reverse().map(([, copy]) => copy.id));
    }
    // 层级：多选时各自上移／下移一层（相对次序不变），置顶／置底整组一起。
    function arrangeList(list, ids, where) {
        const chosen = list.filter(item => ids.has(item.id));
        if (!chosen.length) return false;
        const before = list.map(item => item.id).join();
        if (where === 'top' || where === 'bottom') {
            const rest = list.filter(item => !ids.has(item.id));
            list.splice(0, list.length, ...(where === 'top' ? [...rest, ...chosen] : [...chosen, ...rest]));
        } else if (where === 'up') {
            for (let index = list.length - 2; index >= 0; index--) if (ids.has(list[index].id) && !ids.has(list[index + 1].id)) [list[index], list[index + 1]] = [list[index + 1], list[index]];
        } else {
            for (let index = 1; index < list.length; index++) if (ids.has(list[index].id) && !ids.has(list[index - 1].id)) [list[index], list[index - 1]] = [list[index - 1], list[index]];
        }
        return list.map(item => item.id).join() !== before;
    }
    function arrange(where) {
        const page = currentPage(), ids = new Set(picks);
        if (!page || !ids.size) return;
        const probe = [...page.elements];
        if (!arrangeList(probe, ids, where)) return;
        change(() => { arrangeList(page.elements, ids, where); }, {reflow: false});
    }
    function goPage(index) {
        if (!doc || index === pageIndex) return;
        commitEditing(); dropPicks();
        pageIndex = clamp(index, 0, doc.pages.length - 1);
        // 翻页不改页面设置：面板本来就是「页面」时不重建（滑杆控件重建很费）。
        recenter = true; renderStage(); markCurrentThumb();
        if (panelShows !== 'page') renderPanel();
    }
    function addPage() {
        if (!doc || doc.pages.length >= 60) return;
        commitEditing(); dropPicks();
        change(value => { const page = makeContinuationPage(value); page.auto = false; value.pages.splice(pageIndex + 1, 0, page); pageIndex++; });
        renderPanel();
    }
    function deletePage(index) {
        if (!doc || doc.pages.length <= 1) return;
        commitEditing(); dropPicks();
        change(value => { value.pages.splice(index, 1); pageIndex = clamp(pageIndex, 0, value.pages.length - 1); });
        renderPanel();
    }
    function toggleCrop(id) {
        const element = findElement(id);
        // 取景时照原样显示（看得见整张图），完成后换回效果图。
        if (cropping === id || !element?.image) { const was = cropping; cropping = null; const back = was && findElement(was); if (back && hasEffects(back)) refreshNode(back); else if (was) nodeOf(was)?.classList.remove('qm-cropping'); }
        else { commitEditing(); if (picks.length !== 1 || selected !== id) select(id); cropping = id; if (hasEffects(element)) refreshNode(element); nodeOf(id)?.classList.add('qm-cropping'); }
        renderOverlay(); renderMini(); renderPanel();
    }
    // 图层开关：隐藏（正文框隐藏后字流到别的框）、锁位置、锁样式。都进撤销记录；锁不算改版式。
    function setLayerFlag(ids, flag, value) {
        const elements = ids.map(findElement).filter(Boolean);
        if (!elements.length) return;
        if (flag === 'hidden' && editing && ids.includes(editing.id)) commitEditing();
        if (flag === 'hidden' && cropping && ids.includes(cropping)) toggleCrop(cropping);
        const reflow = flag === 'hidden' && elements.some(item => item.kind === 'body');
        change(next => {
            for (const id of ids) {
                const item = findIn(next, id);
                if (!item) continue;
                if (flag === 'hidden') item.hidden = value; else item.lock = {pos: value, style: value};
            }
        }, {reflow, keepName: flag !== 'hidden', paint: {elements: elements.map(item => item.id)}}).then(() => { renderPanel(); renderMini(); renderLayers(); });
    }
    // ── 形状菜单：矩形、圆、三角、多边形、心形、五角星，下面是导入过的黑白蒙版 ──
    async function maskUrl(id) {
        if (imageUrls.get(id)?.startsWith('data:')) return imageUrls.get(id);
        const record = await store.getImage(id);
        const url = record?.blob ? await blobToDataUrl(record.blob) : '';
        if (url) imageUrls.set(id, url);
        return url;
    }
    const maskPreviewJobs = new Map();
    function maskPreview(id) {
        if (!maskPreviewJobs.has(id)) maskPreviewJobs.set(id, (async () => {
            const blob = await safeImageBlob((await store.getImage(id))?.blob);
            const url = blob ? URL.createObjectURL(blob) : '';
            maskPreviews.set(id, url);
            return url;
        })().catch(error => { console.warn('[千幕] 蒙版预览读不出', id, error); return ''; }));
        return maskPreviewJobs.get(id);
    }
    async function addShape(type, mask = null) {
        if (!doc || exportJob) return;
        if (type === 'rect' || type === 'ellipse') { addElement(type); return; }
        if (type !== 'mask') { addElement('shape', {shape: {type, ...sidesOf(type)}}); return; }
        try { if (!await maskUrl(mask.id)) { setStatus('这个蒙版在本机找不到了'); return; } }
        catch (error) { console.warn('[千幕] 蒙版读不出', error); setStatus('这个蒙版读不出'); return; }
        const w = 320, h = Math.round(clamp(320 * mask.h / Math.max(1, mask.w), 40, 960));
        addElement('shape', {w, h, shape: {type: 'mask', mask: {id: mask.id, w: mask.w, h: mask.h}}, props: {fill: doc.ink}});
    }
    function openShapeMenu(anchor) {
        if (!doc || exportJob) return;
        const box = make('div', 'qm-xs-shapes'), grid = make('div', 'qm-xs-shape-grid');
        grid.setAttribute('role', 'menu');
        for (const [type, label, iconName] of SHAPE_ITEMS) grid.append(button(label, iconName, () => { closePop(); void addShape(type); }));
        // 下面一排是导入过的蒙版形状（导入在属性页「形状」一行的最后）。
        const masks = make('div', 'qm-xs-shape-grid is-masks'), saved = readSettings().masks;
        for (const mask of saved) {
            const tile = make('div', 'qm-xs-mask-tile'), face = make('span', 'qm-xs-mask-face');
            const use = button('蒙版形状', '', () => { closePop(); void addShape('mask', mask); }, {className: 'qm-xs-mask-use'});
            use.append(face);
            void maskPreview(mask.id).then(url => { if (url) face.style.setProperty('--m', `url("${url}")`); });
            const remove = button('从形状菜单里去掉', 'close', () => {
                if (writeSettings(state => { state.masks = state.masks.filter(item => item.id !== mask.id); })) tile.remove();
            }, {className: 'qm-xs-mask-remove'});
            tile.append(use, remove);
            masks.append(tile);
        }
        box.append(grid);
        if (saved.length) box.append(masks);
        openPop(anchor, box);
    }
    // 导入黑白蒙版：从属性页「形状」一行进来，导入后把选中的形状换成这个蒙版（maskTarget 是那个形状）。
    let maskTarget = null;
    function importMask(id) { if (exportJob) return; maskTarget = id; maskInput.value = ''; maskInput.click(); }
    maskInput.addEventListener('change', async () => {
        const file = maskInput.files?.[0], target = maskTarget;
        maskInput.value = ''; maskTarget = null;
        if (!file || !doc || !store) return;
        setStatus('正在读入蒙版…', true);
        try {
            const prepared = await prepareMask(file, {document});
            const id = newId('img');
            await store.putImage(id, prepared.blob, prepared.w, prepared.h);
            const mask = {id, w: prepared.w, h: prepared.h};
            imageUrls.set(id, await blobToDataUrl(prepared.blob));
            writeSettings(state => { state.masks = [mask, ...state.masks.filter(item => item.id !== id)].slice(0, MASK_LIMIT); });
            setStatus('');
            if (!doc) return;
            if (target === 'page') setPageShape({type: 'mask', mask});
            else if (target && findElement(target)) setMaskShape(target, mask); else await addShape('mask', mask);
        } catch (error) { console.warn('[千幕] 蒙版没能读入', error); setStatus(error?.message || '蒙版没能读入'); }
    });
    function pickImage(target) {
        if (exportJob) return;
        pickTarget = target; imageInput.value = ''; imageInput.click();
    }
    imageInput.addEventListener('change', async () => {
        const file = imageInput.files?.[0], target = pickTarget;
        pickTarget = null; imageInput.value = '';
        if (!file || !doc || !store) return;
        setStatus('正在读入图片…', true);
        try { await adoptImage(target, await prepareImage(file, {document})); }
        catch (error) { console.warn('[千幕] 书摘成图：本地图片没能读入', error); setStatus(error?.message || '图片没能读入'); }
    });
    // 背景图层：页面属性「背景图」管的是每页（与续页底版）最下面的那一层；没有就加上。
    const layoutsOf = value => [...value.pages, value.restLayout];
    const bgLayers = (value = doc) => value ? layoutsOf(value).flatMap(layout => layout.elements.filter(element => element.bg)) : [];
    function setBackground(apply, options = {}) {
        return change(value => {
            const height = pageHeight(value);
            for (const layout of layoutsOf(value)) {
                let layer = layout.elements.find(element => element.bg);
                if (!layer) { layer = makeBackgroundLayer({}, height); layout.elements.unshift(layer); }
                apply(layer);
            }
        }, options);
    }
    // 本地与链接的图都存进本机成图图片；放进图片框或背景图时，原来的头像绑定去掉。
    async function adoptImage(target, prepared) {
        const id = newId('img');
        await store.putImage(id, prepared.blob, prepared.w, prepared.h);
        if (!doc) return;
        imageUrls.set(id, URL.createObjectURL(prepared.blob));
        animInfo.set(id, prepared.anim || null);
        if (target === 'bg') await setBackground(layer => { layer.image = {id, w: prepared.w, h: prepared.h, cx: 0.5, cy: 0.5, zoom: 1}; delete layer.bind; }, {reflow: false});
        else if (target === 'redact') { const r = redactImageRatio(prepared.w, prepared.h); await setRedactStyle({look: 'image', image: {id, ...(r ? {r} : {})}}); }
        else await edit(target, element => { element.image = {id, w: prepared.w, h: prepared.h, cx: 0.5, cy: 0.5, zoom: 1}; delete element.bind; }, {reflow: false});
        // 动图存不下（超过 16MB 或边长 2560）时存的是第一帧：说一声，不悄悄变成静图。
        if (prepared.dropped) warn(prepared.dropped === 'bytes' ? '动图超过 16MB，存成了静图（第一帧）' : '动图边长超过 2560，存成了静图（第一帧）');
        else setStatus('');
        renderPanel(); renderMini(); renderLayers();
    }
    // 排版台是模态框，ST 的提示条在它下面看不见：提示时把提示条挪进排版台，关掉时再挪回去。
    function warn(text) {
        setStatus(text);
        try { notify(text); } catch (error) { console.warn('[千幕] 书摘成图：提示没弹出', text, error); }
        const container = document.getElementById('toast-container');
        if (container && dialog.open && !dialog.contains(container)) dialog.append(container);
    }
    // 链接：浏览器直接取（不经代理），按文件头认是不是图，存到本机，与本地选图一样。
    async function pickLink(anchor, target) {
        if (exportJob) return;
        const link = await askText(anchor, '图片链接', '', [], {maxLength: 2000});
        if (!link || !doc || !store) return;
        setStatus('正在读入图片…', true);
        try { await adoptImage(target, await prepareImage(await fetchImageLink(link), {document})); }
        catch (error) { console.warn('[千幕] 书摘成图：链接的图没能读入', error); warn(error?.message || '图片没能读入'); }
    }
    // 角色头像：图片框（头像框）与背景图绑定一张头像，挑选浮层与工具条的头像框同一个。
    function openAvatarPicker(anchor, target) {
        if (!doc || exportJob) return;
        const current = target === 'bg' ? bgLayers()[0]?.bind : findElement(target)?.bind;
        let characters = [], personas = [];
        try { characters = avatars.characters(); } catch (error) { console.warn('[千幕] 书摘成图：角色列表读不出', error); }
        try { personas = avatars.personas?.() || []; } catch (error) { console.warn('[千幕] 书摘成图：人设列表读不出', error); }
        const picker = buildAvatarPicker({ui, characters, personas, related: relatedAvatars(characters, personas), current, thumb: avatarThumb, onPick: bind => { closePop(); setAvatarBind(target, bind); }});
        if (openPop(anchor, picker.node)) picker.focus();
    }
    // 本摘录相关的角色与人设（这张稿本来那条摘录在前，再是插入的几段）：CHAR 选它绑「这条摘录的角色」（换摘录跟着换），
    // USER 按名字认出人设、选它就绑那一个人设。
    function relatedAvatars(characters, personas) {
        const main = content?.origin || null, chars = [], users = [], seenChar = new Set(), seenUser = new Set();
        const charFileOf = origin => normalizeAvatarFile(origin?.avatar) || normalizeAvatarFile(avatars.charFile?.(origin) || '');
        for (const origin of [main, ...originsOf(doc).values()].filter(Boolean)) {
            const file = charFileOf(origin), name = origin.char || characters.find(item => item.file === file)?.name || '';
            if (file && name && !seenChar.has(file)) { seenChar.add(file); chars.push({name, file, bind: origin === main ? {avatar: 'char'} : {avatar: 'char', from: origin.id}}); }
            const persona = origin.user ? personas.find(item => item.name === origin.user) : null;
            if (persona && !seenUser.has(persona.file)) { seenUser.add(persona.file); users.push({name: persona.name, file: persona.file, bind: {avatar: 'pick', kind: 'user', file: persona.file, name: persona.name}}); }
        }
        return {chars, users};
    }
    function setAvatarBind(target, raw) {
        if (!doc || exportJob) return;
        // 从头像列表换回「这条摘录的角色」时，原来选的出处留着；出处下拉给了 from（含「原摘录」）就照它。
        const keepFrom = (old, next) => next.avatar === 'char' && !('from' in next) && old?.avatar === 'char' && old.from ? {...next, from: old.from} : next;
        if (target === 'bg') {
            const bind = normalizeAvatarBind(keepFrom(bgLayers()[0]?.bind, raw));
            if (bind) void setBackground(layer => { layer.bind = bind; }).then(() => { renderPanel(); renderLayers(); });
            return;
        }
        const element = findElement(target), bind = element && normalizeAvatarBind(keepFrom(element.bind, raw));
        if (!bind) return;
        if (cropping === target) toggleCrop(target);
        void edit(target, item => { item.bind = bind; }, {reflow: true}).then(() => { renderPanel(); renderMini(); renderLayers(); });
    }
    // 分镜图库：当前聊天的图库（只读）。取不到或没有图时不出这一项。
    function readGallery() {
        if (typeof gallery !== 'function') return null;
        try { const data = gallery(); return data?.records?.length ? data : null; }
        catch (error) { console.warn('[千幕] 书摘成图：分镜图库读不出', error); return null; }
    }
    const imageSources = () => { const withGallery = !!readGallery(); return IMAGE_SOURCES.filter(([key]) => key !== 'gallery' || withGallery); };
    function openGalleryPicker(anchor, target) {
        if (!doc || exportJob) return;
        const data = readGallery();
        if (!data) { setStatus('图库里还没有图'); return; }
        const picker = buildGalleryPicker({ui, gallery: data, onPick: record => { closePop(); void pickGallery(data.src(record), target); }});
        if (openPop(anchor, picker.node)) picker.focus();
    }
    // 选中的图复制进本机成图图片（与本地、链接一样），图库里的原图不动。
    async function pickGallery(url, target) {
        if (!doc || !store || exportJob) return;
        setStatus('正在读入图片…', true);
        try { await adoptImage(target, await prepareImage(await fetchGalleryImage(url), {document})); }
        catch (error) { console.warn('[千幕] 书摘成图：图库的图没能读入', url, error); warn(error?.message || '图片没能读入'); }
    }
    // 图片来源菜单（工具条上的「选图」「换图」）：本地、链接、角色头像、图库。
    function openImageSource(key, target, anchor) {
        if (key === 'local') pickImage(target);
        else if (key === 'link') void pickLink(anchor, target);
        else if (key === 'avatar') openAvatarPicker(anchor, target);
        else if (key === 'gallery') openGalleryPicker(anchor, target);
    }
    function openImageSourceMenu(anchor, target) {
        const list = make('div', 'qm-xs-menu'); list.setAttribute('role', 'menu');
        for (const [key, label, iconName] of imageSources()) {
            const item = menuRow(label, () => { closePop(); openImageSource(key, target, anchor); });
            item.querySelector('button').prepend(icon(iconName));
            list.append(item);
        }
        openPop(anchor, list);
    }

    // ── 浮层：菜单、取色、询问 ────────────────────────────────────────────
    // 再点一下打开这个浮层的按钮就收起（菜单、取色盘都一样）；返回 false 表示这次是收起。
    function openPop(anchor, content, onClose = null) {
        if (!pop.hidden && popAnchor && popAnchor === anchor) { closePop(); return false; }
        closePop();
        popAnchor = anchor; anchor?.setAttribute?.('aria-expanded', 'true');
        pop.replaceChildren(content); pop.hidden = false; popClose = onClose;
        placePop();
        return true;
    }
    // 放在打开它的按钮下面（放不下放上面），只在看得见的那一块里：手机唤起键盘时排版台变矮（或可见区只剩上面一截），
    // 浮层跟着重放，随工具窗一起上去，不留在键盘底下。
    function placePop() {
        if (pop.hidden || !popAnchor) return;
        const box = dialog.getBoundingClientRect(), rect = popAnchor.getBoundingClientRect(), vv = view.visualViewport;
        const seeTop = Math.max(box.top, vv ? vv.offsetTop : box.top), seeBottom = Math.min(box.bottom, vv ? vv.offsetTop + vv.height : box.bottom);
        const width = pop.offsetWidth, height = pop.offsetHeight, high = seeTop - box.top + 8, low = seeBottom - box.top - 8;
        const left = clamp(rect.left - box.left, 8, Math.max(8, box.width - width - 8));
        let topAt = rect.bottom - box.top + 6;
        if (topAt + height > low) topAt = rect.top - box.top - height - 6;
        topAt = Math.max(high, Math.min(topAt, low - height));
        pop.style.left = `${left}px`; pop.style.top = `${topAt}px`;
    }
    // 排版台自己不卷动（聚焦输入框时浏览器会把 overflow: hidden 的它卷上去，露出一块空底）。
    const onViewportChange = () => { if (dialog.scrollTop || dialog.scrollLeft) dialog.scrollTo(0, 0); placePop(); };
    view.addEventListener?.('resize', onViewportChange);
    view.visualViewport?.addEventListener?.('resize', onViewportChange);
    view.visualViewport?.addEventListener?.('scroll', onViewportChange);
    dialog.addEventListener('scroll', () => { if (dialog.scrollTop || dialog.scrollLeft) dialog.scrollTo(0, 0); });
    function closePop() {
        if (pop.hidden) return;
        pop.hidden = true; pop.replaceChildren();
        popAnchor?.setAttribute?.('aria-expanded', 'false'); popAnchor = null;
        const done = popClose; popClose = null; done?.();
    }
    // 在画面上取色时浮层留着（取到的色要填回去）；点的是打开它的按钮时留给按钮自己收起。
    dialog.addEventListener('pointerdown', event => {
        if (pop.hidden || picking || pop.contains(event.target) || popAnchor?.contains?.(event.target)) return;
        // 模板说明那一层开着时，底下贴了一半代码的模板菜单留着。
        if (!event.target.closest?.('.qm-xs-color, .qm-xs-guide')) closePop();
    }, true);
    function menuRow(label, action, {current: isNow = false, extra = []} = {}) {
        const row = make('div', `qm-xs-menu-row${isNow ? ' is-current' : ''}`);
        const main = make('button', 'qm-xs-menu-main', label); main.type = 'button';
        main.addEventListener('click', action);
        row.append(main, ...extra);
        return row;
    }
    function openLayerMenu(anchor) {
        const list = make('div', 'qm-xs-menu');
        for (const [where, label, name] of [['top', '置于顶层', 'top'], ['up', '上移一层', 'up'], ['down', '下移一层', 'down'], ['bottom', '置于底层', 'bottom']]) {
            const row = menuRow(label, () => { closePop(); arrange(where); });
            row.querySelector('button').prepend(icon(name));
            list.append(row);
        }
        openPop(anchor, list);
    }
    // suggestions：输入框下拉里给的现成选项（比如已有的分组名）。
    function askText(anchor, title, value = '', suggestions = [], {maxLength = 40} = {}) {
        return new Promise(resolve => {
            const box = make('form', 'qm-xs-ask'), input = make('input');
            input.value = value; input.maxLength = maxLength;
            if (suggestions.length) {
                const list = make('datalist'); list.id = newId('xs-list');
                for (const name of suggestions) { const option = make('option'); option.value = name; list.append(option); }
                input.setAttribute('list', list.id); box.append(list);
            }
            const row = make('div', 'qm-xs-ask-row');
            let settled = false;
            const finish = result => { if (settled) return; settled = true; resolve(result); closePop(); };
            row.append(textButton('取消', () => finish(null)), textButton('确定', () => finish(input.value.trim() || null), 'is-primary'));
            box.append(make('div', 'qm-xs-ask-title', title), input, row);
            box.addEventListener('submit', event => { event.preventDefault(); finish(input.value.trim() || null); });
            closePop();
            openPop(anchor, box, () => { if (!settled) { settled = true; resolve(null); } });
            input.focus(); input.select();
        });
    }
    function askConfirm(anchor, text, okLabel = '确定') {
        return new Promise(resolve => {
            const box = make('div', 'qm-xs-ask'), row = make('div', 'qm-xs-ask-row');
            let settled = false;
            const finish = result => { if (settled) return; settled = true; resolve(result); closePop(); };
            row.append(textButton('取消', () => finish(false)), textButton(okLabel, () => finish(true), 'is-danger'));
            box.append(make('div', 'qm-xs-ask-title', text), row);
            closePop();
            openPop(anchor, box, () => { if (!settled) { settled = true; resolve(false); } });
        });
    }
    // ── 取色：有屏幕取色器的浏览器直接取屏幕上的色；没有时在画面上点一下，按导出的画法把这一页画一遍、读那一点 ──
    function endPick() {
        if (!picking) return;
        const was = picking; picking = null;
        dialog.classList.remove('is-picking');
        was.trigger?.setAttribute('aria-pressed', 'false');
        void was.raster.then(node => { if (node) node.width = node.height = 0; }, error => console.warn('[千幕] 取色用的画面没画好', error));
    }
    async function rasterForPick() {
        const page = currentPage(), info = currentLayout(), images = new Map();
        await prepareRedaction(doc, view);
        await prepareInk();
        for (const id of new Set(imageIdsOf(doc))) {
            const url = await exportImageData(id);
            if (url) images.set(id, url);
        }
        const context = {families: new Map(), imageSrc: id => images.get(id) || '', grainTile, omitHidden: true, clipPage: true}, css = `${BASE_CSS}\n${doc.template.css}`;
        context.fx = await pageFxMap(document, doc, page, info, context, css);
        return renderPageCanvas(document, doc, page, info, context, css, {blurRegion});
    }
    function startPagePick(onHex, trigger) {
        endPick();
        picking = {onHex, trigger, raster: rasterForPick()};
        const state = picking;
        state.raster.catch(error => { console.warn('[千幕] 画面取色没成', error); if (picking === state) { setStatus('这一页没能取色'); endPick(); } });
        dialog.classList.add('is-picking'); trigger?.setAttribute('aria-pressed', 'true');
    }
    async function pickColor(onHex, trigger) {
        if (!doc || exportJob) return;
        if (typeof view.EyeDropper === 'function') {
            try {
                const result = await new view.EyeDropper().open();
                const hex = cssColorHex(result?.sRGBHex);
                if (hex) onHex(hex);
            } catch (error) {
                if (error?.name === 'AbortError') return;
                console.warn('[千幕] 屏幕取色没成，改在画面上取', error);
                startPagePick(onHex, trigger);
            }
            return;
        }
        startPagePick(onHex, trigger);
    }
    async function pickAt(event) {
        const state = picking, p = point(event);
        try {
            const raster = await state.raster;
            if (picking !== state) return;
            const x = clamp(Math.floor(p.x), 0, raster.width - 1), y = clamp(Math.floor(p.y), 0, raster.height - 1);
            const [r, g, b] = raster.getContext('2d', {willReadFrequently: true}).getImageData(x, y, 1, 1).data;
            state.onHex(rgbHex([r, g, b]));
        } catch (error) { console.warn('[千幕] 画面取色没成', error); setStatus('这一页没能取色'); }
        finally { if (picking === state) endPick(); }
    }
    // ── 色盘格子（随账户，可增删）──
    const savedSwatches = () => readSettings().swatches ?? [...DEFAULT_SWATCHES];
    function saveSwatches(list) { return writeSettings(state => { state.swatches = list.slice(0, SWATCH_LIMIT); }); }
    // 刚切到渐变时的起始样子：从当前颜色渐到换了色相的一个颜色。
    function defaultGradient(base) {
        const hsv = rgbHsv(hexRgb(base));
        const other = rgbHex(hsvRgb({h: (hsv.h + 60) % 360, s: Math.max(hsv.s, 0.5), v: Math.max(hsv.v, 0.65)}));
        return {mode: 'color', ends: 'one', angle: 90, stops: [{at: 0, color: base, alpha: 1}, {at: 1, color: other, alpha: 1}]};
    }
    // 取色盘：饱和度明度面板＋色相条＋R G B HEX（旁边是取色）；能用渐变的项上面多一排「纯色／渐变」（再点一下「渐变」回到纯色）。
    // 渐变：颜色／透明度、单边／双端、角度，色条上点一下加色标，拖动挪位置，往上下拖远或按删除键去掉（至少两个）。
    // state：{solid, grad}；onValue 收到同样形状的新值。
    // ref：这个颜色引用的色板格子（纯色或透明度渐变的底色；颜色渐变的色标各自带 ref）。palette：显示色板一排（改色板格子本身时不显示）；
    // head：放在最上面的几样（色板格子的名字与删除）；allowNone 给字串时是「无」那一格的名字（如效果的「原色」）。
    function openColorPicker(anchor, state, onValue, {allowNone = false, gradient = false, onClose = null, palette = true, head = null} = {}) {
        let solid = state.solid || '', grad = state.grad ? structuredClone(state.grad) : null, mode = grad ? 'grad' : 'solid', sel = 0, picked = false, removing = false;
        let solidRef = state.ref || null;
        const base = () => normalizeHex(solid, '') || doc?.ink || '#222222';
        // 当前改的是哪一个颜色：纯色；渐变「颜色」时是选中的色标；渐变「透明度」时是底色。
        const targetHex = () => mode === 'grad' && grad.mode === 'color' ? grad.stops[sel].color : base();
        let hex = targetHex(), hsv = rgbHsv(hexRgb(hex));
        const box = make('div', 'qm-xs-picker');
        const modeSeg = gradient ? segmented([{value: 'solid', label: '纯色'}, {value: 'grad', label: '渐变'}], mode, value => {
            if (value === mode) return;
            mode = value;
            if (mode === 'grad') { grad ??= defaultGradient(base()); sel = Math.min(sel, grad.stops.length - 1); }
            else solid = normalizeHex(solid, '') || (solid === 'none' ? 'none' : base());
            syncTarget(); refresh(); emit();
        }, {toggleOff: value => value === 'grad' ? 'solid' : undefined}) : null;
        // 渐变一组
        const gbox = make('div', 'qm-xs-grad');
        const kindSeg = make('div', 'qm-xs-grad-row');
        const typeSeg = segmented([{value: 'color', label: '颜色'}, {value: 'alpha', label: '透明度'}], grad?.mode || 'color', value => {
            grad.mode = value;
            if (value === 'alpha' && grad.stops.every(stop => stop.alpha === 1)) grad.stops[grad.stops.length - 1].alpha = 0;
            syncTarget(); refresh(); emit();
        });
        const endsSeg = segmented([{value: 'one', label: '单边'}, {value: 'both', label: '双端'}], grad?.ends || 'one', value => { grad.ends = value; refresh(); emit(); });
        kindSeg.append(typeSeg, endsSeg);
        const angle = slider({value: grad?.angle ?? 90, min: 0, max: 360, step: 1, unit: '°', label: '角度'}, value => { grad.angle = value; refresh(); emit(); });
        const bar = make('div', 'qm-xs-gbar'), barFill = make('div', 'qm-xs-gbar-fill'), handles = make('div', 'qm-xs-gbar-stops');
        bar.append(barFill, handles); bar.setAttribute('aria-label', '渐变色条');
        const alpha = slider({value: 100, min: 0, max: 100, step: 1, unit: '%', label: '色标不透明度'}, value => { grad.stops[sel].alpha = value / 100; refresh(); emit(); });
        gbox.append(kindSeg, angle, bar, alpha);
        // 纯色一组
        // 与千幕主题强调色的取色盘同一形式：饱和度明度面板、彩虹色相条（滑块填当前色相）、R G B 与 HEX 同排，最后是取色。
        const sv = make('div', 'qm-xs-sv'), marker = make('i');
        sv.append(marker); sv.setAttribute('role', 'slider'); sv.setAttribute('aria-label', '饱和度与明度'); sv.tabIndex = 0;
        const hue = make('input', 'qm-xs-hue'); hue.type = 'range'; hue.min = '0'; hue.max = '360'; hue.step = '1'; hue.setAttribute('aria-label', '色相');
        const hexRow = make('div', 'qm-xs-rgb'), hexInput = make('input');
        hexInput.maxLength = 7; hexInput.spellcheck = false; hexInput.autocomplete = 'off'; hexInput.setAttribute('aria-label', 'HEX 色值');
        const channels = [['R', '红色'], ['G', '绿色'], ['B', '蓝色']].map(([name, label]) => {
            const field = make('label', 'qm-xs-rgb-field'), input = make('input');
            input.type = 'number'; input.min = '0'; input.max = '255'; input.step = '1'; input.setAttribute('aria-label', label);
            field.append(make('span', '', name), input);
            return {field, input};
        });
        const hexField = make('label', 'qm-xs-rgb-field is-hex');
        hexField.append(make('span', '', 'HEX'), hexInput);
        const dropper = button('取色', 'eyedrop', event => pickColor(next => { setTarget(next); paint(true); }, event.currentTarget), {className: 'qm-xs-drop'});
        hexRow.append(...channels.map(item => item.field), hexField, dropper);
        const recent = make('div', 'qm-xs-swatches'), saved = make('div', 'qm-xs-swatches is-saved');
        if (allowNone) {
            const noneLabel = typeof allowNone === 'string' ? allowNone : '无';
            const none = make('button', 'qm-xs-swatch is-none'); none.type = 'button'; none.title = noneLabel; none.setAttribute('aria-label', noneLabel);
            none.addEventListener('click', () => {
                if (mode === 'grad') { mode = 'solid'; modeSeg?.setValue('solid'); }
                solid = 'none'; solidRef = null; picked = true; refresh(); onValue({solid: 'none', grad: null, ref: null});
            });
            recent.append(none);
        }
        const swatch = (color, onClick, className = '') => {
            const node = make('button', `qm-xs-swatch${className}`); node.type = 'button'; node.title = color; node.setAttribute('aria-label', color); node.style.background = color;
            node.addEventListener('click', () => onClick(color, node));
            return node;
        };
        const choose = color => { setTarget(color); paint(true); };
        for (const color of [...new Set([...recentColors, doc?.paper, doc?.ink].filter(Boolean))].slice(0, 8)) recent.append(swatch(color, choose));
        // 色板：点一格就引用它（改了这一格，引用它的颜色跟着变）；方形小格，引用着的那格带框。
        const currentRef = () => mode === 'grad' && grad.mode === 'color' ? grad.stops[sel]?.ref || null : solidRef;
        const slots = palette && doc?.palette?.length ? make('div', 'qm-xs-swatches is-palette') : null;
        for (const slot of slots ? doc.palette : []) {
            const node = swatch(slot.color, () => {
                setTarget(slot.color);
                if (mode === 'grad' && grad.mode === 'color') grad.stops[sel].ref = slot.id; else solidRef = slot.id;
                paint(true);
            }, ' is-slot');
            node.dataset.slot = slot.id; node.title = slot.name || slot.color; node.setAttribute('aria-label', `色板 ${slot.name || slot.color}`);
            slots.append(node);
        }
        const markSlots = () => { for (const node of slots?.children || []) node.setAttribute('aria-pressed', String(node.dataset.slot === currentRef())); };
        function renderSaved() {
            const list = savedSwatches();
            saved.classList.toggle('is-removing', removing);
            saved.replaceChildren(...list.map(color => swatch(color, (value, node) => {
                if (!removing) { choose(value); return; }
                if (saveSwatches(savedSwatches().filter(item => item !== value))) node.remove();
            })));
            const add = button('把当前颜色加进色盘', 'plus', () => {
                const current = targetHex();
                const next = [...savedSwatches().filter(item => item !== current), current];
                if (next.length > SWATCH_LIMIT) { setStatus(`色盘最多 ${SWATCH_LIMIT} 格`); return; }
                if (saveSwatches(next)) renderSaved();
            }, {className: 'qm-xs-swatch-tool'});
            const remove = button(removing ? '删完了' : '删除色盘里的颜色', removing ? 'check' : 'minus', () => { removing = !removing; renderSaved(); }, {className: 'qm-xs-swatch-tool'});
            remove.setAttribute('aria-pressed', String(removing));
            saved.append(add, remove);
        }
        renderSaved();
        box.append(...(head || []), ...(modeSeg ? [modeSeg] : []), gbox, sv, hue, hexRow, recent, ...(slots ? [slots] : []), saved);
        for (const {input} of channels) input.addEventListener('change', () => {
            const rgb = channels.map(item => clamp(Math.round(Number(item.input.value) || 0), 0, 255));
            setTarget(rgbHex(rgb)); paint(true);
        });
        function setTarget(next) {
            if (mode === 'grad' && grad.mode === 'color') { grad.stops[sel].color = next; delete grad.stops[sel].ref; } else { solid = next; solidRef = null; }
            hex = next; hsv = rgbHsv(hexRgb(hex));
        }
        function syncTarget() { hex = targetHex(); hsv = rgbHsv(hexRgb(hex)); }
        function emit() {
            picked = true;
            const ref = solid === 'none' ? null : solidRef;
            if (mode === 'grad') onValue({solid: solid === 'none' ? 'none' : normalizeHex(solid, ''), grad: normalizeGradient(grad), ref});
            else onValue({solid, grad: null, ref});
        }
        // 色条：色标位置照存的（双端时出图对称到另一半），底下垫棋盘格看透明。
        function paintBar() {
            const preview = gradientCss({...grad, ends: 'one', angle: 90}, base());
            barFill.style.background = preview;
            if (handles.children.length !== grad.stops.length) {
                handles.replaceChildren(...grad.stops.map((stop, index) => {
                    const node = make('button', 'qm-xs-gstop'); node.type = 'button';
                    node.setAttribute('aria-label', `色标 ${index + 1}`);
                    node.addEventListener('pointerdown', event => startStopDrag(event, node));
                    node.addEventListener('keydown', event => stopKey(event, node));
                    return node;
                }));
            }
            grad.stops.forEach((stop, index) => {
                const node = handles.children[index];
                node.style.left = `${stop.at * 100}%`;
                node.style.setProperty('--c', grad.mode === 'alpha' ? base() : stop.color);
                node.classList.toggle('is-on', index === sel);
                node.dataset.index = String(index);
            });
        }
        const sortStops = () => {
            const chosen = grad.stops[sel];
            grad.stops.sort((a, b) => a.at - b.at);
            sel = grad.stops.indexOf(chosen);
        };
        function startStopDrag(event, node) {
            event.preventDefault(); event.stopPropagation();
            sel = Number(node.dataset.index); syncTarget(); refresh();
            const rect = bar.getBoundingClientRect(), pointer = event.pointerId, startY = event.clientY;
            try { node.setPointerCapture(pointer); } catch (error) { console.warn('[千幕] 色标没能接住拖动', error); }
            let away = false;
            const move = moveEvent => {
                if (moveEvent.pointerId !== pointer) return;
                away = grad.stops.length > GRADIENT_STOPS.min && Math.abs(moveEvent.clientY - startY) > 36;
                node.classList.toggle('is-away', away);
                grad.stops[sel].at = Math.round(clamp((moveEvent.clientX - rect.left) / rect.width, 0, 1) * 1000) / 1000;
                sortStops(); paintBar(); emit();
            };
            const up = upEvent => {
                if (upEvent.pointerId !== pointer) return;
                node.removeEventListener('pointermove', move); node.removeEventListener('pointerup', up); node.removeEventListener('pointercancel', up);
                if (away) { grad.stops.splice(sel, 1); sel = Math.max(0, sel - 1); syncTarget(); refresh(); emit(); }
            };
            node.addEventListener('pointermove', move); node.addEventListener('pointerup', up); node.addEventListener('pointercancel', up);
        }
        function stopKey(event, node) {
            sel = Number(node.dataset.index);
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault();
                grad.stops[sel].at = Math.round(clamp(grad.stops[sel].at + (event.key === 'ArrowLeft' ? -0.01 : 0.01), 0, 1) * 1000) / 1000;
                sortStops(); refresh(); emit(); handles.children[sel]?.focus();
            } else if ((event.key === 'Delete' || event.key === 'Backspace') && grad.stops.length > GRADIENT_STOPS.min) {
                event.preventDefault(); grad.stops.splice(sel, 1); sel = Math.max(0, sel - 1); syncTarget(); refresh(); emit();
            }
        }
        bar.addEventListener('pointerdown', event => {
            if (event.target.closest('.qm-xs-gstop') || grad.stops.length >= GRADIENT_STOPS.max) return;
            const rect = bar.getBoundingClientRect(), at = Math.round(clamp((event.clientX - rect.left) / rect.width, 0, 1) * 1000) / 1000;
            grad.stops.push({at, ...sampleGradient(grad, at)});
            sel = grad.stops.length - 1; sortStops(); syncTarget(); refresh(); emit();
        });
        function refresh() {
            const inGrad = mode === 'grad';
            gbox.hidden = !inGrad;
            if (inGrad) {
                typeSeg.setValue(grad.mode); endsSeg.setValue(grad.ends);
                angle.setValue(grad.angle);
                const value = Math.round(grad.stops[sel].alpha * 100);
                alpha.setValue(value);
                paintBar();
            }
            paint(false);
        }
        function paint(send) {
            sv.style.backgroundImage = `linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,hsl(${hsv.h} 100% 50%))`;
            marker.style.left = `${hsv.s * 100}%`; marker.style.top = `${(1 - hsv.v) * 100}%`;
            hue.value = String(Math.round(hsv.h)); hue.style.setProperty('--hue', `hsl(${Math.round(hsv.h)} 100% 50%)`);
            if (document.activeElement !== hexInput) hexInput.value = hex;
            hexRgb(hex).forEach((value, index) => { if (document.activeElement !== channels[index].input) channels[index].input.value = String(value); });
            if (mode === 'grad') paintBar();
            markSlots();
            if (send) emit();
        }
        // 拖饱和度明度或色相时保留手上的 hsv（灰色换回色相会丢）。
        const fromHsv = () => { const keep = hsv; setTarget(rgbHex(hsvRgb(hsv))); hsv = keep; paint(true); };
        let pointer = null;
        const track = event => {
            const rect = sv.getBoundingClientRect();
            hsv = {...hsv, s: clamp((event.clientX - rect.left) / rect.width, 0, 1), v: clamp(1 - (event.clientY - rect.top) / rect.height, 0, 1)};
            fromHsv();
        };
        sv.addEventListener('pointerdown', event => { pointer = event.pointerId; try { sv.setPointerCapture(pointer); } catch { /* 已结束 */ } track(event); event.preventDefault(); });
        sv.addEventListener('pointermove', event => { if (event.pointerId === pointer) track(event); });
        sv.addEventListener('pointerup', () => { pointer = null; });
        hue.addEventListener('input', () => { hsv = {...hsv, h: Number(hue.value)}; fromHsv(); });
        hexInput.addEventListener('input', () => {
            const next = normalizeHex(hexInput.value.startsWith('#') ? hexInput.value : `#${hexInput.value}`);
            if (next) { setTarget(next); paint(true); }
        });
        refresh();
        openPop(anchor, box, () => {
            const used = picked ? targetHex() : '';
            if (used) { recentColors.splice(recentColors.indexOf(used) >>> 0, recentColors.includes(used) ? 1 : 0); recentColors.unshift(used); recentColors.length = Math.min(recentColors.length, 8); }
            onClose?.();
        });
    }
    // 色点：纯色、渐变（垫棋盘格看透明）或「无」。
    function paintDot(dot, state) {
        const none = !state.grad && state.solid === 'none';
        dot.classList.toggle('is-none', none);
        dot.style.background = state.grad ? `${gradientCss(state.grad, normalizeHex(state.solid, '') || doc?.ink || '#222222')},repeating-conic-gradient(#c8c8c8 0 25%,#fff 0 50%) 0 0/8px 8px`
            : none ? '' : state.solid;
        return none;
    }
    // 颜色项：圆点＋色值（点开取色盘），旁边是取色。state：{solid, grad}，没开渐变的项 grad 总是 null。
    function paintControl(state, onValue, options = {}) {
        const wrap = make('div', 'qm-xs-paint'), node = make('button', 'qm-xs-color'), dot = make('span', 'qm-xs-dot'), label = make('span', 'qm-xs-hex');
        node.type = 'button';
        const show = () => { const none = paintDot(dot, state); label.textContent = state.grad ? '渐变' : none ? '无' : state.solid; };
        show();
        node.append(dot, label);
        const set = next => { state = next; show(); onValue(next); };
        node.addEventListener('click', () => openColorPicker(node, state, set, options));
        wrap.append(node, button('取色', 'eyedrop', event => pickColor(hex => set({solid: hex, grad: null}), event.currentTarget), {className: 'qm-xs-drop'}));
        return wrap;
    }
    const colorControl = (value, onValue, options = {}, ref = null) => paintControl({solid: value, grad: null, ref}, next => onValue(next.solid, next.ref), options);
    // 选项栏里的小色块：只有颜色，点开同一个取色盘（色值与吸管都在取色盘里）。
    function swatchControl(label, state, onValue, options = {}) {
        const node = make('button', 'qm-xs-swatch-btn'), dot = make('span', 'qm-xs-dot');
        node.type = 'button'; node.setAttribute('aria-label', label);
        const show = () => { const none = paintDot(dot, state); node.title = `${label}：${state.grad ? '渐变' : none ? '无' : state.solid}`; };
        node.append(dot); show();
        node.addEventListener('click', () => openColorPicker(node, state, next => { state = next; show(); onValue(next); }, options));
        return node;
    }
    // 一行里并排的几样控件（选项栏），tag 是控件前的小字名。
    const bar = (...nodes) => { const node = make('div', 'qm-xs-bar'); node.append(...nodes.filter(Boolean)); return node; };
    const tag = text => make('span', 'qm-xs-tag', text);
    const caret = () => { const node = icon('caret'); node.classList.add('is-caret'); return node; };
    // 带图标的下拉：按钮上是当前项的图标（showName 时带名字）与小箭头，点开是一列「图标＋名字」，再点一下按钮收起。
    // options：[[值, 名字, 图标]]；actions：列表下面另起的几行 [名字, 图标, 动作]；shown：当前值不在 options 里时按钮上显示的 [名字, 图标]。
    function iconMenu(label, options, value, onValue, {showName = false, actions = [], shown = null} = {}) {
        const node = make('button', `qm-xs-dd${showName ? ' has-name' : ''}`); node.type = 'button';
        node.title = label; node.setAttribute('aria-label', label); node.setAttribute('aria-haspopup', 'menu');
        let now = value;
        const show = () => {
            const option = options.find(([key]) => key === now), [name, iconName] = option ? [option[1], option[2]] : shown || ['', 'more'];
            node.replaceChildren(icon(iconName), ...(showName ? [make('span', 'qm-xs-dd-name', name)] : []), caret());
            node.title = name ? `${label}：${name}` : label;
        };
        node.addEventListener('click', () => {
            const list = make('div', 'qm-xs-menu'); list.setAttribute('role', 'menu');
            const add = (name, iconName, action, current = false, className = '') => {
                const item = menuRow(name, action, {current});
                if (className) item.classList.add(className);
                item.querySelector('button').prepend(icon(iconName));
                list.append(item);
            };
            for (const [key, name, iconName] of options) add(name, iconName, () => { closePop(); if (key === now) return; now = key; show(); onValue(key); }, key === now);
            actions.forEach(([name, iconName, action, decorate], index) => { add(name, iconName, () => { closePop(); action(); }, false, index ? '' : 'is-split'); decorate?.(list.lastElementChild); });
            openPop(node, list);
        });
        show();
        node.setValue = next => { now = next; show(); };
        return node;
    }
    // 粗细：可直接输入的小框（px）＋常用值下拉。
    const WIDTH_PRESETS = [0.5, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32];
    function widthCombo(value, onValue, {min = 0, max = 40, label = '粗细'} = {}) {
        const wrap = make('div', 'qm-xs-combo'), input = make('input');
        input.type = 'number'; input.min = String(min); input.max = String(max); input.step = '0.5'; input.setAttribute('aria-label', label);
        const text = number => String(round(number));
        const set = next => { value = next; input.value = text(next); onValue(next); };
        input.value = text(value); input.title = label;
        input.addEventListener('change', () => {
            const next = Number(input.value);
            if (!Number.isFinite(next) || input.value === '') { input.value = text(value); return; }
            set(round(clamp(next, min, max)));
        });
        const open = button(`${label}常用值`, '', () => {
            const list = make('div', 'qm-xs-menu is-narrow'); list.setAttribute('role', 'menu');
            for (const preset of WIDTH_PRESETS.filter(item => item >= min && item <= max)) {
                list.append(menuRow(`${preset} px`, () => { closePop(); if (preset !== value) set(preset); }, {current: preset === value}));
            }
            openPop(open, list);
        }, {className: 'qm-xs-combo-open'});
        open.append(caret());
        wrap.append(input, make('span', 'qm-xs-unit', 'px'), open);
        return wrap;
    }
    // 小数字框（边数、角数这类整数）。
    function numberField(label, value, {min, max}, onValue) {
        const input = make('input', 'qm-xs-num');
        input.type = 'number'; input.min = String(min); input.max = String(max); input.step = '1'; input.value = String(value); input.setAttribute('aria-label', label);
        input.addEventListener('change', () => {
            const next = Math.round(Number(input.value));
            if (!Number.isFinite(next) || input.value === '') { input.value = String(value); return; }
            value = clamp(next, min, max); input.value = String(value); onValue(value);
        });
        return input;
    }
    // ── 属性面板 ──────────────────────────────────────────────────────────
    // 行加到 rowTarget：平时是面板本身，样式、位置两组各在一个 fieldset 里，锁住时整组停用。
    let rowTarget = panelBody;
    function row(label, ...controls) {
        const node = make('div', 'qm-xs-row');
        node.append(make('span', 'qm-xs-row-label', label), ...controls);
        rowTarget.append(node);
        return node;
    }
    function group(disabled) {
        const node = make('fieldset', 'qm-xs-group');
        node.disabled = disabled;
        panelBody.append(node);
        rowTarget = node;
        return node;
    }
    // 滑杆＋数字框＋单位。单位那一格总是占着（没有单位也空着），各行的滑杆与数字框一样长、对齐；滑杆左边一段按当前值填色（--p）。
    function slider({value, min, max, step, unit = '', digits = 0, label = ''}, onValue) {
        const wrap = make('div', 'qm-xs-slider'), range = make('input', 'qm-xs-range'), number = make('input');
        range.type = 'range'; range.min = String(min); range.max = String(max); range.step = String(step);
        number.type = 'number'; number.min = String(min); number.max = String(max); number.step = String(step);
        if (label) { range.setAttribute('aria-label', label); number.setAttribute('aria-label', label); }
        const fill = () => range.style.setProperty('--p', `${Math.round((Number(range.value) - min) / (max - min || 1) * 1000) / 10}%`);
        const set = next => { range.value = String(next); number.value = Number(next).toFixed(digits); fill(); };
        set(clamp(Number(value) || 0, min, max));
        range.addEventListener('input', () => { number.value = Number(range.value).toFixed(digits); fill(); onValue(Number(range.value)); });
        number.addEventListener('change', () => {
            const next = Number(number.value);
            if (!Number.isFinite(next)) { set(range.value); return; }
            set(clamp(next, min, max)); onValue(clamp(next, min, max));
        });
        wrap.append(range, number, make('span', 'qm-xs-unit', unit));
        wrap.setValue = next => set(clamp(Number(next) || 0, min, max));
        return wrap;
    }
    // 文字的分段按钮；toggleOff 同 iconSegmented（再点一下已选的改成什么）。
    function segmented(options, value, onValue, {toggleOff = null} = {}) {
        const wrap = make('div', 'qm-xs-seg');
        let now = value;
        const mark = next => { now = next; options.forEach((option, index) => wrap.children[index]?.setAttribute('aria-pressed', String(option.value === next))); };
        for (const option of options) {
            const node = make('button', '', option.label); node.type = 'button';
            if (option.title) node.title = option.title;
            node.addEventListener('click', () => {
                const next = option.value === now && toggleOff ? toggleOff(option.value) : option.value;
                if (next === undefined || next === now) return;
                mark(next); onValue(next);
            });
            wrap.append(node);
        }
        mark(value); wrap.setValue = mark;
        return wrap;
    }
    function computedOf(element) {
        let node = nodeOf(element.id), probe = null;
        // 有效果的图层框里只有效果图（框的颜色、边框都清掉了）：照原样另画一个看不见的副本来读模板给的样式。
        if (node?.classList.contains('qm-fxhost')) {
            const page = pageOf(element.id);
            probe = buildElement(document, doc, page, element, layoutFor(page), editorContext(), 1);
            probe.style.visibility = 'hidden';
            node.after(probe); node = probe;
        }
        const style = node ? view.getComputedStyle(node) : null;
        if (probe) queueMicrotask(() => probe.remove());
        const size = Number.parseFloat(style?.fontSize) || 24;
        const lh = Number.parseFloat(style?.lineHeight);
        const ls = Number.parseFloat(style?.letterSpacing);
        return {
            size: Math.round(size), lh: Number.isFinite(lh) ? round(lh / size) : 1.6, ls: Number.isFinite(ls) ? round(ls / size) : 0,
            color: cssColorHex(style?.color) || doc.ink, align: ['left', 'center', 'right', 'justify'].includes(style?.textAlign) ? style.textAlign : 'left',
            weight: Number(style?.fontWeight) || 400, indent: round((Number.parseFloat(style?.textIndent) || 0) / size),
            gap: round((Number.parseFloat(style?.getPropertyValue('--qm-gap')) || 0.55)),
            stroke: cssColorHex(style?.borderTopColor) || doc.ink, strokeWidth: Number.parseFloat(style?.borderTopWidth) || 0,
            radius: Number.parseFloat(style?.borderTopLeftRadius) || 0, fill: cssColorHex(style?.backgroundColor) || 'none',
            // 隐藏的元素读不到样式，按它自己记的值或 1。
            opacity: style && !element.hidden ? Number(style.opacity) : element.props?.opacity ?? 1, nameColor: cssColorHex(style?.getPropertyValue('--qm-who')) || '',
            blend: style && !element.hidden && BLEND_MODES.includes(style.mixBlendMode) ? style.mixBlendMode : element.props?.blend || 'normal',
            ...(svgStroke(element) ? {stroke: element.props?.stroke || cssColorHex(style?.color) || doc.ink, strokeWidth: strokeWidthOf(element)} : {}),
        };
    }
    // 改样式：ids 里样式没锁的一起改。patch 是 {键: 值}（undefined 表示去掉），也可以是按元素给 patch 的函数。
    // 只改 CSS 的项只换行内样式；描边画在 SVG 里的（线条、形状、用了新线型或渐变的框）要重建这个框。
    const STROKE_KEYS = new Set(['stroke', 'strokeWidth', 'dash', 'dashStyle', 'dashGap', 'strokeGrad', 'radius', 'wave']);
    // 按住着正在改的文本框里的一截时：字体、字号、颜色只改那一截（局部样式）；别的项照常改整个框。
    const SPAN_PATCH = {font: 'font', size: 'size', color: 'color'};
    function spanHoldFor(ids) {
        if (editing?.kind !== 'text' || !editing.panelHold || !editing.hold || ids.length !== 1 || ids[0] !== editing.id) return null;
        const element = findElement(editing.id);
        return element && !styleLocked(element) ? editing.hold : null;
    }
    function setSpanPatch(sel, patch) { trackEdit(); setEditSpans(applySpanStyle(editing.spans, sel.s, sel.e, patch), sel); return Promise.resolve(); }
    function setStyles(ids, patch, reflow = false) {
        const held = typeof patch === 'function' ? null : spanHoldFor(ids);
        if (held && Object.keys(patch).every(key => SPAN_PATCH[key])) return setSpanPatch(held, Object.fromEntries(Object.entries(patch).map(([key, value]) => [SPAN_PATCH[key], value])));
        const targets = ids.map(findElement).filter(item => item && !styleLocked(item));
        if (!targets.length) return Promise.resolve();
        const patches = new Map(targets.map(item => [item.id, typeof patch === 'function' ? patch(item) : patch]));
        const keys = [...new Set([...patches.values()].flatMap(Object.keys))];
        const apply = (item, values) => { for (const [key, value] of Object.entries(values)) { if (value === undefined) delete item.props[key]; else item.props[key] = value; } };
        const restyle = targets.every(item => {
            const values = patches.get(item.id), after = {...item, props: {...item.props, ...values}};
            return Object.keys(values).every(key => !(STROKE_KEYS.has(key) && (item.kind === 'line' || svgStroke(item) || svgStroke(after))));
        });
        return change(next => { for (const target of targets) { const item = findIn(next, target.id); if (item) apply(item, patches.get(target.id)); } },
            {key: `${targets.map(item => item.id).join(',')}:${keys.join('+')}`, reflow, paint: {elements: targets.map(item => item.id), restyle}});
    }
    const setStyle = (ids, key, value, reflow) => setStyles(ids, {[key]: value}, reflow);
    const setProp = (element, key, reflow) => value => setStyle([element.id], key, value, reflow);
    // 矩形、圆、图片框的描边从 CSS 边框改由 SVG 画时，把模板类给的粗细、颜色、圆角记下来，样子不跳。
    function strokeBake(item) {
        if (item.kind !== 'rect' && item.kind !== 'ellipse' && item.kind !== 'image') return {};
        const c = computedOf(item), p = item.props, out = {};
        if (p.strokeWidth === undefined) out.strokeWidth = c.strokeWidth || 2;
        if (p.stroke === undefined) out.stroke = c.stroke;
        if (p.radius === undefined && item.kind !== 'ellipse' && !item.shape && c.radius) out.radius = c.radius;
        return out;
    }
    // 颜色项改成纯色或渐变：渐变存在 gradKey，纯色仍记在 key（透明度渐变用它当底色）。
    function setPaint(ids, key, gradKey, {solid, grad, ref = null}) {
        // 按住着文本框里的一截时，字色的纯色只改那一截（渐变没有局部的，照常改整个框）。
        const held = key === 'color' && !grad ? spanHoldFor(ids) : null;
        if (held) { const value = solid && solid !== 'none' ? solid : undefined; return setSpanPatch(held, {color: value, refs: {color: value ? ref || null : null}}); }
        return setStyles(ids, item => ({[key]: solid || undefined, [gradKey]: grad || undefined, refs: refsWith(item.props.refs, key, solid && solid !== 'none' ? ref : null),
            ...(grad && key === 'stroke' ? strokeBake(item) : {})}), false);
    }
    const paintRow = (label, element, key, gradKey, fallback, options = {}) => row(label, paintControl({solid: element.props[key] || fallback, grad: element.props[gradKey] || null, ref: element.props.refs?.[key]},
        next => setPaint([element.id], key, gradKey, next), {gradient: true, ...options}));
    // 纯图标的分段按钮。toggleOff(key)：再点一下已选的那个时改成什么（不给或返回 undefined 就不变），
    // 比如线型再点一下回到实线、描边的实线再点一下成为无描边。
    function iconSegmented(options, value, onValue, {toggleOff = null} = {}) {
        const wrap = make('div', 'qm-xs-seg is-icons');
        let now = value;
        const mark = key => { now = key; for (const node of wrap.children) if (node.dataset.key !== undefined) node.setAttribute('aria-pressed', String(node.dataset.key === String(key))); };
        for (const [key, label, iconName] of options) {
            const node = button(label, iconName, () => {
                const next = key === now && toggleOff ? toggleOff(key) : key;
                if (next === undefined || next === now) return;
                mark(next); onValue(next);
            });
            node.dataset.key = String(key);
            wrap.append(node);
        }
        mark(value); wrap.setValue = mark;
        return wrap;
    }
    // ── 形状、图框、描边与线型、模糊 ──────────────────────────────────────
    const sidesOf = type => type === 'polygon' ? {sides: 6} : type === 'star' ? {sides: 5} : {};
    function setShapeType(id, type) {
        const element = findElement(id);
        if (!element || styleLocked(element)) return;
        if (element.kind === 'image') {
            edit(id, item => { if (type === 'rect') delete item.shape; else if (item.shape?.type !== type) item.shape = {type, ...sidesOf(type)}; }).then(renderPanel);
            return;
        }
        const kind = type === 'rect' || type === 'ellipse' ? type : 'shape';
        if (element.kind === kind && (kind !== 'shape' || element.shape.type === type)) return;
        const c = computedOf(element);
        edit(id, item => {
            if (item.kind !== 'shape' && kind === 'shape') {
                // 换成别的形状：模板类画的是矩形框，把它给的填充与描边记到元素上再去掉类。
                item.props.fill ??= c.fill; item.props.stroke ??= c.stroke; item.props.strokeWidth ??= c.strokeWidth;
                item.cls = ''; item.base = '';
            }
            item.kind = kind;
            if (kind === 'shape') item.shape = {type, ...sidesOf(type)}; else delete item.shape;
        }, {reflow: false}).then(() => { renderPanel(); renderLayers(); });
    }
    // 换成导入的黑白蒙版：框宽不变，高按蒙版的比例；模板类画的填充记到元素上（蒙版形状只有填充）。
    function setMaskShape(id, mask) {
        const element = findElement(id);
        if (!element || styleLocked(element) || element.kind === 'image') return;
        const c = computedOf(element);
        edit(id, item => {
            if (item.kind !== 'shape') { item.props.fill ??= c.fill === 'none' ? doc.ink : c.fill; item.cls = ''; item.base = ''; }
            item.kind = 'shape'; item.shape = {type: 'mask', mask: {id: mask.id, w: mask.w, h: mask.h}};
            item.h = round(clamp(item.w * mask.h / Math.max(1, mask.w), 12, 4000));
        }, {reflow: false}).then(() => { renderPanel(); renderLayers(); renderOverlay(); });
    }
    // 形状一行：形状下拉（图标＋名字；形状元素的最后一行是导入黑白蒙版，图片框没有这一项），多边形、星形接着是边数／角数。
    function shapeRow(element) {
        const image = element.kind === 'image';
        const current = element.kind === 'shape' ? element.shape.type : image ? element.shape?.type || 'rect' : element.kind;
        const items = image ? SHAPE_ITEMS.filter(([type]) => FRAME_SHAPES.includes(type)) : SHAPE_ITEMS;
        const menu = iconMenu('形状', items, current, type => setShapeType(element.id, type), {showName: true, shown: ['蒙版', 'mask'],
            actions: image ? [] : [[current === 'mask' ? '换一张黑白蒙版' : '导入黑白蒙版', 'maskImport', () => importMask(element.id)]]});
        const shape = element.kind === 'shape' || image ? element.shape : null, star = shape?.type === 'star';
        const sides = shape?.type === 'polygon' || star
            ? [tag(star ? '角数' : '边数'), numberField(star ? '角数' : '边数', shape.sides, SIDES, value => edit(element.id, item => { if (item.shape) item.shape = {...item.shape, sides: value}; }))]
            : [];
        row('形状', bar(menu, ...sides));
    }
    function fillSwatch(element, c) {
        return swatchControl('填充', {solid: element.props.fill || c.fill, grad: element.props.fillGrad || null, ref: element.props.refs?.fill},
            next => setPaint([element.id], 'fill', 'fillGrad', next), {gradient: true, allowNone: true});
    }
    // 描边可以是「无」（粗细为 0）；从无改回来时用上次的粗细（这次打开期间记着），没有就 2px。
    const lastStrokeWidth = new Map();
    const strokeWidthNow = (element, c) => element.props.strokeWidth ?? c.strokeWidth;
    function strokeOff(element, c) {
        const width = strokeWidthNow(element, c);
        if (width > 0) lastStrokeWidth.set(element.id, width);
        return setStyles([element.id], {strokeWidth: 0, strokeGrad: undefined}, false);
    }
    const strokeBack = (element, c) => strokeWidthNow(element, c) > 0 ? {} : {strokeWidth: lastStrokeWidth.get(element.id) || 2};
    // 线型下拉：实线、方块虚线、圆点虚线；描边（c 给出时）最前面多一个「无描边」。
    const dashStyleOf = (element, none = false) => none ? 'none' : element.props.dashStyle || (element.props.dash ? 'dash' : 'solid');
    function lineStyleMenu(element, c = null) {
        const stroke = !!c, style = dashStyleOf(element, stroke && strokeWidthNow(element, c) === 0);
        const options = [...(stroke ? [['none', '无描边', 'noStroke']] : []), ['solid', '实线', 'solid'], ['dash', '方块虚线', 'dashed'], ['dot', '圆点虚线', 'dotted'],
            ...(stroke ? [] : [['wave', '波浪线', 'waved']])];
        return iconMenu('线型', options, style, value => {
            if (value === 'none') { void strokeOff(element, c).then(renderPanel); return; }
            void setStyles([element.id], item => ({dashStyle: value, dash: undefined, ...(value === 'solid' ? {} : strokeBake(item)), ...(stroke ? strokeBack(item, c) : {})}), false).then(renderPanel);
        });
    }
    // 虚线时下面多一行「间隙」（两段之间空出多少 px）。
    function gapRow(element, width, none = false) {
        const p = element.props, style = dashStyleOf(element, none);
        if (style === 'wave') {
            row('密度', slider({value: p.wave ?? WAVE_DENSITY.value, min: WAVE_DENSITY.min, max: WAVE_DENSITY.max, step: 1, label: '波浪密度'},
                value => setStyle([element.id], 'wave', value, false)));
            return;
        }
        if (style !== 'dash' && style !== 'dot') return;
        row('间隙', slider({value: p.dashGap ?? width * 2, min: 0, max: 120, step: 1, unit: 'px', label: '间隙'},
            value => setStyles([element.id], item => ({dashGap: value, ...(item.props.dashStyle ? {} : {dashStyle: 'dash', dash: undefined}), ...strokeBake(item)}), false)));
    }
    // 描边一排（选项栏）：描边色块、粗细、线型；fill 时最前面是填充色块。下面按需是间隙、圆角。
    function strokeRows(element, c, {radius = false, fill = false} = {}) {
        const p = element.props, none = strokeWidthNow(element, c) === 0;
        let touched = false;
        const color = swatchControl('描边', {solid: none ? 'none' : p.stroke || c.stroke, grad: none ? null : p.strokeGrad || null, ref: p.refs?.stroke}, next => {
            touched = true;
            if (next.solid === 'none' && !next.grad) { void strokeOff(element, c); return; }
            void setStyles([element.id], item => ({stroke: next.solid === 'none' ? undefined : next.solid || undefined, strokeGrad: next.grad || undefined,
                refs: refsWith(item.props.refs, 'stroke', next.solid && next.solid !== 'none' ? next.ref : null),
                ...(next.grad ? strokeBake(item) : {}), ...strokeBack(item, c)}), false);
        }, {gradient: true, allowNone: true, onClose: () => { if (touched) renderPanel(); }});
        const width = widthCombo(strokeWidthNow(element, c), value => {
            const was = strokeWidthNow(element, c);
            if (value === 0 && was > 0) lastStrokeWidth.set(element.id, was);
            void setStyle([element.id], 'strokeWidth', value, false).then(() => { if ((was === 0) !== (value === 0)) renderPanel(); });
        }, {max: 40, label: '描边粗细'});
        const parts = [color, width, lineStyleMenu(element, c)];
        if (fill) row('填充', bar(fillSwatch(element, c), tag('描边'), ...parts)); else row('描边', bar(...parts));
        gapRow(element, p.strokeWidth || c.strokeWidth || 2, none);
        if (radius) row('圆角', slider({value: p.radius ?? c.radius, min: 0, max: 400, step: 1, unit: 'px'}, setProp(element, 'radius', false)));
    }
    // 形状内模糊：模糊的是形状下面的画面；羽化让整个形状的边缘渐隐。第一次开模糊时把模板类给的填充记下来（出图时垫在模糊上面）。
    function blurRows(element, c) {
        const p = element.props;
        row('模糊', slider({value: p.blur ?? 0, min: 0, max: BLUR_LIMITS.blur, step: 1, unit: 'px', label: '模糊'},
            value => setStyles([element.id], item => ({blur: value || undefined, ...(value && item.props.fill === undefined && c.fill !== 'none' ? {fill: c.fill} : {})}), false)));
        row('羽化', slider({value: p.feather ?? 0, min: 0, max: 200, step: 1, unit: 'px', label: '羽化'}, value => setStyle([element.id], 'feather', value || undefined, false)));
    }
    function shapePanel(element) {
        const c = computedOf(element);
        shapeRow(element);
        if (element.shape?.type === 'mask') row('填充', bar(fillSwatch(element, c)));
        else strokeRows(element, c, {radius: element.kind === 'rect', fill: true});
        blurRows(element, c);
    }
    function imagePanel(element) {
        const c = computedOf(element);
        shapeRow(element);
        strokeRows(element, c, {radius: !element.shape});
    }
    // ── 效果（属性页「效果」一节，见 qianmu-excerpt-fx-panel.js）──────────────
    // 改效果：draft 时（拖滑杆）先算小图，松手（commit）再算原大；加、删、开关、挪先后要重画这一节。
    function setEffects(id, mutate, {draft = false, key = '', structural = false, preset = ''} = {}) {
        const element = findElement(id);
        if (!element || styleLocked(element) || exportJob) return Promise.resolve();
        if (draft) fxDraft.add(id); else fxDraft.delete(id);
        return change(value => {
            const item = findIn(value, id);
            if (!item) return;
            const effects = normalizeEffects(structuredClone(item.props.effects || []));
            mutate(effects);
            const next = normalizeEffects(effects);
            if (next.length) item.props.effects = next; else delete item.props.effects;
            if (preset && next.length) item.props.fxPreset = preset; else delete item.props.fxPreset;
        }, {key: key || `${id}:fx`, reflow: false, paint: {element: id}}).then(() => { if (structural) renderPanel(); });
    }
    function commitFx(id) {
        if (!fxDraft.delete(id)) return;
        const element = findElement(id);
        if (element) requestFx([element], pageOf(id));
    }
    function writePresets(mutate) { return writeSettings(state => mutate(state.fxPresets)); }
    function fxPanel(element) {
        const id = element.id;
        buildFxSection({
            ui, append: node => rowTarget.append(node), slider, segmented, openPop, closePop, menuRow, askText, askConfirm,
            colorSwatch: (label, state, onValue, options) => swatchControl(label, state, onValue, options),
            presets: () => readSettings().fxPresets,
            add: type => { const effect = createEffect(type); if (effect) void setEffects(id, list => { if (list.length < EFFECT_LIMIT) list.push(effect); }, {structural: true}); },
            update: (effectId, mutate, options = {}) => setEffects(id, list => { const effect = list.find(item => item.id === effectId); if (effect) mutate(effect); }, options),
            commit: () => commitFx(id),
            move: (effectId, step) => setEffects(id, list => {
                const at = list.findIndex(item => item.id === effectId), to = at + step;
                if (at >= 0 && to >= 0 && to < list.length) [list[at], list[to]] = [list[to], list[at]];
            }, {structural: true}),
            remove: effectId => setEffects(id, list => { const at = list.findIndex(item => item.id === effectId); if (at >= 0) list.splice(at, 1); }, {structural: true}),
            savePreset: name => {
                const effects = presetEffects(findElement(id)?.props.effects);
                if (!effects.length) return;
                const presetId = newId('fp');
                const ok = writePresets(list => { if (list.length >= FX_PRESET_LIMIT) { setStatus(`效果方案最多 ${FX_PRESET_LIMIT} 个`); return false; } list.push({id: presetId, name, effects}); });
                if (ok) { setStatus('已存为效果方案'); void edit(id, item => { if (item.props.effects) item.props.fxPreset = presetId; }, {reflow: false, keepName: true, paint: 'none'}); }
            },
            applyPreset: preset => {
                const effects = instantiatePreset(preset.effects);
                if (!effects.length) return;
                void setEffects(id, list => { list.splice(0, list.length, ...effects); }, {structural: true, preset: preset.id});
            },
            renamePreset: (presetId, name) => writePresets(list => { const found = list.find(item => item.id === presetId); if (found) found.name = name.slice(0, 20); }),
            deletePreset: presetId => writePresets(list => { const at = list.findIndex(item => item.id === presetId); if (at < 0) return false; list.splice(at, 1); }),
        }, element);
    }
    // ── 色板（页面属性「色板」一行）──────────────────────────────────────
    // 最前是色卡组（存下的几组颜色，点一组就按顺序换掉这份稿的色板；可存、改名、删）；然后是格子：点开改颜色（引用它的颜色跟着变）；
    // 末尾「＋」添一格、「－」进入删除（与色盘一样：再点格子就删，点「✓」结束；删了引用处的颜色留着）。
    let paletteRemoving = false;
    function paletteRow() {
        const wrap = make('div', `qm-xs-palette${paletteRemoving ? ' is-removing' : ''}`);
        const sets = readSettings().paletteSets || [], now = sets.find(set => samePaletteColors(doc.palette, set.colors));
        const group = button(now ? `色卡组：${now.name}` : '色卡组', 'swatchSet', event => openPaletteSetMenu(event.currentTarget), {className: 'qm-xs-swatch-tool has-flyout'});
        wrap.append(group);
        for (const slot of doc.palette || []) {
            const node = make('button', 'qm-xs-swatch is-slot'); node.type = 'button';
            node.dataset.slot = slot.id; node.style.background = slot.color; node.title = slot.color; node.setAttribute('aria-label', `色板 ${slot.color}`);
            node.addEventListener('click', () => { if (paletteRemoving) removeSlot(slot.id); else openSlotEditor(node, slot.id); });
            wrap.append(node);
        }
        if (!paletteRemoving && (doc.palette?.length || 0) < PALETTE_LIMIT) wrap.append(button('添加色板颜色', 'plus', event => addSlot(event.currentTarget), {className: 'qm-xs-swatch-tool'}));
        if (doc.palette?.length || paletteRemoving) {
            const remove = button(paletteRemoving ? '删完了' : '删除色板里的颜色', paletteRemoving ? 'check' : 'minus', () => { paletteRemoving = !paletteRemoving; closePop(); renderPanel(); }, {className: 'qm-xs-swatch-tool'});
            remove.setAttribute('aria-pressed', String(paletteRemoving));
            wrap.append(remove);
        }
        return wrap;
    }
    function addSlot() {
        if (!doc || exportJob) return;
        const id = nextSlotId(doc.palette);
        void change(value => { value.palette = [...(value.palette || []), {id, name: '', color: value.ink}]; }, {reflow: false, keepName: true, paint: 'none'}).then(() => {
            renderPanel();
            const chip = panelBody.querySelector(`.qm-xs-palette [data-slot="${id}"]`);
            if (chip) openSlotEditor(chip, id);
        });
    }
    function removeSlot(id) {
        if (!doc || exportJob) return;
        void change(value => { value.palette = (value.palette || []).filter(item => item.id !== id); if (!value.palette.length) { delete value.palette; paletteRemoving = false; } applyPalette(value); }, {reflow: false})
            .then(() => { renderPanel(); });
    }
    function openSlotEditor(anchor, id) {
        const slot = doc?.palette?.find(item => item.id === id);
        if (!slot) return;
        openColorPicker(anchor, {solid: slot.color, grad: null}, next => {
            const hex = normalizeHex(next.solid, '');
            if (!hex) return;
            anchor.style.background = hex; anchor.title = hex;
            void change(value => { const found = value.palette?.find(item => item.id === id); if (!found) return; found.color = hex; applyPalette(value); }, {key: `palette:${id}`, reflow: false});
        }, {palette: false});
    }
    // 色卡组菜单：点一组套用；每组可改名、删；底下「存为色卡组」把这份稿现在的色板存下来。
    function writePaletteSets(mutate) { return writeSettings(state => mutate(state.paletteSets)); }
    function openPaletteSetMenu(anchor) {
        if (!doc || exportJob) return;
        const list = make('div', 'qm-xs-menu'), sets = readSettings().paletteSets || [];
        for (const set of sets) {
            const chips = make('span', 'qm-xs-set-chips');
            for (const color of set.colors) { const dot = make('i'); dot.style.background = color; chips.append(dot); }
            const extra = [
                button('改名', 'edit', async () => {
                    const name = await askText(anchor, '色卡组名称', set.name, [], {maxLength: 20});
                    if (name) { writePaletteSets(all => { const found = all.find(item => item.id === set.id); if (found) found.name = name.slice(0, 20); }); renderPanel(); }
                }),
                button('删除', 'trash', async () => {
                    if (!await askConfirm(anchor, `删除色卡组「${set.name}」？`, '删除')) return;
                    writePaletteSets(all => { const at = all.findIndex(item => item.id === set.id); if (at < 0) return false; all.splice(at, 1); });
                    renderPanel();
                }),
            ];
            const item = menuRow(set.name, () => { closePop(); applyPaletteSet(set); }, {current: samePaletteColors(doc.palette, set.colors), extra});
            item.querySelector('.qm-xs-menu-main')?.prepend(chips);
            list.append(item);
        }
        if (!sets.length) list.append(make('div', 'qm-xs-menu-empty', '还没有色卡组'));
        const foot = make('div', 'qm-xs-menu-foot');
        const save = textButton('存为色卡组', async () => {
            const name = await askText(anchor, '色卡组名称', `色卡组 ${sets.length + 1}`, [], {maxLength: 20});
            if (!name) return;
            const colors = (doc.palette || []).map(slot => slot.color);
            const ok = writePaletteSets(all => { if (all.length >= PALETTE_SET_LIMIT) { setStatus(`色卡组最多 ${PALETTE_SET_LIMIT} 组`); return false; } all.push({id: newId('ps'), name: name.slice(0, 20), colors}); });
            if (ok) { setStatus('已存为色卡组'); renderPanel(); }
        }, 'is-primary');
        save.disabled = !doc.palette?.length;
        foot.append(save);
        list.append(foot);
        openPop(anchor, list);
    }
    function applyPaletteSet(set) {
        if (!doc || exportJob || samePaletteColors(doc.palette, set.colors)) return;
        paletteRemoving = false;
        void change(value => { setPaletteColors(value, set.colors); }, {reflow: false}).then(() => { renderPanel(); });
    }
    // ── 页面形状（页面属性「形状」一行）：矩形、圆角、圆形与形状菜单里的形状、导入过的黑白蒙版；形状外透明 ──
    const PAGE_SHAPE_ITEMS = [['rect', '矩形', 'rect'], ['round', '圆角', 'roundRect'], ['ellipse', '圆形', 'ellipse'], ['triangle', '三角形', 'triangle'],
        ['polygon', '多边形', 'polygon'], ['heart', '心形', 'heart'], ['star', '五角星', 'star']];
    function setPageShape(shape, {rerender = true} = {}) {
        if (!doc || exportJob) return;
        void (async () => {
            if (shape?.type === 'mask') {
                try { if (!await maskUrl(shape.mask.id)) { setStatus('这个蒙版在本机找不到了'); return; } }
                catch (error) { console.warn('[千幕] 页面形状的蒙版读不出', error); setStatus('这个蒙版读不出'); return; }
            }
            await change(value => { if (shape) value.pageShape = shape; else delete value.pageShape; }, {key: shape?.type === 'round' ? 'page-radius' : '', reflow: false});
            if (rerender && panelShows === 'page') renderPanel();
        })();
    }
    function pageShapeRows() {
        const shape = doc.pageShape, current = shape?.type || 'rect';
        const masks = readSettings().masks;
        const maskFace = id => node => {
            const face = make('span', 'qm-xs-mask-face');
            node?.querySelector('.qm-xs-icon')?.replaceWith(face);
            void maskPreview(id).then(url => { if (url) face.style.setProperty('--m', `url("${url}")`); });
        };
        const menu = iconMenu('页面形状', PAGE_SHAPE_ITEMS, current, type => setPageShape(type === 'rect' ? null : type === 'round' ? {type, radius: PAGE_RADIUS.value} : {type, ...sidesOf(type)}),
            {showName: true, shown: ['蒙版', 'mask'], actions: [...masks.map((mask, index) => [`蒙版 ${index + 1}`, 'mask', () => setPageShape({type: 'mask', mask}), maskFace(mask.id)]),
                [current === 'mask' ? '换一张黑白蒙版' : '导入黑白蒙版', 'maskImport', () => importMask('page')]]});
        const star = shape?.type === 'star';
        const sides = shape?.type === 'polygon' || star
            ? [tag(star ? '角数' : '边数'), numberField(star ? '角数' : '边数', shape.sides, SIDES, value => setPageShape({...doc.pageShape, sides: value}, {rerender: false}))] : [];
        row('形状', bar(menu, ...sides));
        if (shape?.type === 'round') row('圆角', slider({value: shape.radius, min: PAGE_RADIUS.min, max: PAGE_RADIUS.max, step: 1, unit: 'px', label: '页面圆角'},
            value => setPageShape({type: 'round', radius: value}, {rerender: false})));
    }
    function renderPanel() {
        if (panelTab !== 'props') { propsDirty = true; panelShows = null; return; }
        propsDirty = false;
        panelBody.replaceChildren(); panelShows = null; rowTarget = panelBody;
        if (!doc) return;
        if (tool === 'brush') { panelShows = `brush:${selected || ''}`; inkPanel(); rowTarget = panelBody; return; }
        const elements = pickedElements();
        if (elements.length > 1) { panelShows = `multi:${picks.join(',')}`; multiPanel(elements); rowTarget = panelBody; return; }
        const element = elements[0];
        panelShows = element ? element.id : 'page';
        if (!element) { pagePanel(); return; }
        propsHead(kindLabel(element), [element]);
        // 内容（选图、裁切、选对话）不受样式锁；样式与位置各一组。
        if (element.kind === 'image') imageContent(element);
        if (element.kind === 'text') textBindRows(element);
        if (element.kind === 'dialog') row('对话', textButton(`选择对话（${element.lines.length} 句）`, event => openDialoguePicker(event.currentTarget, element.id)));
        if (element.kind === 'annot') row('批注', textButton(`选择批注（${element.notes.length} 条）`, event => openAnnotPicker(event.currentTarget, element.id)));
        group(styleLocked(element));
        if (element.kind === 'text' || element.kind === 'body') textPanel(element);
        else if (element.kind === 'dialog') dialogPanel(element);
        else if (element.kind === 'annot') annotPanel(element);
        else if (element.kind === 'image') imagePanel(element);
        else if (element.kind === 'line') linePanel(element);
        else shapePanel(element);
        fxPanel(element);
        group(posLocked(element));
        geometryPanel(element);
        rowTarget = panelBody;
    }
    // 属性页顶上一行：选了什么，以及它的图层开关（隐藏、锁定），多选时对整组。
    function propsHead(title, elements) {
        const head = make('div', 'qm-xs-props-head'), tools = make('div', 'qm-xs-flags');
        head.append(make('span', 'qm-xs-props-title', title), tools);
        tools.append(...layerFlags(elements));
        panelBody.append(head);
    }
    function layerFlags(elements) {
        const ids = elements.map(item => item.id);
        const all = test => elements.every(test);
        const flag = (on, onLabel, offLabel, onIcon, offIcon, action) => {
            const node = button(on ? onLabel : offLabel, on ? onIcon : offIcon, action, {className: `qm-xs-flag${on ? ' is-on' : ''}`});
            node.setAttribute('aria-pressed', String(on));
            return node;
        };
        const hidden = all(item => item.hidden), locked = all(isLocked);
        return [
            flag(hidden, '显示', '隐藏', 'eyeOff', 'eye', () => setLayerFlag(ids, 'hidden', !hidden)),
            flag(locked, '解锁', '锁定', 'lockOn', 'lock', () => setLayerFlag(ids, 'lock', !locked)),
        ];
    }
    // 页面比例最接近的「宽:高」（各 1–99 的整数）。
    function approxRatio(width, height) {
        const target = width / Math.max(1, height);
        let best = '3:4', error = Infinity;
        for (let b = 1; b <= 99; b++) {
            const a = Math.round(target * b);
            if (a < 1 || a > 99) continue;
            const off = Math.abs(a / b - target);
            if (off < error - 1e-9) { error = off; best = `${a}:${b}`; }
        }
        return best;
    }
    const reduceRatio = (a, b) => { const gcd = (x, y) => y ? gcd(y, x % y) : x, d = gcd(a, b) || 1; return `${a / d}:${b / d}`; };
    // 第一次选自定义时，从当前页的比例起步。
    function startingCustomRatio() {
        if (normalizeCustomRatio(doc.customRatio)) return doc.customRatio;
        if (normalizeCustomRatio(doc.ratio)) return doc.ratio;
        return approxRatio(PAGE_WIDTH, pageHeight(doc));
    }
    function applyRatio(ratio, custom) {
        commitEditing();
        change(item => setRatio(item, ratio, custom)).then(() => { zoom = 0; recenter = true; fit(); renderPanel(); });
    }
    // 比例（选项栏）：下拉（原始比例、常用比例、自定义）＋宽、互换、高。两个框总显示当前比例（原始比例时是灰的近似值）；
    // 改了宽或高、或点互换，就按新的「宽:高」走——正好是常用比例时选中它，否则成了自定义比例。
    function ratioControl() {
        const wrap = make('div', 'qm-xs-bar qm-xs-ratio'), select = make('select', 'qm-xs-select');
        select.setAttribute('aria-label', '比例');
        for (const ratio of RATIOS) { const option = make('option', '', ratio.label); option.value = ratio.key; select.append(option); }
        select.value = doc.ratio;
        select.addEventListener('change', () => {
            if (select.value === doc.ratio) return;
            applyRatio(select.value, select.value === 'custom' ? startingCustomRatio() : undefined);
        });
        const custom = doc.ratio === 'custom' && normalizeCustomRatio(doc.customRatio);
        const exact = custom || (doc.ratio !== 'tpl' ? doc.ratio : ''), shown = (exact || approxRatio(PAGE_WIDTH, pageHeight(doc))).split(':');
        const inputs = [['比例宽', shown[0]], ['比例高', shown[1]]].map(([label, value]) => {
            const input = make('input', 'qm-xs-num'); input.type = 'number'; input.min = '1'; input.max = '99'; input.step = '1'; input.setAttribute('aria-label', label);
            if (exact) input.value = value; else input.placeholder = value;
            return input;
        });
        const read = input => Math.round(Number(input.value || input.placeholder));
        const take = (a, b) => {
            const next = normalizeCustomRatio(a >= 1 && b >= 1 && a <= 99 && b <= 99 ? reduceRatio(a, b) : '');
            if (!next) { inputs.forEach((input, index) => { input.value = exact ? shown[index] : ''; }); return; }
            if (RATIOS.some(ratio => ratio.key === next)) { if (doc.ratio !== next) applyRatio(next); }
            else if (doc.ratio !== 'custom' || doc.customRatio !== next) applyRatio('custom', next);
        };
        for (const input of inputs) input.addEventListener('change', () => take(read(inputs[0]), read(inputs[1])));
        const swap = button('互换宽高', 'swap', () => { const a = read(inputs[0]), b = read(inputs[1]); if (a !== b) take(b, a); }, {className: 'qm-xs-ratio-swap'});
        // 长图：宽固定、高跟着内容，没有比例可填。
        if (doc.ratio === 'long') wrap.append(select);
        else wrap.append(select, inputs[0], swap, inputs[1]);
        return wrap;
    }
    function pagePanel() {
        panelBody.append(make('div', 'qm-xs-props-head', '页面'));
        row('比例', ratioControl());
        pageShapeRows();
        const paper = {reflow: false, paint: 'paper'};
        const pageColor = key => next => change(item => { item[key] = next.solid; const refs = refsWith(item.refs, key, next.ref); if (refs) item.refs = refs; else delete item.refs; },
            {key, ...paper});
        row('纸色', bar(swatchControl('纸色', {solid: doc.paper, grad: null, ref: doc.refs?.paper}, pageColor('paper')),
            tag('文字'), swatchControl('文字色', {solid: doc.ink, grad: null, ref: doc.refs?.ink}, pageColor('ink'))));
        row('色板', paletteRow());
        row('杂色', slider({value: doc.grain.amount, min: 0, max: 100, step: 1, unit: '%'}, value => change(item => { item.grain.amount = value; }, {key: 'grain-amount', ...paper})));
        row('颗粒', slider({value: doc.grain.size, min: GRAIN_SIZES.min, max: GRAIN_SIZES.max, step: 1}, value => change(item => { item.grain.size = value; }, {key: 'grain-size', ...paper})));
        // 背景图是每页最下面的背景图层（图层页里叫「背景」）；这里换图、绑头像、移除、调透明度是对所有页的背景图层一起。
        const backgrounds = bgLayers(), background = backgrounds[0];
        const bgButtons = sourceButtons('bg', background?.bind);
        if (background) bgButtons.append(textButton('移除', () => { dropPicks(); change(item => { for (const layout of layoutsOf(item)) layout.elements = layout.elements.filter(element => !element.bg); }, {reflow: false}).then(() => { renderPanel(); renderLayers(); }); }));
        row('背景图', bgButtons);
        if (background?.bind) avatarBindRows('bg', background.bind);
        if (background?.image) row('透明度', slider({value: Math.round((background.props.opacity ?? 1) * 100), min: 0, max: 100, step: 1, unit: '%'}, value => {
            const here = (currentPage()?.elements || []).filter(element => element.bg).map(element => element.id);
            change(item => { for (const layer of bgLayers(item)) { if (value < 100) layer.props.opacity = value / 100; else delete layer.props.opacity; } },
                {key: 'bg-opacity', reflow: false, paint: here.length ? {elements: here, restyle: true} : 'none'});
            scheduleThumbs();
        }));
        redactRows();
        const original = normalizeBody(content?.body);
        if (doc.body !== original) row('正文', textButton('恢复收藏原文', () => { commitEditing(); change(item => { item.body = original; }, {keepName: true}).then(renderPanel); }));
    }
    // ── 打码（页面属性）：遮角色名、用户名（各自开关）与自定义的词；样式模糊／文字／图片／胶带。都关掉、没有词时就是不打码。──
    // patch：并进规则的几项，或 rule => 新规则（未校验）。
    function setRedact(patch) {
        if (!doc || exportJob) return Promise.resolve();
        commitEditing();
        return change(value => {
            const base = {char: false, user: false, words: [], ...(value.redact || {})};
            const next = patch === null ? null : normalizeRedact(typeof patch === 'function' ? patch(base) : {...base, ...patch});
            if (next && (next.char || next.user || next.words.length)) value.redact = next; else delete value.redact;
        }, {keepName: true}).then(renderPanel);
    }
    // 样式改的是哪几项（角色名、用户名、各个词各有各的效果，同聊天里的打码）：picks [{kind: 'char' | 'user' | 'word', word}]；
    // multi 开着时点一项是加进或拿出，不开时点一项就只选它。只在这次打开的排版台里记着。
    const redactView = {picks: [], multi: false};
    const samePick = (item, kind, word) => item.kind === kind && (kind !== 'word' || item.word === word);
    function redactPicks(rule) {
        const items = rule ? [...['char', 'user'].filter(kind => rule[kind]).map(kind => ({kind, word: ''})), ...rule.words.map(word => ({kind: 'word', word}))] : [];
        redactView.picks = redactView.picks.filter(pick => items.some(item => samePick(item, pick.kind, pick.word)));
        if (!redactView.picks.length && items.length) redactView.picks = [items[0]];
        return items;
    }
    // 改选中那几项的效果（以第一项为底）。
    function setRedactStyle(patch) {
        return setRedact(rule => {
            const [first] = redactView.picks;
            if (!first) return {...rule, ...patch};
            const next = {...styleOf(rule, first.kind, first.word), ...patch};
            return redactView.picks.reduce((out, item) => withStyle(out, item.kind, item.word, next), rule);
        });
    }
    function redactRows() {
        const rule = doc.redact || null, items = redactPicks(rule), picks = redactView.picks;
        const toggle = (label, key) => {
            const node = textButton(label, () => void setRedact({[key]: !rule?.[key]}));
            node.setAttribute('aria-pressed', String(!!rule?.[key]));
            return node;
        };
        // 新加的词沿用选中那一项的效果，加完选上它们。
        const add = textButton('自定义', async event => {
            const text = await askText(event.currentTarget, '要遮的词（多个用逗号隔开）', '', [], {maxLength: 400});
            const words = String(text || '').split(/[,，、\n]/).map(word => word.trim()).filter(Boolean);
            if (!words.length) return;
            const [first] = redactView.picks, fresh = [];
            void setRedact(current => {
                let next = normalizeRedact({...current, words: [...current.words, ...words].slice(0, REDACT_WORD_LIMIT)});
                fresh.push(...next.words.filter(word => !current.words.includes(word)));
                if (first && rule) for (const word of fresh) next = withStyle(next, 'word', word, styleOf(rule, first.kind, first.word));
                if (fresh.length) redactView.picks = (redactView.multi ? fresh : fresh.slice(-1)).map(word => ({kind: 'word', word}));
                return next;
            });
        });
        const toggles = make('div', 'qm-xs-inline');
        toggles.append(toggle('角色名', 'char'), toggle('用户名', 'user'), add);
        row('打码', toggles);
        if (!rule) return;
        // 要遮的几项：点一项改它的效果；词可以删。名字写这张稿的角色名、用户名。
        const chips = make('div', 'qm-xs-inline qm-xs-chips');
        const choose = (kind, word) => {
            const on = picks.some(item => samePick(item, kind, word));
            if (!redactView.multi) redactView.picks = [{kind, word}];
            else if (!on) redactView.picks = [...picks, {kind, word}];
            else if (picks.length > 1) redactView.picks = picks.filter(item => !samePick(item, kind, word));
            renderPanel();
        };
        for (const {kind, word} of items) {
            const name = kind === 'word' ? word : String(doc.fields?.[kind] || '').trim() || (kind === 'char' ? '角色名' : '用户名');
            const chip = make('span', `qm-xs-chip${picks.some(item => samePick(item, kind, word)) ? ' is-picked' : ''}`);
            const main = make('button', 'qm-xs-chip-pick', name); main.type = 'button';
            main.setAttribute('aria-pressed', String(picks.some(item => samePick(item, kind, word))));
            main.addEventListener('click', () => choose(kind, word));
            chip.append(main);
            if (kind === 'word') chip.append(button(`不再遮「${word}」`, 'close', () => void setRedact({words: rule.words.filter(item => item !== word)}), {className: 'qm-xs-chip-x'}));
            chips.append(chip);
        }
        if (items.length > 1) {
            const multi = button('多选', 'multi', () => {
                redactView.multi = !redactView.multi;
                if (!redactView.multi) redactView.picks = redactView.picks.slice(0, 1);
                renderPanel();
            }, {className: 'qm-xs-chip-multi'});
            multi.setAttribute('aria-pressed', String(redactView.multi));
            chips.append(multi);
        }
        row('', chips);
        const style = picks[0] ? styleOf(rule, picks[0].kind, picks[0].word) : styleOf(rule, 'char');
        const looks = make('select', 'qm-xs-select'); looks.setAttribute('aria-label', '打码样式');
        for (const [key, label] of REDACT_LOOKS) { const option = make('option', '', label); option.value = key; looks.append(option); }
        looks.value = style.look;
        looks.addEventListener('change', () => void setRedactStyle({look: looks.value, variant: undefined}));
        row('样式', looks);
        const variants = redactVariants(style.look), chosen = variantOf(style);
        if (variants.length && usesArt(style.look)) {
            // 胶带、贴纸：一格一张小图，名字在提示里。
            const grid = make('div', 'qm-xs-art');
            for (const [value, label] of variants) {
                const pick = make('button', 'qm-xs-art-item');
                pick.type = 'button'; pick.title = label; pick.setAttribute('aria-label', label); pick.setAttribute('aria-pressed', String(value === chosen));
                const img = make('img'); img.src = redactArtUrl(value); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
                pick.append(img);
                pick.addEventListener('click', () => void setRedactStyle({variant: value}));
                grid.append(pick);
            }
            row('种类', grid);
        } else if (variants.length) row('种类', segmented(variants.map(([value, label]) => ({label, value})), chosen, variant => void setRedactStyle({variant})));
        if (style.look === 'image') {
            const sources = make('div', 'qm-xs-inline');
            for (const [key, label] of [['local', '本地'], ['link', '链接']]) {
                sources.append(textButton(label, event => { if (key === 'local') pickImage('redact'); else void pickLink(event.currentTarget, 'redact'); }));
            }
            row('图片', sources);
        }
    }
    // 字体：点开是一列可以滚动的字体名，每个名字用它自己的字体写出来（字体库里的字体滚到看得见时才取）。
    const fontCss = key => (!key ? '' : FONT_STACKS[key] || (families.has(key) ? `"${String(families.get(key)).replace(/["\\]/g, '')}",${FONT_STACKS.serif}` : ''));
    const fontOptions = () => [['', '跟随模板'], ['serif', '宋体'], ['sans', '黑体'], ['kai', '楷体'], ...fontList.map(font => [font.id, font.name])];
    function fontSelect(value, onValue) {
        const current = fontOptions().find(([key]) => key === (value || '')) || ['', '跟随模板'];
        const trigger = make('button', 'qm-xs-select qm-xs-font-trigger'); trigger.type = 'button';
        trigger.setAttribute('aria-haspopup', 'listbox'); trigger.setAttribute('aria-label', `字体：${current[1]}`);
        // data-font-sample：主题（极简、纸间）不拿自己的字体盖掉它。
        const face = make('span', 'qm-xs-font-name', current[1]); face.style.fontFamily = fontCss(current[0]); face.dataset.fontSample = '';
        trigger.append(face);
        let now = value || '';
        trigger.addEventListener('click', () => openFontMenu(trigger, now, next => {
            closePop();
            if (next === now) return;
            now = next;
            const picked = fontOptions().find(([key]) => key === next) || ['', '跟随模板'];
            face.textContent = picked[1]; face.style.fontFamily = fontCss(next); trigger.setAttribute('aria-label', `字体：${picked[1]}`);
            onValue(next || undefined);
        }));
        return trigger;
    }
    function openFontMenu(anchor, value, onPick) {
        const list = make('div', 'qm-xs-menu qm-xs-fontlist'); list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', '字体');
        const lazy = [];
        for (const [key, label] of fontOptions()) {
            const row = make('button', `qm-xs-font-row${key === value ? ' is-current' : ''}`, label); row.type = 'button';
            row.setAttribute('role', 'option'); row.setAttribute('aria-selected', String(key === value)); row.dataset.fontSample = '';
            const css = fontCss(key);
            if (css) row.style.fontFamily = css;
            else if (key && fontProvider && !fontFailed.has(key)) { row.dataset.font = key; lazy.push(row); }
            row.addEventListener('click', () => onPick(key));
            list.append(row);
        }
        const seen = lazy.length && typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                const row = entry.target, key = row.dataset.font;
                seen.unobserve(row);
                void Promise.resolve(families.has(key) ? families.get(key) : fontProvider.family(key)).then(family => {
                    if (!family) { fontFailed.add(key); return; }
                    families.set(key, family);
                    row.style.fontFamily = fontCss(key);
                }, error => { console.warn('[千幕] 书摘成图：字体预览没取到', key, error); });
            }
        }, {root: list, rootMargin: '80px 0px'}) : null;
        if (!openPop(anchor, list, () => seen?.disconnect())) { seen?.disconnect(); return; }
        list.querySelector('.is-current')?.scrollIntoView?.({block: 'nearest'});
        for (const row of seen ? lazy : []) seen.observe(row);
    }
    // 换字体总要走一次重排：字体库里的字体在那里注册。
    const fontRow = (ids, value) => row('字体', fontSelect(value, next => setStyle(ids, 'font', next, true)));
    function textPanel(element) {
        const c = computedOf(element), p = element.props, body = element.kind === 'body', reflow = body;
        fontRow([element.id], p.font);
        row('字号', slider({value: p.size ?? c.size, min: 8, max: 240, step: 1, unit: 'px'}, setProp(element, 'size', reflow)));
        row('字距', slider({value: p.ls ?? c.ls, min: -0.2, max: 1.5, step: 0.01, unit: 'em', digits: 2}, setProp(element, 'ls', reflow)));
        row('行高', slider({value: p.lh ?? c.lh, min: 0.8, max: 3.2, step: 0.05, unit: '倍', digits: 2}, setProp(element, 'lh', reflow)));
        if (body) {
            row('段距', slider({value: p.gap ?? c.gap, min: 0, max: 3, step: 0.05, unit: 'em', digits: 2}, setProp(element, 'gap', true)));
            row('缩进', slider({value: p.indent ?? c.indent, min: 0, max: 4, step: 0.5, unit: 'em', digits: 1}, setProp(element, 'indent', true)));
        }
        paintRow('颜色', element, 'color', 'colorGrad', c.color);
        row('对齐', iconSegmented([['left', '左对齐', 'alignLeft'], ['center', '居中', 'alignCenter'], ['right', '右对齐', 'alignRight'], ['justify', '两端对齐', 'alignJustify']],
            p.align || c.align, setProp(element, 'align', reflow)));
        row('粗细', segmented([{value: 300, label: '细'}, {value: 400, label: '常规'}, {value: 500, label: '中'}, {value: 700, label: '粗'}],
            p.weight ?? [300, 400, 500, 700].reduce((a, b) => Math.abs(b - c.weight) < Math.abs(a - c.weight) ? b : a), setProp(element, 'weight', reflow)));
        row('方向', directionSeg(element, true));
    }
    function dialogPanel(element) {
        const c = computedOf(element), p = element.props;
        row('样式', segmented([{value: 'script', label: '名字：话'}, {value: 'bubble', label: '气泡'}], element.look === 'bubble' ? 'bubble' : 'script',
            value => edit(element.id, item => { item.look = value; }, {reflow: false})));
        fontRow([element.id], p.font);
        row('字号', slider({value: p.size ?? c.size, min: 8, max: 160, step: 1, unit: 'px'}, setProp(element, 'size', false)));
        row('行高', slider({value: p.lh ?? c.lh, min: 0.8, max: 3, step: 0.05, unit: '倍', digits: 2}, setProp(element, 'lh', false)));
        row('句距', slider({value: p.gap ?? c.gap, min: 0, max: 3, step: 0.05, unit: 'em', digits: 2}, setProp(element, 'gap', false)));
        row('字距', slider({value: p.ls ?? c.ls, min: -0.2, max: 1.5, step: 0.01, unit: 'em', digits: 2}, setProp(element, 'ls', false)));
        row('文字', bar(swatchControl('文字色', {solid: p.color || c.color, grad: null, ref: p.refs?.color}, next => setPaint([element.id], 'color', 'colorGrad', next)),
            tag('名字'), swatchControl('名字色', {solid: p.nameColor || c.nameColor || p.color || c.color, grad: null, ref: p.refs?.nameColor},
                next => setStyles([element.id], item => ({nameColor: next.solid, refs: refsWith(item.props.refs, 'nameColor', next.ref)}), false))));
        row('方向', directionSeg(element, false));
    }
    // 批注：样式三种（旁批、脚注、便签），字体字号行高、条距、字距、原文色与批注色、横竖排。
    function annotPanel(element) {
        const c = computedOf(element), p = element.props;
        row('样式', segmented([{value: 'margin', label: '旁批'}, {value: 'foot', label: '脚注'}, {value: 'sticky', label: '便签'}], element.look || 'margin',
            value => edit(element.id, item => { item.look = value; }, {reflow: false})));
        fontRow([element.id], p.font);
        row('字号', slider({value: p.size ?? c.size, min: 8, max: 160, step: 1, unit: 'px'}, setProp(element, 'size', false)));
        row('行高', slider({value: p.lh ?? c.lh, min: 0.8, max: 3, step: 0.05, unit: '倍', digits: 2}, setProp(element, 'lh', false)));
        row('条距', slider({value: p.gap ?? c.gap, min: 0, max: 3, step: 0.05, unit: 'em', digits: 2}, setProp(element, 'gap', false)));
        row('字距', slider({value: p.ls ?? c.ls, min: -0.2, max: 1.5, step: 0.01, unit: 'em', digits: 2}, setProp(element, 'ls', false)));
        row('文字', bar(swatchControl('原文色', {solid: p.color || c.color, grad: null, ref: p.refs?.color}, next => setPaint([element.id], 'color', 'colorGrad', next)),
            tag('批注'), swatchControl('批注色', {solid: p.nameColor || c.nameColor || p.color || c.color, grad: null, ref: p.refs?.nameColor},
                next => setStyles([element.id], item => ({nameColor: next.solid, refs: refsWith(item.props.refs, 'nameColor', next.ref)}), false))));
        row('方向', directionSeg(element, false));
    }
    // 横排／竖排两个小图标（竖排从右往左读）。
    function directionSeg(element, reflow) {
        return iconSegmented([[false, '横排', 'textH'], [true, '竖排', 'textV']], element.vertical === true,
            value => edit(element.id, item => { item.vertical = value; }, {reflow}));
    }
    // 多选：全是文字类（文本框、正文框、对话）时一起改字体、字号、行高、字距、颜色；混着的只改颜色（文字色、填充、描边）。位置是整组的外接框。
    function multiPanel(elements) {
        propsHead(`${elements.length} 个元素`, elements);
        const ids = elements.map(item => item.id), primary = findElement(selected) || elements[0];
        const texts = elements.filter(item => TEXT_KINDS.has(item.kind)), allText = texts.length === elements.length;
        group(elements.every(styleLocked));
        if (allText) {
            const c = computedOf(primary), p = primary.props, reflow = texts.some(item => item.kind === 'body');
            const same = key => texts.every(item => item.props[key] === p[key]) ? p[key] : undefined;
            fontRow(ids, same('font'));
            row('字号', slider({value: p.size ?? c.size, min: 8, max: 240, step: 1, unit: 'px'}, value => setStyle(ids, 'size', value, reflow)));
            row('行高', slider({value: p.lh ?? c.lh, min: 0.8, max: 3.2, step: 0.05, unit: '倍', digits: 2}, value => setStyle(ids, 'lh', value, reflow)));
            row('字距', slider({value: p.ls ?? c.ls, min: -0.2, max: 1.5, step: 0.01, unit: 'em', digits: 2}, value => setStyle(ids, 'ls', value, reflow)));
            row('颜色', colorControl(p.color || c.color, (value, ref) => setPaint(ids, 'color', 'colorGrad', {solid: value, grad: null, ref}), {}, p.refs?.color));
        } else {
            if (texts.length) { const first = texts[0]; row('文字色', colorControl(first.props.color || computedOf(first).color, (value, ref) => setPaint(texts.map(item => item.id), 'color', 'colorGrad', {solid: value, grad: null, ref}), {}, first.props.refs?.color)); }
            const shapes = elements.filter(item => item.kind === 'rect' || item.kind === 'ellipse' || item.kind === 'shape');
            if (shapes.length) row('填充', colorControl(shapes[0].props.fill || computedOf(shapes[0]).fill, (value, ref) => setPaint(shapes.map(item => item.id), 'fill', 'fillGrad', {solid: value, grad: null, ref}), {allowNone: true}, shapes[0].props.refs?.fill));
            const stroked = elements.filter(item => item.kind === 'rect' || item.kind === 'ellipse' || item.kind === 'image' || item.kind === 'line' || item.kind === 'shape' && item.shape?.type !== 'mask');
            if (stroked.length) { const first = stroked[0]; row('描边', colorControl(first.props.stroke || (first.kind === 'line' ? doc.ink : computedOf(first).stroke), (value, ref) => setPaint(stroked.map(item => item.id), 'stroke', 'strokeGrad', {solid: value, grad: null, ref}), {}, first.props.refs?.stroke)); }
        }
        const movable = elements.filter(item => !posLocked(item));
        group(!movable.length);
        groupGeometry(movable);
    }
    // 从伴读对话里挑句子：按时间顺序，打勾的进图。
    function openDialoguePicker(anchor, id) {
        const element = findElement(id), messages = content?.dialogue?.messages || [];
        if (!element) return;
        const chosen = new Set(element.lines.map(line => line.id).filter(Boolean));
        const box = make('div', 'qm-xs-pick');
        const list = make('div', 'qm-xs-pick-list');
        if (!messages.length) list.append(make('div', 'qm-xs-menu-empty', '这本书还没有对话'));
        for (const message of messages) {
            const label = make('label', `qm-xs-pick-row is-${message.who}`), check = make('input');
            check.type = 'checkbox'; check.checked = chosen.has(message.id);
            check.addEventListener('change', () => { if (check.checked) chosen.add(message.id); else chosen.delete(message.id); });
            const words = make('span', 'qm-xs-pick-text');
            words.append(make('b', '', message.name || (message.who === 'user' ? '我' : '书友')), document.createTextNode(` ${message.text}`));
            label.append(check, words);
            list.append(label);
        }
        const foot = make('div', 'qm-xs-ask-row');
        foot.append(textButton('取消', () => closePop()), textButton('确定', () => {
            const kept = element.lines.filter(line => !line.id);   // 手动改过来源的句子（没有编号）留着
            const picked = messages.filter(message => chosen.has(message.id)).map(message => ({id: message.id, who: message.who, name: message.name, text: message.text}));
            closePop();
            edit(id, item => { item.lines = normalizeLines([...picked, ...kept]); }, {reflow: false, keepName: true}).then(() => { renderPanel(); renderMini(); });
        }, 'is-primary'));
        box.append(make('div', 'qm-xs-ask-title', '选择书友对话'), list, foot);
        openPop(anchor, box);
        list.querySelector('input:checked')?.closest('label')?.scrollIntoView?.({block: 'center'});
    }
    // 从这本书有批注的划线里挑：按笔记顺序，打勾的进图（原文与批注成对）。
    function openAnnotPicker(anchor, id) {
        const element = findElement(id), items = content?.annotations || [];
        if (!element) return;
        const chosen = new Set(element.notes.map(item => item.id).filter(Boolean));
        const box = make('div', 'qm-xs-pick'), list = make('div', 'qm-xs-pick-list');
        if (!items.length) list.append(make('div', 'qm-xs-menu-empty', '这本书还没有批注'));
        for (const item of items) {
            const label = make('label', 'qm-xs-pick-row'), check = make('input');
            check.type = 'checkbox'; check.checked = chosen.has(item.id);
            check.addEventListener('change', () => { if (check.checked) chosen.add(item.id); else chosen.delete(item.id); });
            const words = make('span', 'qm-xs-pick-text');
            words.append(make('b', '', item.note), document.createTextNode(` ${item.quote}`));
            label.append(check, words);
            list.append(label);
        }
        const foot = make('div', 'qm-xs-ask-row');
        foot.append(textButton('取消', () => closePop()), textButton('确定', () => {
            const kept = element.notes.filter(item => !item.id);
            const picked = items.filter(item => chosen.has(item.id));
            closePop();
            edit(id, target => { target.notes = normalizeAnnots([...picked, ...kept]); }, {reflow: false, keepName: true}).then(() => { renderPanel(); renderMini(); });
        }, 'is-primary'));
        box.append(make('div', 'qm-xs-ask-title', '选择批注'), list, foot);
        openPop(anchor, box);
        list.querySelector('input:checked')?.closest('label')?.scrollIntoView?.({block: 'center'});
    }
    // 图从哪来：本地、链接、角色头像（图库有图时还有「图库」），排成一排；当前是头像绑定时「角色头像」亮着。target 是图片框的编号或 'bg'。
    function sourceButtons(target, bind) {
        const buttons = make('div', 'qm-xs-inline');
        for (const [key, label] of imageSources()) {
            const node = textButton(label, event => openImageSource(key, target, event.currentTarget));
            node.setAttribute('aria-pressed', String(key === 'avatar' && !!bind));
            buttons.append(node);
        }
        return buttons;
    }
    // 出处下拉：原摘录（这张稿本来的那条），以及插进来的各段摘录。
    function originSelect(label, value, onValue) {
        const select = make('select', 'qm-xs-select'); select.setAttribute('aria-label', label);
        for (const [key, name] of [['', '原摘录'], ...[...originsOf(doc).values()].map(origin => [origin.id, originLabel(origin)])]) {
            const option = make('option', '', name); option.value = key; select.append(option);
        }
        select.value = value || '';
        select.addEventListener('change', () => onValue(select.value || undefined));
        return select;
    }
    // 头像绑定：现在绑的是谁（点开换），绑的是这条摘录的角色、稿里又插了别的摘录时可以选跟哪一段。
    function avatarBindRows(target, bind) {
        // 绑的是这条摘录的角色时写那个角色的名字（2026-12-02 起头像列表里不再单列「这条摘录的角色」）。
        const origin = bind.avatar === 'char' ? (bind.from && originsOf(doc).get(bind.from)) || content?.origin : null;
        const label = bind.avatar === 'user' ? '当前人设' : bind.avatar === 'pick' ? bind.name || bind.file : origin?.char || '本摘录角色';
        row('头像', textButton(label, event => openAvatarPicker(event.currentTarget, target)));
        if (bind.avatar !== 'char' || !originsOf(doc).size) return;
        row('来源', originSelect('头像来源', bind.from, from => setAvatarBind(target, {...bind, from: from || undefined})));
    }
    function imageContent(element) {
        row('图片', sourceButtons(element.id, element.bind));
        if (element.bind) avatarBindRows(element.id, element.bind);
        if (element.image || element.bind) {
            const buttons = make('div', 'qm-xs-inline');
            if (element.image) buttons.append(textButton(cropping === element.id ? '完成裁切' : '裁切', () => toggleCrop(element.id)));
            buttons.append(textButton('移除图片', () => { if (cropping) toggleCrop(cropping); edit(element.id, item => { item.image = null; delete item.bind; }, {reflow: false}).then(() => { renderPanel(); renderMini(); renderLayers(); }); }));
            row('', buttons);
        }
        if (element.image) row('缩放', slider({value: element.image.zoom, min: IMAGE_ZOOM_MIN, max: 6, step: 0.01, unit: '倍', digits: 2},
            value => edit(element.id, item => { item.image.zoom = value; }, {key: `${element.id}:zoom`, reflow: false})));
    }
    // 文本框绑定：无（写死的字）或这条摘录的一个字段；模板里写的组合占位（如「共读 · {{pair}}」）照原样列出。
    // 绑定了字段、稿里又插了别的摘录时，可以选跟哪一段的出处。
    function textBindRows(element) {
        const select = make('select', 'qm-xs-select'); select.setAttribute('aria-label', '绑定');
        const composite = !element.bind && typeof element.src === 'string' && hasFieldToken(element.src) ? element.src : '';
        for (const [key, name] of [['', '无'], ...bindFieldOptions(doc, element.bind), ...(composite ? [['tpl', composite]] : [])]) {
            const option = make('option', '', name); option.value = key; select.append(option);
        }
        select.value = element.bind?.field || (composite ? 'tpl' : '');
        select.addEventListener('change', () => setTextBind(element.id, {field: select.value}));
        row('绑定', select);
        if (element.bind && originsOf(doc).size) row('来源', originSelect('绑定来源', element.bind.from, from => setTextBind(element.id, {field: element.bind.field, from})));
    }
    // 绑上字段：字跟着出处走（显示取到的值，没有值就是空框）；选「无」：留下现在显示的字，不再跟着变。
    function setTextBind(id, {field, from}) {
        if (field === 'tpl' || !doc || exportJob) return;
        commitEditing();
        void edit(id, item => {
            if (!field) { delete item.bind; item.src = null; return; }
            item.bind = {field, ...(from ? {from} : {})}; item.src = bindToken(field);
        }, {reflow: true}).then(() => { renderPanel(); renderLayers(); });
    }
    // 线条一排：颜色色块、粗细、线型；虚线时下面是间隙。
    function linePanel(element) {
        const p = element.props, width = p.strokeWidth ?? 1.5;
        row('线条', bar(swatchControl('线条颜色', {solid: p.stroke || doc.ink, grad: p.strokeGrad || null, ref: p.refs?.stroke}, next => setPaint([element.id], 'stroke', 'strokeGrad', next), {gradient: true}),
            lineStyleMenu(element)));
        row('粗细', slider({value: width, min: 0.5, max: 30, step: 0.1, unit: 'px', digits: 1, label: '线条粗细'}, value => setStyle([element.id], 'strokeWidth', value, false)));
        gapRow(element, width);
    }
    // 位置格子里一项的值：角度读旋转（线条没有），其余是框的 x y 宽 高。
    const geoValue = (source, key) => Math.round(key === 'rotate' ? turnOf(source) : source?.[key] ?? 0);
    const GEO_KEYS = [['x', 'X'], ['y', 'Y'], ['w', '宽'], ['h', '高']];
    function geoFields(read, onValue, keys = GEO_KEYS) {
        const grid = make('div', 'qm-xs-geo');
        for (const [key, label, title = label] of keys) {
            const field = make('label', 'qm-xs-geo-field'), input = make('input');
            input.type = 'number'; input.step = '1'; input.dataset.geo = key; input.value = String(geoValue(read(), key)); input.setAttribute('aria-label', title);
            input.addEventListener('change', () => {
                const value = Number(input.value);
                if (!Number.isFinite(value) || input.value === '') { input.value = String(geoValue(read(), key)); return; }
                onValue(key, value);
            });
            field.append(make('span', '', label), input);
            grid.append(field);
        }
        return grid;
    }
    // 位置：X Y 宽 高，线条以外还有角度（绕中心，正值顺时针）。
    function geometryPanel(element) {
        const keys = element.kind === 'line' ? GEO_KEYS : [...GEO_KEYS, ['rotate', '角', '角度']];
        row('位置', geoFields(() => findElement(element.id), (key, value) => {
            if (key === 'rotate') {
                const turn = normalizeAngle(value);
                edit(element.id, item => { if (turn) item.props.rotate = turn; else delete item.props.rotate; }, {reflow: false, paint: {element: element.id, restyle: true}}).then(renderPanelGeometry);
                return;
            }
            edit(element.id, item => { item[key] = round(key === 'w' || key === 'h' ? Math.max(item.kind === 'line' ? 0 : 12, value) : value); });
        }, keys));
    }
    // 整组的位置：改 X / Y 平移，改宽 / 高按比例缩放组里各元素。
    function groupGeometry(movable) {
        const ids = movable.map(item => item.id);
        row('位置', geoFields(() => boundsOf(ids.map(findElement).filter(Boolean)), (key, value) => {
            const elements = ids.map(findElement).filter(Boolean), from = boundsOf(elements);
            if (!from) return;
            const to = {...from, [key]: key === 'w' || key === 'h' ? Math.max(12, value) : value};
            const origs = new Map(elements.map(item => [item.id, renderedBox(item)]));
            const reflow = (key === 'w' || key === 'h') && elements.some(item => item.kind === 'body');
            change(() => scaleGroup(origs, from, to), {reflow, paint: {elements: ids}}).then(renderPanelGeometry);
        }));
    }
    function renderPanelGeometry() {
        const box = selectionBox();
        if (!box) return;
        const source = isMulti() ? boundsOf(pickedElements().filter(item => !posLocked(item))) || box : findElement(selected);
        for (const input of panelBody.querySelectorAll('[data-geo]')) if (view.document.activeElement !== input) input.value = String(geoValue(source, input.dataset.geo));
    }
    // ── 图层 ──────────────────────────────────────────────────────────────
    // 当前页的元素，最上层在最前。点一行选中（Shift／Ctrl 或多选模式下加减），行尾是隐藏与锁定；
    // 上面是选中元素的混合与不透明度，层级在页签栏右边。只在图层页看得见时才画，内容没变就不重画。
    function showTab(key, fromUser = false) {
        panelTab = key === 'layers' ? 'layers' : 'props';
        propsTab.setAttribute('aria-selected', String(panelTab === 'props')); layersTab.setAttribute('aria-selected', String(panelTab === 'layers'));
        panelBody.hidden = panelTab !== 'props'; layersBody.hidden = panelTab !== 'layers';
        if (fromUser && panel.classList.contains('is-collapsed')) setCollapsed(false);
        if (panelTab === 'props' && (propsDirty || panelShows === null)) renderPanel();
        if (panelTab === 'layers') renderLayers();
    }
    function layerName(element, page) {
        if (element.kind === 'text') return element.text.replace(/\s+/g, ' ').trim().slice(0, 24) || KIND_LABEL.text;
        if (element.kind === 'body') {
            const bodies = page.elements.filter(item => item.kind === 'body');
            return bodies.length > 1 ? `${KIND_LABEL.body} ${element.flow + 1}` : KIND_LABEL.body;
        }
        return kindLabel(element);
    }
    function renderLayers() {
        if (panelTab !== 'layers' || !doc) { layersKey = ''; return; }
        const page = currentPage();
        if (!page) { layersBody.replaceChildren(); layersKey = ''; return; }
        const elements = pickedElements();
        const key = JSON.stringify([page.id, picks, exportJob ? 1 : 0, page.elements.map(item => [item.id, item.kind, !!item.bind, item.hidden, item.lock.pos, item.lock.style,
            item.kind === 'text' ? item.text.slice(0, 24) : item.flow ?? 0, item.props.opacity ?? null, item.props.blend ?? null, item.shape?.type ?? null])]);
        if (key === layersKey) return;
        layersKey = key;
        const bar = make('div', 'qm-xs-layer-bar'), primary = findElement(selected);
        const styleTargets = elements.filter(item => !styleLocked(item)), ids = styleTargets.map(item => item.id);
        const c = primary ? computedOf(primary) : {opacity: 1, blend: 'normal'};
        const blend = make('select', 'qm-xs-select'); blend.setAttribute('aria-label', '混合模式'); blend.title = '混合模式';
        for (const mode of BLEND_MODES) { const option = make('option', '', BLEND_LABEL[mode]); option.value = mode; blend.append(option); }
        blend.value = primary?.props.blend || c.blend || 'normal';
        blend.addEventListener('change', () => setStyle(ids, 'blend', blend.value === 'normal' && c.blend === 'normal' ? undefined : blend.value, false));
        const opacity = slider({value: Math.round((primary?.props.opacity ?? c.opacity) * 100), min: 0, max: 100, step: 1, unit: '%', label: '不透明度'},
            value => setStyle(ids, 'opacity', round(value / 100), false));
        const disabled = !ids.length;
        blend.disabled = disabled; for (const input of opacity.querySelectorAll('input')) input.disabled = disabled;
        bar.append(blend, opacity);
        const list = make('div', 'qm-xs-layer-list'); list.setAttribute('role', 'list'); list.setAttribute('aria-label', '图层');
        for (const element of [...page.elements].reverse()) {
            const on = picks.includes(element.id);
            const item = make('div', `qm-xs-layer${on ? ' is-on' : ''}${element.hidden ? ' is-hidden' : ''}`);
            const main = make('button', 'qm-xs-layer-main'); main.type = 'button';
            item.setAttribute('role', 'listitem'); main.setAttribute('aria-pressed', String(on));
            main.append(icon(kindIcon(element)), make('span', 'qm-xs-layer-name', layerName(element, page)));
            main.addEventListener('click', event => {
                commitEditing();
                if (tool === 'hand' || (tool === 'brush' && (!drawable(element) || event.shiftKey || event.ctrlKey || event.metaKey))) {
                    setTool('select', {properties: false});
                }
                if (event.shiftKey || event.ctrlKey || event.metaKey || tool === 'multi') togglePick(element.id); else select(element.id);
            });
            const remove = button('删除', 'trash', () => removeElements([element.id]), {className: 'qm-xs-flag is-danger'});
            remove.disabled = !!exportJob;
            item.append(main, ...layerFlags([element]), remove);
            list.append(item);
        }
        layersBody.replaceChildren(bar, list);
    }
    // ── 页面条 ────────────────────────────────────────────────────────────
    // 页数、分页处与条宽都没变时，只重画改过的那几页缩略图（影子根里换页面节点），外层按钮不动。
    let thumbs = [], thumbDirty = null;
    function scheduleThumbs(pageId) {
        if (pageId === undefined || pageId === null) thumbDirty = 'all';
        else if (thumbDirty !== 'all') (thumbDirty ??= new Set()).add(pageId);
        clearTimeout(thumbTimer); thumbTimer = setTimeout(renderStrip, 220);
    }
    function markCurrentThumb() { thumbs.forEach((thumb, index) => thumb.item.classList.toggle('is-current', index === pageIndex)); }
    function thumbShape() {
        const narrow = view.innerWidth <= 760;
        return {narrow, width: narrow ? 36 : 48, maxHeight: narrow ? 64 : 96};
    }
    // 缩略图：按宽缩；长图页高出缩略图的高时整页按高缩（窄一些，整页都看得见）。
    function paintThumb(thumb, page, info, shape) {
        const tall = doc.ratio === 'long' && info.h * shape.width / PAGE_WIDTH > shape.maxHeight;
        const factor = tall ? shape.maxHeight / info.h : shape.width / PAGE_WIDTH;
        thumb.frame.style.width = `${Math.round(PAGE_WIDTH * factor)}px`;
        thumb.frame.style.height = `${Math.min(shape.maxHeight, Math.round(info.h * factor))}px`;
        const css = `${BASE_CSS}\n${doc.template.css}\n.page{transform:scale(${factor});transform-origin:0 0}`;
        if (thumb.style.textContent !== css) thumb.style.textContent = css;
        const next = buildPage(document, doc, page, info, {...editorContext(), fx: fxView, fxScale: factor * 2, clipPage: true});
        if (thumb.page) thumb.page.replaceWith(next); else thumb.root.append(next);
        thumb.page = next;
    }
    function renderStrip() {
        clearTimeout(thumbTimer); thumbTimer = null;
        const dirty = thumbDirty; thumbDirty = null;
        if (!doc) { strip.replaceChildren(); thumbs = []; return; }
        for (const page of doc.pages) if (page !== currentPage()) requestFx(null, page);
        const shape = thumbShape();
        const same = thumbs.length === doc.pages.length && doc.pages.every((page, index) => {
            const thumb = thumbs[index];
            return thumb.id === page.id && thumb.breakBefore === layoutFor(page).breakBefore && thumb.narrow === shape.narrow;
        });
        if (same) {
            doc.pages.forEach((page, index) => { if (dirty === 'all' || dirty?.has(page.id)) paintThumb(thumbs[index], page, layoutFor(page), shape); });
            markCurrentThumb();
            return;
        }
        thumbs = doc.pages.map((page, index) => {
            const info = layoutFor(page);
            const item = make('div', `qm-xs-thumb${index === pageIndex ? ' is-current' : ''}`);
            const open = make('button', 'qm-xs-thumb-open'); open.type = 'button'; open.title = `第 ${index + 1} 页`; open.setAttribute('aria-label', open.title);
            // 缩略图只是画面，不进无障碍树：按钮用「第 N 页」作名字，不必每次翻页从整页文字里重算。
            const frame = make('div', 'qm-xs-thumb-frame');
            frame.style.width = `${shape.width}px`; frame.setAttribute('aria-hidden', 'true');
            const root = frame.attachShadow({mode: 'open'}), style = make('style');
            root.append(style);
            const thumb = {id: page.id, breakBefore: info.breakBefore, narrow: shape.narrow, item, frame, root, style, page: null};
            paintThumb(thumb, page, info, shape);
            open.append(frame, make('span', 'qm-xs-thumb-no', String(index + 1)));
            open.addEventListener('click', () => goPage(index));
            item.append(open);
            if (info.breakBefore >= 0) item.append(button('取消这一处分页', 'merge', () => removeBreak(info.breakBefore), {className: 'qm-xs-thumb-tool'}));
            return thumb;
        });
        strip.replaceChildren(...thumbs.map(thumb => thumb.item), button('加一页', 'plus', addPage, {className: 'qm-xs-thumb-add'}));
    }

    // ── 模板 ──────────────────────────────────────────────────────────────
    // 模板分组：内置的都在「千幕」组，自建的按各自的组名（没写组名的在「我的模板」）。组按出现先后排，「千幕」在最前。
    // 自建模板两种：source 是一段 HTML＋CSS（写的或导入的 .html），scheme 是从画布存下的版式（新建模板、覆盖、另存为副本、导入的模板文件）。
    const CUSTOM_GROUP = '我的模板';
    function templateEntries() {
        const scope = content?.scope === 'reader' ? 'reader' : 'collection';
        const builtins = BUILTIN_TEMPLATES.filter(item => !item.scope || item.scope === scope).map(item => ({id: item.id, source: item.source, builtin: true,
            group: BUILTIN_GROUP, name: parseExcerptTemplate(item.source).template.name}));
        const customs = readSettings().templates.map(item => ({id: `custom:${item.id}`, raw: item, source: item.source, scheme: item.scheme || null, builtin: false,
            group: item.group || CUSTOM_GROUP, name: item.scheme ? item.name : parseExcerptTemplate(item.source).template?.name || '未命名模板'}));
        return [...builtins, ...customs];
    }
    const entryOf = id => id ? templateEntries().find(entry => entry.id === id) || null : null;
    function templateGroups() {
        const groups = new Map();
        for (const entry of templateEntries()) { if (!groups.has(entry.group)) groups.set(entry.group, []); groups.get(entry.group).push(entry); }
        return groups;
    }
    // 换模板或方案时沿用稿里已选的对话；稿里没有就用这条摘录默认配的。
    function currentLines(value) {
        for (const page of value.pages) { const dialog = page.elements.find(item => item.kind === 'dialog' && item.lines.length); if (dialog) return dialog.lines; }
        return content?.lines || [];
    }
    // 批注同样：沿用稿里已选的，稿里没有就用这条划线自己的。
    function currentNotes(value) {
        for (const page of value.pages) { const annot = page.elements.find(item => item.kind === 'annot' && item.notes.length); if (annot) return annot.notes; }
        return content?.notes || [];
    }
    // 用模板给这份稿重新起版式（正文、字段、对话留着）。carry：HTML 模板使用自身比例，沿用稿里现在的杂色与背景图（换模板时）；
    // 不沿用就是模板原样（「不保存」时给「上次的版式」用）。存成版式的模板总按它自己存下的样子。
    function docFromEntry(entry, value, {carry = true} = {}) {
        if (entry.scheme) {
            const next = createDocFromScheme(entry.scheme, {body: value.body, fields: value.fields, lines: currentLines(value), notes: currentNotes(value), name: entry.name});
            next.templateId = entry.id; delete next.modified; delete next.schemeId;
            return keepRedact(next, value);
        }
        const parsed = parseExcerptTemplate(entry.source);
        if (!parsed.ok) return {error: parsed.error};
        const next = createDoc({template: parsed.template, templateId: entry.id, body: value.body, fields: value.fields, lines: currentLines(value), notes: currentNotes(value),
            ...(carry ? {grain: value.grain} : {})});
        if (carry) {
            const background = bgLayers(value)[0], height = pageHeight(next);
            if (background) for (const layout of layoutsOf(next)) layout.elements.unshift({...structuredClone(background), id: newId(), x: 0, y: 0, w: PAGE_WIDTH, h: height});
            if (value.palette) next.palette = structuredClone(value.palette);
            if (value.pageShape) next.pageShape = structuredClone(value.pageShape);
        }
        return keepRedact(next, value);
    }
    // 打码跟着人走、不跟模板：换模板、新建画布都沿用这份稿现在的打码。
    function keepRedact(next, value) {
        if (value?.redact) next.redact = structuredClone(value.redact); else delete next.redact;
        return next;
    }
    // 整份换掉（换模板、新建画布、套方案）：进撤销记录，回到第一页、适应窗口。
    function replaceDoc(next) {
        commitEditing(); closePop();
        dropPicks(); pageIndex = 0;
        sessionEdits = false;
        return change(value => {
            for (const key of Object.keys(value)) delete value[key];
            Object.assign(value, next);
        }, {keepName: true}).then(() => { zoom = 0; recenter = true; fit(); renderPanel(); });
    }
    function applyTemplate(entry) {
        const next = docFromEntry(entry, doc);
        if (next.error) { setStatus(next.error); return false; }
        void replaceDoc(next);
        return true;
    }
    // 离开当前模板（关闭、换模板、新建画布、套方案）之前：这次打开以来改过它的版式，就问覆盖原模板／不保存／另存为副本。
    // 返回 false：用户没选（Esc），这次不走。
    let settling = null;
    function settleUnsaved() {
        settling ??= (async () => {
            if (!doc || !sessionEdits || doc.modified !== true || doc.schemeId) return true;
            const entry = entryOf(doc.templateId);
            if (!entry) return true;
            commitEditing(); closePop();
            const choice = await askUnsaved(entry);
            if (!doc) return false;
            if (choice === 'overwrite') return overwriteTemplate(entry);
            if (choice === 'copy') {
                const name = await askCopyName(nextCopyName(entry.name, templateEntries().map(item => item.name)));
                return name !== null && !!doc && saveCanvasAsTemplate(name, entry.builtin ? '' : entry.raw?.group || '');
            }
            if (choice === 'discard') { keepTemplateOriginal(entry); return true; }
            return false;
        })().finally(() => { settling = null; });
        return settling;
    }
    // 问的是 ST 自己的弹窗：内置模板没有「覆盖原模板」。没有 ST 弹窗（或弹不出）时按「不保存」：稿里的改动照存，模板不动。
    async function askUnsaved(entry) {
        const host = popupHost();
        if (!host) { console.warn('[千幕] 书摘成图：没有 ST 弹窗，模板的改动这次按不保存处理'); return 'discard'; }
        try {
            const text = make('div', 'qm-xs-unsaved', `「${entry.name}」已改动`);
            const popup = new host.Popup(text, host.POPUP_TYPE.TEXT, '', {okButton: entry.builtin ? false : '覆盖原模板', cancelButton: false,
                customButtons: [{text: '不保存', result: 2}, {text: '另存为副本', result: 3}], defaultResult: 3});
            const result = await popup.show();
            return result === 1 ? 'overwrite' : result === 2 ? 'discard' : result === 3 ? 'copy' : null;
        } catch (error) { console.warn('[千幕] 书摘成图：问模板改动的弹窗没打开，按不保存处理', error); return 'discard'; }
    }
    // 副本名：空着就用原名加数字（fallback）。返回 null 是取消。
    async function askCopyName(fallback) {
        const host = popupHost();
        if (!host) return fallback;
        try {
            const popup = new host.Popup('另存为副本', host.POPUP_TYPE.INPUT, '', {okButton: '保存', cancelButton: '取消'});
            popup.mainInput.placeholder = fallback; popup.mainInput.maxLength = 40;
            const value = await popup.show();
            return typeof value === 'string' ? value.trim().slice(0, 40) || fallback : null;
        } catch (error) { console.warn('[千幕] 书摘成图：副本名的弹窗没打开，用默认名', error); return fallback; }
    }
    // 当前画布存成模板用的版式：先给每个元素定好模板记号（之后「恢复模板样式」按它找回）。
    function canvasScheme(name) {
        stampTemplateRefs([...doc.pages, doc.restLayout]);
        const scheme = schemeFromDoc(doc);
        delete scheme.modified; delete scheme.schemeId;
        scheme.name = name;
        return scheme;
    }
    // 存好以后这份稿就算是这个模板的原样（名字换成它、没有改动标记）。
    function adoptTemplate(id, name) {
        doc.templateId = id; doc.name = name; delete doc.modified; delete doc.schemeId;
        sessionEdits = false; dirtyLast = true; scheduleSave(); paintStatus();
    }
    function overwriteTemplate(entry) {
        if (entry.builtin || !entry.raw) return false;
        const scheme = canvasScheme(entry.name);
        const ok = writeSettings(state => {
            const found = state.templates.find(item => item.id === entry.raw.id);
            if (!found) return false;
            delete found.source;
            Object.assign(found, {name: entry.name, scheme, updatedAt: Date.now()});
        });
        if (!ok) { setStatus('模板没能保存'); return false; }
        adoptTemplate(entry.id, entry.name); setStatus('模板已更新');
        return true;
    }
    function addTemplateRecord(record) {
        const id = newId('t');
        const ok = writeSettings(state => {
            if (state.templates.length >= TEMPLATE_LIMIT) { setStatus(`自建模板最多 ${TEMPLATE_LIMIT} 个`); return false; }
            state.templates.push({...record, id, updatedAt: Date.now()});
        });
        return ok ? `custom:${id}` : null;
    }
    function saveCanvasAsTemplate(name, group = '') {
        const id = addTemplateRecord({name, scheme: canvasScheme(name), ...(group ? {group} : {})});
        if (!id) return false;
        adoptTemplate(id, name); setStatus('已存为模板');
        return true;
    }
    // 不保存：这份稿留着改动，模板不动；「上次的版式」回到模板原样（下次起稿就是原来的模板）。
    function keepTemplateOriginal(entry) {
        sessionEdits = false;
        const original = docFromEntry(entry, doc, {carry: false});
        if (original.error) return;
        clearTimeout(lastTimer); lastTimer = null; dirtyLast = false;
        writeSettings(state => { state[content?.scope === 'reader' ? 'lastReader' : 'last'] = schemeFromDoc(original); });
    }
    async function switchTemplate(entry) {
        if (!doc || exportJob) return;
        closePop();
        if (await settleUnsaved()) applyTemplate(entry);
    }
    async function newCanvas() {
        if (!doc || exportJob) return;
        closePop();
        if (!await settleUnsaved() || !doc) return;
        void replaceDoc(keepRedact(createBlankDoc({body: doc.body, fields: doc.fields, lines: currentLines(doc), notes: currentNotes(doc)}), doc));
    }
    // 另存为：当前画布存成一个模板（存成版式）。
    async function saveAsTemplate() {
        if (!doc || exportJob) return;
        const names = templateEntries().map(entry => entry.name), base = doc.name || CUSTOM_GROUP;
        const name = await askText(templateButton, '模板名称', names.includes(base) ? nextCopyName(base, names) : base);
        if (name && doc) saveCanvasAsTemplate(name);
    }
    // 导出：一个 .json 文件，存成版式的带上用到的图（导到别的设备上照样有图）；HTML 模板带它的源码。
    async function exportTemplate(template) {
        if (!store) return;
        try {
            const {blob, missing} = await packTemplateFile(template, {getImage: id => store.getImage(id), presets: readSettings().fxPresets});
            if (await download(blob, `千幕书摘模板-${safeName(template.name)}.json`) === false) { setStatus('下载没有开始'); return; }
            setStatus(missing ? `模板已导出，${missing} 张图本机没有` : '模板已导出');
        } catch (error) { console.warn('[千幕] 书摘模板导出失败', template.name, error); setStatus('模板没能导出'); }
    }
    const exportCanvas = () => { closePop(); if (doc) void exportTemplate({name: doc.name || '未命名模板', scheme: canvasScheme(doc.name || '未命名模板')}); };
    // 模板菜单：一组一段，组名一行（默认收着，点一下展开或收起，展开的组这一页载入期间记着）；自建模板行尾是编辑（HTML 模板）、导出、分组、删除。
    // 底部五项：新建画布、新建模板（就地贴一段模板代码）、另存为（当前画布存成模板）、导入模板、导出模板（当前画布）。
    function openTemplateMenu(anchor) {
        if (!doc || exportJob) return;
        const list = make('div', 'qm-xs-menu qm-xs-tpl-menu');
        const groups = templateGroups(), names = [...groups.keys()];
        for (const [group, entries] of groups) {
            const section = make('div', 'qm-xs-menu-group'), head = make('button', 'qm-xs-menu-head'), rows = make('div', 'qm-xs-menu-rows');
            head.type = 'button';
            head.append(icon('chevron'), make('span', 'qm-xs-menu-head-name', group), make('span', 'qm-xs-menu-count', String(entries.length)));
            const fold = on => { section.classList.toggle('is-folded', on); head.setAttribute('aria-expanded', String(!on)); rows.hidden = on; };
            fold(!openTemplateGroups.has(group));
            head.addEventListener('click', () => { const on = !section.classList.contains('is-folded'); if (on) openTemplateGroups.delete(group); else openTemplateGroups.add(group); fold(on); });
            for (const entry of entries) {
                const extra = [];
                if (entry.builtin) extra.push(button('以此为底版新建', 'copy', () => openTemplateEditor(null, entry.source.replace(/data-name="([^"]*)"/, (m, name) => `data-name="${name} 副本"`))));
                else {
                    if (!entry.scheme) extra.push(button('编辑', 'edit', () => openTemplateEditor(entry.raw, entry.source)));
                    extra.push(button('导出', 'download', () => { closePop(); void exportTemplate({name: entry.name, group: entry.raw.group, ...(entry.scheme ? {scheme: entry.scheme} : {source: entry.source})}); }));
                    extra.push(button('分组', 'folder', async () => {
                        const others = names.filter(name => name !== BUILTIN_GROUP && name !== entry.group);
                        const name = await askText(templateButton, '分组', entry.raw.group || '', others);
                        if (name === null) return;
                        writeSettings(state => { const found = state.templates.find(item => item.id === entry.raw.id); if (found) { if (name && name !== CUSTOM_GROUP) found.group = name.slice(0, 20); else delete found.group; } });
                    }));
                    extra.push(button('删除', 'trash', async () => {
                        if (!await askConfirm(templateButton, `删除模板「${entry.name}」？`, '删除')) return;
                        writeSettings(state => { state.templates = state.templates.filter(item => item.id !== entry.raw.id); });
                    }));
                }
                rows.append(menuRow(entry.name, () => void switchTemplate(entry), {current: doc.templateId === entry.id, extra}));
            }
            section.append(head, rows);
            list.append(section);
        }
        const foot = make('div', 'qm-xs-menu-foot qm-xs-tpl-foot');
        const composer = templateComposer(list);
        foot.append(textButton('新建画布', () => void newCanvas()), textButton('新建模板', () => composer.show()), textButton('另存为', () => void saveAsTemplate()),
            textButton('导入模板', () => { closePop(); templateInput.value = ''; templateInput.click(); }), textButton('导出模板', exportCanvas));
        list.append(foot, composer.node);
        openPop(anchor, list);
    }
    // 新建模板：菜单就地换成一个贴代码的框（说明图标看写法、一键复制给 AI 代写），点对号存下、回到模板列表，画布换成这个模板。
    function templateComposer(list) {
        const node = make('div', 'qm-xs-tpl-compose'); node.hidden = true;
        const head = make('div', 'qm-xs-tpl-compose-head'), error = make('div', 'qm-xs-tpl-error'); error.setAttribute('role', 'alert');
        const area = make('textarea', 'qm-xs-code'); area.spellcheck = false; area.placeholder = '粘贴模板代码'; area.setAttribute('aria-label', '模板代码');
        const back = () => { node.hidden = true; area.value = ''; error.textContent = ''; for (const child of list.children) if (child !== node) child.hidden = false; };
        const confirm = async () => {
            const result = saveTemplate(null, area.value);
            if (result.error) { error.textContent = result.error; return; }
            const entry = entryOf(result.id);
            if (!entry) return;
            openTemplateGroups.add(entry.group);
            closePop();
            await switchTemplate(entry);
            if (doc && visible) openTemplateMenu(templateButton);
        };
        head.append(make('span', 'qm-xs-tpl-compose-title', '新建模板'), button('模板说明', 'guide', () => openTemplateGuide()),
            button('取消', 'close', back), button('存下并使用', 'check', () => void confirm(), {className: 'is-primary'}));
        node.append(head, error, area);
        return {node, show() {
            for (const child of list.children) if (child !== node) child.hidden = true;
            node.hidden = false; area.focus({preventScroll: true});
        }};
    }
    // 模板说明：单独一层，整段可读、一键复制（连同底版，交给 AI 代写时它照着写）。
    const guideText = () => `${TEMPLATE_GUIDE}\n\n—— 底版 ——\n${TEMPLATE_STARTER}`;
    function openTemplateGuide() {
        dialog.querySelector('.qm-xs-guide')?.remove();
        const sheet = make('section', 'qm-xs-guide'), head = make('div', 'qm-xs-tpl-head'), text = make('pre', 'qm-xs-guide-text', guideText());
        const done = () => sheet.remove();
        const copy = async () => {
            try { await view.navigator.clipboard.writeText(guideText()); setStatus('说明已复制'); }
            catch {
                // 读不到剪贴板时选中全文，让用户自己复制。
                const range = document.createRange(); range.selectNodeContents(text);
                const selection = view.getSelection?.(); selection?.removeAllRanges(); selection?.addRange(range);
                setStatus('已选中全文，请复制');
            }
        };
        head.append(make('span', 'qm-xs-tpl-title', '模板说明'), button('复制说明', 'copy', () => void copy()), button('关闭', 'close', done));
        sheet.append(head, text);
        sheet.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); done(); } });
        dialog.append(sheet);
        sheet.tabIndex = -1; sheet.focus({preventScroll: true});
    }
    function saveTemplate(raw, source) {
        const parsed = parseExcerptTemplate(source);
        if (!parsed.ok) return {error: parsed.error};
        const id = raw?.id || newId('t');
        const ok = writeSettings(state => {
            const at = state.templates.findIndex(item => item.id === id);
            if (at < 0 && state.templates.length >= TEMPLATE_LIMIT) { setStatus(`自建模板最多 ${TEMPLATE_LIMIT} 个`); return false; }
            const record = {id, source, updatedAt: Date.now(), ...(state.templates[at]?.group ? {group: state.templates[at].group} : {})};
            if (at < 0) state.templates.push(record); else state.templates[at] = record;
        });
        return ok ? {id: `custom:${id}`} : {error: '模板没能保存'};
    }
    function openTemplateEditor(raw, source) {
        closePop();
        editor.replaceChildren();
        const head = make('div', 'qm-xs-tpl-head'), title = make('span', 'qm-xs-tpl-title', raw ? '编辑模板' : '新建模板');
        const area = make('textarea', 'qm-xs-code'); area.spellcheck = false; area.value = source; area.placeholder = TEMPLATE_PLACEHOLDER;
        area.setAttribute('aria-label', '模板源码');
        const error = make('div', 'qm-xs-tpl-error'); error.setAttribute('role', 'alert');
        const save = () => {
            const result = saveTemplate(raw, area.value);
            if (result.error) { error.textContent = result.error; return; }
            editor.hidden = true; editor.replaceChildren();
            const entry = entryOf(result.id);
            if (entry) void switchTemplate(entry);
        };
        head.append(title, button('模板说明', 'guide', () => openTemplateGuide()), textButton('取消', () => { editor.hidden = true; editor.replaceChildren(); }), textButton('保存并使用', save, 'is-primary'));
        editor.append(head, error, area);
        editor.hidden = false; area.focus();
    }
    // 导入：模板文件（.json，带图）或 .html 模板。文件当作不可信——限大小、校验结构、图按文件头重新认、图编号换新（见 qianmu-excerpt-library.js）。
    templateInput.addEventListener('change', async () => {
        const file = templateInput.files?.[0];
        templateInput.value = '';
        if (!file || !doc || !store) return;
        if (file.size > TEMPLATE_FILE_LIMITS.fileBytes) { setStatus('模板文件太大'); return; }
        try {
            setStatus('正在读入模板…', true);
            const {record, images, skipped, presets} = await readTemplateFile(await file.text());
            for (const image of images) await store.putImage(image.id, image.blob, image.w, image.h);
            // 模板用到的效果方案：本机没有的（按编号）加进来，同名的后面加数字。
            if (presets?.length) writeSettings(state => {
                const names = state.fxPresets.map(item => item.name);
                for (const preset of presets) {
                    if (state.fxPresets.some(item => item.id === preset.id) || state.fxPresets.length >= FX_PRESET_LIMIT) continue;
                    const name = names.includes(preset.name) ? nextCopyName(preset.name, names).slice(0, 20) : preset.name;
                    names.push(name); state.fxPresets.push({...preset, name});
                }
            });
            if (!doc) return;
            if (record.scheme) {
                const names = templateEntries().map(entry => entry.name);
                if (names.includes(record.name)) { record.name = nextCopyName(record.name, names); record.scheme.name = record.name; }
            }
            const normalized = normalizeTemplateRecord(record);
            if (!normalized) throw new Error('模板文件里的版式无效');
            const id = addTemplateRecord(normalized);
            if (!id) return;
            setStatus(skipped ? `模板已导入，${skipped} 张图没能读出` : '模板已导入');
            const entry = entryOf(id);
            if (entry) await switchTemplate(entry);
        } catch (error) { console.warn('[千幕] 书摘模板导入失败', file.name, error); setStatus(`导入失败：${error?.message || '文件读不出'}`); }
    });
    // ── 方案 ──────────────────────────────────────────────────────────────
    async function applyScheme(item) {
        closePop();
        if (!await settleUnsaved() || !doc) return;
        const next = createDocFromScheme(item.scheme, {body: doc.body, fields: doc.fields, lines: currentLines(doc), notes: currentNotes(doc), name: item.name});
        delete next.modified; next.schemeId = item.id;
        void replaceDoc(keepRedact(next, doc));
    }
    // 存成方案或覆盖方案后，这份稿就叫这个方案名、没有改动标记（不进撤销记录）。
    function nameDoc(name, schemeId) {
        if (!doc) return;
        doc.name = name; doc.schemeId = schemeId; delete doc.modified;
        dirtyLast = true; scheduleSave(); paintStatus();
    }
    const schemeOf = (name, schemeId) => { const scheme = schemeFromDoc(doc); scheme.name = name; scheme.schemeId = schemeId; delete scheme.modified; return scheme; };
    function openSchemeMenu(anchor) {
        if (!doc || exportJob) return;
        const list = make('div', 'qm-xs-menu'), state = readSettings();
        for (const item of state.schemes) {
            const extra = [
                button('改名', 'edit', async () => {
                    const name = await askText(schemeButton, '方案名称', item.name);
                    if (name && writeSettings(next => { const found = next.schemes.find(entry => entry.id === item.id); if (found) found.name = name; }) && doc?.schemeId === item.id) nameDoc(name, item.id);
                }),
                button('用当前版式覆盖', 'check', async () => {
                    if (!await askConfirm(schemeButton, `用当前版式覆盖「${item.name}」？`, '覆盖')) return;
                    if (!doc) return;
                    if (writeSettings(next => { const found = next.schemes.find(entry => entry.id === item.id); if (found) found.scheme = schemeOf(item.name, item.id); })) { nameDoc(item.name, item.id); setStatus('方案已更新'); }
                }),
                button('删除', 'trash', async () => {
                    if (!await askConfirm(schemeButton, `删除方案「${item.name}」？`, '删除')) return;
                    writeSettings(next => { next.schemes = next.schemes.filter(entry => entry.id !== item.id); });
                }),
            ];
            list.append(menuRow(item.name, () => void applyScheme(item), {current: doc.schemeId === item.id, extra}));
        }
        if (!state.schemes.length) list.append(make('div', 'qm-xs-menu-empty', '还没有方案'));
        const foot = make('div', 'qm-xs-menu-foot');
        foot.append(textButton('存为方案', async () => {
            const name = await askText(schemeButton, '方案名称', `方案 ${state.schemes.length + 1}`);
            if (!name || !doc) return;
            const id = newId('s');
            const ok = writeSettings(next => {
                if (next.schemes.length >= SCHEME_LIMIT) { setStatus(`方案最多 ${SCHEME_LIMIT} 个`); return false; }
                next.schemes.push({id, name, scheme: schemeOf(name, id)});
            });
            if (ok) { nameDoc(name, id); setStatus('已存为方案'); }
        }, 'is-primary'));
        list.append(foot);
        openPop(anchor, list);
    }

    // ── 导出 ──────────────────────────────────────────────────────────────
    // 导出尺寸记在这台设备上（每个浏览器各记各的）。
    const EXPORT_CHOICE_KEY = 'qianmu.excerpt.exportSize';
    function readExportChoice() {
        try { return normalizeExportChoice(JSON.parse(view.localStorage.getItem(EXPORT_CHOICE_KEY) || 'null')); }
        catch (error) { console.warn('[千幕] 书摘成图：读不到上次的导出尺寸', error); return normalizeExportChoice(null); }
    }
    function writeExportChoice(choice) {
        try { view.localStorage.setItem(EXPORT_CHOICE_KEY, JSON.stringify(normalizeExportChoice(choice))); }
        catch (error) { console.warn('[千幕] 书摘成图：导出尺寸没记住', error); }
    }
    // 估文件大小用：杂色浓淡、用到几张图、几个图层带效果。
    function exportFeatures() {
        const elements = doc.pages.flatMap(page => page.elements).filter(element => !element.hidden);
        return {grain: doc.grain?.amount || 0, images: elements.filter(element => element.kind === 'image' && element.image).length / Math.max(1, doc.pages.length),
            effects: elements.filter(hasEffects).length / Math.max(1, doc.pages.length)};
    }
    // 一页上要动的图层：没隐藏、图是动图（animInfo 在打开稿、换图时已认过）。
    const animatedOf = element => element.kind === 'image' && !!element.image && !!animInfo.get(element.image.id);
    const animatedPages = () => doc.pages.filter(page => gifComposition(page, animatedOf).anims.length);
    // 导出浮层里 GIF 一行：按第一张动图页排（尺寸、帧数、时长、要缩的地方）。
    function gifPlanFor(choice, page) {
        const info = layoutFor(page), comp = gifComposition(page, animatedOf);
        const out = exportGeometry(choice, PAGE_WIDTH, Math.round(info.h), {long: doc.ratio === 'long', limits: canvasLimits(view)});
        return planPageGif(page, comp.anims, comp.anims.map(index => animInfo.get(page.elements[index].image.id)), out);
    }
    function openExportPanel(anchor) {
        if (!doc || exportJob) return;
        commitEditing();
        const info = currentLayout(), moving = animatedPages();
        const gif = moving.length ? {plan: choice => {
            const plan = gifPlanFor(choice, moving.includes(currentPage()) ? currentPage() : moving[0]);
            return {width: plan.out.width, height: plan.out.height, frames: plan.timeline.frames.length, seconds: (plan.timeline.total / 1000).toFixed(1),
                estimate: plan.estimate, notes: plan.notes, pages: moving.length};
        }} : null;
        const panel = buildExportPanel({ui, choice: readExportChoice(), page: {w: PAGE_WIDTH, h: info.h, long: doc.ratio === 'long'}, pages: doc.pages.length,
            limits: canvasLimits(view), features: exportFeatures(), onChange: writeExportChoice, gif,
            onExport: choice => { writeExportChoice(choice); closePop(); void startExport(choice); }});
        if (openPop(anchor, panel.node)) panel.focus();
    }
    // 导出一页 GIF：各动图逐帧取图（这个浏览器解不了的动图只用第一帧，说一声），排时间轴，合成、编码。
    async function exportGifPage({page, info, context, css, out, signal, label, notes}) {
        const comp = gifComposition(page, animatedOf), anims = [];
        try {
            for (const index of comp.anims) {
                const element = page.elements[index], id = element.image.id, animation = animInfo.get(id);
                const blob = await safeImageBlob((await store.getImage(id))?.blob);
                const source = blob ? await openFrameSource(blob, animation, {view, document}) : null;
                if (source) anims.push({index, element, info: animation, source});
                else notes.add('这个浏览器解不开动图 WebP 的每一帧，这一层用了第一帧');
            }
            if (!anims.length) return null;
            // 解不开的那几层不在 anims 里，按第一帧当静图画。
            const plan = planPageGif(page, anims.map(item => item.index), anims.map(item => item.info), out);
            for (const note of plan.notes) notes.add(note);
            const result = await exportPageGif({document, doc, page, info, context, css, blurRegion, signal, plan, anims,
                onProgress: (done, total) => setStatus(`${label} · ${done}/${total} 帧`, true)});
            console.info('[千幕] 书摘成图：导出动图', {mode: result.mode, encoder: result.encoder, frames: result.frames, bytes: result.bytes, size: `${plan.out.width}x${plan.out.height}`, layers: result.layers, runsMs: result.runsMs, totalMs: result.totalMs});
            return result.blob;
        } finally { for (const item of anims) { try { item.source.close(); } catch (error) { console.warn('[千幕] 书摘成图：动图解码没关上', error); } } }
    }
    async function startExport(choice = readExportChoice()) {
        if (!doc || exportJob || !current()) return;
        commitEditing(); closePop();
        if (cropping) toggleCrop(cropping);
        select(null);
        await relayout();
        const job = {controller: new AbortController(), count: 0}, signal = job.controller.signal;
        exportJob = job; updateTop(); renderMini();
        const stopped = () => { if (signal.aborted || exportJob !== job || !visible) throw new DOMException('已停止', 'AbortError'); };
        try {
            const usage = new Map();
            for (const page of doc.pages) {
                const info = layoutFor(page);
                const use = (font, text) => { if (font && !FONT_STACKS[font] && families.has(font) && text) usage.set(font, `${usage.get(font) || ''}${text}`); };
                for (const element of page.elements) {
                    const slice = info.slices[element.id];
                    use(element.props?.font, element.kind === 'text' ? element.text : element.kind === 'body' && slice ? doc.body.slice(slice.start, slice.end) : '');
                    // 文本框里局部换了字体的那几个字
                    if (element.kind === 'text') for (const run of element.spans || []) use(run.font, element.text.slice(run.s, run.e));
                }
            }
            if (usage.size) setStatus('正在准备字体…', true);
            const embedded = usage.size && fontProvider?.faces ? await embedFonts(usage, {faces: id => fontProvider.faces(id), signal}) : {families: new Map(), css: ''};
            stopped();
            const images = new Map();
            await prepareRedaction(doc, view);
            await prepareInk();
            for (const id of new Set(imageIdsOf(doc))) {
                // 动图用第一帧（PNG 导出就是第一帧；GIF 导出时只有要动的那几层逐帧换）。
                let url = '';
                try { url = await exportImageData(id); }
                catch (error) { console.warn('[千幕] 书摘导出：这张图读不出，按空图框导出', id, error); }
                if (url) images.set(id, url);
                stopped();
            }
            const context = {families: embedded.families, imageSrc: id => images.get(id) || '', grainTile, omitHidden: true, clipPage: true};
            const css = `${embedded.css}\n${BASE_CSS}\n${doc.template.css}`;
            const base = safeName(content.filename || content.fields.char || content.fields.pair || '书摘');
            const limits = canvasLimits(view), gifNotes = new Set();
            let clamped = false, gifs = 0;
            for (let index = 0; index < doc.pages.length; index++) {
                stopped();
                const label = `正在导出 ${index + 1}/${doc.pages.length}`;
                setStatus(label, true);
                const page = doc.pages[index], info = layoutFor(page);
                const out = exportGeometry(choice, PAGE_WIDTH, Math.round(info.h), {long: doc.ratio === 'long', limits});
                if (out.clamped) clamped = true;
                // 有效果的图层：与编辑页同一画法算效果图；放大导出时按导出的比例算（效果参数按页面 px，放大后样子不变、更细）。
                // 笔迹图层按导出的比例画（至少每页面 px 两个像素）。
                context.inkScale = Math.max(2, out.scale);
                const fx = await pageFxMap(document, doc, page, info, context, css, {signal, scale: Math.max(1, out.scale)});
                stopped();
                // 选了 GIF 且这页有动图：这页导出 GIF；别的页照旧 PNG。
                let blob = choice.format === 'gif' && gifComposition(page, animatedOf).anims.length
                    ? await exportGifPage({page, info, context: {...context, fx}, css, out, signal, label, notes: gifNotes}) : null;
                const ext = blob ? 'gif' : 'png';
                if (blob) gifs++;
                else {
                    const drawn = await renderPageCanvas(document, doc, page, info, {...context, fx}, css, {signal, blurRegion, out});
                    try { blob = await canvasToPng(drawn); } finally { drawn.width = drawn.height = 0; }
                }
                stopped();
                if (typeof verifyAccount === 'function' && await verifyAccount({signal, isCurrent: () => exportJob === job}) === false) throw new Error('账户已变化');
                stopped();
                if (await download(blob, `千幕书摘-${base}-${String(index + 1).padStart(2, '0')}.${ext}`) === false) throw new Error('下载没有开始');
                job.count++;
            }
            const notes = [...gifNotes, ...(clamped ? ['超出画布上限，已按比例缩小'] : [])];
            setStatus(`${job.count > 1 ? `已保存 ${job.count} 张图片${gifs ? `（${gifs} 张动图）` : ''}` : gifs ? '已保存动图' : '已保存图片'}${notes.length ? `（${notes.join('；')}）` : ''}`);
        } catch (error) {
            if (error?.name === 'AbortError') setStatus(job.count ? `已停止，保存了 ${job.count} 张` : '已停止');
            else {
                console.warn('[千幕] 书摘导出失败', error);
                const reason = error?.code === 'gif_too_large' ? '动图超过 96MB，没有存下；把导出尺寸调小再试' : error?.name === 'SecurityError' ? '这个浏览器不支持导出成图' : '导出没完成，请重试';
                setStatus(job.count ? `保存了 ${job.count} 张，其余没完成（${reason}）` : reason);
            }
        } finally {
            if (exportJob === job) exportJob = null;
            updateTop(); renderMini();
        }
    }

    // ── 全屏与预览 ────────────────────────────────────────────────────────
    // 窄屏（与样式表的手机排布同一断点）上这个按钮是「预览」：只看成图，铺满屏幕，左右滑或点箭头翻页，轻点、关闭、返回退出。
    const narrowQuery = view?.matchMedia?.('(max-width: 760px)') || null;
    const isNarrow = () => narrowQuery?.matches === true;
    function setFullIcon(on) {
        const narrow = isNarrow();
        fullButton.querySelector('.qm-xs-icon').replaceWith(icon(narrow ? 'preview' : on ? 'unfull' : 'full'));
        fullButton.title = narrow ? '预览' : on ? '退出全屏' : '全屏'; fullButton.setAttribute('aria-label', fullButton.title);
    }
    const onNarrowChange = () => { if (!isNarrow() && dialog.classList.contains('is-full')) toggleFull(false); setFullIcon(dialog.classList.contains('is-full')); };
    narrowQuery?.addEventListener?.('change', onNarrowChange);
    function onFullButton() { if (isNarrow()) openPreview(); else toggleFull(); }
    const previewBox = make('div', 'qm-xs-preview'), previewStage = make('div', 'qm-xs-preview-stage'), previewHost = make('div', 'qm-xs-preview-host');
    const previewShadow = previewHost.attachShadow({mode: 'open'}), previewCount = make('span', 'qm-xs-preview-count');
    const previewPrev = button('上一页', 'prev', () => turnPreview(-1), {className: 'qm-xs-preview-turn is-prev'});
    const previewNext = button('下一页', 'next', () => turnPreview(1), {className: 'qm-xs-preview-turn is-next'});
    previewStage.append(previewHost);
    previewBox.append(previewStage, previewPrev, previewNext, previewCount, button('关闭预览', 'close', () => closePreview(), {className: 'qm-xs-preview-close'}));
    previewBox.hidden = true;
    dialog.append(previewBox);
    setTool('select'); showTab('props');
    function openPreview() {
        if (!doc || exportJob || preview) return;
        commitEditing(); closePop();
        preview = {index: pageIndex, swipe: null, pushed: false};
        previewBox.hidden = false;
        // 手机的返回键先退出预览：压一条同址的历史记录，退出时收回。
        try { view.history.pushState({...(view.history.state || {}), qmExcerptPreview: true}, ''); preview.pushed = true; }
        catch (error) { console.warn('[千幕] 预览没能接管返回键', error); }
        view.addEventListener('popstate', onPreviewPop);
        renderPreview();
    }
    function closePreview(fromHistory = false) {
        if (!preview) return;
        const {pushed} = preview;
        preview = null;
        previewBox.hidden = true; previewShadow.replaceChildren();
        view.removeEventListener('popstate', onPreviewPop);
        if (pushed && !fromHistory && view.history.state?.qmExcerptPreview) view.history.back();
    }
    function onPreviewPop() { closePreview(true); }
    function turnPreview(step) {
        if (!preview || !doc) return;
        const next = clamp(preview.index + step, 0, doc.pages.length - 1);
        if (next !== preview.index) { preview.index = next; renderPreview(); }
    }
    function renderPreview() {
        if (!preview || !doc) return;
        preview.index = clamp(preview.index, 0, doc.pages.length - 1);
        const page = doc.pages[preview.index], info = layoutFor(page);
        const style = make('style'); style.textContent = `${BASE_CSS}\n${doc.template.css}`;
        previewShadow.replaceChildren(style, buildPage(document, doc, page, info, {...editorContext(), fx: fxView, clipPage: true}));
        requestFx(null, page);
        const many = doc.pages.length > 1;
        previewPrev.hidden = !many || preview.index === 0; previewNext.hidden = !many || preview.index === doc.pages.length - 1;
        previewCount.hidden = !many; previewCount.textContent = `${preview.index + 1} / ${doc.pages.length}`;
        fitPreview(info.h);
    }
    function fitPreview(height = layoutFor(doc?.pages[preview?.index]).h) {
        if (!preview) return;
        const width = previewStage.clientWidth - 16, room = previewStage.clientHeight - 16;
        if (width <= 0 || room <= 0) return;
        const factor = Math.min(width / PAGE_WIDTH, room / height);
        previewHost.style.width = `${PAGE_WIDTH}px`; previewHost.style.height = `${height}px`;
        previewHost.style.transform = `translate(-50%, -50%) scale(${factor})`;
    }
    // 轻点退出，横向滑动翻页。
    previewStage.addEventListener('pointerdown', event => { if (preview) preview.swipe = {x: event.clientX, y: event.clientY, id: event.pointerId}; });
    previewStage.addEventListener('pointerup', event => {
        const swipe = preview?.swipe;
        if (!swipe || swipe.id !== event.pointerId) return;
        preview.swipe = null;
        const dx = event.clientX - swipe.x, dy = event.clientY - swipe.y;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) turnPreview(dx < 0 ? 1 : -1);
        else if (Math.hypot(dx, dy) < 10) closePreview();
    });
    previewStage.addEventListener('pointercancel', () => { if (preview) preview.swipe = null; });
    const previewResize = view?.ResizeObserver ? new view.ResizeObserver(() => fitPreview()) : null;
    previewResize?.observe(previewStage);
    function toggleFull(force) {
        const on = force ?? !dialog.classList.contains('is-full');
        dialog.classList.toggle('is-full', on); setFullIcon(on);
        try {
            if (on && dialog.requestFullscreen && !document.fullscreenElement) void dialog.requestFullscreen().catch(() => {});
            if (!on && document.fullscreenElement === dialog) void document.exitFullscreen?.().catch(() => {});
        } catch { /* 不支持真全屏时，铺满窗口即可 */ }
        requestAnimationFrame(() => fit());
    }
    const onFullscreenChange = () => { if (visible && document.fullscreenElement !== dialog && dialog.classList.contains('is-full')) { dialog.classList.remove('is-full'); setFullIcon(false); requestAnimationFrame(() => fit()); } };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    // ── 打开与关闭 ────────────────────────────────────────────────────────
    function ensureStyles() {
        if (stylesheet?.loaded) return stylesheet.loaded;
        const link = make('link'); link.rel = 'stylesheet'; link.href = EXCERPT_STUDIO_STYLESHEET.href;
        stylesheet = {link, loaded: new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('成图页样式加载超时')), 15000);
            link.addEventListener('load', () => { clearTimeout(timer); resolve(); }, {once: true});
            link.addEventListener('error', () => { clearTimeout(timer); reject(new Error('成图页样式加载失败')); }, {once: true});
        })};
        stylesheet.loaded.catch(() => { link.remove(); stylesheet = null; });
        document.head.append(link);
        return stylesheet.loaded;
    }
    function freshDoc() {
        const state = readSettings();
        const reader = content.scope === 'reader', last = reader ? state.lastReader : state.last;
        if (last) return createDocFromScheme(last, content);
        const templateId = reader ? 'builtin:coread' : 'builtin:book';
        return createDoc({template: builtinTemplate(templateId), templateId, body: content.body, fields: content.fields, lines: content.lines, notes: content.notes});
    }
    async function sweep() {
        try {
            const state = readSettings();
            const keep = [...imageIdsOf(state.last), ...imageIdsOf(state.lastReader), ...state.schemes.flatMap(item => imageIdsOf(item.scheme)), ...imageIdsOf(doc),
                ...state.templates.flatMap(item => imageIdsOf(item.scheme)),
                ...imageIdsOf({masks: state.masks}), ...userBrushImages(state.brushes).map(([id]) => id)];
            await store.sweepImages(keep);
        } catch (error) { console.warn('[千幕] 书摘成图图片整理没完成，下次打开再清', error); }
    }
    // input：{key 稿件键, stamp 原文更新标记, body 原文, fields 占位字段, scope, dialogue, lines, filename}
    // 连点几下（第一次载入慢时常见）只认最后一次：前面的在每个等待点后停下。
    let openSeq = 0;
    // 胶带、贴纸的素材读好了：画面与缩略图重画一遍（先前画的遮罩没有图）。
    onRedactArt(() => { if (visible && doc) { renderStage(); scheduleThumbs(); } });
    async function open(input) {
        if (!current() || typeof input?.key !== 'string' || typeof input.body !== 'string' || !input.body.trim()) return false;
        const seq = ++openSeq, stale = () => seq !== openSeq || !visible;
        if (visible) close();
        // scope：collection 正文收藏／reader 伴读；dialogue：伴读里这本书的对话（可选入图）；lines：这条摘录默认配的几句。
        const messages = (Array.isArray(input.dialogue?.messages) ? input.dialogue.messages : []).slice(-200).flatMap(message => normalizeLines([message]));
        // origin：这条摘录的出处（头像框「这条摘录的角色」按它找）；sources：插入摘录可选的来源（见 qianmu-excerpt-sources.js）。
        const sources = (Array.isArray(input.sources) ? input.sources : []).filter(source => typeof source?.key === 'string' && typeof source.label === 'string' && typeof source.load === 'function');
        content = {key: input.key, transient: input.transient === true, stamp: String(input.stamp ?? ''), body: input.body, fields: {...(input.fields || {})}, scope: input.scope === 'reader' ? 'reader' : 'collection',
            dialogue: messages.length ? {messages} : null, lines: normalizeLines(input.lines || []), filename: typeof input.filename === 'string' ? input.filename : '',
            origin: normalizeOrigin(input.origin), sources};
        // annotations：这本书有批注的划线（批注元素可选）；notes：这条划线自己有批注时，新稿里的批注默认就是它。
        content.annotations = normalizeAnnots((Array.isArray(input.annotations) ? input.annotations : []).slice(-200));
        content.notes = content.annotations.filter(item => item.id && item.id === input.annotation);
        dialogueButton.hidden = !content.dialogue;
        annotButton.hidden = !content.annotations.length;
        excerptTool.hidden = !sources.length;
        avatarJobs.clear(); personaFile = null; avatars.resetPersona?.();
        visible = true;
        try { await ensureStyles(); } catch (error) { if (seq === openSeq) { visible = false; content = null; } throw error; }
        if (stale() || !current()) return false;
        // 已经挂着、开着的对话框不再挪：挪动 DOM 会把它移出顶层（open 还是 true），就被别的弹层盖住。
        if (dialog.parentNode !== parent) parent.append(dialog);
        let modal = dialog.open;
        try { modal = dialog.matches(':modal'); } catch { /* 老浏览器不认 :modal，按 open 算 */ }
        if (!modal) { if (dialog.open) dialog.close(); dialog.showModal(); }
        setStatus('正在排版…', true);
        try {
            store ??= createExcerptStore({namespace});
            let provider = null;
            try { provider = (await fonts?.()) || null; } catch { provider = null; }
            if (stale()) { try { provider?.release?.(); } catch { /* 字体库已关 */ } return false; }
            fontProvider = provider;
            fontList = (() => { try { return fontProvider?.list?.() || []; } catch { return []; } })();
            let saved = null;
            try { if (!content.transient) saved = await store.loadDraft(content.key); } catch { saved = null; }
            if (stale()) return false;
            doc = (saved && saved.stamp === content.stamp && normalizeDoc(saved.doc)) || freshDoc();
            history = []; future = []; pageIndex = 0; picks = []; selected = null; editing = null; cropping = null; layersKey = ''; zoom = 0; dirtyLast = false; recenter = true; sessionEdits = false; margins = null;
            layoutHints.clear(); miniKey = ''; setFullIcon(false);
            setStatus('');
            await prepareRedaction(doc, view);
            await prepareInk();
            if (stale()) return false;
            await relayout();
            if (stale()) return false;
            renderPanel(); renderLayers(); renderStrip(); updateTop();
            if (!swept) { swept = true; void sweep(); }
            return true;
        } catch (error) {
            console.warn('[千幕] 书摘成图打开失败', error);
            if (!stale()) setStatus('打开没完成，请关闭后重试', true);
            return false;
        }
    }
    // 用户关（关闭按钮、Esc）：当前模板这次改过就先问一声；选了哪样再关，Esc 不关。程序里关（换账户、打开另一条）不问。
    let closing = false;
    async function requestClose() {
        if (!visible || closing) return;
        closing = true;
        try { if (await settleUnsaved()) close(); }
        finally { closing = false; }
    }
    function close() {
        if (!visible) return;
        commitEditing(); closePop(); closePreview();
        exportJob?.controller.abort(); exportJob = null;
        flushSave(); flushLast();
        visible = false;
        if (document.fullscreenElement === dialog) void document.exitFullscreen?.().catch(() => {});
        dialog.classList.remove('is-full', 'is-busy'); setFullIcon(false);
        // 挪进来的 ST 提示条放回页面上（否则跟着排版台一起拿掉，下一条提示 ST 会另建一个）。
        const toasts = dialog.querySelector('#toast-container');
        if (toasts) document.body.append(toasts);
        if (dialog.open) dialog.close();
        dialog.remove();
        avatarJobs.clear(); personaFile = null;
        editor.hidden = true; editor.replaceChildren(); dialog.querySelector('.qm-xs-guide')?.remove();
        for (const url of [...imageUrls.values(), ...maskPreviews.values()]) if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
        imageUrls.clear(); maskPreviews.clear(); families.clear(); fontFailed.clear();
        layerFx.clear(); disposeFxWorker(); fxData.clear(); fxFonts.clear(); fxFontFiles.clear(); fxDraft.clear(); fxPaused = null;
        inkTool.cancel(); clearInkCaches(); if (brushTimer) flushBrush(); brushState = null;
        endPick(); pan = null; gesture = null; touches.clear();
        setTool('select', {refresh: false, properties: false});
        showTab('props');
        measurer?.dispose(); measurer = null; measurerCss = null;
        try { fontProvider?.release?.(); } catch { /* 字体库已关 */ }
        fontProvider = null; fontList = [];
        clearTimeout(thumbTimer); clearTimeout(statusTimer); clearTimeout(longTimer); longTimer = null;
        doc = null; content = null; layout = {pages: [], remaining: 0, stuck: false}; pageNode = null; sessionEdits = false; margins = null;
        history = []; future = []; picks = []; selected = null; drag = null; guides = [];
        shadow.replaceChildren(); overlay.replaceChildren(); strip.replaceChildren(); panelBody.replaceChildren(); layersBody.replaceChildren(); mini.replaceChildren(); layersKey = '';
        thumbs = []; thumbDirty = null; miniKey = ''; miniSize = null; panelShows = null; sheetOffset = null; layoutHints.clear(); grainTiles.clear();
        statusMessage = ''; statusText.textContent = ''; status.title = ''; status.classList.remove('is-modified');
    }
    function dispose() {
        if (disposed) return;
        close(); disposed = true;
        resizeObserver?.disconnect(); previewResize?.disconnect();
        view?.removeEventListener?.('blur', onWindowBlur);
        narrowQuery?.removeEventListener?.('change', onNarrowChange);
        document.removeEventListener('fullscreenchange', onFullscreenChange);
        document.removeEventListener('selectionchange', onSelectionChange);
        view.visualViewport?.removeEventListener?.('resize', onSelectionChange); view.visualViewport?.removeEventListener?.('scroll', onSelectionChange);
        view.removeEventListener?.('resize', onViewportChange);
        view.visualViewport?.removeEventListener?.('resize', onViewportChange); view.visualViewport?.removeEventListener?.('scroll', onViewportChange);
        stylesheet?.link.remove(); stylesheet = null;
        store?.close(); store = null;
    }
    return Object.freeze({open, close, dispose, get visible() { return visible; }});
}
