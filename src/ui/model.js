/* Pure helpers behind the React screens. No Obsidian, no DOM, so the tests
   can import them directly. */

/**
 * Which screen the view shows.
 * state: { splash, scanning, root, choosing } → 'splash' | 'onboard' | 'scan' | 'results'
 * A running scan always wins; the splash only shows before anything else
 * happened; results show once a tree exists unless the person asked to pick
 * a new place.
 * @param {{ splash?: boolean, scanning?: unknown, root?: unknown, choosing?: boolean }} [state]
 * @returns {'splash' | 'onboard' | 'scan' | 'results'}
 */
export function screenFor({ splash = false, scanning = null, root = null, choosing = false } = {}) {
  if (scanning) return 'scan';
  if (splash) return 'splash';
  if (root && !choosing) return 'results';
  return 'onboard';
}

/**
 * Split locations() for the onboarding screen: the whole-machine scan gets
 * the big tile, code folders their own group, the rest the tile grid.
 * @param {import('../types.js').Place[]} locs
 */
export function splitPlaces(locs) {
  const main = locs.find(l => l.machine) || null;
  return {
    main,
    places: locs.filter(l => l !== main && !l.code),
    code: locs.filter(l => l !== main && l.code),
  };
}

/** @type {Record<string, string>} */
const PLACE_ICONS = {
  Home: 'home', Downloads: 'download', Applications: 'app-window', Library: 'library',
  Desktop: 'monitor', Documents: 'file-text', AppData: 'database', Caches: 'archive', Videos: 'video',
};

/** A lucide icon name (checked against the set Obsidian bundles) for a place. @param {import('../types.js').Place | null | undefined} loc */
export function iconFor(loc) {
  if (!loc) return 'folder-open';
  if (loc.machine) return 'laptop';
  if (loc.code) return 'code';
  return PLACE_ICONS[loc.label] || 'folder';
}

/**
 * The disk meter in the results header: how much of the disk is used, and
 * how much of that used space was found to review. Percentages of the total,
 * clamped, two decimals, so CSS can size the bars.
 * @param {import('../types.js').DiskInfo | null | undefined} disk @param {number} [found]
 */
export function meterParts(disk, found = 0) {
  if (!disk || !(disk.total > 0)) return null;
  /** @param {number} n */
  const pct = n => Math.round(Math.min(100, Math.max(0, (n / disk.total) * 100)) * 100) / 100;
  const used = pct(disk.used);
  const review = Math.min(pct(found), used);
  return { used, review, rest: Math.round((used - review) * 100) / 100, low: disk.free / disk.total < 0.05 };
}

/**
 * The selection donut: a conic-gradient from rows of { color, picked },
 * each slice its share of what is picked. Empty string when nothing is.
 * @param {Array<{ color: string, picked?: number }>} rows
 */
export function donutGradient(rows) {
  const total = rows.reduce((s, r) => s + (r.picked || 0), 0);
  if (!total) return '';
  let at = 0;
  /** @type {string[]} */
  const stops = [];
  for (const r of rows) {
    if (!r.picked) continue;
    const from = (at / total) * 100;
    at += r.picked;
    const to = (at / total) * 100;
    stops.push(`${r.color} ${from.toFixed(2)}% ${to.toFixed(2)}%`);
  }
  return `conic-gradient(${stops.join(', ')})`;
}

/**
 * What the person typed into "Other folder", as an absolute path, or null.
 * Takes Node's path module so it works per platform. Strips wrapping quotes
 * (a path dragged in from a file manager often has them) and expands ~.
 * @param {unknown} text @param {string} home @param {{ isAbsolute(p: string): boolean, normalize(p: string): string }} path
 */
export function folderInput(text, home, path) {
  let p = (typeof text === 'string' ? text : '').trim().replace(/^["']|["']$/g, '');
  if (!p) return null;
  if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) p = home + p.slice(1);
  if (!path.isAbsolute(p)) return null;
  return path.normalize(p);
}

/** Ease-out cubic for count-up numbers: t in [0,1]. @param {number} t */
export function easeOut(t) {
  const x = Math.min(1, Math.max(0, t));
  return 1 - (1 - x) ** 3;
}

/**
 * A long path cut from the left, so the folder being read stays in view:
 * "…/Containers/com.docker.docker/Data". Whole segments only, where it can.
 * @param {string | null | undefined} p @param {number} [max]
 */
export function tailPath(p, max = 56) {
  const s = String(p || '');
  if (s.length <= max) return s;
  const parts = s.split(/(?=[\\/])/);
  let out = '';
  for (let i = parts.length - 1; i >= 0; i--) {
    if ((parts[i] + out).length + 1 > max) break;
    out = parts[i] + out;
  }
  return out ? `…${out}` : `…${s.slice(-(max - 1))}`;
}
