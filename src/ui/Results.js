/* Results: an animated header (found total counting up, disk meter, the
   mark), then what was found, your selection, category cards with one
   detail list, the disk map, history, and the Move to Trash dock. */

import path from 'path';
import { Notice } from 'obsidian';
import { formatBytes, KIND_LABEL, colorFor, rebuildHint, ago, byRepo, regrows, gainSplit, dockerRawNote, isTreeNode } from '../core.js';
import { HOME, PLATFORM, WORDS, tilde, reveal } from '../platform.js';
import { meterParts, donutGradient } from './model.js';
import { shareText } from '../drive.js';
import { h } from './dom.js';
import { Logo } from './Logo.js';
import { Brand, ChartHost, CheckBox, CountUp, Icon, Sky, plural, vars } from './parts.js';
import { DiskChips, LowDisk, TrashNote, ScanNote, History, BlindSpot } from './cards.js';

/**
 * @typedef {import('../view.js').PurgeView} View
 * @typedef {import('../types.js').TreeNode} TreeNode
 * @typedef {import('../types.js').Item} ItemT
 * @typedef {ReturnType<View['groups']>[number]} Group
 * @typedef {import('./dom.js').VNode} VNode
 */

const GROUP_LIMIT = 50;
const REBUILD = /^(npm|cargo|pip|uv|pod|bower|mvn|composer|\.\/gradlew|flutter|swift) /;

/** @type {Record<string, [string, string]>} */
const BADGE = { safe: ['is-safe', 'Safe to clear'], check: ['is-review', 'Review first'], keep: ['is-keep', 'Kept'] };
/* Groups listed by the repo each worktree belongs to, with a total per repo. */
const BY_REPO = new Set(['worktrees', 'worktreesBuildOnly', 'worktreesKept']);

/** A small label on a row: "regrows" on caches, "in use" on rows a program runs from. */
/** @param {string} kind @param {string} text */
function Tag(kind, text) {
  return h('span', { class: `purge-tag is-${kind}` }, text);
}

/** @param {{ label: string }} props */
function Badge({ label }) {
  const [cls, text] = BADGE[label] || BADGE.check;
  return h('span', { class: `purge-badge ${cls}` }, text);
}

/** "A", "A and B", "A, B and C". */
/** @param {string[]} xs */
function listText(xs) {
  return xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}

/** A row that is only shown: what it is, why it stays or the command that clears it, and its size. */
/** @param {{ node: ItemT, color: string, busy?: string | null }} props */
function InfoRow({ node, color, busy = null }) {
  const b = node.breaks;
  const copy = () => {
    navigator.clipboard.writeText(node.command || '').then(() => new Notice('Command copied.'), () => new Notice('Could not copy the command.'));
  };
  return h('li', { key: node.path || node.name, class: 'purge-row purge-row-info' },
    h('span', { class: 'purge-row-label' },
      h('span', { class: 'purge-row-name' }, h('i', { class: 'purge-dot', style: vars({ '--purge-swatch': color }) }), node.name, busy && Tag('busy', 'in use')),
      node.path && h('small', { class: 'purge-row-meta' }, tilde(node.path)),
      busy && h('small', { class: 'purge-row-warn' }, `In use by ${busy}: a running program was started from here. Quit it before you remove anything.`),
      node.note && h('small', { class: 'purge-row-meta' }, node.note),
      b && (b.formulae.length > 0 || b.casks.length > 0 || b.path.length > 0) && h('ul', { class: 'purge-breaks', 'aria-label': 'What would stop working' },
        b.formulae.length > 0 && h('li', null, h('b', null, 'Only here:'), ' ', b.formulae.join(', ')),
        b.casks.length > 0 && h('li', null, h('b', null, 'Casks only here:'), ' ', b.casks.join(', ')),
        b.path.map(p => h('li', { key: p.entry + p.from }, h('b', null, 'PATH:'), ' ', h('code', null, p.entry), ' (', p.from, ')'))),
      node.command && h('span', { class: 'purge-cmd' },
        h('code', null, node.command),
        h('button', { type: 'button', class: 'purge-link', 'aria-label': `Copy the command for ${node.name}`, onClick: copy }, 'Copy'))),
    h('span', { class: 'purge-row-acts' },
      node.path && h('button', { type: 'button', class: 'purge-link', 'aria-label': `Show ${node.name} in ${WORDS.fileManager}`, onClick: () => reveal(node.path || '') }, 'Show')),
    h('span', { class: 'purge-row-size purge-num' }, node.size == null ? 'size unknown' : formatBytes(node.size)));
}

/** One row: checkbox, name + detail, Open/Map and Show, size. */
/** @param {{ view: View, node: TreeNode, where?: boolean, drill?: boolean, color?: string | null }} props */
function Item({ view, node, where = false, drill = false, color = null }) {
  const id = view.nextId();
  const check = view.trashCheck(node);
  const can = !!(node.path && check.ok);
  const picked = can && view.selected.has(node.path || '');
  const detail = [];
  if (where && node.path) detail.push(tilde(path.dirname(node.path)));
  if (node.kind === 'app' && node.lastUsed) detail.push(`opened ${ago(node.lastUsed)}`);
  else if (node.mtime && node.path) detail.push(`changed ${ago(node.mtime)}`);
  if (where && (node.kind === 'deps' || node.kind === 'build' || node.parent?.path === path.join(HOME, '.cargo', 'build'))) {
    const hint = rebuildHint(node, HOME, PLATFORM);
    if (hint) detail.push(REBUILD.test(hint) ? `${hint} brings it back` : hint);
  }
  if (node.reason) detail.push(node.reason);
  const docker = dockerRawNote(node);
  if (docker) detail.push(docker);
  const again = regrows(node, HOME, PLATFORM);
  if (node.skipped) detail.push('cloud folder, measured only');
  if (node.denied) detail.push(`hidden by ${WORDS.os}`);
  const canDrill = drill && node.isDir && node.children && node.children.length;

  return h('li', { key: node.path || node.name, class: 'purge-row' },
    CheckBox({
      id,
      className: node.path ? '' : 'is-hidden',
      disabled: !can,
      checked: picked,
      onChange: (/** @type {Event} */ e) => { if (e.target instanceof HTMLInputElement) view.toggle(node, e.target.checked); },
    }),
    h('label', { htmlFor: id, class: 'purge-row-label' },
      h('span', { class: 'purge-row-name' }, h('i', { class: 'purge-dot', style: vars({ '--purge-swatch': color || colorFor(node.kind, view.dark) }) }), node.name, again && Tag('regrows', 'regrows')),
      detail.length > 0 && h('small', { class: 'purge-row-meta' }, detail.join(' · ')),
      node.path && !check.ok && h('small', { class: 'purge-row-locked' }, Icon({ name: 'lock' }), check.reason),
      node.path && check.ok && check.warn && h('small', { class: `purge-row-warn${picked ? ' is-on' : ''}` }, check.warn)),
    h('span', { class: 'purge-row-acts' },
      canDrill && h('button', { type: 'button', class: 'purge-link', 'aria-label': `Open ${node.name} on the disk map`, onClick: () => view.drill(node) }, 'Open'),
      !canDrill && !drill && node.path && node.parent && h('button', { type: 'button', class: 'purge-link', 'aria-label': `Show ${node.name} on the disk map`, onClick: () => view.showOnMap(node) }, 'Map'),
      node.path && h('button', { type: 'button', class: 'purge-link', 'aria-label': `Show ${node.name} in ${WORDS.fileManager}`, onClick: () => reveal(node.path || '') }, 'Show')),
    h('span', { class: 'purge-row-size purge-num' }, formatBytes(node.size)));
}

/** Why nothing (or less) was offered: what the rules matched in places Purge never moves. */
/** @param {View} view */
function blockedLine(view) {
  const b = view.blocked;
  if (!b || !b.count) return '';
  const one = b.count === 1;
  return `${plural(b.count, 'item')} (${formatBytes(b.size)}) ${one ? 'is' : 'are'} in places Purge never moves, such as system folders or this vault, so ${one ? 'it was' : 'they were'} left out.`;
}

/** @param {{ view: View, found: number, groups: Group[], state: { count?: CountUp | null } }} props */
function Hero({ view, found, groups, state }) {
  const m = meterParts(view.disk, found);
  const busy = !!view.trashing;
  const safe = groups.filter(g => g.safe).map(g => g.title);
  if (!state.count) state.count = new CountUp();
  const count = state.count;
  return h('header', { class: 'purge-panel purge-hero purge-hero-res' },
    Sky(),
    Brand(
      h('button', { type: 'button', class: 'purge-btn purge-btn-glass purge-btn-sm', disabled: busy, onClick: () => view.chooseNew() }, 'New scan'),
      h('button', { type: 'button', class: 'purge-btn purge-btn-glass purge-btn-sm', disabled: busy || !view.lastLoc, onClick: () => view.rescan() },
        Icon({ name: 'refresh-cw' }), 'Rescan')),
    h('div', { class: 'purge-hero-in purge-fade' },
      h('div', { class: 'purge-hero-tx' },
        h('p', { class: 'purge-kicker purge-d0' }, 'Scan complete · ', view.stats?.label),
        h('h1', { class: 'purge-hero-big purge-num purge-d1', 'data-screen-title': true, tabIndex: -1, $unmount: () => { count.stop(); state.count = null; } },
          count.set(found), h('span', { class: 'purge-sr' }, ' found to review')),
        h('p', { class: 'purge-hero-sub purge-d2' },
          found > 0
            ? `found to review across ${groups.length} ${groups.length === 1 ? 'category' : 'categories'}.${safe.length ? ` ${listText(safe)} ${safe.length > 1 ? 'are' : 'is'} safe to clear; look over the rest first.` : ' Look each one over before you move it.'}`
            : view.blocked?.count
              ? `Nothing here that Purge can move. ${blockedLine(view)}`
              : 'Nothing obvious to clean here. The disk map below shows where the space went.')),
      h('div', { class: 'purge-hero-mark purge-d3' }, Logo({ size: 'lg' }))),
    h('div', { class: 'purge-hero-foot purge-fade' },
      h('div', { class: 'purge-d4' }, DiskChips({ disk: view.disk, found: m ? found : null })),
      m && view.disk && h('div', {
        class: `purge-meter purge-d5${m.low ? ' is-low' : ''}`,
        role: 'img',
        'aria-label': `Disk: ${formatBytes(view.disk?.free ?? 0)} free of ${formatBytes(view.disk?.total ?? 0)}, ${formatBytes(found)} of the used space found to review`,
        style: vars({ '--purge-used': `${m.rest}%`, '--purge-review': `${m.review}%` }),
      }, h('i', { class: 'purge-meter-used' }), h('i', { class: 'purge-meter-review' })),
      LowDisk({ disk: view.disk })));
}

/** The whole drive: what was found next to everything else on it. Hidden when the numbers can't be shown truthfully. */
/** @param {{ view: View }} props */
function DriveCard({ view }) {
  const d = view.drive();
  if (!d) return null;
  const dark = view.dark;
  const key = [
    ['Safe to clear', colorFor('cache', dark), ''],
    ['Review first', colorFor('folder', dark), ''],
    ['Staying', colorFor('staying', dark), ''],
    ['Not scanned', colorFor('unscanned', dark), ' is-out'],
    ['Free', null, ' is-free'],
  ];
  const whole = view.lastLoc?.machine;
  return h('section', { class: 'purge-card purge-drive', 'aria-labelledby': 'purge-t-drive' },
    h('h2', { id: 'purge-t-drive' }, 'Whole-drive map'),
    h('p', { class: 'purge-sub' },
      whole
        ? 'The entire drive, sized by space. Coloured tiles are what this scan found; grey is staying.'
        : `The entire drive, sized by space. Only ${view.stats?.label || 'the folder you picked'} was scanned; the rest of the drive is shown as Not scanned.`),
    h('div', { class: 'purge-drive-sum' },
      h('b', { class: 'purge-num' }, formatBytes(d.found)),
      h('span', { class: 'purge-drive-mid' },
        `of ${formatBytes(d.total)} can be cleared: ${shareText(d.found, d.total)} of the drive, ${shareText(d.found, d.used)} of used space.`),
      h('span', { class: 'purge-num' }, 'Free ', formatBytes(d.free), ' → ', h('b', null, formatBytes(d.freeAfter)))),
    ChartHost({ host: view.hosts.drive }),
    h('ul', { class: 'purge-legend purge-drive-key' },
      key.map(([label, color, cls]) => h('li', { key: label }, h('i', { class: `purge-drive-sw${cls}`, style: vars({ '--cat': color }) }), label))));
}

/** @param {{ view: View, groups: Group[] }} props */
function Found({ view, groups }) {
  return h('section', { class: 'purge-card purge-d0', 'aria-labelledby': 'purge-t-found' },
    h('h2', { id: 'purge-t-found' }, 'What was found'),
    groups.length === 0
      ? h('p', { class: 'purge-sub' }, 'Nothing obvious to clean in this scan. Use the disk map below to look around, or scan a bigger place.')
      : [
        h('p', { class: 'purge-sub' }, 'Each tile is one item, sized by the space it takes. Click a tile to select it, or a colour below to open its list.'),
        ChartHost({ host: view.hosts.found }),
        h('div', { class: 'purge-legend' },
          groups.map(g => h('button', { key: g.key, type: 'button', 'aria-label': `Show the ${g.title} list`, onClick: () => view.goToSection(g.key) },
            h('i', { class: 'purge-sw', style: vars({ '--cat': g.color }) }), g.title))),
      ]);
}

/** @param {{ view: View, found: number }} props */
function Selection({ view, found }) {
  const { count, size } = view.picked();
  if (!count) {
    return h('section', { class: 'purge-card purge-sel is-empty purge-d1', 'aria-labelledby': 'purge-t-sel' },
      h('div', { class: 'purge-sel-tx' },
        h('h2', { id: 'purge-t-sel' }, 'Your selection'),
        h('p', { class: 'purge-sel-note' }, 'Nothing selected yet. Tick items below or click tiles above.')));
  }
  const grad = donutGradient(view.selectionRows());
  const free = view.disk ? view.disk.free : null;
  // The ring's centre: how much of what was found this selection is.
  const share = found > 0 ? Math.min(100, (size / found) * 100) : null;
  const centre = share == null ? count : share > 0 && share < 1 ? '<1%' : `${Math.round(share)}%`;
  const gain = gainSplit(view.picked().nodes, HOME, PLATFORM);
  return h('section', { class: 'purge-card purge-sel purge-d1', 'aria-labelledby': 'purge-t-sel' },
    h('div', { class: `purge-donut${grad ? ' is-on' : ''}`, style: grad ? vars({ '--purge-donut': grad }) : undefined, 'aria-hidden': 'true' }, h('b', null, centre)),
    h('div', { class: 'purge-sel-tx' },
      h('h2', { id: 'purge-t-sel' }, 'Your selection'),
      h('div', { class: 'purge-sel-big purge-num' }, formatBytes(size)),
      h('p', { class: 'purge-sel-note' },
        `${plural(count, 'item')} selected` + (share != null ? `, ${centre} of what was found.` : '.')
          + (free != null ? ` Free space goes from ${formatBytes(free)} to ${formatBytes(free + size)} once ${WORDS.theTrash} is emptied.` : '')),
      gain.regrows > 0 && h('p', { class: 'purge-sel-gain purge-num' },
        h('span', null, h('b', null, formatBytes(gain.lasting)), ' lasting'),
        h('span', null, h('b', null, formatBytes(gain.regrows)), ' one-off: caches refill, often within hours'))));
}

/** @param {{ view: View, groups: Group[], shown: Group | null }} props */
function Categories({ view, groups, shown }) {
  if (!groups.length) return null;
  return h('div', { class: 'purge-cat-grid purge-d2' },
    groups.map(g => {
      const k = g.items.filter(n => view.selected.has(n.path || '')).length;
      const total = g.items.reduce((s, n) => s + (n.size || 0), 0);
      return h('button', { key: g.key, type: 'button', class: 'purge-cat-card', 'aria-pressed': !!(shown && shown.key === g.key), onClick: () => view.goToSection(g.key), style: vars({ '--cat': g.color, '--purge-fill': g.items.length ? k / g.items.length : 0 }) },
        h('span', { class: 'purge-cat-top' }, h('i', { class: 'purge-sw' }), g.title),
        Badge({ label: g.label }),
        h('span', { class: 'purge-cat-big purge-num' }, formatBytes(total)),
        h('span', { class: 'purge-cat-meta' }, `${plural(g.items.length, 'item')} · ${g.info ? 'shown, not moved' : `${k} selected`}`),
        h('span', { class: 'purge-cat-bar' }, h('i')));
    }));
}

/** @param {{ view: View, g: Group | null }} props */
function Detail({ view, g }) {
  if (!g) return null;
  if (g.info) {
    return h('section', { key: g.key, class: 'purge-card purge-detail purge-d3', style: vars({ '--cat': g.color }), 'aria-labelledby': 'purge-t-detail' },
      h('div', { class: 'purge-detail-head' },
        h('h2', { id: 'purge-t-detail' }, h('i', { class: 'purge-sw' }), g.title, Badge({ label: g.label }))),
      h('p', { class: 'purge-sub' }, g.note),
      BY_REPO.has(g.key)
        ? RepoGroups({ items: g.items, render: n => InfoRow({ node: n, color: g.color, busy: view.inUse.get(n.path || '') }) })
        : h('ul', { class: 'purge-rows' },
          g.items.slice(0, GROUP_LIMIT).map(n => InfoRow({ node: n, color: g.color, busy: view.inUse.get(n.path || '') }))));
  }
  const k = g.items.filter(n => view.selected.has(n.path || '')).length;
  const rest = g.items.slice(GROUP_LIMIT);
  return h('section', { key: g.key, class: 'purge-card purge-detail purge-d3', style: vars({ '--cat': g.color }), 'aria-labelledby': 'purge-t-detail' },
    h('div', { class: 'purge-detail-head' },
      h('h2', { id: 'purge-t-detail' }, h('i', { class: 'purge-sw' }), g.title, Badge({ label: g.label })),
      h('label', { class: 'purge-all' },
        CheckBox({
          checked: k > 0 && k === g.items.length,
          indeterminate: k > 0 && k < g.items.length,
          disabled: !!view.trashing,
          onChange: (/** @type {Event} */ e) => { if (e.target instanceof HTMLInputElement) view.setGroup(g, e.target.checked); },
          'aria-label': `Select everything in ${g.title}`,
        }),
        'Select all')),
    h('p', { class: 'purge-sub' }, g.note, g.busy ? ` ${g.busy} more left out: an app has them open or a running program was started from them.` : ''),
    BY_REPO.has(g.key)
      ? RepoGroups({ items: g.items, render: n => (isTreeNode(n) ? Item({ view, node: n, color: g.color, where: true }) : null) })
      : h('ul', { class: 'purge-rows' },
        g.items.filter(isTreeNode).slice(0, GROUP_LIMIT).map(n => Item({ view, node: n, color: g.color, where: true }))),
    rest.length > 0 && h('p', { class: 'purge-more-note' }, `…and ${plural(rest.length, 'smaller one')} (${formatBytes(rest.reduce((a, n) => a + (n.size || 0), 0))}). Select all ticks them too.`));
}

/** Worktree rows under one heading per repo, each with its count and total. */
/** @param {{ items: ItemT[], render: (n: ItemT) => VNode | null }} props */
function RepoGroups({ items, render }) {
  return byRepo(items).map(r => h('div', { key: r.repo || 'other', class: 'purge-repo' },
    h('h3', { class: 'purge-repo-head' },
      h('span', null, r.name),
      h('small', { class: 'purge-row-meta' }, `${plural(r.count, 'worktree')}${r.repo ? ` · ${tilde(r.repo)}` : ''}`),
      h('b', { class: 'purge-num' }, formatBytes(r.size))),
    h('ul', { class: 'purge-rows' }, r.items.slice(0, GROUP_LIMIT).map(render))));
}

/** @param {{ groups: Group[] }} props */
function EmptyGroups({ groups: all }) {
  const groups = all.filter(g => !g.info); // tools and your data are simply hidden when there is nothing to show
  const none = groups.filter(g => !g.items.length);
  // When nothing at all was found, the card above already says so.
  if (!none.length || none.length === groups.length) return null;
  return h('p', { class: 'purge-none' },
    'Nothing found in ', none.map(g => (g.busy ? `${g.title} (${g.busy} in use, left alone)` : g.title)).join(', '), '.');
}

/** @param {{ view: View, narrow: boolean }} props */
function DiskMap({ view, narrow }) {
  const cur = view.current;
  if (!cur) return null;
  // On a narrow pane the list is open from the start: the map is hard to use there, and mouse-only.
  const open = view.listOpen ?? narrow;
  const kids = view.kids(cur);
  const kinds = new Set(kids.map(c => c.kind));
  return h('section', { class: 'purge-card purge-map-card', 'aria-labelledby': 'purge-t-map' },
    h('h2', { id: 'purge-t-map' }, 'Disk map'),
    h('p', { class: 'purge-sub' }, 'Everything this scan found, sized by space. Click a folder to zoom into it, or a file to select it.'),
    h('div', { class: 'purge-crumbs' },
      view.trail.length > 1 && h('button', { type: 'button', class: 'purge-btn purge-btn-sm purge-btn-icon', 'aria-label': 'Up one level', onClick: () => view.goTo(view.trail.length - 2) },
        Icon({ name: 'chevron-left' })),
      view.trail.map((n, i) => h('span', { key: i, class: 'purge-crumb-wrap' },
        i > 0 && h('span', { class: 'purge-crumb-sep' }, '›'),
        h('button', { type: 'button', class: `purge-crumb${i === view.trail.length - 1 ? ' is-current' : ''}`, onClick: () => view.goTo(i) }, n.name))),
      h('span', { class: 'purge-crumb-size purge-num' }, formatBytes(cur.size))),
    kids.length
      ? ChartHost({ host: view.hosts.map })
      : h('div', { class: 'purge-map-empty' },
        cur.denied ? `${WORDS.os} would not let Obsidian look inside this folder.` : cur.skipped ? 'Cloud folder: not opened, so nothing is downloaded.' : 'Nothing big in here.'),
    h('ul', { class: 'purge-legend purge-legend-kinds' },
      Object.keys(KIND_LABEL).filter(k => kinds.has(k)).map(k => h('li', { key: k }, h('i', { class: 'purge-sw', style: vars({ '--cat': colorFor(k, view.dark) }) }), KIND_LABEL[k]))),
    kids.length > 0 && h('button', { type: 'button', class: `purge-toggle${open ? ' is-open' : ''}`, 'aria-expanded': !!open, onClick: () => { view.listOpen = !open; view.render(); } },
      open ? 'Hide list' : `List ${plural(kids.length, 'item')}`, Icon({ name: 'chevron-down', className: 'purge-chev' })),
    open && kids.length > 0 && h('ul', { class: 'purge-rows purge-rows-scroll' },
      kids.map(k => Item({ view, node: k, drill: true }))));
}

/** @param {{ view: View }} props */
function Dock({ view }) {
  const { count, size } = view.picked();
  // Only there when it has something to do.
  if (!count && !view.trashing) return null;
  return h('div', { class: 'purge-dock-wrap' },
    h('div', { class: 'purge-dock' },
      h('span', { class: 'purge-dock-tot purge-num' },
        count ? [plural(count, 'item'), ' ', h('span', null, '· ', formatBytes(size))] : h('span', null, 'Moving…')),
      count > 0 && !view.trashing && h('button', { type: 'button', class: 'purge-btn purge-btn-glass', onClick: () => view.clearSelection() }, 'Clear'),
      h('button', { type: 'button', class: 'purge-btn purge-btn-blue', disabled: !count || !!view.trashing || !!view.scanning, onClick: () => view.confirmTrash() },
        Icon({ name: 'trash-2' }), view.trashing ? 'Moving…' : `Move to ${WORDS.trash}`)));
}

/** `state` is this screen's own, fresh each time it appears (it holds the count-up). */
/** @param {{ view: View, narrow?: boolean, state: { count?: CountUp | null } }} props */
export function Results({ view, narrow = false, state }) {
  const all = view.groups();
  const groups = all.filter(g => g.items.length && !g.info);
  const shownOnly = all.filter(g => g.items.length && g.info);
  const shown = view.shownGroup();
  const found = view.foundTotal();
  const denied = (view.stats?.deniedCount || 0) > 0;
  const shownPicked = shown ? shown.items.filter(n => view.selected.has(n.path || '')).length : 0;
  return h('section', { class: 'purge-screen purge-results' },
    Hero({ view, found, groups, state }),
    h('main', { class: 'purge-wrap purge-lift' },
      h('div', { class: 'purge-enter' },
        TrashNote({ view }),
        denied && ScanNote({ view, boxed: true }),
        BlindSpot({ view }),
        DriveCard({ view }),
        Found({ view, groups }),
        groups.length > 0 && Selection({ view, found }),
        Categories({ view, groups: [...groups, ...shownOnly], shown }),
        Detail({ view, g: shown }),
        h('p', { class: 'purge-sr', role: 'status' }, shown ? `${shown.title}: ${plural(shown.items.length, 'item')}, ${shownPicked} selected.` : ''),
        EmptyGroups({ groups: all })),
      DiskMap({ view, narrow }),
      History({ view }),
      !denied && ScanNote({ view })),
    Dock({ view }));
}
