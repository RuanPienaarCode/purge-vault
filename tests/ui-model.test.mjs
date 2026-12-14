import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { screenFor, splitPlaces, iconFor, meterParts, donutGradient, folderInput, easeOut, tailPath } from '../src/ui/model.js';

test('screenFor: a scan wins, then splash, then results, else onboarding', () => {
  const root = { name: 'x' };
  assert.equal(screenFor({ splash: true, scanning: { label: 'Home' } }), 'scan');
  assert.equal(screenFor({ splash: true }), 'splash');
  assert.equal(screenFor({}), 'onboard');
  assert.equal(screenFor({ root }), 'results');
  assert.equal(screenFor({ root, choosing: true }), 'onboard');
});

test('splitPlaces: machine tile, code group, the rest', () => {
  const m = { label: 'Whole Mac', machine: true, roots: ['/u', '/Applications'] };
  const d = { label: 'Downloads', roots: ['/u/Downloads'] };
  const c = { label: 'Dev', roots: ['/u/Dev'], code: true };
  assert.deepEqual(splitPlaces([m, d, c]), { main: m, places: [d], code: [c] });
  assert.deepEqual(splitPlaces([d]), { main: null, places: [d], code: [] });
});

test('iconFor maps places to bundled lucide names', () => {
  assert.equal(iconFor({ machine: true, label: 'Whole PC' }), 'laptop');
  assert.equal(iconFor({ code: true, label: 'Herd' }), 'code');
  assert.equal(iconFor({ label: 'Downloads' }), 'download');
  assert.equal(iconFor({ label: 'Something else' }), 'folder');
  assert.equal(iconFor(null), 'folder-open');
});

test('meterParts: used and found as percentages of the disk', () => {
  const m = meterParts({ total: 1000, used: 800, free: 200 }, 100);
  assert.deepEqual(m, { used: 80, review: 10, rest: 70, low: false });
  assert.equal(meterParts({ total: 1000, used: 990, free: 10 }, 0).low, true);
  assert.equal(meterParts({ total: 1000, used: 500, free: 500 }, 900).review, 50, 'found never exceeds used');
  assert.equal(meterParts(null), null);
  assert.equal(meterParts({ total: 0, used: 0, free: 0 }), null);
});

test('donutGradient: slices proportional to what is picked', () => {
  assert.equal(donutGradient([{ color: '#f00', picked: 0 }]), '');
  assert.equal(
    donutGradient([{ color: '#f00', picked: 1 }, { color: '#0f0', picked: 0 }, { color: '#00f', picked: 3 }]),
    'conic-gradient(#f00 0.00% 25.00%, #00f 25.00% 100.00%)',
  );
});

test('folderInput: quotes, tilde, relative paths', () => {
  const p = path.posix;
  assert.equal(folderInput(' "~/Videos" ', '/Users/r', p), '/Users/r/Videos');
  assert.equal(folderInput('~', '/Users/r', p), '/Users/r');
  assert.equal(folderInput('/a/b/../c', '/Users/r', p), '/a/c');
  assert.equal(folderInput('Videos', '/Users/r', p), null);
  assert.equal(folderInput('   ', '/Users/r', p), null);
  assert.equal(folderInput('~\\Videos', 'C:\\Users\\r', path.win32), 'C:\\Users\\r\\Videos');
});

test('easeOut is clamped and monotonic', () => {
  assert.equal(easeOut(-1), 0);
  assert.equal(easeOut(0), 0);
  assert.equal(easeOut(1), 1);
  assert.equal(easeOut(2), 1);
  assert.ok(easeOut(0.5) > 0.5);
});

test('tailPath keeps the end of a long path, cut at a folder boundary', () => {
  assert.equal(tailPath('~/short'), '~/short');
  const long = '~/Library/Containers/com.docker.docker/Data/vms/0/data/Docker.raw';
  const out = tailPath(long, 40);
  assert.ok(out.startsWith('…/'), out);
  assert.ok(out.endsWith('/Docker.raw'), out);
  assert.ok(out.length <= 40, out);
  assert.equal(tailPath('C:\\Users\\demo\\AppData\\Local\\Packages\\Some.Long.Name\\LocalCache', 30), '…\\Some.Long.Name\\LocalCache');
  assert.equal(tailPath('/' + 'x'.repeat(80), 20).length, 20, 'one huge name is cut mid-name');
});
