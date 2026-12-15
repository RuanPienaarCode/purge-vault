// data.json as read at load: defaults filled in, history checked entry by entry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/dom-env.mjs';

const { readData } = await import('../src/main.js');

test('readData: nothing saved yet gives the defaults', () => {
  assert.deepEqual(readData(null), { history: [], transcriptDays: 30 });
  assert.deepEqual(readData('not an object'), { history: [], transcriptDays: 30 });
});

test('readData keeps what was saved and fills the rest', () => {
  const entry = { path: '/Users/you/a', trashPath: '/Users/you/.Trash/a', size: 5, at: 1 };
  assert.deepEqual(readData({ seenSplash: true, transcriptDays: 7, history: [entry] }), { seenSplash: true, transcriptDays: 7, history: [entry] });
});

test('readData drops history entries that are not entries (a hand-edited or damaged data.json)', () => {
  const good = { path: '/Users/you/a', trashPath: null, size: 5, at: 1 };
  const data = readData({ history: [good, null, 'x', { size: 3 }, { path: 42 }] });
  assert.deepEqual(data.history, [good]);
  assert.deepEqual(readData({ history: 'nope' }).history, []);
});
