/* The Purge view: the state and every action (scan, select, trash,
   restore), with the screens described in src/ui. render() hands the
   current state to them and src/ui/dom.js brings the pane in line. Nothing an app
   has open is moved, and everything goes to the Trash or Recycle Bin, never
   straight to deletion. Every call to the operating system lives in
   platform.js. */

import { FileSystemAdapter, ItemView, Modal, Notice } from 'obsidian';
import fs from 'fs';
import path from 'path';
import {
  formatBytes, GROUPS, groupsFor, linkParents, removeNode, isUnder,
  topLevelPaths, checkTrashable, findSuggestions,
  inUseBy, colorFor, liveHistory, storableHistory, sameItem, isTreeNode, isString,
  cloudSkips, trashHalt, trashStep, ownHistory, mergeExtras, commandUsers,
} from './core.js';
import { transcriptDays } from './extras.js';
import { scan, ScanAborted } from './scan.js';
import { foundOption, mapData, mapOption, driveOption } from './charts.js';
import { TreemapChart } from './treemap-chart.js';
import { driveMap, blindSpot } from './drive.js';
import {
  PLATFORM, HOME, SEP, WORDS, cloudFolders, diskInfo, measure, keepPaths, loadAppDates,
  openFiles, trashItem, restoreItem, probeTrash, emptyTrash,
  exists, lstat, realPath, fullRealPath, tilde, loadExtras, pruneWorktrees, hasFullDiskAccess, blindPlaces,
} from './platform.js';
import { App, screenState, widthClass } from './ui/App.js';
import { render as draw, unmount } from './ui/dom.js';
import { screenFor } from './ui/model.js';
import { BROOM_ICON } from './ui/icon.js';
import { plural, reducedMotion } from './ui/parts.js';
import { deviceId } from './device.js';

export const VIEW_TYPE = 'purge-view';

const isDark = () => activeDocument.body.hasClass('theme-dark');

/**
 * A failure in words, as 0.2.5 wrote it: a command's stderr first (when
 * asked), then the error's message, else the value itself.
 * @param {unknown} e @param {boolean} [stderr]
 */
function errText(e, stderr = false) {
  if (typeof e === 'object' && e !== null) {
    if (stderr && 'stderr' in e && typeof e.stderr === 'string' && e.stderr) return e.stderr;
    if ('message' in e && typeof e.message === 'string' && e.message) return e.message;
  }
  return String(e);
}

/**
 * @typedef {import('./types.js').TreeNode} TreeNode
 * @typedef {import('./types.js').Item} Item
 * @typedef {import('./types.js').Place} Place
 * @typedef {import('./types.js').HistoryEntry} HistoryEntry
 * @typedef {import('./types.js').DiskInfo} DiskInfo
 * @typedef {'found' | 'map' | 'drive'} ChartKey
 * @typedef {{ files: number, deniedCount: number, ms: number, label: string }} Stats
 * @typedef {{ moved: number, bytes: number, failed: Array<{ path: string, error: string }> }} TrashResult
 * @typedef {{ key: string, title: string, label: string, color: string, note: string, info: boolean, safe?: boolean, busy: number, items: Item[] }} Group
 * @typedef {{ files: number, bytes: number, current: string | null }} Progress
 * @typedef {import('./main.js').default} PurgePlugin
 */

export class PurgeView extends ItemView {
  /** @param {import('obsidian').WorkspaceLeaf} leaf @param {PurgePlugin} plugin */
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    /** @type {TreeNode | null} */
    this.root = null;          // scanned tree (may be a virtual "This Mac" node)
    /** @type {TreeNode[]} */
    this.trail = [];           // drill-down stack; last is shown on the map
    /** @type {Map<string, TreeNode>} */
    this.selected = new Map(); // path -> node
    /** @type {{ ac: AbortController, label: string, started: number } | null} */
    this.scanning = null;      // { ac, label }
    /** @type {Stats | null} */
    this.stats = null;
    /** @type {DiskInfo | null} */
    this.disk = null;
    /** @type {Record<string, Item[]> | null} */
    this.suggestions = null;
    /** @type {Record<string, Item[]>} */
    this.extras = {};          // what src/extras.js found past the scan tree, by group
    /** @type {Map<string, string>} */
    this.inUse = new Map();    // path -> app name, from lsof after a scan
    /** @type {import('./types.js').OpenFile[] | null} */
    this.openList = null;      // lsof result behind inUse
    /** @type {import('./types.js').Proc[] | null} */
    this.openProcs = null;     // running programs' command lines (ps), also behind inUse
    /** @type {ReturnType<typeof blindSpot>} */
    this.blind = null;         // what a whole-Mac scan could not account for (drive.js blindSpot)
    this.trashing = false;     // a Trash run is under way
    /** @type {Map<string, string | null>} */
    this.realCache = new Map();
    /** @type {string | null} */
    this.activeGroup = null;   // category shown in the detail card
    /** @type {boolean | null} */
    this.listOpen = null;      // map's list view; null = open on narrow panes, closed otherwise
    this.historyAll = false;
    /** @type {TrashResult | null} */
    this.result = null;        // last Trash run { moved, bytes, failed: [] }
    this.splash = !plugin.data.seenSplash; // the splash shows on first run only
    this.blocked = { count: 0, size: 0 }; // found, but in places Purge never moves
    /** @type {string | null} */
    this.focusNext = null;     // selector the UI focuses after the next render
    this.choosing = false;     // picking a new place while results exist
    /** @type {Place | null} */
    this.lastLoc = null;       // what Rescan scans again
    /** @type {Progress | null} */
    this.progress = null;      // { files, bytes, current } while scanning
    this.mounted = false;      // the screens are in the pane (onOpen to onClose)
    /** @type {ReturnType<typeof screenFor> | null} */
    this.screen = null;        // the screen drawn last
    /** @type {ReturnType<typeof screenState> | null} */
    this.screenData = null;    // that screen's own state (src/ui/App.js screenState)
    /** @type {string | null} */
    this.size = null;          // width class of the pane
    this.idSeq = 0;            // row ids, counted afresh each render
    this.device = deviceId(this.app);
    /** @type {ResizeObserver | null} */
    this.paneSize = null;
    this.raf = 0;
    this.skipped = false;
    /** @type {string[] | null} */
    this._vaults = null;
    /** @type {{ from: Record<string, Item[]> | null, all: Set<string>, worktrees: string[] } | null} */
    this._info = null;
    // Chart hosts live across renders, so the charts animate changes instead of redrawing.
    /** @type {Record<ChartKey, HTMLDivElement>} */
    this.hosts = { found: createDiv('purge-chart purge-chart-found'), map: createDiv('purge-chart purge-chart-map'), drive: createDiv('purge-chart purge-chart-drive') };
    /** @type {Partial<Record<ChartKey, TreemapChart>>} */
    this.charts = {};
    /** @type {Map<string, TreeNode>} */
    this.mapNodes = new Map();
    this.resize = new ResizeObserver(() => {
      const win = this.contentEl.win || activeWindow;
      win.cancelAnimationFrame(this.raf);
      this.raf = win.requestAnimationFrame(() => {
        // A chart skipped while its tab was hidden is drawn now; the rest only resize.
        if (this.skipped) this.drawCharts();
        else Object.values(this.charts).forEach(c => c && !c.isDisposed() && c.resize());
      });
    });
    Object.values(this.hosts).forEach(h => this.resize.observe(h));
    this.hosts.found.setAttrs({ role: 'img', 'aria-label': 'Treemap of everything found, sized by space. The lists below hold the same items.' });
    this.hosts.map.setAttrs({ role: 'img', 'aria-label': 'Disk map of the scanned folder. The list below holds the same items.' });
    this.hosts.drive.setAttrs({ role: 'img', 'aria-label': 'Map of the whole drive: scanned folders with what was found inside them, the part not scanned, and free space. The summary above and the lists below hold the same numbers.' });
  }

  /** The chart for a host, created on first use; clicks go to `onClick`. @param {ChartKey} key @param {(p: import('./treemap-chart.js').TipParams) => void} [onClick] */
  chart(key, onClick) {
    let c = this.charts[key];
    if (!c || c.isDisposed()) {
      c = this.charts[key] = new TreemapChart(this.hosts[key]);
    }
    c.off('click');
    if (onClick) c.on('click', onClick);
    return c;
  }

  theme() {
    const cs = getComputedStyle(this.contentEl);
    /** @param {string} n */
    const v = n => cs.getPropertyValue(n).trim();
    return { surface: v('--p-surface'), text: v('--p-text'), muted: v('--p-muted'), line: v('--p-line') };
  }

  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return 'Purge'; }
  getIcon() { return BROOM_ICON; }

  get dark() { return isDark(); }
  /** The vault as Obsidian names it, plus its real location if a link leads there. */
  get vaultPaths() {
    if (!this._vaults) {
      const a = this.app.vault.adapter;
      const base = a instanceof FileSystemAdapter ? a.getBasePath() : '';
      /** @type {string[]} */
      const out = base ? [base] : [];
      // The vault folder itself may be a link: protect where it really is too.
      for (const r of [base && realPath(base), base && fullRealPath(base)]) if (r && !out.includes(r)) out.push(r);
      this._vaults = out;
    }
    return this._vaults;
  }
  get current() { return this.trail[this.trail.length - 1] || null; }
  get history() { return this.plugin.data.history; }
  /** History entries made on this computer: the ones it can put back. */
  get myHistory() { return ownHistory(this.history, this.device); }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass('purge');
    this.mounted = true;
    // Pane width, not window width: Obsidian panes are often narrow on a wide screen.
    this.paneSize = new ResizeObserver(() => {
      const size = widthClass(this.contentEl.clientWidth);
      if (size !== this.size) { this.size = size; this.render(); }
    });
    this.paneSize.observe(this.contentEl);
    this.registerEvent(this.app.workspace.on('css-change', () => this.render()));
    this.render();
    await this.pruneHistory();
    await this.refreshDisk();
    this.render();
  }

  onClose() {
    if (this.scanning) this.scanning.ac.abort();
    window.cancelAnimationFrame(this.raf);
    this.resize.disconnect();
    if (this.paneSize) { this.paneSize.disconnect(); this.paneSize = null; }
    Object.values(this.charts).forEach(c => c && !c.isDisposed() && c.dispose());
    this.charts = {};
    // Takes the screens away and runs their clean-up: timers, the scan clock, the count-up.
    if (this.mounted) { this.mounted = false; unmount(this.contentEl); }
    this.screen = null;
    this.screenData = null;
    return Promise.resolve();
  }

  async refreshDisk() {
    try { this.disk = await diskInfo(); } catch { this.disk = null; }
  }

  /* ------------------------------------------------------------ scanning */

  /** Suggestions for a tree plus what extras found, never offering the Claude Code build in use. @param {TreeNode} root */
  suggest(root) {
    const ctx = this.safetyContext();
    const opts = { home: HOME, platform: PLATFORM, keep: keepPaths() };
    const ok = findSuggestions(root, { ...opts, canTrash: n => checkTrashable(n.path, ctx).ok });
    // What the rules match but safety blocks, so an empty result can say why.
    const okPaths = new Set(Object.values(ok).flat().map(n => n.path));
    /** @type {Item[]} */
    const blocked = Object.values(findSuggestions(root, opts)).flat().filter(n => !okPaths.has(n.path));
    // Extras Purge would move pass the same safety check; info rows are only shown.
    /** @type {Record<string, Item[]>} */
    const extras = {};
    for (const [k, list] of Object.entries(this.extras || {})) {
      if (!GROUPS[k] || !groupsFor(PLATFORM).includes(k)) continue;
      extras[k] = GROUPS[k].info ? list : list.filter(n => {
        if (checkTrashable(n.path, ctx).ok) return true;
        blocked.push(n);
        return false;
      });
    }
    this.blocked = { count: blocked.length, size: blocked.reduce((a, n) => a + (n.size || 0), 0) };
    return mergeExtras(ok, extras, PLATFORM);
  }

  safetyContext() {
    return { home: HOME, vaultPath: this.vaultPaths, platform: PLATFORM };
  }

  /** @param {Place} loc */
  async startScan(loc) {
    if (this.trashing) return;
    if (this.scanning) this.scanning.ac.abort();
    const ac = new AbortController();
    const mine = () => !!this.scanning && this.scanning.ac === ac; // a newer scan takes over
    this.scanning = { ac, label: loc.label, started: Date.now() };
    this.progress = null;
    this.choosing = false;
    this.splash = false;
    this.render();
    /** @type {Progress[]} */
    const totals = loc.roots.map(() => ({ files: 0, bytes: 0, current: '' }));
    try {
      /** @type {Array<{ tree: TreeNode, stats: import('./scan.js').ScanStats }>} */
      const results = [];
      for (let i = 0; i < loc.roots.length; i++) {
        results.push(await scan(loc.roots[i], {
          fs, path, signal: ac.signal,
          skip: cloudSkips(loc.roots, cloudFolders(), PLATFORM), measure: measure || undefined,
          onProgress: p => { if (mine()) { totals[i] = p; this.showProgress(totals); } },
        }));
        if (!mine()) return;
      }
      await this.refreshDisk();
      if (!mine()) return;
      // Only now does the old result give way: a stopped scan leaves it as it was.
      this.lastLoc = loc;
      this.activeGroup = null;
      this.listOpen = null;
      this.selected.clear();
      this.inUse = new Map();
      this.openList = null;
      this.openProcs = null;
      this.blind = null;
      this.realCache.clear();
      this.result = null;
      this.extras = {};
      /** @type {TreeNode} */
      let root;
      if (!loc.machine) {
        root = results[0].tree;
      } else {
        const kids = results.map(r => r.tree);
        const seen = kids.reduce((s, k) => s + k.size, 0);
        if (this.disk && this.disk.used > seen) {
          kids.push({ name: WORDS.hidden, path: null, isDir: false, kind: 'unscanned', size: this.disk.used - seen, files: 0 });
        }
        root = linkParents({ name: WORDS.root, path: null, isDir: true, kind: 'folder', size: kids.reduce((s, k) => s + k.size, 0), files: 0, children: kids.sort((a, b) => b.size - a.size) });
      }
      this.root = root;
      this.trail = [root];
      this.stats = {
        files: results.reduce((s, r) => s + r.stats.files, 0),
        deniedCount: results.reduce((s, r) => s + r.stats.deniedCount, 0),
        ms: results.reduce((s, r) => s + r.stats.ms, 0),
        label: loc.label,
      };
      this.scanning = null;
      this.suggestions = this.suggest(root);
      this.render();
      // Slower lookups fill in afterwards: what is open, when apps were last used,
      // and what git, Claude Code and the developer tools have to say.
      void this.checkInUse(root);
      void this.loadAppDates(root);
      void this.loadExtras(root, loc.roots);
      void this.loadBlind(root, loc);
    } catch (e) {
      if (!mine()) return; // stopped because a newer scan started: leave that one alone
      this.scanning = null;
      if (!(e instanceof ScanAborted)) {
        console.error('Purge scan failed', e);
        new Notice(`Purge: scan failed — ${e instanceof Error ? e.message : String(e)}`);
      }
      this.render();
    }
  }

  /** @param {Progress[]} totals */
  showProgress(totals) {
    this.progress = {
      files: totals.reduce((s, t) => s + (t.files || 0), 0),
      bytes: totals.reduce((s, t) => s + (t.bytes || 0), 0),
      current: totals.map(t => t.current).filter(Boolean).pop() || '',
    };
    this.render();
  }

  /** Everything offered for the Trash (info rows left out: those are only shown). */
  suggestedNodes() {
    if (!this.suggestions) return [];
    return Object.entries(this.suggestions).filter(([k]) => !(GROUPS[k] && GROUPS[k].info)).flatMap(([, v]) => v).filter(isTreeNode);
  }

  /** @param {TreeNode} root @param {string[]} roots */
  async loadExtras(root, roots) {
    /** @type {Record<string, Item[]>} */
    let found;
    try {
      found = await loadExtras({ root, roots, days: transcriptDays(this.plugin.data.transcriptDays), vaultPaths: this.vaultPaths });
    } catch (e) { console.warn('Purge: could not look past the scan', e); return; }
    if (this.root !== root) return;
    this.extras = found;
    this.suggestions = this.suggest(root);
    if (this.openList) this.applyInUse(); else this.render();
  }

  /** @param {TreeNode} root */
  async checkInUse(root) {
    const open = await openFiles();
    if (this.root !== root || !open.list) return;
    this.openList = open.list;
    this.openProcs = open.procs || null;
    this.applyInUse();
  }

  /** On a whole-Mac scan: how much used space the scan could not see, and whether Full Disk Access would show more. */
  /** @param {TreeNode} root @param {Place} loc */
  async loadBlind(root, loc) {
    if (PLATFORM !== 'darwin' || !loc.machine) return;
    /** @type {boolean | null} */
    let fda = null;
    /** @type {Array<{ name: string, path: string, state: string }>} */
    let places = [];
    try { [fda, places] = await Promise.all([hasFullDiskAccess(), blindPlaces()]); } catch { /* shown without the list */ }
    if (this.root !== root) return;
    const scanned = (root.children || []).filter(c => c.kind !== 'unscanned').reduce((s, c) => s + c.size, 0);
    this.blind = blindSpot({ disk: this.disk, scanned, machine: true, fda, places });
    this.render();
  }

  /** Paths in use: an app has a file open in it (lsof, /proc) or a running program was started from a file in it (ps). */
  /** @param {string[]} paths @param {import('./types.js').OpenFile[] | null | undefined} list @param {import('./types.js').Proc[] | null | undefined} procs */
  busyPaths(paths, list, procs) {
    return new Map([...commandUsers(paths, procs), ...inUseBy(paths, list)]);
  }

  /** Mark suggestions and shown-only rows that are in use, from the last lsof and ps lists (again after app dates add more). */
  applyInUse() {
    if (!this.openList) return;
    const info = [...this.infoPaths().all];
    this.inUse = this.busyPaths([...this.suggestedNodes().map(n => n.path).filter(isString), ...info], this.openList, this.openProcs);
    for (const p of this.inUse.keys()) this.selected.delete(p);
    this.render();
  }

  /** @param {TreeNode} root */
  async loadAppDates(root) {
    if (PLATFORM !== 'darwin') return;
    /** @type {TreeNode[]} */
    const apps = [];
    /** @param {TreeNode} n */
    const visit = n => { if (n.kind === 'app' && n.path && n.path.startsWith('/Applications/')) apps.push(n); else if (n.children) n.children.forEach(visit); };
    visit(root);
    try {
      if (!(await loadAppDates(apps))) return;
    } catch (e) { console.warn('Purge: could not read app last-used dates', e); return; }
    if (this.root !== root) return;
    this.suggestions = this.suggest(root);
    if (this.openList) this.applyInUse(); else this.render();
  }

  /* ----------------------------------------------------------- selection */

  /** @param {Item | null | undefined} node @returns {{ ok: boolean, reason?: string, warn?: string }} */
  trashCheck(node) {
    if (!node || !node.path) return { ok: false, reason: 'Not a single item.' };
    const p = node.path;
    const info = this.infoPaths();
    if (info.all.has(node.path)) return { ok: false, reason: 'Shown so you know; Purge does not move it.' };
    if (info.worktrees.some(w => isUnder(w, p, SEP))) return { ok: false, reason: 'Holds a git worktree with work in it. Pick what is inside instead.' };
    const app = this.inUse.get(node.path);
    if (app) return { ok: false, reason: `In use by ${app}.` };
    const ctx = this.safetyContext();
    const c = checkTrashable(node.path, ctx);
    if (!c.ok) return c;
    // Check where it really is too: a linked folder can lead into the vault or a protected place.
    let real = this.realCache.get(p);
    if (real === undefined) { real = realPath(p); this.realCache.set(p, real); }
    if (real && real !== node.path) {
      const r = checkTrashable(real, ctx);
      if (!r.ok) return r;
    }
    return c;
  }

  /** Rows that are only shown (tools, your data, worktrees with work in them): { all: Set of paths, worktrees: [paths] }. */
  infoPaths() {
    if (this._info && this._info.from === this.suggestions) return this._info;
    /** @type {Set<string>} */
    const all = new Set();
    for (const [k, list] of Object.entries(this.suggestions || {})) if (GROUPS[k] && GROUPS[k].info) for (const n of list) if (n.path) all.add(n.path);
    const worktrees = ((this.suggestions && this.suggestions.worktreesKept) || []).map(n => n.path).filter(isString);
    this._info = { from: this.suggestions, all, worktrees };
    return this._info;
  }

  /** @param {TreeNode} node @param {boolean} on */
  setPicked(node, on) {
    if (!this.trashCheck(node).ok || !node.path) return;
    if (on) this.selected.set(node.path, node); else this.selected.delete(node.path);
  }

  /** @param {TreeNode} node @param {boolean} [on] */
  toggle(node, on) {
    this.setPicked(node, on == null ? !this.selected.has(node.path || '') : on);
    this.render();
  }

  picked() {
    const tops = topLevelPaths([...this.selected.keys()], SEP);
    /** @type {TreeNode[]} */
    const nodes = [];
    for (const p of tops) { const n = this.selected.get(p); if (n) nodes.push(n); }
    return { nodes, count: nodes.length, size: nodes.reduce((s, n) => s + n.size, 0) };
  }

  /** @param {TreeNode} node */
  drill(node) {
    if (!node.isDir || !node.children || !node.children.length) return;
    this.trail.push(node);
    this.render();
  }

  /** Jump the map to any node by rebuilding the trail. @param {TreeNode} node @param {boolean} [scroll] */
  showOnMap(node, scroll = true) {
    /** @type {TreeNode[]} */
    const chain = [];
    for (let n = node.isDir && node.children && node.children.length ? node : node.parent; n; n = n.parent) chain.unshift(n);
    if (chain[0] !== this.root) return;
    this.trail = chain;
    this.render();
    if (scroll) this.contentEl.querySelector('.purge-map-card')?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }

  /** @param {number} i */
  goTo(i) {
    this.trail = this.trail.slice(0, i + 1);
    this.render();
  }

  /* -------------------------------------------------------------- render */

  /** Draw the current state. Synchronous, so callers can scroll to what it drew. */
  render() {
    this.contentEl.toggleClass('is-dark', this.dark);
    if (!this.mounted) return;
    if (this.size == null) this.size = widthClass(this.contentEl.clientWidth);
    const screen = screenFor(this);
    const first = this.screen === null;
    const changed = screen !== this.screen;
    const state = changed || !this.screenData ? screenState() : this.screenData;
    if (changed) this.screen = screen;
    this.screenData = state;
    this.idSeq = 0;
    draw(this.contentEl, App({ view: this, screen, size: this.size, state }));
    // A new screen starts at the top, with focus on its heading so keyboard and
    // screen-reader users land on it too. Not on first open: the pane may be
    // restoring in the background, and focus belongs where the user left it.
    if (changed) {
      this.contentEl.scrollTop = 0;
      const title = this.contentEl.querySelector('[data-screen-title]');
      if (!first && title instanceof HTMLElement) title.focus({ preventScroll: true });
    }
    // One-off focus a view action asked for (the note after a Trash run).
    if (this.focusNext) {
      const el = this.contentEl.querySelector(this.focusNext);
      this.focusNext = null;
      if (el instanceof HTMLElement) el.focus({ preventScroll: true });
    }
    // The chart hosts are in place now: draw into them.
    this.drawCharts();
  }

  /** A fresh id for a row's checkbox and label, unique within one render. */
  nextId() { return `purge-row-${++this.idSeq}`; }

  /* ---- navigation between screens */

  dismissSplash() {
    if (!this.splash) return;
    this.splash = false;
    this.render();
    if (!this.plugin.data.seenSplash) {
      this.plugin.data.seenSplash = true;
      this.plugin.saveData({ ...this.plugin.data, history: storableHistory(this.history) })
        .catch(e => console.warn('Purge: could not save settings', e));
    }
  }

  /** Back to "What do you want to scan?" while keeping the last results. */
  chooseNew() {
    if (this.scanning || this.trashing) return;
    this.choosing = true;
    this.render();
  }

  backToResults() {
    this.choosing = false;
    this.render();
  }

  rescan() {
    if (this.lastLoc) void this.startScan(this.lastLoc);
  }

  stopScan() {
    if (!this.scanning) return;
    this.scanning.ac.abort();
    new Notice('Purge: scan stopped.');
  }

  /** Total size of what was found, less what apps have open. */
  foundTotal() {
    return this.suggestedNodes().filter(n => !this.inUse.has(n.path || '')).reduce((s, n) => s + n.size, 0);
  }

  /** Category groups with what is left after in-use items are taken out. */
  /** @returns {Group[]} */
  groups() {
    /** @type {Group[]} */
    const out = [];
    for (const key of groupsFor(PLATFORM)) {
      const g = GROUPS[key];
      const all = this.suggestions?.[key] || [];
      // Rows that are only shown stay in their list, marked in use; rows Purge would move are left out.
      const items = g.info ? all : all.filter(n => !this.inUse.has(n.path || ''));
      out.push({ key, ...g, color: colorFor(g.color, this.dark), items, busy: all.length - items.length, info: !!g.info });
    }
    return out;
  }

  /** The whole-drive map's numbers (src/drive.js), or null when they can't be shown truthfully. Display only. */
  drive() {
    if (!this.root || !this.lastLoc) return null;
    return driveMap({ disk: this.disk, root: this.root, groups: this.groups().filter(g => !g.info).map(g => ({ safe: g.safe, items: g.items.filter(isTreeNode) })), roots: this.lastLoc.roots, home: HOME, platform: PLATFORM });
  }

  /** The category in the detail card: the one picked, else the first with items to clear, else any. */
  shownGroup() {
    const gs = this.groups();
    return gs.find(g => g.key === this.activeGroup && g.items.length) || gs.find(g => g.items.length && !g.info) || gs.find(g => g.items.length) || null;
  }

  drawCharts() {
    const t = this.theme();
    this.skipped = Object.values(this.hosts).some(h => h.isConnected && h.clientWidth === 0);
    /** @param {ChartKey} k */
    const live = k => this.hosts[k].isConnected && this.hosts[k].clientWidth > 0;
    // Reduced motion: the charts check it themselves (the 0.2.5 top-level animation: false never reached echarts' treemap).
    if (live('found')) {
      const groups = this.groups().filter(g => g.items.length && !g.info).map(g => ({ ...g, items: g.items.filter(isTreeNode) }));
      const c = this.chart('found', p => {
        const path = p.data && p.data.path;
        const node = path && this.suggestedNodes().find(n => n.path === path);
        if (node) this.toggle(node);
      });
      c.setOption(foundOption(groups, this.selected, t));
    }
    const drive = live('drive') ? this.drive() : null;
    if (drive && this.lastLoc) {
      const dark = this.dark;
      const colors = { safe: colorFor('cache', dark), review: colorFor('folder', dark), staying: colorFor('staying', dark), unscanned: colorFor('unscanned', dark) };
      const labels = { unscanned: this.lastLoc.machine ? `Not scanned · ${WORDS.hidden}` : 'Not scanned · outside this scan' };
      // No click handler: the drive map only shows; picking stays with the lists and "What was found".
      this.chart('drive').setOption(driveOption(drive, t, { colors, labels, hatch: dark ? 'rgba(255,255,255,.10)' : 'rgba(16,32,43,.12)' }));
    }
    if (live('map') && this.current) {
      this.mapNodes.clear();
      let n = 0;
      /** @param {TreeNode} node */
      const register = node => { const id = `n${n++}`; this.mapNodes.set(id, node); return id; };
      const data = mapData(this.current, { dark: this.dark, selected: this.selected, register });
      for (const d of data) {
        const node = this.mapNodes.get(String(d.id));
        d.upperLabel = { ...d.upperLabel, color: d.label?.color };
        if (node && node.path) d.where = tilde(node.path);
      }
      const c = this.chart('map', p => {
        const node = p.data && this.mapNodes.get(String(p.data.id));
        if (!node) return;
        if (node.isDir && node.children && node.children.length) this.showOnMap(node, false);
        else if (node.path && this.trashCheck(node).ok) this.toggle(node);
      });
      c.setOption(mapOption(data, t)); // merge, not replace: folders morph into place when you drill
    }
  }

  /** @param {TreeNode} node */
  kids(node) { return (node.children || []).filter(c => c.size > 0); }

  /** Per category, what is found and what is picked. Picks come from picked(), so an item inside a picked folder counts once. */
  selectionRows() {
    /** @type {Array<{ key?: string, title: string, color: string, total: number, picked: number }>} */
    const rows = [];
    /** @type {Set<string | null | undefined>} */
    const inGroups = new Set();
    const tops = new Set(this.picked().nodes.map(n => n.path));
    for (const g of this.groups()) {
      if (!g.items.length || g.info) continue;
      g.items.forEach(n => inGroups.add(n.path));
      rows.push({ key: g.key, title: g.title, color: g.color, total: g.items.reduce((s, n) => s + (n.size || 0), 0), picked: g.items.filter(n => tops.has(n.path ?? null)).reduce((s, n) => s + (n.size || 0), 0) });
    }
    const other = this.picked().nodes.filter(n => !inGroups.has(n.path));
    if (other.length) {
      const s = other.reduce((a, n) => a + n.size, 0);
      rows.push({ title: 'Picked from the map', color: colorFor('file', this.dark), total: s, picked: s });
    }
    return rows;
  }

  /** Show a category in the detail card and bring it into view. @param {string} key */
  goToSection(key) {
    this.activeGroup = key;
    this.render();
    const s = this.contentEl.querySelector('.purge-detail');
    if (!(s instanceof HTMLElement)) return;
    s.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
    s.removeClass('is-flash'); void s.offsetWidth; s.addClass('is-flash');
  }

  /** @param {Group} g @param {boolean} on */
  setGroup(g, on) {
    if (g.info) return;
    g.items.filter(isTreeNode).forEach(n => this.setPicked(n, on));
    this.render();
  }

  clearSelection() {
    this.selected.clear();
    this.render();
  }

  /* --------------------------------------------------------------- trash */

  confirmTrash() {
    if (this.trashing || this.scanning) return;
    const { nodes, size } = this.picked();
    const items = nodes.slice().sort((a, b) => b.size - a.size);
    new ConfirmModal(this.app, {
      title: `Move ${plural(items.length, 'item')} (${formatBytes(size)}) to ${WORDS.theTrash}?`,
      body: `Items go to ${WORDS.theTrash}, so you can put them back. Disk space is only freed once you empty ${WORDS.theTrash}.`
        + (PLATFORM === 'win32' ? ' Close the apps that use them first. If something is too big for the Recycle Bin, Windows asks before deleting it outright.' : ''),
      items: items.map(n => ({ name: tilde(n.path), size: n.size, warn: this.trashCheck(n).warn })),
      cta: `Move to ${WORDS.trash}`,
      onConfirm: () => this.doTrash(items),
    }).open();
  }

  /** @param {TreeNode[]} items */
  async doTrash(items) {
    if (this.trashing) return;
    this.trashing = true;
    this.render();
    /** @type {Array<{ path: string, error: string }>} */
    const failed = [];
    /** @type {Set<string>} */
    const repos = new Set(); // worktrees moved: their repos run git worktree prune afterwards
    /** @type {Set<string>} */
    const gone = new Set();
    let moved = 0, bytes = 0;
    const notice = new Notice(`Moving to ${WORDS.theTrash}…`, 0);
    try {
      const open = await openFiles(); // check again right before moving
      const halt = trashHalt(open);
      if (halt) {
        // Can't tell what apps have open, so move nothing rather than guess.
        for (const n of items) failed.push({ path: n.path || '', error: halt });
        return;
      }
      /** @type {Map<string, string>} */
      const busy = open.list ? this.busyPaths(items.map(n => n.path).filter(isString), open.list, open.procs) : new Map();
      for (const n of items) {
        const p0 = n.path || '';
        const step = trashStep(n, { check: c => this.trashCheck(c), busy, stat: lstat });
        if (step.st === undefined) {
          failed.push({ path: p0, error: step.error });
          if (step.why === 'busy') { this.inUse.set(p0, busy.get(p0) || ''); this.selected.delete(p0); }
          if (step.why === 'gone') { this.selected.delete(p0); removeNode(n); }
          continue;
        }
        const { st } = step;
        try {
          const { trashPath, info } = await trashItem(p0);
          moved++; bytes += n.size;
          gone.add(p0);
          if (n.repo) repos.add(n.repo);
          this.history.unshift({ id: `${Date.now()}-${moved}`, path: p0, trashPath, info, size: n.size, at: Date.now(), ino: st.ino, dev: st.dev, device: this.device });
          for (const p of [...this.selected.keys()]) if (isUnder(p, p0, SEP)) this.selected.delete(p);
          removeNode(n);
        } catch (e) {
          failed.push({ path: p0, error: errText(e) });
        }
      }
      for (const repo of repos) {
        try { await pruneWorktrees(repo); } catch (e) {
          failed.push({ path: repo, error: `the worktree is in ${WORDS.theTrash}, but git worktree prune failed here (${errText(e, true).trim().split('\n')[0]}). Run it in that repo yourself.` });
        }
      }
    } finally {
      notice.hide();
      this.trashing = false;
      for (const k of Object.keys(this.extras)) this.extras[k] = this.extras[k].filter(n => !gone.has(n.path || ''));
      if (moved) {
        try { await this.saveHistory(this.history.slice(0, 200)); } catch (e) {
          console.error('Purge: could not save the restore history', e);
          new Notice(`Purge could not save its restore history (${errText(e)}). The items are in ${WORDS.theTrash}; put them back from there if needed.`);
        }
      }
      const cut = this.trail.findIndex((t, i) => i > 0 && !(t.parent === this.trail[i - 1] && (t.parent.children || []).includes(t)));
      if (cut > 0) this.trail = this.trail.slice(0, cut);
      if (this.root) this.suggestions = this.suggest(this.root);
      this.result = { moved, bytes, failed };
      await this.refreshDisk();
      this.focusNext = '.purge-note';
      this.render();
      this.contentEl.scrollTop = 0;
    }
  }

  /** @param {HistoryEntry[]} list */
  async saveHistory(list) {
    this.plugin.data.history = list;
    await this.plugin.saveData({ ...this.plugin.data, history: storableHistory(list) });
  }

  /** Forget entries whose Trash copy is gone (the Trash was emptied), so Restore never points at nothing. */
  async pruneHistory() {
    const live = liveHistory(this.history, probeTrash, Date.now(), this.device);
    if (live.length !== this.history.length) await this.saveHistory(live);
  }

  /** @param {HistoryEntry} e */
  async restore(e) {
    e.busy = true; e.error = null; this.render();
    try {
      if (exists(e.path)) throw new Error('Something is already at the original location, so nothing was overwritten.');
      const from = e.trashPath && exists(e.trashPath.replace(/[\\/]$/, '')) ? e.trashPath.replace(/[\\/]$/, '') : null;
      if (!from) throw new Error(`Not found in ${WORDS.theTrash}. If you emptied it, it can't be restored; otherwise put it back from ${WORDS.theTrash} in ${WORDS.fileManager}.`);
      if (!sameItem(e, lstat(from))) throw new Error(`Something else now has that name in ${WORDS.theTrash}, so nothing was moved. Put it back from ${WORDS.fileManager}.`);
      await restoreItem(e, from);
      await this.saveHistory(this.history.filter(x => x !== e));
      new Notice(`Put back ${tilde(e.path)}. Scan again to see it on the map.`);
    } catch (err) {
      e.error = errText(err);
    }
    e.busy = false;
    await this.refreshDisk();
    this.render();
  }

  emptyTrash() {
    new ConfirmModal(this.app, {
      title: `Empty ${WORDS.theTrash}?`,
      body: `Everything in ${WORDS.theTrash} is deleted for good, not just what Purge moved there. This can't be undone.`,
      cta: `Empty ${WORDS.trash}`,
      danger: true,
      onConfirm: async () => {
        try {
          await emptyTrash();
          const mine = new Set(this.myHistory);
          await this.saveHistory(this.history.filter(e => !mine.has(e)));
          this.result = null;
          new Notice(`${WORDS.trash} emptied.`);
        } catch {
          new Notice(`Could not empty ${WORDS.theTrash} from here. Empty it in ${WORDS.fileManager} instead.`);
        }
        await this.refreshDisk();
        this.render();
      },
    }).open();
  }
}

/**
 * @typedef {{ title: string, body: string, items?: Array<{ name: string, size: number, warn?: string }>, cta: string,
 *   onConfirm: () => void | Promise<void>, danger?: boolean }} ConfirmOptions
 */

class ConfirmModal extends Modal {
  /** @param {import('obsidian').App} app @param {ConfirmOptions} opts */
  constructor(app, opts) { super(app); this.opts = opts; }
  onOpen() {
    const { title, body, items, cta, onConfirm, danger } = this.opts;
    this.modalEl.addClass('purge-modal');
    if (isDark()) this.modalEl.addClass('is-dark');
    this.setTitle(title);
    this.titleEl.id = 'purge-confirm-title';
    this.modalEl.setAttr('role', 'dialog');
    this.modalEl.setAttr('aria-modal', 'true');
    this.modalEl.setAttr('aria-labelledby', 'purge-confirm-title');
    const c = this.contentEl;
    c.createEl('p', { cls: 'purge-muted', text: body });
    const warned = (items || []).filter(it => it.warn).length;
    if (warned) c.createEl('p', { cls: 'purge-confirm-warned', text: `${plural(warned, 'item')} ${warned === 1 ? 'has a warning' : 'have warnings'}. Read ${warned === 1 ? 'it' : 'them'} below before you go on.` });
    if (items && items.length) {
      const list = c.createDiv('purge-confirm-list');
      for (const it of items) {
        const r = list.createDiv('purge-confirm-row');
        const m = r.createDiv('purge-name');
        m.appendText(it.name);
        if (it.warn) m.createEl('small', { cls: 'purge-warn', text: it.warn });
        r.createSpan({ cls: 'purge-size', text: formatBytes(it.size) });
      }
    }
    const btns = c.createDiv('purge-actions');
    const cancel = btns.createEl('button', { cls: 'purge-btn', text: 'Cancel' });
    cancel.onclick = () => this.close();
    const ok = btns.createEl('button', { cls: danger ? 'purge-btn purge-btn-danger' : 'purge-btn purge-btn-blue', text: cta });
    ok.onclick = () => { this.close(); void onConfirm(); };
    window.setTimeout(() => cancel.focus(), 0);
  }
  onClose() { this.contentEl.empty(); }
}
