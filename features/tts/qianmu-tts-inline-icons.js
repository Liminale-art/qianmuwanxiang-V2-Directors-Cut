// 正文内联耳机：已配音色可播，未配音色仍显示禁用图标，明确告知是映射缺失而非台词丢失。
// 文本匹配：把 .mes_text 全部文本节点拼成全文做定位，再把匹配末尾映射回具体节点/偏移插入——
// 故台词即便被加粗/链接拆到多个节点（末条最常见）也能命中。
// 从 index.js 搬出（腾入口文件的地方）；依赖由 index.js 传进来，settings 每次调用时现取。
export function createTtsInlineIcons(deps) {
  const { MODULE_NAME, applyQianmuIcons, ttsBindControlBoundary, ttsClearInlineIcons, ttsIsCharacter, ttsResolveVoice, ttsStripPauseMarks } = deps;
  return function ttsInjectInlineIcons(mesEl, lines) {
    const settings = deps.getSettings();
    if (!ttsIsCharacter(mesEl)) return;
    ttsClearInlineIcons(mesEl);
    const textEl = mesEl.querySelector('.mes_text');
    if (!textEl) return;
    // 保留原始下标（与列表项 data-idx 一致），音色映射仅决定按钮是否可用。
    const inlineLines = lines.map((l, i) => ({ line: l, idx: i })).filter((x) => x.line.text);
    if (!inlineLines.length) return;

    // 标签兜底（防小耳机窜进摘要/状态栏等被排除区域）：内联图标只应落在「提取所见」的正文里。
    // 提取用 ttsCleanText 按 tagRules 过滤（extract 模式=只留某些标签内容 / remove 模式=删某些标签段），
    // 但图标匹配扫的是整个 .mes_text DOM——摘要标签的台词仍在 DOM 里，全文兜底匹配就可能窜过去。
    // 故这里用**同一套 tagRules** 把匹配范围限定到与提取一致的区域。
    // 关键守卫：仅当这些自定义标签**真作为 DOM 元素存在**时才启用范围限制；若 ST 把标签渲成纯文本/结构不同，
    // extractActive 为假 → 不做任何限制（回落旧行为，绝不因探测失败导致全体图标消失）。
    const buildTagScope = () => {
      const rules = (Array.isArray(settings.tts?.tagRules) ? settings.tts.tagRules : [])
        .map((r) => ({ name: String(r.name || '').trim().replace(/^<|>$/g, '').toLowerCase(), action: r.action === 'extract' ? 'extract' : 'remove' }))
        .filter((r) => r.name);
      const extractNames = new Set(rules.filter((r) => r.action === 'extract').map((r) => r.name));
      const removeNames = new Set(rules.filter((r) => r.action === 'remove').map((r) => r.name));
      const hasEl = (names) => {
        for (const n of names) { try { if (textEl.getElementsByTagName(n).length) return true; } catch (_) {} }
        return false;
      };
      return {
        extractNames, removeNames,
        extractActive: extractNames.size > 0 && hasEl(extractNames),   // 只在 extract 标签内匹配
        removeActive: removeNames.size > 0 && hasEl(removeNames),       // 跳过 remove 标签内
      };
    };
    const tagScope = buildTagScope();
    // node 的祖先链（到 textEl 为止）里是否有标签名命中 names
    const inNamedAncestor = (node, names) => {
      let el = node.parentElement;
      while (el && el !== textEl) {
        if (names.has(el.tagName.toLowerCase())) return true;
        el = el.parentElement;
      }
      return false;
    };
    // 收集 .mes_text 下全部文本节点（跳过内联钮内部），拼全文 + 段映射。splitText 不改文本内容，故每句重收一次即可。
    // scoped=true 时额外按 tagRules 限定范围（防小耳机窜进摘要等被排除区域）；但仅作「加分项」——
    // 见下方安全网：若限定后扫出为空（说明 DOM 结构与假设不符，如 ST 把 content 标签渲成了非包裹结构），
    // 自动回落 scoped=false 全量扫，绝不因范围假设失误导致全体图标消失（功能优先于边缘兜底）。
    const collect = (scoped) => {
      const segs = [];
      let full = '';
      const w = document.createTreeWalker(textEl, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => {
          if (n.parentElement?.closest('.sd-tts-inline')) return NodeFilter.FILTER_REJECT;
          // 跳过 <style>/<script> 内的文本节点：美化模板(如 custom-minimal-timeline-node)带内嵌 CSS，
          // TreeWalker 的 SHOW_TEXT 会把 CSS 文本也收进 full，插在台词字符之间→台词在 full 里不连续→五档全失。
          // 提取路径 ttsCleanText 已 stripHtml 去 style，此处对齐（否则内联匹配所见与提取不一致）。
          if (n.parentElement?.closest('style, script')) return NodeFilter.FILTER_REJECT;
          if (scoped) {
            // extract 模式：只接受在 extract 标签内的文本；remove 模式：拒绝在 remove 标签内的文本
            if (tagScope.extractActive && !inNamedAncestor(n, tagScope.extractNames)) return NodeFilter.FILTER_REJECT;
            if (tagScope.removeActive && inNamedAncestor(n, tagScope.removeNames)) return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      });
      let node;
      while ((node = w.nextNode())) {
        const s = node.nodeValue || '';
        segs.push({ node, start: full.length, end: full.length + s.length });
        full += s;
      }
      return { full, segs };
    };
    // 全文位置 pos → (节点, 节点内偏移)
    const locateNode = (segs, pos) => {
      for (const seg of segs) {
        if (pos > seg.start && pos <= seg.end) return { node: seg.node, offset: pos - seg.start };
      }
      const last = segs[segs.length - 1];
      return last ? { node: last.node, offset: (last.node.nodeValue || '').length } : null;
    };
    // 引号兜底:模型偶尔会让正文与提取文本的引号有出入(嵌套混用/全半角错位/多/少一个),字节级 indexOf 必失。
    // 故第三档把双方所有引号类字符抹掉再找,再用位置映射回原文具体偏移。
    // 字符集只收书面对话常态引号:直/弯双引号、直/弯单引号(双引号内嵌套用)、CJK 角括号两级。
    // 刻意不含【】()及德/法/CJK 罕用变体——前者多用于标签/状态栏,后者书面对话几乎不出现,纳入只增误匹配。
    // ⚠️ 全部用 Unicode 转义,严禁写字面引号:字面弯引号在某些编辑器/shell/编码往返里会被悄悄改成直引号(本 bug 的根因),
    //    而漏掉直引号(U+0022/U+0027)又会让「一侧直引号、一侧弯引号」的对话在去引号归一后仍不相等→字节匹配失败。
    //    收录:直双 U+0022、弯双 U+201C/U+201D、直单 U+0027、弯单 U+2018/U+2019、CJK 角括号两级 U+300C-U+300F。
    const QUOTES = /[\u0022\u201C\u201D\u0027\u2018\u2019\u300C\u300D\u300E\u300F]/g;
    const stripQuotes = (s) => s.replace(QUOTES, '');
    // 归一化 full：返回去引号后的串 + map[i]=去引号串第 i 位在原 full 里的位置（含末位 = full.length，便于落末尾）
    const normalizeWithMap = (s) => {
      let out = '';
      const map = [];
      for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (QUOTES.test(c)) { QUOTES.lastIndex = 0; continue; }
        QUOTES.lastIndex = 0;
        map.push(i);
        out += c;
      }
      map.push(s.length);
      return { norm: out, map };
    };
    const stripEdges = (s) => s.replace(/^[\s“”"「」『』,，。.!！?？、…—\-]+|[\s“”"「」『』,，。.!！?？、…—\-]+$/g, '');
    // 第四档「深度归一」兜底：模型返回文本常与正文中段差一个空格 / 全角半角标点错位（，↔,、？↔?）/ 多空白，
    // 前三档（精确/去首尾/去引号）都按字节比中段，差一个就全句落空→正文无图标（列表却有，因列表不需定位）。
    // 这一档把双方都「去全部空白 + 去引号 + 全角标点折半角(仅标点·绝不碰正文字)」再找，带位置映射回原文真实下标。
    const PUNCT_FOLD = { '，': ',', '。': '.', '！': '!', '？': '?', '；': ';', '：': ':', '（': '(', '）': ')', '、': ',', '—': '-', '～': '~' };
    const deepNormWithMap = (s) => {
      let out = '';
      const map = [];
      for (let i = 0; i < s.length; i++) {
        let c = s[i];
        if (/\s/.test(c)) continue;                       // 去全部空白
        QUOTES.lastIndex = 0;
        if (QUOTES.test(c)) { QUOTES.lastIndex = 0; continue; }   // 去引号
        if (PUNCT_FOLD[c]) c = PUNCT_FOLD[c];             // 全角标点→半角（仅标点）
        map.push(i);
        out += c;
      }
      map.push(s.length);
      return { norm: out, map };
    };
    const deepNorm = (s) => deepNormWithMap(s).norm;

    let cursor = 0;        // 全文位置游标，逐句前移（提取顺序≈正文顺序时走这条快路）
    const usedStarts = new Set();   // 已落点的起始位，防全文兜底时把同一处重复命中
    // 从 from 起在 full 里找 needle，返回 {start,end} 或 null。五档：1)精确 2)去首尾标点 3)双方去引号+位置回映 4)深度归一(去空白+引号+全角标点折半角)+位置回映 5)尾锚定(合并句兜底)
    const findFrom = (full, needle, from) => {
      let i = full.indexOf(needle, from);
      if (i >= 0) return { start: i, end: i + needle.length, tier: 1 };
      const core = stripEdges(needle);
      if (core.length >= 2 && core !== needle) {
        i = full.indexOf(core, from);
        if (i >= 0) return { start: i, end: i + core.length, tier: 2 };
      }
      const needleNQ = stripQuotes(needle.trim());
      if (needleNQ.length >= 2) {
        const { norm, map } = normalizeWithMap(full);
        let ncursor = 0;
        while (ncursor < map.length - 1 && map[ncursor] < from) ncursor++;
        const ni = norm.indexOf(needleNQ, ncursor);
        if (ni >= 0) return { start: map[Math.min(ni, map.length - 1)], end: map[Math.min(ni + needleNQ.length, map.length - 1)], tier: 3 };
      }
      // 第四档：深度归一（去空白+引号+全角标点折半角）——吃掉「中段差一个空格/全半角标点错位」这类最常见失配
      const needleDeep = deepNorm(needle);
      if (needleDeep.length >= 2) {
        const { norm, map } = deepNormWithMap(full);
        let dcursor = 0;
        while (dcursor < map.length - 1 && map[dcursor] < from) dcursor++;
        const di = norm.indexOf(needleDeep, dcursor);
        if (di >= 0) return { start: map[Math.min(di, map.length - 1)], end: map[Math.min(di + needleDeep.length, map.length - 1)], tier: 4 };
      }
      // 第五档·尾锚定（治「合并台词」）：模型把同一说话人被动作隔开的多段引号拼成一句 → 正文里此串不连续存在，前四档必失。
      // 但那句台词的**最后一段引号内容**在正文里必然连续出现。故取 needle 的「最长连续后缀」——从尽量长开始，
      // 逐字从前端缩短，直到这个后缀在正文里能连续找到为止。这样能自动跳过「横跨动作描写/段落分裂处」的失配
      // （长后缀含中间动作→找不到→缩短→最终缩到真·最后一段引号内容→命中），🔊 落在合并句末尾。
      if (needleDeep.length >= 3) {
        const { norm, map } = deepNormWithMap(full);
        let dcursor = 0;
        while (dcursor < map.length - 1 && map[dcursor] < from) dcursor++;
        const MIN_TAIL = 3;                                  // 后缀至少 3 字（含标点）：合并句末段常是「下来。」这类短句(归一 下来.=3)，4 字门槛会漏
        const MAX_TAIL = Math.min(24, needleDeep.length);    // 上限 24，避免超长串徒劳扫描
        let best = -1, bestLen = 0;
        for (let len = MAX_TAIL; len >= MIN_TAIL; len--) {
          const suf = needleDeep.slice(needleDeep.length - len);
          const si = norm.indexOf(suf, dcursor);
          if (si >= 0) { best = si; bestLen = len; break; }   // 最长可命中后缀即止（长优先→短，precision 不降）
        }
        if (best >= 0) {
          // start 用后缀起点（供 usedStarts 去重）；end 锚到**最后一个命中字的原文位置 +1**（紧贴台词末字之后），
          // 不能用 map[best+bestLen]（那是下一个保留字的位置，跨越了中间的空白/引号/动作→落点会溢出到下一段落或正文末尾，
          // 致🔊另起一段·用户报的合并句末段跨行 bug）。best+bestLen-1 是末字在 norm 的下标，map 回原文再 +1 即紧贴其后。
          const lastCharPos = map[Math.min(best + bestLen - 1, map.length - 1)];
          return { start: map[Math.min(best, map.length - 1)], end: Math.min(lastCharPos + 1, full.length), tier: 5, tailLen: bestLen };
        }
      }
      return null;
    };
    // 安全网：先试范围限定扫一次；限定后若扫出为空（DOM 结构与假设不符），本条消息一律回落全量扫。
    // 只在真有 tagRules 限定意义时才试（否则直接全量），避免每条消息白跑一次限定 collect。
    const wantScope = tagScope.extractActive || tagScope.removeActive;
    const useScoped = wantScope ? (collect(true).full.trim().length > 0) : false;
    for (const { line, idx: lineIdx } of inlineLines) {
      const needle = ttsStripPauseMarks(line.text).trim();   // 去停顿标记再匹配（标记不在正文里，留着必失配）
      if (needle.length < 2) continue;
      const { full, segs } = collect(useScoped);
      // 先从游标前向找（提取顺序==正文顺序时最快、且天然按序去重）；
      // 找不到再从 0 全文兜底——根治「提取顺序≠正文顺序」时靠前的句被游标甩过→正文无图标（列表却有）。
      let hit = findFrom(full, needle, cursor);
      if (!hit || usedStarts.has(hit.start)) {
        let scan = findFrom(full, needle, 0);
        while (scan && usedStarts.has(scan.start)) scan = findFrom(full, needle, scan.end);   // 跳过已用，找下一处
        if (scan) hit = scan;
      }
      if (!hit) {
        // 诊断：5 档全失（同位置确定性丢失时排查真因用）。打出未定位台词 + 渲染后正文片段，
        // 用户复现后把这行发来即可精准定位是正则改写/文本插入/其他，而非再盲加匹配档。
        try { console.warn(`[${MODULE_NAME}] 内联🔊未定位 · 台词="${needle.slice(0, 60)}" · 归一后="${deepNorm(needle).slice(0, 60)}" · 正文归一片段="${deepNorm(full).slice(0, 200)}"`); } catch (_) {}
        continue;   // 五档全失：跳过内联，列表里仍有该句
      }
      usedStarts.add(hit.start);
      let endPos = hit.end;
      // 诊断（命中侧）：打出命中档位 + 落点前后文，用于区分「误配到别处」vs「命中正确但不可见」。
      // 仅第 5 档（尾锚定·合并句兜底，最易误配到叙事里同词）打，避免刷屏；前四档精确度高不记录。
      if (hit.tier === 5) {
        try {
          const ctxStart = Math.max(0, hit.start - 15);
          console.warn(`[${MODULE_NAME}] 内联🔊尾锚定命中(tier5·tail${hit.tailLen}) · 台词="${needle.slice(0, 40)}" · 落点前后文="…${full.slice(ctxStart, hit.end + 5)}…" · start=${hit.start}`);
        } catch (_) {}
      }
      if (hit.start >= cursor) cursor = endPos;   // 仅前向命中才推进游标，保持快路单调
      // 若插入点紧跟着闭合引号（"」'』等），顺势越过去——视觉上挂在台词整体外缘更自然。
      // 但要防「越过引号后跨到下一段落/文本节点」：合并句末段正好在段落末尾时，跳过 」会把落点推到下一段开头→图标另起一段。
      // 故先记原落点所在节点，越引号后若换了节点，回退到原落点（宁可挨着引号内侧，也不跳到下一段）。
      const endNodeBefore = locateNode(segs, endPos)?.node || null;
      let skipped = endPos;
      while (skipped < full.length && QUOTES.test(full[skipped])) { QUOTES.lastIndex = 0; skipped++; }
      QUOTES.lastIndex = 0;
      const skippedNode = locateNode(segs, skipped)?.node || null;
      endPos = (skippedNode === endNodeBefore) ? skipped : endPos;   // 越引号未换节点才采纳；换了则守在原落点
      const at = locateNode(segs, endPos);
      if (!at) continue;
      const target = at.node;
      let after;
      if (at.offset >= (target.nodeValue || '').length) after = target.nextSibling;   // 落在节点末尾
      else after = target.splitText(at.offset);                                        // 节点中间：切开
      const icon = document.createElement('button');
      const voiced = !!ttsResolveVoice(line.speaker);
      icon.type = 'button';
      icon.className = `sd-tts-play sd-tts-inline${voiced ? '' : ' sd-tts-novoice'}`;
      icon.title = voiced ? '播放（双击设置语速/情绪并重生成）' : `当前配音模型未匹配“${line.speaker || '未知'}”的音色`;
      icon.disabled = !voiced;
      icon.dataset.idx = String(lineIdx);   // 与列表项同下标，回查缓存 lines 取持久化 override + 同步高亮
      // 自描述兜底：与列表项 .sd-tts-line 一样带 speaker/text/emotion，缓存查不到（key 失配/内存清/重渲染）时也能现搭出正确 line，
      // 不致回落成「未知」→「未配置音色」（内联图标不在 .sd-tts-line 内，解析时 host=图标自身，靠这几个 dataset 兜底）
      icon.dataset.speaker = line.speaker || '未知';
      icon.dataset.text = line.text || '';
      icon.dataset.emotion = line.emotion || 'auto';
      if (Number.isFinite(line.speed)) icon.dataset.speed = String(line.speed);   // 提取注入的语速快照：快捷窗回落 dataset 时也能显出确切值（与情绪同款）
      icon.innerHTML = '<i class="fa-solid fa-headphones"></i>';
      ttsBindControlBoundary(icon);
      // 防「图标独自掉到下一行」根治：把图标前的最后一个字符抠出来，与图标一同塞进 white-space:nowrap 的胶囊 span。
      // （旧方案用 Word Joiner 文本节点，但 inline-flex 原子盒前的断行点浏览器对 WJ 支持不稳→仍偶尔掉行；
      //  把「末字＋图标」焊成一个 nowrap 整体后，图标最多带着前一个字一起换行，绝不会孤零零单起一行。）
      const glue = document.createElement('span');
      glue.className = 'sd-tts-glue';
      const tv = target.nodeValue || '';
      if (tv.length) {   // 有前导字符→抠出末字焊进胶囊
        target.nodeValue = tv.slice(0, -1);
        glue.appendChild(document.createTextNode(tv.slice(-1)));
      }
      glue.appendChild(icon);
      if (after) after.parentNode.insertBefore(glue, after);
      else target.parentNode.appendChild(glue);
      applyQianmuIcons(glue);
    }
    // 在正文最靠前的小喇叭前插「连续播放本条」钮。注意：因有乱序兜底，插入顺序≠DOM 顺序，
    // 故取 DOM 中实际第一个内联图标作锚点（而非最先创建的那个），保证连播钮真在最前。
    const domFirstIcon = textEl.querySelector('.sd-tts-inline.sd-tts-play:not(:disabled)');
    if (domFirstIcon) {
      const playAll = document.createElement('button');
      playAll.type = 'button';
      playAll.className = 'sd-tts-inline sd-tts-inline-playall';
      playAll.title = '连续播放本条全部台词';
      playAll.setAttribute('aria-label', '连续播放本条');
      playAll.innerHTML = '<i class="fa-regular fa-circle-play"></i>';
      ttsBindControlBoundary(playAll);
      // 连播钮插进首个小喇叭所在的胶囊 span（同一 nowrap 整体）：连播钮＋末字＋喇叭三者焊在一起，绝不彼此拆行。
      domFirstIcon.parentNode.insertBefore(playAll, domFirstIcon);
      applyQianmuIcons(playAll);
    }
  };
}
