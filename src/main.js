/* Purge: map what fills the disk, pick things, move them to the Trash or
   Recycle Bin. Desktop only (manifest isDesktopOnly): it reads folders
   outside the vault through Node's fs and runs system tools, which Obsidian
   allows on macOS, Windows and Linux and never on a phone or tablet. */

import { Plugin, addIcon } from 'obsidian';
import { PurgeView, VIEW_TYPE } from './view.js';
import { BROOM_ICON, BROOM_SVG } from './ui/icon.js';
import { PurgeSettingTab } from './settings.js';

/** @typedef {import('./types.js').PluginData} PluginData */

/** @type {PluginData} */
const DEFAULTS = { history: [], transcriptDays: 30 };

/**
 * data.json as saved, checked field by field (it may be from an older
 * version, or edited by hand).
 * @param {unknown} raw @returns {PluginData}
 */
export function readData(raw) {
  const saved = typeof raw === 'object' && raw !== null ? raw : {};
  /** @type {PluginData} */
  const data = { ...DEFAULTS, ...saved, history: [] };
  if ('history' in saved && Array.isArray(saved.history)) data.history = /** @type {unknown[]} */ (saved.history).filter(isEntry);
  return data;
}

/** A history entry as saved: an object with the path it came from. @param {unknown} e @returns {e is import('./types.js').HistoryEntry} */
function isEntry(e) {
  return typeof e === 'object' && e !== null && 'path' in e && typeof e.path === 'string';
}

export default class PurgePlugin extends Plugin {
  /** @type {PluginData} */
  data = { ...DEFAULTS };

  async onload() {
    this.data = readData(await this.loadData());
    addIcon(BROOM_ICON, BROOM_SVG);
    this.registerView(VIEW_TYPE, leaf => new PurgeView(leaf, this));
    this.addRibbonIcon(BROOM_ICON, 'Open Purge', () => this.activateView());
    this.addCommand({ id: 'open', name: 'Open disk map', callback: () => this.activateView() });
    this.addSettingTab(new PurgeSettingTab(this.app, this));
  }

  async activateView() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getLeaf('tab');
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await workspace.revealLeaf(leaf);
  }
}
