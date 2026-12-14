/* Draws a treemap option (src/charts.js) as SVG in a host element: tiles,
   header bands, labels, the hatch on "Not scanned", hover highlight and a
   tooltip that follows the pointer. It keeps the look and motion of the
   echarts treemap Purge used up to 0.2.5:
   - layout from src/treemap.js (the same squarified rules);
   - labels centred in a tile, 12px, cut with "..." to fit, lines that don't
     fit dropped; header labels left, 600 weight;
   - on an update, tiles morph from where they were to where they go (FLIP
     with the Web Animations API): matched tiles move and resize, new ones
     grow in from their parent's old corner and fade in, old ones shrink and
     fade out. Over the series' animationDurationUpdate (900 ms unless set,
     the echarts treemap default), quintic in-out easing (what it used). No animation with `animation: false`
     or on the first draw and on resize.
   The API is the slice of echarts' the view used: setOption, resize,
   on/off('click'), dispose, isDisposed.
   The animation rules follow Apache ECharts 6.1.0 TreemapView (Apache-2.0);
   truncate(), quinticInOut() and lift() follow zrender 6.1.0 (BSD-3-Clause).
   Licences in THIRD-PARTY-NOTICES.md. */

import { layoutTree } from './treemap.js';

const PAD = 5;            // label padding inside a tile
const FONT = 'sans-serif';
const TIP_GAP = 20;       // tooltip distance from the pointer

const get = (o, p) => p.reduce((a, k) => (a == null ? a : a[k]), o);

/** quinticInOut, as zrender's easing. */
export function quinticInOut(k) {
  let x = k * 2;
  if (x < 1) return 0.5 * x ** 5;
  x -= 2;
  return 0.5 * (x * x ** 4 + 2);
}

/** A CSS linear() easing that traces quinticInOut. */
export const QUINTIC = `linear(${Array.from({ length: 41 }, (_, i) => `${+quinticInOut(i / 40).toFixed(5)} ${+(i * 2.5).toFixed(2)}%`).join(', ')})`;
const QUINTIC_FALLBACK = 'cubic-bezier(0.83, 0, 0.17, 1)';

/** zrender's liftColor: each channel × 1.1, for the hover highlight. */
export function lift(color) {
  const c = parseColor(color);
  if (!c) return color;
  const ch = v => Math.min(255, Math.floor(v * 1.1));
  return `rgba(${ch(c[0])},${ch(c[1])},${ch(c[2])},${c[3]})`;
}

function parseColor(color) {
  const v = String(color || '').trim();
  let m = v.match(/^#([0-9a-f]{6})$/i);
  if (m) return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16)).concat(1);
  m = v.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
  if (m) return [m[1], m[2], m[3]].map(x => parseInt(x + x, 16)).concat(1);
  m = v.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?/i);
  if (!m) return null;
  const a = m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  return [+m[1], +m[2], +m[3], a];
}

/* --------------------------------------------------------------- text */

let ctx = null;
const widths = new Map();
/** Text width in px: canvas measureText where there is a canvas, else an estimate. */
function measure(text, font) {
  const k = font + '\u0000' + text;
  let w = widths.get(k);
  if (w != null) return w;
  if (ctx === null) {
    try { ctx = createEl('canvas').getContext('2d') || false; } catch { ctx = false; }
  }
  if (ctx) { ctx.font = font; w = ctx.measureText(text).width; } else w = text.length * 6.6;
  if (widths.size > 5000) widths.clear();
  widths.set(k, w);
  return w;
}

/** A label's line height, as zrender takes it: the width of a wide character. */
export function lineHeight(font, measureFn = measure) { return measureFn('国', font); }

/** How far below the middle of a line its alphabetic baseline sits (canvas textBaseline 'middle', drawn in SVG). */
function baselineDrop(font) {
  const k = `${font}\u0000|base`;
  let d = widths.get(k);
  if (d != null) return d;
  if (ctx === null) measure('a', font);
  d = 0.315 * parseFloat(fontSize(font));
  if (ctx) {
    ctx.font = font;
    ctx.textBaseline = 'middle';
    const m = ctx.measureText('a');
    if (Number.isFinite(m.alphabeticBaseline)) d = -m.alphabeticBaseline;
    ctx.textBaseline = 'alphabetic';
  }
  widths.set(k, d);
  return d;
}

/** One line cut to `width` the way zrender's truncateText does it ("..." and at least two characters). */
export function truncate(text, width, font, minChar = 2, measureFn = measure) {
  const container = Math.max(0, width - 1);
  if (!container) return '';
  const asc = measureFn('a', font), cn = measureFn('国', font);
  const charWidth = code => (code <= 127 ? measureFn(String.fromCharCode(code), font) : cn);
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

/** The lines of a label that fit a box: each cut to the width, the ones past the height dropped. */
export function fitLines(text, width, height, font, measureFn = measure) {
  if (!(width > 0) || !(height > 0)) return [];
  const all = String(text).split('\n');
  const lh = lineHeight(font, measureFn);
  const lines = all.length * lh > height ? all.slice(0, Math.floor(height / lh)) : all;
  return lines.map(l => truncate(l, width, font, 2, measureFn));
}

/* ------------------------------------------------------------- layout */

/**
 * Lay out an option's single treemap series in a width × height box:
 * every tile with its look resolved (item, then its level, then the series,
 * as echarts resolves them). Pure, so the tests can call it.
 */
export function buildScene(option, width, height) {
  const s = option.series[0];
  const levels = s.levels || [];
  const pick = (item, depth, path, dflt) => get(item, path) ?? get(levels[depth] || {}, path) ?? get(s, path) ?? dflt;
  const style = (node, depth) => ({
    borderWidth: pick(node, depth, ['itemStyle', 'borderWidth'], 0),
    gapWidth: pick(node, depth, ['itemStyle', 'gapWidth'], 0),
    upperHeight: pick(node, depth, ['upperLabel', 'show'], false) ? pick(node, depth, ['upperLabel', 'height'], 20) : 0,
  });
  const tiles = layoutTree({ children: s.data || [] }, { x: 0, y: 0, width, height }, { style, leafDepth: s.leafDepth ?? null });
  const rootColor = get(levels[0] || {}, ['itemStyle', 'borderColor']) ?? get(s, ['itemStyle', 'borderColor']) ?? '#fff';
  const byKey = new Map();
  const valueOf = n => (n.value != null ? n.value : (n.children || []).reduce((a, c) => a + valueOf(c), 0));
  const out = [];
  for (const t of tiles) {
    const n = t.node, d = t.depth;
    const parent = t.parentKey != null ? byKey.get(t.parentKey) : null;
    const color = get(n, ['itemStyle', 'color']) ?? (parent ? parent.color : null) ?? '#5a6a81';
    const opacity = pick(n, d, ['itemStyle', 'opacity'], 1);
    const p = { name: n.name ?? '', value: valueOf(n), data: n };
    const tile = {
      key: t.key, parentKey: t.parentKey, depth: d, node: n, params: p,
      x: t.x, y: t.y, width: t.width, height: t.height,
      rx: t.x - (parent ? parent.x : 0), ry: t.y - (parent ? parent.y : 0),
      border: t.border, upper: t.upper, isParent: t.isParent,
      fill: pick(n, d, ['itemStyle', 'borderColor'], '#fff'), color, opacity,
      decal: get(n, ['itemStyle', 'decal']) || null, label: null, upperLabel: null,
    };
    if (t.isParent) {
      if (t.upper > 0) {
        const font = fontOf(pick(n, d, ['upperLabel', 'fontWeight'], null), pick(n, d, ['upperLabel', 'fontSize'], 12));
        const fmt = pick(n, d, ['upperLabel', 'formatter'], null);
        const text = fmt ? fmt(p) : p.name;
        const w = t.width - 2 * t.border;
        tile.upperLabel = { text: truncate(text, w, font), font, color: pick(n, d, ['upperLabel', 'color'], '#fff'), x: t.border, y: t.upper / 2 };
      }
    } else if (pick(n, d, ['label', 'show'], true) !== false) {
      const font = fontOf(pick(n, d, ['label', 'fontWeight'], null), pick(n, d, ['label', 'fontSize'], 12));
      const fmt = pick(n, d, ['label', 'formatter'], null);
      const cw = Math.max(t.width - 2 * t.border, 0), ch = Math.max(t.height - 2 * t.border, 0);
      const lines = fitLines(fmt ? fmt(p) : p.name, cw - 2 * PAD, ch - 2 * PAD, font);
      if (lines.length) tile.label = { lines, font, color: pick(n, d, ['label', 'color'], '#fff'), cx: t.border + cw / 2, cy: t.border + ch / 2 };
    }
    byKey.set(t.key, tile);
    out.push(tile);
  }
  return { tiles: out, rootColor, width, height, total: (s.data || []).reduce((a, c) => a + valueOf(c), 0) };
}

/* ------------------------------------------------------------- drawing */

/** The geometry a tile's parts have: group offset, background, content. */
function geometry(t) {
  const cw = Math.max(t.width - 2 * t.border, 0), ch = Math.max(t.height - 2 * t.border, 0);
  return {
    g: { x: t.rx, y: t.ry },
    bg: { x: 0, y: 0, w: t.width, h: t.height },
    content: t.isParent ? null : { x: t.border, y: t.border, w: cw, h: ch },
    label: t.label ? { x: t.label.cx, y: t.label.cy } : null,
  };
}

let charts = 0;

export class TreemapChart {
  constructor(host) {
    this.host = host;
    this.id = `purge-tm-${++charts}`;
    this.handlers = {};
    this.option = null;
    this.scene = null;
    this.nodes = new Map();   // key -> { tile, g, bg, content, label, geo }
    this.anims = [];
    this.leaving = [];
    this.disposed = false;
    this.hover = null;
    this.tip = null;
    this.tipTimer = 0;
    this.svg = createSvg('svg', { cls: 'purge-tm', attr: { width: '100%', height: '100%', focusable: 'false', 'aria-hidden': 'true' } });
    host.appendChild(this.svg);
    this.svg.onpointermove = e => this.onMove(e);
    this.svg.onpointerleave = () => this.onLeave();
    this.svg.onclick = e => this.onClick(e);
  }

  isDisposed() { return this.disposed; }

  on(type, fn) { this.handlers[type] = fn; }
  off(type) { delete this.handlers[type]; }

  setOption(option) {
    if (this.disposed) return;
    const first = !this.option;
    this.option = option;
    this.draw(!first && option.animation !== false);
  }

  resize() { if (this.option && !this.disposed) this.draw(false); }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    const win = this.host.win || activeWindow;
    win.clearTimeout(this.tipTimer);
    this.svg.onpointermove = this.svg.onpointerleave = this.svg.onclick = null;
    this.svg.remove();
    if (this.tip) this.tip.remove();
    this.nodes.clear();
  }

  /** Stop every running morph where it stands; return each tile's geometry at this moment. */
  stop() {
    const now = {};
    for (const a of this.anims) {
      try { a.cancel(); } catch { /* already gone */ }
    }
    this.anims = [];
    for (const el of this.leaving) el.remove();
    this.leaving = [];
    for (const [key, rec] of this.nodes) now[key] = rec.live ? rec.live() : rec.geo;
    return now;
  }

  draw(animate) {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    // Read from the series, as echarts' treemap did: its 900 ms default outranks the option's top level.
    const duration = animate ? (this.option.series[0].animationDurationUpdate ?? 900) : 0;
    const crowded = n => n > 2000; // echarts' animationThreshold: past 2000 tiles it never animated
    const was = this.nodes;
    const before = this.stop();
    const oldRoot = this.scene ? { w: this.scene.width, h: this.scene.height } : null;
    const scene = this.scene = buildScene(this.option, w, h);
    this.svg.empty();
    this.svg.setAttr('viewBox', `0 0 ${w} ${h}`);
    const defs = this.svg.createSvg('defs');
    const root = this.svg.createSvg('g', { cls: 'purge-tm-root' });
    const rootBg = root.createSvg('rect', { cls: 'purge-tm-node purge-tm-bg', attr: { x: 0, y: 0, width: w, height: h, fill: scene.rootColor } });
    rootBg.__tile = { key: null, params: { name: '', value: scene.total, data: undefined }, fill: scene.rootColor, isRoot: true };
    const groups = new Map([[null, root]]);
    const next = new Map();
    let decals = 0;
    for (const t of scene.tiles) {
      const parent = groups.get(t.parentKey) || root;
      const geo = geometry(t);
      const g = parent.createSvg('g', { cls: 'purge-tm-node', attr: { transform: `translate(${geo.g.x} ${geo.g.y})` } });
      g.__tile = t;
      const bg = g.createSvg('rect', { cls: 'purge-tm-bg', attr: { x: 0, y: 0, width: geo.bg.w, height: geo.bg.h, fill: t.fill } });
      let content = null, hatch = null, label = null;
      if (geo.content) {
        content = g.createSvg('rect', { cls: 'purge-tm-fill', attr: { x: geo.content.x, y: geo.content.y, width: geo.content.w, height: geo.content.h, fill: t.color } });
        if (t.opacity !== 1) content.setAttr('fill-opacity', String(t.opacity));
        if (t.decal) {
          const id = `${this.id}-p${decals++}`;
          const d = t.decal;
          const gapY = (d.dashArrayY || [3, 5]);
          const period = gapY[0] + gapY[1];
          const pat = defs.createSvg('pattern', { attr: { id, width: 1, height: period, patternUnits: 'userSpaceOnUse', patternTransform: `rotate(${((d.rotation || 0) * 180) / Math.PI})` } });
          const c = parseColor(d.color) || [0, 0, 0, 1];
          pat.createSvg('rect', { attr: { x: 0, y: 0, width: 2, height: gapY[0], fill: `rgb(${c[0]},${c[1]},${c[2]})`, 'fill-opacity': String(c[3]) } });
          hatch = g.createSvg('rect', { cls: 'purge-tm-hatch', attr: { x: geo.content.x, y: geo.content.y, width: geo.content.w, height: geo.content.h, fill: `url(#${id})` } });
        }
      }
      if (t.upperLabel) {
        const u = t.upperLabel;
        g.createSvg('text', { cls: 'purge-tm-upper', text: u.text, attr: { x: u.x, y: u.y + baselineDrop(u.font), fill: u.color, 'font-size': fontSize(u.font), 'font-weight': fontWeight(u.font), 'font-family': FONT, 'text-anchor': 'start' } });
      }
      if (t.label) {
        const l = t.label;
        label = g.createSvg('g', { cls: 'purge-tm-label', attr: { transform: `translate(${l.cx} ${l.cy})` } });
        const n = l.lines.length, lh = lineHeight(l.font), drop = baselineDrop(l.font);
        l.lines.forEach((line, i) => {
          label.createSvg('text', { text: line, attr: { x: 0, y: (i - (n - 1) / 2) * lh + drop, fill: l.color, 'font-size': fontSize(l.font), 'font-weight': fontWeight(l.font), 'font-family': FONT, 'text-anchor': 'middle' } });
        });
        if (t.opacity !== 1) label.setAttr('opacity', String(Math.max(t.opacity, 0)));
      }
      groups.set(t.key, g);
      next.set(t.key, { tile: t, g, bg, content, hatch, label, geo });
    }
    this.nodes = next;
    // The tile under the pointer stays lit through a redraw (a resize, a new option), as it did in echarts.
    if (this.hover) {
      const key = this.hover.__tile.key;
      this.hover = null;
      this.setHover(key === null ? rootBg : next.get(key)?.g || null);
    }
    if (duration > 0 && oldRoot && !crowded(scene.tiles.length)) this.morph(was, before, next, groups, oldRoot, duration);
  }

  /** Animate from the old tiles (`before`, measured mid-flight if need be) to the new. */
  morph(was, before, next, groups, oldRoot, duration) {
    const win = this.host.win || activeWindow;
    if (win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (typeof this.svg.animate !== 'function') return;
    const t0 = win.performance.now();
    const ease = k => quinticInOut(Math.min(1, Math.max(0, (win.performance.now() - t0) / duration)));
    const run = (el, frames) => {
      if (!el) return;
      let a = null;
      try { a = el.animate(frames, { duration, easing: QUINTIC }); } catch {
        try { a = el.animate(frames, { duration, easing: QUINTIC_FALLBACK }); } catch { /* no animation, the end state stands */ }
      }
      if (a) {
        // A morph cut short by the next one rejects `finished`; that is expected, not an error.
        if (a.finished && typeof a.finished.catch === 'function') a.finished.catch(() => {});
        this.anims.push(a);
      }
    };
    const tr = (x, y) => `translate(${x}px, ${y}px)`;
    const box = b => ({ x: `${b.x}px`, y: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
    const mixG = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
    const mixB = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, w: a.w + (b.w - a.w) * k, h: a.h + (b.h - a.h) * k });
    // The parent's old size, for tiles that grow in: the root's, or a matched parent's.
    const oldSize = key => {
      if (key == null) return { w: oldRoot.w, h: oldRoot.h };
      const o = before[key];
      return o && next.has(key) && was.has(key) ? { w: o.bg.w, h: o.bg.h } : { w: 0, h: 0 };
    };
    for (const [key, rec] of next) {
      const old = was.has(key) ? before[key] : null;
      const geo = rec.geo;
      let from;
      if (old) {
        from = { g: old.g, bg: old.bg, content: old.content, label: old.label };
      } else {
        const p = oldSize(rec.tile.parentKey);
        from = { g: { x: 0, y: p.h }, bg: { x: p.w, y: p.h, w: 0, h: 0 }, content: { x: p.w, y: p.h, w: 0, h: 0 }, label: { x: p.w, y: p.h } };
      }
      const fresh = !old;
      if (from.g.x !== geo.g.x || from.g.y !== geo.g.y) run(rec.g, [{ transform: tr(from.g.x, from.g.y) }, { transform: tr(geo.g.x, geo.g.y) }]);
      run(rec.bg, fresh ? [{ ...box(from.bg), opacity: 0 }, { ...box(geo.bg), opacity: 1 }] : [box(from.bg), box(geo.bg)]);
      if (geo.content) {
        const po = oldSize(rec.tile.parentKey);
        const fc = from.content || { x: po.w, y: po.h, w: 0, h: 0 };
        const grow = fresh || !from.content;
        run(rec.content, grow ? [{ ...box(fc), opacity: 0 }, { ...box(geo.content), opacity: 1 }] : [box(fc), box(geo.content)]);
        run(rec.hatch, grow ? [{ ...box(fc), opacity: 0 }, { ...box(geo.content), opacity: 1 }] : [box(fc), box(geo.content)]);
      }
      if (geo.label) {
        const fl = from.label || { x: geo.label.x, y: geo.label.y };
        const target = rec.tile.opacity !== 1 ? Math.max(rec.tile.opacity, 0) : 1;
        run(rec.label, fresh || !from.label ? [{ transform: tr(fl.x, fl.y), opacity: 0 }, { transform: tr(geo.label.x, geo.label.y), opacity: target }] : [{ transform: tr(fl.x, fl.y) }, { transform: tr(geo.label.x, geo.label.y) }]);
      }
      rec.live = () => {
        const k = ease();
        return {
          g: mixG(from.g, geo.g, k), bg: mixB(from.bg, geo.bg, k),
          content: geo.content ? mixB(from.content || geo.content, geo.content, k) : null,
          label: geo.label ? mixG(from.label || geo.label, geo.label, k) : null,
        };
      };
    }
    // Tiles that went: shrink and fade where they were, then go.
    for (const [key, rec] of was) {
      const stays = next.has(key);
      const o = before[key];
      if (!o) continue;
      if (stays) {
        // A tile that turned into a parent loses its content rect: shrink it to the middle.
        const nrec = next.get(key);
        if (rec.content && !nrec.geo.content && o.content) this.leave(nrec.g, rec.content, o.content, { x: nrec.geo.bg.w / 2, y: nrec.geo.bg.h / 2, w: 0, h: 0 }, run, box);
        continue;
      }
      if (rec.tile.parentKey != null && !next.has(rec.tile.parentKey) && was.has(rec.tile.parentKey)) continue; // goes with its parent
      const parentG = groups.get(rec.tile.parentKey) || groups.get(null);
      const pg = rec.tile.parentKey == null ? { w: this.scene.width, h: this.scene.height } : next.get(rec.tile.parentKey).geo.bg;
      const pw = pg.w ?? pg.width, ph = pg.h ?? pg.height;
      const ghost = rec.g;
      ghost.setAttr('pointer-events', 'none');
      parentG.appendChild(ghost);
      this.leaving.push(ghost);
      ghost.setAttr('transform', `translate(${o.g.x} ${o.g.y})`);
      run(ghost, [{ transform: tr(o.g.x, o.g.y) }, { transform: tr(pw / 2, ph / 2) }]);
      this.fadeOut(ghost, run, box, before);
    }
    const end = this.anims[this.anims.length - 1];
    if (end) {
      const leaving = this.leaving;
      end.onfinish = () => {
        for (const el of leaving) el.remove();
        for (const rec of this.nodes.values()) delete rec.live;
      };
    }
  }

  /** Shrink one old rect to `to` and fade it, inside `g`. */
  leave(g, el, from, to, run, box) {
    el.setAttr('pointer-events', 'none');
    g.appendChild(el);
    this.leaving.push(el);
    run(el, [{ ...box(from), opacity: 1 }, { ...box(to), opacity: 0 }]);
  }

  /** Everything in a leaving group shrinks to its group's corner and fades. */
  fadeOut(ghost, run, box, before) {
    for (const el of ghost.querySelectorAll('rect')) {
      const from = { x: +el.getAttribute('x'), y: +el.getAttribute('y'), w: +el.getAttribute('width'), h: +el.getAttribute('height') };
      run(el, [{ ...box(from), opacity: 1 }, { ...box({ x: 0, y: 0, w: 0, h: 0 }), opacity: 0 }]);
    }
    for (const el of ghost.querySelectorAll('text')) run(el, [{ opacity: 1 }, { opacity: 0 }]);
    for (const g of ghost.querySelectorAll('g.purge-tm-node')) {
      const t = g.__tile;
      const o = t && before[t.key];
      if (o) run(g, [{ transform: `translate(${o.g.x}px, ${o.g.y}px)` }, { transform: 'translate(0px, 0px)' }]);
    }
  }

  /* ------------------------------------------------------------ pointer */

  tileAt(target) {
    let el = target;
    while (el && el !== this.svg) {
      if (el.__tile) return el;
      el = el.parentNode;
    }
    return null;
  }

  setHover(el) {
    if (this.hover === el) return;
    if (this.hover) {
      for (const r of this.hoverRects(this.hover)) r.setAttr('fill', r.__fill);
    }
    this.hover = el;
    if (el) {
      for (const r of this.hoverRects(el)) {
        r.__fill = r.getAttribute('fill');
        r.setAttr('fill', lift(r.__fill));
      }
    }
  }

  /** What lights up on hover: a leaf's background and fill, a parent's background (its header and border). */
  hoverRects(el) {
    if (el.tagName.toLowerCase() === 'rect') return [el];
    return [...el.children].filter(c => c.tagName.toLowerCase() === 'rect' && !c.classList.contains('purge-tm-hatch'));
  }

  onMove(e) {
    const el = this.tileAt(e.target);
    this.setHover(el);
    if (!el) { this.hideTip(); return; }
    const fmt = get(this.option, ['tooltip', 'formatter']);
    const lines = fmt ? fmt(el.__tile.params) : null;
    if (!lines || !lines.length) { this.hideTip(); return; }
    const r = this.svg.getBoundingClientRect();
    this.showTip(lines, e.clientX - r.left, e.clientY - r.top);
  }

  onLeave() {
    this.setHover(null);
    this.hideTip();
  }

  onClick(e) {
    const el = this.tileAt(e.target);
    const fn = this.handlers.click;
    if (el && fn) fn(el.__tile.params);
  }

  showTip(lines, x, y) {
    const win = this.host.win || activeWindow;
    win.clearTimeout(this.tipTimer);
    const fresh = !this.tip;
    if (fresh) this.tip = createDiv({ cls: 'purge-tip' });
    const tip = this.tip;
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
    if (fresh) { tip.addClass('is-hidden'); this.host.appendChild(tip); }
    // Beside the pointer, flipped and kept inside the chart near an edge (echarts' confine).
    const W = this.host.clientWidth, H = this.host.clientHeight;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let left = x + tw + TIP_GAP + 2 > W ? x - tw - TIP_GAP : x + TIP_GAP;
    let top = y + th + TIP_GAP > H ? y - th - TIP_GAP : y + TIP_GAP;
    left = Math.max(Math.min(left + tw, W) - tw, 0);
    top = Math.max(Math.min(top + th, H) - th, 0);
    tip.setCssProps({ '--purge-tip-x': `${Math.round(left)}px`, '--purge-tip-y': `${Math.round(top)}px` });
    if (fresh) void tip.offsetWidth; // place it before it fades in, so it doesn't slide from the corner
    tip.removeClass('is-hidden');
  }

  hideTip() {
    if (!this.tip || this.tip.hasClass('is-hidden')) return;
    const win = this.host.win || activeWindow;
    win.clearTimeout(this.tipTimer);
    this.tipTimer = win.setTimeout(() => { if (this.tip) this.tip.addClass('is-hidden'); }, 100);
  }
}

/** A CSS font as zrender builds it: "[weight ]size family". */
function fontOf(weight, size) { return `${weight && weight !== 'normal' ? `${weight} ` : ''}${size}px ${FONT}`; }
function fontSize(font) { const m = font.match(/(\d+(?:\.\d+)?)px/); return m ? m[1] : '12'; }
function fontWeight(font) { const w = font.split(' ')[0]; return /px$/.test(w) ? 'normal' : w; }
