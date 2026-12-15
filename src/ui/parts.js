/* Small pieces the screens share. Dynamic values reach CSS only as custom
   properties (vars()), never as inline styles. */

import { setIcon } from 'obsidian';
import { formatBytes } from '../core.js';
import { easeOut } from './model.js';
import { h, propsOf } from './dom.js';
import { Logo } from './Logo.js';

/** @typedef {import('./dom.js').ChildArg} ChildArg */

/** @param {number} n @param {string} w */
export function plural(n, w) { return `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`; }

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A style object holding only CSS custom properties (keys start with --). @param {Record<string, string | number | null | undefined>} obj */
export function vars(obj) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const [k, v] of Object.entries(obj)) if (k.startsWith('--') && v != null) out[k] = String(v);
  return out;
}

/** The icon each span shows now, so a redraw only redraws it when the name changes. @type {WeakMap<Element, string>} */
const drawn = new WeakMap();

/** @param {Element} el */
function drawIcon(el) {
  const name = propsOf(el).$name;
  if (typeof name !== 'string' || drawn.get(el) === name || !(el instanceof HTMLElement)) return;
  drawn.set(el, name);
  el.empty();
  setIcon(el, name);
}

/** A lucide icon through Obsidian's setIcon (names checked against the bundled set). @param {{ name: string, className?: string }} props */
export function Icon({ name, className = '' }) {
  return h('span', { class: `purge-icon ${className}`, 'aria-hidden': 'true', $name: name, $keep: true, $mount: drawIcon, $update: drawIcon });
}

/**
 * Hosts one of the view's long-lived chart containers. The container moves
 * between redraws instead of being rebuilt, so the chart animates changes.
 * @param {{ host: HTMLElement }} props
 */
export function ChartHost({ host }) {
  return h('div', { class: 'purge-chart-slot' }, host);
}

/** Checkbox whose indeterminate state follows a prop. @param {import('./dom.js').Props & { indeterminate?: boolean, className?: string }} props */
export function CheckBox({ indeterminate = false, className = '', ...rest }) {
  return h('input', { type: 'checkbox', class: className, ...rest, indeterminate });
}

/** The moving glow and rising sparks behind the dark panels. Decoration only. */
export function Sky() {
  return [
    h('div', { class: 'purge-aurora', 'aria-hidden': 'true' }, h('i', { class: 'purge-aurora-a' }), h('i', { class: 'purge-aurora-b' })),
    h('div', { class: 'purge-sparks', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i'), h('i'), h('i')),
  ];
}

/** The top line of a dark panel: the small mark and name, plus whatever goes right. @param {...ChildArg} children */
export function Brand(...children) {
  return h('div', { class: 'purge-topline' },
    h('span', { class: 'purge-brand' }, Logo({ size: 'sm' }), 'Purge'),
    h('span', { class: 'purge-topline-right' }, ...children));
}

/**
 * A byte count that counts up to its value (straight to it under reduced
 * motion). It is a text node of its own, animated in place; the screen that
 * shows it stops it when it goes (stop()).
 */
export class CountUp {
  /** @param {number} [ms] */
  constructor(ms = 1200) {
    this.ms = ms;
    this.node = activeDocument.createTextNode('');
    /** @type {number | null} */
    this.shown = null;
    /** @type {number | null} */
    this.target = null;
    this.raf = 0;
    this.done = 0;
    /** @type {Window | null} */
    this.win = null;
  }

  /** Aim at `value`; returns the text node to place. @param {number} value */
  set(value) {
    if (this.shown === null) this.show(reducedMotion() ? value : 0);
    if (value === this.target) return this.node;
    this.target = value;
    this.stop();
    if (reducedMotion()) { this.show(value); return this.node; }
    const win = activeWindow;
    const start = win.performance.now();
    const a = this.shown ?? 0;
    /** @param {number} now */
    const step = now => {
      this.show(a + (value - a) * easeOut((now - start) / this.ms));
      if (now - start < this.ms) this.raf = win.requestAnimationFrame(step);
    };
    this.raf = win.requestAnimationFrame(step);
    // Frames stop while the window is hidden; land on the real number anyway.
    this.done = win.setTimeout(() => this.show(value), this.ms + 60);
    this.win = win;
    return this.node;
  }

  /** @param {number} v */
  show(v) {
    this.shown = v;
    const text = formatBytes(Math.round(v));
    if (this.node.data !== text) this.node.data = text;
  }

  stop() {
    const win = this.win || activeWindow;
    win.cancelAnimationFrame(this.raf);
    win.clearTimeout(this.done);
    this.raf = 0; this.done = 0;
  }
}
