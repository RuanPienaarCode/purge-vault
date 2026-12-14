import { test } from 'node:test';
import assert from 'node:assert/strict';
import { squarify, layoutTree } from '../src/treemap.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const area = b => b.width * b.height;
const overlap = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
const items = vals => vals.map((value, i) => ({ value, name: `i${i}` }));

test('areas are proportional to sizes', () => {
  const rect = { x: 0, y: 0, width: 600, height: 400 };
  const boxes = squarify(items([50, 25, 15, 7, 3]), rect);
  const total = boxes.reduce((s, b) => s + b.item.value, 0);
  for (const b of boxes) assert.ok(near(area(b), (b.item.value / total) * 600 * 400, 1e-3), `${b.item.name}: ${area(b)}`);
});

test('every rectangle is inside the bounds and none overlap', () => {
  const rect = { x: 10, y: 20, width: 333, height: 217 };
  const vals = [97, 61, 40, 33, 20, 19, 12, 8, 8, 5, 3, 2, 1];
  for (const halfGap of [0, 2.5]) {
    const boxes = squarify(items(vals), rect, { halfGap });
    assert.equal(boxes.length, vals.length);
    for (const b of boxes) {
      assert.ok(b.x >= rect.x - 1e-9 && b.y >= rect.y - 1e-9, 'top-left inside');
      assert.ok(b.x + b.width <= rect.x + rect.width + 1e-6 && b.y + b.height <= rect.y + rect.height + 1e-6, 'bottom-right inside');
    }
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) assert.ok(overlap(boxes[i], boxes[j]) < 1e-6, `${i} and ${j} overlap`);
  }
});

test('order is deterministic: value descending, ties by the later item first', () => {
  const list = [{ value: 5, name: 'a' }, { value: 9, name: 'b' }, { value: 5, name: 'c' }, { value: 1, name: 'd' }];
  const rect = { x: 0, y: 0, width: 200, height: 100 };
  const one = squarify(list, rect);
  assert.deepEqual(one.map(b => b.item.name), ['b', 'c', 'a', 'd']);
  assert.deepEqual(one.map(b => b.index), [1, 2, 0, 3], 'index is the position in the input');
  assert.deepEqual(squarify(list, rect), one, 'same input, same output');
  assert.deepEqual(list.map(i => i.name), ['a', 'b', 'c', 'd'], 'input left in its order');
});

test('zero and tiny sizes: zero dropped, below visibleMin dropped, the rest fill the rect', () => {
  const rect = { x: 0, y: 0, width: 100, height: 100 };
  const boxes = squarify(items([1000, 0, 0.5, 300]), rect, { visibleMin: 10 });
  assert.deepEqual(boxes.map(b => b.item.name), ['i0', 'i3'], 'the 0 and the 0.5 (about 3.8 px²) are gone');
  assert.ok(near(boxes.reduce((s, b) => s + area(b), 0), 100 * 100, 1e-6), 'what is left fills the rect');
  assert.deepEqual(squarify(items([0, 0]), rect), []);
});

test('a single node fills the rect', () => {
  const rect = { x: 4, y: 6, width: 120, height: 80 };
  assert.deepEqual(squarify(items([42]), rect).map(({ x, y, width, height }) => ({ x, y, width, height })), [rect]);
  const [b] = squarify(items([42]), rect, { halfGap: 2 });
  assert.deepEqual({ x: b.x, y: b.y, width: b.width, height: b.height }, { x: 6, y: 8, width: 116, height: 76 });
});

test('deep nesting leaves header space for labels and insets by the border', () => {
  const root = { children: [
    { name: 'A', value: 60, children: [
      { name: 'A1', value: 40, children: [{ name: 'A1x', value: 30 }, { name: 'A1y', value: 10 }] },
      { name: 'A2', value: 20 },
    ] },
    { name: 'B', value: 40 },
  ] };
  const levels = [{ gapWidth: 4 }, { borderWidth: 2, gapWidth: 2, upperHeight: 22 }, { borderWidth: 1, upperHeight: 18 }];
  const tiles = layoutTree(root, { x: 0, y: 0, width: 400, height: 300 }, { levels });
  const by = Object.fromEntries(tiles.map(t => [t.node.name, t]));
  assert.deepEqual(tiles.map(t => t.node.name), ['A', 'A1', 'A1x', 'A1y', 'A2', 'B'], 'parents before their children');
  const A = by.A, A1 = by.A1;
  assert.equal(A.isParent, true); assert.equal(A.upper, 22); assert.equal(by.B.upper, 0);
  for (const kid of [A1, by.A2]) {
    assert.ok(kid.y >= A.y + 22 - 1 - 1e-9, `${kid.node.name} sits below A's header`);
    assert.ok(kid.x >= A.x + 1 - 1e-9 && kid.x + kid.width <= A.x + A.width - 1 + 1e-9, 'inset by border - gap/2');
  }
  for (const kid of [by.A1x, by.A1y]) assert.ok(kid.y >= A1.y + 18 - 1e-9 && kid.x >= A1.x + 1 - 1e-9, `${kid.node.name} inside A1 under its header`);
  assert.equal(by.A1x.depth, 3);
  assert.equal(by.A1x.parentKey, by.A1.key);
  const leaf = layoutTree(root, { x: 0, y: 0, width: 400, height: 300 }, { levels, leafDepth: 2 });
  assert.deepEqual(leaf.map(t => t.node.name), ['A', 'A1', 'A2', 'B'], 'leafDepth stops at that depth');
  assert.equal(leaf.find(t => t.node.name === 'A1').isParent, false);
});

test('keys tell siblings with the same name apart', () => {
  const root = { children: [{ name: 'x', value: 2 }, { name: 'x', value: 1 }, { name: 'y', value: 1, id: 'n7' }] };
  const keys = layoutTree(root, { x: 0, y: 0, width: 100, height: 100 }, { levels: [] }).map(t => t.key);
  assert.equal(new Set(keys).size, 3);
  assert.ok(keys.includes('n7'), 'an id wins over the name');
});

test('the aspect ratios squarify gives (Bruls, Huizing and van Wijk example)', () => {
  // 6, 6, 4, 3, 2, 2, 1 in a 6 × 4 rectangle: the paper's layout, ratio 1.
  const boxes = squarify(items([6, 6, 4, 3, 2, 2, 1]), { x: 0, y: 0, width: 6, height: 4 }, { ratio: 1, visibleMin: 0 });
  const r = b => [b.x, b.y, b.width, b.height].map(n => Math.round(n * 1000) / 1000);
  assert.deepEqual(r(boxes[0]), [0, 0, 3, 2]);
  assert.deepEqual(r(boxes[1]), [0, 2, 3, 2]);
  assert.deepEqual(r(boxes[2]), [3, 0, 1.714, 2.333]);
  assert.deepEqual(r(boxes[3]), [4.714, 0, 1.286, 2.333]);
  const worst = Math.max(...boxes.map(b => Math.max(b.width / b.height, b.height / b.width)));
  assert.ok(near(worst, 25 / 9, 1e-9), `the paper's worst tile is the last "1": 0.6 × 1.667 (${worst})`);
  // The golden ratio (echarts' default) favours wider tiles than ratio 1.
  const golden = squarify(items([6, 6, 4, 3, 2, 2, 1]), { x: 0, y: 0, width: 6, height: 4 }, { visibleMin: 0 });
  assert.equal(golden.length, 7);
});

test('empty input and a zero-size rect return nothing, never throw', () => {
  assert.deepEqual(squarify([], { x: 0, y: 0, width: 100, height: 100 }), []);
  const flat = squarify(items([3, 1]), { x: 0, y: 0, width: 0, height: 50 }, { visibleMin: 0 });
  for (const b of flat) assert.equal(area(b), 0);
  assert.deepEqual(layoutTree({ children: [] }, { x: 0, y: 0, width: 10, height: 10 }, { levels: [] }), []);
});
