/* The whole-drive map: the scanned tree, what was found in it, and the
   drive's own size, turned into one set of numbers. The card, its summary
   line and its chart all read from driveMap(), so they cannot disagree.
   Pure: no Obsidian, no Node, no DOM, so the tests import it directly.
   Display only: nothing here decides what is offered or moved. */

import { canon, isString } from './core.js';

/**
 * @typedef {import('./types.js').TreeNode} TreeNode
 * @typedef {{ kind: string, name: string, size: number, path?: string | null }} DriveLeaf
 * @typedef {{ kind: 'folder', name: string, size: number, found: number, children: DriveLeaf[] }} DriveFolder
 * @typedef {{ kind: string, name: string, size: number, path?: string | null, children?: Array<DriveLeaf | DriveFolder> }} DriveBlock
 * @typedef {{ total: number, used: number, free: number, scanned: number, notScanned: number, safe: number, review: number,
 *   found: number, freeAfter: number, blocks: DriveBlock[] }} DriveMap
 * @typedef {{ node: TreeNode, kind: 'safe' | 'review' }} Found
 */

/** Is canonical path p the same as, or inside, canonical path root? @param {string} p @param {string} root */
function inside(p, root) {
  return p === root || p.startsWith(root.endsWith('/') ? root : root + '/');
}

/**
 * Do these scan roots all sit on the drive diskInfo() measures? That is the
 * home folder and anything in it, plus /Applications on a Mac (diskInfo reads
 * "/" there, the home folder's drive on Windows, the home folder on Linux).
 * Anything else may be another disk, so the map would not be truthful.
 * @param {string[] | null | undefined} roots @param {{ home: string, platform?: string }} opts
 */
export function driveScope(roots, { home, platform = 'darwin' }) {
  if (!roots || !roots.length) return false;
  const h = canon(home, platform);
  if (!h) return false;
  const ok = [h];
  if (platform === 'darwin') ok.push(...[canon('/Applications', platform)].filter(isString));
  return roots.every(r => {
    const p = canon(r, platform);
    return !!p && ok.some(o => inside(p, o));
  });
}

/** A share of a whole, for the summary line: "3.9%", "50%", "<0.1%". Empty when the whole is unknown. @param {number} part @param {number} whole */
export function shareText(part, whole) {
  if (!(whole > 0)) return '';
  const v = (part / whole) * 100;
  if (v <= 0) return '0%';
  if (v < 0.1) return '<0.1%';
  return v < 10 ? `${v.toFixed(1)}%` : `${Math.round(v)}%`;
}

/** @param {Array<{ size: number }>} list */
const sumSize = list => list.reduce((s, n) => s + n.size, 0);

/** Found leaves for a list of found nodes: the biggest `inner`, then one "N more" tile per kind. @param {Found[]} list @param {number} inner @returns {DriveLeaf[]} */
function foundLeaves(list, inner) {
  // In the order found. (0.2.5 meant to sort these biggest-first, but its sort
  // compared a field these entries lack, so it kept this order; kept as is so
  // the map looks the same.)
  const sorted = [...list];
  const out = sorted.slice(0, inner).map(f => ({ kind: f.kind, name: f.node.name, size: f.node.size, path: f.node.path || null }));
  for (const kind of /** @type {const} */ (['safe', 'review'])) {
    const rest = sorted.slice(inner).filter(f => f.kind === kind);
    if (rest.length) out.push({ kind, name: `${rest.length} more`, size: sumSize(rest.map(f => f.node)), path: null });
  }
  return out;
}

/** A folder tile: its found items, then what is staying, so the parts fill it exactly. @param {string} name @param {number} size @param {Found[]} found @param {number} inner @returns {DriveFolder} */
function folderTile(name, size, found, inner) {
  const children = foundLeaves(found, inner);
  const f = sumSize(children);
  // Found nodes are descendants of the folder, so f <= size; the guard only keeps Staying from going negative.
  children.push({ kind: 'staying', name: 'Staying', size: Math.max(0, size - f) });
  return { kind: 'folder', name, size: Math.max(size, f), found: f, children };
}

/**
 * The whole drive as blocks, or null when it cannot be drawn truthfully:
 * the drive size is unreadable, the scan is not on that drive, or the scan
 * measured more than the drive holds in use.
 *
 * In: disk { total, free } from diskInfo(); root, the scanned tree (or the
 * virtual "This Mac" root of a whole-machine scan); groups, the results
 * screen's own groups ({ safe, items }), in-use items already left out;
 * roots, the scanned folders; home and platform.
 *
 * Out: { total, used, free, scanned, notScanned, safe, review, found,
 * freeAfter, blocks }, in bytes. blocks: one per scanned folder
 * ({ kind: 'scanned', name, size, children }), then 'unscanned' and 'free'.
 * A scanned block's children are its biggest folders (kind 'folder', with
 * found items and a Staying part inside), single found items ('safe' or
 * 'review') and single items that stay ('staying'). The blocks add up to the
 * drive total exactly.
 * @param {{ disk: import('./types.js').DiskInfo | null, root: TreeNode | null, groups?: Array<{ safe?: boolean, items?: TreeNode[] }>,
 *   roots?: string[], home?: string, platform?: string, top?: number, inner?: number }} opts
 * @returns {DriveMap | null}
 */
export function driveMap({ disk, root, groups = [], roots = [], home = '', platform = 'darwin', top = 12, inner = 8 }) {
  if (!disk || !root) return null;
  const total = disk.total, free = disk.free;
  if (!Number.isFinite(total) || !Number.isFinite(free) || total <= 0 || free < 0 || free > total) return null;
  if (!driveScope(roots, { home, platform })) return null;
  const used = total - free;

  // What was scanned: the scan trees, never the "not scanned" guess a whole-machine root carries.
  const blocksIn = root.path == null ? (root.children || []).filter(c => c.kind !== 'unscanned') : [root];
  const scanned = sumSize(blocksIn);
  if (scanned > used) return null;

  // Every found item, by the top-level child of the block that holds it.
  /** @type {Map<TreeNode, Found[]>} */
  const where = new Map(); // child node -> [{ node, kind }]
  /** @type {Map<TreeNode, Found[]>} */
  const loose = new Map(); // block -> found items with no child to sit in
  let safe = 0, review = 0;
  for (const g of groups) {
    for (const node of g.items || []) {
      /** @type {'safe' | 'review'} */
      const kind = g.safe ? 'safe' : 'review';
      if (kind === 'safe') safe += node.size; else review += node.size;
      // Climb to the block's direct child that holds the item (found items never nest: each is offered whole).
      let child = node;
      while (child.parent && !blocksIn.includes(child.parent)) child = child.parent;
      if (child.parent && blocksIn.includes(child.parent)) {
        const list = where.get(child) || [];
        list.push({ node, kind });
        where.set(child, list);
      } else {
        // The scanned folder itself, or an item no longer in the tree: count it in the first block's Other.
        const b = blocksIn.includes(node) ? node : blocksIn[0];
        if (!b) continue;
        const list = loose.get(b) || [];
        list.push({ node, kind });
        loose.set(b, list);
      }
    }
  }

  const homeKey = canon(home, platform);
  /** @type {DriveBlock[]} */
  const blocks = blocksIn.map(b => {
    const kids = (b.children || []).filter(c => c.size > 0).sort((x, y) => y.size - x.size);
    /** @type {Array<DriveLeaf | DriveFolder>} */
    const children = [];
    /** @param {TreeNode} c @returns {DriveLeaf | DriveFolder} */
    const tile = c => {
      const found = where.get(c) || [];
      if (found.length === 1 && found[0].node === c) return { kind: found[0].kind, name: c.name, size: c.size, path: c.path || null };
      if (!found.length && !(c.isDir && c.children && c.children.length)) return { kind: 'staying', name: c.name, size: c.size };
      return folderTile(c.name, c.size, found, inner);
    };
    kids.slice(0, top).forEach(c => children.push(tile(c)));
    // The rest, plus the block's own size beyond its children and found items no child holds, as "Other".
    const rest = kids.slice(top);
    const restFound = [...rest.flatMap(c => where.get(c) || []), ...(loose.get(b) || [])];
    const restSize = Math.max(0, b.size - sumSize(kids.slice(0, top)));
    if (restSize > 0 || restFound.length) children.push(folderTile('Other', restSize, restFound, inner));
    const name = homeKey && canon(b.path, platform) === homeKey ? 'Home folder' : b.name;
    return { kind: 'scanned', name, path: b.path || null, size: sumSize(children), children };
  });

  const scannedSize = sumSize(blocks);
  const notScanned = Math.max(0, used - scannedSize);
  if (scannedSize > used) return null;
  if (notScanned > 0) blocks.push({ kind: 'unscanned', name: 'Not scanned', size: notScanned });
  if (free > 0) blocks.push({ kind: 'free', name: 'Free', size: free });
  const found = safe + review;
  return { total, used, free, scanned: scannedSize, notScanned, safe, review, found, freeAfter: free + found, blocks };
}

/* ------------------------------------------------- what Purge can't see */

/**
 * Places macOS hides from apps without Full Disk Access, or that are big and
 * easy to miss, inside home: [{ name, path }]. The view checks each one
 * (absent, seen or hidden) and blindSpot() names the hidden ones.
 * @param {string} home @returns {Array<{ name: string, path: string }>}
 */
export function fdaPlaces(home) {
  const AS = `${home}/Library/Application Support`;
  return [
    { name: 'iPhone backups (MobileSync)', path: `${AS}/MobileSync/Backup` },
    { name: 'Photos library', path: `${home}/Pictures/Photos Library.photoslibrary` },
    { name: 'Chrome data', path: `${AS}/Google/Chrome` },
    { name: 'Brave data', path: `${AS}/BraveSoftware` },
    { name: 'Microsoft Edge data', path: `${AS}/Microsoft Edge` },
    { name: 'Discord data', path: `${AS}/discord` },
    { name: 'iCloud Drive files kept on this Mac (CloudDocs)', path: `${home}/Library/Mobile Documents/com~apple~CloudDocs` },
  ];
}

/**
 * The space a whole-Mac scan could not account for: what the disk reports
 * used, less everything the scan measured. Only for a whole-machine scan
 * (a folder scan leaves the rest of the disk out on purpose), and only when
 * it is at least 1 GB. fda: whether Obsidian has Full Disk Access (false,
 * true or null when unknown). places: fdaPlaces() rows with a state.
 * Returns { size, fda, hidden: [names], steps } or null.
 * @param {{ disk: import('./types.js').DiskInfo | null, scanned: number, machine: boolean, fda: boolean | null,
 *   places?: Array<{ name: string, state: string }> }} opts
 * @returns {{ size: number, fda: boolean, hidden: string[], steps: string } | null}
 */
export function blindSpot({ disk, scanned, machine, fda, places = [] }) {
  if (!machine || !disk || !(disk.used > 0) || !Number.isFinite(scanned)) return null;
  const size = disk.used - scanned;
  if (!(size >= 1024 ** 3)) return null;
  return {
    size,
    fda: fda === true,
    hidden: places.filter(p => p.state === 'hidden').map(p => p.name),
    steps: 'Open System Settings, then Privacy & Security, then Full Disk Access. Turn on Obsidian (add it with + if it is not listed), quit and reopen Obsidian, then scan again.',
  };
}
