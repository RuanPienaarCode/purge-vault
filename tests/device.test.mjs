// The per-computer id behind "Restore": app.saveLocalStorage on Obsidian
// 1.8.7+, the old browser storage before that, and 0.2.5's id carried over.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deviceId, DEVICE_KEY } from '../src/device.js';

const store = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { m, getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};
const app = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { m, loadLocalStorage: k => (m.has(k) ? m.get(k) : null), saveLocalStorage: (k, v) => m.set(k, v) };
};
let n = 0;
const uuid = () => `new-${++n}`;

test('Obsidian 1.8.7+: the id it already keeps', () => {
  const a = app({ [DEVICE_KEY]: 'kept' });
  assert.equal(deviceId(a, { storage: store({ [DEVICE_KEY]: 'old' }), uuid }), 'kept');
});

test('Obsidian 1.8.7+: 0.2.5\'s id is carried over, so its history stays restorable', () => {
  const a = app();
  const s = store({ [DEVICE_KEY]: 'from-0.2.5' });
  assert.equal(deviceId(a, { storage: s, uuid }), 'from-0.2.5');
  assert.equal(a.m.get(DEVICE_KEY), 'from-0.2.5', 'now saved with saveLocalStorage');
  assert.equal(s.m.get(DEVICE_KEY), 'from-0.2.5', 'the old entry is left for other vaults to carry over too');
  assert.equal(deviceId(a, { storage: store(), uuid }), 'from-0.2.5', 'and read from there next time');
});

test('Obsidian 1.8.7+: a first run makes one and saves it per vault only', () => {
  const a = app();
  const s = store();
  const id = deviceId(a, { storage: s, uuid });
  assert.match(id, /^new-/);
  assert.equal(a.m.get(DEVICE_KEY), id);
  assert.equal(s.m.size, 0, 'nothing written to the browser storage');
});

test('Obsidian before 1.8.7 (no loadLocalStorage): the browser storage, as in 0.2.5', () => {
  const s = store();
  const id = deviceId({}, { storage: s, uuid });
  assert.equal(s.m.get(DEVICE_KEY), id);
  assert.equal(deviceId({}, { storage: s, uuid }), id, 'the same id next time');
});

test('no storage that works: null, never a throw', () => {
  assert.equal(deviceId({}, { storage: null, uuid }), null);
  const broken = { loadLocalStorage: () => { throw new Error('nope'); }, saveLocalStorage() {} };
  assert.equal(deviceId(broken, { storage: store(), uuid }), null);
});
