/* Splash, first run only: the mark sweeps in, then the onboarding screen
   follows on its own (or straight away with Get started). */

import { WORDS } from '../platform.js';
import { h } from './dom.js';
import { Logo } from './Logo.js';
import { Sky, reducedMotion } from './parts.js';

/** Each splash screen's timer. @type {WeakMap<Element, number>} */
const timers = new WeakMap();

/** @param {{ view: { dismissSplash(): void } }} props */
export function Splash({ view }) {
  // The timer lives as long as the screen: set when it appears, cleared when it goes.
  /** @param {Element} el */
  const start = el => { timers.set(el, window.setTimeout(() => view.dismissSplash(), reducedMotion() ? 1500 : 2800)); };
  /** @param {Element} el */
  const stop = el => window.clearTimeout(timers.get(el));
  return h('section', { class: 'purge-screen purge-splash purge-panel', 'aria-labelledby': 'purge-t-splash', $mount: start, $unmount: stop },
    Sky(),
    h('div', { class: 'purge-splash-in purge-fade' },
      Logo({ size: 'xl', launch: true }),
      h('h1', { id: 'purge-t-splash', class: 'purge-splash-word purge-d2', 'data-screen-title': true, tabIndex: -1 }, 'Purge'),
      h('p', { class: 'purge-splash-tag purge-d3' }, 'See what is filling your disk, then clear it.'),
      h('div', { class: 'purge-d4' },
        h('button', { type: 'button', class: 'purge-btn purge-btn-blue', onClick: () => view.dismissSplash() }, 'Get started')),
      h('p', { class: 'purge-splash-note purge-d5' }, 'Items go to ', WORDS.theTrash, '. Nothing is deleted outright.')));
}
