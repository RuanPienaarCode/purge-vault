/* Draws a treemap option (src/charts.js) on a <canvas> in a host element,
   exactly as the echarts 6.1 treemap (canvas renderer) drew it up to Purge
   0.2.5, so the maps look and move the same to the pixel:
   - layout from src/treemap.js (the same squarified rules, float for float);
   - the same elements in the same order: a background rect per tile, a
     content rect per leaf, a decal rect, label text; sorted by z2 (depth),
     labels at the running-maximum z2 + 2 (echarts' updateZ);
   - the same canvas calls: setTransform(translate), rect, fill, fillText,
     with "normal normal 12px sans-serif" fonts and textBaseline middle;
   - labels laid out on every frame from their rect, cut with "..." to fit;
   - on an update, tiles morph over the series' animationDurationUpdate
     (900 ms unless set) with quintic in-out, as echarts' TreemapView did:
     matched tiles move and resize, new ones grow from their parent's old
     corner and fade in, old ones shrink and fade out; the clock starts at
     the update. Not on the first draw, a resize, with the series'
     animation: false, or under prefers-reduced-motion. As in echarts'
     treemap, the series decides (on unless it says otherwise): a top-level
     animation: false did nothing to it, so the 0.2.5 drive map moved too;
   - hover lifts the tile (colour x1.1, z2 + 10) on the next frame, the
     colour fading over 300 ms with cubic out as zrender's state transition
     did (at once when the series' animation is off or under
     prefers-reduced-motion), and the
     tooltip follows the pointer and stays inside the chart.
   The API is the slice of echarts' the view used: setOption, resize,
   on/off('click'), dispose, isDisposed.
   Adapted from Apache ECharts 6.1.0 TreemapView (Apache-2.0) and zrender
   6.1.0 (BSD-3-Clause): truncate(), quinticInOut(), lift(), the decal
   pattern and the paint order follow them. Licences in THIRD-PARTY-NOTICES.md. */

import { layoutTree } from './treemap.js';

const PAD = 5;            // label padding inside a tile
const FAMILY = 'sans-serif';
const TIP_GAP = 20;       // tooltip distance from the pointer
const Z2_BASE = 100, Z2_BG = 20, Z2_CONTENT = 30, Z2_LIFT = 10;
const RADIAN_TO_DEGREE = 180 / Math.PI;
const EPSILON = 5e-5;     // zrender ignores a translation this close to zero

/** zrender's needLocalTransform for a plain translation. @param {number} x @param {number} y */
const moves = (x, y) => x > EPSILON || x < -EPSILON || y > EPSILON || y < -EPSILON;

/**
 * @typedef {{ x: number, y: number, width: number, height: number }} Box
 * @typedef {{ name: string, value: number, data: TreeItem | undefined }} TipParams
 * @typedef {{ text: string, bold?: boolean, muted?: boolean } | string} TipPart
 * @typedef {(p: TipParams) => TipPart[][] | null} TipFormatter
 * @typedef {(p: TipParams) => string} LabelFormatter
 * @typedef {{ show?: boolean, color?: string, fontSize?: number, fontWeight?: string | number, formatter?: LabelFormatter, height?: number, overflow?: string }} LabelOption
 * @typedef {{ symbol?: string, dashArrayX?: number[], dashArrayY?: number[], rotation?: number, color?: string }} DecalOption
 * @typedef {{ color?: string, borderColor?: string, borderWidth?: number, gapWidth?: number, opacity?: number, decal?: DecalOption, borderType?: string }} ItemStyle
 * @typedef {{ id?: string, name?: string, value?: number, path?: string, category?: string, where?: string,
 *   itemStyle?: ItemStyle, label?: LabelOption, upperLabel?: LabelOption, children?: TreeItem[] }} TreeItem
 * @typedef {{ itemStyle?: ItemStyle, label?: LabelOption, upperLabel?: LabelOption }} LevelOption
 * @typedef {{ data?: TreeItem[], levels?: LevelOption[], leafDepth?: number, label?: LabelOption, upperLabel?: LabelOption,
 *   itemStyle?: ItemStyle, animation?: boolean, animationDurationUpdate?: number, id?: string, type?: string, roam?: boolean, nodeClick?: boolean,
 *   breadcrumb?: { show: boolean }, left?: number, right?: number, top?: number, bottom?: number }} SeriesOption
 * @typedef {{ backgroundColor?: string, borderColor?: string, textStyle?: { color?: string, fontSize?: number }, confine?: boolean, formatter?: TipFormatter }} TooltipOption
 * @typedef {{ series: SeriesOption[], tooltip?: TooltipOption }} ChartOption
 */

/** quinticInOut, exactly as zrender's easing. @param {number} k */
export function quinticInOut(k) {
  if ((k *= 2) < 1) return 0.5 * k * k * k * k * k;
  return 0.5 * ((k -= 2) * k * k * k * k + 2);
}

/** cubicOut, exactly as zrender's easing (echarts' stateAnimation). @param {number} k */
export function cubicOut(k) {
  return --k * k * k + 1;
}

/** zrender's rgba2String: channels floored, alpha as it is. @param {number[]} c */
function rgbaString(c) {
  return `rgba(${Math.floor(c[0]) || 0},${Math.floor(c[1]) || 0},${Math.floor(c[2]) || 0},${c[3] == null ? 1 : c[3]})`;
}

/** A number or string property of an element, its shape or its style, for the animation tracks. @param {object} obj @param {string} key */
function prop(obj, key) {
  /** @type {unknown} */
  const v = Reflect.get(obj, key);
  return typeof v === 'number' || typeof v === 'string' ? v : undefined;
}

/** zrender's liftColor: each channel x1.1, for the hover highlight. @param {string} color */
export function lift(color) {
  const c = parseColor(color);
  if (!c) return color;
  /** @param {number} v */
  const ch = v => Math.min(255, Math.floor(v * 1.1));
  return `rgba(${ch(c[0])},${ch(c[1])},${ch(c[2])},${c[3]})`;
}

/** @param {string | undefined} color @returns {[number, number, number, number] | null} */
function parseColor(color) {
  const v = String(color || '').trim();
  let m = v.match(/^#([0-9a-f]{6})$/i);
  if (m) { const h = m[1]; return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1]; }
  m = v.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
  if (m) return [parseInt(m[1] + m[1], 16), parseInt(m[2] + m[2], 16), parseInt(m[3] + m[3], 16), 1];
  m = v.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?/i);
  if (!m) return null;
  const a = m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  return [+m[1], +m[2], +m[3], a];
}

/* --------------------------------------------------------------- text */

/** @type {CanvasRenderingContext2D | null | false} */
let measureCtx = null;
/** @type {Map<string, number>} */
const widths = new Map();

/** Text width in px, as zrender measures it: canvas measureText, else an estimate. @param {string} text @param {string} font */
export function measure(text, font) {
  const k = `${font}\u0000${text}`;
  const known = widths.get(k);
  if (known != null) return known;
  if (measureCtx === null) {
    try { measureCtx = createEl('canvas').getContext('2d') || false; } catch { measureCtx = false; }
  }
  let w;
  if (measureCtx) { measureCtx.font = font; w = measureCtx.measureText(text).width; } else w = text.length * 6.6;
  if (widths.size > 5000) widths.clear();
  widths.set(k, w);
  return w;
}

/** @typedef {(text: string, font: string) => number} MeasureFn */

/**
 * zrender measures single ASCII characters from a per-font table it builds
 * once; when building tables turns out slow (over 16 ms once, or over 2 ms
 * five times) it stops building them and uses the width of "a" instead.
 * Kept as zrender has it, so labels are cut the same way.
 * @type {Map<string, number[] | null>}
 */
const asciiMaps = new Map();
let slowTables = 0;
/** @param {string} font @param {MeasureFn} measureFn @returns {number[] | null} */
function asciiMap(font, measureFn) {
  if (asciiMaps.has(font)) return asciiMaps.get(font) || null;
  /** @type {number[] | null} */
  let map = null;
  if (slowTables < 5) {
    map = [];
    const start = Date.now();
    for (let code = 0; code <= 127; code++) map[code] = measureFn(String.fromCharCode(code), font);
    const cost = Date.now() - start;
    if (cost > 16) slowTables = 5;
    else if (cost > 2) slowTables++;
  }
  asciiMaps.set(font, map);
  return map;
}

/** A label's line height, as zrender takes it: the width of a wide character. @param {string} font @param {MeasureFn} [measureFn] */
export function lineHeight(font, measureFn = measure) { return measureFn('国', font); }

/**
 * One line cut to `width` the way zrender's truncateText does it ("..." and
 * at least two characters).
 * @param {string} text @param {number} width @param {string} font @param {number} [minChar] @param {MeasureFn} [measureFn]
 */
export function truncate(text, width, font, minChar = 2, measureFn = measure) {
  const container = Math.max(0, width - 1);
  if (!container) return '';
  const asc = measureFn('a', font), cn = measureFn('国', font);
  /** @param {number} code */
  const charWidth = code => {
    if (code < 0 || code > 127) return cn;
    const map = asciiMap(font, measureFn);
    return map ? map[code] : asc;
  };
  let content = container;
  for (let i = 0; i < minChar && content >= asc; i++) content -= asc;
  let ellipsis = '...';
  let ew = measureFn(ellipsis, font);
  if (ew > content) { ellipsis = ''; ew = 0; }
  content = container - ew;
  let line = String(text);
  let lw = measureFn(line, font);
  if (lw <= container) return line;
  for (let j = 0; ; j++) {
    if (lw <= content || j >= 2) { line += ellipsis; break; }
    let n;
    if (j === 0) {
      let acc = 0; n = 0;
      for (; n < line.length && acc < content; n++) acc += charWidth(line.charCodeAt(n));
    } else n = lw > 0 ? Math.floor((line.length * content) / lw) : 0;
    line = line.slice(0, n);
    lw = measureFn(line, font);
  }
  return line;
}

/**
 * The lines of a label in a box, as zrender's parsePlainText: the ones past
 * the height dropped, then each cut to the width.
 * @param {string} text @param {number} width @param {number} height @param {string} font @param {MeasureFn} [measureFn]
 */
export function fitLines(text, width, height, font, measureFn = measure) {
  let lines = text ? String(text).split('\n') : [];
  const lh = lineHeight(font, measureFn);
  if (lines.length * lh > height) lines = lines.slice(0, Math.floor(height / lh));
  if (text) lines = lines.map(l => truncate(l, width, font, 2, measureFn));
  return lines;
}

/* ------------------------------------------------------------- layout */

/**
 * @typedef {{ text: string, font: string, color: string, opacity: number, rect: Box | null }} LabelSpec
 *   rect: the fixed layout box of a header label; null for a label centred in its rect.
 * @typedef {{ key: string, parentKey: string | null, depth: number, node: TreeItem, params: TipParams,
 *   width: number, height: number, rx: number, ry: number, border: number, upper: number, isParent: boolean,
 *   fill: string, color: string, opacity: number, decal: DecalOption | null,
 *   label: LabelSpec | null, upperLabel: LabelSpec | null }} SceneTile
 * @typedef {{ tiles: SceneTile[], rootColor: string, rootOpacity: number, width: number, height: number, total: number }} Scene
 */

/**
 * @template T
 * @param {T | undefined | null} v @param {T} fallback @returns {T}
 */
const or = (v, fallback) => (v == null ? fallback : v);

/** @param {TreeItem} n @returns {number} */
const valueOf = n => (n.value != null ? n.value : (n.children || []).reduce((a, c) => a + valueOf(c), 0));

/** A canvas font as echarts builds it: "style weight size family". @param {string | number | undefined} weight @param {number} size */
function fontOf(weight, size) { return `normal ${weight == null ? 'normal' : weight} ${size}px ${FAMILY}`; }

/**
 * Lay out an option's single treemap series in a width x height box: every
 * tile with its look resolved (item, then its level, then the series, as
 * echarts resolves them). Pure, so the tests can call it.
 * @param {ChartOption} option @param {number} width @param {number} height @returns {Scene}
 */
export function buildScene(option, width, height) {
  const s = option.series[0];
  const levels = s.levels || [];
  /** @param {TreeItem} n @param {number} d */
  const lvl = (n, d) => levels[d] || {};
  /** @param {TreeItem} n @param {number} d @param {'borderWidth' | 'gapWidth' | 'opacity'} k @param {number} dflt */
  const num = (n, d, k, dflt) => or(n.itemStyle?.[k] ?? lvl(n, d).itemStyle?.[k] ?? s.itemStyle?.[k], dflt);
  /** @param {TreeItem} n @param {number} d @param {'label' | 'upperLabel'} which */
  const lab = (n, d, which) => {
    const a = n[which] || {}, b = lvl(n, d)[which] || {}, c = s[which] || {};
    return {
      show: a.show ?? b.show ?? c.show ?? (which === 'label'),
      color: a.color ?? b.color ?? c.color ?? '#fff',
      fontSize: a.fontSize ?? b.fontSize ?? c.fontSize ?? 12,
      fontWeight: a.fontWeight ?? b.fontWeight ?? c.fontWeight,
      formatter: a.formatter ?? b.formatter ?? c.formatter,
      height: a.height ?? b.height ?? c.height ?? 20,
    };
  };
  /** @param {TreeItem} n @param {number} d */
  const style = (n, d) => {
    const u = lab(n, d, 'upperLabel');
    return { borderWidth: num(n, d, 'borderWidth', 0), gapWidth: num(n, d, 'gapWidth', 0), upperHeight: u.show ? u.height : 0 };
  };
  const tiles = layoutTree({ children: s.data || [] }, { x: 0, y: 0, width, height }, { style, leafDepth: s.leafDepth ?? null });
  /** @type {Map<string, SceneTile>} */
  const byKey = new Map();
  /** @type {SceneTile[]} */
  const out = [];
  for (const t of tiles) {
    /** @type {TreeItem} */
    const n = t.node;
    const d = t.depth;
    const parent = t.parentKey != null ? byKey.get(t.parentKey) || null : null;
    const color = n.itemStyle?.color ?? parent?.color ?? '#5a6a81';
    const opacity = num(n, d, 'opacity', 1);
    /** @type {TipParams} */
    const p = { name: n.name ?? '', value: valueOf(n), data: n };
    /** @type {SceneTile} */
    const tile = {
      key: t.key, parentKey: t.parentKey, depth: d, node: n, params: p,
      width: t.width, height: t.height, rx: t.rx, ry: t.ry,
      border: t.border, upper: t.upper, isParent: t.isParent,
      fill: n.itemStyle?.borderColor ?? lvl(n, d).itemStyle?.borderColor ?? s.itemStyle?.borderColor ?? '#fff',
      color, opacity, decal: n.itemStyle?.decal ?? null, label: null, upperLabel: null,
    };
    if (t.isParent) {
      const u = lab(n, d, 'upperLabel');
      if (u.show && t.upper > 0) {
        tile.upperLabel = {
          text: u.formatter ? u.formatter(p) : p.name, font: fontOf(u.fontWeight, u.fontSize), color: u.color, opacity,
          rect: { x: t.border, y: 0, width: t.width - 2 * t.border, height: t.upper },
        };
      }
    } else {
      const l = lab(n, d, 'label');
      if (l.show) tile.label = { text: l.formatter ? l.formatter(p) : p.name, font: fontOf(l.fontWeight, l.fontSize), color: l.color, opacity, rect: null };
    }
    byKey.set(t.key, tile);
    out.push(tile);
  }
  const rootColor = levels[0]?.itemStyle?.borderColor ?? s.itemStyle?.borderColor ?? '#fff';
  const rootOpacity = or(levels[0]?.itemStyle?.opacity ?? s.itemStyle?.opacity, 1);
  return { tiles: out, rootColor, rootOpacity, width, height, total: (s.data || []).reduce((a, c) => a + valueOf(c), 0) };
}

/* ----------------------------------------------------------- elements */

/** A node's group: a translation, its rects and child groups, in paint order. */
class Group {
  constructor() {
    this.x = 0;
    this.y = 0;
    /** @type {Array<Group | Rect>} */
    this.children = [];
    /** @type {Group | null} */
    this.parent = null;
    this.nodeWidth = 0;
    this.nodeHeight = 0;
    this.willDelete = false;
    /** @type {SceneTile | null} */
    this.tile = null;
  }

  /** Append, unless already a child (zrender's Group.add keeps the old place). @param {Group | Rect} child */
  add(child) {
    if (child.parent === this) return;
    if (child.parent) child.parent.remove(child);
    this.children.push(child);
    child.parent = this;
  }

  /** @param {Group | Rect} child */
  remove(child) {
    const i = this.children.indexOf(child);
    if (i >= 0) this.children.splice(i, 1);
    child.parent = null;
  }
}

class Rect {
  /** @param {'bg' | 'content'} part */
  constructor(part) {
    this.part = part;
    this.z2 = 0;
    this.shape = { x: 0, y: 0, width: 0, height: 0 };
    this.fill = '#fff';
    /** the fill as painted now (zrender's style.fill): fill, lifted, or a step between */
    this.shown = '#fff';
    this.opacity = 1;
    /** @type {{ fill: string, opacity: number } | null} zrender's normal state, saved on hover */
    this.normal = null;
    /** @type {LabelSpec | null} */
    this.label = null;
    this.labelZ2 = 0;
    /** @type {DecalOption | null} */
    this.decal = null;
    /** @type {Group | null} */
    this.parent = null;
    this.willDelete = false;
    /** in the emphasis state (applied) */
    this.lifted = false;
    /** under the pointer (echarts' hoverState flag; applied on the next frame) */
    this.hoverFlag = false;
    /** @type {SceneTile | null} */
    this.tile = null;
  }
}

/**
 * One paint item, as zrender's display list holds it.
 * @typedef {{ t: 'rect' | 'path', z2: number, tr: [number, number], fill: string | CanvasPattern, op: number, shape: [number, number, number, number], host: Rect }} RectItem
 * @typedef {{ t: 'tspan', z2: number, tr: [number, number], fill: string, op: number, text: string, font: string, align: CanvasTextAlign, x: number, y: number }} TextItem
 * @typedef {RectItem | TextItem} PaintItem
 */

/**
 * A running animation: one property of one object from a value to another,
 * a number or a colour (rgba channels, written back as a string).
 * @typedef {{ obj: object, key: string, from: number[], to: number[], raw: number | string, color: boolean, run: Run, done: boolean }} Track
 * A clip: its clock starts at its first step, as zrender's Clip. state names
 * a hover transition ('emphasis' or 'normal'); a morph has none.
 * @typedef {{ start: number | null, duration: number, ease: (k: number) => number, tracks: Track[], pending: number, finish: () => void, state: string | null }} Run
 */

let charts = 0;

export class TreemapChart {
  /** @param {HTMLElement} host */
  constructor(host) {
    this.host = host;
    this.id = ++charts;
    /** @type {Partial<Record<'click', (p: TipParams) => void>>} */
    this.handlers = {};
    /** @type {ChartOption | null} */
    this.option = null;
    /** @type {Scene | null} */
    this.scene = null;
    this.root = new Group();
    /** @type {Map<string, { group: Group, bg: Rect, content: Rect | null }>} */
    this.store = new Map();
    /** @type {Map<string | null, string[]>} each node's children in the last render, layout order */
    this.prevKids = new Map();
    /** @type {Track[]} */
    this.tracks = [];
    this.raf = 0;
    this.disposed = false;
    /** hover flags changed: apply states on the next frame (echarts' markStatusToUpdate) */
    this.statesDirty = false;
    /** hover colour transitions (echarts' stateTransition): off with animation: false or reduced motion */
    this.stateAnim = false;
    /** @type {Rect | null} zrender's _hovered: the rect under the pointer at the last move, kept when it leaves */
    this.hovered = null;
    this.hoveredAt = { x: 0, y: 0 };
    /** @type {HTMLElement | null} */
    this.tip = null;
    this.tipTimer = 0;
    /** @type {PaintItem[]} */
    this.list = [];
    /** @type {Map<string, CanvasPattern | null>} */
    this.patterns = new Map();
    this.width = 0;
    this.height = 0;
    this.canvas = createEl('canvas', { cls: 'purge-tm' });
    this.canvas.setAttr('aria-hidden', 'true');
    host.appendChild(this.canvas);
    this.canvas.onmousemove = e => this.onMove(e);
    this.canvas.onmouseleave = () => this.onLeave();
    this.canvas.onclick = e => this.onClick(e);
  }

  isDisposed() { return this.disposed; }

  /** @param {'click'} type @param {(p: TipParams) => void} fn */
  on(type, fn) { this.handlers[type] = fn; }
  /** @param {'click'} type */
  off(type) { delete this.handlers[type]; }

  /** @param {ChartOption} option */
  setOption(option) {
    if (this.disposed) return;
    const first = !this.option;
    this.option = option;
    this.draw(!first && option.series[0]?.animation !== false);
  }

  resize() { if (this.option && !this.disposed) this.draw(false); }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.win.cancelAnimationFrame(this.raf);
    this.win.clearTimeout(this.tipTimer);
    this.tracks = [];
    this.canvas.onmousemove = this.canvas.onmouseleave = this.canvas.onclick = null;
    this.canvas.remove();
    if (this.tip) this.tip.remove();
    this.store.clear();
  }

  get win() { return this.host.win || activeWindow; }

  /** The current paint list (for tests and the pixel check against 0.2.5). */
  displayList() {
    // A decal is a path in echarts' list, drawn with its rect's shape.
    return this.list.map(i => (i.t !== 'tspan'
      ? { t: i.t, z2: i.z2, tr: i.tr, fill: typeof i.fill === 'string' ? i.fill : 'PATTERN', op: i.op, shape: i.t === 'path' ? [null, null, null, null] : i.shape, text: null, font: null, align: null, x: null, y: null }
      : { t: 'tspan', z2: i.z2, tr: i.tr, fill: i.fill, op: i.op, shape: null, text: i.text, font: i.font, align: i.align, x: i.x, y: i.y }));
  }

  /* ------------------------------------------------------------ render */

  /** @param {boolean} animate */
  draw(animate) {
    const option = this.option;
    if (!option) return;
    const w = this.host.clientWidth | 0, h = this.host.clientHeight | 0;
    if (!w || !h) return;
    const scene = this.scene = buildScene(option, w, h);
    const reduce = this.win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const duration = option.series[0].animationDurationUpdate ?? 900;
    const isInit = this.store.size === 0;
    const animating = animate && !isInit && !reduce && duration > 0 && scene.tiles.length <= 2000;
    this.stateAnim = option.series[0]?.animation !== false && !reduce && scene.tiles.length <= 2000;
    if (this.width !== w || this.height !== h) this.size(w, h);

    // echarts' render: every element leaves its states first, at once; they come back after.
    const wasLit = this.rects().filter(r => r.lifted);
    for (const r of wasLit) this.toState(r, false, false);

    const old = this.store;
    /** @type {typeof this.store} */
    const next = new Map();
    /** @type {Array<Group | Rect>} */
    const gone = [];
    /** @type {Map<Group | Rect, { oldX?: number, oldY?: number, oldShape?: Box, fadein?: boolean }>} */
    const lasts = new Map();
    /** @type {Map<string, Box>} the old background box of each rendered node, for children that grow in */
    const lastBg = new Map();
    /** @type {Map<string | null, SceneTile[]>} */
    const kids = new Map();
    for (const t of scene.tiles) {
      const list = kids.get(t.parentKey) || [];
      list.push(t);
      kids.set(t.parentKey, list);
    }

    // The root (echarts' virtual root): always there, the background of the whole chart.
    const root = /** @type {SceneTile} */ ({
      key: '', parentKey: null, depth: 0, node: { name: '' }, params: { name: '', value: scene.total, data: undefined },
      width: w, height: h, rx: 0, ry: 0, border: 0, upper: 0, isParent: true, fill: scene.rootColor, color: scene.rootColor,
      opacity: scene.rootOpacity, decal: null, label: null, upperLabel: null,
    });

    /**
     * echarts' renderNode: reuse the old elements of a matched node, or make new ones.
     * @param {SceneTile} t @param {Group} parentGroup @param {string | null} parentKey
     */
    const renderNode = (t, parentGroup, parentKey) => {
      const prev = old.get(t.key) || null;
      const group = prev ? prev.group : new Group();
      const noOld = /** @param {Group | Rect} el */ el => {
        const pOld = parentKey != null ? lastBg.get(parentKey) : null;
        const pw = pOld ? pOld.width : 0, ph = pOld ? pOld.height : 0;
        if (el instanceof Group) lasts.set(el, parentKey != null ? { oldX: 0, oldY: ph } : {});
        else lasts.set(el, { ...(parentKey != null ? { oldShape: { x: pw, y: ph, width: 0, height: 0 } } : {}), fadein: true });
      };
      if (prev) lasts.set(group, { oldX: group.x, oldY: group.y }); else noOld(group);
      parentGroup.add(group);
      group.x = t.rx; group.y = t.ry;
      group.nodeWidth = t.width; group.nodeHeight = t.height;
      group.tile = t;
      group.willDelete = false;

      const bg = prev ? prev.bg : new Rect('bg');
      if (prev) lasts.set(bg, { oldShape: { ...bg.shape } }); else noOld(bg);
      lastBg.set(t.key, /** @type {Box} */ (lasts.get(bg)?.oldShape || { x: 0, y: 0, width: 0, height: 0 }));
      bg.z2 = t.depth * Z2_BASE + Z2_BG;
      bg.shape = { x: 0, y: 0, width: t.width, height: t.height };
      bg.fill = bg.shown = t.fill;
      bg.opacity = t.opacity;
      bg.label = t.isParent ? t.upperLabel : null;
      bg.tile = t;
      bg.willDelete = false;
      group.add(bg);

      /** @type {Rect | null} */
      let content = null;
      if (!t.isParent) {
        content = prev && prev.content ? prev.content : new Rect('content');
        if (prev && prev.content) lasts.set(content, { oldShape: { ...content.shape } }); else noOld(content);
        const cw = Math.max(t.width - 2 * t.border, 0), ch = Math.max(t.height - 2 * t.border, 0);
        content.z2 = t.depth * Z2_BASE + Z2_CONTENT;
        content.shape = { x: t.border, y: t.border, width: cw, height: ch };
        content.fill = content.shown = t.color;
        content.opacity = t.opacity;
        content.decal = t.decal;
        content.label = t.label;
        content.tile = t;
        content.willDelete = false;
        group.add(content);
      }
      // A leaf that became a parent: its content rect goes.
      if (prev && prev.content && !content) gone.push(prev.content);
      next.set(t.key, { group, bg, content });
      if (prev) old.delete(t.key);
      return group;
    };

    /**
     * echarts' dualTravel: old children in their order (matched ones updated
     * there), then the new ones added in layout order.
     * @param {SceneTile[]} newKids @param {string[]} oldKeys @param {Group} group @param {string} parentKey
     */
    const travel = (newKids, oldKeys, group, parentKey) => {
      const byKey = new Map(newKids.map(k => [k.key, k]));
      const done = new Set();
      for (const ok of oldKeys) {
        const t = byKey.get(ok);
        if (!t) continue;
        done.add(t);
        const g = renderNode(t, group, parentKey);
        travel(kids.get(t.key) || [], this.prevKids.get(t.key) || [], g, t.key);
      }
      for (const t of newKids) {
        if (done.has(t)) continue;
        const g = renderNode(t, group, parentKey);
        travel(kids.get(t.key) || [], [], g, t.key);
      }
    };

    const rootGroup = renderNode(root, this.root, null);
    travel(kids.get(null) || [], this.prevKids.get('') || [], rootGroup, '');

    // What is left of the last render goes: animated out, then removed.
    for (const rec of old.values()) for (const el of [rec.group, rec.bg, rec.content]) if (el) gone.push(el);
    for (const el of gone) el.willDelete = true;
    this.store = next;
    /** @type {Map<string | null, string[]>} */
    const order = new Map([['', (kids.get(null) || []).map(t => t.key)]]);
    for (const t of scene.tiles) order.set(t.key, (kids.get(t.key) || []).map(k => k.key));
    this.prevKids = order;
    this.updateZ();

    if (animating) this.animate(lasts, gone, duration);
    else {
      for (const t of this.tracks) if (!t.run.state) this.stopTrack(t);
      this.tracks = this.tracks.filter(t => !t.done);
      for (const el of gone) el.parent?.remove(el);
    }
    // echarts' updateStates: the old states back at once, then the pointer's, with their transition.
    for (const r of wasLit) if (!r.willDelete) this.toState(r, true, false);
    this.applyStates();
    // zrender's flush: every clip steps (a new one starts its clock here), then the paint.
    if (this.tracks.length) this.step(Date.now());
    this.paint();
    if (this.tracks.length || this.statesDirty) this.loop();
  }

  /* --------------------------------------------------------- animation */

  /** @param {Track} t */
  stopTrack(t) {
    if (t.done) return;
    t.done = true;
    if (--t.run.pending === 0) t.run.finish();
  }

  /**
   * echarts' _doAnimation, with zrender's animateTo: each element morphs
   * from where it was to where it goes; old ones shrink and fade.
   * @param {Map<Group | Rect, { oldX?: number, oldY?: number, oldShape?: Box, fadein?: boolean }>} lasts
   * @param {Array<Group | Rect>} gone @param {number} duration
   */
  animate(lasts, gone, duration) {
    /** @type {Run} */
    const run = { start: null, duration, ease: quinticInOut, tracks: [], pending: 0, finish: () => { for (const el of gone) el.parent?.remove(el); }, state: null };
    /**
     * @param {object} obj @param {Record<string, number>} target
     */
    const to = (obj, target) => {
      // A new morph stops the old one's tracks on the same keys, where they stand.
      for (const t of this.tracks) if (t.obj === obj && !t.done && t.key in target) this.stopTrack(t);
      for (const [key, value] of Object.entries(target)) {
        if (prop(obj, key) === value) continue;
        this.track(run, obj, key, value);
      }
    };
    for (const el of gone) {
      const parent = el.parent;
      if (!parent) continue;
      const tx = parent.willDelete ? 0 : parent.nodeWidth / 2;
      const ty = parent.willDelete ? 0 : parent.nodeHeight / 2;
      if (el instanceof Group) to(el, { x: tx, y: ty });
      else {
        to(el.shape, { x: tx, y: ty, width: 0, height: 0 });
        to(el, { opacity: 0 });
      }
    }
    for (const [el, last] of lasts) {
      if (el instanceof Group) {
        if (last.oldX == null || last.oldY == null) continue;
        const target = { x: el.x, y: el.y };
        el.x = last.oldX; el.y = last.oldY;
        to(el, target);
      } else {
        if (last.oldShape) {
          const target = { ...el.shape };
          el.shape = { ...last.oldShape };
          to(el.shape, target);
        }
        if (last.fadein) { el.opacity = 0; to(el, { opacity: 1 }); } else if (el.opacity !== 1) to(el, { opacity: 1 });
      }
    }
    this.tracks = this.tracks.filter(t => !t.done);
    if (!run.pending) run.finish();
  }

  /**
   * One track of a clip, from the value the property has now (zrender's
   * whenWithKeys): a colour when the value is a colour string.
   * @param {Run} run @param {object} obj @param {string} key @param {number | string} target
   */
  track(run, obj, key, target) {
    const now = prop(obj, key);
    const color = typeof target === 'string';
    const from = color ? parseColor(String(now)) : [Number(now)];
    const to = color ? parseColor(target) : [target];
    if (!from || !to) { Reflect.set(obj, key, target); return; }
    /** @type {Track} */
    const track = { obj, key, from, to, raw: target, color, run, done: false };
    run.tracks.push(track);
    run.pending++;
    this.tracks.push(track);
  }

  /** zrender's Clip.step and Track.step for every running track. @param {number} time */
  step(time) {
    /** @type {Run[]} */
    const finished = [];
    for (const t of this.tracks) {
      if (t.done) continue;
      const r = t.run;
      if (r.start == null) r.start = time;
      let percent = (time - r.start) / r.duration;
      if (percent < 0) percent = 0;
      percent = Math.min(percent, 1);
      const w = r.ease(percent);
      Reflect.set(t.obj, t.key, t.color ? rgbaString(t.from.map((f, i) => (t.to[i] - f) * w + f)) : (t.to[0] - t.from[0]) * w + t.from[0]);
      if (percent === 1) {
        t.done = true;
        if (--r.pending === 0) finished.push(r);
      }
    }
    this.tracks = this.tracks.filter(t => !t.done);
    for (const r of finished) r.finish();
  }

  /** zrender's frame: clips step, then echarts applies changed states, then the paint. */
  loop() {
    this.win.cancelAnimationFrame(this.raf);
    this.raf = this.win.requestAnimationFrame(() => {
      this.raf = 0;
      if (this.disposed) return;
      this.step(Date.now());
      this.applyStates();
      this.paint();
      if (this.tracks.length) this.loop();
    });
  }

  /* ------------------------------------------------------------- hover */

  /** Every rect in the chart, those still going included. */
  rects() {
    /** @type {Rect[]} */
    const out = [];
    /** @param {Group} g */
    const walk = g => { for (const c of g.children) if (c instanceof Group) walk(c); else out.push(c); };
    walk(this.root);
    return out;
  }

  /** echarts' applyChangedStates: each rect takes the state its hover flag asks for. */
  applyStates() {
    if (!this.statesDirty) return;
    this.statesDirty = false;
    for (const r of this.rects()) if (!r.willDelete && r.hoverFlag !== r.lifted) this.toState(r, r.hoverFlag, this.stateAnim);
  }

  /**
   * zrender's useStates / clearStates for one rect: into the emphasis state
   * (fill lifted, z2 + 10) or back to normal. With a transition, the style
   * fades from where it is (cubic out, 300 ms, clock from its first step),
   * stopping what ran on the same keys where it stands; without one it is
   * set at once and running tracks head for the new values instead.
   * @param {Rect} r @param {boolean} on @param {boolean} transition
   */
  toState(r, on, transition) {
    if (r.lifted === on) return;
    if (on && !r.normal) {
      // saveCurrentToNormalState: the style now, with running non-hover tracks' end values.
      /** @type {{ fill: string, opacity: number }} */
      const normal = { fill: r.shown, opacity: r.opacity };
      for (const t of this.tracks) {
        if (t.done || t.obj !== r || t.run.state === 'emphasis') continue;
        if (t.key === 'shown') normal.fill = String(t.raw);
        else if (t.key === 'opacity') normal.opacity = Number(t.raw);
      }
      r.normal = normal;
    }
    const normal = r.normal || { fill: r.shown, opacity: r.opacity };
    const target = { shown: on ? lift(normal.fill) : normal.fill, opacity: normal.opacity };
    r.lifted = on;
    if (!on) r.normal = null;
    if (!transition) {
      r.shown = target.shown;
      r.opacity = target.opacity;
      // zrender's __changeFinalValue: entering changes the fill's end; leaving, the whole style's.
      for (const t of this.tracks) {
        if (t.done || t.obj !== r) continue;
        if (t.key === 'shown') { t.raw = target.shown; t.to = parseColor(target.shown) || t.to; } else if (t.key === 'opacity' && !on) { t.raw = target.opacity; t.to = [target.opacity]; }
      }
      return;
    }
    for (const t of this.tracks) if (!t.done && t.obj === r && (t.key === 'shown' || t.key === 'opacity')) this.stopTrack(t);
    this.tracks = this.tracks.filter(t => !t.done);
    /** @type {Run} */
    const run = { start: null, duration: 300, ease: cubicOut, tracks: [], pending: 0, finish: () => {}, state: on ? 'emphasis' : 'normal' };
    if (r.shown !== target.shown) this.track(run, r, 'shown', target.shown);
    if (r.opacity !== target.opacity) this.track(run, r, 'opacity', target.opacity);
  }

  /* ------------------------------------------------------------- paint */

  /** @param {number} w @param {number} h */
  size(w, h) {
    this.width = w; this.height = h;
    const dpr = this.dpr();
    this.canvas.width = w * dpr;
    this.canvas.height = h * dpr;
    this.canvas.setCssProps({ '--purge-tm-w': `${w}px`, '--purge-tm-h': `${h}px` });
  }

  dpr() { return Math.max(this.win.devicePixelRatio || 1, 1); }

  /** echarts' updateZ: each label sits at the running maximum z2 of a depth-first walk, plus 2. */
  updateZ() {
    let max = -Infinity;
    /** @param {Group | Rect} el */
    const walk = el => {
      if (el instanceof Group) { for (const c of el.children) walk(c); return; }
      max = Math.max(el.z2, max);
      el.labelZ2 = max + 2;
    };
    walk(this.root);
  }

  /** zrender's display list: a depth-first walk (rect, its decal, its text), sorted by z2, stable. */
  collect() {
    /** @type {PaintItem[]} */
    const items = [];
    /** @param {Group} g @param {number} px @param {number} py */
    const walk = (g, px, py) => {
      const local = moves(g.x, g.y);
      const gx = local ? g.x + px : px, gy = local ? g.y + py : py;
      for (const c of g.children) {
        if (c instanceof Group) { walk(c, gx, gy); continue; }
        const z2 = c.z2 + (c.lifted ? Z2_LIFT : 0);
        const s = c.shape;
        items.push({ t: 'rect', z2, tr: [gx, gy], fill: c.shown, op: c.opacity, shape: [s.x, s.y, s.width, s.height], host: c });
        if (c.decal) {
          const pattern = this.pattern(c.decal);
          if (pattern) items.push({ t: 'path', z2, tr: [gx, gy], fill: pattern, op: c.opacity, shape: [s.x, s.y, s.width, s.height], host: c });
        }
        if (c.label) this.layoutLabel(c, gx, gy, items);
      }
    };
    walk(this.root, 0, 0);
    // Array.prototype.sort is stable: equal z2 keep the walk order, as zrender's timsort.
    items.sort((a, b) => a.z2 - b.z2);
    return items;
  }

  /**
   * zrender's updateInnerText and parsePlainText for one rect's label: its
   * box from the rect as it is now, then lines and positions.
   * @param {Rect} r @param {number} gx @param {number} gy @param {PaintItem[]} items
   */
  layoutLabel(r, gx, gy, items) {
    const l = /** @type {LabelSpec} */ (r.label);
    const z2 = r.labelZ2 + (r.lifted ? Z2_LIFT : 0);
    let x, y, width, height;
    /** @type {CanvasTextAlign} */
    let align;
    if (l.rect) {
      // Header label: a fixed box, at [0, '50%'], left, middle; no padding.
      x = l.rect.x + gx + 0;
      y = 0 + gy + 0.5 * l.rect.height;
      width = l.rect.width;
      height = l.rect.height;
      align = 'left';
    } else {
      // Centred label: the rect's bounding box, at its middle; 5 px padding.
      const s = r.shape;
      const bw = (s.x + s.width) - s.x, bh = (s.y + s.height) - s.y;
      x = (s.x + gx) + bw / 2;
      y = (s.y + gy) + bh / 2;
      width = Math.max(s.width - PAD - PAD, 0);
      height = Math.max(s.height - PAD - PAD, 0);
      align = 'center';
    }
    const lines = fitLines(l.text, width, height, l.font);
    const lh = lineHeight(l.font);
    let ty = 0 - (lines.length * lh) / 2;
    ty += lh / 2;
    /** @type {[number, number]} */
    const tr = moves(x, y) ? [x, y] : [0, 0];
    for (const line of lines) {
      items.push({ t: 'tspan', z2, tr, fill: l.color, op: l.opacity, text: line, font: l.font, align, x: 0, y: ty });
      ty += lh;
    }
  }

  /**
   * echarts' decal pattern: a small canvas tile with the symbol drawn on it,
   * rotated and scaled with the pattern's transform.
   * @param {DecalOption} d
   */
  pattern(d) {
    const dpr = this.dpr();
    const key = JSON.stringify([d, dpr]);
    if (this.patterns.has(key)) return this.patterns.get(key) || null;
    const dashX = (d.dashArrayX || [5, 5]).map(Math.ceil);
    const dashY = (d.dashArrayY || [5, 5]).map(Math.ceil);
    const blockX = dashX.reduce((a, b) => a + b, 0) * (dashX.length % 2 ? 2 : 1);
    const blockY = dashY.reduce((a, b) => a + b, 0) * (dashY.length % 2 ? 2 : 1);
    const pw = Math.max(1, Math.min(blockX, 512)), ph = Math.max(1, Math.min(blockY, 512));
    const tile = createEl('canvas');
    tile.width = pw * dpr;
    tile.height = ph * dpr;
    const ctx = tile.getContext('2d');
    /** @type {CanvasPattern | null} */
    let pattern = null;
    const main = this.canvas.getContext('2d');
    if (ctx && main) {
      ctx.clearRect(0, 0, tile.width, tile.height);
      ctx.fillStyle = d.color || 'rgba(0, 0, 0, 0.2)';
      let y = -blockY, yId = 0;
      while (y < ph) {
        if (yId % 2 === 0) {
          let x = 0, xId = 0;
          while (x < pw * 2) {
            if (xId % 2 === 0) {
              ctx.setTransform(1, 0, 0, 1, 0, 0);
              ctx.beginPath();
              ctx.rect(x * dpr, y * dpr, dashX[xId] * dpr, dashY[yId] * dpr);
              ctx.fill();
            }
            x += dashX[xId];
            xId = (xId + 1) % dashX.length;
            if (dashX.reduce((a, b) => a + b, 0) <= 0) break;
          }
        }
        y += dashY[yId];
        yId = (yId + 1) % dashY.length;
      }
      pattern = main.createPattern(tile, 'repeat');
      if (pattern && typeof DOMMatrix === 'function' && pattern.setTransform) {
        const m = new DOMMatrix();
        m.translateSelf(0, 0);
        m.rotateSelf(0, 0, (d.rotation || 0) * RADIAN_TO_DEGREE);
        m.scaleSelf(1 / dpr, 1 / dpr);
        pattern.setTransform(m);
      }
    }
    this.patterns.set(key, pattern);
    return pattern;
  }

  /** zrender's brush loop: clear, then each item with its transform, fill and opacity. */
  paint() {
    this.list = this.collect();
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const dpr = this.dpr();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    for (const i of this.list) {
      const tx = i.tr[0], ty = i.tr[1];
      ctx.setTransform(dpr, 0, 0, dpr, dpr * tx, dpr * ty);
      ctx.globalAlpha = Math.max(Math.min(i.op, 1), 0);
      ctx.fillStyle = i.fill;
      if (i.t !== 'tspan') {
        ctx.beginPath();
        ctx.rect(i.shape[0], i.shape[1], i.shape[2], i.shape[3]);
        ctx.fill();
      } else if (i.text) {
        ctx.font = i.font;
        ctx.textAlign = i.align;
        ctx.textBaseline = 'middle';
        ctx.fillText(i.text, i.x, i.y);
      }
    }
    ctx.globalAlpha = 1;
  }

  /* ------------------------------------------------------------ pointer */

  /**
   * The topmost rect under a point, as zrender's findHover found it: the
   * element it compares from one move to the next.
   * @param {number} x @param {number} y @returns {Rect | null}
   */
  hitRect(x, y) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const it = this.list[i];
      if (it.t !== 'rect') continue;
      const r = it.host;
      if (r.willDelete) continue;
      const px = x - it.tr[0], py = y - it.tr[1];
      const s = it.shape;
      if (px >= s[0] && px <= s[0] + s[2] && py >= s[1] && py <= s[1] + s[3]) return r;
    }
    return null;
  }

  /** The element that answers for a rect (echarts' high-down dispatcher): a parent's background, else the tile's group. @param {Rect} r */
  dispatcher(r) {
    return r.part === 'bg' && r.tile?.isParent ? r : (r.parent || r);
  }

  /** The dispatcher under a point. @param {number} x @param {number} y @returns {Group | Rect | null} */
  hit(x, y) {
    const r = this.hitRect(x, y);
    return r ? this.dispatcher(r) : null;
  }

  /** @param {Group | Rect} el @returns {Rect[]} */
  liftable(el) {
    if (el instanceof Rect) return [el];
    return el.children.filter(c => c instanceof Rect);
  }

  /** Still in the chart (zrender's __zr), not removed after a morph. @param {Rect} r */
  attached(r) {
    /** @type {Group | null} */
    let g = r.parent;
    while (g && g !== this.root) g = g.parent;
    return g === this.root;
  }

  /**
   * echarts' enterEmphasis / leaveEmphasis: flag the rects now; their states
   * change on the next frame. Elements keep their flags through a redraw.
   * @param {Group | Rect} el @param {boolean} on
   */
  flag(el, on) {
    for (const r of this.liftable(el)) r.hoverFlag = on;
    this.statesDirty = true;
    if (!this.raf) this.loop();
  }

  /**
   * The pointer on the canvas, as zrender's clientToLocal read it: offsetX
   * and offsetY. (clientX is whole pixels in Chrome, so clientX minus the
   * box can land a pixel off at a tile's edge.)
   * @param {MouseEvent} e
   */
  point(e) {
    return { x: e.offsetX, y: e.offsetY };
  }

  /** @param {Group | Rect} el @returns {TipParams | null} */
  paramsOf(el) {
    const t = el instanceof Rect ? el.tile : el.tile;
    return t ? t.params : null;
  }

  /** @param {MouseEvent} e */
  onMove(e) {
    const { x, y } = this.point(e);
    // zrender's Handler.mousemove: out of the last element and over the new one, when they differ.
    let last = this.hovered;
    if (last && !this.attached(last)) last = this.hitRect(this.hoveredAt.x, this.hoveredAt.y);
    const raw = this.hitRect(x, y);
    this.hovered = raw;
    this.hoveredAt = { x, y };
    this.canvas.toggleClass('is-hover', !!raw);
    if (last && raw !== last) this.flag(this.dispatcher(last), false);
    if (raw && raw !== last) this.flag(this.dispatcher(raw), true);
    const el = raw ? this.dispatcher(raw) : null;
    const params = el ? this.paramsOf(el) : null;
    const fmt = this.option?.tooltip?.formatter;
    const lines = params && fmt ? fmt(params) : null;
    if (!lines || !lines.length) { this.hideTip(); return; }
    this.showTip(lines, x, y);
  }

  /** zrender's Handler.mouseout: out of the last element, which it still remembers. */
  onLeave() {
    if (this.hovered) this.flag(this.dispatcher(this.hovered), false);
    this.canvas.removeClass('is-hover');
    this.hideTip();
  }

  /** @param {MouseEvent} e */
  onClick(e) {
    const { x, y } = this.point(e);
    const el = this.hit(x, y);
    const fn = this.handlers.click;
    const params = el ? this.paramsOf(el) : null;
    if (params && fn) fn(params);
  }

  /** @param {TipPart[][]} lines @param {number} x @param {number} y */
  showTip(lines, x, y) {
    this.win.clearTimeout(this.tipTimer);
    const fresh = !this.tip;
    const tip = this.tip || (this.tip = createDiv({ cls: 'purge-tip' }));
    tip.empty();
    lines.forEach((line, i) => {
      if (i) tip.createEl('br');
      for (const part of line) {
        const p = typeof part === 'string' ? { text: part } : part;
        if (p.bold) tip.createEl('b', { text: p.text });
        else if (p.muted) tip.createSpan({ cls: 'purge-tip-muted', text: p.text });
        else tip.appendText(p.text);
      }
    });
    // A new tooltip starts with its transitions off (echarts' starts display: none), so
    // measuring it below does not fix a first position for its transform to slide from.
    if (fresh) { tip.addClass('is-hidden', 'is-new'); this.host.appendChild(tip); }
    // Beside the pointer, flipped and kept inside the chart near an edge (echarts' confine).
    const W = this.host.clientWidth, H = this.host.clientHeight;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let left = x + tw + TIP_GAP + 2 > W ? x - tw - TIP_GAP : x + TIP_GAP;
    let top = y + th + TIP_GAP > H ? y - th - TIP_GAP : y + TIP_GAP;
    left = Math.max(Math.min(left + tw, W) - tw, 0);
    top = Math.max(Math.min(top + th, H) - th, 0);
    tip.setCssProps({ '--purge-tip-x': `${Math.round(left)}px`, '--purge-tip-y': `${Math.round(top)}px` });
    if (fresh) void tip.offsetWidth; // in place, then it only fades in
    tip.removeClass('is-hidden', 'is-new');
  }

  hideTip() {
    const tip = this.tip;
    if (!tip || tip.hasClass('is-hidden')) return;
    this.win.clearTimeout(this.tipTimer);
    this.tipTimer = this.win.setTimeout(() => tip.addClass('is-hidden'), 100);
  }
}
