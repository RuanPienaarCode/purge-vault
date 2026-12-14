/* Purge: map what fills the disk, pick things, move them to the Trash or
   Recycle Bin. Desktop only (manifest isDesktopOnly): it reads folders
   outside the vault through Node's fs and runs system tools, which Obsidian
   allows on macOS, Windows and Linux and never on a phone or tablet. */

import { Plugin, addIcon } from 'obsidian';
import { PurgeView, VIEW_TYPE } from './view.js';
import { BROOM_ICON, BROOM_SVG } from './ui/icon.js';
import { PurgeSettingTab } from './settings.js';

const DEFAULTS = { history: [], transcriptDays: 30 };

export default class PurgePlugin extends Plugin {
  async onload() {
    const saved = (await this.loadData()) || {};
    this.data = { ...DEFAULTS, ...saved, history: Array.isArray(saved.history) ? saved.history : [] };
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
