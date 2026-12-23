// 阅读页外壳（顶栏、底栏、抽屉、划线工具条、笔记浮层、伴读中心）的标记。从 index.js 搬出（S3）。
// 外壳只在开书、换配色方案时建一次；正文不在这里，由书视图（qianmu-reader-view.js）挂进 .sd-reader-article。
// 纯函数：m 是宿主算好的值，parts 是宿主别的渲染器给的片段（已转义的 HTML），esc 是转义函数。

import { COLOR_PICKER_INNER } from '../appearance/qianmu-color-picker.js';
import { rangeFill } from '../../qianmu-touch-range.js';

/**
 * 目录抽屉的行（tocDisplayRows 的结果）；当前单元的第一行亮起。每个单元的第一行末尾有一个本章大纲钮（R5），
 * 先藏着，读到了这一章才由 qianmu-reader-ai-host.js 露出来。
 */
export function renderReaderTocRows(rows, ci, esc) {
  const first = rows.findIndex((r) => r.unit === ci);
  // unit／off 来自书记录的目录（备份包可改写）：只写整数，不把原值放进标记
  const int = value => Math.max(0, Math.trunc(Number(value)) || 0);
  const seen = new Set();
  return rows.map((row, i) => {
    const unit = int(row.unit), lead = !seen.has(unit);
    seen.add(unit);
    return `<div class="sd-reader-toc-row"><button class="sd-reader-toc-item${i === first ? ' active' : ''}${row.untoc ? ' is-untoc' : ''}" data-ch="${unit}" data-off="${int(row.off)}" style="--depth:${Math.min(4, row.depth || 0)}">${esc(row.label)}${row.untoc ? '<em>未加入目录</em>' : ''}</button>${lead ? `<button type="button" class="sd-reader-toc-ol" data-ol="${unit}" title="本章大纲" hidden><i class="fa-solid fa-list-ol"></i></button>` : ''}</div>`;
  }).join('');
}

const hidden = (open) => (open ? ' aria-hidden="false"' : ' hidden inert aria-hidden="true"');

export function renderReaderStageView(m, parts, esc) {
  const panel = m.activePanel;
  const busy = m.assistantMode ? m.assistantBusy : m.dialogBusy;
  return `
    <div class="sd-reader-stage${m.barHidden ? ' sd-reader-bar-hidden' : ''}${m.pinned ? ' sd-reader-dialog-pinned' : ''}${m.comicMode ? ' sd-reader-comic-mode' : ''}" data-reader-panel="${panel || 'none'}"${m.paperId ? ` data-paper="${m.paperId}"` : ''} style="--sd-rd-dialogh:${m.drawerH}px;${m.paperVars}">
      <!-- 顶栏（固定不抽回）：书签 / 书名 / 返回(右) -->
      <div class="sd-reader-topbar">
        <button class="sd-reader-mark-btn ${m.bookmarked ? 'active' : ''}" title="书签"><i class="fa-${m.bookmarked ? 'solid' : 'regular'} fa-bookmark" data-qm-icon="${m.bookmarked ? 'bookmarks' : 'qm-regular-bookmark'}"></i></button>
        <div class="sd-reader-chtitle">${esc(m.title)}</div>
        <button class="sd-reader-focus-btn${m.focusLinked ? ' active' : ''}" title="${m.focusRunning ? '查看专注计时' : '设为专注阅读'}"><i class="fa-solid fa-hourglass-half"></i><span class="sd-reader-focus-mini">${m.focusMiniText}</span></button>
        ${m.comicMode ? `<button class="sd-reader-comic-scan${m.comicPageAnalyzed ? ' active' : ''}" title="${m.comicBusy ? '正在识图' : '识别到当前页'}" ${m.comicBusy ? 'disabled' : ''}><i class="fa-solid ${m.comicBusy ? 'fa-spinner fa-spin' : 'fa-eye'}"></i></button>` : ''}
        <button class="sd-reader-back" title="返回书架"><i class="fa-solid fa-xmark"></i></button>
      </div>

      <!-- 正文：点空白切换底栏显隐；书视图挂在 article 里 -->
      <div class="sd-reader-body" style="--sd-rd-px:${m.bodyPad}%;">
        <article class="sd-reader-article" style="max-width:${m.widthRem}rem"></article>
      </div>

      <!-- 划线工具浮窗（选区/点划线后弹·跟随选区定位·父级 划线|笔记，划线展开样式+取色） -->
      <div class="sd-reader-hltools" hidden>
        <div class="sd-reader-hltools-lv sd-reader-hltools-main">
          <button data-act="highlight" title="划线"><i class="fa-solid fa-underline"></i></button>
          <button data-act="note" title="笔记"><i class="fa-solid fa-pen"></i></button>
          <button data-act="copy" title="复制文字"><i class="fa-solid fa-copy"></i></button>
          <button data-act="image" title="摘录成图"><i class="fa-solid fa-image"></i></button>
          <button data-act="assistant" title="问幕伴小助手"><i class="fa-regular fa-lightbulb"></i></button>
          <button data-act="heading" title="设为章名" hidden><i class="fa-solid fa-heading"></i></button>
        </div>
        <div class="sd-reader-hltools-lv sd-reader-hltools-styles" hidden>
          <button data-back title="返回"><i class="fa-solid fa-chevron-left"></i></button>
          <button data-style="wavy" title="波浪线"><i class="fa-solid fa-wave-square" data-qm-icon="underline-wave"></i></button>
          <button data-style="underline" title="下划线"><i class="fa-solid fa-underline"></i></button>
          <button data-style="mark" title="荧光（自动半透明）"><i class="fa-solid fa-highlighter"></i></button>
          <button type="button" class="sd-reader-hlcolor" title="划线颜色" aria-label="划线颜色" aria-expanded="false" data-color="${m.hlColor}"><span style="background:${m.hlColor}"></span></button>
        </div>
        <div class="sd-theme-custom-picker sd-reader-hlpicker" role="group" aria-label="划线颜色" hidden>${COLOR_PICKER_INNER}</div>
        <div class="sd-reader-hltools-lv sd-reader-hltools-exist" hidden>
          <button data-act="note" title="笔记"><i class="fa-solid fa-pen"></i></button>
          <button data-act="copy" title="复制文字"><i class="fa-solid fa-copy"></i></button>
          <button data-act="image" title="摘录成图"><i class="fa-solid fa-image"></i></button>
          <button data-act="assistant" title="问幕伴小助手"><i class="fa-regular fa-lightbulb"></i></button>
          <button data-act="remove"><i class="fa-solid fa-eraser"></i><span>取消划线</span></button>
        </div>
      </div>

      <!-- 人物卡（正文里点名字弹出；手机上贴底） -->
      <div class="sd-reader-namecard" hidden></div>

      <!-- 底栏（可抽回）：目录 / 进度 / 对话 / 设置（纯图标·风格统一·语音条并入对话抽屉做 tab） -->
      <div class="sd-reader-bottombar">
        <button class="sd-reader-bb sd-reader-toc-btn" title="目录"><i class="fa-solid fa-list-ul"></i></button>
        <button class="sd-reader-bb sd-reader-progress-btn" title="进度"><i class="fa-solid fa-gauge-simple"></i></button>
        <button class="sd-reader-bb sd-reader-dialog-btn" title="对话"><i class="fa-solid fa-comments"></i></button>
        <button class="sd-reader-bb sd-reader-typo-btn" title="设置"><i class="fa-solid fa-gear"></i></button>
      </div>

      <!-- 目录 / 笔记 / 书签 抽屉（笔记编辑直接在「笔记」页内切换·不再独立抽屉） -->
      <div class="sd-reader-panel sd-reader-toc${panel === 'toc' ? ' open' : ''}" data-reader-panel="toc"${hidden(panel === 'toc')} style="height:${m.listDrawerH}px">
        <div class="sd-reader-panel-grip sd-reader-toc-grip" title="拖动调整高度"></div>
        <div class="sd-reader-panel-tabs">
          <button class="active" data-ptab="toc">目录</button>
          ${m.comicMode ? '' : '<button data-ptab="outline">大纲</button><button data-ptab="people">人物</button>'}
          <button data-ptab="notes">笔记</button>
          <button data-ptab="marks">书签</button>
        </div>
        <div class="sd-reader-panel-body">
          <div class="sd-reader-ptab sd-reader-ptab-toc">${parts.toc}</div>
          ${m.comicMode ? '' : '<div class="sd-reader-ptab sd-reader-ptab-outline" hidden></div><div class="sd-reader-ptab sd-reader-ptab-people" hidden></div>'}
          <div class="sd-reader-ptab sd-reader-ptab-notes" hidden>
            <div class="sd-reader-notes-view">${parts.notes}</div>
          </div>
          <div class="sd-reader-ptab sd-reader-ptab-marks" hidden>${parts.marks}</div>
        </div>
      </div>

      <!-- 对话抽屉（伴读书友·可拖拽调高·可图钉固定）：头 tab 切「对话 / 语音条」，语音条并入此抽屉 -->
      <div class="sd-reader-panel sd-reader-dialog${panel === 'dialog' ? ' open' : ''}${m.dTab === 'voice' ? ' sd-reader-dialog-voicing' : ''}" data-reader-panel="dialog"${hidden(panel === 'dialog')} style="height:${m.drawerH}px">
        <div class="sd-reader-panel-grip sd-reader-dialog-grip"></div>
        <div class="sd-reader-dialog-head">
          <div class="sd-reader-dialog-tabs">
            <button class="sd-reader-dtab ${m.dTab === 'chat' ? 'active' : ''}" data-dtab="chat"><i class="fa-solid fa-comments"></i> ${m.assistantMode ? '幕伴小助手' : '对话'}</button>
            <button class="sd-reader-dtab ${m.dTab === 'voice' ? 'active' : ''}" data-dtab="voice"><i class="fa-solid fa-comment-dots"></i> 语音条</button>
          </div>
          <div class="sd-reader-dialog-head-btns">
            <button class="sd-reader-dialog-center" title="伴读中心"><i class="fa-solid fa-book-open-reader"></i></button>
            <button class="sd-reader-dialog-pin ${m.pinned ? 'active' : ''}" title="固定对话框"><i class="fa-solid fa-thumbtack"></i></button>
          </div>
        </div>
        <div class="sd-reader-dialog-body sd-reader-dtab-chat${m.assistantMode ? ' sd-reader-assistant-body' : ''}"${m.dTab === 'chat' ? '' : ' hidden'}>${parts.chat}</div>
        <div class="sd-reader-dialog-body sd-reader-dtab-voice"${m.dTab === 'voice' ? '' : ' hidden'}>${parts.voice}</div>
        <div class="sd-reader-dialog-input${m.assistantMode ? ' is-assistant' : ''}"${m.dTab === 'chat' ? '' : ' hidden'}>
          ${!m.tipSeen ? '<div class="sd-reader-send-tip" role="status"><i class="fa-regular fa-lightbulb"></i><span>单击发送 · 长按邀请 AI 回应 · 桌面双击或移动端上滑可添加图片</span></div>' : ''}
          <div class="sd-reader-assistant-quote"${m.assistantMode && m.quote ? '' : ' hidden'}><i class="fa-solid fa-quote-left"></i><span>${esc(m.quote || '')}</span><button class="sd-reader-assistant-quote-remove" title="移除引用"><i class="fa-solid fa-xmark"></i></button></div>
          ${parts.pendingImages}
          <button class="sd-reader-inbtn sd-reader-assistant-switch${m.assistantMode ? ' active' : ''}" title="${m.assistantMode ? '返回书友对话' : '切换至幕伴小助手'}"><i class="fa-solid ${m.assistantMode ? 'fa-user' : 'fa-lightbulb'}"></i></button>
          ${m.comicMode ? '' : '<button class="sd-reader-inbtn sd-reader-assistant-plot" title="按情节问" aria-pressed="false"><i class="fa-solid fa-magnifying-glass"></i></button>'}
          ${m.comicMode ? `<button class="sd-reader-inbtn sd-reader-dialog-page${m.comicSendPage ? ' active' : ''}" title="带上当前页"><i class="fa-solid fa-image"></i></button>` : ''}
          <textarea class="sd-reader-dialog-ta" placeholder="${m.assistantMode ? '问当前选文，或聊一个衍生问题……' : '但愿你能不期而然地同我一起'}" rows="1"></textarea>
          <button class="sd-reader-inbtn sd-reader-dialog-send${busy ? ' is-stop' : ''}" title="${busy ? '停止回答' : '单击发送；长按让 AI 回复；桌面双击或触屏上滑添加图片'}"><i class="fa-solid ${busy ? 'fa-stop' : 'fa-arrow-up'}"></i></button>
          <input type="file" class="sd-reader-dialog-image-input sd-reader-native-file" accept="image/*" multiple aria-label="选择并发送图片">
        </div>
      </div>

      <!-- 进度抽屉：上行左右半（百分比 | 已读时长）；下行 当前/全文；再下滑块 -->
      <div class="sd-reader-panel sd-reader-progress${panel === 'progress' ? ' open' : ''}" data-reader-panel="progress"${hidden(panel === 'progress')}>
        <div class="sd-reader-panel-grip"></div>
        <div class="sd-reader-prog-inner">
          <div class="sd-reader-prog-halves">
            <div class="sd-reader-prog-half"><div class="sd-reader-prog-pct">${m.pct}<small>%</small></div><div class="sd-reader-prog-cap">已读</div></div>
            <div class="sd-reader-prog-half"><div class="sd-reader-prog-dur">${m.duration}</div><div class="sd-reader-prog-cap">阅读时长</div></div>
          </div>
          <div class="sd-reader-prog-page">${m.ci + 1} / ${m.total}</div>
          <div class="sd-reader-prog-pages"></div>
          <div class="sd-reader-prog-ctl">
            <button class="sd-reader-prev" ${m.ci <= 0 ? 'disabled' : ''} title="上一章"><i class="fa-solid fa-backward-step"></i></button>
            <input type="range" class="qm-range sd-reader-prog-slider" style="--fill-pct:${rangeFill(0, m.total - 1, m.ci)}" min="0" max="${Math.max(0, m.total - 1)}" value="${m.ci}" aria-label="章节">
            <button class="sd-reader-next" ${m.ci >= m.total - 1 ? 'disabled' : ''} title="下一章"><i class="fa-solid fa-forward-step"></i></button>
          </div>
        </div>
      </div>

      <!-- 设置抽屉（快捷几行）与设置窗（主题／配色／排版／字体）：标记在 qianmu-reader-settings-view.js -->
      <div class="sd-reader-panel sd-reader-typo${panel === 'typo' ? ' open' : ''}" data-reader-panel="typo"${hidden(panel === 'typo')}>
        <div class="sd-reader-panel-grip"></div>
        <div class="sd-reader-typo-inner">${parts.quick}</div>
      </div>
      ${parts.sheet}

      <!-- 笔记编辑浮层（脱离五抽屉体系·居中浮层·自带 z-index·永不牵出抽屉/底栏） -->
      <div class="sd-reader-noteoverlay" hidden>
        <div class="sd-reader-noteoverlay-card">
          <div class="sd-reader-noteoverlay-head"><i class="fa-solid fa-pen"></i> 笔记</div>
          <div class="sd-reader-noteedit-quote"></div>
          <textarea class="sd-reader-noteedit-input" placeholder="写下你的想法（留空＝仅作摘录）……"></textarea>
          <input class="sd-reader-noteedit-tags" type="text" placeholder="标签（用逗号分隔，可选）">
          <div class="sd-reader-noteedit-actions">
            <button class="sd-btn sd-reader-noteedit-cancel">取消</button>
            <button class="sd-btn sd-primary sd-reader-noteedit-ok">保存</button>
          </div>
        </div>
      </div>

      <!-- 伴读中心：伴读设定、记忆档案、注入状态与模型接口统一入口 -->
      <div class="sd-reader-morepage" hidden>
        <div class="sd-reader-morepage-top">
          <div class="sd-reader-morepage-title"><i class="fa-solid fa-book-open-reader"></i> 伴读中心</div>
          <button class="sd-reader-more-close" title="关闭"><i class="fa-solid fa-xmark"></i></button>
        </div>
        <div class="sd-reader-morepage-body sd-reader-more-body">${parts.center}</div>
      </div>
    </div>`;
}
