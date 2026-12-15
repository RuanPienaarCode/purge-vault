/* The treemap layout: squarified rectangles from sizes. Pure numbers, no DOM,
   so the tests can check it directly. It follows the rules of the echarts 6.1
   treemap Purge used up to 0.2.5 (golden-ratio rows, visibleMin, gaps,
   borders and header bands), so the tiles land where they always did.
   Adapted from Apache ECharts 6.1.0 src/chart/treemap/treemapLayout.ts
   (Apache-2.0, which embeds d3's squarify, BSD-3-Clause), rewritten as two
   plain functions; licences in THIRD-PARTY-NOTICES.md. */

export const GOLDEN = 0.5 * (1 + Math.sqrt(5));

/**
 * @typedef {{ x: number, y: number, width: number, height: number }} Box
 * @typedef {{ value?: number | null }} Sized
 * @typedef {{ id?: string | number | null, name?: string | null, value?: number | null }} TreeLike
 * @typedef {{ borderWidth: number, gapWidth: number, upperHeight: number }} Level
 */
/**
 * @template N
 * @typedef {{ node: N, depth: number, key: string, parentKey: string | null, x: number, y: number, rx: number, ry: number,
 *   width: number, height: number, isParent: boolean, upper: number, border: number }} Tile
 */
/**
 * @template T
 * @typedef {{ item: T, index: number, x: number, y: number, width: number, height: number }} Placed
 */
/**
 * @template T
 * @typedef {{ item: T, index: number, value: number, area: number, box: Placed<T> }} Entry
 */
/**
 * @template T
 * @typedef {Entry<T>[] & { area: number }} Row
 */

/** How far a row is from the target shape: lower is squarer. @template T @param {Row<T>} row @param {number} fixed @param {number} ratio */
function worst(row, fixed, ratio) {
  let max = 0, min = Infinity;
  for (const r of row) {
    if (r.area) {
      if (r.area < min) min = r.area;
      if (r.area > max) max = r.area;
    }
  }
  const sq = row.area * row.area;
  const f = fixed * fixed * ratio;
  return sq ? Math.max((f * max) / sq, sq / (f * min)) : Infinity;
}

/**
 * Lay one finished row along the rect's shorter side and take it off the rect.
 * @template T @param {Row<T>} row @param {number} fixed @param {Box} rect @param {number} halfGap @param {boolean} flush
 */
function place(row, fixed, rect, halfGap, flush) {
  const along = fixed === rect.width ? 0 : 1; // 0: the row runs along x
  /** @type {['x', 'y']} */
  const XY = ['x', 'y'];
  /** @type {['width', 'height']} */
  const WH = ['width', 'height'];
  const a = XY[along], b = XY[1 - along], aw = WH[along], bw = WH[1 - along];
  let last = rect[a];
  let other = fixed ? row.area / fixed : 0;
  if (flush || other > rect[bw]) other = rect[bw];
  for (let i = 0; i < row.length; i++) {
    const r = row[i];
    const step = other ? r.area / other : 0;
    const w1 = Math.max(other - 2 * halfGap, 0);
    const remain = rect[a] + rect[aw] - last;
    const mod = i === row.length - 1 || remain < step ? remain : step;
    const w0 = Math.max(mod - 2 * halfGap, 0);
    r.box[bw] = w1;
    r.box[aw] = w0;
    r.box[b] = rect[b] + Math.min(halfGap, w1 / 2);
    r.box[a] = last + Math.min(halfGap, w0 / 2);
    last += mod;
  }
  rect[b] += other;
  rect[bw] -= other;
}

/**
 * Squarified layout of `items` ({ value }) in `rect` ({ x, y, width, height }).
 * Returns [{ item, index, x, y, width, height }] in layout order: value
 * descending, equal values with the later item first. Items of value 0, or
 * smaller than visibleMin px², are left out and the rest fill the rect.
 * @template {Sized} T
 * @param {T[]} items @param {Box} rect @param {{ ratio?: number, halfGap?: number, visibleMin?: number }} [opts]
 * @returns {Placed<T>[]}
 */
export function squarify(items, rect, { ratio = GOLDEN, halfGap = 0, visibleMin = 10 } = {}) {
  const width = Math.max(rect.width, 0), height = Math.max(rect.height, 0);
  const total = width * height;
  /** @type {Entry<T>[]} */
  let list = items.map((item, index) => ({ item, index, value: Math.max(Number(item.value) || 0, 0), area: 0, box: { item, index, x: 0, y: 0, width: 0, height: 0 } }));
  list.sort((p, q) => q.value - p.value || q.index - p.index);
  let sum = list.reduce((s, r) => s + r.value, 0);
  if (!sum) return [];
  // From the smallest up, drop what would be smaller than visibleMin.
  let cut = list.length;
  for (let i = list.length - 1; i >= 0; i--) {
    if ((list[i].value / sum) * total < visibleMin) { cut = i; sum -= list[i].value; }
  }
  list = list.slice(0, cut);
  if (!sum) return [];
  for (const r of list) { r.area = (r.value / sum) * total; r.box = { item: r.item, index: r.index, x: 0, y: 0, width: 0, height: 0 }; }
  const free = { x: rect.x, y: rect.y, width, height };
  let fixed = Math.min(width, height);
  let best = Infinity;
  /** @type {Row<T>} */
  const row = Object.assign([], { area: 0 });
  for (let i = 0; i < list.length;) {
    row.push(list[i]);
    row.area += list[i].area;
    const score = worst(row, fixed, ratio);
    if (score <= best) { i++; best = score; continue; }
    const last = row.pop();
    if (last) row.area -= last.area;
    place(row, fixed, free, halfGap, false);
    fixed = Math.min(free.width, free.height);
    row.length = 0; row.area = 0;
    best = Infinity;
  }
  if (row.length) place(row, fixed, free, halfGap, true);
  return list.map(r => r.box);
}

/**
 * A nested treemap: every visible node of `root.children` (and theirs),
 * parents first, with absolute rects. `levels[d]` ({ borderWidth, gapWidth,
 * upperHeight }) styles nodes at depth d, 0 being the root; `style(node, d)`
 * may override per node. A node with no value counts as the sum of its
 * children. A parent's children sit inside its border, below
 * its header band. Keys (id, else name, made unique) let a redraw match tiles.
 * @template {TreeLike & { children?: N[] }} N
 * @param {{ children?: N[] }} root @param {Box} rect
 * @param {{ levels?: Partial<Level>[], style?: ((node: N | { children?: N[] }, depth: number) => Partial<Level>) | null, ratio?: number, visibleMin?: number, leafDepth?: number | null }} [opts]
 * @returns {Tile<N>[]}
 */
export function layoutTree(root, rect, { levels = [], style = null, ratio = GOLDEN, visibleMin = 10, leafDepth = null } = {}) {
  /** @type {Tile<N>[]} */
  const out = [];
  /** @type {Map<string, number>} */
  const seen = new Map();
  /** @param {N} node */
  const idOf = node => {
    const base = node.id != null ? String(node.id) : String(node.name ?? '');
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    return n ? `${base}__${n}` : base;
  };
  // A node without a value is the sum of its children, as in the old chart.
  /** @param {N} n @returns {number} */
  const valueOf = n => (n.value != null ? n.value : (n.children || []).reduce((s, c) => s + valueOf(c), 0));
  /** @type {Map<N, string>} */
  const ids = new Map();
  // Ids in tree order, as the old chart numbered repeated names.
  /** @param {{ children?: N[] }} n */
  const number = n => { for (const c of n.children || []) { ids.set(c, idOf(c)); number(c); } };
  number(root);
  /** @param {N | { children?: N[] }} node @param {number} depth @returns {Level} */
  const styleOf = (node, depth) => ({ borderWidth: 0, gapWidth: 0, upperHeight: 0, ...(levels[depth] || {}), ...((style && style(node, depth)) || {}) });
  // Positions are worked out relative to the parent and added up from the
  // root, in the same order the old chart did, so every float matches.
  /**
   * @param {N[] | undefined} children @param {N | { children?: N[] }} node the node they belong to (the root itself at depth 0)
   * @param {number} depth @param {Box} box @param {string | null} key
   */
  const visit = (children, node, depth, box, key) => {
    const s = styleOf(node, depth);
    const halfGap = s.gapWidth / 2;
    const upper = Math.max(s.borderWidth, s.upperHeight);
    const off = s.borderWidth - halfGap;
    const offUp = upper - halfGap;
    const inner = {
      x: off, y: offUp,
      width: Math.max(box.width - 2 * off, 0), height: Math.max(box.height - off - offUp, 0),
    };
    const kids = leafDepth != null && leafDepth <= depth ? [] : children || [];
    const boxes = kids.length ? squarify(kids.map(k => ({ value: valueOf(k), node: k })), inner, { ratio, halfGap, visibleMin }) : [];
    if (depth > 0) {
      const tile = out[out.length - 1];
      tile.isParent = boxes.length > 0;
      tile.upper = tile.isParent ? s.upperHeight : 0;
      tile.border = s.borderWidth;
    }
    for (const b of boxes) {
      const kid = b.item.node;
      const id = ids.get(kid) ?? '';
      const k = key ? `${key}/${id}` : id;
      const x = box.x + b.x, y = box.y + b.y;
      out.push({ node: kid, depth: depth + 1, key: k, parentKey: key, x, y, rx: b.x, ry: b.y, width: b.width, height: b.height, isParent: false, upper: 0, border: 0 });
      visit(kid.children, kid, depth + 1, { x, y, width: b.width, height: b.height }, k);
    }
  };
  visit(root.children, root, 0, { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, null);
  return out;
}
