/* Cards both onboarding and results show: disk chips, the note after a
   Trash run, and the restore history. */

import path from 'path';
import { Notice } from 'obsidian';
import { formatBytes, ago } from '../core.js';
import { WORDS, PLATFORM, tilde, openTrash, openPrivacySettings } from '../platform.js';
import { h } from './dom.js';
import { plural } from './parts.js';

/**
 * @typedef {import('../view.js').PurgeView} View
 * @typedef {import('../types.js').DiskInfo} DiskInfo
 */

const HISTORY_LIMIT = 10;

/**
 * Free / used / total chips for the dark panels. Given `found`, they double
 * as the key to the disk meter beneath: a swatch per segment, plus a chip
 * for the part found to review.
 * @param {{ disk: DiskInfo | null, used?: boolean, found?: number | null }} props
 */
export function DiskChips({ disk, used = true, found = null }) {
  if (!disk) return h('div', { class: 'purge-chips' }, h('span', { class: 'purge-chip' }, 'Disk size unknown'));
  const key = found != null;
  const low = disk.total > 0 && disk.free / disk.total < 0.05;
  return h('div', { class: `purge-chips${low ? ' is-low' : ''}` },
    h('span', { class: 'purge-chip' }, key && h('i', { class: 'purge-key is-free' }), h('b', null, formatBytes(disk.free)), ' free'),
    used && h('span', { class: 'purge-chip' }, key && h('i', { class: 'purge-key is-used' }), h('b', null, formatBytes(disk.used)), ' used'),
    key && found != null && found > 0 && h('span', { class: 'purge-chip' }, h('i', { class: 'purge-key is-review' }), h('b', null, formatBytes(found)), ' of it to review'),
    h('span', { class: 'purge-chip' }, 'of ', h('b', null, formatBytes(disk.total))));
}

/** @param {{ disk: DiskInfo | null }} props */
export function LowDisk({ disk }) {
  if (!disk || !(disk.total > 0) || disk.free / disk.total >= 0.05) return null;
  return h('p', { class: 'purge-low' }, 'Your disk is almost full. Below about 5% free, ', WORDS.os, ' slows down and apps can fail to save.');
}

/** What the last Trash run did, with Open and Empty buttons. @param {{ view: View }} props */
export function TrashNote({ view }) {
  const r = view.result;
  if (!r) return null;
  return h('section', { class: 'purge-card purge-note', role: 'status', tabIndex: -1 },
    h('p', { class: 'purge-note-text' },
      r.moved
        ? `Moved ${plural(r.moved, 'item')} (${formatBytes(r.bytes)}) to ${WORDS.theTrash}. Empty ${WORDS.theTrash} to free the space.`
        : 'Nothing was moved.'),
    r.moved > 0 && h('div', { class: 'purge-note-btns' },
      h('button', { type: 'button', class: 'purge-btn purge-btn-sm', onClick: () => { openTrash().catch(() => new Notice(`Could not open ${WORDS.theTrash}.`)); } }, 'Open ', WORDS.trash),
      h('button', { type: 'button', class: 'purge-btn purge-btn-sm', onClick: () => view.emptyTrash() }, 'Empty ', WORDS.trash, '…')),
    r.failed.length > 0 && h('ul', { class: 'purge-note-failed' },
      r.failed.map(f => h('li', { key: f.path }, 'Could not move ', tilde(f.path), ': ', f.error))));
}

/** How the scan went, and the Full Disk Access hint when macOS hid folders. @param {{ view: View, boxed?: boolean }} props */
export function ScanNote({ view, boxed = false }) {
  const s = view.stats;
  if (!s) return null;
  return h('div', { class: `purge-scan-note${boxed ? ' purge-card is-boxed' : ''}` },
    h('span', null,
      `${s.label}: ${plural(s.files, 'file')} in ${Math.max(1, Math.round(s.ms / 1000))} s.`,
      s.deniedCount > 0 && ` ${WORDS.os} would not let Obsidian read ${plural(s.deniedCount, 'folder')}, so some sizes are low.`),
    s.deniedCount > 0 && PLATFORM === 'darwin' && h('button', { type: 'button', class: 'purge-btn purge-btn-sm', onClick: () => openPrivacySettings() }, 'Allow Full Disk Access'));
}

/**
 * After a whole-Mac scan: the used space the scan could not account for,
 * what likely hides in it, and how to give Obsidian Full Disk Access.
 * @param {{ view: View }} props
 */
export function BlindSpot({ view }) {
  const b = view.blind;
  const disk = view.disk;
  if (!b || !disk) return null;
  return h('section', { class: 'purge-card purge-blind', 'aria-labelledby': 'purge-t-blind' },
    h('h2', { id: 'purge-t-blind' }, "Can't see ", h('span', { class: 'purge-num' }, formatBytes(b.size))),
    h('p', { class: 'purge-sub' },
      `${WORDS.os} reports ${formatBytes(disk.used)} used, but this scan could only measure ${formatBytes(disk.used - b.size)}. Part of the gap is ${WORDS.os} itself (the system, swap and local Time Machine snapshots) and folders outside your home.`,
      b.fda ? ' Obsidian already has Full Disk Access, so no folder in your home was hidden.' : ' The rest is folders macOS hides from Obsidian.'),
    !b.fda && [
      b.hidden.length > 0 && h('p', { class: 'purge-blind-list' }, h('b', null, 'Hidden here:'), ' ', b.hidden.join(', '), '.'),
      h('p', { class: 'purge-blind-list' }, h('b', null, 'Often hidden:'), ' iPhone backups (MobileSync), the Photos library, Chrome, Brave, Edge and Discord data, and iCloud Drive files kept on this Mac (CloudDocs).'),
      h('div', { class: 'purge-blind-do' },
        h('p', null, b.steps),
        PLATFORM === 'darwin' && h('button', { type: 'button', class: 'purge-btn purge-btn-sm', onClick: () => openPrivacySettings() }, 'Open Full Disk Access')),
    ]);
}

/** Recently moved to the Trash, each with Restore. @param {{ view: View }} props */
export function History({ view }) {
  const list = view.myHistory;
  if (!list.length) return null;
  const shown = view.historyAll ? list : list.slice(0, HISTORY_LIMIT);
  return h('section', { class: 'purge-card', 'aria-labelledby': 'purge-t-hist' },
    h('h2', { id: 'purge-t-hist' }, 'Recently moved to ', WORDS.theTrash),
    h('p', { class: 'purge-sub' }, 'Put any of these back where they came from. Once ', WORDS.theTrash, " is emptied they can't be restored."),
    h('ul', { class: 'purge-hist' },
      shown.map(e => h('li', { key: e.id || e.path + e.at },
        h('span', { class: 'purge-hist-tx' },
          h('b', null, path.basename(e.path)),
          h('small', null, `${tilde(path.dirname(e.path))} · ${ago(e.at)}`)),
        h('b', { class: 'purge-num' }, formatBytes(e.size)),
        e.trashPath
          ? h('button', { type: 'button', class: 'purge-btn purge-btn-sm', disabled: !!e.busy, 'aria-label': `Restore ${path.basename(e.path)}`, onClick: () => view.restore(e) }, e.busy ? 'Restoring…' : 'Restore')
          : h('small', { class: 'purge-hist-manual' }, 'Put back from ', WORDS.theTrash, ' in ', WORDS.fileManager),
        e.error && h('span', { class: 'purge-hist-error', role: 'alert' }, e.error)))),
    list.length > HISTORY_LIMIT && h('button', { type: 'button', class: 'purge-link', onClick: () => { view.historyAll = !view.historyAll; view.render(); } },
      view.historyAll ? 'Show fewer' : `Show all ${list.length}`));
}
