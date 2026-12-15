// The canvas treemap: what it paints (as zrender's display list), clicks,
// hover, the tooltip, the update morph (timing, easing, what moves and what
// goes) and clean-up. Pixel equality with 0.2.5 is checked in a browser
// against echarts itself (see the report); these pin the rules.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { doc, win, setReducedMotion, flushFrames, pendingFrames } from './helpers/dom-env.mjs';

const { TreemapChart, buildScene, truncate, fitLines, quinticInOut, lift } = await import('../src/treemap-chart.js');
const { foundOption, mapOption, driveOption } = await import('../src/charts.js');

const t = { surface: '#ffffff', text: '#222222', muted: '#5c5c5c', line: '#e0e0e0' };
const MB = 1024 ** 2;
const groups = [
  { key: 'cache', title: 'Caches', color: '#0e7a5f', items: [{ name: 'Spotify', size: 300 * MB, path: '/c/s' }, { name: 'Chrome', size: 200 * MB, path: '/c/c' }] },
  { key: 'vm', title: 'VMs', color: '#be185d', items: [{ name: 'claudevm', size: 900 * MB, path: '/v/c' }] },
];
const mono = text => (text === '国' ? 12 : text.length * 7); // a fixed-width font for the text tests

test('truncate cuts the way zrender did: "..." and at least two characters, nothing when there is no room', () => {
  assert.equal(truncate('short', 100, 'f', 2, mono), 'short');
  const cut = truncate('library.photoslibrary', 80, 'f', 2, mono);
  assert.ok(cut.endsWith('...') && mono(cut) <= 80, cut);
  assert.equal(truncate('anything', 1, 'f', 2, mono), '');
  assert.equal(truncate('abcdef', 20, 'f', 2, mono), 'ab', 'too narrow for "...": the characters alone');
});

test('fitLines drops the lines past the height first, then cuts each to the width', () => {
  assert.deepEqual(fitLines('name\n3.00 GB', 200, 30, 'f', mono), ['name', '3.00 GB']);
  assert.deepEqual(fitLines('name\n3.00 GB', 200, 20, 'f', mono), ['name']);
  assert.deepEqual(fitLines('name', 200, 5, 'f', mono), []);
  assert.deepEqual(fitLines('name\n3.00 GB', 0, 30, 'f', mono), ['', ''], 'no width: empty lines, as zrender keeps them');
});

test('quinticInOut is zrender\'s, multiplication for multiplication', () => {
  const zr = k => { if ((k *= 2) < 1) return 0.5 * k * k * k * k * k; return 0.5 * ((k -= 2) * k * k * k * k + 2); };
  for (const k of [0, 16 / 900, 0.25, 0.5, 0.75, 899 / 900, 1]) assert.equal(quinticInOut(k), zr(k));
});

test('lift: each channel x1.1, floored, as zrender\'s hover colour', () => {
  assert.equal(lift('#0077c0'), 'rgba(0,130,211,1)');
  assert.equal(lift('#10202b'), 'rgba(17,35,47,1)');
  assert.equal(lift('#ffffff'), 'rgba(255,255,255,1)');
});

test('buildScene resolves the look as echarts did: item, then level, then series', () => {
  const s = buildScene(foundOption(groups, new Set(['/c/s']), t), 600, 260);
  assert.equal(s.rootColor, '#ffffff');
  const tiles = Object.fromEntries(s.tiles.map(x => [x.node.name, x]));
  assert.equal(tiles.Caches.isParent, true);
  assert.equal(tiles.Spotify.color, '#0e7a5f', 'picked: full colour');
  assert.notEqual(tiles.Chrome.color, '#0e7a5f', 'not picked: faded toward the card');
  assert.equal(tiles.Caches.fill, '#ffffff', 'gaps between items show the category background, in the card colour');
  assert.equal(tiles.claudevm.label.font, 'normal normal 12px sans-serif');
  const m = buildScene(mapOption([{ id: 'n0', name: 'Dev', value: 10, itemStyle: { color: '#0077c0', borderColor: '#0077c0' }, label: { color: '#fff' }, upperLabel: { color: '#fff' }, children: [{ id: 'n1', name: 'x', value: 10, itemStyle: { color: '#5a6a81' }, label: { color: '#fff' } }] }], t), 600, 300);
  const dev = m.tiles.find(x => x.node.name === 'Dev');
  assert.equal(dev.upper, 22, 'folders get a 22 px header');
  assert.equal(dev.upperLabel.text, 'Dev  ·  10 B');
  assert.equal(dev.upperLabel.font, 'normal 600 12px sans-serif');
  assert.deepEqual(dev.upperLabel.rect, { x: 2, y: 0, width: dev.width - 4, height: 22 }, 'header label inside the 2 px border');
});

/** A pointer event as a browser makes it: offsetX/offsetY, the canvas-relative point zrender reads, which happy-dom leaves at 0. */
function pointer(type, x, y, client = { clientX: Math.trunc(x), clientY: Math.trunc(y) }) {
  const e = new win.MouseEvent(type, client);
  Object.defineProperty(e, 'offsetX', { value: x });
  Object.defineProperty(e, 'offsetY', { value: y });
  return e;
}

function chartIn(w = 600, h = 300) {
  const host = doc.body.appendChild(doc.createElement('div'));
  Object.defineProperty(host, 'clientWidth', { value: w, configurable: true });
  Object.defineProperty(host, 'clientHeight', { value: h, configurable: true });
  return { host, chart: new TreemapChart(host) };
}

test('paints echarts\' display list: backgrounds, fills, then labels, sorted by depth', () => {
  const { chart } = chartIn();
  chart.setOption(foundOption(groups, new Set(), t));
  const list = chart.displayList();
  assert.deepEqual(list[0], { t: 'rect', z2: 20, tr: [0, 0], fill: '#ffffff', op: 1, shape: [0, 0, 600, 300], text: null, font: null, align: null, x: null, y: null }, 'the root background first');
  const z2s = list.map(i => i.z2);
  assert.deepEqual(z2s, [...z2s].sort((a, b) => a - b), 'sorted by z2');
  assert.ok(list.filter(i => i.z2 === 220).every(i => i.t === 'rect'), 'item backgrounds at depth 2: 2*100 + 20');
  assert.ok(list.filter(i => i.z2 === 230).every(i => i.t === 'rect'), 'item fills at 2*100 + 30');
  const labels = list.filter(i => i.t === 'tspan');
  assert.ok(labels.length && labels.every(i => i.z2 === 232), 'labels at the running maximum (230) + 2');
  const name = labels.find(i => i.text === 'claudevm');
  assert.equal(name.font, 'normal normal 12px sans-serif');
  assert.equal(name.align, 'center');
  assert.ok(name.y < 0, 'first of two lines sits above the middle');
});

test('a group closer than 5e-5 px to its parent takes the parent\'s transform, as zrender does', () => {
  const { chart } = chartIn();
  // Two equal items in a 600 x 300 box: the first sits at x 0, y 0 inside the root.
  chart.setOption(mapOption([{ id: 'a', name: 'a', value: 1, itemStyle: { color: '#0077c0' } }, { id: 'b', name: 'b', value: 1, itemStyle: { color: '#0077c0' } }], t));
  const first = chart.displayList().find(i => i.z2 === 120);
  assert.deepEqual(first.tr, [0, 0]);
});

test('clicks report the tile\'s data; off() stops them', () => {
  const { host, chart } = chartIn();
  chart.setOption(foundOption(groups, new Set(), t));
  let got = null;
  chart.on('click', p => { got = p; });
  const canvas = host.querySelector('canvas');
  const scene = chart.scene.tiles.find(x => x.node.name === 'Chrome');
  // Inside Chrome's tile: its parent (Caches) offset plus its own.
  const parent = chart.scene.tiles.find(x => x.key === scene.parentKey);
  const x = parent.rx + scene.rx + 5, y = parent.ry + scene.ry + 5;
  canvas.dispatchEvent(pointer('click', x, y));
  assert.equal(got.data.path, '/c/c');
  assert.equal(got.value, 200 * MB);
  chart.off('click');
  got = null;
  canvas.dispatchEvent(pointer('click', x, y));
  assert.equal(got, null);
});

test('the pointer is where offsetX/offsetY say, as zrender reads it, not clientX (whole pixels in Chrome) minus the box', () => {
  const { host, chart } = chartIn();
  chart.setOption(foundOption(groups, new Set(), t));
  let got = null;
  chart.on('click', p => { got = p; });
  const tile = chart.scene.tiles.find(x => x.node.name === 'Chrome');
  const parent = chart.scene.tiles.find(x => x.key === tile.parentKey);
  // clientX/clientY point at the chart's corner; offsetX/offsetY at Chrome's tile.
  host.querySelector('canvas').dispatchEvent(pointer('click', parent.rx + tile.rx + 5, parent.ry + tile.ry + 5, { clientX: 0, clientY: 0 }));
  assert.equal(got && got.data.path, '/c/c');
});

// zrender's colour track: each channel (to - from) * w + from, then floored into rgba().
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const mix = (from, to, w) => `rgba(${from.map((f, i) => Math.floor((to[i] - f) * w + f) || 0).join(',')},1)`;
const cubicOut = k => --k * k * k + 1;
const hoverOver = (host, chart, name) => {
  const tile = chart.scene.tiles.find(x => x.node.name === name);
  const parent = chart.scene.tiles.find(x => x.key === tile.parentKey);
  host.querySelector('canvas').dispatchEvent(pointer('mousemove', parent.rx + tile.rx + 10, parent.ry + tile.ry + 10));
};

test('hover raises the tile (z2 + 10, its label too) on the next frame and shows the tooltip at once, built from lines; leaving undoes both', () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 500_000 });
  try {
    const { host, chart } = chartIn();
    chart.setOption(foundOption(groups, new Set(), t));
    hoverOver(host, chart, 'claudevm');
    assert.equal(chart.displayList().filter(i => i.z2 === 240).length, 0, 'echarts only flags it at the event');
    flushFrames(0);
    const lit = chart.displayList().filter(i => i.z2 === 240);
    assert.equal(lit.length, 1, 'raised on the next frame');
    assert.ok(chart.displayList().some(i => i.t === 'tspan' && i.z2 === 242 && i.text === 'claudevm'), 'its label rises with it');
    const tip = host.querySelector('.purge-tip');
    assert.ok(tip && !tip.classList.contains('is-hidden'));
    assert.equal(tip.querySelector('b').textContent, 'claudevm');
    assert.match(tip.textContent, /VMs.*claudevm.*900 MB/);
    host.querySelector('canvas').dispatchEvent(new win.MouseEvent('mouseleave'));
    flushFrames(0);
    assert.equal(chart.displayList().filter(i => i.z2 >= 240).length, 0);
    mock.timers.tick(100);
    assert.ok(tip.classList.contains('is-hidden'), 'hidden 100 ms after the pointer leaves');
    chart.dispose();
  } finally { mock.timers.reset(); }
});

test('after the pointer leaves the chart, coming back onto the same tile does not light it until the pointer reaches another (zrender keeps its last hovered element)', () => {
  const { host, chart } = chartIn();
  chart.setOption(foundOption(groups, new Set(), t));
  const raised = () => chart.displayList().filter(i => i.t === 'rect' && i.z2 >= 240).length;
  hoverOver(host, chart, 'claudevm');
  flushFrames(0);
  assert.ok(raised() > 0);
  host.querySelector('canvas').dispatchEvent(new win.MouseEvent('mouseleave'));
  flushFrames(0);
  assert.equal(raised(), 0, 'left');
  hoverOver(host, chart, 'claudevm');
  flushFrames(0);
  assert.equal(raised(), 0, 'back on the same tile: no mouseover, so no light');
  hoverOver(host, chart, 'Chrome');
  flushFrames(0);
  hoverOver(host, chart, 'claudevm');
  flushFrames(0);
  assert.ok(raised() > 0, 'lit again after another tile');
  chart.dispose();
});

test('a new tooltip is placed before its transitions can run, so it fades in where it belongs instead of sliding from the corner', () => {
  const { host, chart } = chartIn();
  chart.setOption(foundOption(groups, new Set(), t));
  // Every style read of the tooltip, with what it would transition from then.
  const reads = [];
  const proto = Object.getPrototypeOf(doc.createElement('div'));
  const own = Object.getOwnPropertyDescriptor(win.HTMLElement.prototype, 'offsetWidth') || Object.getOwnPropertyDescriptor(proto, 'offsetWidth');
  Object.defineProperty(win.HTMLElement.prototype, 'offsetWidth', { configurable: true, get() {
    if (this.classList && this.classList.contains('purge-tip')) reads.push({ placed: this.style.getPropertyValue('--purge-tip-x') !== '', still: this.classList.contains('is-new') });
    return own && own.get ? own.get.call(this) : 0;
  } });
  try {
    hoverOver(host, chart, 'claudevm');
  } finally {
    if (own) Object.defineProperty(win.HTMLElement.prototype, 'offsetWidth', own); else delete win.HTMLElement.prototype.offsetWidth;
  }
  const tip = host.querySelector('.purge-tip');
  assert.ok(reads.length && reads.every(r => r.still), 'every layout read before it shows has its transitions off');
  assert.ok(reads.some(r => r.placed), 'and the last one sees it in place');
  assert.ok(!tip.classList.contains('is-new') && !tip.classList.contains('is-hidden'), 'then it shows, transitions back on');
  chart.dispose();
});

test('the hover colour fades in over 300 ms, cubic out, from the first frame after the pointer moves, and back out the same way (zrender\'s state transition)', () => {
  mock.timers.enable({ apis: ['Date'], now: 600_000 });
  try {
    const { host, chart } = chartIn();
    chart.setOption(foundOption(groups, new Set(), t));
    const from = rgb('#be185d'), to = rgb('#be185d').map(v => Math.min(255, Math.floor(v * 1.1)));
    const fill = () => chart.displayList().find(i => i.t === 'rect' && i.z2 === 240)?.fill;
    hoverOver(host, chart, 'claudevm');
    assert.equal(fill(), undefined, 'nothing moves at the event');
    flushFrames(0);
    assert.equal(fill(), '#be185d', 'next frame: raised, the transition made, its colour not stepped yet');
    mock.timers.tick(16);
    flushFrames(0);
    assert.equal(fill(), mix(from, to, 0), 'the clock starts at the frame after: 0 %');
    mock.timers.tick(150);
    flushFrames(0);
    assert.equal(fill(), mix(from, to, cubicOut(0.5)), 'half the time: cubic out');
    mock.timers.tick(150);
    flushFrames(0);
    assert.equal(fill(), lift('#be185d'), 'lifted at 300 ms');
    assert.equal(pendingFrames(), 0, 'and done');
    host.querySelector('canvas').dispatchEvent(new win.MouseEvent('mouseleave'));
    flushFrames(0);
    const out = () => chart.displayList().find(i => i.t === 'rect' && i.z2 === 230 && i.fill !== '#ffffff' && i.shape[2] > 100)?.fill;
    assert.equal(out(), lift('#be185d'), 'lowered on the next frame, colour still lifted');
    mock.timers.tick(16);
    flushFrames(0);
    mock.timers.tick(300);
    flushFrames(0);
    assert.equal(out(), mix(from, from, 1), 'back to its colour, as zrender writes it');
  } finally { mock.timers.reset(); }
});

test('the hover colour is immediate when the series turns animation off', () => {
  const quiet = o => ({ ...o, series: o.series.map(x => ({ ...x, animation: false })) });
  const d = chartIn();
  d.chart.setOption(quiet(foundOption(groups, new Set(), t)));
  hoverOver(d.host, d.chart, 'claudevm');
  flushFrames(0);
  assert.equal(d.chart.displayList().find(i => i.t === 'rect' && i.z2 === 240).fill, lift('#be185d'), 'series animation: false: lifted at once');
  assert.equal(pendingFrames(), 0);
  d.chart.dispose();
});

test('a redraw while the hover colour fades: lifted from the new colour at once, and the fade heads there (zrender\'s changeFinalValue)', () => {
  mock.timers.enable({ apis: ['Date'], now: 700_000 });
  try {
    const { host, chart } = chartIn();
    chart.setOption(foundOption(groups, new Set(), t));
    hoverOver(host, chart, 'claudevm');
    flushFrames(0);
    mock.timers.tick(16);
    flushFrames(0);
    mock.timers.tick(100);
    flushFrames(0);
    chart.setOption(foundOption(groups, new Set(['/v/c']), t));
    const now = chart.scene.tiles.find(x => x.node.name === 'claudevm').color;
    const fill = () => chart.displayList().find(i => i.t === 'rect' && i.z2 === 240).fill;
    assert.equal(fill(), mix(rgb('#be185d'), rgb(now).map(v => Math.min(255, Math.floor(v * 1.1))), cubicOut(100 / 300)), 'the same fade, now toward the new lifted colour, stepped at the update');
    mock.timers.tick(200);
    flushFrames(0);
    assert.equal(fill(), lift(now));
    chart.dispose();
  } finally { mock.timers.reset(); }
});

test('animation: none on the first draw or a resize; an update morphs from where tiles were, over 900 ms, quintic in-out', () => {
  mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  try {
    const { chart } = chartIn();
    const opt = n => mapOption([{ id: 'n0', name: 'A', value: n, itemStyle: { color: '#0077c0' } }, { id: 'n1', name: 'B', value: 10, itemStyle: { color: '#be185d' } }], t);
    chart.setOption(opt(30));
    assert.equal(pendingFrames(), 0, 'first draw: no animation');
    const before = chart.displayList().find(i => i.z2 === 120).shape[2];
    chart.resize();
    assert.equal(pendingFrames(), 0, 'resize: no animation');
    chart.setOption(opt(5));
    assert.equal(chart.displayList().find(i => i.z2 === 120).shape[2], before, 'at the update itself: where it was');
    const end = buildScene(opt(5), 600, 300).tiles.find(x => x.node.name === 'A').width;
    mock.timers.tick(450);
    flushFrames(0);
    const mid = chart.displayList().find(i => i.z2 === 120).shape[2];
    assert.equal(mid, (end - before) * quinticInOut(0.5) + before, 'half way at 450 ms, zrender\'s interpolation');
    mock.timers.tick(450);
    flushFrames(0);
    assert.equal(pendingFrames(), 0, 'done at 900 ms');
  } finally { mock.timers.reset(); }
});

test('animation: a new update stops the running morph where it stands', () => {
  mock.timers.enable({ apis: ['Date'], now: 2_000_000 });
  try {
    const { chart } = chartIn();
    const opt = n => mapOption([{ id: 'n0', name: 'A', value: n, itemStyle: { color: '#0077c0' } }, { id: 'n1', name: 'B', value: 10, itemStyle: { color: '#be185d' } }], t);
    chart.setOption(opt(30));
    chart.setOption(opt(5));
    mock.timers.tick(300);
    flushFrames(0);
    const at = chart.displayList().find(i => i.z2 === 120).shape[2];
    chart.setOption(opt(50));
    assert.equal(chart.displayList().find(i => i.z2 === 120).shape[2], at, 'the next morph starts from there');
    chart.dispose();
    assert.equal(pendingFrames(), 0, 'dispose cancels the frame it was waiting for');
  } finally { mock.timers.reset(); }
});

test('animation: the series decides, on unless it says otherwise, as echarts\' treemap did: a top-level animation: false changes nothing', () => {
  const colors = { safe: '#0e7a5f', review: '#0077c0', staying: '#c9d3df', unscanned: '#b3bfcd' };
  const map = n => ({ total: 100, blocks: [{ kind: 'unscanned', name: 'Not scanned', size: n }, { kind: 'free', name: 'Free', size: 100 - n }] });
  const d = chartIn().chart;
  d.setOption(driveOption(map(30), t, { colors }));
  d.setOption({ ...driveOption(map(60), t, { colors }), animation: false });
  assert.ok(pendingFrames() > 0, 'the drive map morphs, as it did in 0.2.5');
  d.dispose();
  const s = chartIn().chart;
  const quiet = o => ({ ...o, series: o.series.map(x => ({ ...x, animation: false })) });
  s.setOption(quiet(driveOption(map(30), t, { colors })));
  s.setOption(quiet(driveOption(map(60), t, { colors })));
  assert.equal(pendingFrames(), 0, 'series animation: false: straight to the end');
  s.dispose();
});

test('under reduced motion the found, disk and drive maps morph and fade on hover frame for frame as with normal motion, as 0.2.5 did (echarts never read it)', () => {
  const colors = { safe: '#0e7a5f', review: '#0077c0', staying: '#c9d3df', unscanned: '#b3bfcd' };
  const drive = n => ({ total: 100, blocks: [{ kind: 'unscanned', name: 'Not scanned', size: n }, { kind: 'free', name: 'Free', size: 100 - n }] });
  const disk = n => mapOption([{ id: 'n0', name: 'A', value: n, itemStyle: { color: '#0077c0' } }, { id: 'n1', name: 'B', value: 10, itemStyle: { color: '#be185d' } }], t);
  const maps = {
    found: [foundOption(groups, new Set(), t), foundOption([{ ...groups[0], items: [groups[0].items[0]] }, groups[1]], new Set(), t)],
    disk: [disk(30), disk(5)],
    drive: [driveOption(drive(30), t, { colors }), driveOption(drive(60), t, { colors })],
  };
  const film = (rm, [first, next]) => {
    setReducedMotion(rm);
    mock.timers.enable({ apis: ['Date'], now: 800_000 });
    try {
      const { host, chart } = chartIn();
      chart.setOption(first);
      chart.setOption(next);
      const frames = [JSON.stringify(chart.displayList())];
      const tick = () => { mock.timers.tick(16); flushFrames(0); frames.push(JSON.stringify(chart.displayList())); };
      for (let i = 0; i < 20; i++) tick();
      const tile = chart.scene.tiles.filter(x => !x.isParent).sort((a, b) => b.width * b.height - a.width * a.height)[0];
      const parent = chart.scene.tiles.find(x => x.key === tile.parentKey);
      host.querySelector('canvas').dispatchEvent(pointer('mousemove', (parent ? parent.rx : 0) + tile.rx + 5, (parent ? parent.ry : 0) + tile.ry + 5));
      for (let i = 0; i < 80; i++) tick();
      chart.dispose();
      return frames;
    } finally { mock.timers.reset(); setReducedMotion(false); }
  };
  for (const [name, options] of Object.entries(maps)) {
    const still = film(false, options), reduced = film(true, options);
    assert.ok(new Set(still.slice(0, 21)).size > 2, `${name}: the update morphs over frames`);
    assert.ok(new Set(still.slice(21, 30)).size > 2, `${name}: the hover colour fades over frames`);
    assert.deepEqual(reduced, still, `${name}: reduced motion moves the same, frame for frame`);
  }
});

test('tiles that go stay painted while they shrink and fade, then are gone', () => {
  mock.timers.enable({ apis: ['Date'], now: 3_000_000 });
  try {
    const { chart } = chartIn();
    const opt = names => mapOption(names.map((n, i) => ({ id: n, name: n, value: 10 + i, itemStyle: { color: '#0077c0' } })), t);
    chart.setOption(opt(['a', 'b']));
    const count = chart.displayList().length;
    chart.setOption(opt(['b']));
    assert.ok(chart.displayList().length >= count, 'the old tile is still there at the start');
    mock.timers.tick(900);
    flushFrames(0);
    assert.ok(chart.displayList().length < count, 'removed when the morph ends');
  } finally { mock.timers.reset(); }
});

test('the tile under the pointer stays lit through a redraw', () => {
  const { host, chart } = chartIn();
  chart.setOption(foundOption(groups, new Set(), t));
  hoverOver(host, chart, 'claudevm');
  flushFrames(0);
  chart.resize();
  assert.equal(chart.displayList().filter(i => i.z2 === 240).length, 1);
  chart.dispose();
});

test('dispose removes the canvas, the tooltip and the listeners', () => {
  const { host, chart } = chartIn();
  chart.setOption(foundOption(groups, new Set(), t));
  const canvas = host.querySelector('canvas');
  let clicks = 0;
  chart.on('click', () => clicks++);
  chart.dispose();
  assert.equal(chart.isDisposed(), true);
  assert.equal(host.querySelector('canvas'), null);
  canvas.dispatchEvent(pointer('click', 10, 10));
  assert.equal(clicks, 0);
  chart.setOption(foundOption(groups, new Set(), t));
  assert.equal(host.querySelector('canvas'), null, 'a disposed chart draws nothing');
});
