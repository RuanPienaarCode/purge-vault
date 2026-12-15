/* Onboarding: "What do you want to scan?" One click on a place starts the
   scan. The whole-machine scan gets the big tile; code folders get their own
   group; "Other folder" opens a path box. */

import path from 'path';
import { HOME, PLATFORM, WORDS, locations, isDir, fullRealPath, tilde } from '../platform.js';
import { splitPlaces, iconFor, folderInput } from './model.js';
import { h } from './dom.js';
import { Logo } from './Logo.js';
import { Brand, Icon, Sky } from './parts.js';
import { DiskChips, LowDisk, TrashNote, History } from './cards.js';

/**
 * @typedef {import('../view.js').PurgeView} View
 * @typedef {import('../types.js').Place} Place
 * @typedef {{ places: ReturnType<typeof splitPlaces> | null, other: boolean, text: string, err: string }} OnboardState
 */

/** @param {{ loc: Place, onPick: (loc: Place) => void, disabled: boolean }} props */
function Tile({ loc, onPick, disabled }) {
  return h('button', { key: loc.label, type: 'button', class: 'purge-tile', disabled, onClick: () => onPick(loc) },
    h('span', { class: 'purge-tile-ico' }, Icon({ name: iconFor(loc) })),
    h('span', null,
      h('b', null, loc.label),
      h('small', null, loc.code ? tilde(loc.roots[0]) : loc.hint || loc.roots.map(tilde).join(', '))));
}

/** This screen's own state, fresh each time it appears: { places, other, text, err }. */
/** @returns {OnboardState} */
export function onboardState() {
  return { places: null, other: false, text: '', err: '' };
}

/** @param {{ view: View, state: OnboardState }} props */
export function Onboard({ view, state }) {
  if (!state.places) state.places = splitPlaces(locations());
  const { main, places, code } = state.places;
  const busy = view.trashing;
  /** @param {Place} loc */
  const pick = loc => { void view.startScan(loc); };
  /** @param {Partial<OnboardState>} patch */
  const set = patch => { Object.assign(state, patch); view.render(); };

  const scanOther = () => {
    const p = folderInput(state.text, HOME, path);
    if (!p || !isDir(p)) { set({ err: 'That folder does not exist.' }); return; }
    state.err = '';
    // Its real location: links resolved, the disk's own spelling and case, no trailing slash.
    const real = fullRealPath(p) || p.replace(/(.)[\\/]+$/, '$1');
    pick({ label: tilde(real), roots: [real] });
  };

  return h('section', { class: 'purge-screen purge-onboard', 'aria-labelledby': 'purge-t-onboard' },
    h('header', { class: 'purge-panel purge-hero purge-hero-sm' },
      Sky(),
      Brand(view.root && h('button', { type: 'button', class: 'purge-btn purge-btn-glass purge-btn-sm', onClick: () => view.backToResults() }, 'Back to results')),
      h('div', { class: 'purge-hero-in purge-fade' },
        h('div', { class: 'purge-hero-tx' },
          h('p', { class: 'purge-kicker purge-d0' }, 'Choose a place'),
          h('h1', { id: 'purge-t-onboard', class: 'purge-d1', 'data-screen-title': true, tabIndex: -1 }, 'What do you want to scan?'),
          h('p', { class: 'purge-lead purge-d2' }, 'Choose a place and Purge starts mapping it. You choose what moves to ', WORDS.theTrash, '.'),
          h('div', { class: 'purge-d3' }, DiskChips({ disk: view.disk, used: false })),
          LowDisk({ disk: view.disk })),
        h('div', { class: 'purge-hero-mark purge-d3' }, Logo({ size: 'md' })))),

    h('main', { class: 'purge-wrap purge-lift' },
      h('div', { class: 'purge-enter' },
        TrashNote({ view }),
        main && h('button', { type: 'button', class: 'purge-tile-main purge-d0', disabled: busy, onClick: () => pick(main) },
          h('span', { class: 'purge-tile-ico' }, Icon({ name: iconFor(main) })),
          h('span', { class: 'purge-tile-main-tx' }, h('b', null, main.label), h('small', null, main.hint)),
          h('span', { class: 'purge-btn purge-btn-blue purge-go' }, 'Scan now')),
        h('div', { class: 'purge-tiles purge-d1' },
          places.map(loc => Tile({ loc, onPick: pick, disabled: busy }))),
        code.length > 0 && [
          h('h2', { class: 'purge-grp purge-d2' }, 'Code projects ', h('small', null, 'node_modules and build files')),
          h('div', { class: 'purge-tiles purge-d2' },
            code.map(loc => Tile({ loc, onPick: pick, disabled: busy }))),
        ],
        h('div', { class: 'purge-tiles purge-d3' },
          h('button', { type: 'button', class: `purge-tile purge-tile-other${state.other ? ' is-open' : ''}`, disabled: busy, 'aria-expanded': state.other, onClick: () => set({ other: !state.other }) },
            h('span', { class: 'purge-tile-ico' }, Icon({ name: 'folder-open' })),
            h('span', null, h('b', null, 'Other folder…'), h('small', null, 'Scan any folder you choose')))),
        state.other && h('div', { class: 'purge-card purge-other' },
          h('label', { htmlFor: 'purge-other-path' }, h('b', null, 'Scan a folder'), h('span', { class: 'purge-sub' }, 'Paste a folder path, or drag a folder in from ', WORDS.fileManager, '.')),
          h('div', { class: 'purge-other-row' },
            h('input', {
              id: 'purge-other-path', type: 'text', autoComplete: 'off', spellCheck: 'false',
              placeholder: PLATFORM === 'win32' ? '~\\Videos' : '~/Videos',
              value: state.text,
              onInput: (/** @type {Event} */ e) => { if (e.target instanceof HTMLInputElement) set({ text: e.target.value, err: '' }); },
              onKeydown: (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Enter') scanOther(); },
              'aria-invalid': state.err ? true : undefined,
              'aria-describedby': state.err ? 'purge-other-err' : undefined,
              $mount: (/** @type {Element} */ el) => { if (el instanceof HTMLElement) el.focus(); },
            }),
            h('button', { type: 'button', class: 'purge-btn purge-btn-blue', disabled: busy, onClick: scanOther }, 'Scan this folder')),
          state.err && h('p', { id: 'purge-other-err', class: 'purge-err', role: 'alert' }, state.err)),
        History({ view }),
        h('p', { class: 'purge-foot-note' }, 'Items go to ', WORDS.theTrash, '. Nothing is deleted outright.'))));
}
