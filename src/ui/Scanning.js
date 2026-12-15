/* Scanning: live file count, bytes, time and the folder being read. The
   scanner can't know the total ahead, so the bars say "busy", not percent. */

import { formatBytes } from '../core.js';
import { tailPath } from './model.js';
import { tilde } from '../platform.js';
import { h } from './dom.js';
import { Logo } from './Logo.js';
import { Sky } from './parts.js';

const BARS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** Each scanning screen's clock. @type {WeakMap<Element, number>} */
const clocks = new WeakMap();

/**
 * @typedef {{ now: number, said: string, ticks: number }} ScanState
 * @typedef {{ scanning: { label: string, started: number } | null, progress: { files: number, bytes: number, current: string | null } | null,
 *   render(): void, stopScan(): void }} ScanView
 */

/** @param {number} secs */
function elapsed(secs) {
  if (secs < 60) return `${secs} s`;
  return `${Math.floor(secs / 60)} min ${secs % 60} s`;
}

/**
 * `state` is this screen's own: { now, said, ticks }, fresh each time it
 * appears. A clock ticks every 500 ms while it shows; screen readers hear
 * the count every 10 s, not every tick.
 * @param {{ view: ScanView, state: ScanState }} props
 */
export function Scanning({ view, state }) {
  const s = view.scanning;
  const p = view.progress || { files: 0, bytes: 0, current: '' };
  const tick = () => {
    state.now = Date.now();
    if (++state.ticks % 20 === 0) state.said = `${(view.progress?.files || 0).toLocaleString('en-US')} files counted so far.`;
    view.render();
  };
  /** @param {Element} el */
  const start = el => { clocks.set(el, window.setInterval(tick, 500)); };
  /** @param {Element} el */
  const stop = el => window.clearInterval(clocks.get(el));
  const secs = Math.max(0, Math.floor((state.now - (s?.started || state.now)) / 1000));

  return h('section', { class: 'purge-screen purge-scan purge-panel', 'aria-labelledby': 'purge-t-scan', $mount: start, $unmount: stop },
    Sky(),
    h('div', { class: 'purge-scan-in' },
      Logo({ size: 'lg' }),
      h('h1', { id: 'purge-t-scan', 'data-screen-title': true, tabIndex: -1 }, 'Scanning ', s?.label),
      h('div', { class: 'purge-count', 'aria-hidden': 'true' }, p.files.toLocaleString('en-US')),
      h('div', { class: 'purge-count-l', 'aria-hidden': 'true' }, 'files counted'),
      h('p', { class: 'purge-sr', role: 'status' }, state.said),
      h('div', { class: 'purge-wave', 'aria-hidden': 'true' }, BARS.map(n => h('i', { key: n, class: `purge-n${n}` }))),
      h('div', { class: 'purge-chips', 'aria-hidden': 'true' },
        h('span', { class: 'purge-chip' }, h('b', null, formatBytes(p.bytes)), ' scanned'),
        h('span', { class: 'purge-chip' }, h('b', null, elapsed(secs)), ' elapsed')),
      h('div', { class: 'purge-pathpill', title: p.current ? tilde(p.current) : undefined },
        p.current ? `Now in ${tailPath(tilde(p.current))}` : 'Starting'),
      h('button', { type: 'button', class: 'purge-btn purge-btn-glass', onClick: () => view.stopScan() }, 'Stop')));
}

/** @returns {ScanState} */
export function scanState() { return { now: Date.now(), said: 'Scan started.', ticks: 0 }; }
