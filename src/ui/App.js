/* The screens behind the Purge view. The view (src/view.js) owns all state
   and actions; render() passes it in and these functions describe the DOM
   (src/ui/dom.js brings the pane in line with it). Four screens: splash,
   onboarding, scanning, results. */

import { h } from './dom.js';
import { Splash } from './Splash.js';
import { Onboard, onboardState } from './Onboard.js';
import { Scanning, scanState } from './Scanning.js';
import { Results } from './Results.js';

/** Pane width, not window width: Obsidian panes are often narrow on a wide screen. @param {number} w */
export function widthClass(w) {
  if (w > 0 && w < 430) return 'is-narrow is-tight';
  if (w > 0 && w < 560) return 'is-narrow';
  return '';
}

/**
 * A screen's own state, fresh each time it appears (what React kept in component state).
 * One object for every screen; each reads only its own fields.
 * @returns {ScreenState}
 */
export function screenState() {
  return { ...onboardState(), ...scanState(), count: null };
}

/**
 * @typedef {import('./Onboard.js').OnboardState & import('./Scanning.js').ScanState & { count?: import('./parts.js').CountUp | null }} AllState
 * @typedef {AllState} ScreenState
 */

/** @param {{ view: import('../view.js').PurgeView, screen: string, size: string, state: ScreenState }} props */
export function App({ view, screen, size, state }) {
  return h('div', { class: `purge-app purge-on-${screen} ${size}` },
    screen === 'splash' && Splash({ view }),
    screen === 'onboard' && Onboard({ view, state }),
    screen === 'scan' && Scanning({ view, state }),
    screen === 'results' && Results({ view, narrow: size !== '', state }));
}
