// The SVG treemap: what it draws from an option, clicks, the tooltip, the
// update animation (when it runs, how long, which easing) and clean-up.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { doc, win, setReducedMotion } from './helpers/dom-env.mjs';

const { TreemapChart, buildScene, truncate, fitLines, quinticInOut, QUINTIC, lift } = await import('../src/treemap-chart.js');
const { foundOption, mapOption, driveOption } = await import('../src/charts.js');

const t = { surface: '#ffffff', text: '#222222', muted: '#5c5c5c', line: '#e0e0e0' };
const MB = 1024 ** 2;
const groups = [
  { key: 'cache', title: 'Caches', color: '#0e7a5f', items: [{ name: 'Spotify', size: 300 * MB, path: '/c/s' }, { name: 'Chrome', size: 200 * MB, path: '/c/c' }] },
  { key: 'vm', title: 'VMs', color: '#be185d', items: [{ name: 'claudevm', size: 900 * MB, path: '/v/c' }] },
];
const mono = text => text.length * 7; // a fixed-width font for the text tests

test('truncate cuts the way zrender did: "..." and at least two characters, nothing when there is no room', () => {
  assert.equal(truncate('short', 100, 'f', 2, mono), 'short');
  const cut = truncate('library.photoslibrary', 80, 'f', 2, mono);
  assert.ok(cut.endsWith('...') && mono(cut) <= 80, cut);
  assert.equal(truncate('anything', 1, 'f', 2, mono), '');
  assert.equal(truncate('abcdef', 20, 'f', 2, mono), 'ab', 'too narrow for "...": the characters alone');
});

test('fitLines drops the lines past the height and keeps both when they fit', () => {
  assert.deepEqual(fitLines('name\n3.00 GB', 200, 30, '12px sans-serif', s => (s === '国' ? 12 : mono(s))), ['name', '3.00 GB']);
  assert.deepEqual(fitLines('name\n3.00 GB', 200, 20, '12px sans-serif', s => (s === '国' ? 12 : mono(s))), ['name']);
  assert.deepEqual(fitLines('name', 200, 5, '12px sans-serif', s => (s === '国' ? 12 : mono(s))), []);
});

test('buildScene resolves the look as echarts did: item, then level, then series', () => {
  const s = buildScene(foundOption(groups, new Set(['/c/s']), t), 600, 260);
  assert.equal(s.rootColor, '#ffffff');
  const tiles = Object.fromEntries(s.tiles.map(x => [x.node.name, x]));
  assert.equal(tiles.Caches.isParent, true);
  assert.equal(tiles.Spotify.color, '#0e7a5f', 'picked: full colour');
  assert.notEqual(tiles.Chrome.color, '#0e7a5f', 'not picked: faded toward the card');
  assert.equal(tiles.Caches.fill, '#ffffff', 'gaps between items show the category background, in the card colour');
  assert.deepEqual(tiles.claudevm.label.lines.length, 2);
  const m = buildScene(mapOption([{ id: 'n0', name: 'Dev', value: 10, itemStyle: { color: '#0077c0', borderColor: '#0077c0' }, label: { color: '#fff' }, upperLabel: { color: '#fff' }, children: [{ id: 'n1', name: 'x', value: 10, itemStyle: { color: '#5a6a81' }, label: { color: '#fff' } }] }], t), 600, 300);
  const dev = m.tiles.find(x => x.node.name === 'Dev');
  assert.equal(dev.upper, 22, 'folders get a 22 px header');
  assert.match(dev.upperLabel.text, /^Dev {2}· {2}10 B$/);
  assert.equal(dev.upperLabel.x, 2, 'header label inside the 2 px border');
});

function chartIn(w = 600, h = 300) {
  const host = doc.body.appendChild(doc.createElement('div'));
  Object.defineProperty(host, 'clientWidth', { value: w, configurable: true });
  Object.defineProperty(host, 'clientHeight', { value: h, configurable: true });
  return { host, chart: new TreemapChart(host) };
}

function recordAnimations() {
  const calls = [];
  const was = win.Element.prototype.animate;
  win.Element.prototype.animate = function (frames, opts) {
    const a = { el: this, frames, opts, cancelled: false, cancel() { a.cancelled = true; }, onfinish: null };
    calls.push(a);
    return a;
  };
  return { calls, restore() { win.Element.prototype.animate = was; } };
}

test('draws one group per tile with its rects and labels, and clicks report the tile\'s data', () => {
  const { host, chart } = chartIn();
  chart.setOption(foundOption(groups, new Set(), t));
  const svg = host.querySelector('svg.purge-tm');
  assert.ok(svg);
  assert.equal(svg.querySelectorAll('g.purge-tm-node').length, 5, '2 categories + 3 items');
  assert.ok([...svg.querySelectorAll('text')].some(x => x.textContent === 'claudevm'));
  let got = null;
  chart.on('click', p => { got = p; });
  const tile = [...svg.querySelectorAll('g.purge-tm-node')].find(g => g.__tile.node.name === 'Chrome');
  tile.querySelector('rect').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  assert.equal(got.data.path, '/c/c');
  assert.equal(got.value, 200 * MB);
  chart.off('click');
  got = null;
  tile.querySelector('rect').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  assert.equal(got, null);
});

test('hover lifts the tile\'s colour and shows the tooltip built from lines, never HTML; leaving hides it', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { host, chart } = chartIn();
    chart.setOption(foundOption(groups, new Set(), t));
    const tile = [...host.querySelectorAll('g.purge-tm-node')].find(g => g.__tile.node.name === 'Spotify');
    const fill = tile.querySelector('.purge-tm-fill');
    const before = fill.getAttribute('fill');
    fill.dispatchEvent(new win.PointerEvent('pointermove', { bubbles: true, clientX: 30, clientY: 30 }));
    assert.equal(fill.getAttribute('fill'), lift(before));
    const tip = host.querySelector('.purge-tip');
    assert.ok(tip && !tip.classList.contains('is-hidden'));
    assert.equal(tip.querySelector('b').textContent, 'Spotify');
    assert.match(tip.textContent, /Caches.*Spotify.*300 MB/);
    assert.match(tip.style.getPropertyValue('--purge-tip-x'), /^\d+px$/);
    host.querySelector('svg').dispatchEvent(new win.PointerEvent('pointerleave'));
    assert.equal(fill.getAttribute('fill'), before);
    mock.timers.tick(100);
    assert.ok(tip.classList.contains('is-hidden'), 'hidden 100 ms after the pointer leaves');
  } finally { mock.timers.reset(); }
});

test('animation: none on the first draw or a resize; updates morph over 900 ms with quintic in-out, as 0.2.5 really did', () => {
  const rec = recordAnimations();
  try {
    const { chart } = chartIn();
    const opt = n => ({ ...mapOption([{ id: 'n0', name: 'A', value: n, itemStyle: { color: '#0077c0' } }, { id: 'n1', name: 'B', value: 10, itemStyle: { color: '#be185d' } }], t) });
    chart.setOption(opt(30));
    assert.equal(rec.calls.length, 0, 'first draw: no animation');
    chart.resize();
    assert.equal(rec.calls.length, 0, 'resize: no animation');
    chart.setOption(opt(5));
    assert.ok(rec.calls.length > 0, 'an update morphs');
    for (const a of rec.calls) { assert.equal(a.opts.duration, 900); assert.equal(a.opts.easing, QUINTIC); }
    const first = rec.calls.slice();
    chart.setOption(opt(50));
    assert.ok(first.every(a => a.cancelled), 'a new update cancels the running one');
  } finally { rec.restore(); }
});

test('animation: none for the drive map (animation: false) or under reduced motion; the found map morphs too', () => {
  const rec = recordAnimations();
  try {
    const colors = { safe: '#0e7a5f', review: '#0077c0', staying: '#c9d3df', unscanned: '#b3bfcd' };
    const map = n => ({ total: 100, blocks: [{ kind: 'unscanned', name: 'Not scanned', size: n }, { kind: 'free', name: 'Free', size: 100 - n }] });
    const d = chartIn().chart;
    d.setOption(driveOption(map(30), t, { colors }));
    d.setOption(driveOption(map(60), t, { colors }));
    assert.equal(rec.calls.length, 0);
    const f = chartIn().chart;
    f.setOption(foundOption(groups, new Set(), t));
    f.setOption(foundOption([groups[0]], new Set(), t));
    assert.ok(rec.calls.length > 0);
    assert.ok(rec.calls.every(a => a.opts.duration === 900));
    rec.calls.length = 0;
    setReducedMotion(true);
    f.setOption(foundOption(groups, new Set(), t));
    assert.equal(rec.calls.length, 0, 'reduced motion: straight to the end');
  } finally { rec.restore(); setReducedMotion(false); }
});

test('tiles that go shrink and fade, then leave the DOM; new ones fade in', () => {
  const rec = recordAnimations();
  try {
    const { host, chart } = chartIn();
    const opt = names => mapOption(names.map((n, i) => ({ id: n, name: n, value: 10 + i, itemStyle: { color: '#0077c0' } })), t);
    chart.setOption(opt(['a', 'b']));
    chart.setOption(opt(['b', 'c']));
    const ghost = [...host.querySelectorAll('g.purge-tm-node')].find(g => g.__tile.node.name === 'a');
    assert.ok(ghost, 'the old tile stays while it animates out');
    assert.ok(rec.calls.some(a => a.el.parentNode === ghost && a.frames[1].opacity === 0), 'its rect fades to 0');
    const fresh = [...host.querySelectorAll('g.purge-tm-node')].find(g => g.__tile.node.name === 'c');
    assert.ok(rec.calls.some(a => a.el.parentNode === fresh && a.frames[0].opacity === 0 && a.frames[1].opacity === 1), 'the new tile fades in');
    rec.calls[rec.calls.length - 1].onfinish();
    assert.equal([...host.querySelectorAll('g.purge-tm-node')].some(g => g.__tile.node.name === 'a'), false, 'gone after the animation');
  } finally { rec.restore(); }
});

test('dispose removes the SVG, the tooltip and the listeners', () => {
  const { host, chart } = chartIn();
  chart.setOption(foundOption(groups, new Set(), t));
  const svg = host.querySelector('svg');
  let clicks = 0;
  chart.on('click', () => clicks++);
  chart.dispose();
  assert.equal(chart.isDisposed(), true);
  assert.equal(host.querySelector('svg'), null);
  svg.querySelector('rect').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  assert.equal(clicks, 0);
  chart.setOption(foundOption(groups, new Set(), t));
  assert.equal(host.querySelector('svg'), null, 'a disposed chart draws nothing');
});

test('quinticInOut and its CSS linear() trace', () => {
  assert.equal(quinticInOut(0), 0);
  assert.equal(quinticInOut(1), 1);
  assert.equal(quinticInOut(0.5), 0.5);
  assert.ok(quinticInOut(0.1) < 0.001);
  assert.match(QUINTIC, /^linear\(0 0%, .* 1 100%\)$/);
});

test('the tile under the pointer stays lit through a redraw', () => {
  const { host, chart } = chartIn();
  chart.setOption(foundOption(groups, new Set(), t));
  const fillOf = () => [...host.querySelectorAll('g.purge-tm-node')].find(g => g.__tile.node.name === 'claudevm').querySelector('.purge-tm-fill');
  const rest = fillOf().getAttribute('fill');
  fillOf().dispatchEvent(new win.PointerEvent('pointermove', { bubbles: true, clientX: 10, clientY: 10 }));
  chart.resize();
  assert.equal(fillOf().getAttribute('fill'), lift(rest));
});

test('animation: none past 2000 tiles (echarts\' animationThreshold)', () => {
  const rec = recordAnimations();
  try {
    const { chart } = chartIn(1000, 1000);
    const many = k => mapOption(Array.from({ length: 2100 }, (_, i) => ({ id: `n${i}`, name: `n${i}`, value: 100 + ((i * k) % 7), itemStyle: { color: '#0077c0' } })), t);
    chart.setOption(many(1));
    chart.setOption(many(3));
    assert.equal(rec.calls.length, 0);
  } finally { rec.restore(); }
});
