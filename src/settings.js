/* Purge's one setting: how old a Claude Code transcript must be before it
   is offered for the Trash. Saved with the restore history in data.json.
   Obsidian 1.13 and later draw it from getSettingDefinitions(), so it shows
   up in the settings search; older versions never call that and draw it
   with display(), as before. */

import { PluginSettingTab, Setting } from 'obsidian';
import { storableHistory } from './core.js';
import { transcriptDays } from './extras.js';

const KEY = 'transcriptDays';
const NAME = 'Claude Code transcripts older than (days)';
const DESC = 'Session logs in ~/.claude/projects older than this are offered as safe to clear. Each project\'s memory folder is always kept. Default 30.';

export class PurgeSettingTab extends PluginSettingTab {
  /** @param {import('obsidian').App} app @param {import('./main.js').default} plugin */
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  /** The declarative form (Obsidian 1.13+): rendered and indexed for settings search by Obsidian. @returns {import('obsidian').SettingDefinitionItem[]} */
  getSettingDefinitions() {
    return [{
      name: NAME,
      desc: DESC,
      aliases: ['Claude Code', 'transcripts', 'session logs', 'days'],
      control: { type: 'number', key: KEY, defaultValue: 30, min: 1, step: 1 },
    }];
  }

  /** Purge keeps its settings in plugin.data, not plugin.settings. @param {string} key @returns {unknown} */
  getControlValue(key) {
    return key === KEY ? transcriptDays(this.plugin.data.transcriptDays) : undefined;
  }

  /** @param {string} key @param {unknown} value */
  async setControlValue(key, value) {
    if (key !== KEY) return;
    await this.save(value);
  }

  /** @param {unknown} value */
  async save(value) {
    this.plugin.data.transcriptDays = transcriptDays(value);
    await this.plugin.saveData({ ...this.plugin.data, history: storableHistory(this.plugin.data.history) });
  }

  /** Obsidian before 1.13 draws the tab with this. */
  display() {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl)
      .setName(NAME)
      .setDesc(DESC)
      .addText(text => {
        text.inputEl.type = 'number';
        text.inputEl.min = '1';
        text.setValue(String(transcriptDays(this.plugin.data.transcriptDays)));
        text.onChange(value => this.save(value));
      });
  }
}
