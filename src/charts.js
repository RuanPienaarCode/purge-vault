/* Charts: what each treemap shows, as plain option objects in the shape the
   echarts treemap used up to 0.2.5 (series, levels, itemStyle, label,
   upperLabel), drawn by src/treemap-chart.js. Plain functions of data, so
   tests can check them without a DOM.
   Updates morph over the treemap's default 900 ms, quintic in-out: what
   0.2.5 really did (echarts' treemap series default outranked the 600 and
   200 ms set at the option's top level, which it never read).
   Tooltip formatters return lines of parts ({ text, bold, muted }), never
   HTML: the chart builds the tooltip from them with DOM calls. */

import { formatBytes as fmt, colorFor, inkOn, mix } from './core.js';

/**
 * @typedef {import('./treemap-chart.js').ChartOption} ChartOption
 * @typedef {import('./treemap-chart.js').TreeItem} TreeItem
 * @typedef {import('./treemap-chart.js').TipFormatter} TipFormatter
 * @typedef {import('./treemap-chart.js').LabelOption} LabelOption
 * @typedef {import('./types.js').TreeNode} TreeNode
 * @typedef {{ surface: string, text: string, muted: string, line: string }} Theme
 * @typedef {{ has: (path: string) => boolean, size: number }} Picked
 */

/** @param {unknown} text */
const bold = text => ({ text: String(text), bold: true });

/** @param {Theme} t @param {TipFormatter} formatter */
function tooltip(t, formatter) {
  return { backgroundColor: t.surface, borderColor: t.line, textStyle: { color: t.text, fontSize: 13 }, confine: true, formatter };
}

/**
 * "What was found": every suggested item, grouped by category.
 * groups: [{ key, title, color, items: [{ name, size, path }] }]
 */
/** A CSS colour as #rrggbb: themes hand over hex or rgb()/rgba(). null when it can't tell. @param {string | null | undefined} c */
export function toHex(c) {
  const v = String(c || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  const short = v.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
  if (short) return ('#' + short[1] + short[1] + short[2] + short[2] + short[3] + short[3]).toLowerCase();
  const m = v.match(/^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/i);
  if (!m) return null;
  return '#' + [m[1], m[2], m[3]].map(n => Math.min(255, Math.round(Number(n))).toString(16).padStart(2, '0')).join('');
}

/** Tiles under this share of the chart get no label: it could only show "Mo… 3.…". */
export const LABEL_MIN_SHARE = 0.015;
/** @type {LabelOption} */
const noLabel = { show: false };

/**
 * @param {Array<{ key: string, title: string, color: string, items: Array<{ name: string, size: number, path?: string | null }> }>} groups
 * @param {Picked} selected @param {Theme} t @returns {ChartOption}
 */
export function foundOption(groups, selected, t) {
  const any = selected.size > 0;
  const surface = toHex(t.surface);
  const total = groups.reduce((s, g) => s + g.items.reduce((a, n) => a + n.size, 0), 0) || 1;
  return {
    tooltip: tooltip(t, p => {
      if (!p.data || !p.data.path) return null;
      const path = p.data.path;
      return [[String(p.data.category)], [bold(p.name)], [`${fmt(p.value)}${selected.has(path) ? ' · selected' : ''}`]];
    }),
    series: [{
      id: 'found', type: 'treemap', roam: false, nodeClick: false, breadcrumb: { show: false },
      left: 0, right: 0, top: 0, bottom: 0,
      label: { show: true, color: '#fff', fontSize: 12, overflow: 'truncate', formatter: p => `${p.name}\n${fmt(p.value)}` },
      upperLabel: { show: false },
      levels: [
        { itemStyle: { borderWidth: 0, gapWidth: 5, borderColor: t.surface } },
        { itemStyle: { gapWidth: 2, borderColor: t.surface } },
      ],
      data: groups.map(g => ({
        name: g.title,
        itemStyle: { color: g.color },
        children: g.items.map(item => {
          // Unselected tiles fade toward the card colour; their labels keep full contrast on the faded fill.
          const on = !any || (item.path != null && selected.has(item.path));
          const base = toHex(g.color) || g.color;
          const fill = on ? base : surface && /^#/.test(base) ? mix(base, surface, 0.65) : base;
          const small = item.size / total < LABEL_MIN_SHARE;
          /** @type {TreeItem} */
          const tile = {
            name: item.name, value: item.size, path: item.path ?? undefined, category: g.title,
            itemStyle: { color: fill, opacity: on || fill !== base ? 1 : 0.3 },
            label: small ? noLabel : { color: inkOn(fill) },
          };
          return tile;
        }),
      })),
    }],
  };
}

/**
 * The disk map: the shown folder's children, each folder showing its own
 * biggest children inside it. `register(node)` returns an id the click
 * handler can map back to the node.
 * @param {TreeNode} node
 * @param {{ dark: boolean, selected: Picked, register: (n: TreeNode) => string, top?: number, inner?: number }} opts
 * @returns {TreeItem[]}
 */
export function mapData(node, { dark, selected, register, top = 60, inner = 24 }) {
  const kids = (node.children || []).filter(c => c.size > 0).slice(0, top);
  const whole = kids.reduce((s, c) => s + c.size, 0) || 1;
  /** @param {TreeNode} c @param {number} depth @param {number} share @returns {TreeItem} */
  const leaf = (c, depth, share) => {
    const color = colorFor(c.kind, dark);
    /** @type {TreeItem & { itemStyle: import('./treemap-chart.js').ItemStyle }} */
    const d = {
      id: register(c), name: c.name, value: c.size,
      itemStyle: { color }, label: share < LABEL_MIN_SHARE ? { ...noLabel } : { color: inkOn(color) },
    };
    if (share < LABEL_MIN_SHARE) d.upperLabel = { ...noLabel };
    if (c.path && selected.has(c.path)) d.itemStyle = { color, borderColor: dark ? '#ffffff' : '#10202b', borderWidth: 3 };
    const picked = !!(c.path && selected.has(c.path));
    if (depth === 0 && !picked) d.itemStyle.borderColor = color; // a folder's header band takes its own colour
    if (depth === 0 && c.isDir && c.children && c.children.length) {
      const inside = c.children.filter(k => k.size > 0).slice(0, inner);
      const shown = inside.reduce((s, k) => s + k.size, 0);
      const children = inside.map(k => leaf(k, 1, share * (k.size / c.size)));
      d.children = children;
      if (c.size - shown > c.size * 0.01) {
        const rest = colorFor('rest', dark);
        const small = share * ((c.size - shown) / c.size) < LABEL_MIN_SHARE;
        children.push({ id: `${d.id}~rest`, name: 'Other', value: c.size - shown, itemStyle: { color: rest }, label: small ? { ...noLabel } : { color: inkOn(rest) } });
      }
    }
    return d;
  };
  return kids.map(c => leaf(c, 0, c.size / whole));
}

/** @param {TreeItem[]} data @param {Theme} t @returns {ChartOption} */
export function mapOption(data, t) {
  return {
    tooltip: tooltip(t, p => {
      /** @type {TreeItem} */
      const d = p.data || {};
      return [[bold(p.name)], [fmt(p.value)], ...(d.where ? [[{ text: String(d.where), muted: true }]] : [])];
    }),
    series: [{
      id: 'map', type: 'treemap', roam: false, nodeClick: false, breadcrumb: { show: false },
      left: 0, right: 0, top: 0, bottom: 0, leafDepth: 2,
      label: { show: true, fontSize: 12, overflow: 'truncate', formatter: p => `${p.name}\n${fmt(p.value)}` },
      upperLabel: { show: true, height: 22, fontSize: 12, fontWeight: 600, overflow: 'truncate', formatter: p => `${p.name}  ·  ${fmt(p.value)}` },
      levels: [
        { itemStyle: { borderWidth: 0, gapWidth: 4, borderColor: t.surface }, upperLabel: { show: false } },
        { itemStyle: { borderWidth: 2, gapWidth: 1 }, upperLabel: { show: true } },
        { itemStyle: { gapWidth: 1, borderColor: t.surface } },
      ],
      data,
    }],
  };
}

/**
 * The whole-drive map, from driveMap() (src/drive.js). Display only: no
 * click does anything, so it can never change what is selected or moved.
 * colors: { safe, review, staying, unscanned }; labels.unscanned names the
 * block the scan did not open.
 * @param {import('./drive.js').DriveMap} map @param {Theme} t
 * @param {{ colors: Record<string, string>, labels?: { unscanned?: string }, hatch?: string }} opts
 * @returns {ChartOption}
 */
export function driveOption(map, t, { colors, labels = {}, hatch = 'rgba(16,32,43,.12)' }) {
  const total = map.total || 1;
  /** @param {string} color @param {number} size @returns {LabelOption} */
  const label = (color, size) => (size / total < LABEL_MIN_SHARE ? { ...noLabel } : { color: inkOn(toHex(color) || '#ffffff') });
  /** @param {import('./drive.js').DriveLeaf} c @returns {TreeItem} */
  const leaf = c => {
    const color = colors[c.kind] || colors.staying;
    /** @type {TreeItem} */
    const d = { name: c.name, value: c.size, itemStyle: { color }, label: label(color, c.size) };
    if (c.kind === 'safe' || c.kind === 'review') d.label = c.size / total < LABEL_MIN_SHARE ? { ...noLabel } : { ...d.label, fontWeight: 600 };
    if (c.size / total < LABEL_MIN_SHARE) d.upperLabel = { ...noLabel };
    return d;
  };
  /** @param {import('./drive.js').DriveLeaf | import('./drive.js').DriveFolder} f @returns {TreeItem} */
  const folder = f => ('children' in f
    ? { name: f.name, value: f.size, itemStyle: { color: colors.staying, borderColor: colors.staying }, upperLabel: f.size / total < LABEL_MIN_SHARE ? { ...noLabel } : { color: inkOn(toHex(colors.staying) || '#ffffff') }, label: label(colors.staying, f.size), children: f.children.map(leaf) }
    : leaf(f));
  /** @type {TreeItem[]} */
  const data = map.blocks.map(b => {
    if (b.kind === 'scanned') return { name: b.name, value: b.size, itemStyle: { color: t.line, borderColor: t.line }, children: (b.children || []).map(folder) };
    if (b.kind === 'unscanned') {
      return {
        name: labels.unscanned || b.name, value: b.size, label: { color: t.muted },
        itemStyle: { color: colors.unscanned, decal: { symbol: 'rect', dashArrayX: [1, 0], dashArrayY: [3, 5], rotation: -Math.PI / 4, color: hatch } },
      };
    }
    return { name: b.name, value: b.size, label: { color: t.muted }, itemStyle: { color: t.surface, borderColor: t.line, borderWidth: 2, borderType: 'dashed' } };
  });
  // No top-level animation: false here: echarts' treemap never read it (the series decides), so
  // the 0.2.5 drive map moved on updates and lifted on hover like the others, and still does.
  return {
    tooltip: tooltip(t, p => (p.data && p.data.value != null ? [[bold(p.name)], [fmt(p.value)]] : null)),
    series: [{
      id: 'drive', type: 'treemap', roam: false, nodeClick: false, breadcrumb: { show: false },
      left: 0, right: 0, top: 0, bottom: 0,
      label: { show: true, fontSize: 12, overflow: 'truncate', formatter: p => `${p.name}\n${fmt(p.value)}` },
      upperLabel: { show: true, height: 22, fontSize: 12, fontWeight: 600, color: t.text, overflow: 'truncate', formatter: p => `${p.name}  ·  ${fmt(p.value)}` },
      levels: [
        { itemStyle: { borderWidth: 0, gapWidth: 4, borderColor: t.surface }, upperLabel: { show: false } },
        { itemStyle: { borderWidth: 3, gapWidth: 3, borderColor: t.surface }, upperLabel: { show: true } },
        { itemStyle: { borderWidth: 2, gapWidth: 1 }, upperLabel: { show: true } },
        { itemStyle: { gapWidth: 1, borderColor: t.surface } },
      ],
      data,
    }],
  };
}
