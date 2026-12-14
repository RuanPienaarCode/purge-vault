/* Purge's one setting: how old a Claude Code transcript must be before it
   is offered for the Trash. Saved with the restore history in data.json. */

import { PluginSettingTab, Setting } from 'obsidian';
import { storableHistory } from './core.js';
import { transcriptDays } from './extras.js';

export class PurgeSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl)
      .setName('Claude Code transcripts older than (days)')
      .setDesc('Session logs in ~/.claude/projects older than this are offered as safe to clear. Each project\'s memory folder is always kept. Default 30.')
      .addText(text => {
        text.inputEl.type = 'number';
        text.inputEl.min = '1';
        text.setValue(String(transcriptDays(this.plugin.data.transcriptDays)));
        text.onChange(async value => {
          this.plugin.data.transcriptDays = transcriptDays(value);
          await this.plugin.saveData({ ...this.plugin.data, history: storableHistory(this.plugin.data.history) });
        });
      });
  }
}
