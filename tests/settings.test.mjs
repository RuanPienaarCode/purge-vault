// The one setting: declarative on Obsidian 1.13+ (settings search), display() before that.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/dom-env.mjs';

const { PurgeSettingTab } = await import('../src/settings.js');

const plugin = () => {
  const p = { data: { transcriptDays: 30, history: [{ path: '/a', busy: true, error: 'x' }] }, saved: [] };
  p.saveData = async d => { p.saved.push(d); };
  return p;
};

test('getSettingDefinitions: one number control bound to transcriptDays, findable by search', () => {
  const tab = new PurgeSettingTab({}, plugin());
  const defs = tab.getSettingDefinitions();
  assert.equal(defs.length, 1);
  const [d] = defs;
  assert.equal(d.name, 'Claude Code transcripts older than (days)');
  assert.match(d.desc, /~\/\.claude\/projects/);
  assert.deepEqual(d.control, { type: 'number', key: 'transcriptDays', defaultValue: 30, min: 1, step: 1 });
  assert.ok(d.aliases.includes('transcripts'));
});

test('the control reads and writes plugin.data, cleaned like the old text box did', async () => {
  const p = plugin();
  const tab = new PurgeSettingTab({}, p);
  assert.equal(tab.getControlValue('transcriptDays'), 30);
  await tab.setControlValue('transcriptDays', 7);
  assert.equal(p.data.transcriptDays, 7);
  assert.equal(p.saved.length, 1);
  assert.deepEqual(Object.keys(p.saved[0].history[0]).includes('busy'), false, 'history saved without its UI flags');
  await tab.setControlValue('transcriptDays', -3);
  assert.equal(p.data.transcriptDays, 30, 'a nonsense value falls back to the default');
  await tab.setControlValue('somethingElse', 1);
  assert.equal(p.saved.length, 2, 'unknown keys are ignored');
});

test('display(): the fallback for Obsidian before 1.13 still draws and saves the setting', () => {
  const p = plugin();
  const tab = new PurgeSettingTab({}, p);
  tab.display();
  const input = tab.containerEl.querySelector('input');
  assert.equal(input.type, 'number');
  assert.equal(input.value, '30');
  input.value = '12';
  input.dispatchEvent(new window.Event('input'));
  assert.equal(p.data.transcriptDays, 12);
});
