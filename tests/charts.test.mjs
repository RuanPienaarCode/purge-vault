import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foundOption, mapData, mapOption, toHex, LABEL_MIN_SHARE } from '../src/charts.js';
import { linkParents } from '../src/core.js';

const t = { surface: '#fff', text: '#111', muted: '#666', line: '#ddd' };
const MB = 1024 ** 2;

test('foundOption dims everything not selected once something is', () => {
  const groups = [{ key: 'cache', title: 'Caches', color: '#4CAF50', items: [{ name: 'a', size: 5, path: '/a' }, { name: 'b', size: 3, path: '/b' }] }];
  const none = foundOption(groups, new Set(), t).series[0].data[0].children;
  assert.deepEqual(none.map(c => c.itemStyle.opacity), [1, 1]);
  const one = foundOption(groups, new Set(['/b']), t).series[0].data[0].children;
  assert.notEqual(one[0].itemStyle.color, '#4caf50', 'unselected tile fades toward the surface');
  assert.equal(one[1].itemStyle.color, '#4caf50');
  assert.deepEqual(one.map(c => c.itemStyle.opacity), [1, 1], 'a faded fill, not a see-through tile');
  assert.equal(one[0].category, 'Caches');
});

test('foundOption fades the same whether a theme gives hex or rgb(), and falls back to opacity when it cannot tell', () => {
  const groups = [{ key: 'cache', title: 'Caches', color: '#4CAF50', items: [{ name: 'a', size: 5, path: '/a' }, { name: 'b', size: 5, path: '/b' }] }];
  const hex = foundOption(groups, new Set(['/b']), { ...t, surface: '#181825' }).series[0].data[0].children[0];
  const rgb = foundOption(groups, new Set(['/b']), { ...t, surface: 'rgb(24, 24, 37)' }).series[0].data[0].children[0];
  assert.equal(rgb.itemStyle.color, hex.itemStyle.color);
  assert.equal(rgb.label.color, hex.label.color, 'label ink picked against the faded fill');
  const odd = foundOption(groups, new Set(['/b']), { ...t, surface: 'oklch(0.2 0 0)' }).series[0].data[0].children[0];
  assert.equal(odd.itemStyle.opacity, 0.3);
});

test('toHex reads the colour forms themes use', () => {
  assert.equal(toHex('#ABCDEF'), '#abcdef');
  assert.equal(toHex('#fff'), '#ffffff');
  assert.equal(toHex('rgb(24, 24, 37)'), '#181825');
  assert.equal(toHex('rgba(255 0 10 / 50%)'), '#ff000a');
  assert.equal(toHex('var(--x)'), null);
  assert.equal(toHex(''), null);
});

test('tiles too small for a readable label get none', () => {
  const big = 1000, tiny = Math.floor(big * LABEL_MIN_SHARE / 2);
  const groups = [{ key: 'cache', title: 'Caches', color: '#4CAF50', items: [{ name: 'big', size: big, path: '/big' }, { name: 'tiny', size: tiny, path: '/tiny' }] }];
  const kids = foundOption(groups, new Set(), t).series[0].data[0].children;
  assert.notEqual(kids[0].label.show, false);
  assert.equal(kids[1].label.show, false);

  const root = linkParents({ name: 'r', path: '/r', isDir: true, size: big + tiny, kind: 'folder', children: [
    { name: 'Big', path: '/r/Big', isDir: true, size: big, kind: 'folder', children: [
      { name: 'b1', path: '/r/Big/b1', isDir: false, size: big - 2, kind: 'file' },
      { name: 'b2', path: '/r/Big/b2', isDir: false, size: 2, kind: 'file' },
    ] },
    { name: 'Tiny', path: '/r/Tiny', isDir: false, size: tiny, kind: 'file' },
  ] });
  let n = 0;
  const data = mapData(root, { dark: false, selected: new Set(), register: () => `n${n++}` });
  assert.notEqual(data[0].label.show, false);
  assert.equal(data[1].label.show, false);
  assert.equal(data[1].upperLabel.show, false);
  assert.equal(data[0].children[1].label.show, false, 'a sliver inside a folder loses its label too');
});

test('mapData nests one level, adds an honest "Other", marks picks', () => {
  const root = linkParents({ name: 'r', path: '/r', isDir: true, size: 100 * MB, kind: 'folder', children: [
    { name: 'Dev', path: '/r/Dev', isDir: true, size: 80 * MB, kind: 'folder', children: [
      { name: 'big', path: '/r/Dev/big', isDir: false, size: 50 * MB, kind: 'file' },
      { name: 'deep', path: '/r/Dev/deep', isDir: true, size: 10 * MB, kind: 'folder', children: [
        { name: 'x', path: '/r/Dev/deep/x', isDir: false, size: 10 * MB, kind: 'file' },
      ] },
    ] },
    { name: 'f.dmg', path: '/r/f.dmg', isDir: false, size: 20 * MB, kind: 'archive' },
    { name: 'zero', path: '/r/zero', isDir: false, size: 0, kind: 'file' },
  ] });
  const ids = new Map();
  let n = 0;
  const data = mapData(root, { dark: false, selected: new Set(['/r/f.dmg']), register: node => { const id = `n${n++}`; ids.set(id, node); return id; } });
  assert.deepEqual(data.map(d => d.name), ['Dev', 'f.dmg'], 'empty items dropped');
  const dev = data[0];
  assert.deepEqual(dev.children.map(c => c.name), ['big', 'deep', 'Other']);
  assert.equal(dev.children[2].value, 20 * MB, 'Other = folder size minus shown children');
  assert.equal(dev.children[1].children, undefined, 'only one level of nesting');
  assert.equal(data[1].itemStyle.borderWidth, 3, 'picked item outlined');
  assert.equal(ids.get(dev.id).path, '/r/Dev');
  const opt = mapOption(data, t);
  assert.equal(opt.series[0].id, 'map', 'stable id so updates morph instead of redraw');
});

test('driveOption: one tile per drive block, found tiles in the two found colours, nothing guessed inside Not scanned', async () => {
  const { driveOption } = await import('../src/charts.js');
  const GB = 1024 ** 3;
  const map = {
    total: 100 * GB,
    blocks: [
      { kind: 'scanned', name: 'Home folder', size: 50 * GB, children: [
        { kind: 'folder', name: 'Library', size: 30 * GB, found: 5 * GB, children: [
          { kind: 'safe', name: 'Caches', size: 4 * GB, path: '/u/Library/Caches' },
          { kind: 'review', name: 'Docker.raw', size: 1 * GB, path: '/u/Library/Docker.raw' },
          { kind: 'staying', name: 'Staying', size: 25 * GB },
        ] },
        { kind: 'staying', name: 'Pictures', size: 20 * GB },
      ] },
      { kind: 'unscanned', name: 'Not scanned', size: 30 * GB },
      { kind: 'free', name: 'Free', size: 20 * GB },
    ],
  };
  const colors = { safe: '#0e7a5f', review: '#0077c0', staying: '#c9d3df', unscanned: '#b3bfcd' };
  const o = driveOption(map, t, { colors, labels: { unscanned: 'Not scanned · system' } });
  const s = o.series[0];
  assert.equal(s.type, 'treemap');
  assert.equal(s.nodeClick, false, 'display only: clicking never selects or zooms');
  assert.deepEqual(s.data.map(d => d.value), [50 * GB, 30 * GB, 20 * GB]);
  const lib = s.data[0].children[0];
  assert.deepEqual(lib.children.map(c => c.itemStyle.color), ['#0e7a5f', '#0077c0', '#c9d3df']);
  assert.equal(s.data[1].name, 'Not scanned · system');
  assert.equal(s.data[1].children, undefined);
  assert.ok(s.data[1].itemStyle.decal, 'Not scanned is hatched');
  assert.equal(s.data[2].itemStyle.borderType, 'dashed');
  const docker = lib.children[1];
  assert.equal(docker.label.show, false, 'a tile too small to read carries no label');
});
