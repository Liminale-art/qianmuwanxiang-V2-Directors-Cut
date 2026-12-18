import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { quickDialGeometry, quickDialCyclic, quickDialDelta, quickDialOffset, quickDialAngle, quickDialSelected, quickDialOpacity, quickDialBlur, quickDialTone, tidyCellRows, bindQuickCellLayout } from '../features/quick-wheel/qianmu-quick-dial.js';

test('quick cells fill every row: rows differ by at most one cell and none is left with a stray one or two', () => {
  assert.deepEqual(tidyCellRows(17, 209), [3, 3, 3, 3, 3, 2], 'the narrowest phone panel: cells stay wide enough for a four-character label');
  assert.deepEqual(tidyCellRows(17, 283), [4, 4, 3, 3, 3]);
  assert.deepEqual(tidyCellRows(17, 319), [5, 4, 4, 4]);
  assert.deepEqual(tidyCellRows(17, 700), [9, 8], 'a wide panel');
  assert.deepEqual(tidyCellRows(16, 283), [4, 4, 4, 4]);
  assert.deepEqual(tidyCellRows(17, 60), [3, 3, 3, 3, 3, 2], 'never fewer than three to a row');
  assert.deepEqual(tidyCellRows(17, 0), [4, 4, 3, 3, 3], 'width not known yet: plan for four');
  assert.deepEqual(tidyCellRows(0, 400), []);
  for (let count = 1; count <= 40; count++) for (let width = 120; width <= 1400; width += 37) {
    const rows = tidyCellRows(count, width);
    assert.equal(rows.reduce((a, b) => a + b, 0), count);
    assert.ok(Math.max(...rows) - Math.min(...rows) <= 1, `${count} cells at ${width}px: ${rows}`);
    assert.ok(Math.max(...rows) <= 9);
  }
});

test('the cell layout writes each cell its row size and one shared height, and lays out again after a reorder', () => {
  const cell = id => ({ dataset: { command: id }, vars: {}, style: { setProperty(name, value) { this.owner.vars[name] = value; } } });
  const cells = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(cell); for (const item of cells) item.style.owner = item;
  const list = { clientWidth: 330, vars: {}, isConnected: true, querySelectorAll: () => cells, style: { setProperty: (name, value) => { list.vars[name] = value; } } };
  const observers = [];
  class Observer { constructor(run) { this.run = run; observers.push(this); } observe() {} disconnect() { this.off = true; } }
  const stop = bindQuickCellLayout(list, { window: { ResizeObserver: Observer, MutationObserver: Observer } });
  assert.deepEqual(cells.map(item => item.vars['--qm-row']), ['4', '4', '4', '4', '3', '3', '3']);
  assert.equal(list.vars['--qm-cell-h'], '70px');
  cells.reverse(); observers[1].run();
  assert.deepEqual(cells.map(item => item.vars['--qm-row']), ['4', '4', '4', '4', '3', '3', '3'], 'the dragged order is laid out afresh');
  list.clientWidth = 480; observers[0].run();
  assert.deepEqual(cells.map(item => item.vars['--qm-row']), ['7', '7', '7', '7', '7', '7', '7']);
  stop(); assert.ok(observers.every(observer => observer.off));
});

const phone = side => quickDialGeometry({ centerX: side === 'right' ? 340 : 20, centerY: 400, width: 360, height: 780, size: 44 });
const point = (geo, offset) => { const angle = quickDialAngle(offset, geo); return [geo.sign * geo.ringX * Math.cos(angle), geo.ringY * Math.sin(angle)]; };

test('the arc is a tall half ellipse bulging away from the edge the logo sits on, and fits narrow screens', () => {
  const right = phone('right'), left = phone('left');
  assert.equal(right.side, 'right'); assert.equal(right.sign, -1, 'logo on the right: the arc bulges to the left');
  assert.equal(left.side, 'left'); assert.equal(left.sign, 1);
  for (const geo of [right, left]) {
    assert.ok(geo.rx >= 100 && geo.rx <= 164);
    assert.ok(geo.ry > geo.rx * 1.25, 'the arc is stretched vertically, not a circle');
    assert.ok(geo.ringX < geo.rx && geo.ringY < geo.ry, 'entries sit inside the arc');
    assert.ok(geo.rx + 96 <= 360, 'room is left outside the arc for the name box');
  }
  const wide = quickDialGeometry({ centerX: 1880, centerY: 500, width: 1920, height: 1000, size: 80 });
  assert.equal(wide.rx, 164, 'the horizontal radius grows with the logo size up to its cap');
  assert.equal(right.x, 340 + 40, 'the dial is pulled toward the edge the logo sits on: its centre may pass the edge by 20px');
  assert.equal(left.x, 20 - 40);
  assert.equal(wide.x, 1880 + 50, 'never by more than 50px');
  const short = quickDialGeometry({ centerX: 340, centerY: 30, width: 360, height: 300, size: 44 });
  assert.ok(short.ry <= 300 * 0.47 + 1 || short.ry === short.rx, 'a short viewport limits the vertical stretch');
});

test('the pointer dot sits between the arc and the pointed entry with the same gap on both sides', () => {
  const geo = phone('right'), grownHalf = geo.chip * 1.3 / 2, dotRadius = 3.5;
  const arcToDot = geo.rx - (geo.dot + dotRadius), dotToEntry = (geo.dot - dotRadius) - (geo.ringX + grownHalf);
  assert.ok(Math.abs(arcToDot - dotToEntry) < 1e-9, 'equal spacing: arc — dot — entry');
  assert.ok(arcToDot >= 7 && arcToDot <= 12);
});

test('neighbouring entries keep the same edge-to-edge gap while the pointed one grows, all the way round the arc', () => {
  const geo = phone('right'), size = delta => geo.chip * (1 + 0.3 * Math.max(0, 1 - Math.abs(delta)));
  for (const position of [0, 0.25, 0.5, 0.8]) {
    const gaps = [];
    for (let index = -2; index < 2; index++) {   // the entries nearest the pointer, all inside the visible arc
      const a = index - position, b = index + 1 - position;
      const [ax, ay] = point(geo, quickDialOffset(a, geo)), [bx, by] = point(geo, quickDialOffset(b, geo));
      gaps.push(Math.hypot(bx - ax, by - ay) - (size(a) + size(b)) / 2);
    }
    assert.ok(Math.max(...gaps) - Math.min(...gaps) < 2.5, `gaps stay even at position ${position}: ${gaps.map(gap => gap.toFixed(1)).join(', ')}`);
    assert.ok(Math.min(...gaps) > 8, 'entries never crowd each other');
  }
});

test('positions along the ellipse: symmetric, monotonic, and hidden once past the visible quarter', () => {
  const geo = phone('left');
  assert.equal(quickDialAngle(0, geo), 0);
  assert.ok(Math.abs(quickDialAngle(60, geo) + quickDialAngle(-60, geo)) < 1e-12);
  let last = -1;
  for (let offset = 0; offset <= 140; offset += 20) { const angle = quickDialAngle(offset, geo); assert.ok(angle > last); last = angle; }
  assert.ok(quickDialAngle(5000, geo) > Math.PI / 2, 'far entries resolve beyond the visible range');
});

test('five slots: two entries on each side of the pointer fill the visible arc, the next one is out of sight', () => {
  for (const geo of [phone('right'), quickDialGeometry({ centerX: 1880, centerY: 500, width: 1920, height: 1000, size: 48 })]) {
    const quarter = Math.PI / 2;
    assert.ok(Math.abs(quickDialAngle(quickDialOffset(2, geo), geo)) < 80 * Math.PI / 180, 'the second neighbour is inside the visible arc');
    assert.ok(Math.abs(quickDialAngle(quickDialOffset(3, geo), geo)) > 78 * Math.PI / 180 || Math.abs(quickDialAngle(quickDialOffset(3, geo), geo)) > quarter, 'the third neighbour falls at or beyond its edge');
    assert.ok(geo.pitch >= geo.chip + 8, 'entries never touch');
  }
  assert.equal(quickDialOpacity(0), 1);
  assert.ok(quickDialOpacity(1) > 0.9 && quickDialOpacity(1) < 1, 'a neighbour is only slightly fainter');
  assert.ok(quickDialOpacity(2) > 0.45 && quickDialOpacity(2) < quickDialOpacity(1), 'the outer slot is fainter still');
  assert.equal(quickDialOpacity(2.9), 0); assert.equal(quickDialOpacity(-2.9), 0);
  assert.equal(quickDialBlur(0), 0, 'the entry at the pointer is sharp');
  assert.ok(quickDialBlur(0.1) === 0 && quickDialBlur(-1) === quickDialBlur(1), 'symmetric, and sharp while just nudged');
  let last = 0;
  for (let away = 0.2; away <= 2.9; away += 0.1) { const blur = quickDialBlur(away); assert.ok(blur >= last && blur <= 3, `blur grows with distance (${away.toFixed(1)})`); last = blur; }
  assert.ok(quickDialBlur(1) >= 0.8 && quickDialBlur(1) <= 1.4 && quickDialBlur(2) > quickDialBlur(1) + 0.8, 'each slot further out is visibly softer');
});

test('defocus: entries blur with distance through filter only, and the arc glow stays tight', () => {
  const module = readFileSync(new URL('../features/quick-wheel/qianmu-quick-dial.js', import.meta.url), 'utf8'), css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  assert.match(module, /put\(node, 'filter', blur > 0\.05 \? `blur\(\$\{blur\.toFixed\(1\)\}px\)` : ''\);/, 'the pointed entry carries no filter at all');
  assert.match(module, /opacity: 1, filter: 'none' \}, home = \{ transform: 'none' \};/, 'the logo slides in and out sharp');
  assert.match(css, /\.qm-dial-item \{[^}]*will-change: translate, opacity, filter;/);
  const glow = css.match(/\.qm-dial \.qm-dial-glow \{([^}]*)\}/)[1], wide = css.match(/\.qm-dial \.qm-dial-glow-wide \{([^}]*)\}/)[1];
  assert.ok(Number(/stroke-width: ([\d.]+)/.exec(glow)[1]) <= 3 && Number(/blur\(([\d.]+)px\)/.exec(glow)[1]) <= 2, 'inner glow hugs the line');
  assert.ok(Number(/stroke-width: ([\d.]+)/.exec(wide)[1]) <= 8 && Number(/blur\(([\d.]+)px\)/.exec(wide)[1]) <= 4 && Number(/opacity: ([\d.]+)/.exec(wide)[1]) <= .15, 'outer glow is barely there');
});

test('entries wrap around only when there are more than the five slots can show', () => {
  const geo = phone('right');
  assert.equal(quickDialCyclic(4), false); assert.equal(quickDialCyclic(6), false); assert.equal(quickDialCyclic(7), true); assert.equal(quickDialCyclic(17), true);
  assert.equal(quickDialDelta(3, 1, 4, false), 2); assert.equal(quickDialDelta(0, 3, 4, false), -3);
  assert.equal(quickDialDelta(16, 0, 17, true), -1, 'the last entry sits just before the first');
  assert.equal(quickDialDelta(0, 16, 17, true), 1);
  assert.equal(quickDialDelta(2, 19, 17, true), 0, 'positions beyond one full turn still resolve');
  assert.equal(quickDialSelected(1.4, 5, false), 1); assert.equal(quickDialSelected(1.6, 5, false), 2);
  assert.equal(quickDialSelected(-0.8, 5, false), 0); assert.equal(quickDialSelected(7.2, 5, false), 4);
  assert.equal(quickDialSelected(-1, 17, true), 16); assert.equal(quickDialSelected(17.2, 17, true), 0); assert.equal(quickDialSelected(35, 17, true), 1);
});

test('entry tint blends the two theme colours and falls back quietly on unknown formats', () => {
  assert.equal(quickDialTone('#000000', '#ffffff', 0.5), '#808080');
  assert.equal(quickDialTone('#fff', '#000', 0), '#ffffff');
  assert.equal(quickDialTone('#102030', '#302010', 4), '#302010', 'ratio is clamped');
  assert.equal(quickDialTone('rgb(1, 2, 3)', '#ffffff', 0.5), '');
  assert.equal(quickDialTone(undefined, '#ffffff', 0.5), '');
});

test('wiring: same gestures as the hive (tap opens the panel, long press opens the dial), bare arc, round frames', () => {
  const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8'), css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  const module = readFileSync(new URL('../features/quick-wheel/qianmu-quick-dial.js', import.meta.url), 'utf8');
  assert.match(source, /const quickDial = createQuickDial\(\{\s*id: QUICK_WHEEL_ID,/, 'one launcher layer: closing the hive closes the dial too');
  assert.match(source, /if \(open\?\._qmCleanup\) open\._qmCleanup\(\); else open\?\.remove\(\);/);
  assert.match(source, /function openQuickWheel\(btn\) \{\s*closeQuickWheel\(\);\s*closeFloorNavigator\(\);\s*if \(settings\.quickLauncher === 'dial'\) return void quickDial\.open\(btn\);/, 'the long press that opens the hive opens the dial instead');
  assert.doesNotMatch(source + module, /quickDial\.grab|function grab\(/, 'after the long press, moving the finger moves the logo exactly as with the hive; the dial is turned by a separate gesture');
  assert.match(source, /if \(wheelOpened\) \{[\s\S]{0,260}closeQuickWheel\(\);\s*wheelOpened = false;\s*\}\s*moved = true;/, 'dragging after the long press closes the launcher and moves the logo');
  assert.match(css, /#story-director-float\.sd-float-dragging\.sd-wheel-away \{ filter: none !important; \}/, 'the logo is visible again the moment it is dragged');
  assert.match(module, /current\.root\.id = LEAVING_ID;/, 'while closing, the layer keeps a styled id so the logo never paints at its natural size');
  assert.doesNotMatch(module + css, /qm-dial-more|···/, 'no ellipsis markers at the ends of the arc');
  assert.match(module, /accent = look\?\.getPropertyValue\('--sd-float-edge'\)\.trim\(\) \|\| colors\.mainEdge \|\| colors\.edges\?\.\[0\] \|\| '#c99b51';/, 'arc, dot and frames read the accent the floating logo itself shows, so every theme and day/night follows');
  assert.match(module, /setProperty\('--qd-chip-bg', look\.backgroundColor\)/, 'dial entries are drawn with the floating logo fill');
  assert.match(module, /current\.home\?\.style\.setProperty\('--qd-grow', '1'\)/, 'the logo returns at its resting size and style');
  assert.match(css, /html\[data-qm-launcher="dial"\] #story-director-float \{[^}]*justify-content: center !important; align-items: center !important;/, 'the logo is centred in the round floating entry');
  assert.doesNotMatch(source, /quickDial\.press|sd-float-lifted/, 'no press-to-open gesture: a tap opens the main panel as with the hive');
  assert.match(source, /run: \(id\) => id \? runQuickWheelCommand\(id\) : openModal\(\)/, 'the first entry opens the main panel');
  assert.match(module, /prefers-reduced-motion: reduce/);
  assert.match(module, /const copy = mark\.cloneNode\(true\);/, 'the logo entry reuses the very mark the floating entry shows, so recoloured theme logos follow too');
  assert.match(module, /for \(const name of \['--qm-ink', '--qm-accent'\]\)/, 'and carries its two theme colours');
  assert.match(module, /width:\$\{\(width \/ rect\.width \* 100\)\.toFixed\(2\)\}%/, 'at the proportion it has inside the floating entry');
  assert.match(css, /:is\(\.is-sliding, \.is-settling\) \.qm-dial-chip \{ -webkit-backdrop-filter: none; backdrop-filter: none; \}/, 'no per-frame backdrop blur while the dial turns');
  assert.doesNotMatch(css, /\.qm-dial-chip \{[^}]*filter: drop-shadow/, 'entry shadows are box shadows, not filters');
  assert.match(module, /chip\.animate\(\[\{ transform: 'scale\(1\)' \}, \{ transform: 'scale\(\.8\)'/, 'the entry dips and springs back before its panel opens');
  assert.doesNotMatch(module + css, /qm-dial-drop|qm-dial-scrim/, 'no bump on the arc and no backing disc');
  assert.match(css, /\.qm-dial-chip \{[^}]*border-radius: 50%;[^}]*inset 0 0 0 calc\(1\.2px \/ var\(--qd-grow, 1\)\)/, 'round frames with the same 1.2px line as the hive outline');
  assert.match(css, /\.qm-dial-chip > img \{ width: 82%; height: 82%; object-fit: contain; translate: 0 1px; pointer-events: none; \}/, 'the logo fits inside its round frame uncropped, slightly enlarged and nudged 1px down');
  assert.match(css, /#story-director-float > img, [^{]*\{ width: 82% !important; height: 82% !important; [^}]*translate: 0 1px;/, 'the floating entry draws the logo at the same proportion and offset');
  assert.match(module, /const list = \[\.\.\.\(items\?\.\(\) \|\| \[\]\), \{ id: HOME, label: '千幕', home: true \}\];/, 'the main-panel entry is the last slot, not a second logo at the front');
  assert.match(module, /origin\.classList\?\.add\('sd-wheel-away'\);[\s\S]{0,400}flyHome\(view, false\);/, 'the round logo itself slides into the arc when the dial opens');
  assert.match(module, /const motion = flyHome\(current, true\);/, 'and slides back when it closes');
  assert.match(css, /#story-director-float\.sd-wheel-away \{ filter: opacity\(0\) !important;/);
  assert.match(source, /settings\.quickLauncher === 'dial' \? 'circle\(50%\)' : 'polygon\(/, 'the floating logo is a circle in dial mode');
  assert.match(css, /html\[data-qm-launcher="dial"\] \.sd-detached-notes-entry > :is\(i, \.qm-glyph-icon\) \{[^}]*\* \.46\)/, 'dragged-out entries use the dial icon proportion');
  assert.match(css, /\.qm-prose-hive-layer\.qm-prose-hive-floor \{ z-index: 2147483000; \}/, 'the dragged-out chat toolkit entry sits below the main panel');
  assert.match(css, /html\[data-qm-launcher="dial"\] \.sd-detached-notes-entry \{[^}]*clip-path: circle\(50%\)/, 'dragged-out entries are round in dial mode');
  // 纸间外观把已登记图层里的按钮一律改成直角；拖出的入口在轮盘形态下靠圆角画圆框，被改成直角后圆裁切只剩四段弧。
  const skins = readFileSync(new URL('../features/appearance/qianmu-theme-skins.css', import.meta.url), 'utf8');
  const square = skins.match(/\[data-qm-theme="editorial"\] :is\(\s*(button[^,]*),/)[1];
  assert.match(square, /:where\(:not\(\.sd-detached-notes-entry\)\)$/, 'the paper skin leaves dragged-out launcher entries round, without raising the rule specificity');
  assert.match(source, /setAttribute\('data-qm-launcher', settings\.quickLauncher === 'dial' \? 'dial' : 'hive'\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ :is\(#story-director-quick-wheel, #qm-dial-leaving\)\.qm-dial \.qm-dial-stage > :not\(\.qm-dial-items\), [^{]*\.qm-dial-item:not\(\.is-home\) \{ animation: none; \} \}/);
  assert.match(css, /\.qm-dial-item:not\(\.is-home\) \{ animation: qm-dial-in [^}]*backwards; \}\s*@keyframes qm-dial-in \{ from \{ opacity: 0; \} \}/, 'the logo entry takes no part in the fade-in: it slides in from the floating entry unchanged');
  assert.match(css, /\.qm-dial-item\.is-current:not\(\.is-home\) \.qm-dial-chip \{ background:/, 'the logo entry is never tinted at the pointer');
  assert.match(module, /scale\(\$\{\(from\.scale \/ grow\)\.toFixed\(3\)\}\)/, 'the slide starts at the floating entry size even when the logo entry is enlarged at the pointer');
  assert.match(css, /:is\(#story-director-quick-wheel, #qm-dial-leaving\)\.qm-dial\.qm-dial-right \.qm-dial-label \{ right: calc\(var\(--qd-r\) \+ 12px\); \}/, 'the name box sits outside the arc');
  assert.ok(JSON.parse(readFileSync(new URL('../release-files.json', import.meta.url), 'utf8')).files.includes('features/quick-wheel/qianmu-quick-dial.js'));
});

test('turning: one layout per frame, a fast mouse wheel never drops a slot, a trackpad turns continuously', () => {
  const module = readFileSync(new URL('../features/quick-wheel/qianmu-quick-dial.js', import.meta.url), 'utf8');
  assert.match(module, /view\.position = limit\(slide\.from - dy \/ view\.geo\.pitch\);\s*draw\(\);/, 'finger moves only queue a frame');
  assert.match(module, /current\.drawing = requestAnimationFrame\(/);
  assert.match(module, /if \(seen\[key\] === value\) return;/, 'unchanged entries are not restyled');
  assert.match(module, /base = current\.heading \?\? nearest\(\)/, 'wheel notches add up while the dial is still settling');
  assert.match(module, /if \(event\.deltaMode !== 0 \|\| Math\.abs\(px\) >= 50\) return step\(Math\.sign\(px\)\);/, 'a mouse wheel notch moves one slot');
  assert.match(module, /current\.position = limit\(current\.position \+ px \/ current\.geo\.pitch\);[\s\S]{0,260}setTimeout\([\s\S]{0,160}settle\(nearest\(\)\);[\s\S]{0,40}WHEEL_IDLE\)/, 'a trackpad follows the fingers and snaps once it stops');
  assert.match(module, /stopDraw\(current\);\s*clearTimeout\(current\.wheelIdle\);/, 'closing drops queued frames and timers');
});

test('opening: the panel starts building at the bottom of the dip instead of after the whole bounce', () => {
  const module = readFileSync(new URL('../features/quick-wheel/qianmu-quick-dial.js', import.meta.url), 'utf8');
  assert.match(module, /const PRESS_MS = 100;/);
  assert.match(module, /chip\.animate\([\s\S]{0,200}\{ duration: 240, easing: 'ease-out' \}\);\s*setTimeout\(finish, PRESS_MS\);/);
  assert.doesNotMatch(module, /motion\.onfinish = motion\.oncancel = finish;/);
  assert.match(module, /settle\(target, \(\) => \{ if \(opens\) activate\(target\); \}, reduced\(\) \? 0 : opens \? SNAP_MS : 170\);/, 'snapping before an open is quicker');
});

test('docking limit: counts only entries present now and says how full the dial is', () => {
  const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  assert.match(source, /const used = quickWheelPrimaryItems\(\)\.length \+ quickDockRuntime\.size;/, 'records of plugins that are gone take no room');
  assert.match(source, /toast\(`快捷盘收纳已达上限，目前 \$\{used\}\/\$\{QUICK_HIVE_SAFETY_LIMIT\}，请先解除一项收纳`, 'warning'\)/);
  assert.doesNotMatch(source, /安全容量保护|quickDockReservedCount/);
});
