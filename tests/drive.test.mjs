import { test } from 'node:test';
import assert from 'node:assert/strict';
import { driveMap, driveScope, shareText } from '../src/drive.js';
import { linkParents } from '../src/core.js';

const GB = 1024 ** 3, MB = 1024 ** 2;

/* A scanned tree: folders are objects, files are byte counts. Paths built with `sep`. */
function tree(rootPath, spec, sep = '/') {
  const mk = (p, name, v) => {
    if (typeof v === 'number') return { name, path: p, isDir: false, kind: 'file', size: v, files: 1 };
    const children = Object.entries(v).map(([k, w]) => mk(p + sep + k, k, w)).sort((a, b) => b.size - a.size);
    return { name, path: p, isDir: true, kind: 'folder', size: children.reduce((s, c) => s + c.size, 0), files: 0, children };
  };
  const name = rootPath.split(/[\\/]/).filter(Boolean).pop() || rootPath;
  return mk(rootPath, name, spec);
}
/** The virtual "This Mac" root a Whole-machine scan makes, with its own unscanned guess. */
function machine(kids, unscannedGuess) {
  const children = [...kids, { name: 'macOS, system & hidden data', path: null, isDir: false, kind: 'unscanned', size: unscannedGuess, files: 0 }];
  return linkParents({ name: 'This Mac', path: null, isDir: true, kind: 'folder', size: children.reduce((s, k) => s + k.size, 0), files: 0, children });
}
function find(node, p) {
  if (node.path === p) return node;
  for (const c of node.children || []) { const f = find(c, p); if (f) return f; }
  return null;
}
const sum = a => a.reduce((s, x) => s + x.size, 0);
const leaves = block => (block.children || []).flatMap(c => (c.children ? c.children : [c]));

/* A Mac shaped like a real Whole Mac scan: ~/ and /Applications. */
function macScan() {
  const home = tree('/Users/me', {
    Library: { Caches: { Chrome: 3 * GB, Spotify: 2 * GB }, Containers: { 'Docker.raw': 6 * GB }, 'Application Support': 40 * GB },
    Dev: { site: { node_modules: 2 * GB, src: 1 * GB }, tool: { target: 1 * GB, src: 500 * MB } },
    Downloads: { 'Xcode.xip': 3 * GB, 'notes.pdf': 10 * MB },
    Pictures: 20 * GB,
  });
  const apps = tree('/Applications', { 'Xcode.app': 12 * GB, 'Slack.app': 500 * MB });
  const root = machine([home, apps], 100 * GB);
  const n = p => find(root, p);
  const groups = [
    { key: 'cache', safe: true, items: [n('/Users/me/Library/Caches/Chrome'), n('/Users/me/Library/Caches/Spotify')] },
    { key: 'deps', safe: false, items: [n('/Users/me/Dev/site/node_modules')] },
    { key: 'build', safe: false, items: [n('/Users/me/Dev/tool/target')] },
    { key: 'vm', safe: false, items: [n('/Users/me/Library/Containers/Docker.raw')] },
    { key: 'archive', safe: false, items: [n('/Users/me/Downloads/Xcode.xip')] },
  ];
  return { root, groups, roots: ['/Users/me', '/Applications'], home: '/Users/me', platform: 'darwin' };
}
const macDisk = { total: 500 * GB, free: 120 * GB, used: 380 * GB };

test('driveMap: blocks add up to the drive, and free + used = total', () => {
  const m = driveMap({ ...macScan(), disk: macDisk });
  assert.equal(sum(m.blocks), m.total);
  assert.equal(m.total, 500 * GB);
  assert.equal(m.free + m.used, m.total);
  assert.equal(m.scanned + m.notScanned + m.free, m.total);
  assert.deepEqual(m.blocks.map(b => b.kind), ['scanned', 'scanned', 'unscanned', 'free']);
  for (const b of m.blocks.filter(b => b.kind === 'scanned')) assert.equal(sum(b.children), b.size, `${b.name} children fill it`);
});

test('driveMap: the unscanned part is one block from the drive, never the guess in the tree', () => {
  const s = macScan();
  const m = driveMap({ ...s, disk: macDisk });
  const scanned = s.root.children.filter(c => c.kind !== 'unscanned').reduce((a, c) => a + c.size, 0);
  assert.equal(m.scanned, scanned);
  assert.equal(m.notScanned, macDisk.used - scanned);
  const out = m.blocks.filter(b => b.kind === 'unscanned');
  assert.equal(out.length, 1);
  assert.equal(out[0].children, undefined, 'nothing is guessed inside it');
});

test('driveMap: found inside a folder never exceeds it, and Staying is never negative', () => {
  const m = driveMap({ ...macScan(), disk: macDisk });
  for (const b of m.blocks.filter(b => b.kind === 'scanned')) {
    for (const f of b.children) {
      assert.ok(f.size >= 0);
      if (!f.children) continue;
      const found = f.children.filter(c => c.kind === 'safe' || c.kind === 'review');
      assert.ok(sum(found) <= f.size, f.name);
      assert.equal(f.found, sum(found));
      for (const c of f.children) assert.ok(c.size >= 0, `${f.name}/${c.name}`);
      assert.equal(sum(f.children), f.size);
    }
  }
  const lib = m.blocks[0].children.find(f => f.name === 'Library');
  assert.deepEqual(lib.children.map(c => c.kind).sort(), ['review', 'safe', 'safe', 'staying']);
});

test('driveMap: safe and review totals are the results screen\'s own', () => {
  const s = macScan();
  const m = driveMap({ ...s, disk: macDisk });
  const safe = s.groups.filter(g => g.safe).flatMap(g => g.items).reduce((a, n) => a + n.size, 0);
  const review = s.groups.filter(g => !g.safe).flatMap(g => g.items).reduce((a, n) => a + n.size, 0);
  assert.equal(m.safe, safe);
  assert.equal(m.review, review);
  assert.equal(m.found, safe + review);
  assert.equal(m.freeAfter, m.free + m.found);
  const placed = m.blocks.flatMap(leaves).filter(c => c.kind === 'safe' || c.kind === 'review');
  assert.equal(sum(placed.filter(c => c.kind === 'safe')), safe, 'every safe item is on the map');
  assert.equal(sum(placed.filter(c => c.kind === 'review')), review, 'every review item is on the map');
});

test('driveMap: drive size unreadable hides the card (null), never invented numbers', () => {
  const s = macScan();
  assert.equal(driveMap({ ...s, disk: null }), null);
  assert.equal(driveMap({ ...s, disk: { total: 0, free: 0, used: 0 } }), null);
  assert.equal(driveMap({ ...s, disk: { total: NaN, free: 1, used: 1 } }), null);
  assert.equal(driveMap({ ...s, disk: { total: 100, free: 200, used: -100 } }), null, 'free larger than the drive');
});

test('driveMap: scanned more than the drive holds in use hides the card', () => {
  assert.equal(driveMap({ ...macScan(), disk: { total: 200 * GB, free: 150 * GB, used: 50 * GB } }), null);
});

test('driveMap: a partial scan inside home is shown, everything else is Not scanned', () => {
  const dl = linkParents(tree('/Users/me/Downloads', { 'Xcode.xip': 3 * GB, 'old.zip': 1 * GB, 'notes.pdf': 10 * MB }));
  const groups = [{ key: 'archive', safe: false, items: [find(dl, '/Users/me/Downloads/Xcode.xip'), find(dl, '/Users/me/Downloads/old.zip')] }];
  const m = driveMap({ root: dl, groups, roots: ['/Users/me/Downloads'], home: '/Users/me', platform: 'darwin', disk: macDisk });
  assert.equal(m.scanned, dl.size);
  assert.equal(m.notScanned, macDisk.used - dl.size);
  assert.equal(sum(m.blocks), m.total);
  assert.equal(m.blocks[0].name, 'Downloads');
  const kinds = m.blocks[0].children.map(c => c.kind);
  assert.deepEqual(kinds, ['review', 'review', 'staying'], 'items straight in the scanned folder sit in it as found tiles');
});

test('driveMap: a scan outside the drive the size is read from hides the card', () => {
  const ext = linkParents(tree('/Volumes/Backup', { 'disk.img': 4 * GB }));
  const m = driveMap({ root: ext, groups: [], roots: ['/Volumes/Backup'], home: '/Users/me', platform: 'darwin', disk: macDisk });
  assert.equal(m, null);
});

test('driveScope: home and below, plus /Applications on a Mac, per platform', () => {
  assert.equal(driveScope(['/Users/me', '/Applications'], { home: '/Users/me', platform: 'darwin' }), true);
  assert.equal(driveScope(['/users/ME/Downloads'], { home: '/Users/me', platform: 'darwin' }), true, 'macOS ignores case');
  assert.equal(driveScope(['/Volumes/Backup'], { home: '/Users/me', platform: 'darwin' }), false);
  assert.equal(driveScope(['/Applications'], { home: '/home/me', platform: 'linux' }), false, 'only a Mac keeps apps on the home disk');
  assert.equal(driveScope(['/home/me/.cache'], { home: '/home/me', platform: 'linux' }), true);
  assert.equal(driveScope(['/home/Me/.cache'], { home: '/home/me', platform: 'linux' }), false, 'Linux keeps case');
  assert.equal(driveScope(['/home/meow'], { home: '/home/me', platform: 'linux' }), false);
  assert.equal(driveScope(['c:\\users\\ME\\AppData'], { home: 'C:\\Users\\Me', platform: 'win32' }), true);
  assert.equal(driveScope(['D:\\Games'], { home: 'C:\\Users\\Me', platform: 'win32' }), false, 'another drive letter');
  assert.equal(driveScope([], { home: '/Users/me', platform: 'darwin' }), false);
  assert.equal(driveScope(['/Users/me/../other'], { home: '/Users/me', platform: 'darwin' }), false);
});

test('driveMap: a Windows-shaped scan', () => {
  const home = tree('C:\\Users\\Me', {
    AppData: { Local: { Temp: { old: 2 * GB }, 'Google': 5 * GB } },
    Downloads: { 'setup.exe': 1 * GB, 'movie.mkv': 4 * GB },
    Documents: 9 * GB,
  }, '\\');
  const root = machine([home], 50 * GB);
  const n = p => find(root, p);
  const groups = [
    { key: 'cache', safe: true, items: [n('C:\\Users\\Me\\AppData\\Local\\Temp\\old')] },
    { key: 'archive', safe: false, items: [n('C:\\Users\\Me\\Downloads\\setup.exe')] },
  ];
  const disk = { total: 256 * GB, free: 40 * GB, used: 216 * GB };
  const m = driveMap({ root, groups, roots: ['C:\\Users\\Me'], home: 'C:\\Users\\Me', platform: 'win32', disk });
  assert.equal(sum(m.blocks), disk.total);
  assert.equal(m.blocks[0].name, 'Home folder');
  assert.equal(m.safe, 2 * GB);
  assert.equal(m.review, 1 * GB);
  const appdata = m.blocks[0].children.find(f => f.name === 'AppData');
  assert.equal(appdata.found, 2 * GB);
  assert.equal(appdata.children.find(c => c.kind === 'staying').size, 5 * GB);
});

test('driveMap: a Linux-shaped scan', () => {
  const home = linkParents(tree('/home/me', {
    '.cache': { pip: 1 * GB, yarn: 2 * GB },
    projects: { app: { node_modules: 3 * GB, src: 1 * GB } },
    Videos: 30 * GB,
  }));
  const n = p => find(home, p);
  const groups = [
    { key: 'cache', safe: true, items: [n('/home/me/.cache/pip'), n('/home/me/.cache/yarn')] },
    { key: 'deps', safe: false, items: [n('/home/me/projects/app/node_modules')] },
  ];
  const disk = { total: 1000 * GB, free: 600 * GB, used: 400 * GB };
  const m = driveMap({ root: home, groups, roots: ['/home/me'], home: '/home/me', platform: 'linux', disk });
  assert.equal(sum(m.blocks), disk.total);
  assert.equal(m.found, 6 * GB);
  assert.equal(m.notScanned, 400 * GB - home.size);
  assert.equal(m.blocks[0].children.find(f => f.name === '.cache').children.find(c => c.kind === 'staying').size, 0);
});

test('driveMap: many folders fold into Other, many items into one tile per kind, and the sums still hold', () => {
  const spec = {};
  for (let i = 0; i < 20; i++) spec[`f${String(i).padStart(2, '0')}`] = { [`a${i}`]: (i + 1) * GB, [`b${i}`]: 1 * GB };
  const home = linkParents(tree('/Users/me', spec));
  const items = [];
  for (let i = 0; i < 20; i++) items.push(find(home, `/Users/me/f${String(i).padStart(2, '0')}/b${i}`));
  const deep = linkParents(tree('/Users/me', { big: Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`x${i}`, GB])) }));
  const m = driveMap({ root: home, groups: [{ key: 'cache', safe: true, items }], roots: ['/Users/me'], home: '/Users/me', platform: 'darwin', disk: macDisk, top: 8 });
  const b = m.blocks[0];
  assert.equal(b.children.length, 9);
  assert.equal(b.children[8].name, 'Other');
  assert.equal(sum(b.children), b.size);
  assert.equal(m.blocks.flatMap(leaves).filter(c => c.kind === 'safe').reduce((s, c) => s + c.size, 0), 20 * GB);

  const many = deep.children[0].children;
  const m2 = driveMap({ root: deep, groups: [{ key: 'cache', safe: true, items: many }], roots: ['/Users/me'], home: '/Users/me', platform: 'darwin', disk: macDisk, inner: 4 });
  const big = m2.blocks[0].children[0];
  assert.equal(big.kind, 'folder');
  assert.equal(big.children.length, 6, '4 items, one "11 more" tile, Staying');
  assert.equal(big.children[4].name, '11 more');
  assert.equal(big.found, 15 * GB);
  assert.equal(sum(big.children), big.size);
});

test('driveMap: in-use items left out of the groups are Staying, as on the results screen', () => {
  const s = macScan();
  s.groups[0].items = s.groups[0].items.slice(1); // Chrome is open, so the results screen drops it
  const m = driveMap({ ...s, disk: macDisk });
  assert.equal(m.safe, 2 * GB);
  const lib = m.blocks[0].children.find(f => f.name === 'Library');
  assert.equal(lib.found, 2 * GB + 6 * GB);
});

test('shareText: one decimal under 10%, whole numbers above, never a bare 0', () => {
  assert.equal(shareText(38.4, 994), '3.9%');
  assert.equal(shareText(500, 994), '50%');
  assert.equal(shareText(0.01, 994), '<0.1%');
  assert.equal(shareText(0, 994), '0%');
  assert.equal(shareText(5, 0), '');
});
