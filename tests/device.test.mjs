// The per-computer id behind "Restore". Since 0.3.1 (minAppVersion 1.8.7)
// it lives in Obsidian's own local storage (app.saveLocalStorage); the id an
// older Purge kept in the browser storage is read once and carried over.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deviceId, DEVICE_KEY } from '../src/device.js';

const app = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { m, loadLocalStorage: k => (m.has(k) ? m.get(k) : null), saveLocalStorage: (k, v) => m.set(k, v) };
};
const legacyOf = value => { let reads = 0; const fn = () => { reads++; return value; }; fn.reads = () => reads; return fn; };
let n = 0;
const uuid = () => `new-${++n}`;

test('the id Obsidian keeps for this vault, without looking at the old storage', () => {
  const legacy = legacyOf('old');
  assert.equal(deviceId(app({ [DEVICE_KEY]: 'kept' }), { legacy, uuid }), 'kept');
  assert.equal(legacy.reads(), 0, 'the old storage is not read once there is an id');
});

test('an id from 0.2.5–0.3.0 is carried over once, so its history stays restorable', () => {
  const a = app();
  const legacy = legacyOf('from-0.3.0');
  assert.equal(deviceId(a, { legacy, uuid }), 'from-0.3.0');
  assert.equal(a.m.get(DEVICE_KEY), 'from-0.3.0', 'now saved with saveLocalStorage');
  assert.equal(deviceId(a, { legacy, uuid }), 'from-0.3.0');
  assert.equal(legacy.reads(), 1, 'read once, then never again');
});

test('a first run makes one and saves it with saveLocalStorage only', () => {
  const a = app();
  const id = deviceId(a, { legacy: legacyOf(null), uuid });
  assert.match(id, /^new-/);
  assert.equal(a.m.get(DEVICE_KEY), id);
});

test('no browser-storage fallback: an app without the local-storage calls gives null', () => {
  const legacy = legacyOf('old');
  assert.equal(deviceId({}, { legacy, uuid }), null);
  assert.equal(legacy.reads(), 0);
});

test('a failing storage gives null, never a throw', () => {
  const broken = { loadLocalStorage: () => { throw new Error('nope'); }, saveLocalStorage() {} };
  assert.equal(deviceId(broken, { legacy: legacyOf(null), uuid }), null);
});
